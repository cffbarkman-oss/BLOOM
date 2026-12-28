import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import {
  HelpContentStore, InMemoryCommunityRepository, SocialService,
  type CommunityIdentity, type HelpContentActor, type HelpContentInput, type SocialRecord,
} from "@bark/community";
import { createVenueRegistry, FixtureReplaySource, projectEvents, type FixtureEvent } from "@bark/projection";
import { searchHelpContent } from "../src/help-content.js";
import { SearchIndex } from "../src/search.js";
import { SearchSources, type ProjectSearchMetadata } from "../src/sources.js";
import {
  confusableSkeleton, foldText, MAX_QUERY_LENGTH, MAX_TEXT_LENGTH, MAX_TITLE_LENGTH, tokenize, tokenizeBody,
} from "../src/tokenizer.js";
import type { SearchDocument } from "../src/types.js";

// Offline synthetic fixtures only: no network, no files, no real clock.
const refused = { name: "RangeError", message: "invalid search text" };
const everyone = { viewerId: null, canView: () => true };
const ELLIPSIS = "\u2026";
// One unit that folds to 18: four Arabic words of 3, 4, 4 and 4 letters with spaces between.
const LIGATURE = "\u{FDFA}";
const LIGATURE_WORDS = ["\u0635\u0644\u0649", "\u0627\u0644\u0644\u0647", "\u0639\u0644\u064A\u0647", "\u0648\u0633\u0644\u0645"];

const row = (fields: Partial<SearchDocument> = {}): SearchDocument => ({
  synthetic: true, kind: "token", id: "body", title: "Orchard", ticker: null, text: "",
  address: null, ownerId: null, visibility: "public", state: "visible",
  observedAt: null, barkLaunched: false, verifiedProject: null, ...fields,
});

/** Text that folds to exactly `units` units and holds no word. */
function filler(units: number): string {
  return ELLIPSIS.repeat(Math.floor(units / 3)) + ".".repeat(units % 3);
}

/** Numbered words w0000, w0001, ... that are each followed by `char`. The raw text always fits. */
function numbered(char: string): string {
  const text = Array.from({ length: 585 }, (_, i) => "w" + String(i).padStart(4, "0") + char).join(" ");
  assert.equal(text.length, 4094);
  return text;
}

// A folded row is five units plus the folded character plus one space. So
// `kept` ends at or before unit 4096 and `dropped` is the next row's word.
const GROWTH = [
  { char: ELLIPSIS, folded: "...", first: "w0000", kept: "w0454", dropped: "w0455", count: 455 },
  { char: "\u2122", folded: "tm", first: "w0000tm", kept: "w0511tm", dropped: "w0512tm", count: 512 },
  { char: "\u00DF", folded: "ss", first: "w0000ss", kept: "w0511ss", dropped: "w0512ss", count: 512 },
  // One half folds to 1, a fraction slash and 2, so each row holds two words.
  { char: "\u00BD", folded: "1\u20442", first: "w00001", kept: "w04541", dropped: "w04551", count: 910 },
  { char: "\u203C", folded: "!!", first: "w0000", kept: "w0511", dropped: "w0512", count: 512 },
] as const;

for (const { char, folded, first, kept, dropped, count } of GROWTH) {
  const code = "U+" + char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0");
  test("a body that " + code + " grows past the bound is indexed and removed cleanly", () => {
    const text = numbered(char);
    assert.equal(foldText(char), folded);
    assert.throws(() => foldText(text), refused, "the folded body really exceeds the bound");
    const terms = tokenizeBody(text);
    assert.equal(terms.length, count);
    assert.equal(terms[0], first);
    assert.ok(terms.includes(kept));
    assert.ok(!terms.includes(dropped));

    const index = new SearchIndex();
    index.upsert(row({ text }));
    for (const query of ["orchard", first, kept, "w0"]) assert.equal(index.search(query, everyone).total, 1, query);
    assert.equal(index.search(dropped, everyone).total, 0);

    index.remove("token", "body");
    assert.equal(index.search("orchard", everyone).total, 0);
    // A stale posting would point at a later row with the same identity.
    index.upsert(row({ text: "willow" }));
    assert.equal(index.search("willow", everyone).total, 1);
    for (const query of [first, kept, "w0"]) assert.equal(index.search(query, everyone).total, 0, query);

    // The same holds for a replacement without an explicit removal.
    index.upsert(row({ text }));
    assert.equal(index.search("willow", everyone).total, 0);
    assert.equal(index.search(kept, everyone).total, 1);
    index.upsert(row({ text: "willow" }));
    assert.equal(index.search("w0", everyone).total, 0);
  });
}

