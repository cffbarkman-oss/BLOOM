import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { SocialService, SocialConflictError, SocialDeniedError, SocialInputError, socialFeedScope } from "../src/social.js";
import { FileCommunityRepository, InMemoryCommunityRepository } from "../src/repository.js";
import { encodeCursor } from "@bark/api";
import type { ProfileInput, SocialEditInput, SocialPostInput, SocialRecord, Visibility } from "../src/social-types.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

const author = f.actor("synthetic-author");
const follower = f.actor("synthetic-follower");
const friend = f.actor("synthetic-friend");
const pending = f.actor("synthetic-pending");
const stranger = f.actor("synthetic-stranger");
const reverseFollower = f.actor("synthetic-reverse-follower");
const actors = [author, follower, friend, pending, stranger, reverseFollower] as const;
const link = { kind: "asset", id: "synthetic-asset" } as const;
const profileInput = (handle: string, visibility?: Visibility): ProfileInput => ({
  handle, displayName: handle, bio: "synthetic",
  ...(visibility === undefined ? {} : { privacy: { visibility } }),
});

function setup() {
  let now = f.now;
  const social = SocialService.memory(() => now);
  const profiles = actors.map((actor, i) => social.upsertProfile(actor, profileInput("synthetic_" + i)));
  return { social, profiles, tick: () => now++ };
}

function relationSetup(social: SocialService) {
  social.follow(follower, author.principalId, true);
  social.follow(author, reverseFollower.principalId, true);
  social.friendship(author, pending.principalId, "request");
  social.friendship(author, friend.principalId, "request");
  social.friendship(friend, author.principalId, "accept");
}

test("social profiles and posts default private; transcription and translation are independent explicit opt-ins", () => {
  const { social, profiles } = setup();
  assert.deepEqual(profiles[0]?.privacy, { visibility: "private", allowTranscription: false, allowTranslation: false });
  assert.equal(social.profile(stranger, author.principalId), null);
  assert.deepEqual(social.profile(author, author.principalId), profiles[0]);
  const post = social.publish(author, { kind: "ruff", text: "synthetic private post", link });
  assert.equal(post.visibility, "private");
  assert.equal(social.post(stranger, post.id), null);
  assert.deepEqual(social.post(author, post.id), post);
  const optIn = social.upsertProfile(author, { ...profileInput("synthetic_0"), privacy: { allowTranslation: true } });
  assert.deepEqual(optIn.privacy, { visibility: "private", allowTranscription: false, allowTranslation: true });
  assert.deepEqual(social.upsertProfile(author, profileInput("synthetic_0", "public")).privacy,
    { visibility: "public", allowTranscription: false, allowTranslation: true });
  assert.equal(social.post(stranger, post.id), null); // public profile does not widen an old post
  assert.deepEqual(social.profile(stranger, author.principalId)?.privacy, { visibility: "public" });
  const revoke = social.upsertProfile(author, { ...profileInput("synthetic_0"), privacy: { allowTranslation: false } });
  assert.equal(revoke.privacy.allowTranslation, false);
});

