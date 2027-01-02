import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FileCommunityRepository, InMemoryCommunityRepository, type CommunityRepository } from "../src/repository.js";
import {
  MODERATION_WORKSPACE_POLICY_VERSION, POLICY_PENDING, ModerationWorkspace, verifyModerationAudit,
  type ModerationAuditEntry, type ModerationWorkspaceOptions, type ReportInput,
} from "../src/moderation-workspace.js";
import { conservativeContentDecision } from "../src/policy.js";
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

// The link check has become stricter over time. An earlier build accepted each of these names in a
// reason and wrote the chain that ends in this head: report, decision, appeal, appeal review.
const OUTGROWN = [
  ["evil.xn--p1ai", "be015db949fc18a7acb84a05fd9fcf0cbf3154f38164e22ec09b355ef65d9346"],
  ["डेटा.com", "182a14ab121fb16667ba9ac3ff28c4a9b3be819750aa6c7d0d9f8d1225a61cb7"],
] as const;
type Fields = Record<string, unknown>;
const reasonsWith = (name: string): Fields =>
  ({ decision: "decided over " + name, appeal: "disputed: " + name, "appeal-review": name });

function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : 1).map(([key, item]) => [key, ordered(item)]));
}
/** The chain over changed events, with a digest written here and not taken from the source. */
function sealed(entries: readonly ModerationAuditEntry[], change: (event: Fields, entry: Fields) => void = () => {}): ModerationAuditEntry[] {
  let previousHash = "0".repeat(64);
  return entries.map(original => {
    const { hash: _replaced, ...fields } = structuredClone(original);
    const entry: Fields = { ...fields, previousHash };
    change(entry.event as Fields, entry);
    previousHash = createHash("sha256").update("bark-moderation-workspace-v1\n" + JSON.stringify(ordered(entry))).digest("hex");
    return { ...entry, hash: previousHash } as unknown as ModerationAuditEntry;
  });
}
/** One closed case. `ordinary` is what this build wrote, and `entries` holds the given reasons instead. */
function history(reasons: Fields = {}) {
  const world = setup();
  world.service.report(reporter, input());
  world.service.decide(moderator, decision());
  world.service.appeal(owner, { reportId: "report-a", id: "appeal-a", reason });
  world.service.reviewAppeal(independent, { reportId: "report-a", id: "review-a", reason, outcome: "upheld" });
  const ordinary = world.repo.all();
  const entries = sealed(ordinary, event => { if (Object.hasOwn(reasons, event.kind as string)) event.reason = reasons[event.kind as string]; });
  return { ...world, ordinary, entries };
}
/** A host store that returns exactly these entries, even damaged ones. */
const holding = (entries: readonly ModerationAuditEntry[]): CommunityRepository<ModerationAuditEntry> =>
  ({ all: () => entries, get: id => entries.find(entry => entry.id === id), append: () => assert.fail("nothing to append") });
const anyReviewer = { reviewers: { isAssigned: () => true } };

test("a journal older than the stricter link check verifies and reopens", () => {
  const control = history();
  assert.deepEqual(control.entries, control.ordinary, "the chain built here is the one that the service writes");
  for (const [name, head] of OUTGROWN) {
    const reasons = reasonsWith(name), checkpoint = { count: 4, head };
    for (const text of Object.values(reasons)) {
      assert.equal(conservativeContentDecision([{ kind: "text", text: text as string }]).decision, "hold", "today's policy holds it");
    }
    const { entries, service, options, iso } = history(reasons);
    assert.deepEqual(verifyModerationAudit(entries), checkpoint, "the head that the earlier build wrote");
    assert.deepEqual(verifyModerationAudit(entries, checkpoint), checkpoint);
    const dir = mkdtempSync(join(tmpdir(), "moderation-synthetic-"));
    try {
      const path = join(dir, "audit.synthetic.jsonl");
      const written = new FileCommunityRepository<ModerationAuditEntry>(path, iso);
      for (const entry of entries) written.append(entry);
      const reopened = new ModerationWorkspace(new FileCommunityRepository(path, iso), options);
      assert.deepEqual(reopened.auditCheckpoint(), checkpoint);
      // Everything but the reasons is the same as in the case with ordinary ones.
      const plain = service.cases(owner)[0]!, appeal = plain.appeal!;
      const expected = { ...plain, decision: { ...plain.decision, reason: reasons.decision },
        appeal: { ...appeal, reason: reasons.appeal, review: { ...appeal.review, reason: reasons["appeal-review"] } } };
      assert.equal(plain.status, "appeal-upheld");
      assert.deepEqual(reopened.cases(owner), [expected]);
      assert.deepEqual(reopened.queue(moderator), [expected]);
      assert.equal(reopened.isHidden(post), true);
      assert.equal(reopened.view().isHidden(post), true);
    } finally { rmSync(dir, { recursive: true, force: true }); }
    // Each reason alone, and each state in which the case may have been left.
    for (const kind of Object.keys(reasons)) {
      const alone = history({ [kind]: name }).entries;
      assert.equal(alone.filter(entry => "reason" in entry.event && entry.event.reason === name).length, 1);
      assert.equal(new ModerationWorkspace(holding(alone), options).cases(owner)[0]!.status, "appeal-upheld", kind);
    }
    assert.deepEqual([2, 3, 4].map(count => new ModerationWorkspace(holding(entries.slice(0, count)), options).cases(owner)[0]!.status),
      ["decided", "appeal-pending", "appeal-upheld"]);
  }
});

