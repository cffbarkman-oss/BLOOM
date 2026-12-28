import assert from "node:assert/strict";
import test from "node:test";
import {
  AUDIT_MISSING_REASONS, AUDIT_REJECTION_REASONS, MAX_AUDIT_CASES, MAX_AUDIT_EVIDENCE_PER_CASE,
  auditAttributionAndAbuse, type AbuseAttributionCaseInput,
} from "../src/abuse-attribution-audit.js";
import { announcementModerationTargetId, type AbuseAssessment, type AbuseEvidence } from "../src/index.js";
import { fixture } from "./fixtures/community.synthetic.js";

// Synthetic only: no keys, no signing, no network, no real funds.
const project = fixture.project;
const creator = fixture.actor("synthetic-creator", [{ role: "creator", projectId: project }]);
const member = fixture.actor("synthetic-member");
const flagged = (): AbuseAssessment => ({ synthetic: true, reasons: ["link-shortener"], retryAfterSeconds: null });
const throttled = (retryAfterSeconds = 30): AbuseAssessment =>
  ({ synthetic: true, reasons: ["room-raid", "slow-mode"], retryAfterSeconds });
const unflagged = (): AbuseAssessment => ({ synthetic: true, reasons: [], retryAfterSeconds: null });
const evidence = (id: string, overrides: Partial<AbuseEvidence> = {}): AbuseEvidence =>
  ({ synthetic: true, id, at: 1000, assessment: flagged(), appeal: "unfiled", ...overrides });
const target = (announcementId: string, projectId = project) => announcementModerationTargetId(projectId, announcementId);
const caseOf = (announcementId: string, overrides: Partial<AbuseAttributionCaseInput> = {}): AbuseAttributionCaseInput => ({
  announcementId, recordedTargetId: target(announcementId), author: creator, source: { origin: "bark" },
  assessment: flagged(), evidence: [evidence("case-" + announcementId)], ...overrides,
});
const audit = (cases: readonly unknown[], projectId = project) =>
  auditAttributionAndAbuse({ synthetic: true, projectId, cases: cases as AbuseAttributionCaseInput[] });
const zeroMissing = () => Object.fromEntries(AUDIT_MISSING_REASONS.map(reason => [reason, 0]));
const zeroRejections = () => Object.fromEntries(AUDIT_REJECTION_REASONS.map(reason => [reason, 0]));
const only = (cases: readonly unknown[]) => {
  const result = audit(cases);
  assert.equal(result.cases.length, 1);
  return result.cases[0]!;
};

test("a creator announcement with a matching target and evidence is ready for review", () => {
  const id = target("synthetic-launch");
  assert.match(id, /^creator-announcement-[0-9a-f]{64}$/);
  assert.deepEqual(audit([caseOf("synthetic-launch", { evidence: [evidence("ev-b"), evidence("ev-a", { appeal: "pending" })] })]), {
    synthetic: true, projectId: project, safety: "not-assessed", conformance: "conformant",
    counts: {
      cases: 1, readyForReview: 1, missingEvidence: 0, noReviewSignal: 0, rejected: 0,
      validAssessments: 1, rejectedAssessments: 0, absentAssessments: 0,
      acceptedEvidence: 2, rejectedEvidence: 0, pendingAppeals: 1,
    },
    missingReasons: zeroMissing(), rejectionReasons: zeroRejections(),
    cases: [{
      position: 0, announcementId: "synthetic-launch", targetId: id, status: "ready-for-review",
      reasons: ["link-shortener"], evidenceIds: ["ev-a", "ev-b"], pendingAppeals: 1,
      attribution: { origin: "bark", statement: "creator-statement", verification: "unknown" },
      missing: [], rejected: [],
    }],
  });
});

test("target ids stay stable across identical inputs and any case order", () => {
  const build = () => [caseOf("synthetic-a"), caseOf("synthetic-b"), caseOf("synthetic-c")];
  const first = audit(build()), second = audit(build());
  assert.deepEqual(first, second);
  assert.equal(first.cases.find(row => row.announcementId === "synthetic-b")!.targetId, target("synthetic-b"));
  assert.notEqual(target("synthetic-a"), target("synthetic-a", fixture.otherProject));
  assert.notEqual(target("synthetic-a"), target("synthetic-b"));
  const ids = first.cases.map(row => row.targetId!);
  assert.deepEqual(ids, [...ids].sort());
  const reversed = audit(build().reverse());
  assert.deepEqual(reversed.cases.map(row => row.targetId), ids);
  assert.deepEqual(reversed.counts, first.counts);
  assert.deepEqual(reversed.cases.map(row => [row.announcementId, row.position]),
    first.cases.map(row => [row.announcementId, 2 - row.position]));
});

