import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  compareFingerprints,
  editDistance,
  findLookalikes,
  normalizeTokenText,
  type LookalikeOptions,
  type TokenFingerprint,
} from "../src/lookalike.js";

// Synthetic, offline inputs only. Untyped callers (JSON feeds, plain JS) can send any value.
// Bad input must throw. It must never quietly turn into "no lookalike found".

const TARGET: TokenFingerprint = {
  mint: "synthetic-target",
  symbol: "WOOF",
  name: "Woof Woof Inu",
  creator: "synthetic-creator-a",
};

/** A copy of the target's text under another mint: score 1. */
function clone(mint: string, creator = "synthetic-creator-b"): TokenFingerprint {
  return { mint, symbol: TARGET.symbol, name: TARGET.name, creator };
}

/** Similar plus contained symbol, different name: score 0.85. */
const NEAR: TokenFingerprint = { mint: "synthetic-near", symbol: "WOOFF", name: "Barking Mad", creator: "synthetic-creator-c" };
const UNRELATED: TokenFingerprint = { mint: "synthetic-unrelated", symbol: "PLUTON", name: "Pluton", creator: "synthetic-creator-d" };

/** A fingerprint with deliberately wrong field types, as an untyped caller could send. */
function raw(fields: Record<string, unknown>): TokenFingerprint {
  return fields as unknown as TokenFingerprint;
}

function opts(fields: unknown): LookalikeOptions {
  return fields as LookalikeOptions;
}

function mints(matches: readonly { candidate: TokenFingerprint }[]): string[] {
  return matches.map((match) => match.candidate.mint);
}

/** Every ordering of the input, built deterministically. */
function permutations<T>(values: readonly T[]): T[][] {
  if (values.length <= 1) {
    return [values.slice()];
  }
  const out: T[][] = [];
  values.forEach((value, i) => {
    const rest = [...values.slice(0, i), ...values.slice(i + 1)];
    for (const tail of permutations(rest)) {
      out.push([value, ...tail]);
    }
  });
  return out;
}

describe("normalizeTokenText input checks", () => {
  test("non-string values throw TypeError", () => {
    const disguised = { toLowerCase: () => ({ normalize: () => "woof" }) };
    const bad: unknown[] = [undefined, null, 42, 1n, true, Symbol("s"), {}, ["B0NK"], new String("B0NK"), disguised];
    for (const value of bad) {
      assert.throws(() => normalizeTokenText(value as string),
        { name: "TypeError", message: /^normalizeTokenText: value must be a string, got / },
        "value of type " + typeof value);
    }
    // The message names the type and never echoes the value.
    assert.throws(() => normalizeTokenText(42 as unknown as string),
      { message: "normalizeTokenText: value must be a string, got number" });
    assert.throws(() => normalizeTokenText(["B0NK"] as unknown as string), { message: /got array$/ });
    assert.throws(() => normalizeTokenText(null as unknown as string), { message: /got null$/ });
  });

  test("only own homoglyph keys fold a character", () => {
    // Simulates a polluted prototype. The whole test is synchronous, so nothing else sees it.
    Object.defineProperty(Object.prototype, "x", { value: "z", configurable: true, writable: true });
    try {
      assert.equal(normalizeTokenText("xbox"), "xbox");
    } finally {
      delete (Object.prototype as Record<string, unknown>)["x"];
    }
    assert.equal(normalizeTokenText("ѕ"), "s");
    assert.equal(normalizeTokenText("x"), "x");
  });

  test("string edge cases still normalise", () => {
    assert.equal(normalizeTokenText(""), "");
    assert.equal(normalizeTokenText("Ｂ０ＮＫ"), "bonk");
    assert.equal(normalizeTokenText("Café"), "cafe");
    assert.equal(normalizeTokenText("😀 W-O-O-F 😀"), "woof");
    assert.equal(normalizeTokenText("水果"), "");
  });
});

