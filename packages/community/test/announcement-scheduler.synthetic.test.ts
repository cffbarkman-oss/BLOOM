import assert from "node:assert/strict";
import test from "node:test";
import { AnnouncementScheduler, announcementModerationTargetId } from "../src/announcement-scheduler.js";
import { CreatorContent } from "../src/creator-content.js";
import { ModerationWorkspace, type ModerationAuditEntry, type ModerationWorkspaceTarget } from "../src/moderation-workspace.js";
import { InMemoryCommunityRepository } from "../src/repository.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

const owner = "synthetic-owner";
const project = f.project;
const otherProject = f.otherProject;
const announcement = "synthetic-announcement";
const target = { kind: "post", id: announcementModerationTargetId(project, announcement) } as const;
const reporter = f.actor("synthetic-reporter");
const moderator = f.actor("synthetic-moderator", [{ role: "bark-moderator" }]);
const reviewer = f.actor("synthetic-reviewer", [{ role: "independent-reviewer" }]);
const invalid = { name: "CreatorContentError", code: "invalid" };
const denied = { name: "CreatorContentError", code: "denied" };
const conflict = { name: "CreatorContentError", code: "conflict" };
const unavailable = { name: "CreatorContentError", code: "unavailable" };
const edit = (expectedVersion = 0, publishAt: number | null = f.now + 10, text = "Synthetic announcement") =>
  ({ expectedVersion, text, publishAt });

function setup(withModeration = true) {
  let at = f.now;
  let boundOwner: string | null = owner;
  let moderateOwner: string | null = owner;
  const content = new CreatorContent({
    synthetic: true, clock: () => at,
    ownerOf: id => [project, otherProject].includes(id) ? boundOwner : null,
    existingTickers: () => [],
  });
  const journal = new InMemoryCommunityRepository<ModerationAuditEntry>(() => new Date(at * 1000).toISOString());
  const workspace = new ModerationWorkspace(journal, {
    synthetic: true, clock: () => at,
    // Trusted synthetic target resolver, not caller-supplied authority.
    ownerOf: row => row.id === target.id || (row.kind === "profile" && row.id === owner) ? moderateOwner : null,
    canReport: (_actor, row) => row.id === target.id || (row.kind === "profile" && row.id === owner),
    contentOf: () => [{ kind: "text", text: "Synthetic announcement" }],
    reviewers: { isAssigned: (actor, scope, id) => actor === reviewer.principalId && scope === "moderation-workspace" && id === "synthetic-appeal" },
    slaSeconds: { low: 100, medium: 50, high: 10 },
  });
  const scheduler = new AnnouncementScheduler({ synthetic: true, content, clock: () => at, ...(withModeration ? { moderation: workspace } : {}) });
  function decide(action: "hide" | "restrict-posting" | "remove-from-listing" | "label", row: ModerationWorkspaceTarget = target) {
    workspace.report(reporter, { id: "synthetic-report", target: row, reasonCode: "spam",
      policyArea: "community", severity: "low", evidenceRefs: [] });
    workspace.decide(moderator, { reportId: "synthetic-report", id: "synthetic-decision", action, reason: "Synthetic manual review" });
  }
  return { scheduler, workspace, journal, content, decide,
    advance: (seconds: number) => { at = f.now + seconds; },
    owner: (id: string | null) => { boundOwner = id; },
    moderationOwner: (id: string | null) => { moderateOwner = id; } };
}

test("announcement edits retain private immutable history and schedule changes use the latest version", () => {
  const { scheduler, advance } = setup();
  const draft = scheduler.save(owner, project, announcement, "draft", edit(0, null));
  assert.equal(draft.status, "draft");
  assert.equal(draft.publication, null);
  assert.equal(draft.moderationTargetId, target.id);
  advance(2);
  const scheduled = scheduler.save(owner, project, announcement, "edit", edit(1, f.now + 20, "Updated synthetic note"));
  assert.equal(scheduled.status, "scheduled");
  assert.deepEqual(scheduled.revisions, [
    { version: 1, createdAt: f.now, text: "Synthetic announcement", publishAt: null },
    { version: 2, createdAt: f.now + 2, text: "Updated synthetic note", publishAt: f.now + 20 },
  ]);
  assert.throws(() => scheduler.save(owner, project, announcement, "stale", edit(1)), conflict);
  assert.throws(() => scheduler.publish(owner, project, announcement, "early", { expectedVersion: 2 }), conflict);
  (scheduled.revisions[0] as { text: string }).text = "mutated snapshot";
  advance(20);
  const due = scheduler.read(owner, project, announcement);
  assert.equal(due.status, "due");
  assert.equal(due.revisions[0]!.text, "Synthetic announcement");
  assert.equal(due.publication, null);
  assert.throws(() => scheduler.publish(owner, project, announcement, "stale-publish", { expectedVersion: 1 }), conflict);
  const published = scheduler.publish(owner, project, announcement, "publish", { expectedVersion: 2 });
  assert.equal(published.status, "published-local");
  assert.deepEqual(published.publication, { version: 2, publishedAt: f.now + 20 });
  assert.deepEqual(scheduler.publish(owner, project, announcement, "publish", { expectedVersion: 2 }), published);
  assert.throws(() => scheduler.publish(owner, project, announcement, "another-publish", { expectedVersion: 2 }), conflict);
  assert.throws(() => scheduler.save(owner, project, announcement, "replace-published", edit(2)), conflict);
});