test("a whole word is kept up to unit 4096 and dropped at unit 4097", () => {
  assert.equal(foldText(filler(4090)).length, 4090);
  assert.equal(foldText(filler(4091)).length, 4091);
  const cases: ReadonlyArray<readonly [label: string, text: string, expected: readonly string[]]> = [
    ["ends at 4096", filler(4090) + "willow" + " tail", ["willow"]],
    ["ends at 4097", filler(4091) + "willow" + " tail", []],
    ["earlier word stays", "Oak" + filler(4088) + "willow" + " tail", ["oak"]],
    ["both words fit", "Oak" + filler(4087) + "willow" + " tail", ["oak", "willow"]],
    ["last word ends the text at 4096", filler(4090) + "willow", ["willow"]],
    ["last word ends the text at 4097", filler(4091) + "willow", []],
    // The one unit past the bound belongs to the word, so the word is not cut before its mark.
    ["mark at unit 4097", filler(4090) + "willow\u0332", []],
    ["mark at unit 4096", filler(4089) + "willow\u0332" + " tail", ["willow\u0332"]],
    // A surrogate pair across the bound is never split.
    ["pair over the bound", filler(4095) + "\u{20000}" + " tail", []],
    ["pair up to the bound", filler(4094) + "\u{20000}" + " tail", ["\u{20000}"]],
    ["only separators overflow", "Oak" + filler(4094), ["oak"]],
    ["no word at all", filler(5000), []],
  ];
  for (const [label, text, expected] of cases) {
    assert.ok(text.length <= MAX_TEXT_LENGTH, label);
    assert.deepEqual(tokenizeBody(text), expected, label);
  }
});

test("one word longer than the bound leaves no term, not a part of it", () => {
  assert.deepEqual(tokenizeBody("\u00DF".repeat(2048)), ["s".repeat(4096)]);
  assert.deepEqual(tokenizeBody("\u00DF".repeat(2049)), []);
  assert.deepEqual(tokenizeBody("\u00DF".repeat(4096)), []);
  const index = new SearchIndex();
  index.upsert(row({ text: "\u00DF".repeat(2049) }));
  assert.equal(index.search("s", everyone).total, 0);
  assert.equal(index.search("orchard", everyone).total, 1);
});

test("the largest known expansion still leaves a bounded index row", () => {
  // Each pair folds to 19 units, so 215 pairs and two more words end at or before unit 4096.
  const text = (LIGATURE + " ").repeat(2048);
  assert.equal(text.length, 4096);
  const terms = tokenizeBody(text);
  assert.equal(terms.length, 215 * 4 + 2);
  assert.deepEqual(terms.slice(0, 4), LIGATURE_WORDS);
  assert.deepEqual(terms.slice(-2), LIGATURE_WORDS.slice(0, 2));
  assert.ok(terms.join(" ").length <= MAX_TEXT_LENGTH);
});

test("body text that fits gives the same words as tokenize", () => {
  const samples = [
    "", " ", "...", "Cedar grove", "It\u2019s 3\u00BD\u2122 \u2026", "STRASSE Stra\u00DFe", "e\u0301 \u00E9", LIGATURE,
    "\u{1D400}\u{20000}", "A".repeat(4096), "a ".repeat(2048), "\u{130}".repeat(2048), "\u00DF".repeat(2048),
    LIGATURE.repeat(227) + "a".repeat(10), filler(4090) + "willow",
  ];
  for (const text of samples) assert.deepEqual(tokenizeBody(text), tokenize(text), JSON.stringify(text.slice(0, 40)));
  assert.deepEqual(tokenizeBody("It\u2019s 3\u00BD\u2122 \u2026"), ["it", "s", "31", "2tm"]);
});

test("kept words match an independent count of folded units", () => {
  // Each piece has a literal fold and never composes with the next one.
  const pieces: ReadonlyArray<readonly [raw: string, folded: string]> = [
    [ELLIPSIS, "..."], ["\u2122", "tm"], ["\u00DF", "ss"], ["\u00BD", "1\u20442"], ["\u203C", "!!"],
    [LIGATURE, LIGATURE_WORDS.join(" ")], ["Cedar", "cedar"], ["Q", "q"], ["x\u0332", "x\u0332"],
    ["\u{20000}", "\u{20000}"], [" ", " "], ["-", "-"],
  ];
  let fits = 0, overflows = 0;
  const cycle = fc.array(fc.constantFrom(...pieces), { minLength: 1, maxLength: 24 });
  fc.assert(fc.property(cycle, fc.integer({ min: 1, max: MAX_TEXT_LENGTH }), (parts, limit) => {
    let text = "", folded = "";
    for (let i = 0; ; i++) {
      const [raw, plain] = parts[i % parts.length]!;
      if (text.length + raw.length > limit) break;
      text += raw;
      folded += plain;
    }
    // Splitting on separators puts words at even positions and gaps at odd ones.
    const expected: string[] = [];
    let end = 0;
    for (const [i, part] of folded.split(/([^\p{L}\p{N}\p{M}]+)/u).entries()) {
      end += part.length;
      if (i % 2 === 0 && part !== "" && end <= MAX_TEXT_LENGTH) expected.push(part);
    }
    assert.deepEqual(tokenizeBody(text), expected);
    if (folded.length <= MAX_TEXT_LENGTH) {
      fits++;
      assert.deepEqual(tokenize(text), expected);
    } else {
      overflows++;
      assert.throws(() => tokenize(text), refused);
    }
  }), { seed: 20261228, numRuns: 400 });
  assert.ok(fits > 50 && overflows > 50, "both branches are covered: " + fits + " and " + overflows);
});

