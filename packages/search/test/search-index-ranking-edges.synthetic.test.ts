/** Edge cases of SearchIndex and searchDocumentAllows that the other suites do
 * not decide: admission of malformed rows, the borders between match classes,
 * extreme and epoch times, near-miss identities, suggestion dedupe, replayed
 * rows and hosts that answer badly. Expected values are written out by hand
 * from docs/search.md and src/types.ts. Synthetic data only, and no test reads
 * a network or changes the deployment profile of this process.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import test from "node:test";
import { promisify } from "node:util";
import {
  MAX_SUGGESTIONS, RANKING_VERSION, SEARCH_KINDS, SearchIndex,
  type SearchAudience, type SearchDocument, type SearchHit, type SearchResponse,
} from "../src/index.js";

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
const ids = (result: SearchResponse): string[] => result.items.map(item => item.subjectId);
function hit(index: SearchIndex, query: string, id: string): SearchHit {
  const found = index.search(query, audience).items.filter(item => item.subjectId === id);
  assert.equal(found.length, 1, query + " finds " + id + " once");
  return found[0]!;
}
const EMPTY: SearchResponse = { synthetic: true, rankingVersion: RANKING_VERSION, items: [], total: 0, suggestions: [] };

test("searchDocumentAllows needs an observed external origin outside the test profile", async () => {
  // The profile is pinned in a child, so this process keeps its own. Another
  // suite sweeps every valid kind, visibility and origin. These cases lie
  // around that grid.
  const script = `
    const { searchDocumentAllows } = await import(process.argv[1]);
    const fact = { synthetic: true, kind: "project", id: "row", title: "Cedar", ticker: null, text: "", address: null,
      ownerId: null, visibility: "public", state: "visible", observedAt: null, barkLaunched: false, verifiedProject: null };
    const cases = {
      fact: {}, token: { kind: "token" }, unverified: { verifiedProject: false },
      "origin undefined": { barkLaunched: undefined }, "origin zero": { barkLaunched: 0 },
      "origin text": { barkLaunched: "false" }, "origin empty": { barkLaunched: "" },
      "visibility undefined": { visibility: undefined }, "visibility case": { visibility: "Public" },
      "verified unknown origin": { barkLaunched: null, verifiedProject: true, address: "MintRow", observedAt: 9 },
      "verified launch": { barkLaunched: true, verifiedProject: true, ownerId: "owner" },
      "external post": { kind: "post", verifiedProject: true }, "external room": { kind: "room", ownerId: "owner" },
    };
    console.log(JSON.stringify(Object.entries(cases).map(([name, fields]) =>
      [name, searchDocumentAllows({ ...fact, ...fields })])));
  `;
  const run = async (profile: string): Promise<[string, boolean][]> => JSON.parse((await promisify(execFile)(
    process.execPath, ["--input-type=module", "-e", script, new URL("../src/index.js", import.meta.url).href],
    { encoding: "utf8", env: { BARK_FRONTIER_PROFILE: profile } })).stdout) as [string, boolean][];
  const [devnet, inTest] = await Promise.all([run("devnet"), run("test")]);
  const allowed = (cases: [string, boolean][]) => cases.filter(([, allow]) => allow).map(([name]) => name);
  assert.equal(devnet.length, 13);
  assert.deepEqual(allowed(devnet), ["fact", "token", "unverified"]);
  // Only the synthetic profile lifts the boundary, so the refusals above are its work.
  assert.equal(allowed(inTest).length, 13);
});

test("a malformed row is refused and never becomes searchable", () => {
  const malformed: readonly (readonly [string, Record<string, unknown>])[] = [
    ["project with an association", { associatedProjectId: "other" }],
    ["token with a blank association", { kind: "token", associatedProjectId: "" }],
    ["token with a null association", { kind: "token", associatedProjectId: null }],
    ["text verification", { verifiedProject: "true" }],
    ["numeric verification", { verifiedProject: 1 }],
    ["missing verification", { verifiedProject: undefined }],
    ["numeric origin", { barkLaunched: 0 }],
    ["negative time", { observedAt: -1 }],
    ["time past the safe integers", { observedAt: Number.MAX_SAFE_INTEGER + 1 }],
    ["infinite time", { observedAt: Infinity }],
    ["bigint time", { observedAt: 1n }],
    ["lone surrogate in the title", { title: "Cedar \ud800" }],
    ["lone surrogate in the text", { text: "\udc00" }],
    ["blank title", { title: " \t\n" }],
    ["blank ticker", { ticker: " " }],
    ["address with a space", { address: "Mint Row" }],
    ["owner with a line break", { ownerId: "owner\nother" }],
    ["unlisted visibility", { visibility: "everyone" }],
    ["unlisted state", { state: "live" }],
  ];
  const index = indexOf([row("kept", { title: "Cedar Kept" })]);
  const before = index.search("cedar", audience);
  assert.deepEqual(ids(before), ["kept"]);
  for (const [name, fields] of malformed) {
    assert.throws(() => index.upsert({ ...row("bad"), ...fields } as SearchDocument),
      { name: "RangeError", message: "invalid search document" }, name);
    assert.deepEqual(index.search("cedar", audience), before, name);
  }
  // An identity needs a letter or digit first, and no line break anywhere.
  for (const id of [".row", ":row", "-row", "_row", "row\n", "row\nother", "r\u{F6}w", 7]) {
    assert.throws(() => index.upsert({ ...row("bad"), id } as SearchDocument),
      { name: "RangeError", message: "invalid search identity" }, String(id));
  }
  assert.deepEqual(index.search("cedar", audience), before);
  // The same fields with valid values are admitted, so each refusal above is about its value.
  index.upsert(row("0:a.b_c-d", { kind: "token", associatedProjectId: "other", verifiedProject: false,
    observedAt: Number.MAX_SAFE_INTEGER, ticker: "CDR", address: "MintRow", ownerId: "owner" }));
  assert.deepEqual(ids(index.search("cedar", audience)), ["0:a.b_c-d", "kept"]);
});

test("each text class ends where the documentation says", () => {
  const index = indexOf([
    row("plain"),
    row("double", { title: "Cedar Cedar" }),
    row("grove", { title: "Cedar\u{2014}Grove!", ticker: "CGR", text: "quiet orchard" }),
    row("post", { kind: "post", title: "Cedar Grove" }),
  ]);
  const expected: readonly (readonly [string, string, number])[] = [
    // 3: the complete title or ticker, whatever its case and punctuation.
    ["CEDAR", "plain", 3], ["cedar grove", "grove", 3], ["cgr", "grove", 3], ["cedar cedar", "double", 3],
    // 2: every word is exact, but not the whole name.
    ["grove cedar", "grove", 2], ["cedar orchard", "grove", 2], ["cgr cedar", "grove", 2], ["cedar", "double", 2],
    // A repeated word is one term, yet the repeated name is another name.
    ["cedar cedar", "plain", 2],
    // A post title is a snippet, so even the complete title is no name.
    ["cedar grove", "post", 2],
    // 1: a single unfinished word lowers the whole match.
    ["cedar gro", "grove", 1], ["ceda grove", "grove", 1], ["ced", "plain", 1], ["cedar quie", "grove", 1],
  ];
  for (const [query, id, textMatch] of expected) {
    assert.equal(hit(index, query, id).components.textMatch, textMatch, query + " against " + id);
  }
  // A prefix starts a word: an inner part of a word finds nothing. The word
  // sorted right after "hard" is "orchard", which contains it.
  for (const query of ["edar", "hard", "cedar rove"]) assert.deepEqual(index.search(query, audience), EMPTY, query);
  // Class before recency: the exact name beats much newer but weaker matches here.
  const order = indexOf([
    row("prefix", { title: "Cedarwood", observedAt: 900 }), row("words", { title: "Cedar Grove", observedAt: 500 }),
    row("name", { observedAt: null }),
  ]).search("cedar", audience);
  assert.deepEqual(ids(order), ["name", "words", "prefix"]);
});

test("a look-alike or split spelling is only a class 1 match", () => {
  // Cyrillic letters in the first name, a zero-width joiner in the last query.
  const index = indexOf([row("latin", { title: "Cat Alpha" }), row("copy", { title: "\u{421}\u{410}\u{422} Alpha", observedAt: 9 })]);
  const result = index.search("cat alpha", audience);
  assert.deepEqual(result.items.map(item => [item.subjectId, item.components.textMatch]), [["latin", 3], ["copy", 1]]);
  // No verified project is involved, so neither row is labelled as a copy.
  assert.deepEqual(result.items.map(item => item.label), [null, null]);
  const split = indexOf([row("alpha", { title: "Alpha" })]).search("Al\u{200D}pha", audience);
  assert.deepEqual(split.items.map(item => [item.subjectId, item.components.textMatch]), [["alpha", 1]]);
});

test("recency compares whole seconds exactly over the full range", () => {
  // The epoch is an observed time and outranks an unknown time. Pairs more
  // than 2^31 seconds apart, or exactly 2^32, break a plain 32-bit subtraction.
  const newestFirst = [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER - 1, 2 ** 32 + 1, 2 ** 32, 2 ** 31, 1, 0, null];
  // Ids run against the expected order, which exposes a skipped comparison.
  const rows = newestFirst.map((observedAt, i) => row("r" + (9 - i), { observedAt }));
  for (const input of [rows, [...rows].reverse()]) {
    const result = indexOf(input).search("cedar", audience);
    assert.deepEqual(result.items.map(item => item.components.recency), newestFirst);
    assert.deepEqual(ids(result), rows.map(item => item.id));
  }
  // Newer unknown origin beats an older Bark launch: recency decides first.
  assert.deepEqual(ids(indexOf([row("a", { observedAt: 1, barkLaunched: true }),
    row("b", { observedAt: 2, barkLaunched: null })]).search("cedar", audience)), ["b", "a"]);
});

test("only a complete name earns the verified match", () => {
  const index = indexOf([
    row("verified", { title: "Cedar Grove", ticker: "CGR", verifiedProject: true, address: "cedar" }),
    row("plain", { observedAt: 5 }),
    row("refuted", { title: "Cedar Grove", verifiedProject: false, observedAt: 5 }),
    row("unknown", { title: "Cedar Grove", verifiedProject: null, observedAt: 4 }),
  ]);
  // One word of the verified name is no identity match and labels nothing. The
  // verified row leads here only through its address, which equals the query.
  const partial = index.search("cedar", audience);
  assert.deepEqual(ids(partial), ["verified", "plain", "refuted", "unknown"]);
  assert.deepEqual(partial.items[0]!.components, { verifiedMatch: false, exactAddress: true, textMatch: 2, recency: null, barkLaunched: false });
  assert.ok(partial.items.every(item => !item.components.verifiedMatch && item.label === null));
  const complete = index.search("cedar grove", audience);
  assert.deepEqual(complete.items.map(item => [item.subjectId, item.components.verifiedMatch, item.label]),
    [["verified", true, null], ["refuted", false, "similar name"], ["unknown", false, "similar name"]]);

  // A query split at the hidden joiner still finds the complete word form.
  // Only the skeletons differ. The label follows the same rule.
  const joined = "Al\u{200D}pha";
  const hidden = indexOf([row("verified", { title: joined, verifiedProject: true }), row("copy", { title: joined, observedAt: 9 })]);
  assert.deepEqual(hidden.search("al pha", audience).items.map(item => [item.subjectId, item.components.verifiedMatch, item.label]),
    [["verified", true, null], ["copy", false, "similar name"]]);
});

test("a linked token escapes the similar name label only at its verified project address", () => {
  const token = (id: string, address: string | null, associatedProjectId?: string) => row(id, {
    kind: "token", address, ...(associatedProjectId === undefined ? {} : { associatedProjectId }),
  });
  const index = indexOf([
    row("verified", { verifiedProject: true, address: "MintReal" }),
    row("second", { verifiedProject: true, address: "MintSecond" }),
    row("bare", { verifiedProject: true }),
    token("own", "MintReal", "verified"),
    token("other-address", "MintFake", "verified"),
    token("case-changed", "mintreal", "verified"),
    token("no-address", null, "verified"),
    token("crossed", "MintReal", "second"),
    token("unlinked", "MintReal"),
    token("bare-project", "MintBare", "bare"),
    token("bare-both", null, "bare"),
  ]);
  const labels = Object.fromEntries(index.search("cedar", audience).items.map(item => [item.subjectId, item.label]));
  assert.deepEqual(labels, {
    // Verified projects sharing a name do not label each other.
    verified: null, second: null, bare: null, own: null,
    "other-address": "similar name", "case-changed": "similar name", "no-address": "similar name", crossed: "similar name",
    unlinked: "similar name", "bare-project": "similar name", "bare-both": "similar name",
  });
});

test("full ties across all kinds use the kind first and ignore insertion order", () => {
  const rows = SEARCH_KINDS.flatMap(kind => ["b", "a", "a:b", "A"].map(id => row(id, { kind, title: "Cedar Row" })));
  // Code units: "A" before "a", and "a" before its extension "a:b".
  const expected = ["post", "profile", "project", "room", "token"].flatMap(kind => ["A", "a", "a:b", "b"].map(id => kind + ":" + id));
  for (const step of [1, 3, 7, 19]) {
    // Each step is coprime to 20, so it visits every row exactly once.
    const input = rows.map((_, i) => rows[(i * step) % rows.length]!);
    assert.equal(new Set(input).size, 20);
    // The query is one exact word of every title, so class 2 throughout.
    assert.deepEqual(indexOf(input).search("row", audience).items.map(item => item.id), expected, String(step));
  }
});

test("suggestions keep look-alike spellings apart and never pass the cap", () => {
  // Folding joins case and width. A look-alike is another name. Merging it into
  // the first spelling would hide it.
  const copies = indexOf([
    row("a", { title: "Cat", ticker: "CAT", observedAt: 3 }), row("b", { title: "\u{421}at", ticker: "\u{FF23}AT", observedAt: 2 }),
    row("c", { title: "MintRow", address: "MintRow", text: "cat", observedAt: 1 }),
  ]);
  // A title that repeats the address is still a visible title.
  assert.deepEqual(copies.search("cat", audience).suggestions, ["Cat", "\u{421}at", "MintRow"]);

  // Each row adds two spellings, so the list grows by twos. Without a ticker on
  // the last row its length is odd.
  for (const single of [false, true]) {
    for (let count = 1; count <= MAX_SUGGESTIONS + 2; count++) {
      const rows = Array.from({ length: count }, (_, i) => row("r" + i, {
        title: "Cedar " + i, ticker: single && i === count - 1 ? null : "CDR" + i, observedAt: i,
      }));
      const spellings = [...rows].reverse().flatMap(item => item.ticker === null ? [item.title] : [item.title, item.ticker]);
      const result = indexOf(rows).search("cedar", audience);
      assert.equal(result.total, count);
      assert.deepEqual(result.suggestions, spellings.slice(0, MAX_SUGGESTIONS), count + " rows");
    }
  }
});

test("an empty or blank query throws, while a query without a match returns the empty page", () => {
  const index = indexOf([row("row", { ticker: "CDR", address: "MintRow" })]);
  // The two refusals differ: no text at all, and text without any word.
  for (const query of ["", undefined, null, 7, ["cedar"]]) {
    assert.throws(() => index.search(query as string, audience), { name: "RangeError", message: "invalid search query" });
  }
  for (const query of [" ", "\t\r\n", "\u{A0}\u{2003}\u{3000}", "\u{FEFF}", "...", "\u{301}"]) {
    assert.throws(() => index.search(query, audience), { name: "RangeError", message: "empty search query" }, JSON.stringify(query));
  }
  // A bad query is refused before the audience is looked at.
  assert.throws(() => index.search(" ", null as unknown as SearchAudience), { message: "empty search query" });
  for (const query of ["birch", "cedar birch", "cedars", "mintrow", "MintRo", "\u{6771}"]) {
    assert.deepEqual(index.search(query, audience), EMPTY, query);
    assert.deepEqual(new SearchIndex().search(query, audience), EMPTY, query);
  }
  // Blank space around a word is no part of the query.
  assert.deepEqual(index.search(" \tcedar\n", audience), index.search("cedar", audience));
  // Each empty page is a new object, so callers cannot fill the next.
  const page = index.search("birch", audience);
  page.items.push(index.search("cedar", audience).items[0]!);
  page.suggestions.push("Birch");
  assert.deepEqual(index.search("birch", audience), EMPTY);
});

test("adding the same row twice changes nothing, one removal clears it", () => {
  // Repeated words across the fields give this row many duplicate terms.
  const twice = row("twice", {
    title: "\u{421}edar Cedar", ticker: "CDR", text: "cedar cedar cdr", address: "MintTwice", observedAt: 1, verifiedProject: true,
  });
  const others = [row("newer", { title: "Cedar Newer", observedAt: 2 }), row("twice", { kind: "token", title: "Cedar Token" })];
  const queries = ["cedar", "ced", "cdr", "cedar cedar", "MintTwice", "\u{441}edar"];
  const once = indexOf([twice, ...others]), index = indexOf([twice, ...others]);
  for (const query of queries) {
    // Replaying on both sides of a query covers both vocabulary states.
    index.upsert(twice);
    assert.deepEqual(index.search(query, audience), once.search(query, audience), query);
    index.upsert({ ...twice });
  }
  const asked: string[] = [];
  const counting: SearchAudience = { viewerId: null, canView: doc => { asked.push(doc.kind + ":" + doc.id); return true; } };
  assert.equal(index.search("cedar", counting).total, 3);
  // The host is asked once per row, not once per add.
  assert.deepEqual(asked.sort(), ["project:newer", "project:twice", "token:twice"]);

  index.remove("project", "twice");
  // The token shares only the id, so it stays.
  const without = indexOf(others);
  for (const query of queries) assert.deepEqual(index.search(query, audience), without.search(query, audience), query);
  assert.deepEqual(ids(index.search("cedar", audience)), ["newer", "twice"]);
});

test("a host answer other than true hides the row, and hosts cannot edit rows", () => {
  const index = indexOf([row("row", { ticker: "CDR", ownerId: "owner" })]);
  const shown = index.search("cedar", audience);
  assert.equal(shown.total, 1);
  // An async host returns a promise, which must not read as a grant.
  for (const answer of [1, "true", {}, [], Promise.resolve(true), null]) {
    const host = { viewerId: "viewer", canView: () => answer } as unknown as SearchAudience;
    assert.deepEqual(index.search("cedar", host), EMPTY, String(answer));
  }
  // A viewer id that is no identity is no viewer, whatever the host says.
  let asked = 0;
  for (const viewerId of ["", " viewer", "viewer\n", "-viewer", "v".repeat(201), undefined, 7]) {
    const host = { viewerId, canView: () => { asked++; return true; } } as unknown as SearchAudience;
    assert.deepEqual(index.search("cedar", host), EMPTY, String(viewerId));
  }
  assert.equal(asked, 0);
  assert.equal(index.search("cedar", { viewerId: "v".repeat(200), canView: () => true }).total, 1);
  // The host reads a frozen snapshot: its write throws, and a throw denies.
  const editing: SearchAudience = {
    viewerId: "viewer", canView: doc => { (doc as { title: string }).title = "Birch"; return true; },
  };
  assert.deepEqual(index.search("cedar", editing), EMPTY);
  assert.deepEqual(index.search("cedar", audience), shown);
});
