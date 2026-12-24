import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_TICKER_LENGTH, MAX_TITLE_LENGTH, SearchIndex, tokenize,
  type SearchAudience, type SearchDocument, type SearchKind,
} from "../src/index.js";

function document(id: string, fields: Partial<SearchDocument> = {}): SearchDocument {
  return {
    synthetic: true, kind: "project", id, title: "Synthetic Sample", ticker: null, text: "",
    address: null, ownerId: null, visibility: "public", state: "visible", observedAt: null,
    barkLaunched: null, verifiedProject: null, ...fields,
  };
}
const audience: SearchAudience = { viewerId: "viewer", canView: () => true };
const ids = (index: SearchIndex, query: string) => index.search(query, audience).items.map(row => row.id);

/** Seeded generator (mulberry32), so every run replays the same operations. */
function seeded(seed: number) {
  let state = seed >>> 0;
  const below = (limit: number): number => {
    state = (state + 0x6D2B79F5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) % limit;
  };
  const pick = <T>(items: readonly T[]): T => items[below(items.length)]!;
  const shuffle = <T>(items: readonly T[]): T[] => {
    const result = [...items];
    for (let i = result.length - 1; i > 0; i--) {
      const j = below(i + 1);
      [result[i], result[j]] = [result[j]!, result[i]!];
    }
    return result;
  };
  return { below, pick, shuffle };
}

/** Count sorts of non-empty string arrays. Hits are objects, so only a
 * vocabulary sort is counted. node:test cannot mock an array prototype.
 */
function vocabularySorts(run: () => void): number {
  const original = Array.prototype.sort;
  let count = 0;
  Array.prototype.sort = function (this: unknown[], comparator?: (a: unknown, b: unknown) => number) {
    if (typeof this[0] === "string") count++;
    return original.call(this, comparator);
  } as typeof original;
  try { run(); } finally { Array.prototype.sort = original; }
  return count;
}

function freshIndex(documents: Iterable<SearchDocument>): SearchIndex {
  const index = new SearchIndex();
  for (const doc of documents) index.upsert(doc);
  return index;
}

test("the vocabulary is sorted once, at the first prefix query", () => {
  const index = new SearchIndex();
  const row = (i: number) => document("row-" + i, { title: "Name" + i, text: "word" + i });
  assert.equal(vocabularySorts(() => {
    for (let i = 0; i < 200; i++) index.upsert(row(i));
    for (let i = 0; i < 200; i += 2) index.remove("project", "row-" + i);
  }), 0, "bulk loading must not sort");
  // One sort for the words and one for the name skeletons.
  assert.equal(vocabularySorts(() => { assert.equal(index.search("word1", audience).total, 56); }), 2);
  assert.equal(vocabularySorts(() => {
    for (let i = 0; i < 200; i += 2) {
      index.upsert(row(i));
      assert.deepEqual(ids(index, "name" + i + " word" + i).slice(0, 1), ["project:row-" + i]);
      index.upsert(document("row-" + i, { title: "Renamed" + i }));
      assert.equal(index.search("renamed" + i, audience).items[0]!.subjectId, "row-" + i);
      index.remove("project", "row-" + i);
      assert.equal(ids(index, "renamed").length, 0);
    }
  }), 0, "a term change after the first query must not sort again");
});

// Written out in UTF-16 code-unit order, not computed. Accented Latin sorts
// after "z". The two surrogate pairs sort before U+FA0E, unlike code points.
const CODE_UNIT_ORDER: readonly string[] = [
  "x", "x0", "xa", "xab", "xz", "x\u{E9}", "x\u{3BB}", "x\u{436}", "x\u{6771}", "x\u{6771}\u{4EAC}", "x\u{D55C}",
  "x\u{10428}", "x\u{20000}", "x\u{FA0E}",
];

test("spliced terms keep code-unit order for non-ASCII text", () => {
  for (const term of CODE_UNIT_ORDER) assert.deepEqual(tokenize(term), [term], "folding must keep the term");
  const points = CODE_UNIT_ORDER.slice(1).map(term => term.codePointAt(1)!);
  assert.ok(points.some((point, i) => i > 0 && point < points[i - 1]!), "the list must not be in code-point order");

  // Candidates reach canView in vocabulary order, before any ranking.
  const visited = (index: SearchIndex, query: string): string[] => {
    const seen: string[] = [];
    index.search(query, { viewerId: null, canView: doc => { seen.push(doc.text); return true; } });
    return seen;
  };
  const { shuffle } = seeded(1807);
  const index = new SearchIndex();
  assert.deepEqual(visited(index, "x"), []);
  const neighbours = [document("before", { text: "w\u{FA0E}" }), document("after", { text: "y" })];
  const orders = [[...CODE_UNIT_ORDER], [...CODE_UNIT_ORDER].reverse(), ...Array.from({ length: 20 }, () => shuffle(CODE_UNIT_ORDER))];
  for (const [round, order] of orders.entries()) {
    // Odd rounds add the neighbouring terms, so the range ends mid-vocabulary.
    if (round % 2 === 1) for (const doc of neighbours) index.upsert(doc);
    const present = new Set<string>();
    const check = () => {
      const expected = CODE_UNIT_ORDER.filter(term => present.has(term));
      assert.deepEqual(visited(index, "x"), expected);
      assert.deepEqual(visited(index, "x\u{6771}"), expected.filter(term => term.startsWith("x\u{6771}")));
    };
    for (const term of order) {
      index.upsert(document("term-" + CODE_UNIT_ORDER.indexOf(term), { text: term }));
      present.add(term);
      check();
    }
    for (const term of shuffle(order)) {
      index.remove("project", "term-" + CODE_UNIT_ORDER.indexOf(term));
      present.delete(term);
      check();
    }
    // The next round refills an emptied vocabulary, which stays built.
    for (const doc of neighbours) index.remove(doc.kind, doc.id);
  }
});

