// Offline, synthetic-only adapter from normalized F5 period facts to the
// existing test-profile session. No oracle helper is imported here.
import { holderWeights } from "../packages/frontier-ledger/dist/src/holders.js";
import { exact, plus } from "../packages/frontier-ledger/dist/src/exact.js";
import { direction, nonTradeEarning, occurrence, openSimulation, policy } from "../packages/frontier-ledger/dist/test/fixtures.synthetic.js";

const order = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const purpose = { beneficiary: "creator", holders: "holder-pool", pending: "charity-held" };
const excludedOwner = "pool";

function ownerBalances(holdings) {
  if (!Array.isArray(holdings)) throw new TypeError("invalid normalized eligible holdings");
  const balances = new Map();
  for (const holding of holdings) {
    const { owner, units } = holding ?? {};
    if (typeof owner !== "string" || !owner.trim()) {
      throw new TypeError("invalid normalized eligible holding: nonblank owner required");
    }
    // Excluded units would count toward supply but earn no weight.
    if (owner === excludedOwner) {
      throw new RangeError("invalid normalized eligible holding: excluded owner");
    }
    if (typeof units !== "bigint" || units < 0n) {
      throw new RangeError("invalid normalized eligible holding: nonnegative bigint units required");
    }
    balances.set(owner, (balances.get(owner) ?? 0n) + units);
  }
  return balances;
}

function balanceTotal(balances) {
  return [...balances.values()].reduce((sum, units) => sum + units, 0n);
}

// The SUT's holder API consumes a constant-supply transfer manifest,
// whereas vectors supply normalized eligible owner snapshots. Reconstruct
// one *synthetic* balance-conserving transfer sequence between snapshots.
// The vector carries no token-account IDs or physical-event witness; this
// port compares owner-level integrals only, not account-level replay.
export function periodHistory(input) {
  if (input.opening === null) return { unavailable: "missing opening snapshot has no account manifest" };
  if (typeof input.start !== "bigint" || typeof input.end !== "bigint" || input.start < 0n || input.end <= input.start) {
    throw new RangeError("invalid synthetic period bounds");
  }
  const opening = ownerBalances(input.opening);
  const supply = balanceTotal(opening);
  const owners = new Set(opening.keys());
  const transfers = [];
  let previous = opening;
  // Both contracts are half-open. The SUT requires its caller to partition
  // the transfer manifest; t=end changes belong to the next period.
  for (const change of [...input.changes].sort((a, b) => order(a.at, b.at))) {
    // A no-op snapshot emits no transfer for the session to check.
    if (typeof change.at !== "bigint" || change.at < input.start || change.at > input.end) {
      throw new RangeError("holding change outside period and its closing boundary");
    }
    if (change.at === input.end) continue;
    const next = ownerBalances(change.holdings);
    if (balanceTotal(next) !== supply) {
      return { unavailable: "eligible supply change has no transfer-only history representation" };
    }
    for (const owner of next.keys()) owners.add(owner);
    const sources = [], destinations = [];
    for (const owner of [...owners].sort(order)) {
      const delta = (next.get(owner) ?? 0n) - (previous.get(owner) ?? 0n);
      if (delta < 0n) sources.push({ owner, units: -delta });
      if (delta > 0n) destinations.push({ owner, units: delta });
    }
    for (const src of sources) for (const dst of destinations) {
      const units = src.units < dst.units ? src.units : dst.units;
      if (units === 0n) continue;
      transfers.push({
        id: "synthetic-transfer-" + transfers.length, ordinal: BigInt(transfers.length),
        time: change.at, from: src.owner, to: dst.owner, units,
      });
      src.units -= units;
      dst.units -= units;
    }
    previous = next;
  }
  return {
    synthetic: true, start: input.start, end: input.end, complete: input.complete,
    project: "P", mint: "M", earningsComplete: true, supply, excludedOwners: [excludedOwner], transfers,
    accounts: [...owners].sort(order).map(owner => ({
      id: owner, owner, opening: opening.get(owner) ?? 0n, closing: previous.get(owner) ?? 0n,
    })),
  };
}

