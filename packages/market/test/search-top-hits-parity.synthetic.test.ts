import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryRepository, type CanonicalTokenId } from "@bark/project";
import {
  MARKET_SORTS, MarketSearchIndex, MarketSearchStore,
  type MarketSort, type SearchDocument, type SearchIndexSnapshot, type SearchMatch, type SearchResult,
} from "../src/index.js";
import { synthetic as fixture, fact, missing, progress } from "./fixtures/domain.synthetic.js";

// Synthetic, offline fixtures only. No clock, no random source, no timings.
const SNAPSHOT_ID = "synthetic-feed/confirmed";
const MAX_LIMIT = 200;

// --- The search as it was before this change: fold, match, copy and sort every hit, then slice. ---
const compareText = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
const foldUnicode = (text: string): string => text.normalize("NFKC")
  .replace(/[\t\n\v\f\r\u0085]/gu, " ").replace(/[\p{Cc}\p{Cs}\p{Default_Ignorable_Code_Point}]/gu, "")
  .toLowerCase().replaceAll("\u03c2", "\u03c3").normalize("NFKC");
const oldFold = (text: string): string => (/^[\x20-\x7e]*$/u.test(text) ? text.toLowerCase() : foldUnicode(text))
  .replace(/\s+/gu, " ").trim();

function oneEdit(a: ArrayLike<string>, b: ArrayLike<string>): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length === b.length && a[i] === b[j + 1] && a[i + 1] === b[j]) { i += 2; j += 2; continue; }
    if (a.length >= b.length) i++;
    if (b.length >= a.length) j++;
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

function approximatePrefix(query: string, field: string): boolean {
  const typed = Array.from(query), target = Array.from(field);
  return typed.length >= 3 && [typed.length - 1, typed.length, typed.length + 1]
    .some(length => length <= target.length && oneEdit(typed, target.slice(0, length)));
}

function oldMatch(document: SearchDocument, query: string, folded: string): SearchMatch | null {
  if (!folded) return "browse";
  const address = document.address.state === "observed" ? document.address.value.address : undefined;
  if (address === query) return "exact-address";
  const text = [document.id, document.name.value, document.symbol.value]
    .filter((value): value is string => value !== null).map(oldFold);
  if (address?.startsWith(query) || text.some(field => field.startsWith(folded))) return "prefix";
  if ((address !== undefined && approximatePrefix(query, address)) || text.some(field => approximatePrefix(folded, field)))
    return "approximate-prefix";
  return null;
}

const MATCH_ORDER: Record<SearchMatch, number> = { "exact-address": 0, prefix: 1, "approximate-prefix": 2, browse: 3 };
type Hit = SearchDocument & { readonly match: SearchMatch };
/** Null is unknown: missing evidence, or graduation progress on an unranked basis. */
const metricOf = (hit: SearchDocument, sort: MarketSort): number | null => {
  const entry = hit.rankingInputs[sort];
  return sort === "graduationProgress" && entry.method !== "quote-raised" ? null : entry.value;
};
/** One comparison per ranking key, in the published order. */
const KEYS: Readonly<Record<"exact" | "metric" | "match" | "id", (a: Hit, b: Hit, sort: MarketSort) => number>> = {
  exact: (a, b) => Number(b.match === "exact-address") - Number(a.match === "exact-address"),
  metric: (a, b, sort) => {
    const left = metricOf(a, sort), right = metricOf(b, sort);
    if (left === null) return right === null ? 0 : 1;
    if (right === null) return -1;
    return left > right ? -1 : left < right ? 1 : 0;
  },
  match: (a, b) => MATCH_ORDER[a.match] - MATCH_ORDER[b.match],
  id: (a, b) => compareText(a.id, b.id),
};
type Key = keyof typeof KEYS;
const KEY_NAMES: readonly Key[] = ["exact", "metric", "match", "id"];

/** Every hit in the old order, before the page was cut. */
function oldHits(documents: readonly SearchDocument[], query: string, sort: MarketSort): Hit[] {
  const q = query.trim(), folded = oldFold(q);
  return documents.flatMap(document => {
    const matched = oldMatch(document, q, folded);
    return matched === null ? [] : [{ ...document, match: matched }];
  }).sort((a, b) => KEYS.exact(a, b, sort) || KEYS.metric(a, b, sort) || KEYS.match(a, b, sort) || KEYS.id(a, b, sort));
}

