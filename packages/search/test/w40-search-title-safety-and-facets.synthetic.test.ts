/** Two behaviours of token search. A post or help title that folding makes too
 * long is indexed up to a bound and breaks no search. A caller can also ask for
 * hit counts. They come from the visible hits alone. Expected values are
 * written out by hand. Synthetic data only: no network, no files, no clock.
 */
import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import {
  HelpContentStore, InMemoryCommunityRepository, SocialService,
  type CommunityIdentity, type HelpContentActor, type HelpContentInput, type SocialRecord,
} from "@bark/community";
import { createVenueRegistry, FixtureReplaySource, projectEvents } from "@bark/projection";
import {
  foldText, foldTitle, MAX_TEXT_LENGTH, MAX_TITLE_LENGTH, RANKING_VERSION, SEARCH_KINDS, SearchIndex, searchHelpContent,
  SearchSources, tokenize, type SearchAudience, type SearchDocument, type SearchFacetOptions, type SearchFacets,
} from "../src/index.js";

const refused = { name: "RangeError", message: "invalid search text" };
const viewer: SearchAudience = { viewerId: "viewer", canView: () => true };
const anonymous: SearchAudience = { viewerId: null, canView: () => true };
const FACETS = { facets: true } as const;
// One unit that folds to 18: four Arabic words of 3, 4, 4 and 4 letters with spaces between.
const LIGATURE = "\u{FDFA}";
const LIGATURE_WORD = "\u0635\u0644\u0649";

function row(id: string, fields: Partial<SearchDocument> = {}): SearchDocument {
  return Object.freeze({
    synthetic: true, kind: "post", id, title: "Cedar", ticker: null, text: "", address: null, ownerId: null,
    visibility: "public", state: "visible", observedAt: null, barkLaunched: null, verifiedProject: null, ...fields,
  });
}
function indexOf(rows: readonly SearchDocument[]): SearchIndex {
  const index = new SearchIndex();
  for (const item of rows) index.upsert(item);
  return index;
}
const found = (index: SearchIndex, query: string): string[] => index.search(query, viewer).items.map(item => item.subjectId);

const author: HelpContentActor = { id: "help-writer", role: "author" };
const reviewer: HelpContentActor = { id: "help-reviewer", role: "reviewer" };
function publish(store: HelpContentStore, slug: string, fields: Partial<HelpContentInput> = {}): void {
  const input: HelpContentInput = { slug, locale: "en", kind: "article", title: "Wallet safety", body: "Check the recipient", ...fields };
  store.create(author, input);
  store.submit(author, input, 1);
  store.publish(reviewer, input, 2);
}

test("one help title full of expanding characters cannot break help search", () => {
  const store = new HelpContentStore();
  publish(store, "wallet-safety");
  // 6 + 215 * 19 units, then one more Arabic word, end within unit 4096.
  const title = "Guide " + (LIGATURE + " ").repeat(250) + "tail";
  assert.ok(title.length <= MAX_TITLE_LENGTH);
  assert.throws(() => foldText(title), refused, "the folded title really exceeds the bound");
  publish(store, "long-title", { title, body: "Check the recipient twice" });
  publish(store, "short-title", { title: "Wallet guide", body: "Compare the address" });

  const search = (query: string) => searchHelpContent(store, "en", query);
  const slugs = (query: string) => search(query).items.map(item => item.slug);
  assert.deepEqual(slugs("wallet"), ["short-title", "wallet-safety"]);
  assert.deepEqual(slugs("recipient"), ["long-title", "wallet-safety"]);
  assert.deepEqual(slugs("twice"), ["long-title"]);
  // The kept words of the title are searchable, the word past the bound is not.
  assert.deepEqual(slugs("guide"), ["long-title", "short-title"]);
  assert.deepEqual(slugs(LIGATURE_WORD), ["long-title"]);
  assert.deepEqual(slugs("tail"), []);
  // The suggestion is the published title itself, not its folded or cut form.
  assert.deepEqual(search("guide").suggestions, [title, "Wallet guide"]);
  assert.equal(search("twice").items[0]!.title, title);
});

