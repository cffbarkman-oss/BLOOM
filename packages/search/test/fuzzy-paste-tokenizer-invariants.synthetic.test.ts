/** Class C1 invariants for folding, fuzzy matching, paste resolution and the
 * search index. Synthetic data only: every address is computed below, and no
 * test reads a file, a network or the deployment profile of this process.
 * Existing suites hold the worked examples; this one holds exhaustive sweeps,
 * exact limits and independently written oracles.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import test from "node:test";
import { promisify } from "node:util";
import fc from "fast-check";
import {
  MAX_ADDRESS_LENGTH, MAX_FUZZY_DISTANCE, MAX_FUZZY_KEY_LENGTH, MAX_FUZZY_LIMIT, MAX_FUZZY_TOKENS, MAX_ID_LENGTH,
  MAX_PASTE_LENGTH, MAX_QUERY_LENGTH, MAX_SUGGESTIONS, MAX_TEXT_LENGTH, MAX_TICKER_LENGTH, MAX_TITLE_LENGTH,
  PASTE_HOSTS, RANKING_CONFIG, SEARCH_KINDS, SearchIndex,
  boundedEditDistance, confusableSkeleton, foldText, fuzzyBound, fuzzyKey, fuzzyTokenSearch, isMintAddress,
  resolvePaste, searchDocumentAllows, tokenize, wellFormed,
  type FuzzyToken, type SearchAudience, type SearchDocument, type SearchHit,
} from "../src/index.js";

const hex = (value: string) => [...value].map(char => char.codePointAt(0)!.toString(16)).join(" ");

// Mixed scripts, combining marks, ignorable characters, separators, ligatures
// and astral letters: the inputs where two normalisation passes could differ.
const awkward = fc.string({
  unit: fc.constantFrom("a", "Z", "0", " ", "-", "$", "\u{301}", "\u{308}", "\u{327}", "\u{345}", "\u{342}", "\u{200D}",
    "\u{130}", "\u{131}", "\u{DF}", "\u{1E9E}", "\u{3A3}", "\u{3C2}", "\u{3B1}", "\u{3C5}", "\u{413}", "\u{421}",
    "\u{3F2}", "\u{3F9}", "\u{1F50}", "\u{1F88}", "\u{1FB7}", "\u{FB03}", "\u{FF21}", "\u{13A0}", "\u{AB70}",
    "\u{1D400}", "\u{10400}", "\u{1112}", "\u{1161}", "\u{11AB}", "\u{1F331}", "\u{3164}"),
  maxLength: 12,
});

test("wellFormed agrees with a unit scan at any length", () => {
  // Oracle: every high surrogate is followed by a low one, with no spare low.
  const unitOracle = (value: string): boolean => {
    for (let i = 0; i < value.length; i++) {
      const unit = value.charCodeAt(i);
      if (unit < 0xd800 || unit > 0xdfff) continue;
      const next = value.charCodeAt(i + 1);
      if (unit > 0xdbff || !(next >= 0xdc00 && next <= 0xdfff)) return false;
      i++;
    }
    return true;
  };
  const units = ["a", "\u{E9}", "\ud7ff", "\ud800", "\udbff", "\udc00", "\udfff", "\ue000"];
  let accepted = 0, refused = 0;
  for (const a of units) for (const b of units) for (const c of units) {
    const value = a + b + c;
    assert.equal(wellFormed(value), unitOracle(value), hex(value));
    if (unitOracle(value)) accepted++; else refused++;
  }
  assert.ok(accepted > 0 && refused > 0);
  // The predicate has no length bound of its own; the readers below add one.
  const long = "\u{1F331}".repeat(MAX_TEXT_LENGTH);
  assert.equal(wellFormed(long), true);
  assert.equal(wellFormed(long + "\ud83c"), false);
});

test("oversized input is refused even when its folded form would fit", () => {
  // Each pair composes to one letter, so the output is half the input.
  const pair = "E\u{301}";
  const limit = pair.repeat(MAX_TEXT_LENGTH / 2);
  for (const read of [foldText, confusableSkeleton, (value: string) => tokenize(value).join(" ")]) {
    assert.equal(read(limit), "\u{E9}".repeat(MAX_TEXT_LENGTH / 2));
    assert.throws(() => read(limit + pair), { name: "RangeError", message: "invalid search text" });
    assert.throws(() => read(limit + " "), { name: "RangeError", message: "invalid search text" });
  }
});

test("ignorable characters vanish from a skeleton but still split words", () => {
  for (const hidden of ["\u{AD}", "\u{200B}", "\u{200D}", "\u{2060}", "\u{FEFF}"]) {
    assert.equal(confusableSkeleton("ced" + hidden + "ar"), "cedar", hex(hidden));
    assert.equal(fuzzyKey(hidden + "cedar" + hidden), "cedar", hex(hidden));
    assert.equal(confusableSkeleton(hidden), "", hex(hidden));
    assert.deepEqual(tokenize("ced" + hidden + "ar"), ["ced", "ar"], hex(hidden));
  }
  // A visible separator stays a word break.
  assert.equal(confusableSkeleton("ced-ar"), "ced ar");
});

test("folding and skeletons are idempotent for every basic-plane character", () => {
  // Joined failures are compared so that one run names every bad code point.
  const unstable: string[] = [], reshaped: string[] = [];
  let changed = 0;
  for (let code = 0; code <= 0xffff; code++) {
    if (code >= 0xd800 && code <= 0xdfff) continue;
    const char = String.fromCharCode(code);
    const folded = foldText(char);
    const skeleton = confusableSkeleton(char);
    if (folded !== char) changed++;
    if (foldText(folded) !== folded || confusableSkeleton(skeleton) !== skeleton) unstable.push(code.toString(16));
    if (confusableSkeleton(folded) !== skeleton) reshaped.push(code.toString(16));
  }
  assert.deepEqual(unstable, []);
  // Only the two lunate sigmas lose their shape when folded first.
  assert.deepEqual(reshaped, ["3f2", "3f9"]);
  assert.ok(changed > 1000, "the sweep reached real folds");
});

test("normalisation is idempotent and ordered on mixed strings", () => {
  fc.assert(fc.property(awkward, value => {
    const folded = foldText(value);
    assert.equal(foldText(folded), folded);
    const words = tokenize(value);
    assert.deepEqual(tokenize(folded), words, "tokenize folds its input first");
    assert.deepEqual(tokenize(words.join(" ")), words);
    for (const word of words) {
      assert.match(word, /^[\p{L}\p{N}][\p{L}\p{N}\p{M}]*$/u);
      assert.ok(folded.includes(word));
    }
    const skeleton = confusableSkeleton(value);
    assert.equal(confusableSkeleton(skeleton), skeleton);
    assert.equal(fuzzyKey(value), skeleton.split(" ").join(""));
  }), { seed: 20261222, numRuns: 3000 });
});

test("every listed confusable collapses to its Latin letter in both cases", () => {
  // Written from the letter shapes, as escapes, so a glyph swap is visible.
  const lookalikes: Record<string, string[]> = {
    a: ["\u{430}", "\u{3B1}"], b: ["\u{432}", "\u{3B2}"], c: ["\u{441}", "\u{3F2}"], e: ["\u{435}", "\u{3B5}"],
    h: ["\u{43D}", "\u{3B7}"], i: ["\u{456}", "\u{3B9}"], j: ["\u{458}"], k: ["\u{43A}", "\u{3BA}"],
    m: ["\u{43C}", "\u{3BC}"], n: ["\u{43F}"], o: ["\u{43E}", "\u{3BF}"], p: ["\u{440}", "\u{3C1}"], s: ["\u{455}"],
    t: ["\u{442}", "\u{3C4}"], x: ["\u{445}", "\u{3C7}"], y: ["\u{443}", "\u{3C5}"], z: ["\u{3B6}"],
  };
  for (const [latin, characters] of Object.entries(lookalikes)) {
    for (const lower of characters) {
      for (const char of [lower, lower.toUpperCase()]) {
        assert.equal(confusableSkeleton(char), latin, hex(char));
        assert.equal(confusableSkeleton("q" + char + "q"), "q" + latin + "q", hex(char));
        assert.equal(confusableSkeleton(char + "\u{301}"), confusableSkeleton(latin + "\u{301}"), hex(char));
        // A copied symbol is flagged against the listed one, whichever letter was swapped.
        const copy = fuzzyTokenSearch("copy", [{ mint: "mint-copy", name: "Copy", symbol: "Q" + char + "Q" }],
          [{ symbol: "Q" + latin.toUpperCase() + "Q", mint: "mint-real" }]);
        assert.deepEqual(copy.hits.map(hit => hit.reference), [{ state: "impersonation",
          symbol: "Q" + latin.toUpperCase() + "Q", referenceMints: ["mint-real"], via: "skeleton" }], hex(char));
      }
      // Folding alone keeps the scripts apart; only the skeleton joins them.
      assert.notEqual(foldText(lower), latin, hex(lower));
    }
  }
  // Conservative on purpose: these shapes stay distinct from the Latin letter.
  for (const [other, latin] of [["0", "o"], ["1", "l"], ["\u{131}", "i"], ["\u{251}", "a"], ["\u{433}", "r"]] as const) {
    assert.notEqual(confusableSkeleton(other), latin, hex(other));
  }
});

test("edit distance one is exactly the single-edit neighbourhood", () => {
  const letters = ["a", "b", "c"];
  const words = [""];
  for (let i = 0; words[i]!.length < 4; i++) for (const letter of letters) words.push(words[i]! + letter);
  assert.equal(words.length, 1 + 3 + 9 + 27 + 81);
  // Oracle: apply each edit by hand rather than run another distance table.
  const neighbours = (word: string): Set<string> => {
    const out = new Set<string>();
    for (let i = 0; i <= word.length; i++) {
      const head = word.slice(0, i), tail = word.slice(i);
      for (const letter of letters) {
        out.add(head + letter + tail);
        if (tail) out.add(head + letter + tail.slice(1));
      }
      if (tail) out.add(head + tail.slice(1));
      if (tail.length > 1) out.add(head + tail[1]! + tail[0]! + tail.slice(2));
    }
    out.delete(word);
    return out;
  };
  for (const a of words) {
    const near = neighbours(a);
    for (const b of words) {
      const distance = boundedEditDistance(a, b, MAX_FUZZY_DISTANCE);
      const pair = a + "/" + b;
      assert.equal(distance === 0, a === b, pair);
      assert.equal(distance === 1, near.has(b), pair);
      assert.equal(boundedEditDistance(b, a, MAX_FUZZY_DISTANCE), distance, pair);
      // A tighter cutoff only caps the result; it never changes a kept one.
      for (let max = 0; max <= MAX_FUZZY_DISTANCE; max++) {
        assert.equal(boundedEditDistance(a, b, max), Math.min(distance, max + 1), pair);
      }
    }
  }
  // Optimal string alignment never edits a swapped pair again, so this is 3.
  assert.equal(boundedEditDistance("ca", "abc", MAX_FUZZY_DISTANCE), 3);
});

test("edit distance holds at the exact key length and cutoff limits", () => {
  assert.equal(MAX_FUZZY_DISTANCE, 2);
  // The limit counts code points: 64 astral letters are 128 UTF-16 units.
  for (const letter of ["a", "\u{10428}"]) {
    const full = letter.repeat(MAX_FUZZY_KEY_LENGTH);
    for (let max = 0; max <= MAX_FUZZY_DISTANCE; max++) assert.equal(boundedEditDistance(full, full, max), 0);
    assert.equal(boundedEditDistance(full, "b" + letter.repeat(MAX_FUZZY_KEY_LENGTH - 2) + "b", 2), 2);
    assert.equal(boundedEditDistance(full, "b".repeat(MAX_FUZZY_KEY_LENGTH), 2), 3);
    for (const [a, b] of [[full + letter, full], [full, full + letter], [full + letter, full + letter]] as const) {
      assert.throws(() => boundedEditDistance(a, b, 2), { name: "RangeError", message: "edit distance input too long" });
    }
  }
  for (const max of [-1, MAX_FUZZY_DISTANCE + 1, 0.5, NaN, Infinity]) {
    assert.throws(() => boundedEditDistance("a", "a", max), { message: "invalid edit distance input" }, String(max));
  }
  for (let length = 0; length <= MAX_FUZZY_KEY_LENGTH; length++) {
    assert.ok(fuzzyBound(length) <= MAX_FUZZY_DISTANCE);
    assert.ok(length === 0 || fuzzyBound(length) >= fuzzyBound(length - 1));
  }
});

test("fuzzy search caps the page while total counts every match", () => {
  const pad = (n: number) => String(n).padStart(5, "0");
  // Three match classes plus noise, supplied in descending mint order.
  const names = ["Orchard", "Orch\u{430}rd", "Orchrad", "Meadow"];
  const tokens: FuzzyToken[] = Array.from({ length: 4 * 60 }, (_, i) =>
    ({ mint: "mint-" + pad(9999 - i), name: names[i % 4]!, symbol: null }));
  const page = fuzzyTokenSearch("orchard", tokens, [], { limit: MAX_FUZZY_LIMIT });
  assert.equal(MAX_FUZZY_LIMIT, 100);
  assert.equal(page.hits.length, MAX_FUZZY_LIMIT);
  assert.equal(page.total, 180);
  assert.deepEqual(page.hits.map(hit => hit.match),
    [...Array<string>(60).fill("exact"), ...Array<string>(40).fill("skeleton")]);
  for (let i = 1; i < page.hits.length; i++) {
    const a = page.hits[i - 1]!, b = page.hits[i]!;
    assert.ok(a.match !== b.match || a.mint < b.mint, "ties follow the mint");
  }
  // A smaller page is a prefix of a larger one, whatever the input order.
  const reversed = [...tokens].reverse();
  for (const limit of [1, 59, 61, 99]) {
    const smaller = fuzzyTokenSearch("orchard", reversed, [], { limit });
    assert.deepEqual(smaller.hits, page.hits.slice(0, limit));
    assert.equal(smaller.total, 180);
  }
  for (const limit of [0, -1, 1.5, NaN, Infinity, MAX_FUZZY_LIMIT + 1]) {
    assert.throws(() => fuzzyTokenSearch("orchard", [], [], { limit }), { message: "invalid fuzzy limit" }, String(limit));
  }
  const many = Array.from({ length: MAX_FUZZY_TOKENS }, (_, i) => ({ mint: "mint-" + pad(i), name: "Orchard", symbol: null }));
  assert.equal(fuzzyTokenSearch("orchard", many).total, MAX_FUZZY_TOKENS);
  assert.throws(() => fuzzyTokenSearch("orchard", [...many, { mint: "mint-extra", name: "Orchard", symbol: null }]),
    { message: "invalid token list" });
});

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** Base58 text of a big-endian value held in `size` bytes. */
function base58Fixture(value: bigint, size = 32): string {
  let digits = "", rest = value, used = 0;
  for (let v = value; v > 0n; v >>= 8n) used++;
  for (; rest > 0n; rest /= 58n) digits = ALPHABET[Number(rest % 58n)]! + digits;
  return "1".repeat(size - used) + digits;
}
const TOP = 1n << 256n;
const mint = base58Fixture(TOP / 3n);
const otherMint = base58Fixture(TOP / 7n);