test("a stored reason does not admit the same reason again", () => {
  for (const [name] of OUTGROWN) {
    const { entries, options, iso } = history(reasonsWith(name));
    const repo = new InMemoryCommunityRepository<ModerationAuditEntry>(iso);
    for (const entry of entries) repo.append(entry);
    const service = new ModerationWorkspace(repo, { ...options, ...anyReviewer });
    service.report(reporter, input("report-b", profile));
    const submissions: readonly ((text: string) => unknown)[] = [
      text => service.decide(moderator, { ...decision("report-b", "decision-b"), reason: text }),
      text => service.appeal(owner, { reportId: "report-b", id: "appeal-b", reason: text }),
      text => service.reviewAppeal(independent, { reportId: "report-b", id: "review-b", reason: text, outcome: "overturned" }),
    ];
    for (const [step, submit] of submissions.entries()) {
      for (const text of [name, ...Object.values(reasonsWith(name)) as string[]]) assert.throws(() => submit(text), invalid, text);
      assert.equal(repo.all().length, 5 + step, "nothing was recorded");
      submit(reason);
      assert.equal(repo.all().length, 6 + step, "an ordinary reason was");
    }
    assert.deepEqual(repo.all().slice(0, 4), entries, "the old part is untouched");
    assert.equal(verifyModerationAudit(repo.all()).count, 8);
    assert.deepEqual([service.isHidden(post), service.isHidden(profile)], [true, false]);
  }
});

test("a new reason meets the link check again when recorded", () => {
  for (const [name] of OUTGROWN) {
    const { repo, options } = setup();
    let whileOwnerIsRead = () => {};
    const service = new ModerationWorkspace(repo, { ...options, ...anyReviewer,
      ownerOf: target => { whileOwnerIsRead(); return options.ownerOf(target); } });
    service.report(reporter, input());
    const decided = { ...decision() }, appealed = { reportId: "report-a", id: "appeal-a", reason };
    const reviewed = { reportId: "report-a", id: "review-a", reason, outcome: "upheld" as const };
    const submissions: readonly [{ reason: string }, () => unknown][] = [
      [decided, () => service.decide(moderator, decided)], [appealed, () => service.appeal(owner, appealed)],
      [reviewed, () => service.reviewAppeal(independent, reviewed)],
    ];
    for (const [step, [request, submit]] of submissions.entries()) {
      // The first check has passed by the time that the host is asked for the owner.
      whileOwnerIsRead = () => { request.reason = name; };
      assert.throws(submit, invalid);
      assert.equal(request.reason, name);
      assert.equal(repo.all().length, 1 + step);
      whileOwnerIsRead = () => {};
      request.reason = reason;
      submit();
    }
    assert.equal(repo.all().length, 4);
  }
});

