/** Prepared fuzzy lists: `prepareFuzzyTokens` against `fuzzyTokenSearch`, and
 * both against a copy of the search as it was before lists could be prepared.
 * Synthetic names and mints only. Every random case comes from a fixed seed.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_FUZZY_LIMIT, MAX_FUZZY_DISTANCE, MAX_FUZZY_KEY_LENGTH, MAX_FUZZY_LIMIT, MAX_FUZZY_TOKENS, MAX_QUERY_LENGTH,
  MAX_REFERENCE_SYMBOLS, MAX_TITLE_LENGTH,
  boundedEditDistance, confusableSkeleton, fuzzyBound, fuzzyKey, fuzzyTokenSearch, prepareFuzzyTokens, tokenize, wellFormed,
  type FuzzyField, type FuzzyHit, type FuzzyMatch, type FuzzyResponse, type FuzzyToken, type ReferenceCheck,
  type ReferenceSymbol,
} from "../src/index.js";

const token = (mint: string, name: string, symbol: string | null): FuzzyToken => ({ mint, name, symbol });
const refusal = (message: string) => ({ name: "RangeError", message });

/** The distance function as it was: both strings are split before any length
 * is looked at. Kept word for word, so a rewrite cannot move both sides. */
function oldDistance(a: string, b: string, max: number): number {
  if (typeof a !== "string" || typeof b !== "string" || !wellFormed(a) || !wellFormed(b) ||
      !Number.isSafeInteger(max) || max < 0 || max > MAX_FUZZY_DISTANCE) {
    throw new RangeError("invalid edit distance input");
  }
  const left = [...a], right = [...b];
  if (left.length > MAX_FUZZY_KEY_LENGTH || right.length > MAX_FUZZY_KEY_LENGTH) {
    throw new RangeError("edit distance input too long");
  }
  if (Math.abs(left.length - right.length) > max) return max + 1;
  let before: number[] = [];
  let previous = right.map((_, j) => j + 1);
  previous.unshift(0);
  for (let i = 1; i <= left.length; i++) {
    const current = [i];
    let smallest = i;
    for (let j = 1; j <= right.length; j++) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      let value = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + cost);
      if (i > 1 && j > 1 && left[i - 1] === right[j - 2] && left[i - 2] === right[j - 1]) {
        value = Math.min(value, before[j - 2]! + 1);
      }
      current.push(value);
      if (value < smallest) smallest = value;
    }
    if (smallest > max) return max + 1;
    before = previous;
    previous = current;
  }
  return Math.min(previous[right.length]!, max + 1);
}

const RANK: Record<FuzzyMatch, number> = { "exact-mint": 4, exact: 3, skeleton: 2, typo: 1 };
const byText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const lookalike = (key: string) => key.replaceAll("rn", "m").replaceAll("0", "o").replaceAll("1", "l").replaceAll("i", "l");

/** Words cut again around each Han character, so a brand is a run of parts. */
const partsOf = (words: string): string[] =>
  words.split(" ").flatMap(word => word.split(/(\p{Script=Han})/u)).filter(part => part !== "");