test("each missing-evidence reason is counted and keeps the audit incomplete", () => {
  const result = audit([
    caseOf("synthetic-no-assessment", { assessment: null }),
    caseOf("synthetic-no-evidence", { evidence: [] }),
    caseOf("synthetic-unrecorded", { recordedTargetId: null }),
  ]);
  assert.equal(result.conformance, "incomplete");
  const by = (announcementId: string) => result.cases.find(row => row.announcementId === announcementId)!;
  assert.deepEqual(by("synthetic-no-assessment").missing, ["no-assessment"]);
  assert.deepEqual(by("synthetic-no-assessment").reasons, []);
  assert.deepEqual(by("synthetic-no-evidence").missing, ["no-evidence"]);
  assert.deepEqual(by("synthetic-unrecorded").missing, ["target-unrecorded"]);
  assert.ok(result.cases.every(row => row.status === "missing-evidence" && row.rejected.length === 0));
  assert.deepEqual(result.missingReasons, { "target-unrecorded": 1, "no-assessment": 1, "no-evidence": 1 });
  assert.equal(result.counts.missingEvidence, 3);
  assert.equal(result.counts.absentAssessments, 1);
  assert.equal(result.counts.validAssessments, 2);
  assert.equal(result.counts.acceptedEvidence, 2);
});

test("an unflagged assessment is no review signal, never a safety verdict", () => {
  const result = audit([caseOf("synthetic-quiet", { assessment: unflagged(), evidence: [] })]);
  assert.equal(result.cases[0]!.status, "no-review-signal");
  assert.equal(result.conformance, "conformant");
  assert.equal(result.safety, "not-assessed");
  assert.equal(result.counts.noReviewSignal, 1);
  assert.equal(result.counts.readyForReview, 0);
  assert.doesNotMatch(JSON.stringify(result), /"safe"|verified/);
  const mixed = audit([caseOf("synthetic-quiet", { assessment: unflagged(), evidence: [] }),
    caseOf("synthetic-gap", { assessment: null })]);
  assert.equal(mixed.conformance, "incomplete");
});

test("an exact duplicate evidence record fails closed for every copy", () => {
  const result = audit([
    caseOf("synthetic-dup", { evidence: [evidence("ev-dup"), evidence("ev-dup")] }),
    caseOf("synthetic-clean"),
  ]);
  const dup = result.cases.find(row => row.announcementId === "synthetic-dup")!;
  assert.equal(dup.status, "rejected");
  assert.deepEqual(dup.rejected, ["duplicate-evidence"]);
  assert.deepEqual(dup.evidenceIds, []);
  assert.deepEqual(dup.missing, ["no-evidence"]);
  assert.equal(result.cases.find(row => row.announcementId === "synthetic-clean")!.status, "ready-for-review");
  assert.equal(result.conformance, "rejected");
  assert.equal(result.counts.rejectedEvidence, 2);
  assert.equal(result.counts.acceptedEvidence, 1);
  assert.equal(result.rejectionReasons["duplicate-evidence"], 1);
  assert.equal(result.rejectionReasons["contradictory-evidence"], 0);
});

test("one evidence id with differing content or on two targets is contradictory evidence", () => {
  const sameCase = only([caseOf("synthetic-x", { evidence: [evidence("ev-1"), evidence("ev-1", { at: 1001 })] })]);
  assert.deepEqual(sameCase.rejected, ["contradictory-evidence"]);
  const appealDiffers = only([caseOf("synthetic-x", { evidence: [evidence("ev-1"), evidence("ev-1", { appeal: "pending" })] })]);
  assert.deepEqual(appealDiffers.rejected, ["contradictory-evidence"]);
  assert.equal(appealDiffers.pendingAppeals, 0);
  const shared = audit([caseOf("synthetic-p", { evidence: [evidence("ev-shared")] }),
    caseOf("synthetic-q", { evidence: [evidence("ev-shared")] })]);
  assert.deepEqual(shared.cases.map(row => row.rejected), [["contradictory-evidence"], ["contradictory-evidence"]]);
  assert.equal(shared.rejectionReasons["contradictory-evidence"], 2);
  assert.equal(shared.counts.rejectedEvidence, 2);
});

