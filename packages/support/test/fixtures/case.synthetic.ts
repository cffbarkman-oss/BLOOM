import type { CaseEntry, EvidenceCitation, ReferenceLink } from "../../src/index.js";

export const clock = () => "2026-01-01T00:00:00.000Z";
export const receipt: ReferenceLink = { kind: "receipt", id: "receipt-demo" };
export const reconciliation: ReferenceLink = { kind: "reconciliation", id: "recon-demo" };
export const evidence: EvidenceCitation = { reference: receipt, state: "observed" };
export const opening: Extract<CaseEntry, { type: "opened" }> = {
  synthetic: true,
  id: "entry-open",
  caseId: "case-demo",
  actorId: "requester-demo",
  role: "requester",
  at: clock(),
  type: "opened",
  category: "trading",
  subjectId: "account-demo",
  summary: "Receipt discrepancy.",
  financialImpact: "money-related",
  references: [receipt, reconciliation],
};
export const baseEntry = {
  synthetic: true,
  caseId: opening.caseId,
  actorId: "agent-demo",
  role: "support-agent",
  at: "2026-01-01T01:00:00.000Z",
} as const;

export const resolution: CaseEntry = {
  ...baseEntry,
  id: "entry-resolve",
  type: "status-changed",
  status: "resolved",
  resolution: { summary: "Recorded outcome.", evidence: [evidence] },
};
