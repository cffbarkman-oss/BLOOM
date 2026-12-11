import assert from "node:assert/strict";
import test from "node:test";
import { isFrontierPending } from "@bark/frontier";
import { describeAttachment } from "../src/attachments.js";
import {
  exportCase, requestCaseDeletion, retentionReport, SupportExportError,
} from "../src/export.js";
import type { ExportPrincipal, SupportRetentionPolicy } from "../src/export.js";
import type { CaseEntry } from "../src/types.js";
import { baseEntry, opening, receipt, resolution } from "./fixtures/case.synthetic.js";
import { paymentFixture } from "./fixtures/payment.synthetic.js";

const requester: ExportPrincipal = { principalId: opening.actorId, role: "requester" };
const admin: ExportPrincipal = { principalId: "admin-demo", role: "admin" };
const policy: SupportRetentionPolicy = { retentionMs: 60_000, deletion: "frontier-pending" };
const now = "2026-01-02T00:00:00Z";

test("owner and admin exports omit all underlying case payloads", () => {
  const note: CaseEntry = { ...baseEntry, type: "note", id: "note-demo", text: "Private narrative." };
  const payment: CaseEntry = {
    ...baseEntry, type: "payment-instruction-recorded", id: "snapshot-demo", instruction: paymentFixture.approved,
  };
  const attachmentText = "Attachment narrative.";
  const metadata = describeAttachment({ mimeType: "text/plain", content: attachmentText });
  const history = [opening, note, payment];
  const before = structuredClone(history);
  const owner = exportCase(history, requester, [metadata], policy, now);
  const adminCopy = exportCase(history, admin, [metadata], policy, now);
  assert.deepEqual(owner, {
    synthetic: true, caseId: opening.caseId, category: opening.category, audience: "requester",
    status: "unresolved: frontier-pending (F10/F15)", openedAt: opening.at, updatedAt: payment.at,
    financialImpact: "money-related", attachments: [metadata],
    retention: { basis: "last-case-entry", deletion: "frontier-pending", state: "review-due",
      dueAt: "2026-01-01T01:01:00.000Z", evaluatedAt: now },
    history: history.map(({ type, at, role }) => ({ type, at, role })),
  });
  assert.deepEqual(adminCopy, { ...owner, audience: "admin" });
  for (const result of [owner, adminCopy]) {
    const json = JSON.stringify(result);
    for (const value of [opening.summary, opening.subjectId, opening.actorId, note.id, note.text,
      baseEntry.actorId, payment.instruction.recipientReference, receipt.id, attachmentText]) {
      assert.ok(!json.includes(value));
    }
    assert.ok(!json.includes("amount"));
    assert.ok(!json.includes("approval"));
    assert.ok(!json.includes("recipientReference"));
  }
  assert.deepEqual(history, before);
  assert.notEqual(owner.attachments[0], metadata);
});

test("only the opening requester or host admin can export", () => {
  const exportFor = (principal: ExportPrincipal) => exportCase([opening], principal, [], policy, now);
  for (const principalId of [opening.subjectId, "unrelated-demo", admin.principalId]) {
    assert.throws(() => exportFor({ principalId, role: "requester" }), {
      name: "SupportExportError", code: "denied",
    });
  }
  assert.throws(() => exportFor({ ...requester, role: "reviewer" } as unknown as ExportPrincipal), {
    name: "SupportExportError", code: "invalid",
  });
  assert.throws(() => exportFor({ ...requester, admin: true } as unknown as ExportPrincipal), SupportExportError);
  assert.equal(exportFor(admin).audience, "admin");
  assert.throws(() => exportCase([{ ...opening, role: "system" }], admin, [], policy, now), {
    name: "SupportExportError", code: "denied",
  });
  assert.equal(exportFor(requester).audience, "requester");
});

test("relabeling a financial case does not remove the pending disposition", () => {
  const reclassified: CaseEntry = { ...baseEntry, type: "financial-impact-recorded",
    id: "reclass-demo", financialImpact: "not-money-related" };
  const value = exportCase([opening, reclassified], requester, [], policy, now);
  assert.equal(value.financialImpact, "not-money-related");
  assert.equal(value.status, "unresolved: frontier-pending (F10/F15)");
});

test("nonfinancial export reports recorded resolution without private details", () => {
  const nonfinancial = { ...opening, category: "account", financialImpact: "not-money-related",
    references: [receipt] } as const;
  const value = exportCase([nonfinancial, resolution], requester, [], policy, now);
  assert.equal(value.status, "resolved");
  assert.equal(value.history[1].type, "status-changed");
  assert.deepEqual(Object.keys(value.history[1]).sort(), ["at", "role", "type"]);
  assert.ok(resolution.type === "status-changed" && resolution.status === "resolved");
  assert.equal(JSON.stringify(value).includes(resolution.resolution.summary), false);
});

test("export fails closed for malformed or non-synthetic histories", () => {
  const { synthetic: _synthetic, ...legacy } = opening;
  const wrongCase: CaseEntry = { ...baseEntry, caseId: "other-case", type: "note",
    id: "other-note", text: "Other note." };
  for (const history of [[], [legacy], [opening, wrongCase]]) {
    assert.throws(() => exportCase(history, admin, [], policy, now), {
      name: "SupportExportError", code: "invalid",
    });
  }
  const metadata = describeAttachment({ mimeType: "text/plain", content: "Example" });
  assert.throws(() => exportCase([opening], requester, [{ ...metadata, sha256: "bad" }], policy, now), SupportExportError);
});

test("retention reports unavailable windows and deadline boundaries", () => {
  assert.deepEqual(retentionReport(opening.at, { ...policy, retentionMs: null }, now), {
    basis: "last-case-entry", deletion: "frontier-pending", evaluatedAt: now, state: "unavailable", dueAt: null,
  });
  const before = retentionReport(opening.at, policy, "2026-01-01T00:00:59.999Z");
  assert.equal(before.state, "not-due");
  assert.equal(before.dueAt, "2026-01-01T00:01:00.000Z");
  assert.equal(retentionReport(opening.at, policy, before.dueAt).state, "review-due");
  for (const retentionMs of [0, -1, 1.5, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => retentionReport(opening.at, { ...policy, retentionMs }, now), SupportExportError);
  }
  assert.throws(() => retentionReport(opening.at, policy, "2025-12-31T23:59:59Z"), SupportExportError);
  assert.throws(() => retentionReport(opening.at, { ...policy, deletion: "allowed" } as unknown as SupportRetentionPolicy,
    now), SupportExportError);
});

test("deletion remains disabled even after retention review becomes due", () => {
  const history = [opening];
  const before = structuredClone(history);
  assert.equal(exportCase(history, admin, [], policy, now).retention.state, "review-due");
  for (const principal of [requester, admin]) {
    assert.throws(() => requestCaseDeletion(opening.caseId, principal, policy), error => {
      assert.ok(isFrontierPending(error));
      assert.equal(error.item, "F14");
      assert.equal(error.question, "Q05");
      return true;
    });
  }
  assert.deepEqual(history, before);
});

test("TODO(frontier: F14) Q05: approved retention, holds and erasure", { todo: true });
test("TODO(frontier: F10) financial closure requires qualified settlement evidence", { todo: true });
test("TODO(frontier: F15) financial closure requires independent payment disposition", { todo: true });
