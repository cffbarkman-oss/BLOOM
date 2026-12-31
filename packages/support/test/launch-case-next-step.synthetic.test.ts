import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  LAUNCH_EVIDENCE_MAX_AGE_MS, OUTCOME_UNKNOWN, SupportWorkspace, SupportWorkspaceError, inMemoryCaseRepository,
  launchCaseNextStep, launchCaseStage, openClaimCase, openLaunchFundingCase, openMigrationStepCase, openOrderCase,
} from "../src/index.js";
import type {
  Case, CaseEntry, CaseRepository, LaunchCaseView, ReferenceLink, SupportPrincipal, SupportWorkspaceConfig,
} from "../src/index.js";

const AT = "2026-12-30T10:00:00.000Z";
const CHECKED = "2026-12-30T11:00:00.000Z";
const OWNER: SupportPrincipal = { principalId: "creator-1", role: "requester" };
const STRANGER: SupportPrincipal = { principalId: "trader-2", role: "requester" };
const ADMIN: SupportPrincipal = { principalId: "admin-1", role: "admin" };
const WAIT_RETRY = "Don't retry until support confirms the outcome.";
const config = JSON.parse(readFileSync(new URL("../../../../config/support.synthetic.json", import.meta.url), "utf8")) as SupportWorkspaceConfig;

type Stage = "creation" | "graduation" | "claim";
type Observation = Extract<CaseEntry, { type: "reconciliation-recorded" }>["observation"];
type Extra<T = CaseEntry> = T extends CaseEntry ? Omit<T, "id" | "caseId" | "actorId" | "role" | "at"> : never;

const later = (ms: number): string => new Date(Date.parse(CHECKED) + ms).toISOString();

function setup() {
  let now = CHECKED;
  const repository = inMemoryCaseRepository(() => AT);
  const workspace = new SupportWorkspace(repository, config, () => now);
  return { repository, workspace, setNow: (at: string) => { now = at; } };
}

/** Appends one entry as support staff, labelled synthetic. */
function append(repository: CaseRepository, caseId: string, entry: Extra, at = CHECKED): Case {
  const version = repository.history(caseId).length;
  return repository.append({ synthetic: true, id: `${caseId}:${version}`, caseId, actorId: "agent-secretive",
    role: "support-agent", at, ...entry } as CaseEntry, version);
}

const link = (repository: CaseRepository, caseId: string, reference: ReferenceLink): Case =>
  append(repository, caseId, { type: "reference-linked", reference });
const observe = (repository: CaseRepository, caseId: string, observation: Observation, at?: string): Case =>
  append(repository, caseId, { type: "reconciliation-recorded", observation }, at);
const seen = (verdict: "matched" | "mismatched" | "unresolved", reconciliationId = "recon-1"): Observation =>
  ({ reconciliationId, state: "observed", verdict });

/** Opens a case through the package's own opener, the way a host does. */
function open(repository: CaseRepository, stage: Stage, withLink = false): string {
  const context = { repository, at: AT, synthetic: true } as const;
  const links = { accountId: OWNER.principalId, reconciliationId: "recon-1" };
  const result = stage === "creation"
    ? openLaunchFundingCase(context, { links: withLink ? { ...links, receiptId: "receipt-private" } : links,
      funding: { launchId: "launch-private", stepId: "fund", synthetic: true, reconciliation: { status: "unknown" } } })
    : stage === "graduation"
      ? openMigrationStepCase(context, { links, step: { launchId: "launch-private", stepId: "migrate", availability: "enabled",
        reconciliation: { status: "unknown" }, journal: [{ phase: withLink ? "failure" : "uncertain", node: "migrate", synthetic: true,
          ...(withLink && { receipt: { occurrence: "migrate-tx" } }) }] } })
      : openClaimCase(context, { links, receipts: [],
        request: { id: "claim-private", beneficiaryId: "beneficiary-private", idempotencyKey: "attempt-private" } });
  assert.equal(result.outcome, "opened");
  assert.ok(result.outcome === "opened");
  if (stage === "claim" && withLink) link(repository, result.case.id, { kind: "receipt", id: "receipt-private" });
  return result.case.id;
}