/** The reference verdict, read off the plain list, without any groups. */
function oldReference(item: FuzzyToken, references: readonly ReferenceSymbol[]): ReferenceCheck {
  if (references.length === 0) return { state: "unchecked" };
  const key = item.symbol === null ? "" : fuzzyKey(item.symbol);
  const keyed = references.map(entry => ({ ...entry, key: fuzzyKey(entry.symbol) }));
  const same = keyed.filter(entry => entry.key === key);
  const matching = (text: string) => {
    const exact = keyed.filter(entry => entry.key === text);
    return exact.length > 0 ? exact
      : keyed.filter(entry => lookalike(entry.key) === lookalike(text)).sort((a, b) => byText(a.key, b.key));
  };
  const listed = matching(key);
  // A symbol is shown in the first spelling the list gives for its key.
  const spelling = (chosen: string) => keyed.find(entry => entry.key === chosen)!.symbol;
  const mintsIn = (entries: typeof keyed) => [...new Set(entries.map(entry => entry.mint))].sort(byText);
  if (listed.length === 0) {
    let skeleton: string;
    try { skeleton = confusableSkeleton(item.name); } catch { return { state: "unknown" }; }
    // Try every run of parts, the longest first, and go on after a match.
    const parts = partsOf(skeleton), found: (typeof keyed)[] = [];
    for (let from = 0; from < parts.length; from++) {
      for (let to = parts.length; to > from; to--) {
        const entries = matching(parts.slice(from, to).join(""));
        if (entries.length === 0) continue;
        found.push(entries);
        from = to - 1;
        break;
      }
    }
    const spelt = partsOf(tokenize(item.name).join(" "));
    const mentions = found.map(entries => ({
      symbol: spelling(entries[0]!.key), referenceMints: mintsIn(entries),
      via: entries.every(entry => entry.key === entries[0]!.key) && entries.some(entry => {
        const own = partsOf(tokenize(entry.symbol).join(" "));
        return spelt.some((_, at) => own.every((part, i) => spelt[at + i] === part));
      }) ? "exact" as const : "skeleton" as const,
    }));
    const once = mentions.filter((entry, at) =>
      mentions.findIndex(other => JSON.stringify(other) === JSON.stringify(entry)) === at);
    return once.length > 0 ? { state: "name-mentions-reference", mentions: once }
      : { state: key === "" ? "unknown" : "not-listed" };
  }
  const own = listed.find(entry => entry.mint === item.mint);
  if (own !== undefined) return { state: "reference", symbol: spelling(own.key) };
  const words = tokenize(item.symbol!).join(" ");
  return {
    state: "impersonation", symbol: spelling(listed[0]!.key),
    referenceMints: mintsIn(listed),
    via: same.some(entry => tokenize(entry.symbol).join(" ") === words) ? "exact" : "skeleton",
  };
}

/** The search as it was: every token is folded again for every query. */
function oldSearch(
  query: string, tokens: readonly FuzzyToken[], references: readonly ReferenceSymbol[], limit = DEFAULT_FUZZY_LIMIT,
): FuzzyResponse {
  const words = tokenize(query).join(" "), key = fuzzyKey(query), length = [...key].length;
  const bound = length > MAX_FUZZY_KEY_LENGTH ? 0 : fuzzyBound(length);
  const compared = (value: string, field: FuzzyField): Pick<FuzzyHit, "match" | "distance" | "field"> | null => {
    if (words !== "" && tokenize(value).join(" ") === words) return { match: "exact", distance: 0, field };
    const other = fuzzyKey(value);
    if (other === "") return null;
    if (other === key) return { match: "skeleton", distance: 0, field };
    if (bound === 0 || [...other].length > MAX_FUZZY_KEY_LENGTH) return null;
    const distance = oldDistance(key, other, bound);
    return distance <= bound ? { match: "typo", distance, field } : null;
  };
  const hits: FuzzyHit[] = [];
  for (const item of tokens) {
    const symbol = item.symbol === null ? null : compared(item.symbol, "symbol"), name = compared(item.name, "name");
    const nameWins = name !== null && (symbol === null || RANK[name.match] > RANK[symbol.match] ||
      (name.match === symbol.match && name.distance < symbol.distance));
    const found = item.mint === query ? { match: "exact-mint", distance: 0, field: "mint" } as const : nameWins ? name : symbol;
    if (found !== null) hits.push({ ...item, ...found, reference: oldReference(item, references) });
  }
  hits.sort((a, b) => RANK[b.match] - RANK[a.match] || a.distance - b.distance ||
    Number(b.reference.state === "reference") - Number(a.reference.state === "reference") ||
    Number(b.field === "symbol") - Number(a.field === "symbol") || byText(a.mint, b.mint));
  return { exactMint: tokens.some(item => item.mint === query), hits: hits.slice(0, limit), total: hits.length };
}