test("a damaged journal is rejected whatever its reasons are", () => {
  for (const [name, head] of OUTGROWN) {
    const { entries, options } = history(reasonsWith(name)), checkpoint = { count: 4, head };
    const rejected = (damaged: readonly ModerationAuditEntry[], label: string) => {
      assert.throws(() => verifyModerationAudit(damaged), invalid, label);
      assert.throws(() => new ModerationWorkspace(holding(damaged), options), unavailable, label);
    };
    const changed = (kind: string, change: (event: Fields, entry: Fields) => void) =>
      sealed(entries, (event, entry) => { if (event.kind === kind) change(event, entry); });

    // A changed reason breaks the chain. Sealed anew, it misses the trusted checkpoint.
    for (const [index, kind] of ["decision", "appeal", "appeal-review"].entries()) {
      for (const text of ["other words", "other words on " + name]) {
        const edited = structuredClone(entries) as unknown as { event: Fields }[];
        edited[index + 1]!.event.reason = text;
        rejected(edited as unknown as ModerationAuditEntry[], kind + " edited in place");
        const resealed = changed(kind, event => { event.reason = text; });
        assert.equal(verifyModerationAudit(resealed).count, 4);
        assert.throws(() => verifyModerationAudit(resealed, checkpoint), invalid);
        if (index < 2) rejected(entries.map((entry, i) => i === index + 1 ? resealed[i]! : entry), kind + " sealed without its successors");
      }
      // Only the content policy is left out: the rest still applies, even in a sound chain.
      assert.equal(verifyModerationAudit(changed(kind, event => { event.reason = (name + " ").padEnd(2000, "-"); })).count, 4);
      for (const text of ["", "   ", "\u3000", (name + " ").padEnd(2001, "-"), name + "<b>", name + " > all", name + "\n", name + "\t", name + "\u0000",
        name + "\u007f", name + "\u0085", name + "\u200b", name + "\u202e", "[" + name + "](https://docs.example/start)", 7, null, true, [name], { name }]) {
        rejected(changed(kind, event => { event.reason = text; }), kind + " " + JSON.stringify(text));
      }
      rejected(changed(kind, event => { delete event.reason; }), kind + " without a reason");
    }
    const [first, second, third, fourth] = entries as [ModerationAuditEntry, ModerationAuditEntry, ModerationAuditEntry, ModerationAuditEntry];
    for (const order of [[second, third, fourth], [first, third, fourth], [first, third, second, fourth], [first, second, second, third, fourth]]) {
      rejected(order, "broken links");
      rejected(sealed(order).map((entry, i) => ({ ...entry, sequence: i + 1 })), "stale sequence");
      rejected(sealed(order, (_event, entry) => { entry.sequence = order.findIndex(item => item.id === entry.id) + 1; }), "impossible history");
    }
    const damages: readonly [string, (event: Fields, entry: Fields) => void][] = [
      ["decision", event => { event.policyVersion = "synthetic-other-version"; }], ["decision", event => { event.authority = "admin"; }],
      ["decision", event => { event.action = "label"; }], ["decision", event => { event.requestedAction = "other"; }],
      ["decision", event => { event.admission = "other"; }], ["decision", event => { event.reviewerId = owner.principalId; }],
      ["decision", event => { event.reviewerId = reporter.principalId; }], ["decision", event => { event.note = "other"; }],
      ["decision", event => { event.createdAt = f.now - 1; }], ["decision", (event, entry) => { event.id = entry.id = "sla:other"; }],
      ["decision", (_event, entry) => { entry.id = "other"; }], ["decision", (_event, entry) => { entry.sequence = 3; }],
      ["decision", (_event, entry) => { entry.synthetic = false; }], ["decision", (_event, entry) => { entry.previousHash = "0".repeat(64); }],
      ["appeal", event => { event.appellantId = outsider.principalId; }], ["appeal", event => { event.reportId = "other"; }],
      ["appeal-review", event => { event.reviewerId = moderator.principalId; }], ["appeal-review", event => { event.reviewerId = owner.principalId; }],
      ["appeal-review", event => { event.authority = "bark-moderator"; }], ["appeal-review", event => { event.outcome = "other"; }],
    ];
    for (const [kind, change] of damages) rejected(changed(kind, change), kind + " " + String(change));
  }
});

test.todo("TODO(frontier: F14) Q04/Q05 review of token and launch policy before any takedown effect");

test.todo("TODO(frontier: F14) approved moderation data collection, review and retention before release");