export function comparePeriodImplementation(vector) {
  if (process.env.BARK_FRONTIER_PROFILE !== undefined && process.env.BARK_FRONTIER_PROFILE !== "test") {
    throw Error("F5 differential requires test profile");
  }
  // Next-period owners must also stay out of this session's instructions.
  const input = { ...vector, changes: vector.changes.filter(change => change.at !== vector.end) };
  const history = periodHistory(input);
  const owners = new Set([
    ...(input.opening ?? []).map(h => h.owner),
    ...input.changes.flatMap(change => change.holdings.map(h => h.owner)),
    ...input.splits.flatMap(s => s.directions.filter(d => d.kind === "beneficiary").map(d => d.target)),
  ]);
  const base = policy();
  const versions = [...input.splits].sort((a,b) => order(a.effectiveAt, b.effectiveAt));
  const p = {
    ...base,
    periodSeconds: input.end - input.start,
    instructions: [...owners].sort(order).map(id => ({
      id, beneficiary: id, destination: "synthetic-destination-" + id,
    })),
    // Vectors presuppose qualified synthetic splits, not notice evidence.
    // This fixture notice interval is not a product policy or a notice test.
    noticeSeconds: 1n, replacementNoticeSeconds: 1n,
    versions: versions.map((s, i) => ({
      id: "synthetic-split-" + i, effective: s.effectiveAt,
      notice: i === 0 ? 0n : versions[i-1].effectiveAt,
      directions: s.directions.map(d => direction(d.target, d.millionths, purpose[d.kind])),
    })),
  };
  let session;
  try {
    session = openSimulation(p, () => input.end);
  } catch (error) {
    if (!(error instanceof RangeError) ||
        !["invalid simulation policy", "invalid notice boundary", "invalid notice", "missing replacement notice policy"].includes(error.message)) {
      throw error;
    }
    // A missing initial version or an effective split inside a period
    // cannot be supplied to this session's notice/period policy port.
    // Do not calculate the missed allocation in the adapter.
    return { unavailable: "session policy refused", reason: error.message };
  }

  // Submit *all* earning observations, including t=end. The session assigns
  // its own period when closing; the report projects only the requested
  // period's source lots. No collection or settlement is invoked here.
  // Period vectors carry exact (possibly fractional) creator amounts with no
  // trade notional or rate. They book as non-trade earnings (rev12-w-010).
  for (const e of input.earnings) {
    session.accrueNonTradeEarning({
      ...nonTradeEarning(e.creator.numerator, e.creator.denominator),
      ...occurrence("synthetic-earning-" + e.id), occurrence: e.at,
    });
  }
  let weights = null;
  if (!history.unavailable) {
    try {
      session.close(history);
      weights = [...holderWeights(history, p.periodSeconds)]
        .filter(([, weight]) => weight > 0n)
        .map(([owner, weight]) => ({ owner, weight }));
    } catch (error) {
      // Refused incomplete history: actual accrued holder lots remain
      // pending. Never replace unknown weights with a zero denominator.
      if (!(error instanceof RangeError) ||
          !["incomplete period", "incomplete supply", "invalid account manifest", "invalid interval event",
            "closing balance mismatch", "period unavailable", "unknown holder instruction"].includes(error.message)) throw error;
      if (input.complete) return { unavailable: "holder period refused", reason: error.message };
    }
  }

  // Snapshot has one original lot per split direction (or all-pending
  // invalid split) plus derived holder lots. Derived lots never earn a
  // second time; they displace the settled original holder pool remaining.
  const lots = session.snapshot().lots.filter(lot => lot.occurred >= input.start && lot.occurred < input.end);
  const allocations = new Map(), pending = new Map();
  let accrued = exact(0n);
  for (const l of lots) {
    if (l.purpose !== "holder") accrued = plus(accrued, l.earned);
    if (l.remaining.numerator === 0n) continue;
    const key = l.purpose === "pending" ? "unresolved-split" : l.instruction;
    const bucket = l.purpose === "creator" || l.purpose === "holder" ? allocations : pending;
    bucket.set(key, plus(bucket.get(key) ?? exact(0n), l.remaining));
  }
  const result = {
    accrued, weights,
    allocations: [...allocations].sort(([a],[b]) => order(a,b)).map(([owner, amount]) => ({ owner, amount })),
    pending: [...pending].sort(([a],[b]) => order(a,b)).map(([target, amount]) => ({ target, amount })),
  };
  // Missing manifest cannot exercise the close call. Retain actual accrued
  // allocations above, but mark this port limitation rather than inferring
  // full agreement.
  return history.unavailable ? { ...result, close: { unavailable: history.unavailable } } : result;
}