/** Replacements with a usable identity that are still refused. */
const MALFORMED: readonly (readonly [string, Record<string, unknown>])[] = [
  ["blank title", { title: " " }],
  ["title past its limit", { title: "a".repeat(MAX_TITLE_LENGTH + 1) }],
  ["title that expands past the folded limit", { title: "\u{FDFA}".repeat(MAX_TITLE_LENGTH) }],
  ["ticker past its limit", { ticker: "a".repeat(MAX_TICKER_LENGTH + 1) }],
  ["text with a lone surrogate", { text: "\u{D800}" }],
  ["missing text", { text: undefined }],
  ["invalid address", { address: "!!!" }],
  ["invalid owner", { ownerId: "" }],
  ["invalid project link", { associatedProjectId: "!" }],
  ["unlisted visibility", { visibility: "everyone" }],
  ["unlisted state", { state: "live" }],
  ["fractional time", { observedAt: 1.5 }],
  ["non-boolean origin", { barkLaunched: "yes" }],
];
const malformed = (kind: SearchKind, id: string, fields: Record<string, unknown>): SearchDocument =>
  ({ ...document(id, { kind }), ...fields }) as SearchDocument;

test("a malformed replacement withdraws the old document", () => {
  // The old name uses a Cyrillic capital, so its skeleton posting is distinct.
  const old = document("old", {
    title: "\u{421}edar Unique", ticker: "OLD", text: "shared solitary", address: "MintOld",
  });
  const other = document("other", { title: "Birch", text: "shared notes", address: "MintOther" });
  const index = freshIndex([other]);
  const reference = freshIndex([other]);
  const queries = ["uni", "ced", "\u{441}ed", "old", "solit", "shar", "MintOld", "MintOther", "bir", "cedar unique"];
  for (const [name, fields] of MALFORMED) {
    index.upsert(old);
    for (const query of ["uni", "ced", "\u{441}ed", "old", "solit", "MintOld"]) {
      assert.deepEqual(ids(index, query), ["project:old"], name + ": " + query);
    }
    assert.equal(index.search("shar", audience).total, 2, name);
    assert.throws(() => index.upsert(malformed("project", "old", fields)), RangeError, name);
    for (const query of queries) {
      assert.deepEqual(index.search(query, audience), reference.search(query, audience), name + ": " + query);
    }
  }
  assert.deepEqual(ids(index, "shar"), ["project:other"]);

  // Without a usable identity there is no known document to withdraw.
  index.upsert(old);
  for (const fields of [{ synthetic: false }, { kind: "wallet" }, { id: "" }, { id: "old " }]) {
    assert.throws(() => index.upsert(malformed("project", "old", fields)), RangeError);
    assert.deepEqual(ids(index, "uni"), ["project:old"]);
  }
});

// Few enough words that terms are shared, dropped and re-added all the time.
// "cat" is spelled in Latin and in Cyrillic, so skeleton terms differ too.
const WORDS: readonly string[] = [
  "ced", "cedar", "cedarwood", "orchard", "or", "z", "\u{E9}clair", "cat", "\u{441}\u{430}\u{442}", "\u{3BB}\u{3BF}\u{3B3}",
  "\u{434}\u{43E}\u{43C}", "\u{6771}", "\u{6771}\u{4EAC}", "\u{10428}\u{10429}", "\u{20000}", "\u{FA0E}", "9lives", "Stra\u{DF}e",
];
const KINDS = ["project", "token", "profile", "post"] as const;
const OWNERS = [null, "owner-a", "owner-b", "owner-c"] as const;

