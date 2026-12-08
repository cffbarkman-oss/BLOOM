import assert from "node:assert/strict";
import test from "node:test";
import { CompliancePendingError } from "@bark/compliance";
import {
  ABUSE_REASONS, abuseMetrics, abuseReviewExport, assessAbuse, parseAbusePolicy,
  pendingAbuseAppeal, validateAbuseAssessment, validateAbuseEvidence,
  type AbuseEvidence, type AbuseInput, type AbusePolicy, type AbusePrior, type MarkupNode,
} from "../src/index.js";
import { fixture } from "./fixtures/community.synthetic.js";
import { abuseCorpus as corpus } from "./fixtures/abuse.synthetic.js";

const policy: AbusePolicy = {
  synthetic: true, windowSeconds: 60, duplicateWindowSeconds: 30,
  massMentionMin: 3, addressEdgeLength: 5,
  shortenerHosts: [corpus.shortenerHost], protectedHosts: [corpus.protectedHost],
  roomMax: 4, newAccountSeconds: 200, newAccountMax: 2, slowModeSeconds: 5,
};
const text = (value: string): readonly MarkupNode[] => [{ kind: "text", text: value }];
const prior = (value: string | null, overrides: Partial<AbusePrior> = {}): AbusePrior => ({
  authorId: "synthetic-peer", at: 998, accountCreatedAt: 100, content: value === null ? null : text(value), ...overrides,
});
const input = (value: string, overrides: Partial<AbuseInput> = {}): AbuseInput => ({
  authorId: "synthetic-author", now: 1000, accountCreatedAt: 100, room: false, content: text(value), prior: [], ...overrides,
});
const moderator = fixture.actor("synthetic-abuse-reviewer", [{ role: "bark-moderator" }]);

test("synthetic abuse corpus labels and repeat detection", () => {
  assert.equal(corpus.synthetic, true);
  assert.deepEqual(assessAbuse(input("synthetic    COMMUNITY update", { prior: [prior(corpus.repeat)] }), policy),
    { synthetic: true, reasons: ["repeated-content"], retryAfterSeconds: null });
  assert.deepEqual(assessAbuse(input(corpus.repeat, { prior: [prior(corpus.repeat, { at: 970 })] }), policy).reasons, []);
  assert.deepEqual(assessAbuse(input(corpus.repeat, { prior: [prior(null)] }), policy).reasons, []);
});

test("synthetic links use offline host hints, not safety verdicts", () => {
  assert.deepEqual(assessAbuse(input("https://" + corpus.shortenerHost + "/stub"), policy).reasons, ["link-shortener"]);
  assert.deepEqual(assessAbuse(input("a link", { content: [{ kind: "link", text: "local", href: "https://" + corpus.similarHost + "/" }] }), policy).reasons, ["lookalike-domain"]);
  assert.deepEqual(assessAbuse(input("https://" + corpus.protectedHost + "/stub"), policy).reasons, []);
  assert.deepEqual(assessAbuse(input("https://" + corpus.protectedHost + ".example.invalid"), policy).reasons, ["lookalike-domain"]);
  assert.deepEqual(assessAbuse(input("https://unrelated.invalid"), policy).reasons, []);
  assert.deepEqual(assessAbuse(input("https://sub." + corpus.protectedHost + "/stub"), policy).reasons, []);
  // A subdomain reference compares on the label before its suffix, not on its leftmost label.
  for (const reference of ["example.com", "app.example.com"])
    assert.deepEqual(assessAbuse(input("official.examp1e.com"), { ...policy, protectedHosts: [reference] }).reasons, ["lookalike-domain"]);
  assert.deepEqual(assessAbuse(input("app.unrelated.org"), { ...policy, protectedHosts: ["app.example.com"] }).reasons, []);
});

test("synthetic address lookalikes use distinct visible recent tokens", () => {
  const candidates = [prior(corpus.address)];
  assert.deepEqual(assessAbuse(input(corpus.similarAddress, { prior: candidates }), policy).reasons, ["address-poisoning"]);
  assert.deepEqual(assessAbuse(input(corpus.otherAddress, { prior: candidates }), policy).reasons, []);
  assert.deepEqual(assessAbuse(input(corpus.address, { prior: [prior("context " + corpus.address)] }), policy).reasons, []);
  assert.deepEqual(assessAbuse(input(corpus.similarAddress, { prior: [prior(null)] }), policy).reasons, []);
  assert.deepEqual(assessAbuse(input(corpus.similarAddress, { prior: [prior(corpus.address, { at: 940 })] }), policy).reasons, []);
});

test("synthetic mass mentions are lexical review signals", () => {
  assert.deepEqual(assessAbuse(input(corpus.mention), policy).reasons, ["mass-mention"]);
  assert.deepEqual(assessAbuse(input("@everyone"), policy).reasons, ["mass-mention"]);
  assert.deepEqual(assessAbuse(input("@alpha @beta"), policy).reasons, []);
  assert.deepEqual(assessAbuse(input("alpha@example.invalid beta@example.invalid gamma@example.invalid"), policy).reasons, []);
});