test("profile and post relation × visibility matrix also holds on profile and asset feeds", () => {
  const { social } = setup();
  relationSetup(social);
  // Rows are owner, directed follower, accepted friend (not a follower),
  // pending invitee, stranger, and reverse-only followed user.
  const matrix: readonly [Visibility, readonly boolean[]][] = [
    ["public", [true, true, true, true, true, true]],
    ["followers", [true, true, false, false, false, false]],
    ["friends", [true, false, true, false, false, false]],
    ["private", [true, false, false, false, false, false]],
  ];
  for (const [visibility, expected] of matrix) {
    const profile = social.upsertProfile(author, profileInput("synthetic_0", visibility));
    const post = social.publish(author, { kind: "thesis", text: "synthetic price prediction", link, visibility });
    for (const [index, viewer] of actors.entries()) {
      assert.deepEqual(social.profile(viewer, author.principalId), expected[index] ? index === 0 ? profile : { ...profile, privacy: { visibility } } : null, visibility + " profile " + viewer.principalId);
      assert.deepEqual(social.post(viewer, post.id), expected[index] ? post : null, visibility + " post " + viewer.principalId);
      assert.equal(social.feed(viewer, "asset", link.id).items.some(item => item.id === post.id), expected[index], visibility + " asset feed");
      assert.equal(social.feed(viewer, "profile", author.principalId).items.some(item => item.id === post.id), expected[index], visibility + " profile feed");
      assert.equal(social.feed(viewer, "home").items.some(item => item.id === post.id), index === 1 && expected[index], visibility + " home feed");
    }
  }
  // Public post is an independent choice, revealing no private profile fields.
  const publicPost = social.publish(author, { kind: "ruff", text: "public statement", link, visibility: "public" });
  assert.equal(social.profile(stranger, author.principalId), null);
  assert.deepEqual(social.post(stranger, publicPost.id), publicPost);
  assert.equal("handle" in publicPost, false);
});

test("wallet display is per-wallet opt-in, revocable, never proof of address ownership", () => {
  const { social } = setup();
  social.setWallet(author, "synthetic-wallet-private", false);
  social.setWallet(author, "synthetic-wallet-opted-in", true);
  const p = social.upsertProfile(author, profileInput("synthetic_0", "public"));
  const expected = [{ walletId: "synthetic-wallet-opted-in", association: "user-statement" }];
  assert.deepEqual(p.wallets, expected);
  assert.deepEqual(social.profile(author, author.principalId)?.wallets, expected);
  assert.deepEqual(social.profile(stranger, author.principalId)?.wallets, expected);
  social.setWallet(stranger, "synthetic-wallet-opted-in", false);
  assert.deepEqual(social.profile(stranger, author.principalId)?.wallets, expected);
  social.setWallet(author, "synthetic-wallet-opted-in", false);
  assert.deepEqual(social.profile(stranger, author.principalId)?.wallets, []);
  assert.ok(!JSON.stringify(social.profile(author, author.principalId)).includes("synthetic-wallet-private"));
  social.setWallet(author, "synthetic-wallet-private", true);
  social.upsertProfile(author, profileInput("synthetic_0", "private"));
  assert.equal(social.profile(stranger, author.principalId), null);
});

test("friendship acceptance is recipient-only, mutual after acceptance, and revoked by either participant", () => {
  const { social } = setup();
  const friendsOnly = social.publish(author, { kind: "ruff", text: "friends only", link, visibility: "friends" });
  const request = social.friendship(author, friend.principalId, "request");
  assert.equal(request.state, "pending");
  assert.deepEqual(social.friendship(author, friend.principalId, "request"), request);
  assert.deepEqual(social.ownRelations(friend).friendships, [request]);
  assert.deepEqual(social.ownRelations(stranger).friendships, []);
  assert.equal(social.post(friend, friendsOnly.id), null);
  assert.throws(() => social.friendship(author, friend.principalId, "accept"), SocialDeniedError);
  assert.throws(() => social.friendship(friend, author.principalId, "request"), SocialConflictError);
  assert.throws(() => social.friendship(stranger, friend.principalId, "accept"), SocialConflictError);
  const accept = social.friendship(friend, author.principalId, "accept");
  assert.equal(accept.state, "accepted");
  assert.deepEqual(social.friendship(friend, author.principalId, "accept"), accept);
  assert.deepEqual(social.ownRelations(author).following, []); // friends and follows are distinct
  const other = social.publish(friend, { kind: "ruff", text: "mutual friends", link, visibility: "friends" });
  assert.deepEqual(social.post(friend, friendsOnly.id), friendsOnly);
  assert.deepEqual(social.post(author, other.id), other);
  assert.equal(social.friendship(author, friend.principalId, "revoke").state, "revoked");
  assert.equal(social.post(friend, friendsOnly.id), null);
  assert.equal(social.post(author, other.id), null);
  assert.deepEqual(social.ownRelations(author).friendships, []);
  assert.equal(social.friendship(friend, author.principalId, "request").state, "pending");
  assert.equal(social.friendship(author, friend.principalId, "accept").state, "accepted");
});