/** A launch case opened by hand, so no source record names its stage. */
function openByHand(repository: CaseRepository, change: Partial<Extract<CaseEntry, { type: "opened" }>> = {}): string {
  repository.append({ synthetic: true, id: "hand-open", caseId: "case-by-hand", actorId: OWNER.principalId, role: "requester", at: AT,
    type: "opened", category: "launch", subjectId: "launch-funding", summary: "Private summary.",
    financialImpact: "not-money-related", references: [], ...change }, 0);
  return "case-by-hand";
}

const refused = (code: SupportWorkspaceError["code"]) => (error: unknown) =>
  error instanceof SupportWorkspaceError && error.code === code;

const STAGES: readonly (readonly [Stage, string, string, string])[] = [
  ["creation", "creation-evidence", "Wait for support to check whether the launch funding went through.", "the funding receipt"],
  ["graduation", "graduation-evidence", "Wait for support to check whether the graduation step finished.", "the transaction record"],
  ["claim", "claim-evidence", "Wait for support to check whether the claim was paid.", "the claim receipt"],
];

test("each stage waits for its own evidence, then for a review", () => {
  for (const [stage, wait, nextStep] of STAGES) {
    const { repository, workspace } = setup();
    const id = open(repository, stage, true);
    const before = workspace.launchNextStep(OWNER, id);
    assert.deepEqual([before.stage, before.waitingFor, before.nextStep, before.warning, before.caseStatus],
      [stage, wait, nextStep, OUTCOME_UNKNOWN, "open"]);
    assert.equal(before.evidence.state, "unknown");

    observe(repository, id, seen("unresolved"));
    const unsettled = workspace.launchNextStep(OWNER, id);
    assert.deepEqual([unsettled.waitingFor, unsettled.nextStep, unsettled.warning], [wait, nextStep, OUTCOME_UNKNOWN]);
    assert.deepEqual([unsettled.evidence.state, unsettled.evidence.verdict], ["current", "unresolved"]);

    for (const verdict of ["mismatched", "matched"] as const) {
      observe(repository, id, seen(verdict));
      const view = workspace.launchNextStep(OWNER, id);
      assert.deepEqual([view.waitingFor, view.nextStep, view.warning],
        ["support-review", "Wait for support to review the result.", WAIT_RETRY]);
      assert.deepEqual([view.evidence.state, view.evidence.verdict, view.evidence.missing, view.evidence.recordedAt],
        ["current", verdict, [], CHECKED]);
    }
    // A provably failed launch step is `matched` too, so matched is no success.
    assert.equal(workspace.launchNextStep(OWNER, id).evidence.text,
      `The ${stage} records match. That alone does not show that it succeeded.`);
  }
});

test("a case that waits on its owner says so and keeps the evidence label", () => {
  for (const [stage] of STAGES) {
    const { repository, workspace } = setup();
    const id = open(repository, stage);
    append(repository, id, { type: "status-changed", status: "waiting-on-user" });
    const view = workspace.launchNextStep(OWNER, id);
    assert.deepEqual([view.waitingFor, view.nextStep, view.evidence.state, view.warning],
      ["owner-reply", "Support is waiting for you. Answer support's last question.", "unknown", OUTCOME_UNKNOWN]);
  }
});

test("only the account that opened the case gets a view", () => {
  const { repository, workspace } = setup();
  const id = open(repository, "creation");
  for (const principal of [STRANGER, ADMIN, { ...ADMIN, principalId: OWNER.principalId }]) {
    assert.throws(() => workspace.launchNextStep(principal, id), refused("denied"));
  }
  // A missing case and another user's case look the same to a stranger.
  assert.throws(() => workspace.launchNextStep(STRANGER, "case-missing"), refused("denied"));
  assert.deepEqual(launchCaseNextStep(repository.history(id), STRANGER.principalId, CHECKED),
    { status: "refused", reason: "not-owner" });
  // Ownership is judged before the subject, so a stranger does not learn what a case is about.
  const trade = openByHand(repository, { category: "trading" });
  assert.deepEqual(launchCaseNextStep(repository.history(trade), STRANGER.principalId, CHECKED),
    { status: "refused", reason: "not-owner" });
  // Staff who wrote in the case, or opened one themselves, are not its owner.
  assert.deepEqual(launchCaseNextStep(repository.history(id), "agent-secretive", CHECKED),
    { status: "refused", reason: "not-owner" });
  const byStaff = repository.history(trade).map(entry => ({ ...entry, category: "launch", role: "support-agent" })) as CaseEntry[];
  assert.deepEqual(launchCaseNextStep(byStaff, OWNER.principalId, CHECKED), { status: "refused", reason: "not-owner" });
  assert.equal(workspace.launchNextStep(OWNER, id).caseId, id);
});