describe("editDistance input checks", () => {
  test("non-string operands throw TypeError", () => {
    // Before the checks, equal non-strings returned 0 and arrays were compared element by element.
    const bad: [unknown, unknown, RegExp][] = [
      [undefined, undefined, /^editDistance: a must be a string, got undefined$/],
      [5, 5, /^editDistance: a must be a string, got number$/],
      [["a", "b"], ["a", "c"], /^editDistance: a must be a string, got array$/],
      [null, "abc", /^editDistance: a must be a string, got null$/],
      ["abc", null, /^editDistance: b must be a string, got null$/],
      ["a", new String("a"), /^editDistance: b must be a string, got object$/],
    ];
    for (const [a, b, message] of bad) {
      assert.throws(() => editDistance(a as string, b as string), { name: "TypeError", message });
    }
  });

  test("string distances stay exact and symmetric", () => {
    const pairs: [string, string, number][] = [
      ["", "", 0],
      ["abc", "", 3],
      ["kitten", "sitting", 3],
      ["flaw", "lawn", 2],
      ["woof", "wooff", 1],
    ];
    for (const [a, b, distance] of pairs) {
      assert.equal(editDistance(a, b), distance, a + " / " + b);
      assert.equal(editDistance(b, a), distance, b + " / " + a);
    }
    // Distances count UTF-16 code units, as documented.
    assert.equal(editDistance("😀", "😁"), 1);
    assert.equal(editDistance("😀", "a"), 2);
  });
});

describe("compareFingerprints input checks", () => {
  test("malformed fingerprints throw TypeError on either side", () => {
    const cases: [unknown, RegExp][] = [
      [null, /^compareFingerprints: (target|candidate) must be an object, got null$/],
      [undefined, /must be an object, got undefined$/],
      ["synthetic-mint", /must be an object, got string$/],
      [[], /must be an object, got array$/],
      [raw({ symbol: "WOOF", name: "Woof" }), /\.mint must be a string, got undefined$/],
      [raw({ mint: 42, symbol: "WOOF", name: "Woof" }), /\.mint must be a string, got number$/],
      [raw({ mint: "m", name: "Woof" }), /\.symbol must be a string, got undefined$/],
      [raw({ mint: "m", symbol: "WOOF", name: null }), /\.name must be a string, got null$/],
      [raw({ mint: "m", symbol: "WOOF", name: "Woof", creator: null }), /\.creator must be a string, got null$/],
      [raw({ mint: "m", symbol: "WOOF", name: "Woof", creator: 7 }), /\.creator must be a string, got number$/],
    ];
    for (const [value, message] of cases) {
      assert.throws(() => compareFingerprints(value as TokenFingerprint, TARGET), { name: "TypeError", message });
      assert.throws(() => compareFingerprints(TARGET, value as TokenFingerprint), { name: "TypeError", message });
    }
    assert.throws(() => compareFingerprints(raw({ mint: "m", symbol: 1, name: "n" }), TARGET),
      { message: "compareFingerprints: target.symbol must be a string, got number" });
    assert.throws(() => compareFingerprints(TARGET, raw({ mint: "m", symbol: "s", name: 1 })),
      { message: "compareFingerprints: candidate.name must be a string, got number" });
  });

  test("missing or empty mints never hide a clone", () => {
    // Two missing mints used to compare equal, so a perfect copy scored 0.
    const noMint = raw({ symbol: TARGET.symbol, name: TARGET.name });
    assert.throws(() => compareFingerprints(noMint, noMint), { name: "TypeError", message: /target\.mint must be a string/ });
    const emptyMint = { ...TARGET, mint: "" };
    assert.throws(() => compareFingerprints(emptyMint, { ...emptyMint }),
      { name: "TypeError", message: "compareFingerprints: target.mint must not be empty" });
    assert.throws(() => compareFingerprints(TARGET, { ...TARGET, mint: "" }),
      { name: "TypeError", message: "compareFingerprints: candidate.mint must not be empty" });
    assert.deepEqual(compareFingerprints(TARGET, clone("synthetic-clone")), {
      score: 1,
      reasons: ["identical symbol", "identical name", "matches on multiple fields"],
    });
  });

  test("an empty creator throws, a missing creator is allowed", () => {
    assert.throws(() => compareFingerprints(TARGET, clone("synthetic-clone", "")),
      { name: "TypeError", message: /^compareFingerprints: candidate\.creator must not be empty/ });
    const unknownCreator: TokenFingerprint = { mint: "synthetic-clone", symbol: "WOOF", name: "Woof Woof Inu" };
    assert.equal(compareFingerprints(TARGET, unknownCreator).score, 1);
    assert.equal(compareFingerprints(TARGET, raw({ ...unknownCreator, creator: undefined })).score, 1);
    assert.equal(compareFingerprints(TARGET, NEAR).score, 0.85);
    assert.deepEqual(compareFingerprints(TARGET, TARGET), { score: 0, reasons: [] });
  });
});