test("a post title keeps the whole words that end within 4096 folded units", () => {
  const lead = (LIGATURE + " ").repeat(215); // Folds to 4085 units.
  assert.equal(foldText(lead).length, 4085);
  for (const [word, kept] of [["abcdefghijk", true], ["abcdefghijkl", false]] as const) {
    const title = lead + word + " end";
    assert.ok(title.length <= MAX_TITLE_LENGTH);
    const index = indexOf([row("long", { title, text: "elm" })]);
    assert.deepEqual(found(index, "elm"), ["long"]);
    assert.deepEqual(found(index, LIGATURE), ["long"]);
    assert.deepEqual(found(index, word), kept ? ["long"] : []);
    // No part of the word that was left out, and nothing after it.
    assert.deepEqual(found(index, "abc"), kept ? ["long"] : []);
    assert.deepEqual(found(index, "end"), []);
    // A replacement withdraws every term of the long title.
    index.upsert(row("long", { title: "Birch" }));
    for (const query of ["elm", LIGATURE, word]) assert.deepEqual(found(index, query), [], query);
    assert.deepEqual(found(index, "birch"), ["long"]);
  }
});

test("any post title within the raw limit is accepted and searchable", () => {
  // Characters that grow by compatibility forms, by case folding, by both or not at all.
  const others = fc.constantFrom("\u2026", "\u00DF", "\u0130", "\u1F52", "\u00BD", "\u{1D400}", "\u{20000}", "a", " ", "-");
  const pieces = fc.oneof(fc.constant(LIGATURE), others);
  let long = 0, short = 0;
  const check = (parts: readonly string[]) => {
    let title = "x";
    for (let i = 0; ; i++) {
      const next = title + parts[i % parts.length]!;
      if (next.length > MAX_TITLE_LENGTH) break;
      title = next;
    }
    if (foldTitle(title).length > MAX_TEXT_LENGTH) long++;
    else {
      short++;
      assert.equal(foldTitle(title), foldText(title));
    }
    const index = indexOf([row("probe", { title, text: "elm" }), row("other", { text: "elm" })]);
    const result = index.search("elm", viewer);
    assert.deepEqual(result.items.map(item => item.subjectId), ["other", "probe"]);
    assert.deepEqual(result.suggestions, ["Cedar", title]);
  };
  fc.assert(fc.property(fc.array(pieces, { minLength: 1, maxLength: 8 }), check), { seed: 4017, numRuns: 200 });
  assert.ok(long > 20 && short > 20, "both sides of the bound are covered: " + long + " and " + short);
});

test("suggestions tell long titles apart and still merge spellings", () => {
  const base = "Elm " + LIGATURE.repeat(300);
  // These titles differ only in the last word, far past unit 4096.
  const rows = [row("a", { title: base + " one" }), row("b", { title: base + " two" }), row("c", { title: "ELM" + base.slice(3) + " ONE" })];
  const result = indexOf(rows).search("elm", viewer);
  assert.deepEqual(result.items.map(item => item.subjectId), ["a", "b", "c"]);
  assert.deepEqual(result.suggestions, [base + " one", base + " two"]);
});

test("a folded title is complete, bounded by the raw limit and never guessed", () => {
  assert.equal(foldTitle(LIGATURE.repeat(MAX_TITLE_LENGTH)), foldText(LIGATURE).repeat(MAX_TITLE_LENGTH));
  assert.equal(foldTitle(LIGATURE.repeat(MAX_TITLE_LENGTH)).length, 9216);
  for (const title of ["", "Cedar", "STRASSE Stra\u00DFe", "e\u0301", "\u{1D400}"]) assert.equal(foldTitle(title), foldText(title));
  for (const title of ["a".repeat(MAX_TITLE_LENGTH + 1), "\ud800", "a\udc00", undefined, null, 7, ["a"]]) {
    assert.throws(() => foldTitle(title as string), refused);
  }
});

test("a name past the bound is still refused, whatever its kind", () => {
  // A name decides identity matches, so it is never cut.
  const title = "Orchard " + LIGATURE.repeat(300);
  for (const kind of SEARCH_KINDS.filter(kind => kind !== "post")) {
    const index = indexOf([row("kept", { kind, title: "Orchard" })]);
    assert.throws(() => index.upsert(row("long", { kind, title })), refused, kind);
    assert.deepEqual(found(index, "orchard"), ["kept"], kind);
  }
});

const AT = 1700000000;
const person = (principalId: string): CommunityIdentity => ({
  principalId, credential: { id: "credential-" + principalId, scopes: ["read"] }, chatProjects: [], roles: [],
});

