import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CommunityQueries, InMemoryCommunityRepository, PostingService, PreferenceStore, ModerationService, FileCommunityRepository, loadChatPolicy, type CommunityRecord } from "../src/index.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

const policy = {
  synthetic: true as const, windowSeconds: 60, duplicateWindowSeconds: 30,
  massMentionMin: 3, addressEdgeLength: 4, shortenerHosts: ["short.example"], protectedHosts: ["bark.example"],
  roomMax: 5, newAccountSeconds: 60, newAccountMax: 3, slowModeSeconds: 2,
};
const author = f.actor("synthetic-author"), viewer = f.actor("synthetic-viewer");
const payload = (text: string, key: string) => ({ kind: "chat" as const, projectId: f.project, text,
  idempotencyKey: key, source: { origin: "bark" as const } });

test("synthetic project chat holds flagged content before projection", () => {
  const clock = () => f.now, iso = () => new Date(f.now * 1000).toISOString();
  const repo = new InMemoryCommunityRepository<CommunityRecord>(iso);
  const preferences = PreferenceStore.memory(iso);
  // Reflect.construct permits this test to witness the prior implementation,
  // whose constructor did not yet accept the synthetic abuse option.
  const posting: PostingService = Reflect.construct(PostingService, [repo, clock, loadChatPolicy(), undefined, { policy, preferences }]);
  const post = posting.post(author, payload("Hello @one @two @three", "held"));
  assert.equal(repo.get(post.id)?.kind, "post");
  const queries = new CommunityQueries(repo, preferences);
  assert.deepEqual(queries.chat(viewer, f.project).items, []);
  assert.deepEqual(queries.feed(viewer, f.project).items, []);
});

test("synthetic project hold survives reopen and has owner-only pending appeal", () => {
  const folder = mkdtempSync(join(tmpdir(), "bark-project-abuse-"));
  try {
    const clock = () => f.now, iso = () => new Date(f.now * 1000).toISOString();
    const path = join(folder, "community.synthetic.jsonl");
    const prefs = PreferenceStore.memory(iso);
    const staff = f.actor("synthetic-staff", [{ role: "bark-moderator" }]);
    const first = new FileCommunityRepository<CommunityRecord>(path, iso);
    const posting = new PostingService(first, clock, loadChatPolicy(), undefined, { policy, preferences: prefs });
    const post = posting.post(author, payload("Hello @one @two @three", "held"));
    const repo = new FileCommunityRepository<CommunityRecord>(path, iso);
    const queries = new CommunityQueries(repo, prefs);
    assert.deepEqual(queries.chat(viewer, f.project).items, []);
    assert.equal(queries.ownAbuseHolds(author, f.project).length, 1);
    assert.deepEqual(queries.ownAbuseHolds(viewer, f.project), []);
    assert.throws(() => queries.abuseReviewExport(viewer));
    const moderating = new ModerationService(repo, clock);
    assert.throws(() => moderating.appealAbuse(viewer, "wrong-owner", post.id, "review"));
    moderating.appealAbuse(author, "pending", post.id, "review");
    assert.throws(() => moderating.appealAbuse(author, "again", post.id, "review"));
    assert.equal(queries.ownAbuseAppeals(author, f.project)[0]?.state, "pending");
    assert.equal(queries.abuseMetrics(staff).counts["mass-mention"], 1);
    const review = queries.abuseReviewExport(staff);
    assert.equal(review[0]?.appeal, "pending");
    assert.ok(!JSON.stringify(review).includes("Hello"));
    assert.ok(!JSON.stringify(review).includes(author.principalId));
    assert.deepEqual(queries.chat(viewer, f.project).items, []);
    assert.throws(() => new PostingService(repo, clock).post(author, payload("new", "new")), /configuration required/);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test("synthetic project throttle persists evidence without publishing", () => {
  let now = f.now;
  const clock = () => now, iso = () => new Date(now * 1000).toISOString();
  const repo = new InMemoryCommunityRepository<CommunityRecord>(iso);
  const preferences = PreferenceStore.memory(iso);
  const staff = f.actor("synthetic-staff", [{ role: "bark-moderator" }]);
  const posting = new PostingService(repo, clock, loadChatPolicy(), undefined, {
    policy: { ...policy, roomMax: 1, newAccountMax: 1 }, preferences,
  });
  posting.post(author, payload("first synthetic content", "first"));
  assert.throws(() => posting.post(viewer, payload("second synthetic content", "second")), /throttled/);
  assert.throws(() => posting.post(viewer, payload("third synthetic content", "third")), /throttled/);
  assert.equal(new CommunityQueries(repo, preferences).chat(viewer, f.project).items.length, 1);
  assert.equal(new CommunityQueries(repo, preferences).abuseMetrics(staff).counts["room-raid"], 1);
  now += policy.windowSeconds;
  posting.post(viewer, payload("second synthetic content", "second"));
  assert.equal(new CommunityQueries(repo, preferences).chat(viewer, f.project).items.length, 2);
});