/** Seeded generator (mulberry32), so every run replays the same lists. */
function seeded(seed: number) {
  let state = seed >>> 0;
  const below = (limit: number): number => {
    state = (state + 0x6D2B79F5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) % limit;
  };
  const pick = <T>(items: readonly T[]): T => items[below(items.length)]!;
  return { below, pick };
}
type Random = ReturnType<typeof seeded>;

// Latin, digits, separators, combining marks, a zero-width joiner, Greek and
// Cyrillic look-alikes, a ligature, a full-width letter, emoji and an astral
// letter.
const GLYPHS = ["a", "e", "o", "n", "r", "m", "l", "I", "0", "1", " ", "-", "$", "\u{301}", "\u{308}", "\u{200D}",
  "\u{3F2}", "\u{3C3}", "\u{421}", "\u{430}", "\u{43E}", "\u{1F50}", "\u{FF21}", "\u{FB03}", "\u{1F436}", "\u{10428}"];
const BASES = ["bonk", "BONK", "Dog Wif-Hat", "cat", "CAT", "pepe", "PEPE \u{1F438}", "MErnE", "MEME", "usdc", "USD\u{421}",
  "\u{41F}\u{435}\u{43F}\u{435}", "solana", "moon cat", "constructor", "__proto__"];

/** Up to three inserts, deletes, replacements or adjacent swaps. */
function misspelt(random: Random, value: string): string {
  const points = [...value];
  for (let edits = random.below(4); edits > 0; edits--) {
    const at = random.below(points.length + 1), kind = random.below(4);
    if (kind === 0) points.splice(at, 0, random.pick(GLYPHS));
    else if (kind === 1) points.splice(at, 1);
    else if (kind === 2) points.splice(at, 1, random.pick(GLYPHS));
    else if (at > 1) points.splice(at - 2, 2, points[at - 1]!, points[at - 2]!);
  }
  return points.join("");
}
/** The same, retried until the text still has something to compare. */
function comparable(random: Random): string {
  for (;;) {
    const value = misspelt(random, random.pick(BASES));
    if (fuzzyKey(value) !== "") return value;
  }
}

/** The same symbol to the eye: other scripts, digits, and `rn` for `m`. */
const disguised = (symbol: string): string => symbol.replace(/[oO]/g, "0").replace(/m/g, "rn").replace(/a/g, "\u{430}")
  .replace(/[cC]/g, "\u{421}").replace(/[pP]/g, "\u{440}");

function randomLists(random: Random): { tokens: FuzzyToken[]; references: ReferenceSymbol[] } {
  const mints = ["constructor", "toString", "bonk", ...Array.from({ length: 24 }, (_, i) => "mint-" + i)];
  // Some symbols are missing, and some have nothing to compare.
  const symbol = () => random.pick([null, "\u{1F436}", ...Array.from({ length: 8 }, () => comparable(random))]);
  const tokens = Array.from({ length: 1 + random.below(18) }, () =>
    token(mints.splice(random.below(mints.length), 1)[0]!, comparable(random), symbol()));
  // A listed symbol is a token's own, a look-alike of it, or unrelated.
  const references = random.below(4) === 0 ? [] : Array.from({ length: 1 + random.below(8) }, () => {
    const { mint, symbol } = random.pick(tokens);
    const way = fuzzyKey(symbol ?? "") === "" ? 2 : random.below(3);
    return {
      symbol: way === 0 ? symbol! : way === 1 ? disguised(symbol!) : comparable(random),
      mint: random.below(2) === 0 ? mint : "listed-" + random.below(4),
    };
  });
  return { tokens, references };
}