const oldReply = (hits: readonly Hit[], query: string, sort: MarketSort, limit: number): SearchResult => ({
  query: query.trim(), sort,
  ordering: ["exact-address", "selected-data-desc", "prefix", "approximate-prefix", "project-id-asc"],
  rankingInputs: MARKET_SORTS, total: hits.length, results: hits.slice(0, limit),
});

/** Order first, because it reads well on a failure. Then every byte, property order included. */
function sameReply(actual: SearchResult, expected: SearchResult, label: string): void {
  assert.equal(actual.total, expected.total, label + ", total");
  assert.deepEqual(actual.results.map(hit => [hit.id, hit.match]), expected.results.map(hit => [hit.id, hit.match]), label + ", order");
  assert.ok(JSON.stringify(actual) === JSON.stringify(expected), label + ", every field");
}

// --- Seeded fixtures. ---
/** A 32-bit LCG with a fixed seed, so every run sees the same documents. */
function lcg(seed: number): (bound: number) => number {
  let state = Math.imul(seed, 2654435761) >>> 0;
  return bound => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * bound);
  };
}

/** Text is set directly, because `fact` reports unprintable text as unavailable. */
const text = (value: string): SearchDocument["name"] => ({ ...fact("Moon"), value } as SearchDocument["name"]);
const document = (id: string, name: string, symbol: string, address: string | null, metric: number | null, basis = "quote-raised"): SearchDocument => ({
  id, name: text(name), symbol: text(symbol),
  address: address === null ? missing<CanonicalTokenId>() : fact<CanonicalTokenId>({ chain: "simulation", address }),
  rankingInputs: metric === null
    ? { recency: missing(), volume: missing("unavailable"), holders: missing(), graduationProgress: missing("unavailable") }
    : { recency: fact(metric), volume: fact(metric + 0.1), holders: fact(metric), graduationProgress: progress(metric, basis) },
});

// Cased, spaced, accented, full-width, Greek, emoji and invisible spellings of a few words.
const NAMES = [
  "Moon", "MOON", "Moon Orchard", "  Moon   Orchard ", "Moonshot", "Mono", "Mo\u200bon", "\uff2d\uff4f\uff4f\uff4e",
  "Caf\u00e9 Moon", "Cafe\u0301 Moon", "\u039f\u0394\u039f\u03a3", "\u03bf\u03b4\u03bf\u03c2 moon", "\u{1f438} Frog", "\u{1f438}\u{1f438}\u{1f438}", "\ufb01n Garden",
];
const SYMBOLS = ["MOON", "MON", "CAF\u00c9", "\u{1f438}\u{1f438}ab", "FIN", "\u039f\u0394\u039f"];
const ADDRESSES = ["MintMoon", "MintMoonLonger", "MintMoom", "MintFrog", "moon", null];
// Code-unit order and code-point order disagree on the last two.
const ID_STEMS = ["moon", "orchard", "Orchard", "caf\u00e9", "cafe\u0301", "\u{1f438}", "\ufb01n"];
const METRICS = [null, 0, 0, 1, 2, 9_999];
const BASES = ["quote-raised", "quote-raised", "tokens-sold", "provider-unpublished:geckoterminal"];
const QUERIES = [
  "", "   ", "\u200b", "moon", "MOON", " moon ", "mooon", "mon", "moon  orchard", "Mo\u200bon", "\uff4d\uff4f\uff4f\uff4e",
  "caf\u00e9", "cafe\u0301", "cafe", "\u03bf\u03b4\u03bf\u03c2", "\u039f\u0394\u039f\u03a3", "\u{1f438}", "\u{1f438}ab", "\ufb01n", "fin",
  "MintMoon", "MintMoo", "MintFrog", "orchard-1", "o", "absent-query", "\u2603\u2603\u2603",
];

