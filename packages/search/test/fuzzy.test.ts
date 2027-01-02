import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import {
  DEFAULT_FUZZY_LIMIT, MAX_FUZZY_DISTANCE, MAX_FUZZY_KEY_LENGTH, MAX_FUZZY_LIMIT, MAX_FUZZY_TOKENS,
  boundedEditDistance, fuzzyBound, fuzzyKey, fuzzyTokenSearch, prepareFuzzyTokens,
  type FuzzyToken, type ReferenceSymbol,
} from "../src/fuzzy.js";
import { SearchIndex } from "../src/search.js";
import { MAX_TEXT_LENGTH, confusableSkeleton, foldText, tokenize } from "../src/tokenizer.js";
import type { SearchDocument } from "../src/types.js";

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
    // A typo or unrelated symbol is not a copy, but the name still says CAT.
    const named = { state: "name-mentions-reference",
      mentions: [{ symbol: "CAT", referenceMints: ["mint-cat-real"], via: "exact" }] };
    assert.deepEqual(by["mint-cat-typo"], named, "typo symbols are not impersonation");
    assert.deepEqual(by["mint-cat-plain"], named);
    assert.deepEqual(by["mint-cat-none"], named);
    for (const hit of fuzzyTokenSearch("cat", tokens).hits) {
      assert.deepEqual(hit.reference, { state: "unchecked" }, "no list means unchecked, never cleared");
    }
  });

  const brands: ReferenceSymbol[] = [
    { symbol: "Binance", mint: "mint-bnb-real" }, { symbol: "BNB", mint: "mint-bnb-real" },
    { symbol: "币安", mint: "mint-bnb-real" }, { symbol: "DOGWIFHAT", mint: "mint-wif-real" },
  ];
  /** The verdict for one unlisted token, found by its own mint. */
  const check = (name: string, symbol: string | null = null, list = brands, mint = "mint-unlisted") => {
    const tokens = [token(mint, name, symbol)];
    const { reference } = fuzzyTokenSearch(mint, tokens, list).hits[0]!;
    assert.deepEqual(prepareFuzzyTokens(tokens, list)(mint).hits[0]!.reference, reference, "prepared: " + name);
    return reference;
  };
  /** The brands a name mentions, as [listed spelling, via]. */
  const mentioned = (name: string, list = brands) => {
    const verdict = check(name, null, list);
    if (verdict.state !== "name-mentions-reference") return verdict.state;
    return verdict.mentions.map(({ symbol, via }) => [symbol, via]);
  };

  test("a listed brand inside a name is a signal", () => {
    const signal = (symbol: string) => ({ state: "name-mentions-reference",
      mentions: [{ symbol, referenceMints: ["mint-bnb-real"], via: "exact" }] });
    for (const symbol of ["MOON", null, "\u{1F436}"]) {
      for (const name of ["Binance official", "Official Binance", "BINANCE", "The $binance-token", "Binance's Cat"]) {
        assert.deepEqual(check(name, symbol), signal("Binance"), name);
      }
      for (const name of ["币安", "币安人生", "我爱币安", "新币安2025", "币安life", "official 币安!"]) {
        assert.deepEqual(check(name, symbol), signal("币安"), name);
      }
    }
    assert.deepEqual(check("Binance official", "MOON", []), { state: "unchecked" }, "no list, nothing compared");
    assert.deepEqual(check("Moon official", "MOON"), { state: "not-listed" });
    assert.deepEqual(check("Moon official"), { state: "unknown" });
    assert.deepEqual(check("\u{1F436}"), { state: "unknown" }, "nothing to compare");
  });

  test("only whole words mention a brand, except next to Han text", () => {
    for (const name of ["Binancecoin", "Rebinance", "Binance2025", "Bin", "Binanse", "BNBs", "币 official", "安币", "幣安"]) {
      assert.equal(mentioned(name), "unknown", name);
    }
    // Han text has no word breaks, so its edge is an edge for Latin text too.
    assert.deepEqual(mentioned("BNB币安链"), [["BNB", "exact"], ["币安", "exact"]]);
    assert.deepEqual(mentioned("去Binance吧"), [["Binance", "exact"]]);
    assert.equal(mentioned("去Binancex吧"), "unknown");
    // A listed brand may mix both kinds of text.
    const mixed = [{ symbol: "币安Life", mint: "mint-life" }];
    assert.deepEqual(mentioned("新币安LIFE", mixed), [["币安Life", "exact"]]);
    assert.equal(mentioned("新币安lifetime", mixed), "unknown");
  });

  test("a disguised brand in a name is still found", () => {
    for (const name of ["B\u{456}nance official", "Bi\u{200D}nance official", "B1nance official", "BlNANCE official",
      "B i n a n c e official"]) {
      assert.deepEqual(mentioned(name), [["Binance", "skeleton"]], name);
    }
    assert.deepEqual(mentioned("Ｂｉｎａｎｃｅ official"), [["Binance", "exact"]], "full width folds by NFKC");
    assert.deepEqual(mentioned("The Dog Wif-Hat Club"), [["DOGWIFHAT", "skeleton"]]);
    assert.deepEqual(mentioned("The dogwifhat Club"), [["DOGWIFHAT", "exact"]]);
    assert.deepEqual(mentioned("币\u{200B}安人生"), [["币安", "exact"]]);
    const meme = [{ symbol: "MEME", mint: "mint-meme" }, { symbol: "BARNONE", mint: "mint-bar" }];
    assert.deepEqual(mentioned("The MErnE coin", meme), [["MEME", "skeleton"]]);
    assert.deepEqual(mentioned("Bar None", meme), [["BARNONE", "skeleton"]]);
    assert.deepEqual(mentioned("BAMONE", meme), [["BARNONE", "skeleton"]]);
  });

  test("a name never changes what the symbol already decided", () => {
    assert.deepEqual(check("Binance official", "BNB", brands, "mint-bnb-real"), { state: "reference", symbol: "BNB" });
    assert.deepEqual(check("Binance official", "B1NANCE"),
      { state: "impersonation", symbol: "Binance", referenceMints: ["mint-bnb-real"], via: "skeleton" });
    assert.deepEqual(check("币安 dogwifhat", "BNB"),
      { state: "impersonation", symbol: "BNB", referenceMints: ["mint-bnb-real"], via: "exact" });
  });

  test("a name lists each brand once, in name order", () => {
    assert.deepEqual(mentioned("dogwifhat on Binance, BINANCE loves dogwifhat"),
      [["DOGWIFHAT", "exact"], ["Binance", "exact"]]);
    const overlapping = ["DOG", "Dog Wif", "WIFHAT", "HAT", "币", "币安", "安全"]
      .map((symbol, at) => ({ symbol, mint: "mint-" + at }));
    assert.deepEqual(mentioned("dog wif hat", overlapping), [["Dog Wif", "exact"], ["HAT", "exact"]],
      "first start, then the longest");
    assert.deepEqual(mentioned("币安全币", overlapping), [["币安", "exact"], ["币", "exact"]]);
    // A longer brand that breaks off early does not hide a shorter one.
    assert.deepEqual(mentioned("dog wifi", overlapping), [["DOG", "exact"]]);
  });

  test("a mention carries every listed mint", () => {
    const list = [{ symbol: "WLF", mint: "mint-c" }, { symbol: "WIF", mint: "mint-b" }, { symbol: "wif", mint: "mint-a" },
      { symbol: "WIF", mint: "mint-b" }, { symbol: "WLF", mint: "mint-a" }];
    assert.deepEqual(check("W1F or wif", null, list), { state: "name-mentions-reference", mentions: [
      { symbol: "WIF", referenceMints: ["mint-a", "mint-b", "mint-c"], via: "skeleton" },
      { symbol: "WIF", referenceMints: ["mint-a", "mint-b"], via: "exact" },
    ] });
    // The caller can see that the list ties this brand to this very token.
    assert.deepEqual(check("Binance Coin", null, brands, "mint-bnb-real"), { state: "name-mentions-reference",
      mentions: [{ symbol: "Binance", referenceMints: ["mint-bnb-real"], via: "exact" }] });
  });

  test("a name too long to compare is unknown, not cleared", () => {
    const name = "\u{FDFA}".repeat(512); // One unit that folds to 18.
    const verdict = (symbol: string | null) => fuzzyTokenSearch("mint-long", [token("mint-long", name, symbol)], brands).hits[0]!.reference;
    assert.deepEqual(verdict(null), { state: "unknown" });
    assert.deepEqual(verdict("MOON"), { state: "unknown" });
    assert.equal(verdict("BNB").state, "impersonation", "the symbol still decides");
  });

  test("names are compared only for the hits returned", t => {
    const cost = (size: number, name: string) => {
      const query = prepareFuzzyTokens(Array.from({ length: size }, (_, i) => token("mint-" + i, name, null)), brands);
      const cuts = t.mock.method(String.prototype, "match");
      try {
        const { hits, total } = query(name, 3);
        assert.deepEqual([hits.length, total], [3, size]);
        assert.deepEqual(hits.map(hit => hit.reference.state), Array(3).fill("name-mentions-reference"));
        return cuts.mock.callCount();
      } finally { cuts.mock.restore(); }
    };
    const few = cost(3, "Binance official");
    assert.ok(few >= 3, "the counter sees each name being cut");
    assert.equal(cost(400, "Binance official"), few, "the work must not grow with the matches");
  });

  test("a name signal moves no hit and names no copy", () => {
    const words = ["Binance", "B1nance", "币安", "人生", "BNB", "official", "dogwifhat", "moon", " "];
    const names = fc.array(fc.constantFrom(...words), { minLength: 1, maxLength: 3 }).map(parts => parts.join(""))
      .filter(name => name.trim() !== "");
    let signals = 0, shared = 0;
    fc.assert(fc.property(fc.array(names, { minLength: 2, maxLength: 12 }), list => {
      const query = list[0]!;
      const tokens = list.map((name, at) => token("mint-" + at, name, at % 2 === 0 ? null : "MOON"));
      const checked = fuzzyTokenSearch(query, tokens, brands), plain = fuzzyTokenSearch(query, tokens);
      const facts = (result: typeof plain) => result.hits.map(({ reference: _, ...hit }) => hit);
      assert.deepEqual(facts(checked), facts(plain));
      if (checked.total > 1) shared++;
      for (const { reference } of checked.hits) {
        assert.ok(["unknown", "not-listed", "name-mentions-reference"].includes(reference.state), reference.state);
        if (reference.state !== "name-mentions-reference") continue;
        signals++;
        assert.ok(reference.mentions.length > 0);
      }
    }), { numRuns: 200, seed: 11 });
    assert.ok(signals > 100 && shared > 50, "signals: " + signals + ", lists with several hits: " + shared);
  });

  // Escapes, not glyphs: these letters look the same as C and c on screen.
  const LUNATE = "\u{3F9}", LUNATE_SMALL = "\u{3F2}", CYRILLIC = "\u{421}";

  test("a lunate sigma has the skeleton of the letter c", () => {
    for (const spelling of ["USD" + LUNATE, "usd" + LUNATE_SMALL, "USD" + CYRILLIC, "$USD" + LUNATE,
      "\u{FF35}SD" + LUNATE, "US\u{200D}D" + LUNATE_SMALL, "U\u{405}D" + LUNATE]) {
      assert.equal(confusableSkeleton(spelling), "usdc", spelling);
      assert.equal(fuzzyKey(spelling), "usdc", spelling);
    }
    // Marks stay distinct, and every occurrence is mapped.
    assert.equal(confusableSkeleton(LUNATE + "\u{301}"), "\u{107}");
    assert.equal(confusableSkeleton(LUNATE + LUNATE_SMALL + " " + LUNATE), "cc c");
    assert.equal(confusableSkeleton(LUNATE.repeat(MAX_TEXT_LENGTH)), "c".repeat(MAX_TEXT_LENGTH));
  });

  test("ordinary sigma and plain folding keep their Greek meaning", () => {
    // Search text still treats every sigma as one letter.
    for (const sigma of [LUNATE, LUNATE_SMALL, "\u{3A3}", "\u{3C3}", "\u{3C2}"]) {
      assert.equal(foldText("USD" + sigma), "usd\u{3C3}");
      assert.deepEqual(tokenize("USD" + sigma), ["usd\u{3C3}"]);
    }
    for (const sigma of ["\u{3A3}", "\u{3C3}", "\u{3C2}"]) {
      assert.equal(confusableSkeleton("USD" + sigma), "usd\u{3C3}", "a sigma does not look like a c");
      const [hit] = fuzzyTokenSearch("dollar", [token("mint-sigma", "Dollar", "USD" + sigma)],
        [{ symbol: "USDC", mint: "mint-usdc-real" }]).hits;
      assert.deepEqual(hit!.reference, { state: "not-listed" });
    }
    const greek = fuzzyTokenSearch("\u{3C3}\u{3BF}\u{3C6}\u{3CC}\u{3C2}",
      [token("mint-greek", "\u{3F9}\u{39F}\u{3A6}\u{38C}\u{3F9}", null)]);
    assert.deepEqual(greek.hits.map(hit => hit.match), ["exact"], "a Greek word is found in either spelling");
  });

  test("a skeleton refuses the text that folding refuses", () => {
    const refused = { name: "RangeError", message: "invalid search text" };
    for (const bad of [undefined, null, 7, {}, [LUNATE], LUNATE + "\ud800", "\udc00" + LUNATE_SMALL,
      LUNATE.repeat(MAX_TEXT_LENGTH + 1)]) {
      assert.throws(() => foldText(bad as string), refused);
      assert.throws(() => confusableSkeleton(bad as string), refused);
    }
  });

  test("a lunate sigma copy of a symbol is flagged like a Cyrillic copy", () => {
    const list = [{ symbol: "USDC", mint: "mint-usdc-real" }];
    const flagged = { state: "impersonation", symbol: "USDC", referenceMints: ["mint-usdc-real"], via: "skeleton" };
    const verdict = (symbol: string, mint = "mint-usdc-copy") => {
      const result = fuzzyTokenSearch("usdc", [token(mint, "Dollar", symbol)], list);
      assert.equal(result.total, 1, "found by the plain Latin query");
      const { match, field, distance, reference } = result.hits[0]!;
      return { match, field, distance, reference };
    };
    const cyrillic = verdict("USD" + CYRILLIC);
    assert.deepEqual(cyrillic, { match: "skeleton", field: "symbol", distance: 0, reference: flagged });
    assert.deepEqual(verdict("USD" + LUNATE), cyrillic);
    assert.deepEqual(verdict("usd" + LUNATE_SMALL), cyrillic);
    // The listed mint itself is never called a copy.
    assert.deepEqual(verdict("USD" + LUNATE, "mint-usdc-real").reference, { state: "reference", symbol: "USDC" });
    // The digit fold runs after the skeleton, so mixed tricks are caught too.
    const mixed = fuzzyTokenSearch("coin", [token("mint-mixed", "Coin", LUNATE + "0IN")],
      [{ symbol: "COIN", mint: "mint-coin-real" }]);
    assert.deepEqual(mixed.hits[0]!.reference,
      { state: "impersonation", symbol: "COIN", referenceMints: ["mint-coin-real"], via: "skeleton" });
  });

  test("the index labels a lunate sigma copy of a verified project", () => {
    const doc = (id: string, ticker: string, verifiedProject: boolean | null): SearchDocument => ({
      synthetic: true, kind: "project", id, title: "Dollar " + id, ticker, text: "", address: null, ownerId: null,
      visibility: "public", state: "visible", observedAt: null, barkLaunched: false, verifiedProject,
    });
    const index = new SearchIndex();
    index.upsert(doc("real", "USDC", true));
    index.upsert(doc("copy", "USD" + LUNATE, null));
    for (const query of ["USDC", "USD" + LUNATE]) {
      const { items } = index.search(query, { viewerId: null, canView: () => true });
      assert.deepEqual(items.map(item => [item.subjectId, item.label]), [["real", null], ["copy", "similar name"]], query);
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
