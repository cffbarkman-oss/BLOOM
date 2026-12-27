import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import type { Evidence } from "@bark/evidence";
import { assertEvidence, marketCopy } from "../src/data.js";
import { fact, missing, synthetic as fixture } from "./fixtures/domain.synthetic.js";

const synthetic = true;
const runs = (seed: number) => ({ seed, numRuns: 200, verbose: true as const });
/** Matches the class and the whole message, never a substring. */
const typeError = (message: string) => ({ name: "TypeError", message });
const NOT_PLAIN = typeError("Marketplace response requires plain finite data");
const DISALLOWED = typeError("Marketplace response contains a disallowed field");
const COVERAGE = typeError("Invalid coverage");
const PREDICTION = typeError("Marketplace accepts observations only");
const KIND = typeError("Invalid observation kind");
const VALUE = typeError("Invalid observed value");
const MISSING = typeError("Invalid missing evidence state");

/** Refused at the root, as a record field and as a list item. */
function refusedEverywhere(value: unknown, error: typeof NOT_PLAIN, label: string): void {
  for (const input of [value, { synthetic, nested: { value } }, { synthetic, list: [0, value] }])
    assert.throws(() => marketCopy(input), error, label);
}

/** Evidence as an untyped caller could hand it over. */
const altered = (entry: Evidence<number>, fields: Record<string, unknown>) =>
  ({ ...entry, ...fields }) as unknown as Evidence<number>;
const neverCalled = (): boolean => assert.fail("the value check ran on evidence it must not see");

test("marketCopy refuses every value that is not finite plain data", () => {
  const cases: readonly (readonly [string, unknown])[] = [
    ["NaN", NaN], ["Infinity", Infinity], ["-Infinity", -Infinity], ["undefined", undefined],
    ["function", () => 1], ["symbol", Symbol("synthetic")],
    ["Date", new Date(0)], ["Map", new Map([["a", 1]])], ["Set", new Set([1])], ["RegExp", /a/],
    ["Error", new Error("synthetic")], ["Uint8Array", new Uint8Array(2)], ["boxed number", Object(1)],
  ];
  for (const [label, value] of cases) refusedEverywhere(value, NOT_PLAIN, label);
});

test("marketCopy refuses instances and inherited fields that cloning would flatten", () => {
  class Quote { readonly amount = 1n; }
  class Rows extends Array<number> {}
  // The premise: a clone of each input looks plain, so only the input itself tells.
  assert.equal(Object.getPrototypeOf(structuredClone(new Quote())), Object.prototype);
  assert.equal(Object.getPrototypeOf(structuredClone(Rows.of(1))), Array.prototype);

  refusedEverywhere(new Quote(), NOT_PLAIN, "class instance");
  refusedEverywhere(Rows.of(1), NOT_PLAIN, "array subclass");
  refusedEverywhere(Object.create({ safe: true }), NOT_PLAIN, "inherited approval badge");
});

test("marketCopy refuses an accessor without running it", () => {
  let reads = 0;
  const record = { synthetic, get amount() { reads++; return 1; } };
  assert.throws(() => marketCopy(record), NOT_PLAIN);
  assert.throws(() => marketCopy([record]), NOT_PLAIN);
  assert.equal(reads, 0);
});

test("marketCopy refuses cycles but keeps a value shared between two fields", () => {
  const record: Record<string, unknown> = { synthetic };
  record.self = record;
  assert.throws(() => marketCopy(record), NOT_PLAIN);
  const list: unknown[] = [];
  list.push([list]);
  assert.throws(() => marketCopy(list), NOT_PLAIN);

  const shared = { count: 1 };
  assert.deepEqual(marketCopy({ synthetic, a: shared, b: [shared] }), { synthetic, a: { count: 1 }, b: [{ count: 1 }] });
});

test("marketCopy refuses disallowed fields in every spelling, depth and value", () => {
  const names = [
    "safe", "verified", "trusted", "paidplacement", "sponsoredrank",
    "SAFE", "Verified", "paidPlacement", "paid_placement", "paid-placement", "Paid Placement",
    "sponsored_Rank", "_trusted_", "ｓａｆｅ",
  ];
  for (const name of names) {
    // A badge is refused by its name, so a false, null or malformed value does not excuse it.
    for (const value of [true, false, null, NaN]) refusedEverywhere({ [name]: value }, DISALLOWED, name);
  }
  assert.throws(() => marketCopy(Object.assign([1], { verified: true })), DISALLOWED);

  // The rule matches whole field names: neither wording in values nor longer names.
  const allowed = { synthetic, note: "verified", safety: "unknown", unverified: true, rank: 1 };
  assert.deepEqual(marketCopy(allowed), allowed);
});

test("marketCopy accepts exact plain data and ignores hidden fields", () => {
  for (const value of [null, "", "text", true, false, 0, -1.5, Number.MAX_VALUE, 2n ** 64n, [], {}])
    assert.deepEqual(marketCopy(value), value);

  const bare = Object.assign(Object.create(null) as Record<string, unknown>, { amount: 1n });
  const copied = marketCopy(bare);
  assert.deepEqual(copied, { amount: 1n });
  assert.notEqual(copied, bare);

  // Neither field is published, so neither can carry a badge out.
  const hidden = Object.defineProperty({ synthetic, [Symbol("safe")]: true }, "safe", { value: true, enumerable: false });
  assert.deepEqual(Reflect.ownKeys(marketCopy(hidden)), ["synthetic"]);
});