const ORDERS = ["ascending", "descending", "random"] as const;
function seededDocuments(next: (bound: number) => number, size: number, order: typeof ORDERS[number]): SearchDocument[] {
  const pick = <T>(values: readonly T[]): T => values[next(values.length)]!;
  const documents = Array.from({ length: size }, (_, i) =>
    document(pick(ID_STEMS) + "-" + i, pick(NAMES), pick(SYMBOLS), pick(ADDRESSES), pick(METRICS), pick(BASES)));
  if (order === "random") {
    for (let i = documents.length - 1; i > 0; i--) {
      const j = next(i + 1);
      [documents[i], documents[j]] = [documents[j]!, documents[i]!];
    }
    return documents;
  }
  const ascending = documents.sort((a, b) => compareText(a.id, b.id));
  return order === "ascending" ? ascending : ascending.reverse();
}

test("seeded searches return the same bytes as copying, sorting and slicing every match", () => {
  // Which key separates the last hit on the page from the first one left out.
  const cutBy: Record<Key, number> = { exact: 0, metric: 0, match: 0, id: 0 };
  const kinds: Record<SearchMatch, number> = { "exact-address": 0, prefix: 0, "approximate-prefix": 0, browse: 0 };
  let pairs = 0, replies = 0, empty = 0, whole = 0, overfull = 0;
  for (let seed = 1; seed <= 108; seed++) {
    const next = lcg(seed);
    // Every ninth index is larger than the largest page.
    const size = seed % 9 === 0 ? MAX_LIMIT + 20 + next(40) : next(32);
    const input = seededDocuments(next, size, ORDERS[seed % ORDERS.length]!);
    const store = new MarketSearchStore(new InMemoryRepository<SearchIndexSnapshot>(() => fixture.reviewAt), SNAPSHOT_ID);
    const built = store.rebuild(input);
    const stored = built.snapshot(SNAPSHOT_ID).documents;
    assert.deepEqual(stored, [...input].sort((a, b) => compareText(a.id, b.id)), "seed " + seed + ", stored documents");
    const restored = store.get()!;
    assert.notEqual(restored, built);
    for (let round = 0; round < 3; round++) {
      // Walk the whole query list over the seeds, so none is left to chance.
      const query = QUERIES[(seed * 3 + round) % QUERIES.length]!;
      const sort = MARKET_SORTS[next(MARKET_SORTS.length)]!;
      const hits = oldHits(stored, query, sort);
      pairs++;
      if (hits.length === 0) empty++;
      for (const hit of hits) kinds[hit.match]++;
      const limits = new Set([1, 1 + next(12), hits.length - 1, hits.length + 1, MAX_LIMIT]
        .filter(limit => limit >= 1 && limit <= MAX_LIMIT));
      for (const limit of limits) {
        const label = "seed " + seed + ", " + JSON.stringify(query) + " by " + sort + ", limit " + limit;
        sameReply(built.search(query, sort, limit), oldReply(hits, query, sort, limit), label);
        replies++;
        if (limit > hits.length) whole++;
        if (hits.length <= limit) continue;
        if (limit === MAX_LIMIT) overfull++;
        const last = hits[limit - 1]!, dropped = hits[limit]!;
        cutBy[KEY_NAMES.find(key => KEYS[key](last, dropped, sort) !== 0)!]++;
      }
      // The restored index answers alike, here with the default limit of 50.
      sameReply(restored.search(query, sort), oldReply(hits, query, sort, 50), "seed " + seed + ", " + JSON.stringify(query) + ", restored");
    }
  }
  assert.ok(pairs >= 300, "index and query pairs: " + pairs);
  assert.ok(replies >= 1_000, "compared replies: " + replies);
  // The fixtures reach every case above, so no comparison is vacuous.
  assert.ok(empty >= 20 && whole >= 200 && overfull >= 5, JSON.stringify({ empty, whole, overfull }));
  for (const key of KEY_NAMES) assert.ok(cutBy[key] >= 5, "pages cut by " + key + ": " + cutBy[key]);
  for (const kind of Object.keys(kinds) as SearchMatch[]) assert.ok(kinds[kind] >= 50, kind + " hits: " + kinds[kind]);
});

