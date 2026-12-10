import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import fc from "fast-check";
import { SocialBackend, SocialService, SocialInputError, SocialDeniedError, SocialConflictError,
  SocialModerationService, SocialModerationDenied, replaySocialModeration, promotionalReuseStatus,
  socialFeedScope, InMemoryCommunityRepository,
  type SocialModerationRecord, type SocialPostInput, type ProfileInput, type Visibility,
} from "../src/index.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

const owner = f.actor("synthetic-social-owner");
const viewer = f.actor("synthetic-social-viewer");
const moderator = f.actor("synthetic-social-moderator", [{ role: "bark-moderator" }]);
const reviewer = f.actor("synthetic-social-reviewer", [{ role: "independent-reviewer" }]);
const asset = { kind: "asset", id: "synthetic-social-asset" } as const;
const profile = (handle: string): ProfileInput => ({ handle, displayName: handle, bio: "synthetic" });
const visibilities = fc.constantFrom<Visibility>("public", "private", "followers", "friends");
const ascii = fc.string({ unit: fc.constantFrom(..."abcdefghijklmnopqrstuvwxyz0123456789_"), minLength: 1, maxLength: 32 });
const postInput = (text: string, visibility: Visibility = "public"): SocialPostInput => ({ kind: "ruff", text, link: asset, visibility });
const opts = (seed: number) => ({ seed, numRuns: 200 });

function prepare(backend: SocialBackend) {
  backend.service.upsertProfile(owner, profile("synthetic_owner"));
  backend.service.upsertProfile(viewer, profile("synthetic_viewer"));
  backend.service.follow(viewer, owner.principalId, true);
  return backend;
}

test("social profile and post shapes preserve generated text and canonical handles", () => {
  fc.assert(fc.property(ascii, ascii, visibilities, fc.boolean(), fc.boolean(), (handle, text, visibility, a, b) => {
    const social = SocialService.memory(() => f.now);
    const input = { ...profile(handle.toUpperCase()), bio: text, privacy: { visibility, allowTranscription: a, allowTranslation: b } };
    const p = social.upsertProfile(owner, input);
    assert.equal(p.handle, handle);
    assert.deepEqual(p.bio, [{ kind: "text", text }]);
    assert.deepEqual(p.privacy, input.privacy);
    const post = social.publish(owner, postInput("synthetic " + text, visibility));
    assert.equal(post.visibility, visibility);
    assert.deepEqual(post.verification, { state: "unknown" });
    const edited = social.edit(owner, post.id, { text: "updated " + text });
    assert.equal(edited.revision, 2);
    assert.equal(edited.createdAt, post.createdAt);
    assert.deepEqual(social.ownHistory(owner, post.id), [post, edited]);
  }), opts(50101));
});

test("social validation: generated overlength and noncanonical inputs leave state unchanged", () => {
  fc.assert(fc.property(ascii, fc.integer({ min: 1, max: 100 }), (name, extra) => {
    const social = SocialService.memory(() => f.now);
    const initial = social.upsertProfile(owner, profile("synthetic_owner"));
    for (const invalid of [
      { handle: name + "\u0430" }, { handle: "a".repeat(32 + extra) }, { displayName: "a".repeat(80 + extra) },
      { bio: "a".repeat(2000 + extra) }, { privacy: { visibility: "unknown" } },
    ]) assert.throws(() => social.upsertProfile(owner, { ...profile(name), ...invalid } as ProfileInput), SocialInputError);
    for (const invalid of [
      { text: "a".repeat(2000 + extra) }, { evidenceReferences: [name, name] }, { link: { kind: "asset", id: " " + name } },
    ]) assert.throws(() => social.publish(owner, { ...postInput(name), ...invalid } as SocialPostInput), SocialInputError);
    assert.deepEqual(social.profile(owner, owner.principalId), initial);
    assert.deepEqual(social.feed(owner, "profile", owner.principalId).items, []);
  }), opts(50102));
});