test("the raw body limit and lone surrogates are still refused", () => {
  assert.throws(() => tokenizeBody("a".repeat(4097)), refused);
  assert.throws(() => tokenizeBody(" ".repeat(4097)), refused);
  for (const text of ["\ud800", "\udc00", "a\ud800b", "\udc00\ud800", ELLIPSIS.repeat(4000) + "\ud83d"]) {
    assert.throws(() => tokenizeBody(text), refused);
  }
  for (const text of [undefined, null, 7, {}, ["a"], new String("a")]) {
    assert.throws(() => tokenizeBody(text as string), refused);
  }
  // The index refuses such a row before the tokenizer and withdraws the earlier one.
  for (const text of ["a".repeat(4097), "grove \ud800"]) {
    const index = new SearchIndex();
    index.upsert(row({ text: "grove" }));
    assert.equal(index.search("grove", everyone).total, 1);
    assert.throws(() => index.upsert(row({ text })), { name: "RangeError", message: "invalid search document" });
    assert.equal(index.search("grove", everyone).total, 0);
  }
});

test("a name, title or query that folds past the bound is still refused", () => {
  const body = numbered(ELLIPSIS);
  for (const read of [foldText, tokenize, confusableSkeleton]) assert.throws(() => read(body), refused, read.name);
  const title = "Orchard " + LIGATURE.repeat(300);
  assert.ok(title.length <= MAX_TITLE_LENGTH);
  for (const kind of ["project", "token", "profile", "post"] as const) {
    const index = new SearchIndex();
    index.upsert(row({ kind, text: body }));
    assert.equal(index.search("orchard", everyone).total, 1, kind);
    assert.throws(() => index.upsert(row({ kind, title, text: body })), refused, kind);
    // The refused row leaves neither its own terms nor those of the earlier row.
    for (const query of ["orchard", "w0"]) assert.equal(index.search(query, everyone).total, 0, kind);
  }
  const query = LIGATURE.repeat(228);
  assert.ok(query.length <= MAX_QUERY_LENGTH);
  assert.throws(() => new SearchIndex().search(query, everyone), refused);
});

test("one long help article cannot break help search for its locale", () => {
  const writer: HelpContentActor = { id: "help-writer", role: "author" };
  const reviewer: HelpContentActor = { id: "help-reviewer", role: "reviewer" };
  const store = new HelpContentStore();
  const publish = (input: HelpContentInput) => {
    store.create(writer, input);
    store.submit(writer, input, 1);
    store.publish(reviewer, input, 2);
  };
  const body = numbered(ELLIPSIS);
  publish({ slug: "wallet-safety", locale: "en", kind: "article", title: "Wallet safety", body: "Check the recipient" });
  publish({ slug: "long-guide", locale: "en", kind: "article", title: "Long guide", body });
  publish({ slug: "wallet-safety", locale: "sv", kind: "article", title: "Wallet", body: "Kontrollera mottagaren" });
  const slugs = (query: string, locale = "en") => searchHelpContent(store, locale, query).items.map(item => item.slug);
  assert.deepEqual(slugs("recipient"), ["wallet-safety"]);
  assert.deepEqual(slugs("guide"), ["long-guide"]);
  assert.deepEqual(slugs("w0454"), ["long-guide"]);
  assert.deepEqual(slugs("w0455"), []);
  assert.deepEqual(slugs("mottagaren", "sv"), ["wallet-safety"]);
  assert.deepEqual(slugs("w0454", "sv"), []);
});

const AT = 1700000000;
const PROJECT = "synthetic-project", MINT = "synthetic-address-X";
const actor = (principalId: string): CommunityIdentity => ({
  principalId, credential: { id: "credential-" + principalId, scopes: ["read"] }, chatProjects: [], roles: [],
});
const author = actor("author"), viewer = actor("viewer");
const observedAt = new Date(AT * 1000).toISOString();
const launch: FixtureEvent = {
  synthetic: true, id: "synthetic-launch:pumpfun:launch:0", kind: "launch", source: "pumpfun", slot: 1, index: 0,
  blockTime: AT, signature: "synthetic-launch", projectId: PROJECT, chain: "solana-localnet", mint: MINT,
  programId: "synthetic-program", commitment: "finalized", observedAt,
  payload: { type: "launch", creatorAddress: "synthetic-creator-address" },
};

