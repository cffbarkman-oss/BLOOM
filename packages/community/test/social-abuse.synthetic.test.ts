import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { CompliancePendingError } from "@bark/compliance";
import { InMemoryCommunityRepository, SocialBackend, SocialService, promotionalReuseStatus, type SocialRecord } from "../src/index.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

const synthetic = {
  synthetic: true,
  abuse: {
    synthetic: true as const,
    windowSeconds: 60,
    duplicateWindowSeconds: 60,
    massMentionMin: 3,
    addressEdgeLength: 5,
    shortenerHosts: ["short.example.test"],
    protectedHosts: ["trusted.example.test"],
    roomMax: 10,
    newAccountSeconds: 120,
    newAccountMax: 4,
    slowModeSeconds: 2,
  },
};
const options = { allowedHosts: [], abuse: synthetic.abuse };
const author = f.actor("synthetic-abuse-author");
const reader = f.actor("synthetic-abuse-reader");
const moderator = f.actor("synthetic-abuse-moderator", [{ role: "bark-moderator" }]);
const link = { kind: "asset", id: "synthetic-abuse-thread" } as const;
const otherLink = { kind: "asset", id: "synthetic-different-thread" } as const;
const profile = { displayName: "Synthetic person", bio: "Synthetic profile", privacy: { visibility: "public" as const } };
const post = (text: string, target: { readonly kind: "asset"; readonly id: string } = link) => ({ kind: "ruff" as const, text, link: target, visibility: "public" as const });
function provision(service: SocialService): void {
  service.upsertProfile(author, { ...profile, handle: "abuse_author" });
  service.upsertProfile(reader, { ...profile, handle: "abuse_reader" });
}

