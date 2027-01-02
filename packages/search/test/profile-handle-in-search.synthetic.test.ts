/** A profile's handle in search. The handle is the only exact name of its
 * profile: the owner leads, and every copy or quotation of it is only words.
 * The source tests use the real community service. It decides handle uniqueness,
 * lower case and visibility. Synthetic data only.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  InMemoryCommunityRepository, SocialService, type CommunityIdentity, type SocialRecord, type SocialTarget,
} from "@bark/community";
import { FixtureReplaySource, createVenueRegistry, projectEvents } from "@bark/projection";
import {
  SEARCH_KINDS, SearchIndex, SearchSources, type SearchAudience, type SearchDocument, type SearchHit, type SearchResponse,
} from "../src/index.js";

const AT = 1_700_000_000;
const viewer: SearchAudience = { viewerId: "viewer", canView: () => true };
const person = (principalId: string): CommunityIdentity => ({
  principalId, credential: { id: "credential-" + principalId, scopes: ["read"] }, chatProjects: [], roles: [],
});
/** Who was found, in rank order, with the shown handle and the match class. */
const shown = (result: SearchResponse) => result.items.map(item => [item.subjectId, item.handle, item.components.textMatch]);
const exactOwners = (result: SearchResponse): string[] =>
  result.items.filter(item => item.kind === "profile" && item.components.textMatch === 3).map(item => item.subjectId);

function row(id: string, fields: Partial<SearchDocument> = {}): SearchDocument {
  return {
    synthetic: true, kind: "profile", id, title: "Synthetic Person", ticker: null, text: "", address: null, ownerId: null,
    visibility: "public", state: "visible", observedAt: null, barkLaunched: null, verifiedProject: null, ...fields,
  };
}
function indexOf(rows: readonly SearchDocument[]): SearchIndex {
  const index = new SearchIndex();
  for (const item of rows) index.upsert(item);
  return index;
}

/** Real profiles and posts behind the source adapter. `save` and `post` deliver
 * their event. `saveUnseen` changes the profile and leaves the index stale. */
function community() {
  const repository = new InMemoryCommunityRepository<SocialRecord>(() => new Date(AT * 1000).toISOString());
  const hidden = new Set<string>();
  const key = (target: SocialTarget) => target.kind + ":" + target.id;
  const social = new SocialService(repository, () => AT, {
    moderation: { isHidden: target => hidden.has(key(target)), isRemovedFromListings: () => false },
  });
  const projection = projectEvents(new FixtureReplaySource([]), createVenueRegistry([]));
  const noRooms = (): never => { throw new Error("no rooms in this fixture"); };
  const index = new SearchIndex();
  const sources = new SearchSources(index, {
    synthetic: true, social, projection: () => projection, project: () => null, ownerIdentity: person,
    messaging: { room: noRooms, memberships: noRooms, eligibility: noRooms },
    discovery: () => ({ state: "visible", visibility: "public" }), canView: () => true,
  });
  const deliver = () => sources.socialEvent(repository.all().at(-1)!);
  const saveUnseen = (id: string, handle: string, displayName: string, bio = "", visibility: "public" | "followers" | "private" = "public") => {
    social.upsertProfile(person(id), { handle, displayName, bio, privacy: { visibility } });
  };
  return {
    repository, social, sources, hidden, deliver, saveUnseen,
    save(...input: Parameters<typeof saveUnseen>) { saveUnseen(...input); deliver(); },
    post(id: string, text: string) {
      social.publish(person(id), { kind: "ruff", text, visibility: "public", link: { kind: "asset", id: "synthetic-asset" } });
      deliver();
    },
    query: (text: string, id: string | null = "stranger") =>
      index.search(text, sources.audience(id === null ? null : person(id))),
  };
}

