import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { FileCommunityRepository, InMemoryCommunityRepository, type CommunityRepository } from "../src/repository.js";
import {
  SocialModerationService, replaySocialModeration, type SocialModerationInput, type SocialModerationRecord,
} from "../src/social-moderation.js";
import type { SocialTarget } from "../src/social-types.js";
import { SocialService } from "../src/social.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

const clock = () => f.now;
const iso = () => new Date(f.now * 1000).toISOString();
const owner = f.actor("synthetic-author");
const stranger = f.actor("synthetic-stranger");
const moderator = f.actor("synthetic-moderator", [{ role: "bark-moderator" }]);
const reviewer = f.actor("synthetic-reviewer", [{ role: "independent-reviewer" }]);
const profile: SocialTarget = { kind: "profile", id: owner.principalId };
const post: SocialTarget = { kind: "post", id: "synthetic-post" };
const other: SocialTarget = { kind: "post", id: "synthetic-other-post" };
const duplicateIdPost: SocialTarget = { kind: "post", id: profile.id };
const ownerOf = (target: SocialTarget): string | null => {
  if (target.kind === "profile" && target.id === profile.id) return owner.principalId;
  if (target.kind === "post" && (target.id === post.id || target.id === duplicateIdPost.id)) return owner.principalId;
  if (target.kind === "post" && target.id === other.id) return stranger.principalId;
  return null;
};
const action = (target: SocialTarget, id = "synthetic-action"): SocialModerationInput => ({
  id, target, action: "hide", ground: "spam", reason: "synthetic reported repetition",
});
const assigned = {
  isAssigned(id: string, scope: string, appealId: string) {
    return id === reviewer.principalId && scope === "social" && appealId === "synthetic-appeal";
  },
};
const denied = { name: "SocialModerationDenied" };

function setup() {
  const repo = new InMemoryCommunityRepository<SocialModerationRecord>(iso);
  const service = new SocialModerationService(repo, ownerOf, clock, assigned);
  return { repo, service };
}

test("social moderator scope is global, never an implied project room grant or creator role", () => {
  const { repo, service } = setup();
  for (const target of [profile, post]) {
    for (const identity of [
      owner, reviewer,
      f.actor("synthetic-creator", [{ role: "creator", projectId: "social" }]),
      f.actor("synthetic-project-moderator", [{ role: "project-moderator", projectId: "social" }]),
      { ...moderator, credential: { id: "synthetic-admin-credential", scopes: ["admin"] as ["admin"] } },
    ]) assert.throws(() => service.moderate(identity, action(target)), denied);
  }
  assert.throws(() => service.moderate(moderator, action({ kind: "profile", id: "synthetic-nonexistent" })), denied);
  assert.throws(() => service.moderate(moderator, { ...action(post), ground: "unsupported" as SocialModerationInput["ground"] }), denied);
  const forged = { ...action(post), affectedId: stranger.principalId };
  assert.throws(() => service.moderate(moderator, forged), denied);
  assert.equal(repo.all().length, 0);
  assert.equal(service.isHidden(post), false);
  assert.equal(service.moderate(moderator, action(post)).affectedId, owner.principalId);
  assert.equal(service.isHidden(post), true);
});

test("profile/post actions have separate targets and all active hides lift independently", () => {
  const { repo, service } = setup();
  service.moderate(moderator, action(profile));
  service.moderate(moderator, action(post, "synthetic-hide-post"));
  service.moderate(moderator, { ...action(post, "synthetic-remove-post"), action: "remove", ground: "harassment" });
  service.moderate(moderator, action(other, "synthetic-other-action"));
  assert.equal(service.isHidden(profile), true);
  assert.equal(service.isHidden(post), true);
  assert.equal(service.isHidden(duplicateIdPost), false);
  assert.deepEqual(service.ownActions(owner).map(item => item.action.id),
    ["synthetic-action", "synthetic-hide-post", "synthetic-remove-post"]);
  assert.deepEqual(service.ownActions(stranger).map(item => item.action.id), ["synthetic-other-action"]);
  assert.deepEqual(service.ownActions(reviewer), []);

  // Detached states cannot lift the persisted moderation action.
  const snapshot = service.ownActions(owner);
  (snapshot[0]!.action.target as { id: string }).id = "synthetic-injected";
  assert.equal(service.isHidden(profile), true);
  assert.throws(() => service.reverse(owner, "synthetic-no-permission", "synthetic-action", "synthetic reversal"), denied);
  service.reverse(moderator, "synthetic-reverse-post-1", "synthetic-hide-post", "synthetic withdrawal");
  assert.equal(service.isHidden(post), true);
  service.reverse(moderator, "synthetic-reverse-post-2", "synthetic-remove-post", "synthetic withdrawal");
  assert.equal(service.isHidden(post), false);
  assert.equal(service.isHidden(profile), true);
  service.reverse(moderator, "synthetic-reverse-profile", "synthetic-action", "synthetic withdrawal");
  assert.equal(service.isHidden(profile), false);
  assert.equal(service.isHidden(other), true);
  assert.equal(repo.all().length, 7);
});

