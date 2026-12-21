import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fc from "fast-check";
import { canonicalJson, quoteHash } from "../src/index.js";
import type { Quote } from "../src/index.js";
import { syntheticQuote } from "./fixtures/quote.synthetic.js";

// Offline synthetic inputs only: fixed fast-check seeds, no clock, no network, no environment reads.
const seed = 20261219;
// The documented nesting limit of canonicalJson (MAX_CANONICAL_JSON_DEPTH in src/hash.ts).
const LIMIT = 64;
// quoteHash(syntheticQuote()) as computed on main before this hardening (commit 90c61ca2).
const pinnedSyntheticQuoteHash = "8d8fc1feb64d2aa8f4ccfeefffffb13befd95138605666073439e0fd495fb3f0";

const tooDeep = { name: "TypeError", message: /^canonical JSON nests deeper than 64 arrays or objects$/ };
const loneInString = { name: "TypeError", message: /^lone UTF-16 surrogate in canonical JSON string$/ };
const loneInKey = { name: "TypeError", message: /^lone UTF-16 surrogate in canonical JSON object field$/ };

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** The ES2024 runtime check; the TypeScript lib here stops at ES2022. */
function isWellFormed(text: string): boolean {
  return (text as unknown as { isWellFormed(): boolean }).isWellFormed();
}

/**
 * Independent reference for the encoding before this change: sorted keys, ordered arrays,
 * decimal-string bigints, JSON.stringify escaping. Written without canonicalJson.
 */
function reference(value: unknown): string {
  if (typeof value === "bigint") return JSON.stringify(value.toString(10));
  if (Array.isArray(value)) return "[" + value.map(reference).join(",") + "]";
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return "{" + Object.keys(record).sort().map(key => JSON.stringify(key) + ":" + reference(record[key])).join(",") + "}";
  }
  return JSON.stringify(value);
}

/** Arrays and objects on the longest path from the outer value (a scalar has depth 0). */
function depthOf(value: unknown): number {
  if (value === null || typeof value !== "object") return 0;
  const children: unknown[] = Array.isArray(value) ? value : Object.values(value);
  return 1 + children.reduce<number>((deepest, child) => Math.max(deepest, depthOf(child)), 0);
}

/** `levels` arrays around `leaf`, built without recursion: nestedArrays(2, 1) is [[1]]. */
function nestedArrays(levels: number, leaf: unknown = null): unknown {
  let value = leaf;
  for (let level = 0; level < levels; level++) value = [value];
  return value;
}

/** `levels` objects around `leaf`: nestedObjects(2, 1) is {"a":{"a":1}}. */
function nestedObjects(levels: number, leaf: unknown = null): unknown {
  let value = leaf;
  for (let level = 0; level < levels; level++) value = { a: value };
  return value;
}

/** Alternating arrays and null-prototype objects, `levels` in all. */
function nestedMixed(levels: number, leaf: unknown = null): unknown {
  let value = leaf;
  for (let level = 0; level < levels; level++) {
    if (level % 2 === 0) {
      value = [value];
    } else {
      const record: Record<string, unknown> = Object.create(null);
      record.k = value;
      value = record;
    }
  }
  return value;
}

// Each string holds at least one UTF-16 code unit in D800-DFFF that is not half of a valid pair.
const loneSurrogates: ReadonlyArray<readonly [label: string, text: string]> = [
  ["lone high surrogate", "\uD800"],
  ["lone low surrogate", "\uDFFF"],
  ["highest high surrogate alone", "\uDBFF"],
  ["lowest low surrogate alone", "\uDC00"],
  ["pair in reversed order", "\uDE80\uD83D"],
  ["high surrogate at the end", "price\uD83D"],
  ["low surrogate at the start", "\uDE80price"],
  ["high surrogate before a letter", "\uD83Dx"],
  ["two high surrogates", "\uD83D\uD83D"],
  ["valid pair then a stray low surrogate", "\uD83D\uDE80\uDE80"],
  ["stray high surrogate then a valid pair", "\uD83D\uD83D\uDE80"],
];

// Well-formed strings that need surrogate pairs; their encoding must not change at all.
const validPairs: ReadonlyArray<readonly [label: string, text: string]> = [
  ["rocket emoji", "\uD83D\uDE80"],
  ["grinning face", "😀"],
  ["first astral code point", "\u{10000}"],
  ["last Unicode code point", "\u{10FFFF}"],
  ["pairs between letters", "a\uD83D\uDE80b😀c"],
  ["two adjacent pairs", "\uD83D\uDE80\uD83D\uDE80"],
  ["private use next to a pair", "\uE000\u{1F680}"],
];

test("the lone-surrogate samples are ill-formed and the pair samples well-formed, per the runtime", () => {
  for (const [label, text] of loneSurrogates) assert.equal(isWellFormed(text), false, label);
  for (const [label, text] of validPairs) assert.equal(isWellFormed(text), true, label);
});