test("notes, attachments, references and staff names never reach the view, and nothing is written", () => {
  for (const [stage] of STAGES) {
    const { repository, workspace } = setup();
    const id = open(repository, stage, true);
    observe(repository, id, seen("mismatched"));
    const clean = workspace.launchNextStep(OWNER, id);
    append(repository, id, { type: "note", text: "Internal: suspected wash launch." });
    append(repository, id, { type: "response-recorded", text: "Reply text stays in the journal." });
    append(repository, id, { type: "compliance-review-required" });
    append(repository, id, { type: "notification-intended", notification: { recipientId: "recipient-private", templateId: "template-private" } });
    const attached = workspace.attach(OWNER, id, { mimeType: "text/plain", content: "Synthetic attachment.", expectedVersion: 0 });
    const history = structuredClone(repository.history(id));
    const view = workspace.launchNextStep(OWNER, id);
    // Equal to the view from before the internal entries, so not even their existence shows.
    assert.deepEqual(view, clean);
    const shown = JSON.stringify(view);
    for (const hidden of ["Internal", "wash", "Reply text", "compliance", "private", "agent-secretive", "recon-1", "O-3", "O-4",
      "O-5", OWNER.principalId, attached.sha256, "sizeBytes", "text/plain"]) {
      assert.equal(shown.includes(hidden), false, hidden);
    }
    assert.deepEqual(Object.keys(view).sort(), ["caseId", "caseStatus", "evaluatedAt", "evidence", "nextStep", "stage",
      "synthetic", "waitingFor", "warning"]);
    assert.deepEqual(repository.history(id), history);
    assert.equal(workspace.exportCase(OWNER, id).attachments.length, 1);
    assert.ok(Object.isFrozen(view) && Object.isFrozen(view.evidence) && Object.isFrozen(view.evidence.missing));
  }
});

/** Evidence that is not complete and recent has no verdict, and the case keeps waiting for it. */
function assertUnsettled(view: LaunchCaseView, state: LaunchCaseView["evidence"]["state"], wait: string): void {
  assert.deepEqual([view.evidence.state, view.evidence.verdict, view.waitingFor, view.warning], [state, null, wait, OUTCOME_UNKNOWN]);
  assert.match(view.evidence.text, new RegExp(`evidence is ${state}\\.`));
  assert.doesNotMatch(JSON.stringify(view), /\blive\b|complete[^d]|succe|\bmatch|went through\.? (?:ok|fine)|resolved/i);
}

test("unknown and unavailable evidence is labelled, also after an earlier match", () => {
  for (const [stage, wait] of STAGES) {
    const { repository, workspace } = setup();
    const id = open(repository, stage, true);
    const view = workspace.launchNextStep(OWNER, id);
    assertUnsettled(view, "unknown", wait);
    // The linked receipt is an ID that nobody checked, so it does not make the evidence partial.
    assert.deepEqual([view.evidence.missing, view.evidence.recordedAt, view.evidence.outdated], [["reconciliation"], null, false]);
    for (const state of ["unavailable", "unknown"] as const) {
      observe(repository, id, seen("matched"));
      assert.equal(workspace.launchNextStep(OWNER, id).evidence.verdict, "matched");
      observe(repository, id, { reconciliationId: "recon-1", state });
      assertUnsettled(workspace.launchNextStep(OWNER, id), state, wait);
      assert.equal(workspace.launchNextStep(OWNER, id).evidence.recordedAt, null);
    }
    // One failed read does not make the whole set unavailable while another was never read.
    observe(repository, id, { reconciliationId: "recon-1", state: "unavailable" });
    link(repository, id, { kind: "reconciliation", id: "recon-2" });
    assertUnsettled(workspace.launchNextStep(OWNER, id), "unknown", wait);
  }
});

