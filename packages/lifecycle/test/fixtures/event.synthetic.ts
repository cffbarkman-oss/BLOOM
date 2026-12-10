import type { Amount, EvidenceReference } from "@bark/project";
import type { LifecycleEvent, LifecycleEventType } from "../../src/events.js";

export const SYNTHETIC_TIME = "2026-01-01T00:00:00.000Z";
export const SYNTHETIC_EVIDENCE: EvidenceReference = {
  id: "synthetic-evidence", source: "synthetic", observedAt: SYNTHETIC_TIME,
};
export const SYNTHETIC_AMOUNT: Amount = {
  asset: { kind: "chainAsset", chain: "simulation", assetId: "synthetic-asset", decimals: 9 },
  units: 900719925474099300000n,
};

export function syntheticEvent(
  type: LifecycleEventType = "funding-started", idempotencyKey = "synthetic-key",
): LifecycleEvent {
  const evidence = SYNTHETIC_EVIDENCE;
  const amount = SYNTHETIC_AMOUNT;
  return structuredClone({
    synthetic: true,
    type,
    launchId: "synthetic-launch",
    idempotencyKey,
    evidenceRefs: [{ ...evidence, purpose: "source-debit" }],
    step: {
      stepId: "synthetic-step",
      actualStage: { status: "observed", value: "funding", evidence },
      confirmation: { status: "observed", value: "confirmed", evidence },
      finality: { status: "unknown" },
      ownership: {
        status: "observed", evidence,
        value: [{ asset: amount.asset, ownerId: "synthetic-owner", control: { status: "unknown" } }],
      },
      amountsSpent: { status: "observed", value: [{ ...amount, units: 0n }], evidence },
      unusedReserves: { status: "observed", value: [amount], evidence },
      receipts: {
        sourceDebit: {
          status: "observed", evidence,
          value: { receiptId: "synthetic-debit", accountId: "synthetic-source", amount },
        },
        inTransit: { status: "unavailable", reason: "synthetic receipt unavailable" },
        destinationSpendability: { status: "unknown" },
      },
      permittedNextActions: { status: "observed", value: ["inspect-record"], evidence },
    },
  } satisfies LifecycleEvent);
}