test("block is bilateral and mute viewer-specific in direct and pull reads without changing unrelated relations", () => {
  const { social } = setup();
  relationSetup(social);
  social.upsertProfile(author, profileInput("synthetic_0", "public"));
  social.upsertProfile(friend, profileInput("synthetic_2", "public"));
  const post = social.publish(author, { kind: "ruff", text: "public statement", link, visibility: "public" });
  const other = social.publish(friend, { kind: "ruff", text: "another public statement", link, visibility: "public" });

  social.preference(follower, author.principalId, "mute", true);
  assert.equal(social.post(follower, post.id), null);
  assert.equal(social.profile(follower, author.principalId), null);
  assert.deepEqual(social.feed(follower, "home").items, []);
  assert.deepEqual(social.post(friend, post.id), post);
  assert.deepEqual(social.ownRelations(follower).following.map(f => f.targetId), [author.principalId]);
  assert.deepEqual(social.ownRelations(follower).muted, [author.principalId]);
  assert.deepEqual(social.ownRelations(author).muted, []);
  social.preference(follower, author.principalId, "mute", false);
  assert.deepEqual(social.feed(follower, "home").items, [post]);
  social.preference(author, friend.principalId, "block", true);
  assert.equal(social.post(friend, post.id), null);
  assert.equal(social.post(author, other.id), null);
  assert.equal(social.profile(author, friend.principalId), null);
  assert.equal(social.profile(friend, author.principalId), null);
  assert.deepEqual(social.feed(friend, "asset", link.id).items, [other]);
  assert.deepEqual(social.feed(author, "profile", friend.principalId).items, []);
  assert.deepEqual(social.ownRelations(friend).friendships, []);
  assert.deepEqual(social.ownRelations(author).blocked, [friend.principalId]);
  assert.deepEqual(social.ownRelations(friend).blocked, []);
  assert.throws(() => social.follow(friend, author.principalId, true), SocialDeniedError);
  assert.throws(() => social.friendship(friend, author.principalId, "request"), SocialDeniedError);
  assert.deepEqual(social.post(stranger, other.id), other);
  assert.deepEqual(social.post(stranger, post.id), post);
  social.preference(author, friend.principalId, "block", false);
  assert.deepEqual(social.post(friend, post.id), post);
  assert.deepEqual(social.ownRelations(friend).friendships.map(x => x.state), ["accepted"]);
});

test("post edits retain an append-only owner history and never imply verification, including evidence references", () => {
  const { social, tick } = setup();
  const post = social.publish(author, { kind: "thesis", text: "Price target: synthetic estimate", link,
    evidenceReferences: ["synthetic-evidence"], visibility: "public" });
  assert.equal(post.statement, "author-opinion");
  assert.deepEqual(post.verification, { state: "unknown" });
  assert.equal(post.endorsement, "not-implied");
  assert.throws(() => social.edit(stranger, post.id, { text: "not mine" }), SocialDeniedError);
  assert.throws(() => social.ownHistory(stranger, post.id), SocialDeniedError);
  tick();
  const edited = social.edit(author, post.id, { text: "corrected thesis", visibility: "private", evidenceReferences: ["synthetic-correction"] });
  assert.equal(edited.id, post.id);
  assert.equal(edited.createdAt, post.createdAt);
  assert.equal(edited.updatedAt, post.updatedAt + 1);
  assert.equal(edited.revision, 2);
  assert.deepEqual(edited.evidenceReferences, ["synthetic-correction"]);
  assert.deepEqual(social.ownHistory(author, post.id), [post, edited]);
  assert.equal(social.post(stranger, post.id), null);
  assert.deepEqual(social.feed(stranger, "asset", link.id).items, []);
  assert.deepEqual(social.currentPost(post.id), edited);
  assert.equal(social.ownerOf({ kind: "post", id: post.id }), author.principalId);
  assert.throws(() => social.edit(author, post.id, { text: "forged", verification: { state: "observed" } } as unknown as SocialEditInput), SocialInputError);
  assert.throws(() => social.publish(author, { kind: "thesis", text: "forged", link, verified: true } as unknown as SocialPostInput), SocialInputError);
  assert.deepEqual(social.currentPost(post.id), edited);
});