test("a post of expanding characters does not stop the refresh of its author", () => {
  const writer = person("writer"), reader = person("reader");
  const repository = new InMemoryCommunityRepository<SocialRecord>(() => new Date(AT * 1000).toISOString());
  const social = new SocialService(repository, () => AT);
  const projection = projectEvents(new FixtureReplaySource([]), createVenueRegistry([]));
  const noRooms = (): never => { throw new Error("no rooms in this fixture"); };
  const index = new SearchIndex();
  const sources = new SearchSources(index, {
    synthetic: true, social, projection: () => projection, project: () => null,
    messaging: { room: noRooms, memberships: noRooms, eligibility: noRooms },
    ownerIdentity: id => [writer, reader].find(identity => identity.principalId === id) ?? null,
    discovery: () => ({ state: "visible", visibility: "public" }), canView: () => true,
  });
  const update = () => sources.socialEvent(repository.all().at(-1)!);
  const profile = (visibility: "public" | "private") => {
    social.upsertProfile(writer, { handle: "writer", displayName: "Synthetic Aspen", bio: "", privacy: { visibility } });
    update();
  };
  const post = (text: string) => {
    social.publish(writer, { kind: "thesis", text, visibility: "public", link: { kind: "asset", id: "synthetic-address-X" } });
    update();
  };
  social.upsertProfile(reader, { handle: "reader", displayName: "Reader", bio: "", privacy: { visibility: "public" } });
  profile("private");
  post("Early elm statement");
  post("Oak " + LIGATURE.repeat(600));
  post("Last fir statement");
  const kinds = (query: string) => index.search(query, sources.audience(reader)).items.map(item => item.kind);
  for (const query of ["aspen", "elm", "oak", "fir"]) assert.deepEqual(kinds(query), [], query);
  // Publishing the profile refreshes all three posts in one loop.
  profile("public");
  assert.deepEqual(kinds("aspen"), ["profile"]);
  for (const query of ["elm", "oak", "fir"]) assert.deepEqual(kinds(query), ["post"], query);
  const { facets, total } = index.search("statement", sources.audience(reader), FACETS);
  assert.equal(total, 2);
  assert.deepEqual(facets?.kind, { token: 0, project: 0, profile: 0, post: 2, room: 0 });
  assert.deepEqual(facets?.origin, { "bark-launched": 0, external: 0, unknown: 2 });
});

const MIXED: readonly SearchDocument[] = [
  row("verified", { kind: "project", ticker: "CDR", address: "MintCedar", barkLaunched: true, verifiedProject: true }),
  row("linked", { kind: "token", address: "MintCedar", barkLaunched: false, associatedProjectId: "verified" }),
  row("wood", { kind: "token", title: "Cedarwood", barkLaunched: false }),
  row("grove", { kind: "project", title: "Cedar Grove" }),
  row("address", { kind: "project", title: "Birch", address: "cedar" }),
  row("notes", { title: "Cedar notes" }),
  row("person", { kind: "profile", visibility: "followers" }),
  row("room", { kind: "room", title: "Cedar room" }),
];
const MIXED_FACETS: SearchFacets = {
  kind: { token: 2, project: 3, profile: 1, post: 1, room: 1 },
  textMatch: { 3: 3, 2: 3, 1: 1, 0: 1 },
  origin: { "bark-launched": 1, external: 2, unknown: 5 },
};
const NO_HITS: SearchFacets = {
  kind: { token: 0, project: 0, profile: 0, post: 0, room: 0 },
  textMatch: { 3: 0, 2: 0, 1: 0, 0: 0 },
  origin: { "bark-launched": 0, external: 0, unknown: 0 },
};
const sum = (group: Readonly<Record<string, number>>): number => Object.values(group).reduce((a, b) => a + b, 0);

test("facets count the hits by type, match class and origin", () => {
  const index = indexOf(MIXED);
  const result = index.search("cedar", viewer, FACETS);
  assert.equal(result.total, 8);
  assert.deepEqual(result.facets, MIXED_FACETS);
  // A narrower query and a narrower audience both count again.
  assert.deepEqual(index.search("cedar grove", viewer, FACETS).facets, {
    kind: { ...NO_HITS.kind, project: 1 }, textMatch: { ...NO_HITS.textMatch, 3: 1 }, origin: { ...NO_HITS.origin, unknown: 1 },
  });
  assert.deepEqual(index.search("cedar", anonymous, FACETS).facets, {
    kind: { ...MIXED_FACETS.kind, profile: 0 }, textMatch: { ...MIXED_FACETS.textMatch, 3: 2 },
    origin: { ...MIXED_FACETS.origin, unknown: 4 },
  });
});

