import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fc from "fast-check";
import { canonicalJson, quoteHash } from "../src/index.js";
import type { Quote } from "../src/index.js";
import { syntheticQuote } from "./fixtures/quote.synthetic.js";

type Dict = Record<string, unknown>;

function reverseKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reverseKeys);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, reverseKeys(item)]));
  }
  return value;
}

function leafPaths(value: unknown, prefix: string[] = []): string[][] {
  if (value === null || typeof value !== "object") return [prefix];
  return Object.entries(value).flatMap(([key, item]) => leafPaths(item, [...prefix, key]));
}

function change(value: unknown, path: string): unknown {
  if (typeof value === "bigint") return value + 1n;
  if (typeof value === "number") return value + 1;
  // Keep the discriminants natural (other strings are opaque text).
  if (path === "action") return "buy";
  if (path === "route.kind") return "directPool";
  if (path === "reserve.graduationFunding") return "unknown";
  if (typeof value === "string") return value + "-changed";
  throw new Error("unexpected fixture leaf at " + path);
}

test("canonical JSON sorts keys recursively, including integer-like keys, and preserves array order", () => {
  const value = { z: [{ b: 2n, a: 1n }, true, null], "2": "two", "10": "ten", a: { "\n": "a\"b" } };
  const expected = '{"10":"ten","2":"two","a":{"\\n":"a\\"b"},"z":[{"a":"1","b":"2"},true,null]}';
  assert.equal(canonicalJson(value), expected);
  assert.equal(canonicalJson(reverseKeys(value)), expected);
  assert.notEqual(canonicalJson([1, 2]), canonicalJson([2, 1]));
});

test("bigints encode as exact decimal strings, not lossy numbers", () => {
  assert.equal(canonicalJson({ large: 123456789012345678901234567890n, negative: -1n, zero: 0n }),
    '{"large":"123456789012345678901234567890","negative":"-1","zero":"0"}');
  assert.equal(canonicalJson(17n), canonicalJson("17"));
  assert.notEqual(canonicalJson(17n), canonicalJson(17));
});

test("quote hash is stable under reordered keys and is precisely SHA-256 of canonical wire JSON", () => {
  const quote = syntheticQuote();
  const reordered = reverseKeys(quote) as Quote;
  assert.equal(quoteHash(quote), quoteHash(reordered));
  assert.match(quoteHash(quote), /^[0-9a-f]{64}$/);
  assert.equal(quoteHash(quote), createHash("sha256").update(canonicalJson(quote), "utf8").digest("hex"));
});

test("quote hash changes for every individual leaf of every quote field", () => {
  const quote = syntheticQuote();
  const original = quoteHash(quote);
  const paths = leafPaths(quote);
  assert.ok(paths.length > 100, "exercise nested money, fee and retry terms");
  for (const parts of paths) {
    const modified = syntheticQuote() as unknown as Dict;
    const key = parts.at(-1)!;
    const parent = parts.slice(0, -1).reduce((node, part) => node[part] as Dict, modified);
    parent[key] = change(parent[key], parts.join("."));
    assert.notEqual(quoteHash(modified as unknown as Quote), original, parts.join("."));
  }
});

test("quote hash distinguishes optional presence, explicit unknown, and array order", () => {
  const quote = syntheticQuote();
  const original = quoteHash(quote);
  const { orderEntryPreview: _preview, ...withoutPreview } = quote;
  assert.notEqual(quoteHash(withoutPreview), original);
  assert.notEqual(quoteHash({ ...quote, orderEntryPreview: "unknown" }), original);
  assert.notEqual(quoteHash({ ...quote, waterfall: { ...quote.waterfall, service: "unknown" } }), original);
  assert.notEqual(quoteHash({ ...quote, totalPotentialDebit: [...quote.totalPotentialDebit].reverse() }), original);
});

test("canonical JSON rejects unsupported values rather than dropping or conflating them", () => {
  const cycle: Dict = {};
  cycle.self = cycle;
  const withGetter = { get value() { throw new Error("must not invoke getter"); } };
  const withHidden = Object.defineProperty({}, "hidden", { value: 1 });
  const sparse = new Array(1);
  const extraArrayField = Object.assign([1], { extra: 2 });
  for (const value of [
    undefined, NaN, Infinity, -Infinity, Symbol("x"), () => {}, new Date(0), new Map(),
    { absent: undefined }, { [Symbol("hidden")]: 1 }, withGetter, withHidden, sparse, extraArrayField, cycle,
  ]) {
    assert.throws(() => canonicalJson(value), TypeError);
  }
  // Shared references are ordinary JSON data, not cycles.
  const shared = { a: 1 };
  assert.equal(canonicalJson([shared, shared]), '[{"a":1},{"a":1}]');
});