describe("findLookalikes option checks", () => {
  const pool = [clone("synthetic-clone-a"), NEAR, UNRELATED];

  test("a negative, fractional or unsafe limit throws RangeError", () => {
    // Before the checks, limit -1 silently dropped the last match through slice(0, -1).
    const bad = [-1, 1.5, Number.NaN, Infinity, -Infinity, 2 ** 53, -0.5];
    for (const limit of bad) {
      assert.throws(() => findLookalikes(TARGET, pool, { limit }),
        { name: "RangeError", message: "findLookalikes: options.limit must be a non-negative safe integer" },
        "limit = " + String(limit));
    }
  });

  test("a NaN or out-of-range threshold throws RangeError", () => {
    // Before the checks, threshold NaN returned [], which read as "no lookalikes" found.
    const bad = [Number.NaN, -0.01, -1, 1 + Number.EPSILON, 2, Infinity, -Infinity];
    for (const threshold of bad) {
      assert.throws(() => findLookalikes(TARGET, pool, { threshold }),
        { name: "RangeError", message: "findLookalikes: options.threshold must be a finite number from 0 to 1" },
        "threshold = " + String(threshold));
    }
  });

  test("non-number limit or threshold throws TypeError", () => {
    for (const value of ["5", null, 5n, true, {}]) {
      assert.throws(() => findLookalikes(TARGET, pool, opts({ limit: value })),
        { name: "TypeError", message: /^findLookalikes: options\.limit must be a number, got / });
      assert.throws(() => findLookalikes(TARGET, pool, opts({ threshold: value })),
        { name: "TypeError", message: /^findLookalikes: options\.threshold must be a number, got / });
    }
  });

  test("malformed options objects throw TypeError", () => {
    assert.throws(() => findLookalikes(TARGET, pool, opts(null)),
      { name: "TypeError", message: "findLookalikes: options must be an object, got null" });
    assert.throws(() => findLookalikes(TARGET, pool, opts([])),
      { name: "TypeError", message: "findLookalikes: options must be an object, got array" });
    assert.throws(() => findLookalikes(TARGET, pool, opts("strict")), { name: "TypeError" });
    for (const ignoreSameCreator of ["yes", 1, null]) {
      assert.throws(() => findLookalikes(TARGET, pool, opts({ ignoreSameCreator })),
        { name: "TypeError", message: /^findLookalikes: options\.ignoreSameCreator must be a boolean, got / });
    }
  });

  test("boundary limits are accepted", () => {
    assert.deepEqual(findLookalikes(TARGET, pool, { limit: 0 }), []);
    assert.deepEqual(findLookalikes(TARGET, pool, { limit: -0 }), []);
    assert.deepEqual(mints(findLookalikes(TARGET, pool, { limit: 1 })), ["synthetic-clone-a"]);
    assert.deepEqual(mints(findLookalikes(TARGET, pool, { limit: 2 })), ["synthetic-clone-a", "synthetic-near"]);
    assert.deepEqual(mints(findLookalikes(TARGET, pool, { limit: Number.MAX_SAFE_INTEGER })),
      ["synthetic-clone-a", "synthetic-near"]);
    // Explicit undefined keeps the default limit of 10.
    const many = Array.from({ length: 12 }, (_, i) => clone("synthetic-clone-" + String(i).padStart(2, "0")));
    assert.equal(findLookalikes(TARGET, many, opts({ limit: undefined })).length, 10);
    assert.equal(findLookalikes(TARGET, many).length, 10);
  });

  test("boundary thresholds are accepted and inclusive", () => {
    assert.deepEqual(mints(findLookalikes(TARGET, pool, { threshold: 1 })), ["synthetic-clone-a"]);
    assert.deepEqual(mints(findLookalikes(TARGET, pool, { threshold: 0.85 })), ["synthetic-clone-a", "synthetic-near"]);
    assert.deepEqual(mints(findLookalikes(TARGET, pool, { threshold: 0.851 })), ["synthetic-clone-a"]);
    assert.deepEqual(mints(findLookalikes(TARGET, pool, opts({ threshold: undefined }))),
      ["synthetic-clone-a", "synthetic-near"]);
  });

  test("threshold 0 still needs a rule that fired", () => {
    // The target itself and an unrelated token score 0 and give no reason. Neither is a match.
    for (const threshold of [0, -0]) {
      const matches = findLookalikes(TARGET, [TARGET, UNRELATED, NEAR, clone("synthetic-clone-a")], { threshold });
      assert.deepEqual(mints(matches), ["synthetic-clone-a", "synthetic-near"]);
      for (const match of matches) {
        assert.ok(match.reasons.length > 0, match.candidate.mint);
      }
    }
  });
});