test("feed pagination is viewer/list scoped, stable under appends and edits, goes on behind a withdrawn post and restarts for an unknown one", () => {
  const { social } = setup();
  social.follow(follower, author.principalId, true);
  const publish = (text: string) => social.publish(author, { kind: "ruff", text, link, visibility: "public" });
  const oldest = publish("oldest"), middle = publish("middle"), newest = publish("newest");
  social.publish(author, { kind: "ruff", text: "project same string id", link: { kind: "project", id: link.id }, visibility: "public" });
  const page = social.feed(follower, "asset", link.id, { limit: 1 });
  assert.deepEqual(page.items, [newest]);
  assert.ok(page.nextCursor);
  const recent = publish("recent");
  const editedMiddle = social.edit(author, middle.id, { text: "new text same order" });
  assert.deepEqual(social.feed(follower, "asset", link.id, { limit: 1, cursor: page.nextCursor }).items, [editedMiddle]);
  const next = social.feed(follower, "asset", link.id, { limit: 1, cursor: page.nextCursor });
  assert.deepEqual(social.feed(follower, "asset", link.id, { limit: 1, cursor: next.nextCursor }).items, [oldest]);
  assert.throws(() => social.feed(stranger, "asset", link.id, { cursor: page.nextCursor }), SocialInputError);
  assert.throws(() => social.feed(follower, "asset", "other-asset", { cursor: page.nextCursor }), SocialInputError);
  assert.throws(() => social.feed(follower, "profile", author.principalId, { cursor: page.nextCursor }), SocialInputError);
  assert.throws(() => social.feed(follower, "home", undefined, { cursor: page.nextCursor }), SocialInputError);
  assert.throws(() => social.feed(follower, "asset", link.id, { cursor: "!" }), SocialInputError);
  social.edit(author, newest.id, { text: "now private", visibility: "private" });
  assert.deepEqual(social.feed(follower, "asset", link.id, { limit: 1, cursor: page.nextCursor }).items, [editedMiddle]);
  const stale = encodeCursor("synthetic-stale", socialFeedScope(follower.principalId, "asset", link.id));
  assert.deepEqual(social.feed(follower, "asset", link.id, { limit: 1, cursor: stale }).items, [recent]);
});

test("social input refuses unsafe markup, unallowlisted links, extra authority fields, invalid references and duplicate handles", () => {
  const social = SocialService.memory(() => f.now, { allowedHosts: ["example.test"] });
  const input = { ...profileInput("Synthetic_1"), links: ["https://example.test"], bio: "**synthetic** [link](https://example.test/path)" };
  const p = social.upsertProfile(author, input);
  assert.equal(p.handle, "synthetic_1");
  assert.deepEqual(p.links, ["https://example.test/"]);
  assert.deepEqual(p.bio, [{ kind: "strong", text: "synthetic" }, { kind: "text", text: " " }, { kind: "link", text: "link", href: "https://example.test/path" }]);
  assert.throws(() => social.upsertProfile(stranger, profileInput("synthetic_1")), SocialConflictError);
  for (const bad of [
    { bio: "<script>synthetic</script>" }, { bio: "synthetic\u202e" }, { displayName: "<name>" },
    { links: ["http://example.test"] }, { links: ["https://elsewhere.test"] },
    { links: ["https://example.test.evil.test"] }, { links: ["https://example.test@elsewhere.test"] },
    { links: ["https://example.test:443"] }, { links: ["https://example.test", "https://example.test/"] },
    { privacy: { allowTranslation: "yes" } },
    { wallets: ["synthetic-secret-wallet"] }, { reputation: 10 }, { subscription: "verified" },
  ]) assert.throws(() => social.upsertProfile(author, { ...input, ...bad } as unknown as ProfileInput), SocialInputError);
  const good: SocialPostInput = { kind: "ruff", text: "[link](https://example.test/path)", link };
  assert.deepEqual(social.publish(author, good).content, [{ kind: "link", text: "link", href: "https://example.test/path" }]);
  for (const bad of [
    { text: "[link](https://elsewhere.test)" }, { text: "<html>" }, { text: " " },
    { evidenceReferences: [null] }, { evidenceReferences: ["synthetic-evidence", "synthetic-evidence"] },
    { evidenceReferences: null }, { link: { kind: "asset", id: "" } }, { visibility: "anyone" },
  ]) assert.throws(() => social.publish(author, { ...good, ...bad } as unknown as SocialPostInput), SocialInputError);
  assert.deepEqual(social.profile(author, author.principalId), p);
});