test("synthetic room and new-account budgets and slow mode", () => {
  const rows = [
    prior(null, { authorId: "synthetic-a", at: 945, accountCreatedAt: null }),
    prior(null, { authorId: "synthetic-b", at: 950, accountCreatedAt: 900 }),
    prior(null, { authorId: "synthetic-c", at: 980, accountCreatedAt: 100 }),
    prior(null, { authorId: "synthetic-author", at: 998, accountCreatedAt: 100 }),
  ];
  const result = assessAbuse(input("synthetic chat", { room: true, accountCreatedAt: null, prior: rows }), policy);
  assert.deepEqual(result, { synthetic: true, reasons: ["room-raid", "new-account-raid", "slow-mode"], retryAfterSeconds: 5 });
  assert.deepEqual(assessAbuse(input("synthetic chat", { room: true, accountCreatedAt: 100, prior: rows }), policy).reasons,
    ["room-raid", "slow-mode"]);
  assert.deepEqual(assessAbuse(input("synthetic chat", { room: true, accountCreatedAt: null, prior: rows, now: 1005 }), policy).reasons, []);
  assert.deepEqual(assessAbuse(input("synthetic chat", { room: false, accountCreatedAt: null, prior: rows }), policy).reasons, []);
});

test("synthetic metrics and pending review exports are redacted and role-checked", () => {
  const evidence: AbuseEvidence = {
    synthetic: true, id: "synthetic-case", at: 1000,
    assessment: assessAbuse(input(corpus.mention), policy), appeal: "unfiled",
  };
  const pending = pendingAbuseAppeal(evidence);
  assert.throws(() => pendingAbuseAppeal(pending));
  const view = abuseReviewExport(moderator, [pending]);
  assert.deepEqual(view, [{
    synthetic: true, id: evidence.id, at: 1000, reasons: ["mass-mention"],
    retryAfterSeconds: null, appeal: "pending", disposition: "pending-review",
  }]);
  assert.equal(JSON.stringify(view).includes(corpus.mention), false);
  assert.equal(JSON.stringify(view).includes("synthetic-author"), false);
  const metrics = abuseMetrics(moderator, [pending]);
  assert.equal(metrics.synthetic, true);
  assert.equal(metrics.total, 1);
  assert.equal(metrics.pendingAppeals, 1);
  assert.deepEqual(Object.keys(metrics.counts), [...ABUSE_REASONS]);
  assert.equal(metrics.counts["mass-mention"], 1);
  assert.equal(metrics.counts["address-poisoning"], 0);
  assert.throws(() => abuseReviewExport(fixture.actor("synthetic-reader"), [pending]));
  assert.throws(() => abuseMetrics(fixture.actor("synthetic-project-moderator", [{ role: "project-moderator", projectId: fixture.project }]), [pending]));
  assert.throws(() => abuseMetrics(moderator, [pending, pending]));
});

test("synthetic policy and evidence fail closed", () => {
  assert.throws(() => parseAbusePolicy({ ...policy, synthetic: false }));
  assert.throws(() => parseAbusePolicy({ ...policy, roomMax: 0 }));
  assert.throws(() => parseAbusePolicy({ ...policy, protectedHosts: ["https://test.invalid"] }));
  assert.throws(() => assessAbuse(input("normal", { accountCreatedAt: 1001 }), policy));
  assert.throws(() => assessAbuse(input("normal", { prior: [prior(null, { at: 1001 })] }), policy));
  assert.throws(() => assessAbuse(input("normal", { prior: new Array(10_001).fill(prior(null)) }), policy));
  assert.throws(() => validateAbuseAssessment({ synthetic: true, reasons: ["mass-mention"], retryAfterSeconds: 1 }));
  assert.throws(() => validateAbuseAssessment({ synthetic: true, reasons: ["slow-mode"], retryAfterSeconds: null }));
  assert.throws(() => validateAbuseAssessment({ synthetic: true, reasons: ["unknown"], retryAfterSeconds: null }));
  assert.throws(() => validateAbuseEvidence({
    synthetic: true, id: "synthetic-case", at: 1,
    assessment: { synthetic: true, reasons: [], retryAfterSeconds: null }, appeal: "unfiled",
  }));
});

test("synthetic guard cannot run in non-test profiles", () => {
  const old = process.env.BARK_FRONTIER_PROFILE;
  const result = assessAbuse(input(corpus.repeat), policy);
  try {
    for (const profile of ["localnet", "devnet", "production", "unknown"]) {
      process.env.BARK_FRONTIER_PROFILE = profile;
      assert.throws(() => assessAbuse(input(corpus.mention), policy), CompliancePendingError);
      assert.throws(() => abuseMetrics(moderator, []), CompliancePendingError);
      // Replay validates structural metadata even if the authoring policy is unavailable.
      validateAbuseAssessment(result);
    }
  } finally {
    if (old === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = old;
  }
});

test.todo("TODO(frontier: F14) Approved real-data abuse review export and retention policy");
