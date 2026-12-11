import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryCommunityRepository, ModerationService, canPublish, isRestricted, isVisible, permitsModeration, replayCommunity } from "../src/index.js";
import type { CommunityRecord, ModerationRole } from "../src/index.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

const clock = () => f.now;
const owner = f.actor("synthetic-owner", [{ role: "creator", projectId: f.project }]);
const author = f.actor("synthetic-author");
const reviewer = f.actor("synthetic-reviewer", [{ role: "independent-reviewer" }]);
const bark = f.actor("synthetic-bark", [{ role: "bark-moderator" }]);

function setup() {
  const repo = new InMemoryCommunityRepository<CommunityRecord>(() => new Date(f.now * 1000).toISOString());
  repo.append(f.post());
  const service = new ModerationService(repo, clock, { isAssigned: () => true });
  return { repo, service };
}

function hide(service: ModerationService, id = "synthetic-action") {
  return service.moderate(owner, { id, projectId: f.project, role: "creator", action: "hide",
    target: { kind: "post", postId: "synthetic-post" }, ground: "spam", reason: "reported repeated text" });
}

test("role-by-action matrix is closed and least-privilege", () => {
  const expected: Record<ModerationRole, string[]> = {
    creator: ["hide:chat", "remove:chat", "restrict:participant"],
    "project-moderator": ["hide:chat", "remove:chat", "restrict:participant"],
    "bark-moderator": ["hide:chat", "remove:chat", "restrict:participant", "hide:announcement", "remove:announcement"],
    "independent-reviewer": [],
  };
  for (const role of Object.keys(expected) as ModerationRole[]) {
    for (const action of ["hide", "remove", "restrict"] as const) {
      for (const target of ["chat", "announcement", "participant"] as const) {
        assert.equal(permitsModeration(role, action, target), expected[role].includes(action + ":" + target));
      }
    }
  }
});

test("announcements and chat require distinct explicit project grants", () => {
  assert.equal(canPublish(owner, "announcement", f.project), true);
  assert.equal(canPublish(owner, "announcement", f.otherProject), false);
  assert.equal(canPublish(author, "announcement", f.project), false);
  assert.equal(canPublish(author, "chat", f.project), true);
  assert.equal(canPublish(author, "chat", f.otherProject), false);
  assert.equal(canPublish(bark, "announcement", f.project), false);
  assert.throws(() => canPublish({ ...owner, credential: { id: "synthetic", scopes: ["admin", "trade"] } }, "announcement", f.project));
});

test("role grant and actual stored target project are enforced", () => {
  const { repo, service } = setup();
  repo.append(f.post("announcement", "synthetic-announcement"));
  repo.append(f.post("chat", "synthetic-foreign", f.otherProject));
  const attempt = (postId: string, projectId: string, role: ModerationRole = "creator") =>
    service.moderate(owner, { id: "synthetic-attempt", projectId, role, action: "remove",
      target: { kind: "post", postId }, ground: "spam", reason: "reported" });
  assert.throws(() => attempt("synthetic-foreign", f.otherProject), /not granted/);
  assert.throws(() => attempt("synthetic-foreign", f.project), /not found/);
  assert.throws(() => attempt("synthetic-announcement", f.project), /cannot moderate/);
  assert.throws(() => attempt("synthetic-post", f.project, "bark-moderator"), /not granted/);
  assert.equal(repo.all().length, 3);
});

test("appeal requires affected appellant and independent assigned principal even with rotated credentials", () => {
  const { repo, service } = setup();
  const action = hide(service);
  assert.throws(() => service.appeal(owner, "synthetic-wrong-appeal", action.id, "wrong person"));
  const appeal = service.appeal(author, "synthetic-appeal", action.id, "dispute");
  assert.throws(() => service.appeal(author, "synthetic-duplicate", action.id, "duplicate"));
  const rotated = f.actor(owner.principalId, [{ role: "independent-reviewer" }]);
  assert.throws(() => service.decide({ ...rotated, credential: { ...rotated.credential, id: "synthetic-rotated" } },
    "synthetic-decision", appeal.id, "overturned", "review"), /Independent reviewer required/);
  assert.throws(() => new ModerationService(repo, clock).decide(reviewer, "synthetic-decision", appeal.id, "overturned", "review"), /assigned/i);
  assert.throws(() => service.decide(f.actor(author.principalId, [{ role: "independent-reviewer" }]),
    "synthetic-decision", appeal.id, "overturned", "review"), /Independent reviewer required/);
  assert.throws(() => service.reverse(owner, "synthetic-reverse", action.id, "creator", "withdraw"), /pending/i);
  service.decide(reviewer, "synthetic-decision", appeal.id, "overturned", "reviewed");
  const state = replayCommunity(repo.all());
  assert.equal(state.appeals.get(appeal.id)?.state, "decided");
  assert.equal(state.actions.get(action.id)?.state, "reversed");
  assert.equal(isVisible(state, state.posts.get("synthetic-post")!), true);
  assert.equal(repo.all().length, 4);
  assert.throws(() => service.decide(reviewer, "synthetic-second-decision", appeal.id, "upheld", "again"));
});

test("reversible actions retain audit originals; overlapping actions lift independently", () => {
  const { repo, service } = setup();
  hide(service);
  service.moderate(bark, { id: "synthetic-remove", projectId: f.project, role: "bark-moderator", action: "remove",
    target: { kind: "post", postId: "synthetic-post" }, ground: "harassment", reason: "reported" });
  let state = replayCommunity(repo.all());
  assert.equal(isVisible(state, state.posts.get("synthetic-post")!), false);
  service.reverse(owner, "synthetic-reverse-1", "synthetic-action", "creator", "withdraw");
  state = replayCommunity(repo.all());
  assert.equal(isVisible(state, state.posts.get("synthetic-post")!), false);
  service.reverse(bark, "synthetic-reverse-2", "synthetic-remove", "bark-moderator", "withdraw");
  state = replayCommunity(repo.all());
  assert.equal(isVisible(state, state.posts.get("synthetic-post")!), true);
  assert.deepEqual(repo.get("synthetic-post"), f.post());
  assert.equal(repo.all().length, 5);
});

test("restriction is project-scoped and does not hide historical messages", () => {
  const { repo, service } = setup();
  service.moderate(owner, { id: "synthetic-restrict", projectId: f.project, role: "creator", action: "restrict",
    target: { kind: "participant", principalId: author.principalId }, ground: "spam", reason: "reported" });
  const state = replayCommunity(repo.all());
  assert.equal(isRestricted(state, f.project, author.principalId), true);
  assert.equal(isRestricted(state, f.otherProject, author.principalId), false);
  assert.equal(isVisible(state, state.posts.get("synthetic-post")!), true);
});