test("isMintAddress is exact at every byte-length boundary", () => {
  // For each leading-zero count, the smallest and largest 32-byte values pass.
  for (let used = 1n; used <= 32n; used++) {
    for (const value of [1n << (8n * (used - 1n)), (1n << (8n * used)) - 1n]) {
      const address = base58Fixture(value);
      assert.equal(isMintAddress(address), true, address);
      // One zero byte more or fewer is a wrong length.
      assert.equal(isMintAddress("1" + address), false, address);
      if (used < 32n) assert.equal(isMintAddress(address.slice(1)), false, address);
    }
  }
  assert.equal(isMintAddress("1".repeat(32)), true, "all-zero address");
  // 2^256 needs 33 bytes, yet its text is as long as that of 2^256 - 1.
  assert.equal(base58Fixture(TOP, 33).length, base58Fixture(TOP - 1n).length);
  assert.equal(isMintAddress(base58Fixture(TOP, 33)), false);
  assert.equal(isMintAddress("z".repeat(44)), false);
  // A character outside the alphabet is refused at every position.
  for (let i = 0; i < mint.length; i++) {
    for (const bad of ["0", "O", "I", "l", "+", " ", "\u{FF11}", "\u{430}"]) {
      assert.equal(isMintAddress(mint.slice(0, i) + bad + mint.slice(i + 1)), false, bad + " at " + i);
    }
  }
});