test("a page cut inside a tie is decided by the next key, down to the project id", () => {
  // Two groups differ on one key and tie on all earlier keys. Ids favour the losing group.
  const twelve = (make: (id: string) => SearchDocument, stem: string) => Array.from({ length: 12 }, (_, i) => make(stem + (i + 10)));
  const groups: Readonly<Record<Exclude<Key, "id">, readonly SearchDocument[]>> = {
    exact: [...twelve(id => document(id, "Orchard", "O", "MintMoon", null), "z-"), ...twelve(id => document(id, "MintMoon Garden", "O", null, 9), "a-")],
    metric: [...twelve(id => document(id, "MintMoom", "O", null, 0), "z-"), ...twelve(id => document(id, "MintMoon", "O", null, null), "a-")],
    match: [...twelve(id => document(id, "MintMoon", "O", null, 3), "z-"), ...twelve(id => document(id, "MintMoom", "O", null, 3), "a-")],
  };
  for (const [key, input] of Object.entries(groups)) {
    for (const supplied of [input, [...input].reverse()]) {
      const index = new MarketSearchIndex(supplied);
      const stored = index.snapshot(SNAPSHOT_ID).documents;
      for (const sort of MARKET_SORTS) {
        const hits = oldHits(stored, "MintMoon", sort);
        assert.deepEqual(hits.map(hit => hit.id), input.map(row => row.id), key + ": winners first, then ids ascending");
        for (let limit = 1; limit <= hits.length + 1; limit++)
          sameReply(index.search("MintMoon", sort, limit), oldReply(hits, "MintMoon", sort, limit), key + " by " + sort + ", limit " + limit);
      }
    }
  }
});

test("pages stay exact when every document enters the page and when only the first ones do", () => {
  const size = MAX_LIMIT * 2 + 37;
  const id = (i: number) => "project-" + String(i).padStart(4, "0");
  const shapes: Readonly<Record<string, (i: number) => number | null>> = {
    "each document beats all before it": i => i,
    "each document loses to all before it": i => size - i,
    "all ranks equal": () => 7,
    "all ranks unknown": () => null,
    "ranked documents arrive last": i => i < size - 3 ? null : 0,
  };
  for (const [label, metric] of Object.entries(shapes)) {
    const index = new MarketSearchIndex(Array.from({ length: size }, (_, i) => document(id(i), "Moon", "MOON", null, metric(i))));
    const hits = oldHits(index.snapshot(SNAPSHOT_ID).documents, "", "recency");
    assert.equal(hits.length, size);
    for (const limit of [1, 2, 3, 50, MAX_LIMIT - 1, MAX_LIMIT])
      sameReply(index.search("", "recency", limit), oldReply(hits, "", "recency", limit), label + ", limit " + limit);
  }
});

test("a search copies only the documents on the page and reads each rank once", () => {
  const size = 600;
  const input = Array.from({ length: size }, (_, i) => document("project-" + String(i).padStart(4, "0"), "Moon " + i, "MOON", null, (i * 7_919) % 1_009));
  const index = new MarketSearchIndex(input);
  const hits = oldHits(index.snapshot(SNAPSHOT_ID).documents, "moon", "recency");
  // Spreading a document lists its keys, so a counting proxy sees every copy.
  let copies = 0, rankReads = 0;
  const holder = index as unknown as { documents: readonly SearchDocument[] };
  holder.documents = holder.documents.map(row => new Proxy(row, {
    ownKeys(target) { copies++; return Reflect.ownKeys(target); },
    get(target, key, receiver) { if (key === "rankingInputs") rankReads++; return Reflect.get(target, key, receiver) as unknown; },
  }));
  assert.equal(holder.documents.length, size);
  for (const query of ["", "moon"]) {
    for (const limit of [1, 50, MAX_LIMIT]) {
      copies = 0; rankReads = 0;
      const reply = index.search(query, "recency", limit);
      const label = JSON.stringify(query) + ", limit " + limit;
      assert.equal(reply.total, size, label);
      assert.deepEqual(reply.results.map(hit => hit.id), hits.slice(0, limit).map(hit => hit.id), label);
      assert.equal(copies, limit, label + ": one copy per returned hit");
      assert.equal(rankReads, size + limit, label + ": one read per match and one per copy");
    }
  }
  copies = 0;
  const few = index.search("Moon 599", "recency", 50);
  assert.ok(few.total > 0 && few.total < 50, "one name and its one-typo neighbours: " + few.total);
  assert.equal(copies, few.total, "an underfull page copies only its matches");
});

