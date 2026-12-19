// ledger-reserve-copy-once (#382 follow-up). reserve now copies the caller's request, price and grant once,
// with one structuredClone, before the hook, plan() and any lock or move. collect and accrue already do this.
// Before the copy, plan() read the request field by field, and the move and the stored claim read it again.
// A getter could then lock one amount and move or store another, so custody and rights fell out of step.
// Synthetic test profile only. No fee amount, rate or split changes. Nothing here is cleared for real funds.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ClaimRequest } from "@bark/ledger";
import type { Grant, LedgerActor, Price } from "../src/session.js";
import { compare, exact, plus, type Exact } from "../src/exact.js";
import { asset, claim, collection, delivery, earning, grant, openSimulation, policy, price } from "./fixtures.synthetic.js";

const now = () => 2000n;
const actor = (role: LedgerActor["role"]): LedgerActor =>
  ({ role, subject: "desk", project: "P", version: "v1", issued: 0n, expires: 100000n });

// Alice holds 10 whole rights and all 10 units are collected, so any claim of 1 to 10 units is fully backed.
function funded() {
  const session = openSimulation(policy(), now);
  session.accrue(earning(10n));
  session.collect(collection(10n));
  return session;
}
type Session = ReturnType<typeof funded>;
const plain = claim(5n);
const approval = grant(plain);

// The state of a fresh funded session, and the state after one plain reservation on it.
const opening = funded().snapshot();
const reference = (() => {
  const session = funded();
  session.reserve(plain, price, approval);
  return session.snapshot();
})();

type Reserve = (session: Session, request: ClaimRequest, quote: Price, approved: Grant) => void;
const handles: [string, Reserve][] = [
  ["host reserve", (s, r, q, g) => s.reserve(r, q, g)],
  ["actor reserve", (s, r, q, g) => s.forActor(() => actor("reservation")).reserve(r, q, g)],
  ["one-leg batch", (s, r, q, g) => s.reserveBatch([{ request: r, price: q, grant: g }])]
];

// Three views of the open reservations must agree after every call. They are the rights locked in lots,
// the liability moved to reserved and the stored request amounts not yet settled or released.
function views(session: Session) {
  const locked = session.snapshot().lots.reduce((sum: Exact, l) => plus(sum, l.locked), exact(0n));
  const moved = session.balance("beneficiary-liabilities", "reserved");
  const view = session.forActor(() => actor("creator")).snapshot();
  assert.ok(view.kind === "claims");
  const stored = view.claims.filter(c => c.status === "reserved" || c.status === "handed-off")
    .reduce((sum, c) => sum + c.amount, 0n);
  return { locked, moved, stored };
}
function assertAgree(session: Session, label: string) {
  const { locked, moved, stored } = views(session);
  assert.equal(compare(locked, exact(moved)), 0n, label + ": locked parts equal the moved liability");
  assert.equal(stored, moved, label + ": the stored request equals the moved liability");
  return moved;
}

// One replacement for each field of the request, the price and the grant. Each is refused when it is the only value read.
// Money fields fail their own checks: the amount is unbacked and the price is under the threshold.
// The grant used with a changing request stays bound to the plain request, so any changed request field also breaks that binding.
const swaps = {
  request: {
    synthetic: false, id: "", projectId: "Q", beneficiaryId: "Bob", beneficiaryInstructionId: "Bob",
    assetOwed: { ...asset, assetId: "B" }, amount: plain.amount + 1_000_000n, idempotencyKey: "",
    conversionConsent: { status: "observed", reference: { id: "c", source: "synthetic", observedAt: "1970-01-01T00:00:00Z" } }
  },
  price: {
    synthetic: false, asset: { ...asset, assetId: "B" }, centsPerUnit: { numerator: 1n, denominator: 1n },
    issued: 3000n, expires: 2000n
  },
  grant: {
    synthetic: false, id: "", approved: false, request: claim(5n, "Bob"), destination: "dest-Bob", issued: 3000n, expires: 2000n
  }
} satisfies {
  request: Record<keyof ClaimRequest, unknown>; price: Record<keyof Price, unknown>; grant: Record<keyof Grant, unknown>
};
type Target = keyof typeof swaps;
const targets: [Target, string][] = (Object.keys(swaps) as Target[])
  .flatMap(target => Object.keys(swaps[target]).map(field => [target, field] as [Target, string]));

// The plain arguments, with one field of one argument put behind a getter.
// Read i (from 0) gives the plain value when plainAt(i) holds, and the swapped value otherwise.
function changing(target: Target, field: string, plainAt: (read: number) => boolean) {
  let reads = 0;
  const args = { request: plain, price, grant: approval };
  const base = args[target] as unknown as Record<string, unknown>;
  const swapped = swaps[target] as Record<string, unknown>;
  const value = Object.defineProperty({ ...base }, field, {
    enumerable: true, get: () => plainAt(reads++) ? base[field] : swapped[field]
  });
  return { args: { ...args, [target]: value } as typeof args, reads: () => reads };
}
// Which read would expose a second read depends on the code under test, so sweep it.
// First the plain value for k reads and then the swap, then the swap for k reads and then plain.
// Before the copy, a first reservation read a field at most 9 times (the amount), so k up to 10 finds every switch.
const counts = Array.from({ length: 11 }, (_, k) => k);
type Schedule = [string, (read: number) => boolean];
const schedules: Schedule[] = [
  ...counts.map((k): Schedule => ["plain for " + k + " reads, then swapped", read => read < k]),
  ...counts.map((k): Schedule => ["swapped for " + k + " reads, then plain", read => read >= k])
];