test("social relationship transitions agree with a directed follow and mutual friendship model", () => {
  const operation = fc.constantFrom("follow", "unfollow", "request", "accept", "revoke", "mute", "unmute", "block", "unblock");
  fc.assert(fc.property(fc.array(operation, { minLength: 1, maxLength: 18 }), ops => {
    const { service } = prepare(SocialBackend.memory(() => f.now));
    const post = service.publish(owner, postInput("synthetic friends", "friends"));
    let friendship: "none" | "pending" | "accepted" | "revoked" = "none";
    let following = true, muted = false, blocked = false;
    for (const op of ops) {
      switch (op) {
        case "follow":
          if (blocked) assert.throws(() => service.follow(viewer, owner.principalId, true), SocialDeniedError);
          else { service.follow(viewer, owner.principalId, true); following = true; }
          break;
        case "unfollow": service.follow(viewer, owner.principalId, false); following = false; break;
        case "request":
          if (blocked) assert.throws(() => service.friendship(owner, viewer.principalId, "request"), SocialDeniedError);
          else if (friendship === "accepted") assert.throws(() => service.friendship(owner, viewer.principalId, "request"), SocialConflictError);
          else { service.friendship(owner, viewer.principalId, "request"); friendship = "pending"; }
          break;
        case "accept":
          if (blocked) assert.throws(() => service.friendship(viewer, owner.principalId, "accept"), SocialDeniedError);
          else if (friendship === "none" || friendship === "revoked") assert.throws(() => service.friendship(viewer, owner.principalId, "accept"), SocialConflictError);
          else { service.friendship(viewer, owner.principalId, "accept"); friendship = "accepted"; }
          break;
        case "revoke":
          if (friendship === "none") assert.throws(() => service.friendship(viewer, owner.principalId, "revoke"), SocialConflictError);
          else { service.friendship(viewer, owner.principalId, "revoke"); friendship = "revoked"; }
          break;
        case "mute": case "unmute": muted = op === "mute"; service.preference(viewer, owner.principalId, "mute", muted); break;
        case "block": case "unblock": blocked = op === "block"; service.preference(owner, viewer.principalId, "block", blocked); break;
      }
      const friends: boolean = friendship === "accepted" && !blocked;
      assert.deepEqual(service.relationshipForMessaging(viewer, owner.principalId), { known: true, blocked, friends });
      assert.deepEqual(service.relationshipForMessaging(owner, viewer.principalId), { known: true, blocked, friends });
      assert.equal(service.ownRelations(viewer).following.length, following && !blocked ? 1 : 0);
      assert.equal(service.post(viewer, post.id)?.id ?? null, friends && !muted ? post.id : null);
      assert.equal(service.feed(viewer, "home").items.length, friends && !muted && following ? 1 : 0);
    }
  }), opts(50103));
});

test("moderated posts and profiles are absent from visible page counts across generated actions", () => {
  const entry = fc.record({ visibility: visibilities, hidden: fc.boolean(), reversed: fc.boolean() });
  fc.assert(fc.property(fc.array(entry, { minLength: 1, maxLength: 7 }), fc.boolean(), fc.integer({ min: 1, max: 4 }), (entries, hideProfile, limit) => {
    const { service, moderation } = prepare(SocialBackend.memory(() => f.now));
    const expected: string[] = [];
    for (const [i, e] of entries.entries()) {
      const post = service.publish(owner, postInput("synthetic post " + i, e.visibility));
      if (e.hidden) {
        const action = moderation.moderate(moderator, { id: "synthetic-action-" + i, target: { kind: "post", id: post.id }, action: "hide", ground: "spam", reason: "synthetic review" });
        if (e.reversed) moderation.reverse(moderator, "synthetic-reversal-" + i, action.id, "synthetic review complete");
      }
      if (!hideProfile && (!e.hidden || e.reversed) && (e.visibility === "public" || e.visibility === "followers")) expected.unshift(post.id);
    }
    if (hideProfile) moderation.moderate(moderator, { id: "synthetic-profile-action", target: { kind: "profile", id: owner.principalId }, action: "remove", ground: "spam", reason: "synthetic review" });
    for (const [kind, target] of [["home", undefined], ["profile", owner.principalId], ["asset", asset.id]] as const) {
      const seen: string[] = [];
      let cursor: string | undefined;
      do {
        const page = service.feed(viewer, kind, target, { limit, cursor });
        seen.push(...page.items.map(post => post.id));
        assert.ok(seen.length <= expected.length);
        cursor = page.nextCursor;
        assert.equal(cursor !== undefined, seen.length < expected.length);
      } while (cursor !== undefined);
      assert.deepEqual(seen, expected);
    }
  }), opts(50104));
});

test("moderation replay: independent actions and assigned review", () => {
  fc.assert(fc.property(fc.array(fc.boolean(), { minLength: 1, maxLength: 7 }), outcomes => {
    const repo = new InMemoryCommunityRepository<SocialModerationRecord>(() => new Date(f.now * 1000).toISOString());
    const target = { kind: "profile", id: owner.principalId } as const;
    const ownerOf = () => owner.principalId;
    const service = new SocialModerationService(repo, ownerOf, () => f.now, { isAssigned: id => id === reviewer.principalId });
    for (const [i, overturned] of outcomes.entries()) {
      const a = service.moderate(moderator, { id: "synthetic-action-" + i, target, action: "hide", ground: "spam", reason: "synthetic review" });
      const appeal = service.appeal(owner, "synthetic-appeal-" + i, a.id, "request review");
      assert.throws(() => service.reviewCase(moderator, appeal.id), SocialModerationDenied);
      assert.throws(() => service.reviewCase(f.actor("synthetic-unassigned", [{ role: "independent-reviewer" }]), appeal.id), SocialModerationDenied);
      service.decide(reviewer, "synthetic-decision-" + i, appeal.id, overturned ? "overturned" : "upheld", "synthetic decision");
    }
    const records = repo.all();
    const restored = replaySocialModeration(JSON.parse(JSON.stringify(records)) as SocialModerationRecord[], ownerOf);
    assert.deepEqual([...restored.actions.values()].map(a => a.state), outcomes.map(o => o ? "reversed" : "active"));
    assert.equal(service.isHidden(target), outcomes.some(o => !o));
    assert.throws(() => replaySocialModeration([...records, records.at(-1)!], ownerOf));
  }), opts(50105));
});