test("paste length is limited before trimming and before any parsing", () => {
  assert.equal(MAX_PASTE_LENGTH, 2048);
  const tooLong = { kind: "not-recognised", reason: "too-long" };
  const link = "https://pump.fun/coin/" + mint + "?ref=";
  const full = link + "x".repeat(MAX_PASTE_LENGTH - link.length);
  assert.deepEqual(resolvePaste(full), { kind: "mint", mint, source: "pump.fun" });
  assert.deepEqual(resolvePaste(full + "x"), tooLong);
  // Outer spaces count, so a valid mint in an oversized paste is refused.
  assert.deepEqual(resolvePaste(mint.padEnd(MAX_PASTE_LENGTH)), { kind: "mint", mint, source: "raw" });
  assert.deepEqual(resolvePaste(mint.padEnd(MAX_PASTE_LENGTH + 1)), tooLong);
  assert.deepEqual(resolvePaste(" ".repeat(MAX_PASTE_LENGTH)), { kind: "not-recognised", reason: "empty" });
  assert.deepEqual(resolvePaste(" ".repeat(MAX_PASTE_LENGTH + 1)), tooLong);
});

test("every host route resolves and every near-miss host is refused", () => {
  let routes = 0;
  for (const entry of PASTE_HOSTS) {
    for (const host of entry.hosts) {
      for (const route of entry.routes) {
        routes++;
        const path = "/" + route.path.map(part =>
          part !== "*" ? part : route.take === "swap-path" ? "SOL-" + mint : mint).join("/") +
          (route.take === "swap-query" ? "?sell=SOL&buy=" + mint : "");
        const expected = route.role === "mint"
          ? { kind: "mint", mint, source: entry.source }
          : { kind: "pair-or-mint", address: mint, source: entry.source };
        for (const link of ["https://" + host + path, "http://" + host + path, host + path, " " + host.toUpperCase() + path]) {
          assert.deepEqual(resolvePaste(link), expected, link);
        }
        for (const near of ["app." + host, "x" + host, host.slice(1), host + ".example", host + "x", host + ".",
          host.replace(".", "-"), "example.test"]) {
          assert.deepEqual(resolvePaste("https://" + near + path), { kind: "not-recognised", reason: "unsupported-host" }, near);
        }
        // A bad address on a good host names the host but returns no address.
        const damaged = resolvePaste("https://" + host + path.replace(mint, mint.slice(0, -1) + "0"));
        assert.deepEqual(damaged, { kind: "not-recognised", reason: "invalid-address", source: entry.source });
      }
    }
  }
  assert.equal(routes, 18, "nine routes on two host names each");
});