test("affected principal may appeal hidden content; only an assigned independent reviewer can decide", () => {
  const { repo, service } = setup();
  const hide = service.moderate(moderator, action(profile));
  assert.throws(() => service.appeal(stranger, "synthetic-wrong-appellant", hide.id, "synthetic dispute"), denied);
  const appeal = service.appeal(owner, "synthetic-appeal", hide.id, "synthetic dispute");
  assert.ok(service.isHidden(profile));
  assert.throws(() => service.appeal(owner, "synthetic-duplicate-appeal", hide.id, "synthetic dispute"), denied);
  assert.throws(() => service.reverse(moderator, "synthetic-reversal", hide.id, "synthetic reversal during appeal"), denied);
  assert.deepEqual(service.ownAppeals(stranger), []);
  assert.deepEqual(service.ownAppeals(owner), [{ state: "pending", appeal }]);

  const unassigned = new SocialModerationService(repo, ownerOf, clock);
  assert.throws(() => unassigned.reviewCase(reviewer, appeal.id), denied);
  const reviewEveryone = new SocialModerationService(repo, ownerOf, clock, { isAssigned: () => true });
  for (const identity of [
    f.actor(moderator.principalId, reviewer.roles),
    f.actor(owner.principalId, reviewer.roles),
    f.actor(reviewer.principalId, [...reviewer.roles, { role: "bark-moderator" }]),
    f.actor(reviewer.principalId, [...reviewer.roles, { role: "project-moderator", projectId: f.otherProject }]),
    f.actor(reviewer.principalId, [...reviewer.roles, { role: "creator", projectId: f.otherProject }]),
  ]) {
    // New credentials do not change the principal-level conflict.
    const rotated = { ...identity, credential: { ...identity.credential, id: "synthetic-rotated-credential" } };
    assert.throws(() => reviewEveryone.reviewCase(rotated, appeal.id), denied);
    assert.throws(() => reviewEveryone.decide(rotated, "synthetic-unauthorized-decision", appeal.id, "overturned", "synthetic review"), denied);
  }
  assert.throws(() => service.reviewCase(f.actor("synthetic-unassigned-reviewer", reviewer.roles), appeal.id), denied);
  assert.deepEqual(service.reviewCase(reviewer, appeal.id), { appeal, action: hide });
  service.decide(reviewer, "synthetic-decision", appeal.id, "overturned", "synthetic review");
  assert.equal(service.isHidden(profile), false);
  assert.equal(service.ownActions(owner)[0]?.state, "reversed");
  assert.equal(service.ownAppeals(owner)[0]?.state, "decided");
  assert.throws(() => service.reviewCase(reviewer, appeal.id), denied);
  assert.throws(() => service.decide(reviewer, "synthetic-second-decision", appeal.id, "upheld", "synthetic review"), denied);
  assert.equal(repo.all().length, 3);
});