describe("findLookalikes input checks", () => {
  test("non-array candidates throw TypeError", () => {
    const iterable = new Set([clone("synthetic-clone-a")]);
    const arrayLike = { length: 1, 0: clone("synthetic-clone-a") };
    for (const candidates of [iterable, arrayLike, undefined, null, "synthetic-clone-a"]) {
      assert.throws(() => findLookalikes(TARGET, candidates as unknown as TokenFingerprint[]),
        { name: "TypeError", message: /^findLookalikes: candidates must be an array, got / });
    }
  });

  test("a malformed target throws even with no candidates", () => {
    assert.throws(() => findLookalikes({ ...TARGET, mint: "" }, []),
      { name: "TypeError", message: "findLookalikes: target.mint must not be empty" });
    assert.throws(() => findLookalikes(raw({ mint: "m", symbol: "WOOF" }), []),
      { name: "TypeError", message: "findLookalikes: target.name must be a string, got undefined" });
  });

  test("a malformed candidate names its index", () => {
    const sparse: TokenFingerprint[] = [clone("synthetic-clone-a")];
    sparse[2] = clone("synthetic-clone-c");
    assert.throws(() => findLookalikes(TARGET, sparse),
      { name: "TypeError", message: "findLookalikes: candidates[1] must be an object, got undefined" });
    assert.throws(() => findLookalikes(TARGET, [NEAR, raw({ mint: "m", symbol: ["WOOF"], name: "n" })]),
      { name: "TypeError", message: "findLookalikes: candidates[1].symbol must be a string, got array" });
  });

  test("same-creator filtering never skips the input checks", () => {
    // This candidate would be skipped as a relaunch, but its symbol is not text.
    const relaunch = raw({ mint: "synthetic-relaunch", symbol: 42, name: TARGET.name, creator: TARGET.creator });
    assert.throws(() => findLookalikes(TARGET, [clone("synthetic-clone-a"), relaunch], { ignoreSameCreator: true }),
      { name: "TypeError", message: "findLookalikes: candidates[1].symbol must be a string, got number" });
  });

  test("unknown creators on both sides are not one creator", () => {
    // Two null creators once compared equal and hid a perfect copy.
    const nullTarget = raw({ ...TARGET, creator: null });
    const nullClone = raw({ ...clone("synthetic-clone-a"), creator: null });
    assert.throws(() => findLookalikes(nullTarget, [nullClone], { ignoreSameCreator: true }),
      { name: "TypeError", message: "findLookalikes: target.creator must be a string, got null" });
    assert.throws(() => findLookalikes(TARGET, [nullClone], { ignoreSameCreator: true }),
      { name: "TypeError", message: "findLookalikes: candidates[0].creator must be a string, got null" });
    // A missing creator is unknown, so the copy is still reported.
    const anonTarget: TokenFingerprint = { mint: TARGET.mint, symbol: TARGET.symbol, name: TARGET.name };
    const anonClone: TokenFingerprint = { mint: "synthetic-clone-a", symbol: TARGET.symbol, name: TARGET.name };
    assert.deepEqual(mints(findLookalikes(anonTarget, [anonClone], { ignoreSameCreator: true })), ["synthetic-clone-a"]);
    // A real shared creator is still filtered as a relaunch.
    const relaunch = clone("synthetic-relaunch", "synthetic-creator-a");
    assert.deepEqual(findLookalikes(TARGET, [relaunch], { ignoreSameCreator: true }), []);
    assert.deepEqual(mints(findLookalikes(TARGET, [relaunch], { ignoreSameCreator: false })), ["synthetic-relaunch"]);
  });
});

