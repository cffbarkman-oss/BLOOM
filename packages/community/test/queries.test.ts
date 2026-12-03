import assert from "node:assert/strict";
import test from "node:test";
import { CommunityQueries, InMemoryCommunityRepository, ModerationService, PostingService, PreferenceStore } from "../src/index.js";
import type { CommunityRecord, CommunityEvent } from "../src/index.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

const author = f.actor("synthetic-author", [], [f.project, f.otherProject]);
const viewer = f.actor("synthetic-viewer");
const owner = f.actor("synthetic-owner", [{ role: "creator", projectId: f.project }]);
const bark = f.actor("synthetic-bark", [{ role: "bark-moderator" }]);
const reviewer = f.actor("synthetic-reviewer", [{ role: "independent-reviewer" }]);
const clock = () => f.now;

function setup() {
  const iso = () => new Date(f.now * 1000).toISOString();
  const repo = new InMemoryCommunityRepository<CommunityRecord>(iso);
  const prefs = PreferenceStore.memory(iso);
  return {
    repo, prefs, queries: new CommunityQueries(repo, prefs),
    posting: new PostingService(repo, clock), moderating: new ModerationService(repo, clock, { isAssigned: () => true }),
  };
}
function visiblePostIds(events: readonly CommunityEvent[]): string[] {
  return events.flatMap(event => event.kind === "community-post" ? [event.payload.post.id] : []);
}

test("pull queries are project- and kind-scoped with stable cursor pagination under new appends", () => {
  const { posting, queries } = setup();
  const first = posting.post(author, { kind: "chat", projectId: f.project, idempotencyKey: "one", text: "first", source: { origin: "bark" } });
  const second = posting.post(author, { kind: "chat", projectId: f.project, idempotencyKey: "two", text: "second", source: { origin: "bark" } });
  posting.post(author, { kind: "chat", projectId: f.otherProject, idempotencyKey: "three", text: "foreign", source: { origin: "bark" } });
  posting.post(owner, { kind: "announcement", projectId: f.project, idempotencyKey: "four", text: "announcement", source: { origin: "bark" } });
  const page = queries.chat(viewer, f.project, { limit: 1 });
  assert.deepEqual(page.items, [second]);
  posting.post(author, { kind: "chat", projectId: f.project, idempotencyKey: "five", text: "new post", source: { origin: "bark" } });
  assert.deepEqual(queries.chat(viewer, f.project, { limit: 1, cursor: page.nextCursor }).items, [first]);
  assert.equal(queries.announcements(viewer, f.project).items.length, 1);
  assert.equal(queries.chat(viewer, f.otherProject).items.length, 1);
  assert.throws(() => queries.chat({ ...viewer, credential: { id: "synthetic", scopes: ["trade"] } }, f.project));
});

test("feed never republishes hidden originals, emits reference-free invalidation and restores visibility after reversal", () => {
  const { repo, posting, moderating, queries } = setup();
  const post = posting.post(author, { kind: "chat", projectId: f.project, idempotencyKey: "one", text: "private after hiding", source: { origin: "x", post: { postId: "123", claimedHandle: "synthetic" } } });
  const initial = queries.feed(viewer, f.project);
  assert.deepEqual(visiblePostIds(initial.items), [post.id]);
  assert.equal(initial.items[0]!.source, "bark");
  assert.equal(initial.items[0]!.sequence, 1);
  const action = moderating.moderate(owner, { id: "synthetic-hide", projectId: f.project, role: "creator", action: "hide",
    target: { kind: "post", postId: post.id }, ground: "spam", reason: "private grounds" });
  assert.deepEqual(queries.chat(viewer, f.project).items, []);
  const hidden = queries.feed(viewer, f.project);
  assert.equal(hidden.items.length, 1);
  assert.deepEqual(hidden.items[0]!.payload, { refresh: "project-posts" });
  assert.ok(!JSON.stringify(hidden).includes("private"));
  assert.ok(!JSON.stringify(hidden).includes(post.id));
  assert.throws(() => queries.audit(owner, f.project));
  assert.deepEqual(queries.audit(bark, f.project).items.map(item => item.id), [action.id, post.id]);
  const appeal = moderating.appeal(author, "synthetic-appeal", action.id, "private appeal");
  assert.equal(queries.ownAppeals(author, f.project).items.length, 1);
  assert.deepEqual(queries.ownAppeals(viewer, f.project).items, []);
  assert.equal(queries.ownModeration(author, f.project).items.length, 1);
  assert.deepEqual(queries.ownModeration(viewer, f.project).items, []);
  assert.throws(() => moderating.reviewCase(viewer, appeal.id));
  assert.deepEqual(moderating.reviewCase(reviewer, appeal.id).original, repo.get(post.id));
  assert.deepEqual(queries.feed(viewer, f.project), hidden);
  moderating.decide(reviewer, "synthetic-decision", appeal.id, "overturned", "private decision");
  assert.deepEqual(queries.chat(viewer, f.project).items, [post]);
  const restored = queries.feed(viewer, f.project).items;
  assert.deepEqual(visiblePostIds(restored), [post.id]);
  assert.equal(restored[0]!.kind, "community-visibility-changed");
  assert.equal(restored.at(-1)!.id, initial.items[0]!.id);
  assert.ok(!JSON.stringify(restored).includes("private decision"));
});

test("mute and block filter only their owner's reads and do not emit events or change rank/order", () => {
  const { repo, posting, prefs, queries } = setup();
  const first = posting.post(author, { kind: "chat", projectId: f.project, idempotencyKey: "one", text: "first", source: { origin: "bark" } });
  const second = posting.post(owner, { kind: "chat", projectId: f.project, idempotencyKey: "two", text: "second", source: { origin: "bark" } });
  const unfiltered = queries.feed(owner, f.project);
  prefs.set(viewer, author.principalId, "block", true);
  prefs.set(viewer, owner.principalId, "mute", true);
  assert.deepEqual(queries.chat(viewer, f.project).items, []);
  assert.deepEqual(queries.feed(viewer, f.project).items, []);
  assert.deepEqual(queries.chat(owner, f.project).items, [second, first]);
  assert.deepEqual(queries.feed(owner, f.project), unfiltered);
  assert.equal(repo.all().length, 2);
  prefs.set(viewer, author.principalId, "block", false);
  assert.deepEqual(queries.chat(viewer, f.project).items, [first]);
});
