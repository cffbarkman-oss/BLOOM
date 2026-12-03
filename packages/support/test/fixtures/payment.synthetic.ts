import type {
  ApprovedPaymentInstruction, ExecutedPaymentInstruction, ProposedPaymentInstruction,
} from "../../src/index.js";

const proposed: ProposedPaymentInstruction = {
  state: "proposed",
  id: "instruction-demo",
  caseId: "case-demo",
  amount: { asset: { kind: "chainAsset", chain: "synthetic-chain", assetId: "asset-demo", decimals: 6 },
    units: 123n },
  recipientReference: "beneficiary-demo",
  proposal: { actorId: "proposer-demo", at: "2026-01-01T00:01:00Z" },
};
const approved: ApprovedPaymentInstruction = { ...proposed, state: "approved",
  approval: { actorId: "approver-demo", at: "2026-01-01T00:02:00Z", referenceId: "approval-demo" } };
const executed: ExecutedPaymentInstruction = { ...approved, state: "executed",
  execution: { actorId: "executor-demo", at: "2026-01-01T00:03:00Z", receiptId: "execution-receipt-demo" } };

export const paymentFixture = { synthetic: true, proposed, approved, executed } as const;
