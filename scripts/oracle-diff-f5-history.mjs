// Report-only synthetic adapter for the fixed, single-group F5 histories.
// Translate already-normalized findings into the existing test fixture contract;
// there are no chain calls, real claims, signing or transaction construction.
import { isDeepStrictEqual } from "node:util";
import { openHistory, restoreHistory } from "../packages/frontier-ledger/dist/src/replay.js";
import { exact, plus } from "../packages/frontier-ledger/dist/src/exact.js";
import { policy, direction, matrix, earning, collection, occurrence, claim, price, grant, delivery } from
  "../packages/frontier-ledger/dist/test/fixtures.synthetic.js";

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
function view(snapshot, decision) {
  // A derived holder lot is an allocation of an existing earning; count the
  // original pool once, even after its remaining amount has been consumed.
  return {
    decision,
    accrued: sum(snapshot.lots.filter(l => l.purpose !== "holder").map(l => l.earned)),
    claimed: snapshot.receipts.reduce((n, r) => n + r.spendableCredit, 0n),
    outstanding: grouped(snapshot.lots.filter(l => l.purpose === "creator" || l.purpose === "holder"), "owner"),
    pending: grouped(snapshot.lots.filter(l => l.purpose !== "creator" && l.purpose !== "holder"), "target"),
  };
}

export function compareHistoryImplementation(events) {
  // The fixed history cohort is deliberately constant-policy/integer-funded.
  // Other histories are not claimed comparable by this adapter.
  const closes = events.filter(e => e.kind === "close");
  if (closes.some(({ period: p }) => p.changes.length || !p.opening || !p.complete ||
      p.end - p.start !== 86_400n || p.earnings.some(e => e.creator.denominator !== 1n) ||
      p.splits.length !== 1 || p.splits[0].effectiveAt !== 0n ||
      !isDeepStrictEqual(p.splits[0].directions, [{ kind: "holders", target: "holder-pool", millionths: 1_000_000n }]))) {
    return { unavailable: "history outside constant-policy synthetic fixture cohort" };
  }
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