test("searching a handle lists its owner before copies", () => {
  const t = community();
  // The ids favour the copies, so the owner never leads by the last tie-break.
  t.save("a-copy", "cedar_wren_", "cedar_wren", "cedar_wren");
  t.save("b-copy", "the_cedar_wren", "@Cedar_Wren");
  t.save("z-owner", "Cedar_Wren", "Synthetic Juniper");
  for (const query of ["cedar_wren", "@cedar_wren", "CEDAR_WREN", "@Cedar_Wren", " \tcedar_wren\n"]) {
    assert.deepEqual(shown(t.query(query)),
      [["z-owner", "cedar_wren", 3], ["a-copy", "cedar_wren_", 2], ["b-copy", "the_cedar_wren", 2]], query);
  }
  // Each copy is the owner of its own handle.
  assert.deepEqual(exactOwners(t.query("@cedar_wren_")), ["a-copy"]);
  assert.deepEqual(exactOwners(t.query("the_cedar_wren")), ["b-copy"]);
  // A display name still finds its profile. It is words, as anybody can choose it.
  assert.deepEqual(shown(t.query("synthetic juniper")), [["z-owner", "cedar_wren", 2]]);

  // A source time cannot carry a copy over the owner.
  const dated = indexOf([
    row("a-copy", { title: "cedar_wren", handle: "cedar_wren_", observedAt: 9 }),
    row("z-owner", { title: "Juniper", handle: "cedar_wren", observedAt: 1 }),
  ]);
  assert.deepEqual(shown(dated.search("cedar_wren", viewer)), [["z-owner", "cedar_wren", 3], ["a-copy", "cedar_wren_", 2]]);
  assert.deepEqual(dated.search("cedar_wren", viewer, { facets: true }).facets?.textMatch, { 3: 1, 2: 1, 1: 0, 0: 0 });
});

test("only the whole handle is an exact match, never its words, a part or a look-alike", () => {
  const index = indexOf([row("owner", { title: "Juniper", handle: "kite_wren" })]);
  const match = (query: string) => index.search(query, viewer).items[0]?.components.textMatch;
  assert.equal(match("kite_wren"), 3);
  // The same words with other separators are another handle, or none.
  for (const query of ["kite wren", "kite_wren_", "_kite_wren", "kite__wren", "@@kite_wren", "kite_wren!", "kite", "wren", "wren_kite"]) {
    assert.equal(match(query), 2, query);
  }
  for (const query of ["kite_w", "@kit"]) assert.equal(match(query), 1, query);
  // The Kelvin sign and the full-width letter fold to "k", but they are no handle.
  for (const query of ["\u{212A}ite_wren", "\u{FF4B}ite_wren"]) assert.equal(match(query), 2, query);
  assert.equal(match("k\u{456}te_wren"), undefined);

  // The longest handle matches. One more character is no handle at all.
  const longest = indexOf([row("owner", { handle: "k".repeat(32) })]);
  assert.deepEqual(shown(longest.search("@" + "K".repeat(32), viewer)), [["owner", "k".repeat(32), 3]]);
  assert.equal(longest.search("k".repeat(33), viewer).total, 0);
});

test("a handle quoted in a bio is not an exact match", () => {
  const t = community();
  t.save("a-fan", "maple_fan", "Synthetic Fan", "cedar_wren");
  t.save("b-fan", "other_fan", "Synthetic Fan", "I follow @cedar_wren every day");
  t.post("a-fan", "cedar_wren");
  // Nobody owns the handle yet. A quotation does not claim it.
  const unowned = t.query("@cedar_wren");
  assert.equal(unowned.total, 3);
  assert.ok(unowned.items.every(item => item.components.textMatch === 2));
  t.save("z-owner", "cedar_wren", "Synthetic Juniper");
  const owned = t.query("@cedar_wren");
  assert.deepEqual(shown(owned).slice(0, 1), [["z-owner", "cedar_wren", 3]]);
  // The others keep the class and the order that they had without the owner.
  assert.deepEqual(owned.items.slice(1), unowned.items);
});