test("a resolved paste returns only an address from the text", () => {
  const part = fc.constantFrom("https://", "http://", "ftp://", "pump.fun", "dexscreener.com", "birdeye.so", "jup.ag",
    "evil.example", "/", "coin", "token", "tokens", "solana", "swap", "?buy=", "&sell=", "?chain=base", "@", ":443", "-", "#",
    " ", "\\", mint, otherMint, mint.slice(1));
  // Weighted towards link shapes, so that real resolutions are common.
  const linkLike = fc.tuple(fc.constantFrom("", "https://"),
    fc.constantFrom("pump.fun/", "pump.fun/coin/", "dexscreener.com/solana/", "jup.ag/tokens/", "jup.ag/coin/", "evil.example/"),
    fc.constantFrom(mint, otherMint, "x"), fc.constantFrom("", "/", "?chain=base", "#x", "-")).map(parts => parts.join(""));
  let resolved = 0, refused = 0;
  fc.assert(fc.property(fc.oneof(linkLike, fc.array(part, { maxLength: 7 }).map(parts => parts.join(""))), text => {
    const result = resolvePaste(text);
    assert.deepEqual(resolvePaste(text), result);
    if (result.kind === "not-recognised") { refused++; return; }
    resolved++;
    const address = result.kind === "mint" ? result.mint : result.address;
    assert.ok(isMintAddress(address) && text.includes(address), text);
    assert.equal(result.kind === "pair-or-mint", result.source === "dexscreener", text);
    if (result.source !== "raw") assert.ok(text.includes(result.source === "jupiter" ? "jup.ag" : result.source), text);
  }), { seed: 20261222, numRuns: 3000 });
  assert.ok(resolved > 300 && refused > 300, resolved + " resolved, " + refused + " refused");
});

