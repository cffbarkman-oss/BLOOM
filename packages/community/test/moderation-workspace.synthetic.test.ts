import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FileCommunityRepository, InMemoryCommunityRepository, type CommunityRepository } from "../src/repository.js";
import {
  MODERATION_WORKSPACE_POLICY_VERSION, POLICY_PENDING, ModerationWorkspace, verifyModerationAudit,
  type ModerationAuditEntry, type ModerationWorkspaceOptions, type ReportInput,
} from "../src/moderation-workspace.js";
import type { CommunityIdentity } from "../src/types.js";
import { fixture as f } from "./fixtures/community.synthetic.js";

const reporter = f.actor("synthetic-reporter");
const owner = f.actor("synthetic-affected");
const moderator = f.actor("synthetic-moderator", [{ role: "bark-moderator" }]);
const independent = f.actor("synthetic-reviewer", [{ role: "independent-reviewer" }]);
const admin: CommunityIdentity = { ...f.actor("synthetic-admin"), credential: { id: "admin-credential", scopes: ["read", "admin"] } };
const outsider = f.actor("synthetic-outsider");
const post = { kind: "post", id: "synthetic-post" } as const;
const profile = { kind: "profile", id: owner.principalId } as const;
const token = { kind: "token", id: "synthetic-token" } as const;
const launch = { kind: "launch", id: "synthetic-launch" } as const;
const hidden = { kind: "post", id: "synthetic-private" } as const;
const denied = { name: "ModerationWorkspaceError", code: "denied" };
const invalid = { name: "ModerationWorkspaceError", code: "invalid" };
const conflict = { name: "ModerationWorkspaceError", code: "conflict" };
const unavailable = { name: "ModerationWorkspaceError", code: "unavailable" };
const input = (id = "report-a", target: ReportInput["target"] = post): ReportInput => ({
  id, target, reasonCode: "spam", policyArea: "community", severity: "medium", evidenceRefs: ["synthetic-private-ref"],
});
const reason = "synthetic manual review";
const decision = (reportId = "report-a", id = "decision-a", action = "hide" as const) => ({ reportId, id, action, reason });

function setup() {
  let at = f.now;
  let cannotRead = false;
  let currentOwner: string | null = owner.principalId;
  const iso = () => new Date(at * 1000).toISOString();
  const options: ModerationWorkspaceOptions = {
    synthetic: true, clock: () => at,
    ownerOf: target => [post.id, profile.id, token.id, launch.id, hidden.id].includes(target.id) ? currentOwner : null,
    canReport: (_identity, target) => !cannotRead && target.id !== hidden.id,
    contentOf: () => [{ kind: "text", text: "synthetic content" }],
    slaSeconds: { low: 100, medium: 50, high: 10 },
    reviewers: { isAssigned: (actorId, scope, appealId) =>
      actorId === independent.principalId && scope === "moderation-workspace" && appealId === "appeal-a" },
  };
  const repo = new InMemoryCommunityRepository<ModerationAuditEntry>(iso);
  const service = new ModerationWorkspace(repo, options);
  return { repo, service, iso, options, setTime: (seconds: number) => { at = seconds; },
    denyTargets: () => { cannotRead = true; }, changeOwner: (id: string | null) => { currentOwner = id; } };
}

test("workspace reports and queue omit private reporter and evidence", () => {
  const { repo, service } = setup();
  assert.deepEqual(service.report(reporter, input()), { id: "report-a" });
  assert.deepEqual(service.report(reporter, { ...input("report-b"), severity: "high", policyArea: "identity" }), { id: "report-b" });
  const queue = service.queue(moderator);
  assert.equal(queue.length, 2);
  assert.deepEqual(queue[0], {
    synthetic: true, report: { id: "report-a", target: post, reasonCode: "spam", policyArea: "community",
      severity: "medium", createdAt: f.now, dueAt: f.now + 50, evidenceCount: 1 },
    status: "queued", overdue: false, decision: null, appeal: null,
  });
  assert.equal(JSON.stringify(queue).includes(reporter.principalId), false);
  assert.equal(JSON.stringify(queue).includes("synthetic-private-ref"), false);
  assert.deepEqual(service.queue(admin, { policyArea: "identity", severity: "high" }).map(c => c.report.id), ["report-b"]);
  assert.deepEqual(service.cases(owner), []);
  for (const actor of [owner, reporter, outsider, f.actor("project", [{ role: "project-moderator", projectId: "moderation-workspace" }])]) {
    assert.throws(() => service.queue(actor), denied);
  }
  const report = repo.get("report-a")!.event;
  assert.equal(report.kind, "report");
  assert.equal(report.kind === "report" && report.reporterId, reporter.principalId);
  assert.deepEqual(report.kind === "report" && report.evidenceRefs, ["synthetic-private-ref"]);
});