test("a private profile's handle is not returned to a stranger", () => {
  const t = community(), without = community();
  for (const side of [t, without]) {
    side.save("copy", "cedar_wren_", "cedar_wren", "I am cedar_wren");
    side.save("friend", "friend", "Synthetic Friend");
  }
  t.save("owner", "cedar_wren", "Synthetic Juniper", "Synthetic bio");
  t.social.follow(person("friend"), "owner", true);
  const queries = ["cedar_wren", "@Cedar_Wren", "cedar_wren_", "cedar", "ced", "juniper", "bio"];
  /** The viewer gets exactly the answers of a service that never had the owner. */
  const absent = (viewerId: string | null, state: string) => {
    for (const query of queries) {
      const result = t.query(query, viewerId);
      assert.deepEqual(result, without.query(query, viewerId), state + ": " + query);
      assert.ok(!result.items.some(item => item.handle === "cedar_wren"), state + ": " + query);
    }
  };
  assert.deepEqual(exactOwners(t.query("cedar_wren")), ["owner"]);
  // The index still holds the public row here, because no event has arrived.
  t.saveUnseen("owner", "cedar_wren", "Synthetic Juniper", "Synthetic bio", "private");
  for (const viewerId of ["stranger", "owner", null]) absent(viewerId, "private, stale index");
  t.deliver();
  for (const viewerId of ["stranger", "owner", null]) absent(viewerId, "private");

  // A followers-only handle is shown to a follower alone.
  t.save("owner", "cedar_wren", "Synthetic Juniper", "Synthetic bio", "followers");
  absent("stranger", "followers");
  assert.deepEqual(exactOwners(t.query("cedar_wren", "friend")), ["owner"]);
  t.social.preference(person("owner"), "friend", "block", true);
  absent("friend", "blocked");

  t.save("owner", "cedar_wren", "Synthetic Juniper", "Synthetic bio");
  assert.deepEqual(exactOwners(t.query("cedar_wren")), ["owner"]);
  t.hidden.add("profile:owner");
  absent("stranger", "moderated");
});

test("results that are not profiles have no handle", () => {
  const t = community();
  t.save("owner", "cedar_wren", "Synthetic Juniper");
  t.post("owner", "cedar_wren says hello");
  assert.deepEqual(t.query("cedar_wren").items.map(item => [item.kind, Object.hasOwn(item, "handle"), item.handle]),
    [["profile", true, "cedar_wren"], ["post", false, undefined]]);

  const others = SEARCH_KINDS.filter(kind => kind !== "profile");
  assert.equal(others.length, 4);
  const index = indexOf([row("owner", { title: "Juniper", handle: "cedar_wren" }),
    ...others.map(kind => row("other", { kind, title: "cedar_wren" }))]);
  const before = index.search("cedar_wren", viewer);
  assert.equal(before.total, 5);
  for (const item of before.items) assert.equal(Object.hasOwn(item, "handle"), item.kind === "profile", item.kind);
  // A host that gives another kind a handle is refused, whatever the handle is.
  for (const kind of others) {
    assert.throws(() => index.upsert(row("new", { kind, title: "cedar_wren", handle: "cedar_wren" })),
      { name: "RangeError", message: "invalid search document" }, kind);
  }
  assert.deepEqual(index.search("cedar_wren", viewer), before);
});

test("a handle stays behind dated tokens, projects and rooms with that exact name", () => {
  // Handles are free to take, so taking one must not outrank a token.
  const named = (["token", "project", "room"] as const).map((kind, i) => row(kind, { kind, title: "Cedar", observedAt: 9 - i }));
  const index = indexOf([...named, row("owner", { title: "Juniper", handle: "cedar" }), row("copy", { title: "Cedar", handle: "cedar_" })]);
  assert.deepEqual(shown(index.search("cedar", viewer)), [["token", undefined, 3], ["project", undefined, 3], ["room", undefined, 3],
    ["owner", "cedar", 3], ["copy", "cedar_", 2]]);
});