test("prepared, single-call and earlier results agree on seeded lists", () => {
  const random = seeded(20261224);
  const reached: Record<string, number> = Object.create(null);
  const count = (name: string) => { reached[name] = (reached[name] ?? 0) + 1; };
  for (let list = 0; list < 400; list++) {
    const { tokens, references } = randomLists(random);
    const query = prepareFuzzyTokens(tokens, references);
    for (let round = 0; round < 6; round++) {
      const source = random.pick(tokens);
      const text = [source.mint, source.name, source.symbol ?? "bonk", misspelt(random, source.name), comparable(random),
        comparable(random)][round]!;
      if (fuzzyKey(text) === "") { count("empty"); continue; }
      const limit = random.below(3) === 0 ? 1 + random.below(4) : undefined;
      const expected = oldSearch(text, tokens, references, limit);
      const detail = JSON.stringify({ list, text, limit });
      assert.deepEqual(query(text, limit), expected, detail);
      assert.deepEqual(fuzzyTokenSearch(text, tokens, references, limit === undefined ? {} : { limit }), expected, detail);
      if (expected.total > expected.hits.length) count("cut by the limit");
      for (const hit of expected.hits) {
        count(hit.match);
        count(hit.field);
        count(hit.reference.state);
        if (hit.reference.state === "impersonation") count("via " + hit.reference.via);
        if (hit.distance === 2) count("two edits");
        assert.equal(hit.reference.state === "unchecked", references.length === 0, detail);
      }
    }
  }
  // This proves little unless the lists reach every kind of result.
  for (const name of ["exact-mint", "exact", "skeleton", "typo", "two edits", "mint", "symbol", "name", "unchecked", "unknown",
    "not-listed", "reference", "impersonation", "via exact", "via skeleton", "cut by the limit"]) {
    assert.ok((reached[name] ?? 0) >= 20, name + ": " + (reached[name] ?? 0));
  }
});

test("the distance agrees with its earlier version, refusals included", () => {
  const random = seeded(9);
  const outcome = (run: () => number): number | string => {
    try { return run(); } catch (error) { return String(error); }
  };
  const long = ["a", "\u{1F436}"].flatMap(letter =>
    [-2, -1, 0, 1].map(extra => letter.repeat(MAX_FUZZY_KEY_LENGTH + extra)));
  const seen: Record<string, number> = Object.create(null);
  for (let i = 0; i < 6000; i++) {
    const a = random.below(12) === 0 ? random.pick(long) : misspelt(random, random.pick(BASES));
    const b = random.below(12) === 0 ? random.pick(long) : random.below(3) === 0 ? random.pick(BASES) : misspelt(random, a);
    const max = random.below(40) === 0 ? random.pick([-1, 0.5, NaN, MAX_FUZZY_DISTANCE + 1])
      : random.below(MAX_FUZZY_DISTANCE + 1);
    const expected = outcome(() => oldDistance(a, b, max));
    assert.equal(outcome(() => boundedEditDistance(a, b, max)), expected, JSON.stringify({ a, b, max }));
    seen[expected] = (seen[expected] ?? 0) + 1;
  }
  for (const name of ["0", "1", "2", "3", "RangeError: invalid edit distance input",
    "RangeError: edit distance input too long"]) {
    assert.ok((seen[name] ?? 0) >= 20, name + ": " + (seen[name] ?? 0));
  }
});

/** Count the times that `run` calls one string method. Patched by hand, as
 * the node:test mocks also iterate strings. */
function calls(method: "normalize" | "toLowerCase" | typeof Symbol.iterator, run: () => void): number {
  const own = Object.getOwnPropertyDescriptor(String.prototype, method)!;
  const original = own.value as (...args: unknown[]) => unknown;
  let count = 0;
  Object.defineProperty(String.prototype, method, {
    ...own, value(this: string, ...args: unknown[]) { count++; return original.apply(this, args); },
  });
  try { run(); } finally { Object.defineProperty(String.prototype, method, own); }
  return count;
}
/** Strings split into code points: `[...text]` calls the string iterator. */
const splits = (run: () => void): number => calls(Symbol.iterator, run);