test("partial evidence names what is missing", () => {
  for (const [stage, wait, , linkText] of STAGES) {
    const { repository, workspace, setNow } = setup();
    const id = open(repository, stage);
    observe(repository, id, seen("matched"));
    const noLink = workspace.launchNextStep(OWNER, id);
    assertUnsettled(noLink, "partial", wait);
    assert.deepEqual(noLink.evidence.missing, [stage === "graduation" ? "transaction" : "receipt"]);
    assert.equal(noLink.evidence.text, `The ${stage} evidence is partial. Still missing: ${linkText}.`);

    link(repository, id, stage === "graduation" ? { kind: "evidence", id: "tx-1" } : { kind: "receipt", id: "receipt-1" });
    assert.equal(workspace.launchNextStep(OWNER, id).evidence.verdict, "matched");
    link(repository, id, { kind: "reconciliation", id: "recon-2" });
    const oneCheck = workspace.launchNextStep(OWNER, id);
    assertUnsettled(oneCheck, "partial", wait);
    assert.deepEqual(oneCheck.evidence.missing, ["reconciliation"]);
    observe(repository, id, { reconciliationId: "recon-2", state: "unavailable" });
    assertUnsettled(workspace.launchNextStep(OWNER, id), "partial", wait);

    setNow(later(LAUNCH_EVIDENCE_MAX_AGE_MS + 1));
    const old = workspace.launchNextStep(OWNER, id);
    assertUnsettled(old, "partial", wait);
    assert.equal(old.evidence.outdated, true);
    assert.match(old.evidence.text, / Some of the rest is stale\.$/);
  }
});

test("evidence is stale one millisecond after 24 hours, and the oldest observation decides", () => {
  for (const [stage, wait] of STAGES) {
    const { repository, workspace, setNow } = setup();
    const id = open(repository, stage, true);
    link(repository, id, { kind: "reconciliation", id: "recon-2" });
    observe(repository, id, seen("matched"));
    observe(repository, id, seen("matched", "recon-2"), later(5_000));
    setNow(later(LAUNCH_EVIDENCE_MAX_AGE_MS));
    assert.equal(workspace.launchNextStep(OWNER, id).evidence.state, "current");
    setNow(later(LAUNCH_EVIDENCE_MAX_AGE_MS + 1));
    const stale = workspace.launchNextStep(OWNER, id);
    assertUnsettled(stale, "stale", wait);
    assert.deepEqual([stale.evidence.recordedAt, stale.evidence.outdated], [CHECKED, true]);
    // A note is newer than the check but refreshes nothing. Only a new observation does.
    append(repository, id, { type: "note", text: "Looked again." }, later(LAUNCH_EVIDENCE_MAX_AGE_MS + 1));
    assert.equal(workspace.launchNextStep(OWNER, id).evidence.state, "stale");
    observe(repository, id, seen("matched"), later(LAUNCH_EVIDENCE_MAX_AGE_MS + 1));
    const fresh = workspace.launchNextStep(OWNER, id);
    assert.deepEqual([fresh.evidence.state, fresh.evidence.recordedAt], ["current", later(5_000)]);
  }
});

test("the worst verdict of several checks is the one shown", () => {
  const { repository, workspace } = setup();
  const id = open(repository, "creation", true);
  link(repository, id, { kind: "reconciliation", id: "recon-2" });
  observe(repository, id, seen("matched"));
  for (const verdict of ["unresolved", "mismatched"] as const) {
    observe(repository, id, seen(verdict, "recon-2"));
    assert.equal(workspace.launchNextStep(OWNER, id).evidence.verdict, verdict);
  }
  observe(repository, id, seen("unresolved"));
  assert.equal(workspace.launchNextStep(OWNER, id).evidence.verdict, "mismatched");
});

test("a receipt that disagrees with the claim does not count as its receipt", () => {
  const { repository, workspace } = setup();
  const result = openClaimCase({ repository, at: AT, synthetic: true }, {
    request: { id: "claim-1", beneficiaryId: "beneficiary-1", idempotencyKey: "attempt-1" },
    receipts: [{ id: "receipt-other", claimRequestId: "claim-1", beneficiaryId: "someone-else", idempotencyKey: "attempt-1" }],
    links: { accountId: OWNER.principalId, reconciliationId: "recon-1" } });
  assert.ok(result.outcome === "opened");
  observe(repository, result.case.id, seen("matched"));
  assert.deepEqual(workspace.launchNextStep(OWNER, result.case.id).evidence.missing, ["receipt"]);
  link(repository, result.case.id, { kind: "receipt", id: "receipt-right" });
  assert.equal(workspace.launchNextStep(OWNER, result.case.id).evidence.state, "current");
});