test("report intake denies private, unknown and revoked targets", () => {
  const { repo, service, denyTargets } = setup();
  assert.throws(() => service.report(reporter, input("hidden", hidden)), denied);
  assert.throws(() => service.report(reporter, input("absent", { kind: "post", id: "synthetic-absent" })), denied);
  assert.throws(() => service.report(reporter, { ...input(), reporterId: owner.principalId } as ReportInput), invalid);
  assert.throws(() => service.report(reporter, { ...input(), policyArea: "unexpected" } as unknown as ReportInput), invalid);
  service.report(reporter, input());
  denyTargets();
  assert.throws(() => service.report(reporter, input()), denied);
  assert.equal(repo.all().length, 1);
});

test("same report retries match content and stable principal", () => {
  const { repo, service } = setup();
  service.report(reporter, input());
  const rotated = { ...reporter, credential: { id: "rotated", scopes: reporter.credential.scopes } };
  assert.deepEqual(service.report(rotated, input()), { id: "report-a" });
  assert.throws(() => service.report(outsider, input()), conflict);
  assert.throws(() => service.report(reporter, { ...input(), severity: "low" }), conflict);
  assert.equal(repo.all().length, 1);
  assert.equal(verifyModerationAudit(repo.all()).count, 1);
});

test("reviewer cannot decide own report or target", () => {
  const { repo, service } = setup();
  const promotedReporter = { ...reporter, roles: moderator.roles, credential: { ...reporter.credential, id: "rotated" } };
  const promotedOwner = { ...owner, roles: moderator.roles };
  service.report(reporter, input());
  for (const actor of [admin, independent, outsider, promotedReporter, promotedOwner,
    f.actor("project", [{ role: "project-moderator", projectId: "moderation-workspace" }])]) {
    assert.throws(() => service.decide(actor, decision()), denied);
  }
  assert.deepEqual(service.queue(promotedReporter), []);
  assert.deepEqual(service.queue(promotedOwner), []);
  assert.equal(repo.all().length, 1);
  assert.equal(service.isHidden(post), false);
  const decided = service.decide(moderator, decision());
  assert.equal(decided.status, "decided");
  assert.equal(decided.decision!.policyVersion, MODERATION_WORKSPACE_POLICY_VERSION);
  assert.equal(decided.decision!.reviewerId, moderator.principalId);
  assert.equal(service.isHidden(post), true);
  assert.deepEqual(service.cases(owner), [decided]);
  assert.deepEqual(service.cases(outsider), []);
  assert.deepEqual(service.decide(moderator, decision()), decided);
  assert.throws(() => service.decide(moderator, { ...decision(), reason: "changed" }), conflict);
  assert.equal(repo.all().length, 2);
});

test("actions affect only their content scope", () => {
  const { service } = setup();
  service.report(reporter, input("label-report", post));
  service.report(reporter, input("listing-report", post));
  service.report(reporter, input("restrict-report", profile));
  service.decide(moderator, { ...decision("label-report", "label-action"), action: "label" });
  assert.deepEqual(service.labels(post), ["spam"]);
  assert.deepEqual(service.labels(profile), []);
  assert.equal(service.isHidden(post), false);
  service.decide(moderator, { ...decision("listing-report", "listing-action"), action: "remove-from-listing" });
  assert.equal(service.isRemovedFromListings(post), true);
  assert.equal(service.isHidden(post), false);
  service.decide(moderator, { ...decision("restrict-report", "restriction"), action: "restrict-posting" });
  assert.equal(service.isPostingRestricted(owner.principalId), true);
  assert.equal(service.isPostingRestricted(outsider.principalId), false);
  service.report(reporter, input());
  assert.throws(() => service.decide(moderator, { ...decision(), action: "restrict-posting" }), invalid);
  assert.throws(() => service.decide(moderator, { ...decision(), action: "other" } as unknown as ReturnType<typeof decision>), invalid);
});