test("promotional instructions remain revision-bound through generated edits and explicit changes", () => {
  fc.assert(fc.property(fc.array(fc.constantFrom("edit", "grant", "withdraw"), { minLength: 1, maxLength: 14 }), operations => {
    const { service, consent } = prepare(SocialBackend.memory(() => f.now));
    let post = service.publish(owner, postInput("synthetic social text"));
    let current: boolean | undefined;
    let count = 0;
    for (const op of operations) {
      if (op === "edit") { post = service.edit(owner, post.id, { text: "synthetic revised text" }); current = undefined; }
      else {
        const desired = op === "grant";
        if (current !== desired) count++;
        const saved = consent.set(owner, post.id, desired);
        assert.equal(saved.sequence, count);
        assert.equal(saved.postRevision, post.revision);
        current = desired;
      }
      assert.equal(consent.current(owner, post.id)?.granted, current);
      assert.equal(consent.history(owner, post.id).length, count);
      assert.deepEqual(promotionalReuseStatus(), { state: "unavailable", reason: "frontier-pending" });
    }
  }), opts(50106));
});

test("social feed scope is deterministic and separates generated viewer, kind and target tuples", () => {
  fc.assert(fc.property(ascii, ascii, (viewerId, targetId) => {
    const scope = socialFeedScope(viewerId, "asset", targetId);
    assert.equal(scope, socialFeedScope(viewerId, "asset", targetId));
    assert.notEqual(scope, socialFeedScope(viewerId + "_", "asset", targetId));
    assert.notEqual(scope, socialFeedScope(viewerId, "profile", targetId));
    assert.notEqual(scope, socialFeedScope(viewerId, "asset", targetId + "_"));
  }), opts(50107));
});

test("social composition reopens all three journals and refuses a torn moderation tail", () => {
  const dir = mkdtempSync(join(tmpdir(), "social-backend.synthetic."));
  try {
    const paths = { domain: join(dir, "domain.synthetic.jsonl"), moderation: join(dir, "moderation.synthetic.jsonl"), consent: join(dir, "consent.synthetic.jsonl") };
    assert.throws(() => SocialBackend.file({ ...paths, moderation: paths.domain }, () => f.now), /separate paths/);
    const backend = prepare(SocialBackend.file(paths, () => f.now));
    const post = backend.service.publish(owner, postInput("synthetic retained text"));
    backend.consent.set(owner, post.id, true);
    backend.moderation.moderate(moderator, { id: "synthetic-hide", target: { kind: "post", id: post.id }, action: "hide", ground: "spam", reason: "synthetic review" });
    const reopened = SocialBackend.file(paths, () => f.now);
    assert.equal(reopened.service.post(viewer, post.id), null);
    assert.deepEqual(reopened.service.feed(viewer, "home").items, []);
    assert.equal(reopened.consent.current(owner, post.id)?.granted, true);
    assert.deepEqual(reopened.service.ownHistory(owner, post.id), [post]);
    appendFileSync(paths.moderation, '{"synthetic":true,');
    const torn = readFileSync(paths.moderation);
    assert.throws(() => SocialBackend.file(paths, () => f.now));
    assert.deepEqual(readFileSync(paths.moderation), torn);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("social relationship and moderation refuse uncertain or absent observations", () => {
  const social = SocialService.memory(() => f.now, { moderation: { isHidden: () => { throw new Error("synthetic observation unavailable"); } } });
  // A non-present principal is not a known messaging relationship.
  assert.deepEqual(social.relationshipForMessaging(viewer, owner.principalId), { known: false, friends: false, blocked: false });
  social.upsertProfile(owner, profile("synthetic_owner"));
  const post = social.publish(owner, postInput("synthetic public text"));
  assert.throws(() => social.profile(viewer, owner.principalId), /observation unavailable/);
  assert.throws(() => social.post(viewer, post.id), /observation unavailable/);
  assert.throws(() => social.feed(viewer, "asset", asset.id), /observation unavailable/);
});

test("F14 reuse eligibility stays unavailable even after an explicit local instruction", () => {
  const { service, consent } = prepare(SocialBackend.memory(() => f.now));
  const post = service.publish(owner, postInput("synthetic post"));
  assert.equal(consent.set(owner, post.id, true).granted, true);
  assert.deepEqual(promotionalReuseStatus(), { state: "unavailable", reason: "frontier-pending" });
});