function row(id: string, fields: Partial<SearchDocument> = {}): SearchDocument {
  return {
    synthetic: true, kind: "project", id, title: "Cedar", ticker: null, text: "", address: null, ownerId: null,
    visibility: "public", state: "visible", observedAt: null, barkLaunched: false, verifiedProject: null, ...fields,
  };
}
const audience: SearchAudience = { viewerId: "viewer", canView: () => true };
function indexOf(rows: readonly SearchDocument[]): SearchIndex {
  const index = new SearchIndex();
  for (const item of rows) index.upsert(item);
  return index;
}

test("index fields are accepted at their limit but not past it", () => {
  assert.deepEqual([MAX_QUERY_LENGTH, MAX_TITLE_LENGTH, MAX_TICKER_LENGTH, MAX_TEXT_LENGTH, MAX_ID_LENGTH, MAX_ADDRESS_LENGTH],
    [256, 512, 64, 4096, 200, 200]);
  const limits = [["title", MAX_TITLE_LENGTH], ["ticker", MAX_TICKER_LENGTH], ["text", MAX_TEXT_LENGTH],
    ["id", MAX_ID_LENGTH], ["address", MAX_ADDRESS_LENGTH], ["ownerId", MAX_ID_LENGTH]] as const;
  for (const [field, limit] of limits) {
    const index = indexOf([row("limit", { [field]: "q".repeat(limit) })]);
    // An address matches only in full.
    const query = field === "address" ? "q".repeat(limit) : field === "id" || field === "ownerId" ? "cedar" : "qqq";
    assert.equal(index.search(query, audience).total, 1, field);
    assert.throws(() => index.upsert(row("limit", { [field]: "q".repeat(limit + 1) })), RangeError, field);
  }
  const index = indexOf([row("limit", { title: "q".repeat(MAX_QUERY_LENGTH) })]);
  assert.equal(index.search("q".repeat(MAX_QUERY_LENGTH), audience).total, 1);
  assert.throws(() => index.search("q".repeat(MAX_QUERY_LENGTH + 1), audience), { message: "invalid search query" });
});