test("the distance refuses on length before it splits a string", () => {
  const dog = "\u{1F436}", tooLong = refusal("edit distance input too long");
  assert.equal(splits(() => { boundedEditDistance("bonk", "bnok", 1); }), 2, "the counter sees a real comparison");
  assert.equal(splits(() => {
    assert.equal(boundedEditDistance("bonk", "bonkers", 2), 3);
    assert.equal(boundedEditDistance("bonkers", "bonk", 2), 3);
    assert.equal(boundedEditDistance("a", "", 0), 1);
    assert.throws(() => boundedEditDistance("a".repeat(MAX_FUZZY_KEY_LENGTH + 1), "a", 1), tooLong);
    assert.throws(() => boundedEditDistance("a", dog.repeat(MAX_FUZZY_KEY_LENGTH + 1), 1), tooLong);
  }), 0);
  // Three dogs are three code points but six UTF-16 units.
  assert.equal(boundedEditDistance(dog.repeat(3), "abc", 2), 3, "same length, three replacements");
  assert.equal(boundedEditDistance(dog.repeat(3), "ab" + dog, 2), 2, "a unit count would refuse this pair");
  assert.equal(splits(() => { assert.equal(boundedEditDistance(dog.repeat(2), "abcde", 2), 3); }), 0,
    "a unit count would compare this pair");
  // A prepared query applies the same rule to its folded names.
  const query = prepareFuzzyTokens([token("mint-a", "bonkbonkbonk", "BONKERS"), token("mint-b", "b", null)]);
  assert.equal(splits(() => { assert.equal(query("bnok").total, 0); }), 1, "only the query itself is split");
});

test("a prepared list folds its tokens and references once", () => {
  // Folding lowercases plain Latin text and normalizes all other text.
  const folds = (run: () => void): number => {
    let normalized = 0;
    return calls("toLowerCase", () => { normalized = calls("normalize", run); }) + normalized;
  };
  const lists = [1, 200].map(size => ({
    tokens: Array.from({ length: size }, (_, i) => token("mint-" + i, i % 2 ? "B\u{43E}nk" : "Bonk", "BNK" + i)),
    references: Array.from({ length: size }, (_, i) => ({ symbol: "BNK" + i, mint: "listed-" + i })),
  }));
  const queries = lists.map(({ tokens, references }) => prepareFuzzyTokens(tokens, references));
  const [one, many] = queries.map(query => folds(() => {
    for (const text of ["bonk", "bnok", "BNK1", "B\u{43E}nk", "mint-0"]) query(text);
  }));
  assert.ok(one! > 0, "the counter sees the query being folded");
  assert.equal(many, one, "the work of folding must not grow with the list");
  const [first, last] = lists.map(({ tokens, references }) => folds(() => { fuzzyTokenSearch("bnok", tokens, references); }));
  assert.ok(last! > 100 * first! / 2, "a single call does fold every token: " + first + " then " + last);
});

test("typo matching stops at the key length limit on both paths", () => {
  // The limit counts code points, so 64 astral letters are 128 UTF-16 units.
  for (const letter of ["a", "\u{10428}"]) {
    const [below, full, above] = [-1, 0, 1].map(extra => letter.repeat(MAX_FUZZY_KEY_LENGTH + extra));
    const tokens = [token("below", below!, null), token("full", full!, null), token("above", above!, null)];
    const query = prepareFuzzyTokens(tokens);
    const cases: [string, [string, FuzzyMatch, number][]][] = [
      [below!, [["below", "exact", 0], ["full", "typo", 1]]],
      [full!, [["full", "exact", 0], ["below", "typo", 1]]],
      [above!, [["above", "exact", 0]]],
    ];
    for (const [text, expected] of cases) {
      for (const result of [query(text), fuzzyTokenSearch(text, tokens), oldSearch(text, tokens, [])]) {
        assert.deepEqual(result.hits.map(hit => [hit.mint, hit.match, hit.distance]), expected);
      }
    }
  }
});

const LIGATURE = "\u{FDFA}"; // One unit that folds to 18.
const good = token("mint-good", "Bonk", "BONK");
const unfoldable = token("mint-long", LIGATURE.repeat(MAX_TITLE_LENGTH), null);