test("facets are added only on request and change nothing else", () => {
  const index = indexOf(MIXED);
  const plain = index.search("cedar", viewer);
  assert.deepEqual(Object.keys(plain), ["synthetic", "rankingVersion", "items", "total", "suggestions"]);
  for (const options of [undefined, {}, { facets: false }, { facets: undefined }, { facets: 1 }, { facets: "true" }, null]) {
    const result = index.search("cedar", viewer, options as SearchFacetOptions);
    assert.equal(Object.hasOwn(result, "facets"), false, JSON.stringify(options));
    assert.deepEqual(result, plain);
  }
  assert.deepEqual(index.search("cedar", viewer, Object.freeze({ facets: true })), { ...plain, facets: MIXED_FACETS });
  // The documented order. The three rows of class 2 tie, so their kinds decide.
  assert.deepEqual(plain.items.map(item => item.subjectId),
    ["verified", "address", "linked", "person", "notes", "grove", "room", "wood"]);
});

test("records the viewer cannot see reach no facet", () => {
  const states = { owner: "active" };
  const index = new SearchIndex();
  index.bindPrivacy({ synthetic: true, state: id => id === "gone" ? states.owner as "active" : "active" });
  // A bound privacy view withholds rows without a known owner.
  for (const item of MIXED) index.upsert({ ...item, ownerId: "owner" });
  index.upsert(row("hidden", { state: "hidden", ownerId: "owner" }));
  index.upsert(row("private", { visibility: "private", kind: "profile", ownerId: "owner" }));
  index.upsert(row("denied", { kind: "token", barkLaunched: true, ownerId: "blocked" }));
  index.upsert(row("deleted", { kind: "room", ownerId: "gone" }));
  assert.equal(index.search("cedar", viewer, FACETS).total, 10, "two of the four rows depend on the current read");
  states.owner = "tombstoned";
  const blocking: SearchAudience = { viewerId: "viewer", canView: doc => doc.ownerId !== "blocked" };
  assert.deepEqual(index.search("cedar", blocking, FACETS), indexOf(MIXED).search("cedar", viewer, FACETS));

  // Denied rows, a missing row and an invalid audience give the same zeros.
  const nobody: SearchAudience = { viewerId: "viewer", canView: () => false };
  const none = { synthetic: true, rankingVersion: RANKING_VERSION, items: [], total: 0, suggestions: [], facets: NO_HITS };
  assert.deepEqual(index.search("cedar", nobody, FACETS), none);
  assert.deepEqual(index.search("willow", viewer, FACETS), none);
  for (const audience of [null, {}, { viewerId: " ", canView: () => true }, { viewerId: "viewer" }]) {
    assert.deepEqual(index.search("cedar", audience as unknown as SearchAudience, FACETS), none);
  }
});

test("facets equal a recount of the items for random rows and audiences", () => {
  const item = fc.record({
    kind: fc.constantFrom(...SEARCH_KINDS), title: fc.constantFrom("Cedar", "Cedar Grove", "Cedarwood", "\u0421edar", "Birch"),
    address: fc.constantFrom(null, "cedar", "Cedar", "MintOther"), barkLaunched: fc.constantFrom(null, true, false),
    visibility: fc.constantFrom("public", "followers", "private"), state: fc.constantFrom("visible", "visible", "removed"),
    ownerId: fc.constantFrom("friend", "friend", "blocked"),
  });
  let hits = 0, withheld = 0;
  fc.assert(fc.property(fc.array(item, { minLength: 8, maxLength: 25 }), fc.constantFrom("cedar", "ced", "cedar grove", "Cedar"), (fields, query) => {
    const rows = fields.map((entry, i) => row("r" + i, entry));
    const seen = rows.filter(doc => doc.visibility !== "private" && doc.state === "visible" && doc.ownerId === "friend");
    const audience: SearchAudience = { viewerId: "viewer", canView: doc => doc.ownerId === "friend" };
    const result = indexOf(rows).search(query, audience, FACETS);
    assert.deepEqual(result, indexOf(seen).search(query, viewer, FACETS));
    const facets = result.facets!;
    for (const kind of SEARCH_KINDS) assert.equal(facets.kind[kind], result.items.filter(entry => entry.kind === kind).length);
    for (const match of [0, 1, 2, 3] as const) {
      assert.equal(facets.textMatch[match], result.items.filter(entry => entry.components.textMatch === match).length);
    }
    for (const [origin, value] of [["bark-launched", true], ["external", false], ["unknown", null]] as const) {
      assert.equal(facets.origin[origin], result.items.filter(entry => entry.components.barkLaunched === value).length);
    }
    for (const group of [facets.kind, facets.textMatch, facets.origin]) assert.equal(sum(group), result.total);
    hits += result.total;
    withheld += rows.length - seen.length;
  }), { seed: 17, numRuns: 200 });
  assert.ok(hits > 200 && withheld > 200, "visible and withheld rows are covered: " + hits + " and " + withheld);
});