test("searchDocumentAllows admits only external public rows outside the test profile", async () => {
  // A child process pins the profile, so this one never changes its own.
  const script = `
    const { SEARCH_KINDS, SearchIndex, searchDocumentAllows } = await import(process.argv[1]);
    const index = new SearchIndex();
    const allowed = [], indexed = [], refusals = new Set();
    let checked = 0;
    for (const kind of SEARCH_KINDS) for (const visibility of ["public", "followers", "friends", "private", "unknown"])
      for (const barkLaunched of [true, false, null]) {
        checked++;
        const id = [kind, visibility, barkLaunched].join("-");
        const doc = { synthetic: true, kind, id, title: "Cedar " + id, ticker: null, text: "", address: null, ownerId: null,
          visibility, state: "visible", observedAt: null, barkLaunched, verifiedProject: null };
        if (searchDocumentAllows(doc)) allowed.push(id);
        try { index.upsert(doc); } catch (error) { refusals.add(error.code); }
      }
    const found = index.search("cedar", { viewerId: "viewer", canView: () => true });
    for (const item of found.items) indexed.push(item.subjectId);
    console.log([checked, allowed, indexed, found.total, found.suggestions, [...refusals]].join("|"));
  `;
  // execFile rejects on a non-zero exit, so a crashed child fails the test.
  const run = async (profile: string): Promise<string> => (await promisify(execFile)(process.execPath,
    ["--input-type=module", "-e", script, new URL("../src/index.js", import.meta.url).href],
    { encoding: "utf8", env: { BARK_FRONTIER_PROFILE: profile } })).stdout.trim();
  const outside = "75|token-public-false,project-public-false|project-public-false,token-public-false|2|" +
    "Cedar project-public-false,Cedar token-public-false|compliance-pending";
  const profiles = ["devnet", "localnet", "production", "unknown"];
  const [inTest, ...others] = await Promise.all(["test", ...profiles].map(run));
  assert.deepEqual(others, profiles.map(() => outside));
  // The synthetic test profile admits all 75, and 45 of them are indexable.
  const [checked, allowed, indexed, total, , refusals] = inTest!.split("|");
  assert.deepEqual([checked, allowed!.split(",").length, indexed!.split(",").length, total, refusals], ["75", 75, 45, "45", ""]);
  // The factual row is allowed under any profile, so also here.
  for (const kind of SEARCH_KINDS) {
    if (kind === "token" || kind === "project") assert.equal(searchDocumentAllows(row("fact", { kind })), true, kind);
  }
});