test("evidence must restate the assessment on record exactly", () => {
  const otherReasons = only([caseOf("synthetic-m", {
    evidence: [evidence("ev-good"), evidence("ev-bad", { assessment: throttled() })],
  })]);
  assert.deepEqual(otherReasons.rejected, ["evidence-assessment-mismatch"]);
  assert.deepEqual(otherReasons.evidenceIds, ["ev-good"]);
  assert.deepEqual(otherReasons.missing, []);
  const otherRetry = only([caseOf("synthetic-m", { assessment: throttled(30), evidence: [evidence("ev-r", { assessment: throttled(31) })] })]);
  assert.deepEqual(otherRetry.rejected, ["evidence-assessment-mismatch"]);
  assert.deepEqual(otherRetry.missing, ["no-evidence"]);
  const unflaggedWithEvidence = only([caseOf("synthetic-m", { assessment: unflagged() })]);
  assert.equal(unflaggedWithEvidence.status, "rejected");
  assert.deepEqual(unflaggedWithEvidence.rejected, ["evidence-assessment-mismatch"]);
  const matching = only([caseOf("synthetic-m", { assessment: throttled(30), evidence: [evidence("ev-t", { assessment: throttled(30) })] })]);
  assert.equal(matching.status, "ready-for-review");
  assert.deepEqual(matching.reasons, ["room-raid", "slow-mode"]);
});

test("structurally invalid assessments and evidence are rejected and counted", () => {
  const badAssessments = [
    { synthetic: true, reasons: ["slow-mode", "link-shortener"], retryAfterSeconds: 5 },
    { synthetic: true, reasons: ["room-raid"], retryAfterSeconds: null },
    { synthetic: false, reasons: [], retryAfterSeconds: null },
    { synthetic: true, reasons: ["link-shortener"], retryAfterSeconds: null, note: "extra" },
  ];
  const result = audit(badAssessments.map((assessment, i) =>
    caseOf("synthetic-bad-" + i, { assessment: assessment as never, evidence: [] })));
  assert.ok(result.cases.every(row => row.status === "rejected" && row.reasons.length === 0));
  assert.deepEqual(result.cases.map(row => row.rejected), badAssessments.map(() => ["invalid-assessment"]));
  assert.equal(result.counts.rejectedAssessments, 4);
  assert.equal(result.counts.validAssessments, 0);
  const badEvidence = only([caseOf("synthetic-ev", { evidence: [
    evidence("ev-empty", { assessment: unflagged() }),
    evidence("ev-appeal", { appeal: "approved" as never }),
    { ...evidence("ev-extra"), content: "raw text" } as never,
    evidence("", {}),
    evidence("ev-ok"),
  ] })]);
  assert.deepEqual(badEvidence.rejected, ["invalid-evidence"]);
  assert.deepEqual(badEvidence.evidenceIds, ["ev-ok"]);
  assert.equal(audit([caseOf("synthetic-ev", { evidence: [evidence("ev-empty", { assessment: unflagged() }), evidence("ev-ok")] })])
    .counts.rejectedEvidence, 1);
});

test("attribution must be a creator statement and never claims verification", () => {
  const userStatement = only([caseOf("synthetic-a", { author: member })]);
  assert.deepEqual(userStatement.rejected, ["not-creator-statement"]);
  assert.deepEqual(userStatement.attribution, { origin: "bark", statement: "user-statement", verification: "unknown" });
  const otherProjectCreator = fixture.actor("synthetic-elsewhere", [{ role: "creator", projectId: fixture.otherProject }]);
  assert.deepEqual(only([caseOf("synthetic-a", { author: otherProjectCreator })]).rejected, ["not-creator-statement"]);
  const claimed = { origin: "x" as const, post: { postId: "12345", claimedHandle: "synthetic" },
    verification: { state: "observed", evidenceReference: "untrusted", observedAt: 1 } };
  const external = only([caseOf("synthetic-a", { source: claimed })]);
  assert.equal(external.status, "ready-for-review");
  assert.deepEqual(external.attribution, { origin: "x", statement: "creator-statement", verification: "unknown" });
  for (const source of [
    { origin: "x", post: { postId: "12345", claimedHandle: "<script>" } },
    { origin: "x", post: { postId: "https://example.invalid", claimedHandle: "synthetic" } },
    null,
  ]) {
    const row = only([caseOf("synthetic-a", { source: source as never })]);
    assert.deepEqual(row.rejected, ["invalid-attribution"]);
    assert.equal(row.attribution, null);
  }
  assert.deepEqual(only([caseOf("synthetic-a", { author: { ...creator, roles: "creator" } as never })]).rejected,
    ["invalid-attribution"]);
});

