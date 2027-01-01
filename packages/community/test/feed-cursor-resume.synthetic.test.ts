/** Synthetic data only. A cursor names the last post of a page. That post can leave the feed
 * before the next read. It is hidden, held or made private, or its author is muted,
 * blocked or no longer followed. The next page still starts right behind it, and nobody can
 * tell from the page that the post has gone. Every expectation comes from rows kept here. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { encodeCursor } from "@bark/api";
import { InMemoryCommunityRepository } from "../src/repository.js";
import { SocialInputError, SocialService, socialFeedScope, type SocialOptions } from "../src/social.js";
import type { Post, SocialFeedKind, SocialLink, SocialRecord, SocialTarget, SocialVisibility, Visibility } from "../src/social-types.js";
import type { CommunityIdentity } from "../src/types.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

const clock = () => f.now;
const [author, second, viewer, other] = ["author", "second", "viewer", "other"].map(name => f.actor("synthetic-" + name)) as
  [CommunityIdentity, CommunityIdentity, CommunityIdentity, CommunityIdentity];
const people = [author, second, viewer, other];
const asset: SocialLink = { kind: "asset", id: "synthetic-asset" }, elsewhere: SocialLink = { kind: "asset", id: "synthetic-elsewhere" };
/** This synthetic policy holds a post that has three mentions. */
const abuse = { synthetic: true, windowSeconds: 60, duplicateWindowSeconds: 60, massMentionMin: 3, addressEdgeLength: 5, shortenerHosts: ["short.example.test"],
  protectedHosts: ["trusted.example.test"], roomMax: 10, newAccountSeconds: 120, newAccountMax: 4, slowModeSeconds: 2 } as const;
const raid = "synthetic @one @two @three";

type Feed = readonly [kind: SocialFeedKind, targetId: string | undefined];
const home: Feed = ["home", undefined], onAsset: Feed = ["asset", asset.id], byAuthor: Feed = ["profile", author.principalId];
const ids = (posts: readonly { readonly id: string }[]) => posts.map(post => post.id);
const cursorOf = (who: CommunityIdentity, [kind, targetId]: Feed, id: string) => encodeCursor(id, socialFeedScope(who.principalId, kind, targetId));

/** A service with a moderation port that a test can change, and that notes each post it is asked about. */
function open(options: SocialOptions = { abuse }, make: (options: SocialOptions) => SocialService = given => SocialService.memory(clock, given)) {
  const hidden = new Set<string>(), removed = new Set<string>(), asked = new Set<string>();
  const moderation: SocialVisibility = {
    isHidden: ({ id }: SocialTarget) => { asked.add(id); return hidden.has(id); },
    isRemovedFromListings: ({ id }: SocialTarget) => { asked.add(id); return removed.has(id); },
    labels: ({ id }: SocialTarget) => { asked.add(id); return []; },
  };
  const service = make({ ...options, moderation });
  for (const [i, person] of people.entries()) {
    service.upsertProfile(person, { handle: "synthetic_" + i, displayName: "Synthetic", bio: "", privacy: { visibility: "public" } });
  }
  return { service, hidden, removed, asked, moderation };
}
type World = ReturnType<typeof open>;
let made = 0;
function publish(service: SocialService, by: CommunityIdentity, visibility: Visibility = "public", link = asset, text = "synthetic " + made++): Post {
  return service.publish(by, { kind: "ruff", text, link, visibility });
}
function befriend(service: SocialService, one: CommunityIdentity, two: CommunityIdentity): void {
  service.friendship(one, two.principalId, "request");
  service.friendship(two, one.principalId, "accept");
}

