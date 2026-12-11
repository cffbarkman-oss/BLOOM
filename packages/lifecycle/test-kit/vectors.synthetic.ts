import type { Amount, AssetIdentity, Evidence, EvidenceReference } from "@bark/project";
import type { GuardContext } from "../src/guards.js";
import type { ReconciliationInput, ReconciliationVerdict } from "../src/reconciliation.js";
import type { LifecycleEventType } from "../src/events.js";
import type { LifecycleState } from "../src/states.js";

const Q: AssetIdentity = { kind: "chainAsset", chain: "simulation", assetId: "synthetic-Q", decimals: 0 };
const T: AssetIdentity = { kind: "chainAsset", chain: "simulation", assetId: "synthetic-T", decimals: 0 };
const evidence: EvidenceReference = {
  id: "synthetic-scalar-reference", source: "synthetic", observedAt: "2026-01-01T00:00:00.000Z",
};

function observed(units: bigint, asset: AssetIdentity = Q): Evidence<Amount> {
  return { status: "observed", value: { asset, units }, evidence };
}
const unknown = { status: "unknown" } as const;
const unavailable = { status: "unavailable", reason: "synthetic unavailable observation" } as const;

interface ScalarVector {
  readonly synthetic: true;
  readonly id: string;
  readonly source: string;
  readonly input: ReconciliationInput;
  readonly verdict: ReconciliationVerdict;
  readonly difference: bigint | "not-observed";
}
function vector(id: string, source: string, expected: Evidence<Amount>, actual: Evidence<Amount>,
  verdict: ReconciliationVerdict, difference: bigint | "not-observed"): ScalarVector {
  return {
    synthetic: true, id, source, verdict, difference,
    input: { launchId: "synthetic-launch", stepId: id, expected, observed: actual },
  };
}

function scalar(id: string, section: string, expected: bigint, actual: bigint,
  verdict: ReconciliationVerdict, difference: bigint): ScalarVector {
  return vector(id, section, observed(expected), observed(actual), verdict, difference);
}

const section5a2 = "§5a.2";
const section5a3 = "§5a.3";

/**
 * Literal scalar expectations from reconciliation.md §§5a.2–5a.3.
 * References and denominations are synthetic test transport, not real qualification.
 * N-series vectors exercise only the explicitly documented scalar projections,
 * not the whole effect, conservation, retry or protection contracts.
 */
export const scalarVectors: readonly ScalarVector[] = [
  scalar("V01-zero", section5a2 + " V01", 0n, 0n, "matched", 0n),
  scalar("V02-positive", section5a2 + " V02", 0n, 1n, "mismatched", 1n),
  scalar("V03-negative", section5a2 + " V03", 1n, 0n, "mismatched", -1n),
  scalar("V04-equal", section5a2 + " V04", 1n, 1n, "matched", 0n),
  scalar("V05-large", section5a2 + " V05", 9007199254740992n, 9007199254740993n, "mismatched", 1n),
  scalar("V05-reverse", section5a2 + " V05", 9007199254740993n, 9007199254740992n, "mismatched", -1n),
  scalar("V06-max", section5a2 + " V06", 0n, 18446744073709551615n, "mismatched", 18446744073709551615n),
  scalar("V06-negative-max", section5a2 + " V06", 18446744073709551615n, 0n, "mismatched", -18446744073709551615n),
  scalar("V07-adjacent", section5a2 + " V07", 18446744073709551614n, 18446744073709551615n, "mismatched", 1n),
  scalar("V07-equal", section5a2 + " V07", 18446744073709551615n, 18446744073709551615n, "matched", 0n),
  vector("V08-expected-unknown", section5a2 + " V08", unknown, observed(0n), "unresolved", "not-observed"),
  vector("V08-expected-unavailable", section5a2 + " V08", unavailable, observed(0n), "unresolved", "not-observed"),
  vector("V08-observed-unknown", section5a2 + " V08", observed(0n), unknown, "unresolved", "not-observed"),
  vector("V08-observed-unavailable", section5a2 + " V08", observed(0n), unavailable, "unresolved", "not-observed"),
  vector("V08-both-unknown", section5a2 + " V08", unknown, unknown, "unresolved", "not-observed"),
  vector("V08-both-unavailable", section5a2 + " V08", unavailable, unavailable, "unresolved", "not-observed"),
  vector("V08-unknown-unavailable", section5a2 + " V08", unknown, unavailable, "unresolved", "not-observed"),
  vector("V08-unavailable-unknown", section5a2 + " V08", unavailable, unknown, "unresolved", "not-observed"),
  vector("V09-wrong-asset", section5a2 + " V09", observed(1n, Q), observed(1n, T), "mismatched", "not-observed"),
  scalar("N01-floor-mismatch", section5a2 + " N01", 2n, 3n, "mismatched", 1n),
  scalar("N01-ceil-mismatch", section5a2 + " N01", 3n, 2n, "mismatched", -1n),
  scalar("N02-destination-short", section5a3 + " N02", 95n, 94n, "mismatched", -1n),
  scalar("N02-residual-excess", section5a3 + " N02", 1n, 2n, "mismatched", 1n),
  scalar("N03-withheld-short", section5a3 + " N03", 10n, 9n, "mismatched", -1n),
  scalar("N05-net-credit-short", section5a3 + " N05", 999n, 998n, "mismatched", -1n),
  vector("N08-unapproved-partial", section5a3 + " N08", observed(10n, T), observed(6n, T), "mismatched", -4n),
];

/**
 * Necessary-condition guard inputs from §4.5, §5 and §5a.3:
 * confirmation alone, absent finality/deposit/protection/authority evidence.
 * No fabricated observed monetary facts or affirmative authorization proof.
 */
export function missingProof(state: LifecycleState, type: LifecycleEventType): GuardContext {
  return {
    state,
    event: {
      synthetic: true,
      launchId: "synthetic-launch",
      idempotencyKey: "synthetic-unqualified-" + type,
      type,
      evidenceRefs: [],
      step: {
        stepId: "synthetic-step",
        actualStage: unknown,
        confirmation: { status: "observed", value: "confirmed", evidence },
        finality: unknown,
        ownership: unknown,
        amountsSpent: unknown,
        unusedReserves: unknown,
        receipts: { sourceDebit: unknown, inTransit: unknown, destinationSpendability: unknown },
        permittedNextActions: unknown,
      },
    },
  };
}