test("a handle equal to a visible verified name gets the similar name label", () => {
  const index = indexOf([
    row("verified", { kind: "project", title: "Cedar", verifiedProject: true }),
    row("squatter", { title: "Juniper", handle: "cedar" }), row("fan", { title: "Birch", handle: "fan", text: "cedar" }),
  ]);
  const labels = (audience: SearchAudience, query = "cedar") =>
    index.search(query, audience).items.map(item => [item.subjectId, item.label]);
  for (const query of ["cedar", "@Cedar"]) {
    assert.deepEqual(labels(viewer, query), [["verified", null], ["squatter", "similar name"], ["fan", null]], query);
  }
  // A project that the viewer may not see cannot show itself through the label.
  assert.deepEqual(labels({ viewerId: "viewer", canView: doc => doc.id !== "verified" }), [["squatter", null], ["fan", null]]);
});

test("a renamed or transferred handle follows its current owner", () => {
  const t = community();
  t.save("first", "cedar_wren", "Synthetic Juniper");
  const oldEvent = t.repository.all().at(-1)!;
  t.saveUnseen("first", "maple_wren", "Synthetic Juniper");
  // Before the event arrives, neither handle finds the stale row.
  for (const query of ["cedar_wren", "maple_wren"]) assert.equal(t.query(query).total, 0, query);
  t.deliver();
  t.save("second", "cedar_wren", "Synthetic Aspen");
  // A late event refreshes from the current profile and restores nothing.
  t.sources.socialEvent(oldEvent);
  assert.deepEqual(shown(t.query("cedar_wren")), [["second", "cedar_wren", 3]]);
  assert.deepEqual(shown(t.query("maple_wren")), [["first", "maple_wren", 3]]);
});

test("two visible claims to one handle leave no exact match", () => {
  const index = indexOf([row("first", { title: "Juniper", handle: "cedar" }), row("second", { title: "Aspen", handle: "cedar" })]);
  assert.deepEqual(shown(index.search("cedar", viewer)), [["first", "cedar", 2], ["second", "cedar", 2]]);
  // A claim that the viewer may not see changes nothing for that viewer.
  const partial: SearchAudience = { viewerId: "viewer", canView: doc => doc.id === "second" };
  assert.deepEqual(shown(index.search("cedar", partial)), [["second", "cedar", 3]]);
  // The next update of the first profile settles it. Its old term is gone.
  index.upsert(row("first", { title: "Juniper", handle: "maple" }));
  assert.deepEqual(shown(index.search("cedar", viewer)), [["second", "cedar", 3]]);
  index.remove("profile", "second");
  assert.equal(index.search("cedar", viewer).total, 0);
});

test("a malformed handle is refused and withdraws the earlier row", () => {
  const good = row("owner", { title: "Juniper", handle: "cedar" });
  for (const handle of ["", "Cedar", "cedar wren", "cedar-wren", "@cedar", "cedar\n", "c\u{435}dar", "c".repeat(33), null, 7, ["cedar"]]) {
    const index = indexOf([good]);
    assert.equal(index.search("cedar", viewer).total, 1);
    assert.throws(() => index.upsert({ ...good, handle } as unknown as SearchDocument),
      { name: "RangeError", message: "invalid search document" }, JSON.stringify(handle));
    for (const query of ["cedar", "juniper"]) assert.equal(index.search(query, viewer).total, 0, JSON.stringify(handle));
  }
  // The checked value is the stored value, because the field is read one time.
  let reads = 0;
  const index = indexOf([Object.defineProperty({ ...good }, "handle", { enumerable: true, get: () => reads++ === 0 ? "cedar" : "maple" })]);
  assert.equal(reads, 1);
  const hit: SearchHit | undefined = index.search("cedar", viewer).items[0];
  assert.deepEqual([hit?.handle, hit?.components.textMatch], ["cedar", 3]);
});

test("a profile row without a handle claims none and keeps its name match", () => {
  const index = indexOf([row("person", { title: "Cedar" })]);
  const hit = index.search("cedar", viewer).items[0]!;
  assert.equal(Object.hasOwn(hit, "handle"), false);
  assert.equal(hit.components.textMatch, 3);
});