test("token and launch decisions only record policy escalation", () => {
  const { service } = setup();
  for (const target of [token, launch]) {
    for (const action of ["hide", "label", "restrict-posting", "remove-from-listing", "escalated"] as const) {
      const id = target.kind + "-" + action;
      service.report(reporter, input(id, target));
      const item = service.decide(moderator, { reportId: id, id: id + "-decision", action, reason });
      assert.equal(item.status, "escalated");
      assert.equal(item.decision!.action, POLICY_PENDING);
      assert.equal(service.isHidden(target), false);
      assert.deepEqual(service.labels(target), []);
      assert.equal(service.isRemovedFromListings(target), false);
    }
  }
  assert.equal(service.isPostingRestricted(owner.principalId), false);
});

test("appeal requires stable affected owner and a separate assigned reviewer", () => {
  const { repo, service, options } = setup();
  service.report(reporter, input());
  service.report(outsider, input("report-b"));
  service.decide(moderator, decision());
  service.decide(moderator, decision("report-b", "decision-b"));
  const appeal = { reportId: "report-a", id: "appeal-a", reason: "synthetic dispute" };
  const review = { reportId: "report-a", id: "review-a", reason, outcome: "overturned" as const };
  assert.throws(() => service.appeal(reporter, appeal), denied);
  assert.deepEqual(service.appeal(owner, appeal), { id: "appeal-a" });
  assert.deepEqual(service.appeal(owner, appeal), { id: "appeal-a" });
  assert.deepEqual(service.queue(independent).map(c => c.status), ["appeal-pending"]);
  assert.deepEqual(service.queue(f.actor("unassigned", independent.roles)), []);
  const allowAny = new ModerationWorkspace(repo, { ...options, reviewers: { isAssigned: () => true } });
  for (const actor of [moderator, admin, outsider,
    { ...moderator, roles: independent.roles, credential: { id: "rotated", scopes: ["read" as const] } },
    { ...owner, roles: independent.roles }, { ...reporter, roles: independent.roles },
    { ...independent, roles: [...independent.roles, { role: "creator" as const, projectId: "another" }] }]) {
    assert.throws(() => allowAny.reviewAppeal(actor, review), denied);
  }
  const noAssignments = new ModerationWorkspace(repo, { ...options, reviewers: undefined });
  assert.throws(() => noAssignments.reviewAppeal(independent, review), denied);
  assert.equal(service.isHidden(post), true);
  const reviewed = service.reviewAppeal(independent, review);
  assert.equal(reviewed.status, "appeal-overturned");
  assert.equal(reviewed.appeal!.review!.reviewerId, independent.principalId);
  assert.equal(service.isHidden(post), true, "other active hides survive");
  assert.deepEqual(service.reviewAppeal(independent, review), reviewed);
  assert.throws(() => service.reviewAppeal(independent, { ...review, outcome: "upheld" }), conflict);
  const reopened = new ModerationWorkspace(repo, options);
  assert.deepEqual(reopened.cases(owner), service.cases(owner));
  assert.equal(reopened.isHidden(post), true);
});

test("overturn removes only the active action and upheld retains it", () => {
  const { service, repo, options } = setup();
  const reviewerEverything = new ModerationWorkspace(repo, { ...options, reviewers: { isAssigned: () => true } });
  for (const outcome of ["upheld", "overturned"] as const) {
    const target = outcome === "upheld" ? profile : post;
    service.report(reporter, input("report-" + outcome, target));
    service.decide(moderator, decision("report-" + outcome, "decision-" + outcome));
    service.appeal(owner, { reportId: "report-" + outcome, id: "appeal-" + outcome, reason });
    reviewerEverything.reviewAppeal(independent, { reportId: "report-" + outcome, id: "review-" + outcome, outcome, reason });
  }
  assert.equal(service.isHidden(profile), true);
  assert.equal(service.isHidden(post), false);
});

test("SLA deadline comes from config and escalation is status", () => {
  const { repo, service, options, setTime } = setup();
  service.report(reporter, { ...input(), severity: "high" });
  setTime(f.now + 9);
  assert.equal(service.escalateOverdue(admin), 0);
  assert.equal(service.queue(moderator)[0]!.overdue, false);
  setTime(f.now + 10);
  assert.equal(service.queue(moderator)[0]!.overdue, true);
  const reopened = new ModerationWorkspace(repo, { ...options, slaSeconds: { low: 1000, medium: 500, high: 100 } });
  assert.equal(reopened.queue(moderator)[0]!.report.dueAt, f.now + 10);
  assert.equal(reopened.escalateOverdue(admin), 1);
  assert.equal(reopened.escalateOverdue(admin), 0);
  assert.equal(reopened.queue(moderator)[0]!.status, "escalated");
  assert.equal(reopened.isHidden(post), false);
  assert.equal(repo.all()[1]!.event.kind, "sla-escalation");
  assert.equal(reopened.decide(moderator, decision()).status, "decided");
  assert.equal(reopened.queue(moderator)[0]!.overdue, false);
  assert.throws(() => reopened.escalateOverdue(outsider), denied);
  assert.throws(() => new ModerationWorkspace(repo, { ...options, slaSeconds: { low: 0, medium: 5, high: 2 } }), invalid);
});

