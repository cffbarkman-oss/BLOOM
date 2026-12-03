import type { Preview, Quote as EntryQuote } from "@bark/orderentry";
import type { Rejection } from "@bark/execution";

/** No default quote currency or provider (TODO(Q01), TODO(Q09)). */
export interface AssetIdentity {
  readonly chain: string;
  readonly assetId: string;
  readonly decimals: number;
}

/** An explicitly denominated amount, in integer base units, never a display float. */
export interface AssetAmount {
  readonly asset: AssetIdentity;
  readonly units: bigint;
}

/** Retain unrounded fractions as bigint numerator/denominator; no rounding policy here. */
export interface ExactFraction {
  readonly numerator: bigint;
  readonly denominator: bigint;
}

export type Unknown = "unknown";
export type FeeAmount = Unknown | {
  readonly amount: AssetAmount;
  readonly exactUnits: ExactFraction | Unknown;
};

/** All categories are present even when their values are not known (TODO(Q03)). */
export interface FeeWaterfall {
  readonly service: FeeAmount;
  readonly creator: FeeAmount;
  readonly restrictedSupport: FeeAmount;
  readonly venueOrLp: FeeAmount;
  readonly provider: FeeAmount;
  readonly gas: FeeAmount;
  readonly bridge: FeeAmount;
  readonly spreadOrImpact: FeeAmount;
  readonly financing: FeeAmount;
}

/** Amounts may be in different assets; never sum across denominations implicitly. */
export type CostAmounts = readonly AssetAmount[] | Unknown;

export interface CostSplit {
  readonly actualCost: CostAmounts;
  readonly potentialCost: CostAmounts;
  readonly recoverableReserve: CostAmounts;
}

/** Initial supported action labels, not an authorization policy. */
export type QuoteAction = "create" | "buy" | "sell" | "swap" | "transfer" | "claim" | "bridge";
export interface QuoteRoute {
  readonly kind: "curve" | "directPool" | "venue" | "bridge" | "other";
  readonly id: string;
}

/** Reuse chain-specific freshness and preview data without importing order-entry behavior. */
export type QuoteFreshness = Readonly<Pick<EntryQuote, "quotedAt" | "lastValidBlockHeight">>;
export type OrderCostPreview = Readonly<Preview>;

export interface QuoteExpiry {
  /** Unix seconds; structural completeness does not check the current time. */
  readonly expiresAt: number;
  readonly freshness: QuoteFreshness | Unknown;
}

export interface AggregateRetryBound {
  /** Maximum total attempts, including the initial attempt. No enforcement here. */
  readonly maxAttempts: number;
  /** Aggregate debit cap across all attempts, explicitly denominated. */
  readonly totalPotentialDebit: readonly AssetAmount[];
}

export interface CreationReserve {
  /** Recoverable creation reserve, distinct from actual expense and graduation backing. */
  readonly recoverable: CostAmounts;
  /** Curve graduation backing accrues from buyers over time, not a creator upfront debit. */
  readonly graduationFunding: "buyers-over-time" | "not-applicable" | Unknown;
}

interface QuoteCommon {
  readonly id: string;
  readonly asset: AssetIdentity;
  readonly recipient: string;
  readonly route: QuoteRoute;
  readonly expiry: QuoteExpiry;
  readonly minimumReceipt: AssetAmount;
  /** All potential debit assets, including separately denominated network costs. */
  readonly totalPotentialDebit: readonly AssetAmount[];
  readonly idempotencyKey: string;
  readonly waterfall: FeeWaterfall;
  readonly costs: CostSplit;
  readonly cancellationConditions: string;
  readonly recoveryConditions: string;
  /** Optional Solana/lamport-specific preview, not a universal cost representation. */
  readonly orderEntryPreview?: OrderCostPreview | Unknown;
}

interface CreationFields {
  readonly payer: string;
  readonly gas: CostAmounts;
  readonly reserve: CreationReserve;
  readonly minimums: readonly AssetAmount[];
}

interface CreationDisclosure extends CreationFields {
  readonly action: "create";
  readonly aggregateRetryBound: AggregateRetryBound;
}

interface OtherDisclosure extends Partial<CreationFields> {
  readonly action: Exclude<QuoteAction, "create">;
  readonly aggregateRetryBound?: AggregateRetryBound;
}

/** Unvalidated data supplied for structural review. */
export type DisclosureData = QuoteCommon & (CreationDisclosure | OtherDisclosure);

/** Every source quote carries an aggregate retry bound, even for non-creation actions. */
export type Quote = DisclosureData & {
  readonly aggregateRetryBound: AggregateRetryBound;
};

declare const disclosureBrand: unique symbol;
/** Obtain only via createDisclosure; completeness is not financial or consent validity. */
export type Disclosure = DisclosureData & { readonly [disclosureBrand]: true };

export interface ConsentScope {
  /** Support cases, subscriptions and wallet connections are not quote reviews. */
  readonly kind: "quote-review";
  readonly action: QuoteAction;
  readonly accountId: string;
  readonly quoteId: string;
  readonly routeId: string;
  readonly recipient: string;
  readonly idempotencyKey: string;
}

export interface Consent {
  readonly id: string;
  readonly quoteHash: string;
  readonly scope: ConsentScope;
  /** Unix seconds. */
  readonly grantedAt: number;
  readonly expiresAt: number;
  readonly use: { readonly status: "unconsumed" } |
    { readonly status: "consumed"; readonly consumedAt: number };
}

/** Existing gate results are data only; no gate calculations are called by this package. */
export type PriorGateRejections = readonly Readonly<Rejection>[] | Unknown;