test("errors keep their order when an input breaks several rules", () => {
  const damaged = [good, good, null] as unknown as FuzzyToken[];
  const listed = [{ symbol: "BONK", mint: "mint-good" }];
  // Each step repairs only the rule that the previous step named.
  const steps: [string, unknown, unknown, unknown, unknown][] = [
    ["invalid search query", "", 0, null, null],
    ["invalid search query", "\ud800", 0, null, null],
    ["invalid search query", "$".repeat(MAX_QUERY_LENGTH + 1), 0, null, null],
    ["invalid fuzzy limit", "$$$", 0, null, null],
    ["invalid token list", "$$$", 1, null, null],
    ["invalid token list", "$$$", 1, Array(MAX_FUZZY_TOKENS + 1).fill(null), null],
    ["invalid reference list", "$$$", 1, damaged, null],
    ["invalid reference list", "$$$", 1, damaged, Array(MAX_REFERENCE_SYMBOLS + 1).fill(null)],
    ["invalid reference symbol", "$$$", 1, damaged, [null]],
    ["invalid reference symbol", "$$$", 1, damaged, [...listed, { symbol: "$", mint: "mint-a" }]],
    ["invalid reference symbol", "$$$", 1, damaged, [...listed, { symbol: "BONK", mint: "bad mint" }]],
    ["empty search query", "$$$", 1, damaged, listed],
    ["invalid search text", LIGATURE.repeat(MAX_QUERY_LENGTH), 1, damaged, listed],
    ["duplicate token mint", "bonk", 1, damaged, listed],
  ];
  const aboutLists = /token|reference/;
  for (const [message, query, limit, tokens, references] of steps) {
    const list = tokens as FuzzyToken[], known = references as ReferenceSymbol[];
    assert.throws(() => fuzzyTokenSearch(query as string, list, known, { limit: limit as number }), refusal(message));
    if (aboutLists.test(message)) {
      // No query exists yet, so the list errors are all that preparing can see.
      assert.throws(() => prepareFuzzyTokens(list, known), refusal(message));
    } else {
      const prepared = prepareFuzzyTokens([good], listed);
      assert.throws(() => prepared(query as string, limit as number), refusal(message));
      assert.equal(prepared("bonk", 1).total, 1, "a refused query leaves the list usable");
    }
  }
});

test("the first bad token in list order names the error", () => {
  const nameless = token("mint-good", " ", null);
  const cases: [string, unknown[]][] = [
    ["invalid fuzzy token", [good, null, good]],
    ["invalid fuzzy token", [good, nameless]], // Its mint is a repeat too.
    ["invalid fuzzy token", [good, undefined, unfoldable]],
    ["invalid fuzzy token", [token("__proto__", "Bonk", null), good, good]],
    ["invalid fuzzy token", [token("mint-a", "Bonk", undefined as unknown as null), good, good]],
    ["duplicate token mint", [good, good, null]],
    ["duplicate token mint", [good, { ...unfoldable, mint: good.mint }, null]],
    ["invalid search text", [good, unfoldable, null]],
    ["invalid search text", [unfoldable, good, good]],
  ];
  for (const [message, list] of cases) {
    const tokens = list as FuzzyToken[];
    assert.throws(() => fuzzyTokenSearch("bonk", tokens), refusal(message));
    assert.throws(() => prepareFuzzyTokens(tokens), refusal(message));
  }
});