/** Every way in which a shown post can leave the feed. `whole`: all posts of its author leave too. */
const departures: readonly { name: string; whole: boolean; visibility?: Visibility; feeds?: readonly Feed[]; change(world: World, post: Post): void }[] = [
  { name: "author muted", whole: true, change: ({ service }, post) => service.preference(viewer, post.authorId, "mute", true) },
  { name: "author blocked", whole: true, change: ({ service }, post) => service.preference(viewer, post.authorId, "block", true) },
  { name: "blocked by the author", whole: true, change: ({ service }) => service.preference(author, viewer.principalId, "block", true) },
  { name: "author unfollowed", whole: true, feeds: [home], change: ({ service }, post) => service.follow(viewer, post.authorId, false) },
  { name: "unfollowed behind a post for followers", whole: false, visibility: "followers", feeds: [onAsset, byAuthor],
    change: ({ service }, post) => service.follow(viewer, post.authorId, false) },
  { name: "friendship ended", whole: false, visibility: "friends", change: ({ service }, post) => { service.friendship(viewer, post.authorId, "revoke"); } },
  { name: "friendship ended and asked for again", whole: false, visibility: "friends", change: ({ service }, post) => {
    service.friendship(author, viewer.principalId, "revoke");
    service.friendship(viewer, post.authorId, "request");
  } },
  { name: "post hidden", whole: false, change: ({ hidden }, post) => { hidden.add(post.id); } },
  { name: "author hidden", whole: true, change: ({ hidden }, post) => { hidden.add(post.authorId); } },
  { name: "post removed from listings", whole: false, change: ({ removed }, post) => { removed.add(post.id); } },
  { name: "author removed from listings", whole: true, change: ({ removed }, post) => { removed.add(post.authorId); } },
  { name: "post made private", whole: false, change: ({ service }, post) => { service.edit(author, post.id, { text: "synthetic withdrawn", visibility: "private" }); } },
  { name: "post made private twice over", whole: false, change: ({ service }, post) => {
    for (const visibility of ["followers", "private", "private"] as const) service.edit(author, post.id, { text: "synthetic withdrawn", visibility });
  } },
  { name: "post narrowed to friends", whole: false, change: ({ service }, post) => {
    service.friendship(viewer, post.authorId, "revoke");
    service.edit(author, post.id, { text: "synthetic narrowed", visibility: "friends" });
  } },
  { name: "edit held for review", whole: false, change: ({ service }, post) => {
    service.edit(author, post.id, { text: raid });
    assert.deepEqual(service.ownAbuseHolds(author).map(hold => hold.postId), [post.id]);
  } },
];

test("no way of leaving the feed between two pages makes a post repeat or go missing", () => {
  for (const { name, whole, visibility = "public", feeds = [home, onAsset, byAuthor], change } of departures) {
    for (const feed of feeds) for (const limit of [1, 2, 3]) for (const newer of [false, true]) {
      const world = open(), { service } = world, where = `${name}: ${feed[0]}, limit ${limit}, ${newer ? "with" : "without"} a newer post`;
      for (const person of [author, second]) { service.follow(viewer, person.principalId, true); befriend(service, viewer, person); }
      // n[0] is the newest post. A profile feed has one author, the other feeds have two.
      // Every full page ends at a post by the author who is acted on.
      const mixed = feed !== byAuthor, acted = (place: number) => !mixed || (limit === 1 ? place % 2 === 0 : place % limit === limit - 1);
      const n = Array.from({ length: 11 }, (_, i) => 10 - i).map(place => acted(place) ?
        publish(service, author, place === limit - 1 ? visibility : "public") : publish(service, second)).reverse();
      const read = (cursor?: string) => service.feed(viewer, ...feed, { limit, ...(cursor === undefined ? {} : { cursor }) });

      const first = read(), last = first.items.at(-1)!;
      assert.deepEqual(ids(first.items), ids(n.slice(0, limit)), where);
      assert.deepEqual([last.id, last.authorId, last.visibility], [n[limit - 1]!.id, author.principalId, visibility], where);
      change(world, last);
      if (newer) publish(service, second);
      assert.equal(ids(service.feed(viewer, ...feed, { limit: 50 }).items).includes(last.id), false, where + ": the post has left the feed");

      const rest = ids(n.slice(limit).filter(post => !(whole && post.authorId === author.principalId))), seen: string[] = [];
      for (let cursor = first.nextCursor; cursor !== undefined;) {
        const page = read(cursor);
        assert.deepEqual(ids(page.items), rest.slice(seen.length, seen.length + limit), where);
        seen.push(...ids(page.items));
        assert.equal(page.nextCursor, seen.length < rest.length ? cursorOf(viewer, feed, seen.at(-1)!) : undefined, where);
        cursor = page.nextCursor;
      }
      assert.deepEqual(seen, rest, where);
      assert.equal(rest.length > 0, mixed || !whole, where + ": there is something left to page through");
    }
  }
});

