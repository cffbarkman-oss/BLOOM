// ledger-collect-copy-once (#324 follow-up). collect copies the caller's collection once, with
// structuredClone, before it checks the custody manifest and moves money. accrue already does this.
// Before the copy, a getter could pass the manifest check with one value and book another.
// Synthetic test profile only. No fee amount, rate or split changes. Nothing here is cleared for real funds.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Collection, LedgerActor } from "../src/session.js";
import { asset, collection, openSimulation, policy } from "./fixtures.synthetic.js";

const now = () => 2000n;
const observer: LedgerActor = { role: "observer", subject: "watcher", project: "P", version: "v1", issued: 0n, expires: 100000n };
// No custody bucket is zero, so collect makes all four moves.
const plain: Collection = { ...collection(5n), referral: 3n, operating: 2n, restricted: 1n, grossDebit: 11n };

function booked(...collections: Collection[]) {
  const session = openSimulation(policy(), now);
  for (const c of collections) session.collect(c);
  return session.snapshot();
}
// The state after one plain collection on a fresh session.
const reference = booked(plain);

// One replacement per field of Collection. Each is refused when it is the only value read.
// The amounts break the manifest sum. Every other field fails its own identity or scope check.
// A collection that is read once can therefore only book the plain amounts or nothing at all.
// Money fields come first. On the old code, the first failure is then a booked amount nobody checked.
const swapped: Record<keyof Collection, unknown> = {
  creator: plain.creator + 1_000_000n, operating: plain.operating + 1_000_000n,
  restricted: plain.restricted + 1_000_000n, referral: plain.referral + 1_000_000n,
  grossDebit: plain.grossDebit + 1_000_000n, vault: "other-vault", effectId: JSON.stringify(["other", "0"]),
  manifest: { ...plain.manifest, signature: "other" }, synthetic: false, finalized: false, verdict: "unknown",
  project: "Q", asset: { ...asset, assetId: "B" }
};
const fields = Object.keys(swapped) as (keyof Collection)[];

// The plain collection with one field behind a getter. Read i (from 0) gives the plain value when plainAt(i) holds.
function changing(field: keyof Collection, plainAt: (read: number) => boolean) {
  let reads = 0;
  const value = Object.defineProperty({ ...plain }, field, {
    enumerable: true, get: () => plainAt(reads++) ? plain[field] : swapped[field]
  });
  return { value, reads: () => reads };
}
// Which read would expose a second read depends on the code under test, so sweep it.
// First the plain value for k reads and then the swap, then the swap for k reads and then plain.
const counts = Array.from({ length: 11 }, (_, k) => k);
const schedules: [string, (read: number) => boolean][] = [
  ...counts.map(k => ["plain for " + k + " reads, then swapped", (read: number) => read < k] as [string, (read: number) => boolean]),
  ...counts.map(k => ["swapped for " + k + " reads, then plain", (read: number) => read >= k] as [string, (read: number) => boolean])
];
const handles = [["host handle", false], ["actor handle", true]] as const;

describe("ledger-collect-copy-once: collect reads the caller's collection once", () => {
  it("a plain collection books its four amounts once", () => {
    const session = openSimulation(policy(), now);
    session.collect(plain);
    // The same physical collection again is a duplicate and moves nothing.
    session.collect(structuredClone(plain));
    const move = (fundClass: string, to: string, units: bigint) =>
      ({ id: plain.effectId, fundClass, asset, from: "external", to, units });
    assert.deepEqual(session.snapshot().journal, [
      move("beneficiary-liabilities", "available", 5n), move("beneficiary-liabilities", "referral", 3n),
      move("bark-operating-money", "available", 2n), move("restricted-programme-funds", "available", 1n)
    ]);
    assert.deepEqual(session.snapshot(), reference);
  });

  it("a changing field books the one checked reading or nothing", () => {
    for (const field of fields) for (const [schedule, plainAt] of schedules) for (const [handleName, actor] of handles) {
      const label = field + ", " + schedule + ", " + handleName;
      const session = openSimulation(policy(), now);
      const handle = actor ? session.forActor(() => observer) : session;
      const before = session.snapshot();
      try { handle.collect(changing(field, plainAt).value); } catch {
        assert.deepEqual(session.snapshot(), before, label + ": a refusal records nothing");
      }
      // Refused, or booked as the plain reading. The plain collection then books afresh or is a duplicate.
      assert.doesNotThrow(() => handle.collect(plain), label);
      assert.deepEqual(session.snapshot(), reference, label);
    }
  });

  it("collect reads each field of the caller's object once", () => {
    // On the host handle nothing but collect reads the object it is given.
    for (const field of fields) for (const [schedule, plainAt] of schedules) {
      const session = openSimulation(policy(), now);
      const { value, reads } = changing(field, plainAt);
      try { session.collect(value); } catch { /* the outcome is pinned by the test above */ }
      assert.equal(reads(), 1, field + ", " + schedule);
    }
  });

  it("a replay with a changing effect id never books twice", () => {
    for (const [schedule, plainAt] of schedules) for (const [handleName, actor] of handles) {
      const label = "effectId, " + schedule + ", " + handleName;
      const session = openSimulation(policy(), now);
      const handle = actor ? session.forActor(() => observer) : session;
      handle.collect(plain);
      // The replay is a duplicate when its one read gives the booked id.
      // Otherwise it is refused as an identity mismatch.
      try { handle.collect(changing("effectId", plainAt).value); } catch (error) {
        assert.match(String(error), /incomplete effect identity/, label);
      }
      assert.deepEqual(session.snapshot(), reference, label);
    }
  });

  it("a proxy, toJSON, inherited or hidden field is refused", () => {
    const { creator, ...rest } = plain;
    const more = creator + 1_000_000n;
    let reads = 0;
    const shapes: [string, () => unknown, RegExp | { name: string }][] = [
      // A proxy answers each read afresh. This one raises the creator amount after its third read.
      ["a proxy", () => new Proxy({ ...plain }, {
        get: (target, key, receiver) => key === "creator" && reads++ >= 3 ? more : Reflect.get(target, key, receiver)
      }), { name: "DataCloneError" }],
      // With toJSON, the stored payload could name amounts other than the booked ones.
      ["a toJSON method", () => ({ ...plain, toJSON: () => ({ ...plain, creator: more }) }), { name: "DataCloneError" }],
      // The stored payload leaves out inherited and non-enumerable fields. Neither kind may back a move.
      ["an inherited creator getter", () => Object.assign(Object.create({ get creator() { return creator; } }), rest),
        /incomplete custody manifest/],
      ["a hidden creator field", () => Object.defineProperty({ ...rest }, "creator", { value: creator, enumerable: false }),
        /incomplete custody manifest/]
    ];
    for (const [shapeName, make, refusal] of shapes) for (const [handleName, actor] of handles) {
      const label = shapeName + ", " + handleName;
      const session = openSimulation(policy(), now);
      const handle = actor ? session.forActor(() => observer) : session;
      const before = session.snapshot();
      reads = 0;
      assert.throws(() => handle.collect(make() as Collection), refusal, label);
      assert.deepEqual(session.snapshot(), before, label + ": a refusal records nothing");
      handle.collect(plain);
      assert.deepEqual(session.snapshot(), reference, label);
    }
  });
});