test("S121 social holds survive replay and hide all normal projections", () => {
  const dir = mkdtempSync(join(tmpdir(), "social-abuse.synthetic."));
  try {
    const paths = { domain: join(dir, "domain.synthetic.jsonl"), moderation: join(dir, "moderation.synthetic.jsonl"),
      consent: join(dir, "consent.synthetic.jsonl") };
    const backend = SocialBackend.file(paths, () => f.now, options);
    const social = backend.service;
    provision(social);
    social.follow(reader, author.principalId, true);
    const good = social.publish(author, post("Synthetic repeated phrase"));
    const held = social.publish(author, post("Synthetic repeated phrase"));
    assert.notEqual(held.id, good.id);
    for (const reopened of [backend, SocialBackend.file(paths, () => f.now)]) {
      const service = reopened.service;
      assert.equal(service.post(reader, held.id), null);
      assert.equal(service.post(author, held.id), null);
      assert.equal(service.listedPost(reader, held.id), null);
      assert.deepEqual(service.feed(reader, "home").items, [good]);
      assert.deepEqual(service.feed(reader, "profile", author.principalId).items, [good]);
      assert.deepEqual(service.feed(reader, "asset", link.id).items, [good]);
      assert.deepEqual(service.ownHistory(author, held.id), [held]);
      assert.throws(() => service.ownHistory(reader, held.id));
      assert.throws(() => service.edit(author, held.id, { text: "Synthetic edit" }));
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("S121 social comparison uses visible same-thread context only", () => {
  const social = SocialService.memory(() => f.now, options);
  provision(social);
  const secret = social.publish(author, { ...post("Synthetic private phrase"), visibility: "private" });
  const separate = social.publish(author, post("Synthetic public phrase", otherLink));
  const independent = social.publish(reader, post("Synthetic private phrase"));
  const different = social.publish(reader, post("Synthetic public phrase"));
  assert.equal(social.post(reader, secret.id), null);
  assert.deepEqual(social.post(reader, separate.id), separate);
  assert.deepEqual(social.post(reader, independent.id), independent);
  assert.deepEqual(social.post(reader, different.id), different);
  const repeated = social.publish(reader, post("Synthetic public phrase"));
  assert.equal(social.post(reader, repeated.id), null);
  const blocked = social.publish(author, post("Synthetic blocked phrase"));
  social.preference(author, reader.principalId, "block", true);
  assert.equal(social.post(reader, blocked.id), null);
  const noLeak = social.publish(reader, post("Synthetic blocked phrase"));
  assert.deepEqual(social.post(reader, noLeak.id), noLeak);
});

test("S121 social edit is independently held without erasing history", () => {
  const social = SocialService.memory(() => f.now, options);
  provision(social);
  const initial = social.publish(author, post("Synthetic ordinary statement"));
  const revised = social.edit(author, initial.id, { text: "Synthetic @alpha @bravo @charlie" });
  assert.equal(social.post(reader, initial.id), null);
  assert.equal(social.post(author, initial.id), null);
  assert.deepEqual(social.ownHistory(author, initial.id), [initial, revised]);
  assert.throws(() => social.edit(author, initial.id, { text: "Synthetic third statement" }));
});

test("S121 social pending appeal is owner-bound and survives replay", () => {
  const dir = mkdtempSync(join(tmpdir(), "social-appeal.synthetic."));
  try {
    const paths = { domain: join(dir, "domain.synthetic.jsonl"), moderation: join(dir, "moderation.synthetic.jsonl"),
      consent: join(dir, "consent.synthetic.jsonl") };
    const backend = SocialBackend.file(paths, () => f.now, options);
    const social = backend.service;
    provision(social);
    const held = social.publish(author, post("Synthetic @alpha @bravo @charlie"));
    const own = social.ownAbuseHolds(author);
    assert.equal(own.length, 1);
    assert.equal(own[0].postId, held.id);
    assert.equal(own[0].evidence.appeal, "unfiled");
    const holdId = own[0].evidence.id;
    assert.deepEqual(social.ownAbuseHolds(reader), []);
    assert.throws(() => social.appealAbuse(reader, "synthetic-denied-appeal", holdId, "Synthetic unrelated person"));
    const appeal = social.appealAbuse(author, "synthetic-pending-appeal", holdId, "Synthetic request for review");
    assert.equal(appeal.state, "pending");
    assert.throws(() => social.appealAbuse(author, "synthetic-second-appeal", holdId, "Synthetic repeated appeal"));
    const recovered = SocialBackend.file(paths, () => f.now).service;
    assert.deepEqual(recovered.ownAbuseAppeals(author), [appeal]);
    assert.deepEqual(recovered.ownAbuseAppeals(reader), []);
    assert.equal(recovered.ownAbuseHolds(author)[0].evidence.appeal, "pending");
    assert.equal(recovered.post(reader, held.id), null);
    assert.equal(recovered.post(author, held.id), null);
    assert.throws(() => recovered.abuseMetrics(reader));
    assert.throws(() => recovered.abuseReviewExport(reader));
    const measured = recovered.abuseMetrics(moderator);
    assert.equal(measured.synthetic, true);
    assert.equal(measured.total, 1);
    assert.equal(measured.pendingAppeals, 1);
    assert.equal(measured.counts["mass-mention"], 1);
    assert.equal(Object.values(measured.counts).reduce((sum, count) => sum + count, 0), 1);
    const queue = recovered.abuseReviewExport(moderator);
    assert.deepEqual(queue, [{ synthetic: true, id: holdId, at: f.now, reasons: ["mass-mention"],
      retryAfterSeconds: null, appeal: "pending", disposition: "pending-review" }]);
    const metrics = JSON.stringify(measured);
    const exported = JSON.stringify(queue);
    for (const data of [metrics, exported]) {
      for (const privateField of [author.principalId, "Synthetic @alpha", "Synthetic request for review"]) {
        assert.equal(data.includes(privateField), false);
      }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("S121 social heuristic holds cannot grant publication through consent or moderation reversal", () => {
  const backend = SocialBackend.memory(() => f.now, options);
  const social = backend.service;
  provision(social);
  const held = social.publish(author, post("Synthetic @alpha @bravo @charlie"));
  const mark = backend.moderation.moderate(moderator, { id: "synthetic-staff-hide", target: { kind: "post", id: held.id },
    action: "hide", ground: "spam", reason: "Synthetic moderation" });
  backend.moderation.reverse(moderator, "synthetic-staff-reverse", mark.id, "Synthetic correction");
  assert.equal(backend.moderation.isHidden({ kind: "post", id: held.id }), false);
  assert.equal(social.moderationContent({ kind: "post", id: held.id }), null);
  assert.equal(backend.consent.set(author, held.id, true).granted, true);
  assert.equal(social.post(reader, held.id), null);
  assert.deepEqual(promotionalReuseStatus(), { state: "unavailable", reason: "frontier-pending" });
  assert.equal(backend.consent.set(author, held.id, false).granted, false);
  assert.deepEqual(social.ownHistory(author, held.id), [held]);
});

test("S121 social structured link signals hold without weakening admission", () => {
  const social = SocialService.memory(() => f.now, {
    ...options, allowedHosts: ["short.example.test", "trvsted.example.test", "trusted.example.test"],
  });
  provision(social);
  const good = social.publish(author, post("[Synthetic reference](https://trusted.example.test/)"));
  const short = social.publish(author, post("[Synthetic shortened](https://short.example.test/)"));
  const similar = social.publish(author, post("[Synthetic destination](https://trvsted.example.test/)"));
  assert.deepEqual(social.post(reader, good.id), good);
  assert.equal(social.post(reader, short.id), null);
  assert.equal(social.post(reader, similar.id), null);
  assert.throws(() => social.publish(author, post("https://short.example.test/")));
  assert.throws(() => social.publish(author, post("[Synthetic unapproved](https://unknown.example.test/)")));
  assert.deepEqual(new Set(social.ownAbuseHolds(author).flatMap(item => item.evidence.assessment.reasons)),
    new Set(["link-shortener", "lookalike-domain"]));
});

test("S121 social corrupt hold evidence refuses journal replay", () => {
  const repo = new InMemoryCommunityRepository<SocialRecord>(() => new Date(f.now * 1000).toISOString());
  const social = new SocialService(repo, () => f.now, options);
  provision(social);
  social.publish(author, post("Synthetic @alpha @bravo @charlie"));
  const damaged = new InMemoryCommunityRepository<SocialRecord>(() => new Date(f.now * 1000).toISOString());
  for (const record of repo.all()) {
    if (record.kind === "post" && record.abuse) {
      // Type assertions here model invalid stored JSON, not normal input.
      damaged.append({ ...record, abuse: { ...record.abuse, synthetic: false } } as unknown as SocialRecord);
    } else damaged.append(record);
  }
  assert.throws(() => new SocialService(damaged, () => f.now), /Invalid social journal/);
});

test("S121 social guard adoption is durable even after clean content", () => {
  const repo = new InMemoryCommunityRepository<SocialRecord>(() => new Date(f.now * 1000).toISOString());
  const social = new SocialService(repo, () => f.now, options);
  provision(social);
  const ordinary = social.publish(author, post("Synthetic initial statement"));
  const cleanRecord = repo.all().at(-1)!;
  assert.equal(cleanRecord.kind, "post");
  assert.deepEqual(cleanRecord.abuse?.reasons, []);
  const recovered = new SocialService(repo, () => f.now);
  assert.deepEqual(recovered.post(reader, ordinary.id), ordinary);
  assert.throws(() => recovered.publish(author, post("Synthetic second statement")));
  assert.throws(() => recovered.edit(author, ordinary.id, { text: "Synthetic attempted edit" }));
  const resumed = new SocialService(repo, () => f.now, options);
  resumed.publish(author, post("Synthetic second statement"));
  const missingGuard = new InMemoryCommunityRepository<SocialRecord>(() => new Date(f.now * 1000).toISOString());
  for (const record of repo.all()) {
    if (record.kind === "post" && record.post.id !== ordinary.id) {
      const { abuse: _omitted, ...unmarked } = record;
      missingGuard.append(unmarked);
    } else missingGuard.append(record);
  }
  assert.throws(() => new SocialService(missingGuard, () => f.now), /Invalid social journal/);
});

test("S121 social explicit non-test profile cannot activate heuristics", () => {
  const prior = process.env.BARK_FRONTIER_PROFILE;
  try {
    process.env.BARK_FRONTIER_PROFILE = "production";
    assert.throws(() => SocialService.memory(() => f.now, options), CompliancePendingError);
  } finally {
    if (prior === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = prior;
  }
});