test("a launch case with no recorded step stays unknown until support resolves it", () => {
  const { repository, workspace } = setup();
  const id = openByHand(repository);
  const ask = "Tell support whether this is about creation, graduation or a claim.";
  const view = workspace.launchNextStep(OWNER, id);
  assert.deepEqual([view.stage, view.waitingFor, view.nextStep, view.evidence.state, view.evidence.missing, view.warning],
    ["unknown", "unknown", ask, "unknown", ["reconciliation"], OUTCOME_UNKNOWN]);
  link(repository, id, { kind: "reconciliation", id: "recon-1" });
  observe(repository, id, seen("matched"));
  assert.deepEqual([workspace.launchNextStep(OWNER, id).waitingFor, workspace.launchNextStep(OWNER, id).nextStep], ["unknown", ask]);
  append(repository, id, { type: "status-changed", status: "resolved", resolution: { summary: "Private resolution.",
    evidence: [{ reference: { kind: "reconciliation", id: "recon-1" }, state: "observed" }] } });
  const resolved = workspace.launchNextStep(OWNER, id);
  assert.deepEqual([resolved.caseStatus, resolved.waitingFor, resolved.nextStep, resolved.warning],
    ["resolved", "nothing", "Support marked this case as resolved. Read the resolution before you act.", null]);
  assert.equal(JSON.stringify(resolved).includes("Private"), false);
  append(repository, id, { type: "status-changed", status: "in-progress" });
  assert.equal(workspace.launchNextStep(OWNER, id).waitingFor, "unknown");
});

test("the stage comes only from an opener's exact source key in its own category", () => {
  const key = (kind: string) => `${kind}:${Array(4).fill("0123456789abcdef").join("-")}`;
  assert.equal(launchCaseStage("launch", key("launch-funding")), "creation");
  assert.equal(launchCaseStage("launch", key("migration-step")), "graduation");
  assert.equal(launchCaseStage("claims", key("claim-request")), "claim");
  for (const subject of [key("claim-request"), key("order"), key("constructor"), "launch-funding:1", key("launch-funding") + "0",
    " " + key("launch-funding"), key("launch-funding") + "\n"]) {
    assert.equal(launchCaseStage("launch", subject), "unknown", JSON.stringify(subject));
  }
  assert.equal(launchCaseStage("claims", key("launch-funding")), "unknown");
  for (const category of ["trading", "moderation", "account"] as const) {
    assert.equal(launchCaseStage(category, key("launch-funding")), undefined);
  }
});

test("other cases, bad clocks and broken journals are refused, never shown as nothing to wait for", () => {
  const { repository, workspace, setNow } = setup();
  const order = openOrderCase({ repository, at: AT, synthetic: true }, {
    order: { requestId: "order-1", state: "unknown-pending-reconciliation", signature: null,
      history: [{ state: "unknown-pending-reconciliation" }] },
    links: { accountId: OWNER.principalId, reconciliationId: "recon-1" } });
  assert.ok(order.outcome === "opened");
  assert.throws(() => workspace.launchNextStep(OWNER, order.case.id), refused("invalid"));

  const id = open(repository, "graduation");
  observe(repository, id, seen("matched"));
  for (const clock of ["2026-12-30T10:59:59.999Z", "not a time"]) {
    setNow(clock);
    assert.throws(() => workspace.launchNextStep(OWNER, id), refused("unavailable"));
    assert.deepEqual(launchCaseNextStep(repository.history(id), OWNER.principalId, clock), { status: "refused", reason: "invalid" });
  }
  const history = repository.history(id);
  const { synthetic: _label, ...unlabelled } = history[1];
  const broken: readonly unknown[] = [[], null, "case", {}, new Proxy([...history], {}), [history[1]], [history[0], history[0]],
    [history[0], unlabelled], [history[0], { ...history[1], observation: { reconciliationId: "recon-1", state: "live" } }]];
  for (const value of broken) {
    assert.deepEqual(launchCaseNextStep(value as readonly CaseEntry[], OWNER.principalId, CHECKED), { status: "refused", reason: "invalid" });
  }
});
