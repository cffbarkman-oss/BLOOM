/**
 * Literal witnesses copied from claims-ledger.md §5a.2, §5a.3 and §5a.4.
 * Labels and ISO timestamps adapt synthetic identifiers to the scaffold types;
 * they convey no qualified policy, custody, or settlement evidence.
 */
import type {
  AccrualPeriod, AssetIdentity, ClaimRequest, Entitlement, JournalEntry, RecordEvidence, SplitDirection,
} from "../src/types.js";

export const vectors = {
  synthetic: true,
  // §5a.3(1): gross fee decomposition and independently proven zero source.
  feesAndSplits: {
    gross: 100n, creator: 7n, service: 13n, restricted: 2n, external: 78n,
    zeroCreator: 0n, shares: [400000n, 500000n, 100000n],
    expected: [[14n, 5n], [7n, 2n], [7n, 10n]],
  },
  // §5a.2 split_vector_invalid_preserves_source; §5a.4 positive-rate total boundary.
  invalidSplit: { creator: 7n, shares: [999999n, 1000001n] },
  // §5a.3(7): receipt collection7 does not earn another 7; availability is unknown
  // before qualified backing evidence.
  earning: { earned: 7n, collected: 7n, additionalEarned: 2n, finalEarned: 9n },
  // §5a.3(9): one funded unit, final matched source−1/destination+1.
  reservation: { owed: 1n, expectedFinalDischarge: 1n },
} as const;

const PROJECT = "synthetic-project-P";
const BENEFICIARY = "synthetic-Alice";
const AT = "1970-01-01T00:00:00.000Z";

export function asset(id = "A"): AssetIdentity {
  return { kind: "chainAsset", chain: "synthetic-localnet", assetId: id, decimals: 3 };
}

function reference() {
  return { id: "synthetic-reference", source: "synthetic-fixture", observedAt: AT };
}

export function period(label: string): AccrualPeriod {
  return {
    synthetic: true, kind: "accrualPeriod", id: "synthetic-period-" + label,
    projectId: PROJECT, recordedAt: AT, startsAt: AT,
    endsAt: "1970-01-02T00:00:00.000Z", evidence: { status: "unknown" },
  };
}

export function journal(p: AccrualPeriod, amount: bigint, evidence: RecordEvidence): JournalEntry {
  return {
    synthetic: true, kind: "journalEntry", id: p.id + "-journal", projectId: PROJECT,
    recordedAt: AT, asset: asset(), amount, idempotencyKey: p.id + "-earning",
    debitAccount: { id: "synthetic-earning", fundClass: "beneficiary-liabilities" },
    creditAccount: { id: "synthetic-right", fundClass: "beneficiary-liabilities" },
    beneficiary: { status: "observed", value: BENEFICIARY, evidence: reference() },
    evidence,
  };
}

export function claim(label: string): { request: ClaimRequest; entitlements: readonly Entitlement[] } {
  const p = period(label);
  const request: ClaimRequest = {
    synthetic: true, id: p.id + "-claim", projectId: PROJECT,
    beneficiaryId: BENEFICIARY, beneficiaryInstructionId: "synthetic-instruction",
    assetOwed: asset(), amount: vectors.reservation.owed,
    idempotencyKey: p.id + "-settle", conversionConsent: { status: "unknown" },
  };
  // The documentation's initial one-unit right as a RAW scaffold record only.
  const entitlement: Entitlement = {
    synthetic: true, kind: "entitlement", id: p.id + "-right", projectId: PROJECT,
    beneficiaryId: BENEFICIARY, accrualPeriodId: p.id, recordedAt: AT, asset: asset(),
    amount: vectors.reservation.owed, carriedFraction: { millionthsOfBaseUnit: 0n },
    evidence: { status: "observed", reference: reference() },
  };
  return { request, entitlements: [entitlement] };
}

export function directions(shares: readonly bigint[]): readonly SplitDirection[] {
  return shares.map((shareMillionths, i) => ({
    source: "creator-share", beneficiaryInstructionId: "synthetic-split-" + i,
    shareMillionths, evidence: { status: "observed", reference: reference() },
  }));
}

export function observed(): RecordEvidence {
  return { status: "observed", reference: reference() };
}