test("target mismatch, duplicate targets and invalid ids fail closed", () => {
  assert.deepEqual(only([caseOf("synthetic-t", { recordedTargetId: target("synthetic-t", fixture.otherProject) })]).rejected,
    ["target-mismatch"]);
  assert.deepEqual(only([caseOf("synthetic-t", { recordedTargetId: target("synthetic-t").toUpperCase() })]).rejected,
    ["target-mismatch"]);
  const twice = audit([caseOf("synthetic-same", { evidence: [evidence("ev-1")] }),
    caseOf("synthetic-same", { evidence: [evidence("ev-2")] })]);
  assert.deepEqual(twice.cases.map(row => row.rejected), [["duplicate-target"], ["duplicate-target"]]);
  assert.deepEqual(twice.cases.map(row => row.position), [0, 1]);
  const escape = { ...caseOf("synthetic-escape"), announcementId: "../escape", recordedTargetId: null };
  const bad = audit([escape, caseOf("synthetic-fine")]);
  assert.deepEqual(bad.cases.map(row => row.announcementId), ["synthetic-fine", "../escape"]);
  assert.equal(bad.cases[1]!.targetId, null);
  assert.deepEqual(bad.cases[1]!.rejected, ["invalid-target-id"]);
  assert.deepEqual(bad.cases[1]!.missing, []);
});

test("malformed cases are rejected without reading their contents", () => {
  const accessor = { ...caseOf("synthetic-g") } as Record<string, unknown>;
  delete accessor.announcementId;
  Object.defineProperty(accessor, "announcementId", { enumerable: true, get: () => "synthetic-g" });
  const sparse = [evidence("ev-1")] as unknown[];
  sparse.length = 2;
  const malformed = [
    { ...caseOf("synthetic-k"), extra: true },
    accessor,
    caseOf("synthetic-long", { evidence: Array.from({ length: MAX_AUDIT_EVIDENCE_PER_CASE + 1 }, (_, i) => evidence("ev-" + i)) }),
    caseOf("synthetic-sparse", { evidence: sparse as never }),
    caseOf("synthetic-n", { recordedTargetId: 7 as never }),
    { ...caseOf("synthetic-num"), announcementId: 5 },
    null,
    "case",
  ];
  const result = audit(malformed);
  assert.ok(result.cases.every(row => row.status === "rejected" && row.announcementId === null && row.targetId === null));
  assert.ok(result.cases.every(row => row.rejected.length === 1 && row.rejected[0] === "malformed-case"));
  assert.deepEqual(result.cases.map(row => row.position), malformed.map((_, i) => i));
  assert.equal(result.rejectionReasons["malformed-case"], malformed.length);
  assert.equal(result.counts.validAssessments + result.counts.rejectedAssessments + result.counts.absentAssessments, 0);
  assert.equal(result.counts.acceptedEvidence + result.counts.rejectedEvidence, 0);
  const atLimit = only([caseOf("synthetic-max", {
    evidence: Array.from({ length: MAX_AUDIT_EVIDENCE_PER_CASE }, (_, i) => evidence("ev-" + i)) })]);
  assert.equal(atLimit.evidenceIds.length, MAX_AUDIT_EVIDENCE_PER_CASE);
});

test("a malformed envelope throws; an empty case list is not conformant", () => {
  for (const input of [
    { synthetic: false, projectId: project, cases: [] },
    { synthetic: true, projectId: 1, cases: [] },
    { synthetic: true, projectId: project, cases: {} },
    { synthetic: true, projectId: project, cases: [], extra: 1 },
    { synthetic: true, projectId: project, cases: Array.from({ length: MAX_AUDIT_CASES + 1 }, () => null) },
    null,
  ]) assert.throws(() => auditAttributionAndAbuse(input as never), /Invalid synthetic abuse attribution audit input/);
  const empty = audit([]);
  assert.equal(empty.conformance, "empty");
  assert.equal(empty.counts.cases, 0);
  assert.equal(audit(Array.from({ length: MAX_AUDIT_CASES }, () => null)).counts.cases, MAX_AUDIT_CASES);
});

test("results are copies that later input mutation cannot change", () => {
  const input = caseOf("synthetic-copy");
  const result = audit([input]);
  const before = structuredClone(result);
  (input.assessment!.reasons as string[]).push("slow-mode");
  (input.evidence as AbuseEvidence[]).push(evidence("ev-late"));
  assert.deepEqual(result, before);
  assert.notEqual(result.cases[0]!.reasons, input.assessment!.reasons);
});

test("pending appeals count only on accepted evidence", () => {
  const result = audit([
    caseOf("synthetic-ok", { evidence: [evidence("ev-p1", { appeal: "pending" }), evidence("ev-u1")] }),
    caseOf("synthetic-dup", { evidence: [evidence("ev-p2", { appeal: "pending" }), evidence("ev-p2", { appeal: "pending" })] }),
    caseOf("synthetic-mis", { evidence: [evidence("ev-p3", { appeal: "pending", assessment: throttled() })] }),
  ]);
  assert.equal(result.counts.pendingAppeals, 1);
  assert.equal(result.counts.acceptedEvidence, 2);
  assert.equal(result.counts.rejectedEvidence, 3);
  assert.deepEqual(result.cases.map(row => row.pendingAppeals).sort(), [0, 0, 1]);
});
