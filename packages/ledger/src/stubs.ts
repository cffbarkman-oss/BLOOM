/** Policy frontiers: no authoritative fee, carry, entitlement, weighting or payout logic. */
import { FrontierPendingError } from "@bark/frontier";
import type {
  AccrualPeriod, AssetIdentity, BeneficiaryId, ClaimReceipt, ClaimRequest, Entitlement,
  Evidence, JournalEntry, ProjectId, RecordEvidence, SplitDirection,
} from "./types.js";
import type { ClaimStatus } from "./status.js";

export { FrontierPendingError as NotImplementedError };

export interface AssetAmount {
  readonly asset: AssetIdentity;
  readonly units: bigint;
}

export interface HolderObservation {
  readonly beneficiaryId: BeneficiaryId;
  readonly holding: Evidence<AssetAmount>;
}

export interface HolderWeight {
  readonly beneficiaryId: BeneficiaryId;
  readonly weightMillionths: bigint;
  readonly evidence: RecordEvidence;
}

export interface CreatorShareAllocation {
  readonly direction: SplitDirection;
  readonly amount: AssetAmount;
}

export function accrue(_period: AccrualPeriod, _entries: readonly JournalEntry[]): readonly Entitlement[] {
  throw new FrontierPendingError("F5", "@bark/ledger.accrue", "Q03"); // TODO(frontier: F5) Q03
}

export function settle(_request: ClaimRequest, _entitlements: readonly Entitlement[]): ClaimReceipt {
  throw new FrontierPendingError("F5", "@bark/ledger.settle", "Q03"); // TODO(frontier: F5) Q03
}

export function splitCreatorShare(_creatorShare: AssetAmount, _directions: readonly SplitDirection[]): readonly CreatorShareAllocation[] {
  throw new FrontierPendingError("F5", "@bark/ledger.splitCreatorShare", "Q03"); // TODO(frontier: F5) Q03
}

export function holderWeights(_period: AccrualPeriod, _observations: readonly HolderObservation[]): readonly HolderWeight[] {
  throw new FrontierPendingError("F5", "@bark/ledger.holderWeights", "Q03"); // TODO(frontier: F5) Q03
}

/** TODO(frontier: F5) Q03: deliberate denial until claim policy is implemented; not an inference about eligibility. */
export function canClaim(_request: ClaimRequest, _status: ClaimStatus): false {
  return false;
}

/** Pay the asset owed. Any conversion requires separate consent evidence (Q03). */
export const DEFAULT_PAYOUT_MODE = "native" as const;
export const DEFAULT_CONVERSION_ENABLED = false;

export type FundingAvailability =
  | { readonly status: "disabled"; readonly asset: AssetIdentity; readonly units: 0n }
  | { readonly status: "unknown" }
  | { readonly status: "unavailable"; readonly reason: string }
  | { readonly status: "observed"; readonly amount: AssetAmount; readonly evidence: RecordEvidence };

/** No campaign budget, spending authority or top-up execution is represented. */
export interface FundingSource {
  available(projectId: ProjectId, asset: AssetIdentity): FundingAvailability;
}

/** Zero is explicit policy for the disabled source, not an inferred external balance. */
export const NO_FUNDING_SOURCE: FundingSource = Object.freeze({
  available(_projectId: ProjectId, asset: AssetIdentity): FundingAvailability {
    return { status: "disabled", asset: structuredClone(asset), units: 0n };
  },
});

export interface NativeTopUpPlan {
  readonly nativePayout: AssetAmount;
  readonly topUp: AssetAmount;
  readonly fundingEvidence: RecordEvidence;
}

/** TODO(Q03): fallback Option 2 (native payouts plus exactly funded top-up).
 * Interface only: no top-up source, exact funding check, conversion or strategy implementation.
 */
export interface NativePayoutWithTopUpStrategy {
  readonly kind: "native-plus-exactly-funded-top-up";
  plan(request: ClaimRequest, funding: FundingSource): NativeTopUpPlan;
}
