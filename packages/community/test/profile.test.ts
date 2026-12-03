import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { InMemoryCommunityRepository, ModerationService, PostingService, PreferenceStore, canPublish } from "../src/index.js";
import type { CommunityRecord, Reputation, SubscriptionStatus, VerifiedPerformance } from "../src/index.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

const viewer = f.actor("synthetic-viewer");
const other = f.actor("synthetic-other");
const clock = () => new Date(f.now * 1000).toISOString();

function preferenceContract(store: PreferenceStore): void {
  assert.deepEqual(store.get(viewer), { muted: [], blocked: [] });
  store.set(viewer, other.principalId, "mute", true);
  store.set(viewer, other.principalId, "block", true);
  assert.deepEqual(store.get(viewer), { muted: [other.principalId], blocked: [other.principalId] });
  assert.deepEqual(store.get(other), { muted: [], blocked: [] });
  store.set(viewer, other.principalId, "mute", false);
  assert.deepEqual(store.get(viewer), { muted: [], blocked: [other.principalId] });
}

test("private memory preferences are per-principal, explicit and independently reversible", () => {
  preferenceContract(PreferenceStore.memory(clock));
});

test("private file preferences implement the same contract and persist independently", () => {
  const dir = mkdtempSync(join(tmpdir(), "community-preferences-"));
  try {
    const path = join(dir, "preferences.synthetic.jsonl");
    preferenceContract(PreferenceStore.file(path, clock));
    assert.deepEqual(PreferenceStore.file(path, clock).get(viewer), { muted: [], blocked: [other.principalId] });
    assert.deepEqual(PreferenceStore.file(path, clock).get(other), { muted: [], blocked: [] });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("reputation, independently evidenced performance and subscription are distinct and confer no grants", () => {
  const reputation: Reputation = { kind: "reputation", principalId: viewer.principalId,
    meaning: "community-participation-only-not-safety", observation: { state: "unknown" } };
  const performance: VerifiedPerformance = { kind: "verified-performance", principalId: viewer.principalId,
    observation: { state: "unavailable" } };
  const subscription: SubscriptionStatus = { kind: "subscription-status", principalId: viewer.principalId,
    observation: { state: "observed", status: "subscribed", evidenceReference: "synthetic-evidence", observedAt: f.now } };
  const subscriber = { ...viewer, chatProjects: [], reputation, performance, subscription };
  assert.deepEqual(subscriber.credential.scopes, ["read"]);
  assert.equal(canPublish(subscriber, "announcement", f.project), false);
  assert.equal(canPublish(subscriber, "chat", f.project), false);
  const repo = new InMemoryCommunityRepository<CommunityRecord>(clock);
  repo.append(f.post());
  assert.throws(() => new ModerationService(repo, () => f.now).moderate(subscriber, {
    id: "synthetic-action", role: "bark-moderator", projectId: f.project, action: "hide",
    target: { kind: "post", postId: "synthetic-post" }, ground: "spam", reason: "reported",
  }), /not granted/);
  assert.throws(() => new PostingService(repo, () => f.now).post(subscriber, {
    kind: "chat", projectId: f.project, idempotencyKey: "synthetic", text: "test", source: { origin: "bark" },
  }), /grant/);
  assert.equal(repo.all().length, 1);
});
