import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  CASE_CATEGORIES, fileCaseRepository, inMemoryCaseRepository, replayCase,
} from "../src/index.js";
import type { CaseEntry, EvidenceCitation, ReferenceLink } from "../src/index.js";
import { fileJournal } from "../src/repository.js";
import { baseEntry, clock, evidence, opening, receipt, reconciliation, resolution } from "./fixtures/case.synthetic.js";
import { paymentFixture } from "./fixtures/payment.synthetic.js";

const matched = {
  ...baseEntry, id: "entry-matched", type: "reconciliation-recorded",
  observation: { reconciliationId: reconciliation.id, state: "observed", verdict: "matched" },
} as const satisfies CaseEntry;

test("all five operations use the same append-only case model", () => {
  const repo = inMemoryCaseRepository(clock);
  for (const category of CASE_CATEGORIES) {
    const entry = { ...opening, category, caseId: "case-" + category, financialImpact: "unknown" as const };
    const record = repo.append(entry, 0);
    assert.equal(record.category, category);
    assert.equal(record.status, "open");
    assert.equal(record.financialImpact, "unknown");
    assert.deepEqual(repo.get(entry.caseId), replayCase(repo.history(entry.caseId)));
  }
  assert.deepEqual(repo.all().map(record => record.category), CASE_CATEGORIES);
});

test("all reconciliation references gate resolution even with a non-money-related classification", () => {
  const repo = inMemoryCaseRepository(clock);
  const second = { kind: "reconciliation", id: "recon-second" } as const;
  repo.append({ ...opening, financialImpact: "not-money-related", references: [...opening.references, second] }, 0);
  repo.append(matched, 1);
  assert.throws(() => repo.append(resolution, 2), /unresolved/);
  repo.append({ ...matched, id: "entry-second-match", observation: { ...matched.observation, reconciliationId: second.id } }, 2);
  const resolved = repo.append(resolution, 3);
  assert.equal(resolved.status, "resolved");
  const history = repo.history(opening.caseId);
  const changed = { ...matched, id: "entry-unresolved", observation: { reconciliationId: second.id, state: "unavailable" } } as const;
  assert.throws(() => repo.append(changed, 4), /unresolved/);
  assert.deepEqual(repo.history(opening.caseId), history);
  repo.append({ ...baseEntry, id: "entry-reopen", type: "status-changed", status: "open" }, 4);
  assert.equal(repo.append(changed, 5).status, "open");
  assert.throws(() => repo.append({ ...resolution, id: "entry-resolve-again" }, 6), /unresolved/);
  assert.deepEqual(repo.history(opening.caseId).slice(0, 4), history);
});

test("unknown financial impact and missing reconciliation evidence are not treated as safe", () => {
  const repo = inMemoryCaseRepository(clock);
  repo.append({ ...opening, financialImpact: "unknown", references: [receipt] }, 0);
  assert.throws(() => repo.append(resolution, 1), /Financial impact is unknown/);
  repo.append({ ...baseEntry, id: "entry-financial", type: "financial-impact-recorded", financialImpact: "money-related" }, 1);
  assert.throws(() => repo.append(resolution, 2), /Reconciliation evidence required/);
  assert.equal(repo.get(opening.caseId)?.status, "open");
});

test("resolution citations preserve observed, unknown and unavailable without inventing evidence", () => {
  const refs: ReferenceLink[] = [receipt, { kind: "quote", id: "quote-demo" }, { kind: "consent", id: "consent-demo" }];
  const citations: EvidenceCitation[] = [
    { reference: refs[0], state: "observed" },
    { reference: refs[1], state: "unknown" },
    { reference: refs[2], state: "unavailable" },
  ];
  const repo = inMemoryCaseRepository(clock);
  repo.append({ ...opening, financialImpact: "not-money-related", references: refs }, 0);
  const outcome = { summary: "Recorded outcome.", evidence: citations };
  const entry = { ...baseEntry, id: "entry-resolved", type: "status-changed", status: "resolved", resolution: outcome } as const;
  assert.throws(() => repo.append({ ...entry, resolution: { ...outcome, evidence: [] } }, 1));
  assert.throws(() => repo.append({ ...entry, resolution: { ...outcome, evidence: [{ reference: reconciliation, state: "unknown" }] } }, 1), /linked/);
  const result = repo.append(entry, 1);
  assert.equal(result.status, "resolved");
  if (result.status !== "resolved") assert.fail("Expected resolved status");
  assert.deepEqual(result.resolution.evidence, citations);
  citations.pop();
  assert.equal(result.resolution.evidence.length, 3);
  assert.deepEqual(repo.get(opening.caseId), result);
});

