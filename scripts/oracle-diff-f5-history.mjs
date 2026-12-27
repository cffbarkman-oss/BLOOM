// Report-only synthetic adapter for the fixed, single-group F5 histories.
// Translate already-normalized findings into the existing test fixture contract;
// there are no chain calls, real claims, signing or transaction construction.
import { isDeepStrictEqual } from "node:util";
import { openHistory, restoreHistory } from "../packages/frontier-ledger/dist/src/replay.js";
import { exact, plus } from "../packages/frontier-ledger/dist/src/exact.js";
import { policy, direction, matrix, earning, collection, occurrence, claim, price, grant, delivery } from
  "../packages/frontier-ledger/dist/test/fixtures.synthetic.js";

const identifier = value => typeof value === "string" && value.trim().length > 0;
const unsigned = value => typeof value === "bigint" && value >= 0n;
const fraction = value => unsigned(value?.numerator) && typeof value.denominator === "bigint" && value.denominator > 0n;

// Array predicates skip holes. Missing evidence must invalidate the whole comparison.
function everyEntry(items, valid) {
  if (!Array.isArray(items)) return false;
  for (let i = 0; i < items.length; i++) {
    if (!Object.hasOwn(items, i) || !valid(items[i])) return false;
  }
  return true;
}

function comparableEvent(event) {
  if (event?.kind === "claim") {
    return identifier(event.id) && identifier(event.owner) && unsigned(event.units);
  }
  if (event?.kind !== "close") return false;
  const p = event.period;
  if (!unsigned(p?.start) || p.end !== p.start + 86_400n || p.complete !== true ||
      !Array.isArray(p.changes) || p.changes.length !== 0 ||
      !isDeepStrictEqual(p.splits, [{
        effectiveAt: 0n, directions: [{ kind: "holders", target: "holder-pool", millionths: 1_000_000n }],
      }])) return false;
  if (!everyEntry(p.opening, h => identifier(h?.owner) && unsigned(h.units)) ||
      !everyEntry(p.earnings, e => identifier(e?.id) && unsigned(e.at) && e.at >= p.start && e.at <= p.end &&
        unsigned(e.creator?.numerator) && e.creator.denominator === 1n)) return false;
  // Only reject duplicate IDs within a manifest. Preserve ledger replay order.
  const ids = p.earnings.map(e => e.id).sort();
  return ids.every((id, i) => i === 0 || id !== ids[i - 1]);
}

const sum = amounts => amounts.reduce(plus, exact(0n));
function grouped(lots, field) {
  const amounts = new Map();
  for (const lot of lots) {
    const key = lot.instruction;
    amounts.set(key, plus(amounts.get(key) ?? exact(0n), lot.remaining));
  }
  return [...amounts].filter(([, amount]) => amount.numerator !== 0n)
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([key, amount]) => ({ [field]: key, amount }));
}

export function view(snapshot, decision) {
  if (!everyEntry(snapshot?.lots, l => identifier(l?.source) && identifier(l.instruction) &&
      ["creator", "holder", "holder-pool", "charity-held", "pending"].includes(l.purpose) &&
      fraction(l.earned) && fraction(l.remaining)) ||
      !everyEntry(snapshot.receipts, r => unsigned(r?.spendableCredit))) {
    throw new TypeError("invalid history snapshot");
  }
  // A holder without an instruction gets a pending allocation (Q10).
  // An unresolved split is also pending, but has no source pool.
  function original(lot) {
    if (lot.purpose === "holder") return false;
    return lot.purpose !== "pending" ||
      !snapshot.lots.some(other => other.source === lot.source && other.purpose === "holder-pool");
  }
  return {
    decision,
    accrued: sum(snapshot.lots.filter(original).map(l => l.earned)),
    claimed: snapshot.receipts.reduce((n, r) => n + r.spendableCredit, 0n),
    outstanding: grouped(snapshot.lots.filter(l => l.purpose === "creator" || l.purpose === "holder"), "owner"),
    pending: grouped(snapshot.lots.filter(l => l.purpose !== "creator" && l.purpose !== "holder"), "target"),
  };
}