test("facets of one answer cannot be edited into the next", () => {
  const index = indexOf(MIXED);
  const first = index.search("cedar", viewer, FACETS).facets!;
  assert.throws(() => { (first as { kind: unknown }).kind = {}; }, TypeError);
  for (const group of [first.kind, first.textMatch, first.origin]) {
    assert.throws(() => { (group as Record<string, number>)[Object.keys(group)[0]!] = 99; }, TypeError);
  }
  assert.deepEqual(index.search("cedar", viewer, FACETS).facets, MIXED_FACETS);
});

test("an exact address stays case-sensitive beside a long post title", () => {
  const index = indexOf([
    row("token", { kind: "token", title: "Aspen", address: "MintSyntheticCase", barkLaunched: false }),
    row("lower", { kind: "token", title: "Aspen", address: "mintsyntheticcase", barkLaunched: false }),
    row("post", { title: "Aspen " + LIGATURE.repeat(400) }),
  ]);
  for (const [query, id] of [["MintSyntheticCase", "token"], ["mintsyntheticcase", "lower"]] as const) {
    const result = index.search(query, viewer, FACETS);
    assert.deepEqual(result.items.map(item => [item.subjectId, item.components.exactAddress]), [[id, true]]);
    assert.deepEqual(result.facets, {
      kind: { ...NO_HITS.kind, token: 1 }, textMatch: { ...NO_HITS.textMatch, 0: 1 }, origin: { ...NO_HITS.origin, external: 1 },
    });
  }
  for (const query of ["MINTSYNTHETICCASE", "MintSyntheticCas", "\u{FF2D}intSyntheticCase"]) {
    assert.deepEqual(index.search(query, viewer).items, [], query);
  }
  assert.deepEqual(found(index, "aspen"), ["lower", "token", "post"]);
});

test("help facets count published articles and checklists of one locale", () => {
  const store = new HelpContentStore();
  publish(store, "article-a");
  publish(store, "article-b");
  publish(store, "steps", { kind: "checklist", title: "Wallet " + LIGATURE.repeat(300) });
  publish(store, "foreign", { locale: "sv", kind: "checklist" });
  store.create(author, { slug: "draft", locale: "en", kind: "checklist", title: "Wallet draft", body: "Unpublished" });

  const plain = searchHelpContent(store, "en", "wallet");
  assert.deepEqual(Object.keys(plain), ["synthetic", "rankingVersion", "items", "total", "suggestions"]);
  const result = searchHelpContent(store, "en", "wallet", FACETS);
  assert.deepEqual(result, { ...plain, facets: { kind: { article: 2, checklist: 1 } } });
  assert.equal(result.total, 3);
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.facets) && Object.isFrozen(result.facets!.kind));
  assert.deepEqual(searchHelpContent(store, "sv", "wallet", FACETS).facets, { kind: { article: 0, checklist: 1 } });
  assert.deepEqual(searchHelpContent(store, "en", "willow", FACETS).facets, { kind: { article: 0, checklist: 0 } });
  for (const options of [{}, { facets: false }, { facets: "true" }, null]) {
    assert.deepEqual(searchHelpContent(store, "en", "wallet", options as SearchFacetOptions), plain);
  }
});

test("a title that fits gives the same words as before", () => {
  const titles = ["Cedar\u2014Grove!", "It\u2019s 3\u00BD\u2122 \u2026", "Stra\u00DFe \u0394elta", LIGATURE + " Cedar", LIGATURE.repeat(227)];
  for (const title of titles) {
    const index = indexOf([row("post", { title })]);
    for (const word of new Set(tokenize(title))) assert.deepEqual(found(index, word), ["post"], word);
  }
});