test("search rechecks the compliance decision for rows already in the index", async () => {
  // Only the decision is replaced, in a child, so the indexed row stays put.
  const script = `
    import { mock } from "node:test";
    const [search, compliance] = process.argv.slice(1);
    const real = await import(compliance);
    let denied = false;
    mock.module(compliance, { namedExports: { ...real, reconCompliance: category => denied
      ? { state: "deny", reason: "compliance-pending", question: "Q05" } : real.reconCompliance(category) } });
    const { SearchIndex } = await import(search);
    const index = new SearchIndex();
    index.upsert({ synthetic: true, kind: "project", id: "row", title: "Cedar", ticker: "CDR", text: "", address: null,
      ownerId: null, visibility: "public", state: "visible", observedAt: null, barkLaunched: false, verifiedProject: null });
    const pages = [false, true, false].map(next => {
      denied = next;
      const { items, total, suggestions } = index.search("cedar", { viewerId: "viewer", canView: () => true });
      return { ids: items.map(item => item.id), total, suggestions };
    });
    console.log(JSON.stringify(pages));
  `;
  const { stdout } = await promisify(execFile)(process.execPath,
    ["--experimental-test-module-mocks", "--input-type=module", "-e", script,
      new URL("../src/index.js", import.meta.url).href, import.meta.resolve("@bark/compliance")],
    { encoding: "utf8", env: {} });
  const shown = { ids: ["project:row"], total: 1, suggestions: ["Cedar", "CDR"] };
  // The last page proves the row was withheld by the read, not removed.
  assert.equal(stdout.trim(), JSON.stringify([shown, { ids: [], total: 0, suggestions: [] }, shown]));
});