test("announcement histories are owner and project scoped, including changed host bindings", () => {
  const { scheduler, content, owner: changeOwner } = setup();
  scheduler.save(owner, project, announcement, "create", edit());
  for (const principal of ["synthetic-other", "synthetic-admin"]) {
    assert.throws(() => scheduler.read(principal, project, announcement), denied);
    assert.throws(() => scheduler.save(principal, project, announcement, "create", edit()), denied);
    assert.throws(() => scheduler.publish(principal, project, announcement, "publish", { expectedVersion: 1 }), denied);
  }
  assert.throws(() => scheduler.read(owner, otherProject, announcement), denied);
  assert.notEqual(announcementModerationTargetId(otherProject, announcement), target.id);
  assert.throws(() => scheduler.save(owner, otherProject, announcement, "create", edit()), conflict);
  changeOwner("synthetic-other");
  assert.throws(() => scheduler.read(owner, project, announcement), denied);
  assert.throws(() => scheduler.read("synthetic-other", project, announcement), denied);
  assert.throws(() => content.read("synthetic-other", project), denied);
  changeOwner(null);
  assert.throws(() => scheduler.read(owner, project, announcement), denied);
});

test("empty schedules, markup, extra financial fields and noncanonical metadata are rejected", () => {
  const { scheduler } = setup();
  const inputs: unknown[] = [
    edit(0, f.now, ""), edit(0, f.now, "<b>markup</b>"), edit(0, f.now, "[link](https://example.test)"),
    edit(0, f.now, "x".repeat(4001)), edit(0, -1), edit(0, NaN), edit(0, 0.5), edit(0, -0), edit(-0),
    { ...edit(), fee: 1 }, { ...edit(), expectedVersion: "0" }, { expectedVersion: 0, text: "note" },
  ];
  for (const input of inputs) assert.throws(() => scheduler.save(owner, project, announcement, "invalid", input), invalid);
  assert.throws(() => scheduler.read(owner, project, announcement), denied);
  scheduler.save(owner, project, announcement, "valid", edit(0, null));
  assert.throws(() => scheduler.publish(owner, project, announcement, "publish", { expectedVersion: 1, supply: "1" }), invalid);
  assert.throws(() => scheduler.publish(owner, project, announcement, "publish", { expectedVersion: 1 }), conflict);
});

test("retry fingerprint binds exact revision and action and cannot rewrite current private history", () => {
  const { scheduler } = setup();
  scheduler.save(owner, project, announcement, "retry", edit());
  assert.throws(() => scheduler.save(owner, project, announcement, "retry", edit(0, f.now)), conflict);
  scheduler.save(owner, project, announcement, "edit", edit(1, f.now));
  assert.equal(scheduler.save(owner, project, announcement, "retry", edit()).revisions.length, 2);
  assert.throws(() => scheduler.publish(owner, project, announcement, "retry", { expectedVersion: 2 }), conflict);
});

test("missing moderation holds due announcements and cannot create publication", () => {
  const { scheduler, advance } = setup(false);
  const row = scheduler.save(owner, project, announcement, "create", edit());
  assert.equal(row.admission, "unavailable");
  assert.equal(row.status, "held");
  advance(100);
  assert.throws(() => scheduler.publish(owner, project, announcement, "publish", { expectedVersion: 1 }), unavailable);
  assert.equal(scheduler.read(owner, project, announcement).publication, null);
});

test("conservative Q04 admission holds URL-like text without external publication", () => {
  const { scheduler, advance } = setup();
  const row = scheduler.save(owner, project, announcement, "create", edit(0, f.now, "Read https://example.test"));
  assert.equal(row.admission, "hold");
  assert.equal(row.status, "held");
  assert.throws(() => scheduler.publish(owner, project, announcement, "publish", { expectedVersion: 1 }), denied);
  advance(1);
  const edited = scheduler.save(owner, project, announcement, "correct", edit(1, f.now, "Synthetic plain note"));
  assert.equal(edited.status, "due");
  assert.equal(edited.revisions.length, 2);
});