function setup() {
  const repository = new InMemoryCommunityRepository<SocialRecord>(() => observedAt);
  const social = new SocialService(repository, () => AT);
  const projection = projectEvents(new FixtureReplaySource([launch]),
    createVenueRegistry([{ programId: "synthetic-program", name: "Synthetic venue", role: "curve", accounts: {} }]));
  let description = "";
  const metadata = (): ProjectSearchMetadata => ({
    synthetic: true, origin: { status: "unknown" }, verification: { status: "unknown" },
    project: { id: PROJECT, creatorId: author.principalId, chain: "solana-localnet",
      identity: { name: "Synthetic Cedar", symbol: "CED", description }, tokenId: { status: "unknown" } },
  });
  const noRooms = (): never => { throw new Error("no rooms in this fixture"); };
  const index = new SearchIndex();
  const sources = new SearchSources(index, {
    synthetic: true, social, projection: () => projection, project: () => metadata(),
    messaging: { room: noRooms, memberships: noRooms, eligibility: noRooms },
    ownerIdentity: id => [author, viewer].find(identity => identity.principalId === id) ?? null,
    discovery: () => ({ state: "visible", visibility: "public" }), canView: () => true,
  });
  const update = () => sources.socialEvent(repository.all().at(-1)!);
  const profile = (visibility: "public" | "private", bio = "Synthetic biography") => {
    social.upsertProfile(author, { handle: "author", displayName: "Synthetic Aspen", bio, privacy: { visibility } });
    update();
  };
  social.upsertProfile(viewer, { handle: "viewer", displayName: "Viewer", bio: "", privacy: { visibility: "public" } });
  return {
    profile,
    post: (kind: "ruff" | "thesis", text: string) => {
      social.publish(author, { kind, text, visibility: "public", link: { kind: "asset", id: MINT } });
      update();
    },
    describe: (value: string) => { description = value; sources.projectionEvent(launch); },
    kinds: (query: string) => index.search(query, sources.audience(viewer)).items.map(item => item.kind).sort(),
    exact: (query: string) => index.search(query, sources.audience(viewer)).items.every(item => item.components.exactAddress),
  };
}

test("long posts are searchable and do not stop the author refresh", () => {
  const t = setup();
  // Longer than the raw limit as well: the source keeps 4096 units, which then grow by folding.
  const thesis = numbered(ELLIPSIS) + " " + numbered("\u203C");
  t.profile("private");
  t.post("ruff", "Early elm statement");
  t.post("thesis", thesis);
  t.post("ruff", "Last fir statement");
  for (const query of ["aspen", "elm", "w0454", "fir"]) assert.deepEqual(t.kinds(query), [], query);
  // Publishing the profile refreshes every remembered post in one loop.
  t.profile("public");
  assert.deepEqual(t.kinds("aspen"), ["profile"]);
  for (const query of ["elm", "w0000", "w0454", "fir"]) assert.deepEqual(t.kinds(query), ["post"], query);
  assert.deepEqual(t.kinds("w0455"), []);
  t.profile("private");
  for (const query of ["aspen", "elm", "w0454", "fir"]) assert.deepEqual(t.kinds(query), [], query);
  t.profile("public");
  assert.deepEqual(t.kinds("w0454"), ["post"]);
  assert.deepEqual(t.kinds("fir"), ["post"]);
});

test("a long profile biography keeps the profile and its posts searchable", () => {
  const t = setup();
  t.profile("public");
  t.post("ruff", "Early elm statement");
  // The handle and a space come first, so the last whole word ends at unit 4096.
  const bio = "birch" + filler(4079) + "maple" + " " + ELLIPSIS.repeat(5) + "rowan";
  assert.ok(bio.length <= 2000);
  t.profile("public", bio);
  for (const query of ["aspen", "author", "birch", "maple"]) assert.deepEqual(t.kinds(query), ["profile"], query);
  assert.deepEqual(t.kinds("rowan"), []);
  assert.deepEqual(t.kinds("elm"), ["post"]);
});

test("a long project description stays searchable by ticker and exact mint", () => {
  const t = setup();
  t.describe(numbered("\u2122") + " " + "overflow ".repeat(200));
  for (const query of ["CED", "cedar", "w0511tm", MINT]) assert.deepEqual(t.kinds(query), ["project", "token"], query);
  assert.equal(t.exact(MINT), true);
  assert.deepEqual(t.kinds("w0512tm"), []);
  // A shorter description withdraws every term of the long one.
  t.describe("Synthetic leaf");
  assert.deepEqual(t.kinds("leaf"), ["project", "token"]);
  assert.deepEqual(t.kinds("w0"), []);
});