test("changed hits never reach the index or a later search", () => {
  const input = seededDocuments(lcg(21), 80, "random");
  const index = new MarketSearchIndex(input);
  const snapshot = JSON.stringify(index.snapshot(SNAPSHOT_ID));
  const overwrite = (value: unknown): number => {
    if (value === null || typeof value !== "object") return 0;
    let changed = 0;
    for (const [key, child] of Object.entries(value)) {
      changed += overwrite(child) + 1;
      (value as Record<string, unknown>)[key] = "synthetic-edited";
    }
    return changed;
  };
  for (const query of ["", "moon", "MintMoon"]) {
    for (const sort of MARKET_SORTS) {
      const before = JSON.stringify(index.search(query, sort));
      const reply = index.search(query, sort);
      assert.ok(reply.results.length > 1, "fixture has hits for " + JSON.stringify(query));
      assert.ok(overwrite(reply) > 100, "the reply really changed");
      assert.equal(reply.query, "synthetic-edited");
      assert.ok(JSON.stringify(index.search(query, sort)) === before, JSON.stringify(query) + " by " + sort);
    }
  }
  assert.ok(JSON.stringify(index.snapshot(SNAPSHOT_ID)) === snapshot, "stored documents are untouched");
  assert.deepEqual(MARKET_SORTS, ["recency", "volume", "holders", "graduationProgress"]);
});

test("plain ASCII text folds to exactly the string the full Unicode fold returns", t => {
  // Every string of up to five letters, spaces and signs, then each Latin-1 character in context.
  const texts: string[] = [];
  let level = [""];
  for (let length = 1; length <= 5; length++) {
    level = level.flatMap(start => ["a", "B", " ", "~"].map(letter => start + letter));
    texts.push(...level);
  }
  for (let code = 0; code <= 0xff; code++) {
    const letter = String.fromCharCode(code);
    texts.push("x" + letter, "x" + letter + "Y", letter + "Y", "x " + letter + " Y", "x" + letter + letter + "Y");
  }
  const names = texts.filter(name => name.trim() !== "");
  // The fold drops a trailing soft hyphen. Adding one keeps the same text off the ASCII shortcut.
  const index = new MarketSearchIndex(names.flatMap((name, i) => ["a", "b"].map(path =>
    document(String(i).padStart(5, "0") + path, name + (path === "a" ? "" : "\u00ad"), "\u2603", null, null))));
  // The prefix test receives the folded id, name and symbol of each document, in that order.
  const folded: string[] = [];
  const startsWith = String.prototype.startsWith;
  const spy = t.mock.method(String.prototype, "startsWith", function (this: string, search: string, position?: number) {
    folded.push(String(this));
    return startsWith.call(this, search, position);
  });
  let total: number;
  try { total = index.search("\u2744\u2744\u2744").total; } finally { spy.mock.restore(); }
  assert.equal(total, 0, "no field matches, so every field is folded");
  assert.equal(folded.length, names.length * 2 * 3);
  assert.ok(names.length > 1_500, "names: " + names.length);
  names.forEach((name, i) => {
    const shortcut = folded[i * 6 + 1], full = folded[i * 6 + 4];
    assert.equal(folded[i * 6], String(i).padStart(5, "0") + "a");
    assert.equal(shortcut, full, JSON.stringify(name));
    assert.equal(shortcut, oldFold(name), JSON.stringify(name));
  });
});

test("invalid parameters keep one stable error, and limits 1 and 200 stay valid", () => {
  const index = new MarketSearchIndex(seededDocuments(lcg(5), 12, "random"));
  const stable = { name: "TypeError", message: "Invalid search parameters" };
  for (const limit of [0, -1, MAX_LIMIT + 1, 1.5, Number.NaN, Infinity, "5", null, 5n])
    assert.throws(() => index.search("", "recency", limit as number), stable, String(limit));
  for (const sort of ["", "Recency", "toString", null])
    assert.throws(() => index.search("", sort as MarketSort), stable, String(sort));
  for (const query of [undefined, null, 7, ["moon"], "x".repeat(129)])
    assert.throws(() => index.search(query as string), stable, String(query));
  assert.equal(index.search("", "recency", 1).results.length, 1);
  assert.equal(index.search("", "recency", MAX_LIMIT).results.length, 12);
  sameReply(new MarketSearchIndex([]).search(" moon "), oldReply([], " moon ", "recency", 50), "an empty index");
});