test("chain verifies file replay, rejects changed events and checks checkpoint", () => {
  const { iso, options } = setup();
  const dir = mkdtempSync(join(tmpdir(), "moderation-synthetic-"));
  try {
    const path = join(dir, "audit.synthetic.jsonl");
    const repo = new FileCommunityRepository<ModerationAuditEntry>(path, iso);
    const service = new ModerationWorkspace(repo, options);
    service.report(reporter, input());
    service.decide(moderator, decision());
    service.appeal(owner, { reportId: "report-a", id: "appeal-a", reason });
    service.reviewAppeal(independent, { reportId: "report-a", id: "review-a", reason, outcome: "overturned" });
    const entries = repo.all();
    const checkpoint = verifyModerationAudit(entries);
    assert.equal(checkpoint.count, 4);
    assert.match(checkpoint.head, /^[0-9a-f]{64}$/);
    assert.deepEqual(service.auditCheckpoint(), checkpoint);
    const reopened = new FileCommunityRepository<ModerationAuditEntry>(path, iso);
    assert.deepEqual(verifyModerationAudit(reopened.all(), checkpoint), checkpoint);
    const restored = new ModerationWorkspace(reopened, options);
    assert.deepEqual(restored.cases(owner), service.cases(owner));
    assert.equal(restored.isHidden(post), false);
    const damaged = structuredClone(entries);
    const e = damaged[0]!.event;
    assert.equal(e.kind, "report");
    if (e.kind === "report") (e as { reasonCode: string }).reasonCode = "harassment";
    assert.throws(() => verifyModerationAudit(damaged), invalid);
    assert.throws(() => verifyModerationAudit(entries.slice(1)), invalid);
    assert.throws(() => verifyModerationAudit([entries[0]!, entries[0]!, ...entries.slice(1)]), invalid);
    assert.throws(() => verifyModerationAudit([entries[1]!, entries[0]!, ...entries.slice(2)]), invalid);
    assert.equal(verifyModerationAudit(entries.slice(0, -1)).count, 3);
    assert.throws(() => verifyModerationAudit(entries.slice(0, -1), checkpoint), invalid);
    assert.throws(() => verifyModerationAudit(entries, { ...checkpoint, head: "0".repeat(64) }), invalid);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("uncertain persistence and ownership changes deny effects", () => {
  const { repo, service, options, changeOwner } = setup();
  const unreliable: CommunityRepository<ModerationAuditEntry> = {
    get: id => repo.get(id), all: () => repo.all(),
    append(entry) { repo.append(entry); throw new Error("synthetic uncertain append"); },
  };
  service.report(reporter, input());
  const uncertain = new ModerationWorkspace(unreliable, options);
  assert.throws(() => uncertain.decide(moderator, decision()), unavailable);
  assert.throws(() => uncertain.isHidden(post), unavailable);
  assert.throws(() => uncertain.queue(moderator), unavailable);
  const restored = new ModerationWorkspace(repo, options);
  assert.equal(restored.isHidden(post), true);
  changeOwner(null);
  assert.throws(() => restored.isHidden(post), unavailable);
});

test("clock rollback and unknown scope fail closed", () => {
  const { service, repo, setTime, options } = setup();
  service.report(reporter, input());
  setTime(f.now - 1);
  assert.throws(() => service.decide(moderator, decision()), unavailable);
  assert.throws(() => service.queue(moderator), unavailable);
  assert.throws(() => new ModerationWorkspace(repo, { ...options, synthetic: false } as unknown as ModerationWorkspaceOptions), unavailable);
  assert.equal(repo.all().length, 1);
});

test.todo("TODO(frontier: F14) Q04/Q05 review of token and launch policy before any takedown effect");

test.todo("TODO(frontier: F14) approved moderation data collection, review and retention before release");