test("prompt-66 active hide, remove-from-listing and profile posting restriction prevent publication", () => {
  for (const action of ["hide", "remove-from-listing", "restrict-posting"] as const) {
    const { scheduler, decide, advance } = setup();
    scheduler.save(owner, project, announcement, "create", edit());
    decide(action, action === "restrict-posting" ? { kind: "profile", id: owner } : target);
    advance(20);
    const held = scheduler.read(owner, project, announcement);
    assert.equal(held.status, "held", action);
    assert.equal(held.admission, "deny", action);
    assert.throws(() => scheduler.publish(owner, project, announcement, "publish", { expectedVersion: 1 }), denied);
    assert.equal(scheduler.save(owner, project, announcement, "edit", edit(1, f.now)).status, "held");
  }
});

test("moderation overturn may permit a new local publication but replay never restores hidden status", () => {
  const { scheduler, workspace, decide, advance } = setup();
  scheduler.save(owner, project, announcement, "create", edit(0, f.now));
  decide("hide");
  assert.throws(() => scheduler.publish(owner, project, announcement, "publish", { expectedVersion: 1 }), denied);
  workspace.appeal(f.actor(owner), { reportId: "synthetic-report", id: "synthetic-appeal", reason: "Synthetic appeal" });
  workspace.reviewAppeal(reviewer, { reportId: "synthetic-report", id: "synthetic-review", outcome: "overturned", reason: "Synthetic review" });
  const published = scheduler.publish(owner, project, announcement, "publish", { expectedVersion: 1 });
  assert.equal(published.status, "published-local");
  advance(1);
  workspace.report(reporter, { id: "synthetic-second-report", target, reasonCode: "spam",
    policyArea: "community", severity: "low", evidenceRefs: [] });
  workspace.decide(moderator, { reportId: "synthetic-second-report", id: "synthetic-second-decision",
    action: "hide", reason: "Synthetic review" });
  const replay = scheduler.publish(owner, project, announcement, "publish", { expectedVersion: 1 });
  assert.equal(replay.status, "held");
  assert.deepEqual(replay.publication, published.publication);
});

test("moderation owner mismatch or clock regression never becomes affirmative admission", () => {
  const { scheduler, decide, moderationOwner, advance } = setup();
  scheduler.save(owner, project, announcement, "create", edit());
  decide("hide");
  moderationOwner("synthetic-other");
  advance(20);
  assert.equal(scheduler.read(owner, project, announcement).admission, "unavailable");
  assert.throws(() => scheduler.publish(owner, project, announcement, "publish", { expectedVersion: 1 }), unavailable);
  advance(19);
  assert.throws(() => scheduler.read(owner, project, announcement), unavailable);
});

test("announcement revision limit fails closed without truncating the private history", () => {
  const { scheduler } = setup();
  for (let i = 0; i < 32; i++) scheduler.save(owner, project, announcement, "edit-" + i, edit(i));
  assert.throws(() => scheduler.save(owner, project, announcement, "too-many", edit(32)), unavailable);
  assert.equal(scheduler.read(owner, project, announcement).revisions.length, 32);
});

test("a queued report or neutral label alone is not a safety verdict or publication block", () => {
  const { scheduler, workspace } = setup();
  scheduler.save(owner, project, announcement, "create", edit(0, f.now));
  workspace.report(reporter, { id: "synthetic-report", target, reasonCode: "spam",
    policyArea: "community", severity: "low", evidenceRefs: [] });
  assert.equal(scheduler.read(owner, project, announcement).admission, "allow");
  workspace.decide(moderator, { reportId: "synthetic-report", id: "synthetic-label", action: "label", reason: "Synthetic review" });
  assert.equal(scheduler.read(owner, project, announcement).admission, "allow");
  assert.equal(scheduler.publish(owner, project, announcement, "publish", { expectedVersion: 1 }).status, "published-local");
});

test.todo("TODO(frontier: F14): approved public creator communication, retention and publication review before any external delivery");

test("Q05 scheduled publication refuses new and replayed markers outside test; private draft reads remain", () => {
  const { scheduler } = setup();
  scheduler.save(owner, project, announcement, "draft", edit(0, f.now));
  const publication = scheduler.publish(owner, project, announcement, "publish", { expectedVersion: 1 });
  const another = "synthetic-another-announcement";
  const draft = scheduler.save(owner, project, another, "another-draft", edit(0, f.now));
  const prior = process.env.BARK_FRONTIER_PROFILE;
  try {
    for (const profile of ["localnet", "devnet", "production", ""]) {
      process.env.BARK_FRONTIER_PROFILE = profile;
      assert.throws(() => scheduler.publish(owner, project, announcement, "publish", { expectedVersion: 1 }), { code: "compliance-pending" });
      assert.throws(() => scheduler.publish(owner, project, another, "new-publish", { expectedVersion: 1 }), { code: "compliance-pending" });
      assert.deepEqual(scheduler.read(owner, project, announcement), publication);
      assert.deepEqual(scheduler.read(owner, project, another), draft);
    }
  } finally {
    if (prior === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = prior;
  }
});
