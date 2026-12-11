import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryCommunityRepository, ModerationService, PostingService, loadChatPolicy, parseChatPolicy } from "../src/index.js";
import type { CommunityRecord, PostInput } from "../src/index.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

const author = f.actor("synthetic-author");
const owner = f.actor("synthetic-owner", [{ role: "creator", projectId: f.project }]);
function setup() {
  let now = f.now;
  const repo = new InMemoryCommunityRepository<CommunityRecord>(() => new Date(now * 1000).toISOString());
  const policy = loadChatPolicy();
  const service = new PostingService(repo, () => now, policy);
  return { repo, policy, service, clock: () => now, advance: (seconds: number) => { now += seconds; } };
}
function input(key: string, text = "synthetic text"): PostInput {
  return { projectId: f.project, kind: "chat", text, source: { origin: "bark" }, idempotencyKey: key };
}

test("preferred policy is explicit and malformed or missing config fails closed", () => {
  const policy = loadChatPolicy();
  assert.equal(policy.status, "PREFERRED planning values, not final");
  assert.deepEqual(policy.allowedHosts, []);
  for (const invalid of [
    { ...policy, maxChatLength: 0 }, { ...policy, maxPostsPerWindow: null }, { ...policy, duplicateWindowSeconds: 1.5 },
    { ...policy, allowedHosts: ["*.example.org"] }, { ...policy, status: "FINAL" }, { ...policy, extra: true },
  ]) assert.throws(() => parseChatPolicy(invalid));
});

test("posting is idempotent per principal/project and rejects conflicting reuse", () => {
  const { repo, service, advance } = setup();
  const req = input("synthetic-key");
  const first = service.post(author, req);
  advance(2);
  assert.deepEqual(service.post(author, req), first);
  assert.throws(() => service.post(author, { ...req, text: "different" }), /Idempotency conflict/);
  assert.throws(() => service.post(author, { ...req, source: { origin: "x", post: { postId: "123", claimedHandle: "synthetic" } } }), /Idempotency conflict/);
  assert.notEqual(service.post(owner, req).id, first.id);
  assert.equal(repo.all().length, 2);
});

test("posting enforces project and kind grants, length and scoped duplicate windows", () => {
  const { service, policy, advance } = setup();
  assert.throws(() => service.post(author, { ...input("one"), kind: "announcement" }), /grant/);
  assert.throws(() => service.post(author, { ...input("one"), projectId: f.otherProject }), /grant/);
  assert.throws(() => service.post(author, input("one", "a".repeat(policy.maxChatLength + 1))), /length/);
  const announcement = service.post(owner, { ...input("one"), kind: "announcement" });
  assert.equal(announcement.kind, "announcement");
  assert.equal(announcement.attribution.statement, "creator-statement");
  service.post(author, input("two", "synthetic **text**"));
  assert.throws(() => service.post(author, input("three", "synthetic   text")), /Duplicate/);
  advance(policy.duplicateWindowSeconds);
  assert.equal(service.post(author, input("three")).kind, "chat");
});

test("rate limit uses stored history including hidden posts and expires at the configured boundary", () => {
  const { repo, service, policy, clock, advance } = setup();
  const first = service.post(author, input("key-0", "post 0"));
  new ModerationService(repo, clock).moderate(owner, {
    id: "synthetic-hide", role: "creator", projectId: f.project, action: "hide",
    target: { kind: "post", postId: first.id }, ground: "spam", reason: "reported",
  });
  for (let i = 1; i < policy.maxPostsPerWindow; i++) service.post(author, input("key-" + i, "post " + i));
  assert.throws(() => service.post(author, input("over", "over limit")), /rate limit/);
  advance(policy.rateWindowSeconds);
  service.post(author, input("over", "over limit"));
});

test("strict link constraints precede content policy, default link safety is unavailable", () => {
  const { repo, policy, clock, service } = setup();
  assert.throws(() => service.post(author, input("one", "[a](https://example.org)")));
  const configured = { ...policy, allowedHosts: ["example.org"], maxLinks: 1 };
  const held = new PostingService(repo, clock, configured);
  assert.throws(() => held.post(author, input("one", "[a](https://example.org)")), /link safety unavailable/);
  const allowed = new PostingService(repo, clock, configured, { decide: () => ({ decision: "allow", reasons: ["synthetic policy fixture"] }) });
  assert.throws(() => allowed.post(author, input("one", "[a](https://example.org) [b](https://example.org)")), /Link limit/);
  assert.equal(allowed.post(author, input("one", "[a](https://example.org)")).content[0]?.kind, "link");
  assert.throws(() => service.post(author, input("two", "www.example.org")), /link safety unavailable/);
  assert.equal(repo.all().length, 1);
});

test("a posting restriction denies only new chat posts and reversal allows posting again", () => {
  const { repo, service, clock } = setup();
  const moderation = new ModerationService(repo, clock);
  const req = input("one");
  const first = service.post(author, req);
  moderation.moderate(owner, { id: "synthetic-restrict", role: "creator", projectId: f.project, action: "restrict",
    target: { kind: "participant", principalId: author.principalId }, ground: "spam", reason: "reported" });
  assert.throws(() => service.post(author, input("two", "different")), /restricted/);
  assert.deepEqual(service.post(author, req), first);
  moderation.reverse(owner, "synthetic-unrestrict", "synthetic-restrict", "creator", "withdraw");
  service.post(author, input("two", "different"));
});

test("policy rejects sparse hostname lists and markup cannot create visually empty posts", () => {
  const { policy, repo, service } = setup();
  assert.throws(() => parseChatPolicy({ ...policy, allowedHosts: new Array(1) }));
  assert.throws(() => service.post(author, input("synthetic-blank", "** **")), /length/);
  assert.deepEqual(repo.all(), []);
});