test("the next page is the same, byte for byte, before and after the post of its cursor leaves the feed", () => {
  for (const { name, whole, visibility = "public", feeds = [home, onAsset, byAuthor], change } of departures) for (const feed of feeds) {
    const world = open(), { service, asked } = world;
    for (const person of [author, second]) { service.follow(viewer, person.principalId, true); befriend(service, viewer, person); }
    // Nothing else may come or go. So where all posts of the author leave, the others are by someone else.
    const rest = whole ? second : author;
    const older = [publish(service, rest), publish(service, rest), publish(service, rest)], post = publish(service, author, visibility);
    publish(service, rest);
    const next = (limit: number) => JSON.stringify(service.feed(viewer, ...feed, { limit, cursor: cursorOf(viewer, feed, post.id) }));
    const before = [1, 2, 3, 50].map(next);
    assert.deepEqual(ids((JSON.parse(before[3]!) as { items: Post[] }).items), feed === byAuthor && whole ? [] : ids(older).reverse(), name);
    change(world, post);
    asked.clear();
    assert.deepEqual([1, 2, 3, 50].map(next), before, `${name}: ${feed[0]}`);
    // Moderation is never asked about that post, so neither its answer nor a failed answer can show.
    assert.equal(asked.has(post.id), false, name);
    assert.equal(before.join().includes(post.id), false, name);
  }
});

test("a moderation answer that fails for the post of a cursor does not show in the page behind it", () => {
  const repo = new InMemoryCommunityRepository<SocialRecord>(() => new Date(f.now * 1000).toISOString());
  const setup = open({}, options => new SocialService(repo, clock, options)).service;
  const [oldest, middle, newest] = [publish(setup, author), publish(setup, author), publish(setup, author)];
  const broken = new SocialService(repo, clock, { moderation: { isHidden: ({ id }) => {
    if (id === newest.id) throw new Error("synthetic answer unavailable");
    return false;
  } } });
  assert.throws(() => broken.feed(viewer, "asset", asset.id), /answer unavailable/);
  assert.deepEqual(broken.feed(viewer, "asset", asset.id, { cursor: cursorOf(viewer, onAsset, newest.id) }), { items: [middle, oldest] });
});