test("suggestions stop at the cap in rank order", () => {
  assert.equal(MAX_SUGGESTIONS, 10);
  // The newest row has no ticker, so the cap splits a title and ticker pair.
  const rows = Array.from({ length: 12 }, (_, i) => row("r" + i, {
    title: "Cedar " + i, ticker: i === 11 ? null : "CDR" + i, observedAt: i,
  }));
  const result = indexOf(rows).search("cedar", audience);
  assert.equal(result.total, 12);
  assert.equal(result.items.length, 12);
  assert.deepEqual(result.suggestions, ["Cedar 11", "Cedar 10", "CDR10", "Cedar 9", "CDR9", "Cedar 8", "CDR8", "Cedar 7", "CDR7", "Cedar 6"]);
  // Spellings that fold alike use one slot, and the best-ranked one is shown.
  const folded = [row("old", { title: "Cedar Tree", ticker: "TREE", observedAt: 1 }),
    row("new", { title: "CEDAR TREE", ticker: "\u{FF34}ree", observedAt: 2 })];
  assert.deepEqual(indexOf(folded).search("cedar", audience).suggestions, ["CEDAR TREE", "\u{FF34}ree"]);
  // Rows the viewer may not see leave no suggestion and free their slots.
  const partial = indexOf(rows).search("cedar", { viewerId: "viewer", canView: doc => doc.observedAt! < 3 });
  assert.deepEqual(partial.suggestions, ["Cedar 2", "CDR2", "Cedar 1", "CDR1", "Cedar 0", "CDR0"]);
  assert.equal(partial.total, 3);
});

test("ranking follows the published component order on a full grid", () => {
  assert.ok(Object.isFrozen(RANKING_CONFIG) && Object.isFrozen(RANKING_CONFIG.order));
  assert.equal(RANKING_CONFIG.unknownLast, true);
  const rows: SearchDocument[] = [];
  for (const title of ["Cedar", "Cedar Grove", "Cedarwood"]) for (const address of [null, "cedar"])
    for (const observedAt of [null, 0, 5]) for (const barkLaunched of [null, false, true])
      for (const verifiedProject of [null, true]) for (const copy of ["a", "B"]) {
        rows.push(row(copy + "-" + rows.length, { title, address, observedAt, barkLaunched, verifiedProject }));
      }
  assert.equal(rows.length, 216);
  const expected = indexOf(rows).search("cedar", audience);
  assert.equal(expected.total, 216);
  // Oracle: read each named component; larger is better and unknown is last.
  const score = (hit: SearchHit, name: string): number => {
    const value = hit.components[name as keyof SearchHit["components"]];
    return value === null ? -1 : Number(value);
  };
  const decided: Record<string, number> = {};
  for (let i = 1; i < expected.items.length; i++) {
    const a = expected.items[i - 1]!, b = expected.items[i]!;
    const name = RANKING_CONFIG.order.find(key => key === "id" || score(a, key) !== score(b, key))!;
    assert.ok(name === "id" ? a.id < b.id : score(a, name) > score(b, name), name + ": " + a.id + " before " + b.id);
    decided[name] = (decided[name] ?? 0) + 1;
  }
  assert.deepEqual(Object.keys(decided).sort(), [...RANKING_CONFIG.order].sort(), "every component decided some pair");
  fc.assert(fc.property(fc.shuffledSubarray(rows, { minLength: rows.length }), shuffled => {
    assert.deepEqual(indexOf(shuffled).search("cedar", audience), expected);
  }), { seed: 20261222, numRuns: 20 });
});

test("full ties order by kind and id in code units", () => {
  const ids = ["10", "2", "B", "a", "a-b", "a.b", "a_b"];
  const rows = (["token", "project"] as const).flatMap(kind => ids.map(id => row(id, { kind })));
  // Not numeric and not locale order: "10" sorts before "2", "B" before "a".
  const expected = ["project", "token"].flatMap(kind => ids.map(id => kind + ":" + id));
  for (const input of [rows, [...rows].reverse()]) {
    const result = indexOf(input).search("cedar", audience);
    assert.deepEqual(result.items.map(item => item.id), expected);
    assert.deepEqual(result.suggestions, ["Cedar"]);
  }
});