test("canonical JSON refuses a lone surrogate in a string value, at the top level or nested", () => {
  for (const [label, text] of loneSurrogates) {
    const record: Record<string, unknown> = Object.create(null);
    record.note = text;
    for (const value of [text, [1n, text], { a: { b: [true, text] } }, record, nestedArrays(LIMIT - 1, text)]) {
      assert.throws(() => canonicalJson(value), loneInString, label);
    }
  }
});

test("canonical JSON refuses a lone surrogate in an object key, also in null-prototype records", () => {
  for (const [label, text] of loneSurrogates) {
    const record: Record<string, unknown> = Object.create(null);
    record[text] = 1;
    for (const value of [{ [text]: "fine" }, { fine: { [text]: null } }, [record], { z: 1, [text]: 2, a: 3 }]) {
      assert.throws(() => canonicalJson(value), loneInKey, label);
    }
  }
});

test("quoteHash fails closed on a lone surrogate in any of the quote text fields", () => {
  const quote = syntheticQuote();
  const altered: Quote[] = [
    { ...quote, id: quote.id + "\uD800" },
    { ...quote, cancellationConditions: "\uDFFF" + quote.cancellationConditions },
    { ...quote, route: { ...quote.route, id: "\uDE80\uD83D" } } as Quote,
  ];
  for (const value of altered) assert.throws(() => quoteHash(value), loneInString);
  // Why: UTF-8 has no form for a lone surrogate, so every one of them collapses into U+FFFD.
  const replacement = Buffer.from("\uFFFD", "utf8");
  for (const [label, text] of loneSurrogates.slice(0, 4)) {
    assert.deepEqual(Buffer.from(text, "utf8"), replacement, label);
  }
});

test("valid surrogate pairs serialize unchanged, raw and unescaped, in string values and object keys", () => {
  for (const [label, text] of validPairs) {
    assert.equal(canonicalJson(text), JSON.stringify(text), label);
    assert.ok(!canonicalJson(text).includes("\\u"), label + " is not escaped");
    const value = { [text]: [text, { inner: text }], plain: 1n };
    assert.equal(canonicalJson(value), reference(value), label);
  }
  assert.equal(canonicalJson({ "\uD83D\uDE80": "\uD83D\uDE80" }), '{"🚀":"🚀"}');
  // Keys still sort by UTF-16 code units: U+E000 sorts after the pair that starts with D83D.
  assert.equal(canonicalJson({ "\uE000": 1, "😀": 2, a: 3 }), '{"a":3,"😀":2,"\uE000":1}');
});

test("the synthetic quote keeps its pre-hardening digest, and an emoji in it hashes like the reference", () => {
  const quote = syntheticQuote();
  assert.equal(canonicalJson(quote), reference(quote));
  assert.equal(quoteHash(quote), pinnedSyntheticQuoteHash);
  assert.equal(quoteHash(quote), sha256(reference(quote)));
  const withEmoji: Quote = { ...quote, cancellationConditions: quote.cancellationConditions + " \uD83D\uDE80" };
  assert.equal(quoteHash(withEmoji), sha256(reference(withEmoji)));
  assert.notEqual(quoteHash(withEmoji), pinnedSyntheticQuoteHash);
  // The real quote shape sits far inside the limit.
  assert.ok(depthOf(quote) < LIMIT / 8, "quote depth " + depthOf(quote));
});

test("for any UTF-16 string, canonical JSON refuses it exactly when String.prototype.isWellFormed is false", () => {
  const codeUnit = fc.oneof(
    fc.constantFrom(0xD800, 0xDBFF, 0xDC00, 0xDFFF, 0xD83D, 0xDE80),
    fc.integer({ min: 0xD800, max: 0xDFFF }),
    fc.integer({ min: 0, max: 0xFFFF }),
    fc.integer({ min: 0x20, max: 0x7E }),
  );
  const text = fc.array(codeUnit, { maxLength: 10 }).map(units => String.fromCharCode(...units));
  let accepted = 0;
  let refused = 0;
  fc.assert(fc.property(text, value => {
    if (isWellFormed(value)) {
      accepted++;
      assert.equal(canonicalJson(value), JSON.stringify(value));
      assert.equal(canonicalJson({ [value]: value }), "{" + JSON.stringify(value) + ":" + JSON.stringify(value) + "}");
    } else {
      refused++;
      assert.throws(() => canonicalJson(value), loneInString);
      assert.throws(() => canonicalJson({ [value]: 0 }), loneInKey);
      assert.throws(() => canonicalJson([value]), loneInString);
    }
  }), { seed, numRuns: 400 });
  // Both branches ran, so neither half of the property is vacuous.
  assert.ok(accepted > 50 && refused > 50, "accepted " + accepted + ", refused " + refused);
});

