import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryCommunityRepository, ModerationService, PostingService, canPublish } from "../src/index.js";
import type { CommunityRecord, Reputation, SubscriptionStatus, VerifiedPerformance } from "../src/index.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

const viewer = f.actor("synthetic-viewer");
const clock = () => new Date(f.now * 1000).toISOString();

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