test("random updates match a freshly built index", () => {
  const performed = { upsert: 0, replace: 0, hide: 0, malformed: 0, remove: 0, absent: 0, owner: 0, matched: 0 };
  for (const seed of [1, 2, 3, 4]) {
    const { below, pick, shuffle } = seeded(seed);
    const phrase = (max: number) => Array.from({ length: 1 + below(max) }, () => pick(WORDS)).join(" ");
    const index = new SearchIndex();
    const live = new Map<string, SearchDocument>();
    const compareAll = (queries: readonly string[]) => {
      const fresh = freshIndex(shuffle([...live.values()]));
      for (const query of queries) {
        const actual = index.search(query, audience);
        assert.deepEqual(actual, fresh.search(query, audience), "seed " + seed + ": " + query);
        if (actual.total > 0) performed.matched++;
      }
    };
    const randomQuery = () => {
      const prefix = () => { const word = [...pick(WORDS)]; return word.slice(0, 1 + below(word.length)).join(""); };
      return below(3) === 0 ? prefix() + " " + prefix() : below(8) === 0 ? "Mint" + below(24) : prefix();
    };
    // The first query comes before any document, so all terms are spliced in.
    assert.equal(index.search("cedar", audience).total, 0);

    for (let step = 0; step < 250; step++) {
      const kind = pick(KINDS), id = "item-" + below(6), key = kind + ":" + id;
      const doc = document(id, {
        kind, title: phrase(3), ticker: below(2) ? pick(WORDS) : null, text: phrase(4), ownerId: pick(OWNERS),
        address: below(3) ? "Mint" + below(24) : null, observedAt: below(2) ? below(5) : null,
        verifiedProject: kind === "project" ? pick([null, true, false]) : null,
      });
      const operation = below(20);
      if (operation < 11) {
        performed[live.has(key) ? "replace" : "upsert"]++;
        index.upsert(doc);
        live.set(key, doc);
      } else if (operation < 13) {
        if (live.delete(key)) performed.hide++;
        index.upsert({ ...doc, ...(below(2) ? { state: "hidden" } : { visibility: "private" }) });
      } else if (operation < 15) {
        if (live.delete(key)) performed.malformed++;
        assert.throws(() => index.upsert(malformed(kind, id, { ...doc, ...pick(MALFORMED)[1], kind })), RangeError);
      } else if (operation < 19) {
        performed[live.delete(key) ? "remove" : "absent"]++;
        index.remove(kind, id);
      } else {
        const owner = pick(["owner-a", "owner-b", "owner-c"]);
        const owned = [...live].filter(([, row]) => row.ownerId === owner).map(([position]) => position);
        assert.deepEqual(index.removeOwner(owner).map(row => row.kind + ":" + row.id).sort(), owned.sort());
        for (const position of owned) live.delete(position);
        if (owned.length > 0) performed.owner++;
      }
      compareAll([randomQuery(), randomQuery(), randomQuery()]);
    }

    // Every prefix of every word, then the same again on a drained index.
    const everyPrefix = WORDS.flatMap(word => [...word].map((_, i, chars) => chars.slice(0, i + 1).join("")));
    compareAll(everyPrefix);
    for (const { kind, id } of shuffle([...live.values()])) index.remove(kind, id);
    live.clear();
    compareAll(everyPrefix);
    for (const [i, word] of shuffle(WORDS).entries()) {
      const doc = document("refill-" + i, { title: word });
      index.upsert(doc);
      live.set("project:" + doc.id, doc);
    }
    compareAll(everyPrefix);
  }
  for (const [name, count] of Object.entries(performed)) assert.ok(count >= 10, name + " ran only " + count + " times");
});

test("alternating updates and prefix queries at 10k and 100k terms", t => {
  // Timings are printed for information. Only the results are asserted.
  // An odd multiplier permutes 32-bit numbers: distinct, scattered terms.
  const term = (i: number) => "t" + ((i * 2_654_435_761) >>> 0).toString(36).padStart(7, "0");
  const perDocument = 100, pairs = 100;
  for (const size of [10_000, 100_000]) {
    const terms = Array.from({ length: size }, (_, i) => term(i));
    const index = new SearchIndex();
    for (let i = 0; i < size; i += perDocument) {
      index.upsert(document("bulk-" + i, { text: terms.slice(i, i + perDocument).join(" ") }));
    }
    let start = performance.now();
    assert.deepEqual(ids(index, terms[0]!), ["project:bulk-0"]);
    const first = performance.now() - start;

    start = performance.now();
    for (let i = 0; i < pairs; i++) {
      index.upsert(document("moving", { text: term(size + i) }));
      assert.deepEqual(ids(index, term(size + i)), ["project:moving"]);
    }
    const pair = (performance.now() - start) / pairs;
    assert.deepEqual(ids(index, term(size)), [], "a replaced term must be gone");
    assert.equal(index.search("t", audience).total, size / perDocument + 1);

    start = performance.now();
    terms.sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
    const sort = performance.now() - start;
    t.diagnostic(size + " terms: first query " + first.toFixed(1) + " ms; upsert and query " +
      pair.toFixed(3) + " ms; one full sort " + sort.toFixed(1) + " ms");
  }
});