describe("ledger-reserve-copy-once: reserve reads the caller's request, price and grant once", () => {
  it("a plain reservation locks, moves and stores one amount", () => {
    const session = funded();
    session.reserve(plain, price, approval);
    assert.equal(assertAgree(session, "reserved"), 5n);
    assert.deepEqual(session.snapshot().journal.at(-1),
      { id: plain.idempotencyKey, fundClass: "beneficiary-liabilities", asset, from: "available", to: "reserved", units: 5n });
    // A retry with equal copies is the same reservation, so it changes nothing.
    session.reserve(structuredClone(plain), structuredClone(price), structuredClone(approval));
    assert.deepEqual(session.snapshot(), reference);
    session.settle(delivery(5n));
    assert.equal(assertAgree(session, "settled"), 0n);
  });

  it("a changing field reserves the one checked reading or nothing", () => {
    for (const [target, field] of targets) for (const [schedule, plainAt] of schedules) {
      for (const [handleName, reserve] of handles) for (const replay of [false, true]) {
        const label = target + "." + field + ", " + schedule + ", " + handleName + (replay ? ", replay" : ", first");
        const session = funded();
        if (replay) session.reserve(plain, price, approval);
        const before = replay ? reference : opening;
        const { args } = changing(target, field, plainAt);
        try { reserve(session, args.request, args.price, args.grant); } catch {
          assert.deepEqual(session.snapshot(), before, label + ": a refusal records nothing");
        }
        assertAgree(session, label);
        // Refused, or reserved as the plain reading. The plain arguments then reserve afresh or replay.
        assert.doesNotThrow(() => reserve(session, plain, price, approval), label);
        assert.deepEqual(session.snapshot(), reference, label);
      }
    }
  });

  it("reserve reads each field of the caller's objects once", () => {
    // On the host handle nothing but reserve reads the objects it is given.
    for (const [target, field] of targets) for (const [schedule, plainAt] of schedules) {
      const session = funded();
      const { args, reads } = changing(target, field, plainAt);
      try { session.reserve(args.request, args.price, args.grant); } catch { /* the outcome is pinned by the test above */ }
      assert.equal(reads(), 1, target + "." + field + ", " + schedule);
    }
    // A request that the grant also holds is still read once, because all three are copied together.
    for (const [schedule, plainAt] of schedules) {
      const session = funded();
      const { args, reads } = changing("request", "amount", plainAt);
      try { session.reserve(args.request, price, { ...approval, request: args.request }); } catch { /* pinned below */ }
      assert.equal(reads(), 1, "shared request, " + schedule);
    }
  });

  it("an amount that changes between reads never splits locked parts from the moved liability", () => {
    // Both readings are backed in full, so only the grant binding can refuse the second one.
    for (const shared of [false, true]) for (const [schedule, plainAt] of schedules) {
      for (const [handleName, reserve] of handles) {
        const label = (shared ? "grant holds the changing request" : "grant holds the plain request") + ", " + schedule + ", " + handleName;
        const session = funded();
        let reads = 0;
        const request = Object.defineProperty({ ...plain }, "amount", { enumerable: true, get: () => plainAt(reads++) ? 5n : 7n });
        try { reserve(session, request, price, shared ? { ...approval, request } : approval); } catch { /* checked below */ }
        const reserved = assertAgree(session, label);
        // A grant bound to 5 units admits only 5. A grant that holds the request itself admits the one reading of it.
        assert.ok(shared ? [0n, 5n, 7n].includes(reserved) : [0n, 5n].includes(reserved), label + ": reserved " + reserved);
        if (reserved === 0n) continue;
        // The stored amount settles the whole reservation: every part unlocks and nothing stays reserved.
        session.settle(delivery(reserved));
        assert.equal(assertAgree(session, label + ", settled"), 0n);
        const remaining = session.snapshot().lots.reduce((sum: Exact, l) => plus(sum, l.remaining), exact(0n));
        assert.equal(compare(remaining, exact(10n - reserved)), 0n, label + ": the delivered rights are discharged");
      }
    }
  });

  it("a proxy, toJSON, inherited or hidden field is refused", () => {
    const { amount, ...rest } = plain;
    let reads = 0;
    // Each request shape is held by its own grant too, so only the copy can refuse it.
    const shapes: [string, () => ClaimRequest, RegExp | { name: string }][] = [
      // A proxy answers each read afresh. This one raises the amount after its third read.
      ["a proxy", () => new Proxy({ ...plain }, {
        get: (target, key, receiver) => key === "amount" && reads++ >= 3 ? 7n : Reflect.get(target, key, receiver)
      }), { name: "DataCloneError" }],
      // With toJSON, the fingerprints that bind the grant and the replay could see fields other than those plan() reads.
      ["a toJSON method", () => ({ ...plain, toJSON: () => ({ ...plain, amount: 7n }) }), { name: "DataCloneError" }],
      // The fingerprints and the stored request both leave out inherited and non-enumerable fields.
      // Before the copy, such an amount was locked and moved, but settling it held the scope and releasing it left the units reserved.
      ["an inherited amount getter", () => Object.assign(Object.create({ get amount() { return amount; } }), rest),
        /invalid claim/],
      ["a hidden amount field", () => Object.defineProperty({ ...rest }, "amount", { value: amount, enumerable: false }) as ClaimRequest,
        /invalid claim/]
    ];
    for (const [shapeName, make, refusal] of shapes) for (const [handleName, reserve] of handles) {
      const label = shapeName + ", " + handleName;
      const session = funded();
      const before = session.snapshot();
      reads = 0;
      const request = make();
      assert.throws(() => reserve(session, request, price, { ...approval, request }), refusal, label);
      assert.deepEqual(session.snapshot(), before, label + ": a refusal records nothing");
      reserve(session, plain, price, approval);
      assert.deepEqual(session.snapshot(), reference, label);
    }
  });
});
