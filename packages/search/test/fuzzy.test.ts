import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import {
  DEFAULT_FUZZY_LIMIT, MAX_FUZZY_DISTANCE, MAX_FUZZY_KEY_LENGTH, MAX_FUZZY_LIMIT, MAX_FUZZY_TOKENS,
  boundedEditDistance, fuzzyBound, fuzzyKey, fuzzyTokenSearch,
  type FuzzyToken, type ReferenceSymbol,
} from "../src/fuzzy.js";

// Synthetic mints and names only; no network, no recorded chain data.
const token = (mint: string, name: string, symbol: string | null): FuzzyToken => ({ mint, name, symbol });
const references: ReferenceSymbol[] = [
  { symbol: "CAT", mint: "mint-cat-real" },
  { symbol: "BONK", mint: "mint-bonk-real" },
];
const mints = (result: ReturnType<typeof fuzzyTokenSearch>) => result.hits.map(hit => hit.mint);

/** Unbounded OSA distance, written independently of the module. */
function osa(a: string, b: string): number {
  const x = [...a], y = [...b];
  const d: number[][] = [];
  for (let i = 0; i <= x.length; i++) {
    d.push([]);
    for (let j = 0; j <= y.length; j++) {
      if (i === 0 || j === 0) { d[i]!.push(i + j); continue; }
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (x[i - 1] === y[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && x[i - 1] === y[j - 2] && x[i - 2] === y[j - 1]) v = Math.min(v, d[i - 2]![j - 2]! + 1);
      d[i]!.push(v);
    }
  }
  return d[x.length]![y.length]!;
}

describe("fuzzy token search", () => {
  test("bounded edit distance", () => {
    assert.equal(boundedEditDistance("bonk", "bonk", 2), 0);
    assert.equal(boundedEditDistance("bonk", "bank", 2), 1);
    assert.equal(boundedEditDistance("bonk", "bonkk", 2), 1);
    assert.equal(boundedEditDistance("bonk", "bnk", 2), 1);
    assert.equal(boundedEditDistance("bonk", "bnok", 2), 1, "adjacent swap is one edit");
    assert.equal(boundedEditDistance("bonk", "kbon", 1), 2, "capped at max + 1");
    assert.equal(boundedEditDistance("abc", "abcdef", 2), 3, "length gap exceeds the bound");
    assert.equal(boundedEditDistance("🐶x", "🐶y", 1), 1, "astral symbols are one code point");
    assert.equal(boundedEditDistance("", "ab", 2), 2);
    assert.throws(() => boundedEditDistance("a", "b", MAX_FUZZY_DISTANCE + 1), RangeError);
    assert.throws(() => boundedEditDistance("a", "b", -1), RangeError);
    assert.throws(() => boundedEditDistance("a".repeat(MAX_FUZZY_KEY_LENGTH + 1), "a", 1), RangeError);
    assert.throws(() => boundedEditDistance("\ud800", "a", 1), RangeError);
  });

  test("bounded distance agrees with an unbounded reference", () => {
    const word = fc.string({ unit: fc.constantFrom("a", "b", "c", "🐶"), maxLength: 9 });
    fc.assert(fc.property(word, word, fc.integer({ min: 0, max: MAX_FUZZY_DISTANCE }), (a, b, max) => {
      const got = boundedEditDistance(a, b, max);
      return got === Math.min(osa(a, b), max + 1) && got === boundedEditDistance(b, a, max);
    }), { numRuns: 400, seed: 20261214 });
  });

  test("edit budget grows with query length", () => {
    assert.deepEqual([0, 3, 4, 7, 8, 64].map(fuzzyBound), [0, 0, 1, 1, 2, 2]);
    assert.throws(() => fuzzyBound(-1), RangeError);
    assert.throws(() => fuzzyBound(1.5), RangeError);
  });

  test("keys fold case, width, separators and confusables", () => {
    assert.equal(fuzzyKey("$BONK"), "bonk");
    assert.equal(fuzzyKey("ＢＯＮＫ"), "bonk");
    assert.equal(fuzzyKey("Dog Wif-Hat"), "dogwifhat");
    assert.equal(fuzzyKey("САТ"), "cat", "Cyrillic letters");
    assert.equal(fuzzyKey("CA‍T"), "cat", "zero-width joiner");
    assert.notEqual(fuzzyKey("B0NK"), fuzzyKey("BONK"), "ranking keeps digit swaps as typos");
  });

  test("typos find the token", () => {
    const tokens = [token("mint-bonk-real", "Bonk", "BONK"), token("mint-dog", "dogwifhat", "WIF"),
      token("mint-cat-real", "Cat", "CAT"), token("mint-cot", "Cot", "COT")];
    const swapped = fuzzyTokenSearch("bnok", tokens);
    assert.deepEqual(mints(swapped), ["mint-bonk-real"]);
    assert.deepEqual([swapped.hits[0]!.match, swapped.hits[0]!.distance, swapped.hits[0]!.field], ["typo", 1, "symbol"]);
    const long = fuzzyTokenSearch("dgowifaht", tokens);
    assert.deepEqual(mints(long), ["mint-dog"]);
    assert.deepEqual([long.hits[0]!.field, long.hits[0]!.distance], ["name", 2]);
    assert.deepEqual(mints(fuzzyTokenSearch("cat", tokens)), ["mint-cat-real"], "no typo budget for 3 letters");
    assert.deepEqual(mints(fuzzyTokenSearch("xyzw", tokens)), []);
  });

  test("confusable spellings match as skeleton", () => {
    const tokens = [token("mint-cat-real", "Cat", "CAT"), token("mint-alpha", "Alpha", null)];
    const cyrillic = fuzzyTokenSearch("сат", tokens);
    assert.deepEqual(mints(cyrillic), ["mint-cat-real"]);
    assert.equal(cyrillic.hits[0]!.match, "skeleton");
    assert.equal(fuzzyTokenSearch("ＣＡＴ", tokens).hits[0]!.match, "exact", "full width folds by NFKC");
    assert.equal(fuzzyTokenSearch("Al‍pha", tokens).hits[0]!.match, "skeleton");
  });

  test("exact mint always wins", () => {
    const tokens = [
      token("mint-other", "mint-target", "MT"),
      token("mint-target", "Target", "TGT"),
      token("mint-targex", "mint-targes", null),
    ];
    const result = fuzzyTokenSearch("mint-target", tokens);
    assert.equal(result.exactMint, true);
    assert.deepEqual(mints(result), ["mint-target", "mint-other", "mint-targex"]);
    assert.deepEqual(result.hits.map(hit => hit.match), ["exact-mint", "exact", "typo"]);
    assert.equal(result.hits[0]!.field, "mint");
    assert.equal(fuzzyTokenSearch(" mint-target", tokens).exactMint, false, "mint match is literal");
  });

  test("a pasted impersonator mint still ranks first and stays flagged", () => {
    const tokens = [token("mint-cat-real", "Cat", "CAT"), token("mint-cat-copy", "Cat", "CAT")];
    const result = fuzzyTokenSearch("mint-cat-copy", tokens, references);
    assert.equal(result.hits[0]!.match, "exact-mint");
    assert.deepEqual(result.hits[0]!.reference,
      { state: "impersonation", symbol: "CAT", referenceMints: ["mint-cat-real"], via: "exact" });
  });

  test("copied symbols are flagged", () => {
    const tokens = [
      token("mint-cat-real", "Cat", "CAT"),
      token("mint-cat-copy", "Cat Official", "$cat"),
      token("mint-cat-cyr", "Cat", "САТ"),
      token("mint-cat-typo", "Cat", "CATT"),
      token("mint-cat-plain", "Cat", "MEOW"),
      token("mint-cat-none", "Cat", null),
    ];
    const result = fuzzyTokenSearch("cat", tokens, references);
    const by = Object.fromEntries(result.hits.map(hit => [hit.mint, hit.reference]));
    assert.deepEqual(by["mint-cat-real"], { state: "reference", symbol: "CAT" });
    assert.deepEqual(by["mint-cat-copy"],
      { state: "impersonation", symbol: "CAT", referenceMints: ["mint-cat-real"], via: "exact" });
    assert.deepEqual(by["mint-cat-cyr"],
      { state: "impersonation", symbol: "CAT", referenceMints: ["mint-cat-real"], via: "skeleton" });
    assert.deepEqual(by["mint-cat-typo"], { state: "not-listed" }, "typo symbols are not flagged");
    assert.deepEqual(by["mint-cat-plain"], { state: "not-listed" });
    assert.deepEqual(by["mint-cat-none"], { state: "unknown" });
    for (const hit of fuzzyTokenSearch("cat", tokens).hits) {
      assert.deepEqual(hit.reference, { state: "unchecked" }, "no list means unchecked, never cleared");
    }
  });

  test("digit and letter look-alikes are flagged", () => {
    const list = [...references, { symbol: "SOL", mint: "mint-sol-real" }, { symbol: "WIF", mint: "mint-wif-real" },
      { symbol: "MEME", mint: "mint-meme-real" }];
    const tokens = [
      token("mint-bonk-copy", "Bonk", "B0NK"),
      token("mint-sol-copy", "Sol", "S0L"),
      token("mint-wif-copy", "Wif", "WlF"),
      token("mint-wif-one", "Wif", "W1F"),
      token("mint-meme-copy", "Meme", "MErnE"),
      token("mint-bonk-real", "Bonk", "B0NK"),
      token("mint-wif-real", "Wif", "WlF"),
      token("mint-bink", "Bink", "BINK"),
    ];
    const by = (query: string) =>
      Object.fromEntries(fuzzyTokenSearch(query, tokens, list).hits.map(hit => [hit.mint, hit.reference]));
    const flagged = (symbol: string, mint: string) =>
      ({ state: "impersonation", symbol, referenceMints: [mint], via: "skeleton" });
    assert.deepEqual(by("b0nk")["mint-bonk-copy"], flagged("BONK", "mint-bonk-real"));
    assert.deepEqual(by("s0l")["mint-sol-copy"], flagged("SOL", "mint-sol-real"));
    assert.deepEqual(by("wlf")["mint-wif-copy"], flagged("WIF", "mint-wif-real"));
    assert.deepEqual(by("w1f")["mint-wif-one"], flagged("WIF", "mint-wif-real"));
    assert.deepEqual(by("merne")["mint-meme-copy"], flagged("MEME", "mint-meme-real"));
    assert.deepEqual(by("b0nk")["mint-bonk-real"], { state: "reference", symbol: "BONK" }, "listed mint stays reference");
    assert.deepEqual(by("wlf")["mint-wif-real"], { state: "reference", symbol: "WIF" });
    assert.deepEqual(by("bink")["mint-bink"], { state: "not-listed" }, "only look-alikes fold, not other letters");
  });

  test("an own-key listing beats a look-alike listing", () => {
    const list = [{ symbol: "WIF", mint: "mint-wif" }, { symbol: "WLF", mint: "mint-wlf" }];
    const tokens = [token("mint-wlf", "Wolf", "WIF"), token("mint-w1f", "Wolf", "W1F")];
    const named = Object.fromEntries(fuzzyTokenSearch("wolf", tokens, list).hits.map(hit => [hit.mint, hit.reference]));
    assert.deepEqual(named["mint-wlf"],
      { state: "impersonation", symbol: "WIF", referenceMints: ["mint-wif"], via: "exact" });
    assert.deepEqual(named["mint-w1f"],
      { state: "impersonation", symbol: "WIF", referenceMints: ["mint-wif", "mint-wlf"], via: "skeleton" });
  });

  test("a symbol bound to several mints lists all of them", () => {
    const list = [{ symbol: "USD", mint: "mint-usd-b" }, { symbol: "usd", mint: "mint-usd-a" },
      { symbol: "USD", mint: "mint-usd-b" }];
    const result = fuzzyTokenSearch("usd", [token("mint-usd-a", "Dollar", "USD"), token("mint-usd-z", "Dollar", "USD")], list);
    assert.deepEqual(result.hits.map(hit => hit.reference), [
      { state: "reference", symbol: "USD" },
      { state: "impersonation", symbol: "USD", referenceMints: ["mint-usd-a", "mint-usd-b"], via: "exact" },
    ]);
  });

  test("ties are deterministic", () => {
    const tokens = [
      token("mint-pup-c", "Pup", "PUP"),
      token("mint-pup-a", "Pup", "PUP"),
      token("mint-pup-real", "Pup", "PUP"),
      token("mint-pup-b", "PUP", "DOG"),
    ];
    const list = [{ symbol: "PUP", mint: "mint-pup-real" }];
    assert.deepEqual(mints(fuzzyTokenSearch("pup", tokens, list)),
      ["mint-pup-real", "mint-pup-a", "mint-pup-c", "mint-pup-b"], "reference, then symbol field, then mint");
    assert.deepEqual(mints(fuzzyTokenSearch("pup", tokens)),
      ["mint-pup-a", "mint-pup-c", "mint-pup-real", "mint-pup-b"]);
    fc.assert(fc.property(fc.shuffledSubarray(tokens, { minLength: tokens.length }), shuffled =>
      JSON.stringify(fuzzyTokenSearch("pup", shuffled, list)) === JSON.stringify(fuzzyTokenSearch("pup", tokens, list))),
    { numRuns: 50, seed: 7 });
  });

  test("stronger class beats smaller distance", () => {
    const tokens = [token("mint-a", "Bonkk", null), token("mint-b", "Other", "ВОNK"), token("mint-c", "Bonk", null)];
    const result = fuzzyTokenSearch("bonk", tokens);
    assert.deepEqual(result.hits.map(hit => [hit.mint, hit.match]),
      [["mint-c", "exact"], ["mint-b", "skeleton"], ["mint-a", "typo"]]);
  });

  test("limit and total", () => {
    const tokens = Array.from({ length: 30 }, (_, i) => token("mint-" + String(i).padStart(2, "0"), "Pup", "PUP"));
    const result = fuzzyTokenSearch("pup", tokens);
    assert.equal(result.total, 30);
    assert.equal(result.hits.length, DEFAULT_FUZZY_LIMIT);
    assert.deepEqual(mints(fuzzyTokenSearch("pup", tokens, [], { limit: 2 })), ["mint-00", "mint-01"]);
  });

  test("long queries skip typo matching", () => {
    const name = "a".repeat(MAX_FUZZY_KEY_LENGTH + 1);
    const tokens = [token("mint-long", name, null), token("mint-near", name + "b", null)];
    assert.deepEqual(fuzzyTokenSearch(name, tokens).hits.map(hit => [hit.mint, hit.match]), [["mint-long", "exact"]]);
  });

  test("invalid input is refused", () => {
    const ok = [token("mint-a", "Alpha", "ALP")];
    assert.throws(() => fuzzyTokenSearch("", ok), RangeError);
    assert.throws(() => fuzzyTokenSearch("$$$", ok), RangeError);
    assert.throws(() => fuzzyTokenSearch("a".repeat(257), ok), RangeError);
    assert.throws(() => fuzzyTokenSearch("\udc00x", ok), RangeError);
    assert.throws(() => fuzzyTokenSearch("alpha", [...ok, token("mint-a", "Beta", null)]), /duplicate token mint/);
    assert.throws(() => fuzzyTokenSearch("alpha", [token("bad mint", "Alpha", null)]), /invalid fuzzy token/);
    assert.throws(() => fuzzyTokenSearch("alpha", [token("mint-b", " ", null)]), /invalid fuzzy token/);
    assert.throws(() => fuzzyTokenSearch("alpha", ok, [{ symbol: "$", mint: "mint-x" }]), /invalid reference symbol/);
    assert.throws(() => fuzzyTokenSearch("alpha", ok, [{ symbol: "X", mint: "" }]), /invalid reference symbol/);
    assert.throws(() => fuzzyTokenSearch("alpha", ok, [], { limit: 0 }), /invalid fuzzy limit/);
    assert.throws(() => fuzzyTokenSearch("alpha", ok, [], { limit: MAX_FUZZY_LIMIT + 1 }), /invalid fuzzy limit/);
    const many = Array.from({ length: MAX_FUZZY_TOKENS + 1 }, (_, i) => token("mint-" + i, "Alpha", null));
    assert.throws(() => fuzzyTokenSearch("alpha", many), /invalid token list/);
  });
});