test("a name too long to fold is refused when prepared, but its mint still finds it", () => {
  const tokens = [good, unfoldable];
  const found = fuzzyTokenSearch("mint-long", tokens, [good as { symbol: string; mint: string }]);
  assert.deepEqual(found, {
    exactMint: true, total: 1,
    hits: [{ ...unfoldable, match: "exact-mint", distance: 0, field: "mint", reference: { state: "unknown" } }],
  });
  assert.throws(() => prepareFuzzyTokens(tokens), refusal("invalid search text"));
  // Equal words decide before the key is needed. In this name only the key is too long.
  const spelt = (sigma: string) => LIGATURE.repeat(225) + "\u{1F50}".repeat(20) + (sigma + "\u{301}").repeat(5);
  const name = spelt("\u{3C3}");
  assert.throws(() => fuzzyKey(name), refusal("invalid search text"));
  assert.deepEqual(fuzzyTokenSearch(spelt("\u{3F2}"), [token("mint-key", name, null)]).hits.map(hit => hit.match), ["exact"]);
  assert.throws(() => prepareFuzzyTokens([token("mint-key", name, null)]), refusal("invalid search text"));
  // The other way round: only the words are too long, while the key fits.
  const wordy = LIGATURE.repeat(225) + "\u{3F2}\u{301}".repeat(24);
  assert.ok(fuzzyKey(wordy).length > 0);
  assert.throws(() => tokenize(wordy), refusal("invalid search text"));
  assert.throws(() => fuzzyTokenSearch("bonk", [token("mint-words", wordy, null)]), refusal("invalid search text"));
  assert.throws(() => prepareFuzzyTokens([token("mint-words", wordy, null)]), refusal("invalid search text"));
});

test("later changes to the input do not reach a prepared list", () => {
  const tokens = [{ mint: "mint-real", name: "Bonk", symbol: "BONK" as string | null },
    { mint: "mint-copy", name: "Bonk", symbol: "B0NK" }];
  const references = [{ symbol: "BONK", mint: "mint-real" }];
  const query = prepareFuzzyTokens(tokens, references), unlisted = prepareFuzzyTokens(tokens, []);
  const texts = ["bonk", "bnok", "mint-copy", "pepe"];
  const before = JSON.stringify(texts.map(text => [query(text), unlisted(text)]));
  assert.ok(before.includes('"impersonation"') && before.includes('"unchecked"'));
  Object.assign(tokens[0]!, { mint: "mint-new", name: "Pepe", symbol: null });
  tokens.reverse();
  tokens.push({ mint: "mint-extra", name: "Bonk", symbol: "BONK" }, null as never);
  Object.assign(references[0]!, { symbol: "PEPE", mint: "mint-copy" });
  assert.equal(JSON.stringify(texts.map(text => [query(text), unlisted(text)])), before);
  references.length = 0;
  tokens.length = 0;
  assert.equal(JSON.stringify(texts.map(text => [query(text), unlisted(text)])), before);
  assert.equal(query("bonk").hits[0]!.reference.state, "reference", "an emptied list does not turn into no check");
});

/** Every object and array inside `value`, itself included. */
function parts(value: unknown): object[] {
  return typeof value === "object" && value !== null ? [value, ...Object.values(value).flatMap(parts)] : [];
}

test("changing a result does not reach a later query", () => {
  const tokens = [token("mint-real", "Bonk", "BONK"), token("mint-copy", "Bonk", "BONK"), token("mint-digit", "Bonk", "B0NK"),
    token("mint-none", "Bonk", null), token("mint-other", "Bonk", "PEPE")];
  const references = [{ symbol: "BONK", mint: "mint-real" }, { symbol: "B0NK", mint: "mint-listed" },
    { symbol: "BONK", mint: "mint-too" }];
  const query = prepareFuzzyTokens(tokens, references);
  for (const text of ["bonk", "bnok", "mint-digit"]) {
    const first = query(text), second = query(text), before = JSON.stringify(first);
    assert.equal(JSON.stringify(second), before);
    const held = new Set(parts(first));
    assert.ok(held.size > 3 && parts(second).every(part => !held.has(part)), "two results must share no object");
    for (const part of parts(first)) {
      assert.equal(Object.isFrozen(part), false);
      if (Array.isArray(part)) part.reverse().push("mint-planted");
      else for (const name of Object.keys(part)) (part as Record<string, unknown>)[name] = "planted";
    }
    assert.notEqual(JSON.stringify(first), before);
    assert.equal(JSON.stringify(query(text)), before);
  }
  // The look-alike route builds its mint list differently, so check it as well.
  const alike = prepareFuzzyTokens([token("mint-w", "Wolf", "W1F")],
    [{ symbol: "WIF", mint: "mint-b" }, { symbol: "WLF", mint: "mint-a" }]);
  const flagged = () => alike("wolf").hits[0]!.reference as { readonly referenceMints: readonly string[] };
  (flagged().referenceMints as string[]).length = 0;
  assert.deepEqual(flagged(), { state: "impersonation", symbol: "WIF", referenceMints: ["mint-a", "mint-b"], via: "skeleton" });
});