test("exactly 64 nested arrays or objects are accepted and a 65th is refused", () => {
  assert.equal(canonicalJson(nestedArrays(LIMIT, 1)), "[".repeat(LIMIT) + "1" + "]".repeat(LIMIT));
  assert.throws(() => canonicalJson(nestedArrays(LIMIT + 1, 1)), tooDeep);
  assert.equal(canonicalJson(nestedObjects(LIMIT)), '{"a":'.repeat(LIMIT) + "null" + "}".repeat(LIMIT));
  assert.throws(() => canonicalJson(nestedObjects(LIMIT + 1)), tooDeep);
  assert.equal(canonicalJson(nestedMixed(LIMIT, "x")), reference(nestedMixed(LIMIT, "x")));
  assert.throws(() => canonicalJson(nestedMixed(LIMIT + 1, "x")), tooDeep);
  // A scalar leaf adds no level; an empty array or object is a level of its own.
  assert.equal(canonicalJson(nestedArrays(LIMIT, 7n)), "[".repeat(LIMIT) + '"7"' + "]".repeat(LIMIT));
  assert.equal(canonicalJson(nestedArrays(LIMIT - 1, [])), "[".repeat(LIMIT) + "]".repeat(LIMIT));
  assert.equal(canonicalJson(nestedArrays(LIMIT - 1, {})), "[".repeat(LIMIT - 1) + "{}" + "]".repeat(LIMIT - 1));
  assert.throws(() => canonicalJson(nestedArrays(LIMIT, [])), tooDeep);
  assert.throws(() => canonicalJson(nestedObjects(LIMIT, {})), tooDeep);
  assert.throws(() => canonicalJson(nestedArrays(LIMIT, Object.freeze({}))), tooDeep);
});

test("a 100-deep nested object is refused with a TypeError, also inside a quote", () => {
  assert.throws(() => canonicalJson(nestedObjects(100)), tooDeep);
  assert.throws(() => canonicalJson(nestedArrays(100)), tooDeep);
  const quote = syntheticQuote();
  const deep = { ...quote, route: { ...quote.route, id: nestedObjects(100, "synthetic-route") } } as unknown as Quote;
  assert.throws(() => quoteHash(deep), tooDeep);
});

test("hostile nesting deep enough to overflow the call stack gives the typed TypeError, never a RangeError", () => {
  for (const value of [nestedArrays(200_000), nestedObjects(200_000), nestedMixed(200_000, 1n)]) {
    assert.throws(() => canonicalJson(value), tooDeep);
  }
});

test("depth counts along each path, not across siblings, and is never cached per object", () => {
  // Outer object 1 + 63 arrays = 64 on each branch; many wide siblings stay accepted.
  const wide = { a: nestedArrays(LIMIT - 1), b: nestedArrays(LIMIT - 1), c: Array.from({ length: 500 }, () => nestedArrays(LIMIT - 2)) };
  assert.equal(canonicalJson(wide), reference(wide));
  // One branch past the limit fails the whole value, wherever that branch sorts.
  assert.throws(() => canonicalJson({ a: nestedArrays(LIMIT - 1), b: nestedArrays(LIMIT) }), tooDeep);
  assert.throws(() => canonicalJson({ a: nestedArrays(LIMIT), b: 1 }), tooDeep);
  // A shared subtree is accepted where it fits and refused where the same object sits deeper.
  const shared = nestedArrays(LIMIT - 4, "leaf");
  assert.equal(canonicalJson([shared, [shared], [[shared]], [[[shared]]]]), reference([shared, [shared], [[shared]], [[[shared]]]]));
  assert.throws(() => canonicalJson([shared, [[[[shared]]]]]), tooDeep);
});

test("random JSON at exactly the limit encodes like the reference, and one more level is refused", () => {
  const json = fc.jsonValue({ maxDepth: 6, stringUnit: "grapheme" });
  fc.assert(fc.property(json, value => {
    const depth = depthOf(value);
    const atLimit = nestedArrays(LIMIT - depth, value);
    assert.equal(depthOf(atLimit), LIMIT);
    assert.equal(canonicalJson(atLimit), reference(atLimit));
    assert.equal(canonicalJson(value), reference(value));
    assert.throws(() => canonicalJson(nestedObjects(LIMIT - depth + 1, value)), tooDeep);
  }), { seed, numRuns: 200 });
});

test("cycles are still reported as cycles, and a ring longer than the limit still fails closed", () => {
  const self: Record<string, unknown> = {};
  self.self = self;
  assert.throws(() => canonicalJson(self), { name: "TypeError", message: /cyclic/ });
  const build = (size: number): unknown => {
    const first: Record<string, unknown> = {};
    let last = first;
    for (let index = 1; index < size; index++) {
      const next: Record<string, unknown> = {};
      last.next = next;
      last = next;
    }
    last.next = first;
    return first;
  };
  assert.throws(() => canonicalJson(build(10)), { name: "TypeError", message: /cyclic/ });
  assert.throws(() => canonicalJson(build(LIMIT + 10)), tooDeep);
  // A failed call leaves nothing behind: the next call on the same data behaves as fresh.
  const fine = { list: [1, 2], note: "\uD83D\uDE80" };
  assert.throws(() => canonicalJson({ fine, bad: "\uD800" }), loneInString);
  assert.equal(canonicalJson({ fine }), '{"fine":{"list":[1,2],"note":"🚀"}}');
});