test("file reopen retains independently upheld and overturned actions and prior revisions", () => {
  const dir = mkdtempSync(join(tmpdir(), "social-moderation-synthetic-"));
  try {
    const path = join(dir, "moderation.synthetic.jsonl");
    const repo = new FileCommunityRepository<SocialModerationRecord>(path, iso);
    const reviewers = { isAssigned: () => true };
    const service = new SocialModerationService(repo, ownerOf, clock, reviewers);
    const hide = service.moderate(moderator, action(post));
    const remove = service.moderate(moderator, { ...action(post, "synthetic-second"), action: "remove" });
    service.appeal(owner, "synthetic-upheld", hide.id, "synthetic dispute");
    service.decide(reviewer, "synthetic-upheld-decision", "synthetic-upheld", "upheld", "synthetic review");
    service.appeal(owner, "synthetic-overturned", remove.id, "synthetic dispute");
    service.decide(reviewer, "synthetic-overturned-decision", "synthetic-overturned", "overturned", "synthetic review");
    const reopened = new FileCommunityRepository<SocialModerationRecord>(path, iso);
    const again = new SocialModerationService(reopened, ownerOf, clock, reviewers);
    assert.deepEqual(again.ownActions(owner), service.ownActions(owner));
    assert.deepEqual(again.ownAppeals(owner), service.ownAppeals(owner));
    assert.equal(again.isHidden(post), true);
    again.reverse(moderator, "synthetic-final-reversal", hide.id, "synthetic withdrawal");
    assert.equal(again.isHidden(post), false);
    assert.deepEqual(reopened.all().slice(0, 6), repo.all());
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("inconsistent old social moderation records fail closed even after a reversal", () => {
  const { repo, service } = setup();
  service.moderate(moderator, action(post));
  service.reverse(moderator, "synthetic-reverse", "synthetic-action", "synthetic withdrawal");
  const history = repo.all();
  const first = history[0]!;
  const second = history[1]!;
  if (first.kind !== "moderation" || second.kind !== "reversal") throw new Error("Unexpected synthetic moderation journal");
  const badRecords: readonly SocialModerationRecord[][] = [
    [{ ...first, action: { ...first.action, affectedId: stranger.principalId } }, second],
    [{ ...first, action: { ...first.action, role: "creator" as unknown as "bark-moderator" } }, second],
    [{ ...first, action: { ...first.action, target: { kind: "post", id: "synthetic-missing" } } }, second],
    [{ ...first, action: Object.assign({}, first.action, { extra: true }) }, second],
    [first, { ...second, reversal: { ...second.reversal, role: "independent-reviewer" } }],
    [first, first],
  ];
  for (const bad of badRecords) assert.throws(() => replaySocialModeration(bad, ownerOf));
  const corrupt = new InMemoryCommunityRepository<SocialModerationRecord>(iso);
  corrupt.append(badRecords[0]![0]!);
  corrupt.append(second);
  assert.throws(() => new SocialModerationService(corrupt, ownerOf, clock));
  // A new malformed entry on a still-open trusted journal cannot make prior actions visible.
  repo.append({ id: "synthetic-malformed", kind: "reversal", actionId: "synthetic-missing", reversal: second.reversal });
  assert.throws(() => service.isHidden(post));
  assert.throws(() => service.ownActions(owner));
});

test("ambiguous moderation persistence poisons reads and writes until validated reopen", () => {
  const underlying = new InMemoryCommunityRepository<SocialModerationRecord>(iso);
  let mode: "before" | "after" | "ok" = "before" as "before" | "after" | "ok";
  const repo: CommunityRepository<SocialModerationRecord> = {
    all: () => underlying.all(), get: id => underlying.get(id),
    append(record) {
      if (mode === "before") throw new Error("Synthetic storage unavailable");
      underlying.append(record);
      if (mode === "after") throw new Error("Synthetic acknowledgment lost");
    },
  };
  let service = new SocialModerationService(repo, ownerOf, clock);
  assert.throws(() => service.moderate(moderator, action(post)), /storage unavailable/);
  assert.equal(underlying.all().length, 0);
  assert.throws(() => service.isHidden(post), /outcome unknown/);
  assert.throws(() => service.ownActions(owner), /outcome unknown/);
  assert.throws(() => service.moderate(moderator, action(post)), /outcome unknown/);
  // Underlying test repository is authoritative in-memory storage. A file
  // operator must reopen a fresh FileCommunityRepository and validate it.
  mode = "after";
  service = new SocialModerationService(repo, ownerOf, clock);
  assert.equal(service.isHidden(post), false);
  assert.throws(() => service.moderate(moderator, action(post)), /acknowledgment lost/);
  assert.equal(underlying.all().length, 1);
  assert.throws(() => service.isHidden(post), /outcome unknown/);
  service = new SocialModerationService(repo, ownerOf, clock);
  assert.equal(service.isHidden(post), true);
  mode = "before";
  assert.throws(() => service.reverse(moderator, "synthetic-reverse", "synthetic-action", "synthetic withdrawal"), /storage unavailable/);
  assert.throws(() => service.isHidden(post), /outcome unknown/);
  assert.equal(new SocialModerationService(repo, ownerOf, clock).isHidden(post), true);
});

test("social moderation gates actual profile, direct post and asset/profile feeds; appeal never republishes private content", () => {
  const journal = new InMemoryCommunityRepository<SocialModerationRecord>(iso);
  let moderation: SocialModerationService;
  const social = SocialService.memory(clock, { moderation: { isHidden: target => moderation.isHidden(target) } });
  moderation = new SocialModerationService(journal, target => social.ownerOf(target), clock, assigned);
  social.upsertProfile(owner, { handle: "synthetic_owner", displayName: "Synthetic owner", bio: "", privacy: { visibility: "public" } });
  const published = social.publish(owner, { kind: "ruff", text: "Synthetic ruff", link: { kind: "asset", id: "synthetic-asset" }, visibility: "public" });
  social.upsertProfile(stranger, { handle: "synthetic_stranger", displayName: "Synthetic stranger", bio: "" });
  const privatePost = social.publish(owner, { kind: "thesis", text: "Private synthetic thesis", link: { kind: "asset", id: "synthetic-asset" } });
  assert.equal(social.profile(stranger, owner.principalId)?.id, owner.principalId);
  assert.equal(social.post(stranger, published.id)?.id, published.id);
  assert.equal(social.post(stranger, privatePost.id), null);
  assert.deepEqual(social.feed(stranger, "asset", "synthetic-asset").items.map(item => item.id), [published.id]);
  assert.deepEqual(social.feed(stranger, "profile", owner.principalId).items.map(item => item.id), [published.id]);

  moderation.moderate(moderator, action({ kind: "post", id: published.id }, "synthetic-post-hide"));
  assert.equal(social.post(stranger, published.id), null);
  assert.deepEqual(social.feed(stranger, "asset", "synthetic-asset").items, []);
  moderation.reverse(moderator, "synthetic-post-reversal", "synthetic-post-hide", "Synthetic review");
  assert.equal(social.post(stranger, published.id)?.id, published.id);

  moderation.moderate(moderator, action(profile));
  assert.equal(social.profile(stranger, owner.principalId), null);
  assert.equal(social.post(stranger, published.id), null);
  assert.deepEqual(social.feed(stranger, "profile", owner.principalId).items, []);
  assert.deepEqual(social.feed(stranger, "asset", "synthetic-asset").items, []);
  moderation.appeal(owner, "synthetic-appeal", "synthetic-action", "Synthetic dispute");
  moderation.decide(reviewer, "synthetic-decision", "synthetic-appeal", "overturned", "Synthetic review");
  assert.equal(social.profile(stranger, owner.principalId)?.id, owner.principalId);
  assert.deepEqual(social.feed(stranger, "asset", "synthetic-asset").items.map(item => item.id), [published.id]);
  assert.equal(social.post(stranger, privatePost.id), null);
});

test("social moderation audit time never moves backwards across independent targets or reversals", () => {
  let now = f.now;
  const repo = new InMemoryCommunityRepository<SocialModerationRecord>(iso);
  const service = new SocialModerationService(repo, ownerOf, () => now);
  service.moderate(moderator, action(profile));
  now -= 1;
  assert.throws(() => service.moderate(moderator, action(post, "synthetic-other-action")), denied);
  now += 2;
  service.moderate(moderator, action(post, "synthetic-other-action"));
  now -= 1;
  assert.throws(() => service.reverse(moderator, "synthetic-time-shift", "synthetic-action", "synthetic reversal"), denied);
  assert.equal(repo.all().length, 2);
  assert.equal(service.isHidden(profile), true);
});