test("names of object members are ordinary text", () => {
  const tokens = [token("constructor", "__proto__", "constructor"), token("toString", "constructor", "__proto__"),
    token("hasOwnProperty", "valueOf", "proto")];
  assert.throws(() => prepareFuzzyTokens([token("__proto__", "Bonk", null)]), refusal("invalid fuzzy token"));
  const unlisted = prepareFuzzyTokens(tokens, [{ symbol: "BONK", mint: "mint-real" }]);
  assert.deepEqual(unlisted("constructor").hits.map(hit => [hit.mint, hit.match, hit.field, hit.reference.state]),
    [["constructor", "exact-mint", "mint", "not-listed"], ["toString", "exact", "name", "not-listed"]]);
  const references = [{ symbol: "constructor", mint: "valueOf" }, { symbol: "__proto__", mint: "toString" }];
  const query = prepareFuzzyTokens(tokens, references);
  const copied = (symbol: string, mint: string) => ({ state: "impersonation", symbol, referenceMints: [mint], via: "exact" });
  assert.deepEqual(query("__proto__").hits.map(hit => [hit.mint, hit.match, hit.field, hit.reference]), [
    ["toString", "exact", "symbol", { state: "reference", symbol: "__proto__" }],
    ["hasOwnProperty", "exact", "symbol", copied("__proto__", "toString")],
    ["constructor", "exact", "name", copied("constructor", "valueOf")],
  ]);
  for (const text of ["__proto__", "constructor", "toString", "valueof", "prtoo"]) {
    assert.deepEqual(query(text), oldSearch(text, tokens, references), text);
  }
});

test("prepared limits, defaults and empty lists", () => {
  const pad = (i: number) => "mint-" + String(i).padStart(5, "0");
  const full = Array.from({ length: MAX_FUZZY_TOKENS }, (_, i) => token(pad(i), "Bonk", null));
  const references = Array.from({ length: MAX_REFERENCE_SYMBOLS }, (_, i) => ({ symbol: "S" + i, mint: pad(i) }));
  const query = prepareFuzzyTokens(full, references);
  assert.equal(query("bnok").total, MAX_FUZZY_TOKENS);
  assert.deepEqual([undefined, 1, MAX_FUZZY_LIMIT].map(limit => query("bonk", limit).hits.length),
    [DEFAULT_FUZZY_LIMIT, 1, MAX_FUZZY_LIMIT]);
  assert.deepEqual(query("bonk", 2).hits.map(hit => hit.mint), [pad(0), pad(1)]);
  for (const limit of [0, -1, 1.5, NaN, Infinity, MAX_FUZZY_LIMIT + 1, "5" as unknown as number]) {
    assert.throws(() => query("bonk", limit), refusal("invalid fuzzy limit"), String(limit));
  }
  assert.throws(() => prepareFuzzyTokens([...full, token("mint-extra", "Bonk", null)]), refusal("invalid token list"));
  assert.throws(() => prepareFuzzyTokens(full, [...references, { symbol: "S", mint: "mint-extra" }]),
    refusal("invalid reference list"));
  const nothing = prepareFuzzyTokens([]);
  assert.deepEqual(nothing("bonk"), { exactMint: false, hits: [], total: 0 });
  assert.throws(() => nothing("$$$"), refusal("empty search query"));
  // Omitted references and an empty list both mean nothing was compared.
  for (const unchecked of [prepareFuzzyTokens([good]), prepareFuzzyTokens([good], [])]) {
    assert.deepEqual(unchecked("bonk").hits.map(hit => hit.reference), [{ state: "unchecked" }]);
  }
});