describe("findLookalikes ordering", () => {
  const tied = [clone("synthetic-mint-d"), clone("synthetic-mint-b"), clone("synthetic-mint-a"), clone("synthetic-mint-c")];
  const input = [...tied, NEAR, UNRELATED];

  test("equal scores order by mint for every input order", () => {
    const expected = ["synthetic-mint-a", "synthetic-mint-b", "synthetic-mint-c", "synthetic-mint-d", "synthetic-near"];
    const orders = permutations(input);
    assert.equal(orders.length, 720);
    for (const order of orders) {
      assert.deepEqual(mints(findLookalikes(TARGET, order)), expected, order.map((c) => c.mint).join(","));
    }
  });

  test("the cut at limit is the same for every input order", () => {
    for (const order of permutations(input)) {
      assert.deepEqual(mints(findLookalikes(TARGET, order, { limit: 2 })), ["synthetic-mint-a", "synthetic-mint-b"]);
    }
  });

  test("a higher score outranks a smaller mint", () => {
    const low = { ...NEAR, mint: "a-near" };
    const high = clone("z-clone");
    for (const order of [[low, high], [high, low]]) {
      assert.deepEqual(mints(findLookalikes(TARGET, order)), ["z-clone", "a-near"]);
    }
  });

  test("ties compare UTF-16 code units, not locale order", () => {
    // Code units put "B" (0x42) before "_" (0x5F) before "a" (0x61).
    // A surrogate (0xD83D) sorts before U+FB00, unlike code point order.
    const order = ["mint-ﬀ", "mint-a", "mint-B", "mint-😀", "mint-_"].map((mint) => clone(mint));
    const expected = ["mint-B", "mint-_", "mint-a", "mint-😀", "mint-ﬀ"];
    assert.deepEqual(mints(findLookalikes(TARGET, order)), expected);
    assert.deepEqual(mints(findLookalikes(TARGET, order.slice().reverse())), expected);
  });

  test("the input array and its entries are not modified", () => {
    const order = [NEAR, clone("synthetic-mint-b"), clone("synthetic-mint-a")];
    const before = structuredClone(order);
    const matches = findLookalikes(TARGET, order);
    assert.deepEqual(order, before);
    assert.equal(matches[0]?.candidate, order[2]);
  });
});