export function compareHistoryImplementation(events) {
  // The fixed history cohort is deliberately constant-policy/integer-funded.
  // Other histories are not claimed comparable by this adapter.
  // Read each supplied value once before validation and replay.
  events = structuredClone(events);
  if (!everyEntry(events, comparableEvent) || events.length === 0) {
    return { unavailable: "history outside constant-policy synthetic fixture cohort" };
  }
  const closes = events.filter(e => e.kind === "close");
  const owners = [...new Set([
    ...closes.flatMap(({ period }) => period.opening.map(h => h.owner)),
    ...events.filter(e => e.kind === "claim").map(e => e.owner),
  ])];
  const p = {
    ...policy([direction("holder-pool", 1_000_000n, "holder-pool")]),
    exclusions: [],
    instructions: owners.map(id => ({ id, beneficiary: id, destination: "dest-" + id })),
  };
  let now = 0n;
  let h = openHistory(p, () => now, matrix);
  const admitted = [];
  const prefixes = [];
  for (const event of events) {
    const prior = admitted.some(e => isDeepStrictEqual(e, event));
    const before = h.snapshot();
    const outcomes = [];
    const append = (kind, arg) => {
      const outcome = h.append({ kind, args: arg });
      outcomes.push(outcome);
      return outcome;
    };
    if (event.kind === "close") {
      const period = event.period;
      if (period.end > now) now = period.end;
      // Accrual, collection and closure are distinct SUT commits. Do not
      // preemptively discard an overlapping/conflicting request using the
      // oracle's fence: retain any resulting accepted or refused effects.
      for (const e of period.earnings.filter(e => e.at < period.end)) {
        append("accrue", [{ ...earning(e.creator.numerator), ...occurrence("earning-" + e.id), occurrence: e.at }]);
        append("collect", [{ ...collection(e.creator.numerator), ...occurrence("collection-" + e.id) }]);
      }
      const accounts = period.opening.map((holding, index) => ({
        id: "account-" + index, owner: holding.owner, opening: holding.units, closing: holding.units,
      }));
      append("close", [{
        synthetic: true, project: p.project, mint: p.holderMint, earningsComplete: true,
        complete: period.complete, start: period.start, end: period.end, excludedOwners: [],
        transfers: [], accounts, supply: accounts.reduce((n, account) => n + account.opening, 0n),
      }]);
    } else if (event.units > 0n) {
      const r = { ...claim(event.units, event.owner), id: event.id, idempotencyKey: event.id };
      const approval = grant(r);
      if (append("reserve", [r, price, approval]) === "accepted") {
        // Synthetic one-use handoff and observed matched-delivery fixture.
        // Replay settlement directly for a previously admitted exact claim
        // (the handoff itself is one-use, not a second claim operation).
        if (!prior) append("handoff", [r, price, approval]);
        append("settle", [{
          ...delivery(event.units, event.owner),
          ...occurrence("delivery-" + event.id),
          claimKey: event.id,
        }]);
      }
    }
    const after = h.snapshot();
    const accepted = outcomes.length > 0 && outcomes.every(outcome => outcome === "accepted");
    const sameEconomics = isDeepStrictEqual(view(before, "replay"), view(after, "replay"));
    const decision = !accepted ? "denied" : prior && sameEconomics ? "replay" :
      event.kind === "close" ? "closed" : "claimed";
    if (accepted) admitted.push(event);
    // Exercise the actual cold journal replay at each event, not just the
    // in-memory calculator. The independent oracle does not supply any lots.
    const checkpoint = h.checkpoint();
    h = restoreHistory(p, checkpoint.bytes, checkpoint.head, () => now, matrix);
    const restored = h.snapshot();
    const projection = view(restored, decision);
    prefixes.push(isDeepStrictEqual(after, restored) ? projection : {
      ...projection, replayMismatch: true,
    });
  }
  return prefixes;
}