test("correction, compensation, review flag and notification intent are separate records; recovery preserves claims", () => {
  const claim = { kind: "claim", id: "earned-claim-demo" } as const;
  const repo = inMemoryCaseRepository(clock);
  repo.append({ ...opening, category: "account", references: [receipt, claim] }, 0);
  const correction = { id: "correction-demo", kind: "record-correction", target: receipt,
    reason: "Fix Bark's record.", evidence: [evidence] } as const;
  const compensation = { id: "compensation-demo", paymentInstructionId: paymentFixture.approved.id,
    reason: "Separate payment record.", evidence: [evidence] } as const;
  repo.append({ ...baseEntry, id: "entry-correction", type: "correction-recorded", correction }, 1);
  const compensationEntry = { ...baseEntry, id: "entry-compensation", type: "compensation-recorded", compensation } as const;
  assert.throws(() => repo.append(compensationEntry, 2), /separate instruction/);
  repo.append({ ...baseEntry, id: "entry-payment", type: "payment-instruction-recorded",
    instruction: paymentFixture.approved }, 2);
  repo.append(compensationEntry, 3);
  repo.append({ ...baseEntry, id: "entry-compliance", type: "compliance-review-required" }, 4);
  const notification = { recipientId: opening.subjectId, templateId: "review-update" };
  const result = repo.append({ ...baseEntry, id: "entry-notification", type: "notification-intended", notification }, 5);
  assert.deepEqual(result.references, [receipt, claim]);
  assert.deepEqual(result.corrections, [correction]);
  assert.deepEqual(result.compensations, [compensation]);
  assert.deepEqual(result.paymentInstructions, [paymentFixture.approved]);
  assert.deepEqual(result.flags, ["compliance-review-required"]);
  assert.deepEqual(result.intendedNotifications, [notification]);
  assert.equal(result.status, "open");
  assert.deepEqual(result, replayCase(repo.history(opening.caseId)));
});

test("typed case audit rejects malformed histories, extra payloads, wrong case and backwards time", () => {
  const repo = inMemoryCaseRepository(clock);
  repo.append(opening, 0);
  assert.throws(() => replayCase([resolution]), /opening/);
  assert.throws(() => repo.append({ ...opening, id: "second-open" }, 1), /already opened/);
  assert.throws(() => replayCase([opening, { ...matched, caseId: "another-case" }]), /another case/);
  assert.throws(() => repo.append({ ...matched, at: "2025-12-31T00:00:00Z" }, 1), /backwards/);
  assert.throws(() => repo.append({
    ...baseEntry, id: "entry-invalid", type: "reference-linked",
    reference: { kind: "receipt", id: "receipt-other", record: { amount: 1n } },
  } as unknown as CaseEntry, 1), /Invalid support record/);
  assert.throws(() => repo.append({ ...matched, observation: { ...matched.observation, reconciliationId: "unknown-id" } }, 1), /linked/);
  assert.deepEqual(repo.history(opening.caseId), [opening]);
});

test("file case repository reopens to identical projection and retains previous bytes and bigint data", () => {
  const dir = mkdtempSync(join(tmpdir(), "support-audit-"));
  try {
    const path = join(dir, "audit.synthetic.jsonl");
    const repo = fileCaseRepository(path, clock);
    repo.append(opening, 0);
    const prefix = readFileSync(path);
    repo.append(matched, 1);
    repo.append({ ...baseEntry, id: "entry-approved", type: "payment-instruction-recorded",
      instruction: paymentFixture.approved }, 2);
    const beforeDenied = readFileSync(path);
    assert.throws(() => repo.append(resolution, 3), /frontier-pending/);
    assert.deepEqual(readFileSync(path), beforeDenied);
    const result = repo.append({ ...baseEntry, id: "entry-review-note", type: "note", text: "Review pending." }, 3);
    const reopened = fileCaseRepository(path, clock);
    assert.deepEqual(readFileSync(path).subarray(0, prefix.length), prefix);
    assert.deepEqual(reopened.get(opening.caseId), result);
    assert.deepEqual(reopened.all(), [replayCase(reopened.history(opening.caseId))]);
    assert.deepEqual(reopened.history(opening.caseId), repo.history(opening.caseId));
    const corrupted = join(dir, "bad-audit.synthetic.jsonl");
    const invalid = fileJournal<CaseEntry>(corrupted, clock);
    invalid.append(opening, 0);
    invalid.append(resolution, 1);
    assert.throws(() => fileCaseRepository(corrupted, clock), /Unable to open support journal/);
    // The legacy matched-money history is no longer a valid closure. Keep bytes
    // intact and refuse to open rather than silently migrating a prior outcome.
    const legacyPath = join(dir, "legacy-money.synthetic.jsonl");
    const legacy = fileJournal<CaseEntry>(legacyPath, clock);
    legacy.append(opening, 0);
    legacy.append(matched, 1);
    legacy.append(resolution, 2);
    const legacyBytes = readFileSync(legacyPath);
    assert.throws(() => fileCaseRepository(legacyPath, clock), /Unable to open support journal/);
    assert.deepEqual(readFileSync(legacyPath), legacyBytes);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