test("a cursor for a post that this feed never gave this viewer restarts like an unknown id", () => {
  const { service, hidden } = open();
  service.follow(viewer, second.principalId, true);
  const earliest = publish(service, author), old = publish(service, second);
  const project = publish(service, second, "public", { kind: "project", id: asset.id });
  const foreign = publish(service, second, "public", elsewhere);
  const restricted = [
    { name: "always private", post: publish(service, author, "private") },
    { name: "for followers, and the viewer never followed", post: publish(service, author, "followers") },
    { name: "for friends, without any request", post: publish(service, other, "friends") },
    { name: "for friends, and only asked", post: publish(service, author, "friends") },
    { name: "held since it was published", post: publish(service, author, "public", asset, raid) },
  ];
  const narrowed = publish(service, author, "private");
  for (const visibility of ["followers", "friends", "private"] as const) service.edit(author, narrowed.id, { text: "synthetic narrowed", visibility });
  restricted.push({ name: "never open to the viewer in four revisions", post: narrowed });
  // Each feed shows a post before and after the restricted ones. A resumed page then differs from a restarted one.
  const own = publish(service, viewer, "private"), late = publish(service, author), recent = publish(service, second);
  assert.equal(service.ownAbuseHolds(author).length, 1);

  const first = (feed: Feed) => service.feed(viewer, ...feed, { limit: 1 });
  const check = (name: string, feed: Feed, id: string) =>
    assert.deepEqual(service.feed(viewer, ...feed, { limit: 1, cursor: cursorOf(viewer, feed, id) }), first(feed), `${name}: ${feed[0]}`);
  // One's own request for friendship opens nothing: not while it waits, and not once it is withdrawn.
  for (const action of ["request", "revoke", "request"] as const) {
    service.friendship(viewer, author.principalId, action);
    for (const feed of [onAsset, byAuthor, home]) {
      for (const { name, post } of restricted) check(`${name}, after ${action}`, feed, post.id);
      check("unknown", feed, "synthetic-missing");
    }
  }
  assert.deepEqual(ids(first(onAsset).items), [recent.id]);
  // A post of another feed: another asset, a project with the asset's id, another author, or one never followed.
  check("another asset", onAsset, foreign.id);
  check("a project with the same id", onAsset, project.id);
  check("another author", byAuthor, old.id);
  check("never followed", home, late.id);
  check("one's own post is not in the home feed", home, own.id);
  // The same ids do resume in their own feeds. Hiding a post changes none of these answers.
  const resumes = (feed: Feed, id: string, expected: readonly Post[]) =>
    assert.deepEqual(ids(service.feed(viewer, ...feed, { cursor: cursorOf(viewer, feed, id) }).items), ids(expected));
  for (let round = 0; round < 2; round++) {
    resumes(["asset", elsewhere.id], foreign.id, []);
    resumes(onAsset, own.id, [old, earliest]);
    resumes(byAuthor, late.id, [earliest]);
    resumes(home, recent.id, [foreign, project, old]);
    for (const { name, post } of restricted) check(name, onAsset, post.id);
    for (const post of [own, late, ...restricted.map(row => row.post)]) hidden.add(post.id);
  }
});

test("a cursor of another feed or viewer is refused, and a malformed one too, whether or not its post is still shown", () => {
  const { service, hidden } = open();
  service.follow(viewer, author.principalId, true);
  publish(service, author);
  const post = publish(service, author);
  for (let round = 0; round < 2; round++) {
    for (const cursor of ["", "!", cursorOf(other, onAsset, post.id), cursorOf(viewer, home, post.id), cursorOf(viewer, byAuthor, post.id),
      cursorOf(viewer, ["asset", elsewhere.id], post.id), encodeCursor(post.id)]) {
      assert.throws(() => service.feed(viewer, ...onAsset, { cursor }), SocialInputError);
    }
    hidden.add(post.id);
  }
});