test("marketCopy returns a deep copy isolated in both directions (seed 251601)", () => {
  const json = fc.jsonValue({ maxDepth: 4 });
  const containers = (value: unknown, found = new Set<unknown>()): Set<unknown> => {
    if (typeof value === "object" && value !== null) {
      found.add(value);
      for (const child of Object.values(value)) containers(child, found);
    }
    return found;
  };
  fc.assert(fc.property(json, fc.bigInt(), (value, amount) => {
    const record = { synthetic, amount, items: [value] };
    const before = structuredClone(record);
    const copy = marketCopy(record);
    assert.deepEqual(copy, before);
    assert.deepEqual(record, before);
    const originals = containers(record);
    for (const container of containers(copy)) assert.ok(!originals.has(container));
  }), runs(251601));

  const frozen = Object.freeze({ synthetic, detail: Object.freeze({ counts: Object.freeze([1, 2]) }) });
  const copy = marketCopy(frozen) as unknown as { detail: { counts: number[] } };
  copy.detail.counts.push(3);
  assert.deepEqual(copy.detail.counts, [1, 2, 3]);
  assert.deepEqual(frozen.detail.counts, [1, 2]);
});

test("assertEvidence refuses impossible coverage for every evidence state", () => {
  const bad = [-1, -Number.MIN_VALUE, 0.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1, "1", 1n, undefined];
  const entries = [fact(1), missing<number>("unknown"), missing<number>("unavailable")];
  for (const entry of entries) {
    for (const count of bad) {
      for (const coverage of [{ examined: count, total: null }, { examined: null, total: count }, { examined: count, total: count }])
        assert.throws(() => assertEvidence(altered(entry, { coverage }), neverCalled), COVERAGE, String(count));
    }
    for (const [examined, total] of [[1, 0], [11, 10], [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER - 1]])
      assert.throws(() => assertEvidence(altered(entry, { coverage: { examined, total } }), neverCalled), COVERAGE);
  }
});

test("assertEvidence accepts coverage up to its exact bounds", () => {
  const max = Number.MAX_SAFE_INTEGER;
  const pairs = [[0, 0], [0, 1], [10, 10], [max, max], [null, null], [max, null], [null, 0]];
  for (const [examined, total] of pairs) {
    for (const entry of [fact(1), missing<number>()])
      assert.doesNotThrow(() => assertEvidence(altered(entry, { coverage: { examined, total } }), Number.isSafeInteger));
  }
});

test("assertEvidence refuses predictions in any state before reading the value", () => {
  for (const entry of [fact(1), missing<number>("unknown"), missing<number>("unavailable")]) {
    const prediction = altered(entry, { kind: "prediction", horizonSeconds: 60, calibrationReference: "synthetic-calibration" });
    assert.throws(() => assertEvidence(prediction, neverCalled), PREDICTION);
  }
});

test("assertEvidence accepts the three observation kinds and no other", () => {
  for (const kind of ["fact", "interpretation", "risk"]) {
    assert.doesNotThrow(() => assertEvidence(altered(fact(1), { kind }), Number.isSafeInteger));
    assert.doesNotThrow(() => assertEvidence(altered(missing(), { kind }), neverCalled));
  }
  for (const kind of ["measurement", "Fact", "fact ", "", "Prediction", null, undefined, ["fact"]])
    assert.throws(() => assertEvidence(altered(fact(1), { kind }), neverCalled), KIND, String(kind));
});

test("assertEvidence passes an observed value to the caller's check exactly once", () => {
  const seen: number[] = [];
  assertEvidence(fact(7), value => { seen.push(value); return true; });
  assert.deepEqual(seen, [7]);
  assert.throws(() => assertEvidence(fact(7), () => false), VALUE);
  for (const value of [-1, 1.5, NaN, null, "7"])
    assert.throws(() => assertEvidence(altered(fact(7), { value }), count => Number.isSafeInteger(count) && count >= 0), VALUE);
  // A failing check reports its own error; it is never turned into a pass.
  assert.throws(() => assertEvidence(fact(7), () => { throw new RangeError("synthetic check failure"); }),
    { name: "RangeError", message: "synthetic check failure" });
});

test("assertEvidence refuses a missing state that carries a value or has no name", () => {
  for (const state of ["unknown", "unavailable"] as const) {
    assert.equal(missing<number>(state).value, null);
    // Zero, false and undefined are values: a missing observation is null and nothing else.
    for (const value of [0, 1, "", false, undefined])
      assert.throws(() => assertEvidence(altered(missing(state), { value }), neverCalled), MISSING, String(value));
  }
  for (const state of ["stale", "Observed", "", null, undefined])
    assert.throws(() => assertEvidence(altered(missing(), { state }), neverCalled), MISSING, String(state));
});

test("assertEvidence returns nothing and leaves valid entries unchanged", () => {
  const entries = [fact(1), missing<number>("unknown"), missing<number>("unavailable")];
  for (const entry of entries) {
    // An unfrozen copy: a write would succeed here instead of throwing.
    const open = structuredClone(entry);
    assert.equal(assertEvidence(open, Number.isSafeInteger), undefined);
    assert.deepEqual(open, entry);
  }
  assert.deepEqual(entries[0]?.coverage, fixture.context.coverage);
});