test("canonical JSON round-trips bounded nested wire data, regardless of insertion order", () => {
  const rows = fc.array(fc.record({
    label: fc.string({ maxLength: 24 }),
    units: fc.bigInt({ min: -(1n << 128n), max: 1n << 128n }),
    observations: fc.array(fc.oneof(fc.integer(), fc.boolean(), fc.constant(null)), { maxLength: 6 }),
  }), { maxLength: 8 });
  fc.assert(fc.property(rows, items => {
    const data = { synthetic: true, "10": items, "2": { empty: [], missing: "unknown" } };
    const wire = canonicalJson(data);
    const expected = JSON.parse(JSON.stringify(data, (_key, value) =>
      typeof value === "bigint" ? value.toString(10) : value));
    assert.deepEqual(JSON.parse(wire), expected);
    assert.equal(canonicalJson(reverseKeys(data)), wire);
    assert.equal(canonicalJson(JSON.parse(wire)), wire);
  }), { seed: 20261204, numRuns: 100 });
});

test("canonical JSON preserves escaped Unicode, lexical key order and empty containers in null-prototype records", () => {
  const data: Dict = Object.create(null);
  data["\uE000"] = Object.freeze([]);
  data["😀"] = {};
  data['quote"\n'] = "\\\u0000";
  data.a = null;
  Object.freeze(data);
  assert.equal(canonicalJson(data), '{"a":null,"quote\\"\\n":"\\\\\\u0000","😀":{},"\uE000":[]}');
});

test("quote hash preserves single-unit changes to large amounts and exact fraction witnesses", () => {
  const quote = syntheticQuote();
  const large = (1n << 128n) + 10n;
  const withTerms = (units: bigint, numerator: bigint, denominator: bigint): Quote => ({
    ...quote,
    minimumReceipt: { ...quote.minimumReceipt, units },
    waterfall: {
      ...quote.waterfall,
      service: { amount: quote.minimumReceipt, exactUnits: { numerator, denominator } },
    },
  });
  const base = withTerms(large, large, large);
  const wire = JSON.parse(canonicalJson(base));
  assert.equal(wire.minimumReceipt.units, large.toString(10));
  assert.deepEqual(wire.waterfall.service.exactUnits, { numerator: large.toString(10), denominator: large.toString(10) });
  const digest = quoteHash(base);
  assert.notEqual(quoteHash(withTerms(large + 1n, large, large)), digest);
  assert.notEqual(quoteHash(withTerms(large, large + 1n, large)), digest);
  assert.notEqual(quoteHash(withTerms(large, large, large + 1n)), digest);
});

test("quote hashes distinguish unknown costs, explicitly empty costs and a known zero amount", () => {
  const quote = syntheticQuote();
  const zero = { ...quote.minimumReceipt, units: 0n };
  const unknown = quoteHash({ ...quote, costs: { ...quote.costs, actualCost: "unknown" } });
  const empty = quoteHash({ ...quote, costs: { ...quote.costs, actualCost: [] } });
  const knownZero = quoteHash({ ...quote, costs: { ...quote.costs, actualCost: [zero] } });
  assert.equal(new Set([unknown, empty, knownZero]).size, 3);
});

test("canonical JSON rejects malformed nested arrays without reading accessors", () => {
  let reads = 0;
  const getter = Object.defineProperty([1n], "0", {
    get() { reads++; return 1n; },
  });
  const hidden = Object.defineProperty([1n], "0", { enumerable: false });
  const symbolField = Object.assign([1n], { [Symbol("extra")]: true });
  const nonIndexField = Object.assign([1n], { "00": 2n });
  const arrayCycle: unknown[] = [];
  arrayCycle.push(arrayCycle);
  const mixedCycle = { items: [] as unknown[] };
  mixedCycle.items.push(mixedCycle);
  for (const items of [getter, hidden, symbolField, nonIndexField, arrayCycle, mixedCycle, [NaN]]) {
    assert.throws(() => canonicalJson({ items }), TypeError);
  }
  assert.equal(reads, 0);
});

test("canonical JSON rejects non-plain array instances instead of normalizing exotic objects", () => {
  class CustomArray extends Array<bigint> {}
  const values = new CustomArray();
  values.push(1n);
  assert.throws(() => canonicalJson(values), TypeError);
});

test("quote hash rejects an explicitly undefined optional field, not just unsupported top-level input", () => {
  const quote = syntheticQuote();
  assert.throws(() => quoteHash({ ...quote, orderEntryPreview: undefined }), TypeError);
});