test("social file journal reopens with only opted-in wallet links, relations, privacy and complete revision history", () => {
  const dir = mkdtempSync(join(tmpdir(), "social.synthetic."));
  try {
    const path = join(dir, "records.synthetic.jsonl");
    const social = SocialService.file(path, () => f.now);
    social.upsertProfile(author, profileInput("synthetic_0", "public"));
    social.upsertProfile(friend, profileInput("synthetic_1"));
    social.setWallet(author, "synthetic-wallet-private", false);
    social.setWallet(author, "synthetic-wallet-shared", true);
    social.follow(friend, author.principalId, true);
    social.friendship(author, friend.principalId, "request");
    social.friendship(friend, author.principalId, "accept");
    const post = social.publish(author, { kind: "ruff", text: "old", link, visibility: "friends" });
    const edited = social.edit(author, post.id, { text: "new" });
    const reopened = SocialService.file(path, () => f.now);
    assert.deepEqual(reopened.ownHistory(author, post.id), [post, edited]);
    assert.deepEqual(reopened.feed(friend, "home").items, [edited]);
    assert.deepEqual(reopened.profile(friend, author.principalId)?.wallets, [{ walletId: "synthetic-wallet-shared", association: "user-statement" }]);
    assert.equal(reopened.profile(stranger, friend.principalId), null);
    assert.deepEqual(reopened.ownRelations(friend), social.ownRelations(friend));
    reopened.setWallet(author, "synthetic-wallet-shared", false);
    reopened.friendship(author, friend.principalId, "revoke");
    assert.deepEqual(SocialService.file(path, () => f.now).profile(friend, author.principalId)?.wallets, []);
    assert.equal(SocialService.file(path, () => f.now).post(friend, post.id), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("every historical journal entry is validated on reopen before a later revision can hide corruption", () => {
  const dir = mkdtempSync(join(tmpdir(), "social.synthetic."));
  try {
    const path = join(dir, "records.synthetic.jsonl");
    const repo = new FileCommunityRepository<SocialRecord>(path, () => new Date(f.now * 1000).toISOString());
    const social = new SocialService(repo, () => f.now);
    social.upsertProfile(author, profileInput("synthetic_0"));
    const post = social.publish(author, { kind: "ruff", text: "old post", link });
    // Shared envelope accepts structurally plain data, but a forged revision must
    // fail domain replay even when stored content reads as benign.
    repo.append({ id: "synthetic-bad-revision", at: f.now, kind: "post",
      post: { ...post, revision: 2, verification: { state: "unknown" }, endorsement: "not-implied",
        authorId: stranger.principalId }, original: "old post" });
    repo.append({ id: "synthetic-later-revision", at: f.now, kind: "post", post: { ...post, revision: 3 }, original: "old post" });
    assert.throws(() => SocialService.file(path, () => f.now), /Invalid social journal/);
    assert.throws(() => social.post(author, post.id), /Invalid social journal/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("failed append does not advance social state; mutation input and returned projections are detached", () => {
  const repo = new InMemoryCommunityRepository<SocialRecord>(() => new Date(f.now * 1000).toISOString());
  let fail = false;
  const social = new SocialService({
    all: () => repo.all(), get: id => repo.get(id),
    append(record) { if (fail) throw new Error("synthetic persistence failure"); repo.append(record); },
  }, () => f.now);
  social.upsertProfile(author, profileInput("synthetic_0"));
  const mutable = { kind: "ruff" as const, text: "original", link: { kind: "asset" as const, id: String(link.id) }, evidenceReferences: ["synthetic-ref"] };
  const post = social.publish(author, mutable);
  mutable.link.id = "mutated";
  mutable.evidenceReferences.push("mutated");
  const read = social.currentPost(post.id)!;
  (read.evidenceReferences as string[]).push("mutated");
  assert.deepEqual(social.currentPost(post.id), post);
  fail = true;
  assert.throws(() => social.edit(author, post.id, { text: "new" }), /synthetic persistence failure/);
  assert.throws(() => social.ownHistory(author, post.id), /reopen and validate/);
  assert.throws(() => social.currentPost(post.id), /reopen and validate/);
  assert.throws(() => social.profile(author, author.principalId), /reopen and validate/);
  assert.throws(() => social.feed(author, "asset", link.id), /reopen and validate/);
  fail = false;
  const reopened = new SocialService(repo, () => f.now);
  assert.deepEqual(reopened.ownHistory(author, post.id), [post]);
  assert.equal(reopened.edit(author, post.id, { text: "new" }).revision, 2);
  assert.throws(() => social.profile({ ...author, credential: { id: "synthetic", scopes: ["trade"] } }, author.principalId), SocialDeniedError);
});

test("ambiguous committed revocation never leaks a stale wallet/profile or post before validated reopen", () => {
  const repo = new InMemoryCommunityRepository<SocialRecord>(() => new Date(f.now * 1000).toISOString());
  let failAfterAppend = false;
  const social = new SocialService({
    all: () => repo.all(), get: id => repo.get(id),
    append(record) {
      repo.append(record);
      if (failAfterAppend) throw new Error("synthetic unknown append outcome");
    },
  }, () => f.now);
  social.upsertProfile(author, profileInput("synthetic_0", "public"));
  social.setWallet(author, "synthetic-wallet-shared", true);
  const post = social.publish(author, { kind: "ruff", text: "synthetic public", link, visibility: "public" });
  assert.deepEqual(social.profile(stranger, author.principalId)?.wallets, [{ walletId: "synthetic-wallet-shared", association: "user-statement" }]);
  assert.deepEqual(social.post(stranger, post.id), post);
  failAfterAppend = true;
  assert.throws(() => social.setWallet(author, "synthetic-wallet-shared", false), /unknown append outcome/);
  assert.throws(() => social.profile(stranger, author.principalId), /reopen and validate/);
  assert.throws(() => social.post(stranger, post.id), /reopen and validate/);
  assert.throws(() => social.feed(stranger, "asset", link.id), /reopen and validate/);
  assert.throws(() => social.ownerOf({ kind: "post", id: post.id }), /reopen and validate/);
  const reopened = new SocialService(repo, () => f.now);
  assert.deepEqual(reopened.profile(stranger, author.principalId)?.wallets, []);
  assert.deepEqual(reopened.post(stranger, post.id), post);
});

test("unavailable configured moderation visibility never defaults to visible", () => {
  const social = SocialService.memory(() => f.now, { moderation: { isHidden: () => undefined as unknown as boolean } });
  social.upsertProfile(author, profileInput("synthetic_0", "public"));
  const post = social.publish(author, { kind: "ruff", text: "synthetic post", link, visibility: "public" });
  assert.equal(social.profile(stranger, author.principalId), null);
  assert.equal(social.post(stranger, post.id), null);
  assert.deepEqual(social.feed(stranger, "asset", link.id).items, []);
  assert.deepEqual(social.ownHistory(author, post.id), [post]);
});