test("a walk goes on behind a withdrawn post after the file journal is reopened", () => {
  const dir = mkdtempSync(join(tmpdir(), "feed-cursor.synthetic."));
  try {
    const path = join(dir, "domain.synthetic.jsonl"), world = open({}, options => SocialService.file(path, clock, options));
    const { service, moderation } = world;
    befriend(service, viewer, author);
    const n = Array.from({ length: 5 }, () => publish(service, author, "friends")).reverse();
    const first = service.feed(viewer, ...onAsset, { limit: 2 });
    service.edit(author, n[1]!.id, { text: "synthetic withdrawn", visibility: "private" });
    service.friendship(author, viewer.principalId, "revoke");
    service.friendship(viewer, author.principalId, "request");
    service.friendship(author, viewer.principalId, "accept");
    for (const reader of [service, SocialService.file(path, clock, { moderation })]) {
      assert.deepEqual(reader.feed(viewer, ...onAsset, { limit: 2, cursor: first.nextCursor }),
        { items: [n[2], n[3]], nextCursor: cursorOf(viewer, onAsset, n[3]!.id) });
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("400 random walks with changes between pages: 0 repeats, 0 skips, no withheld post", () => {
  const count = { walks: 0, pages: 0, shown: 0, repeats: 0, skips: 0, left: 0 };
  const causes = new Map<string, number>();
  for (let seed = 1; seed <= 20; seed++) {
    let x = seed * 7919;
    const random = (n: number) => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return (x >>> 12) % n; };
    const pick = <T>(rows: readonly T[]): T => rows[random(rows.length)]!;
    const { service, hidden, removed } = open();
    // The model is plain rows, newest last, and the relations now in force. Nothing is read back from the service.
    const rows: { id: string; by: CommunityIdentity; link: SocialLink; visibility: Visibility; held: boolean }[] = [];
    const relations = new Set<string>();
    const key = (kind: string, from: CommunityIdentity, to: CommunityIdentity) => [kind, from.principalId, to.principalId].join(" ");
    const has = (kind: string, from: CommunityIdentity, to: CommunityIdentity) => relations.has(key(kind, from, to));
    const friends = (one: CommunityIdentity, two: CommunityIdentity) => has("friend", one, two) || has("friend", two, one);
    type Row = typeof rows[number];
    /** Why the feed does not show this post to this person, or null when it does. */
    const withheld = (row: Row, who: CommunityIdentity, [kind, targetId]: Feed): string | null => {
      if (kind === "profile" ? row.by.principalId !== targetId : kind === "asset" && row.link.id !== targetId) return "another feed";
      if (kind === "home" && !has("follow", who, row.by)) return "not followed";
      if (has("mute", who, row.by)) return "muted";
      if (has("block", who, row.by) || has("block", row.by, who)) return "blocked";
      if (row.held) return "held";
      if (hidden.has(row.id) || hidden.has(row.by.principalId)) return "hidden";
      if (removed.has(row.id) || removed.has(row.by.principalId)) return "removed";
      if (row.by === who || row.visibility === "public" || (row.visibility === "followers" && has("follow", who, row.by)) ||
        (row.visibility === "friends" && friends(who, row.by))) return null;
      return row.visibility;
    };
    const add = () => {
      const row = { by: pick(people), link: pick([asset, asset, elsewhere]), visibility: pick(["public", "public", "followers", "friends", "private"] as const), held: false };
      rows.push({ id: publish(service, row.by, row.visibility, row.link).id, ...row });
    };
    const relate = (kind: "follow" | "mute" | "block", from: CommunityIdentity, to: CommunityIdentity, on: boolean) => {
      if (kind !== "follow") service.preference(from, to.principalId, kind, on);
      else if (!on || !(has("block", from, to) || has("block", to, from))) service.follow(from, to.principalId, on);
      else return;
      if (on) relations.add(key(kind, from, to)); else relations.delete(key(kind, from, to));
    };
    const friend = (one: CommunityIdentity, two: CommunityIdentity) => {
      if (friends(one, two)) {
        service.friendship(one, two.principalId, "revoke");
        relations.delete(key("friend", one, two)); relations.delete(key("friend", two, one));
      } else if (!has("block", one, two) && !has("block", two, one)) { befriend(service, one, two); relations.add(key("friend", one, two)); }
    };
    /** One change. Most of them act on the post that the reader has just stopped at. */
    const change = (who: CommunityIdentity, at: Row) => {
      const row = random(4) ? at : pick(rows), target = random(4) ? row.id : row.by.principalId, move = random(10);
      if (move === 0) add();
      else if (move === 1) { if (!hidden.delete(target)) hidden.add(target); }
      else if (move === 2) { if (!removed.delete(target)) removed.add(target); }
      else if (move === 3 && !row.held && random(3) === 0) { service.edit(row.by, row.id, { text: raid }); row.held = true; }
      else if (move <= 5) {
        if (row.held) return;
        row.visibility = pick(["public", "followers", "friends", "private"] as const);
        service.edit(row.by, row.id, { text: "synthetic " + made++, visibility: row.visibility });
      } else if (row.by === who) return;
      else if (move === 6) friend(who, row.by);
      else if (move === 7 && random(2)) relate("block", row.by, who, !has("block", row.by, who));
      else { const kind = pick(["follow", "mute", "block"] as const); relate(kind, who, row.by, !has(kind, who, row.by)); }
    };
    for (const one of people) for (const two of people) if (one !== two && random(4)) relate("follow", one, two, true);
    for (const [one, two] of [[author, viewer], [second, other], [viewer, second]] as const) friend(one, two);
    while (rows.length < 16) add();

    for (let walk = 0; walk < 20; walk++) {
      // Lift what piled up in earlier walks. Each walk then has a full feed to go through.
      hidden.clear(); removed.clear();
      for (const held of [...relations]) {
        const [kind, from, to] = held.split(" ") as [string, string, string], person = (id: string) => people.find(p => p.principalId === id)!;
        if (kind === "mute" || kind === "block") relate(kind, person(from), person(to), false);
      }
      for (let i = 0; i < 2; i++) add();
      const who = pick(people), feed: Feed = pick([home, onAsset, ["profile", pick(people).principalId]] as const);
      const start = rows.filter(row => withheld(row, who, feed) === null), steady = new Set(start.map(row => row.id)), seen: string[] = [];
      let cursor: string | undefined, at = rows.length;
      do {
        const limit = pick([1, 1, 2, 3]), page = service.feed(who, ...feed, { limit, ...(cursor === undefined ? {} : { cursor }) });
        const where = `seed ${seed} walk ${walk} page ${count.pages}: ${who.principalId} ${feed.join(" ")} limit ${limit}`;
        for (const post of page.items) {
          if (seen.includes(post.id)) count.repeats++;
          assert.equal(withheld(rows.find(row => row.id === post.id)!, who, feed), null, where + ": a withheld post is on the page");
        }
        seen.push(...ids(page.items));
        // Exactly the shown posts behind the last one, in order. A next page exists only if more are left.
        const rest = rows.slice(0, at).reverse().filter(row => withheld(row, who, feed) === null);
        for (const row of rows) if (withheld(row, who, feed) !== null) steady.delete(row.id);
        if (page.nextCursor === undefined) count.skips += [...steady].filter(id => !seen.includes(id)).length;
        assert.deepEqual([count.repeats, count.skips], [0, 0], where);
        assert.deepEqual(ids(page.items), ids(rest.slice(0, limit)), where);
        assert.equal(page.nextCursor, rest.length > limit ? cursorOf(who, feed, page.items.at(-1)!.id) : undefined, where);
        count.pages++; count.shown += page.items.length;
        cursor = page.nextCursor;
        if (cursor !== undefined) {
          const last = rows.find(row => row.id === seen.at(-1))!;
          at = rows.indexOf(last);
          for (let i = random(4); i > 0; i--) change(who, last);
          const cause = withheld(last, who, feed);
          if (cause !== null) { count.left++; causes.set(cause, (causes.get(cause) ?? 0) + 1); }
        }
      } while (cursor !== undefined);
      count.walks++;
    }
  }
  // Every cause took the post of a cursor away several times, so the zeros above mean something.
  const expected = ["blocked", "followers", "friends", "held", "hidden", "muted", "not followed", "private", "removed"];
  assert.deepEqual([...causes.keys()].sort(), expected);
  assert.ok([...causes.values()].every(times => times >= 5), JSON.stringify([...causes]));
  assert.ok(count.pages > 1000 && count.shown > 1500 && count.left > 300, JSON.stringify(count));
  assert.deepEqual([count.walks, count.repeats, count.skips], [400, 0, 0]);
});
