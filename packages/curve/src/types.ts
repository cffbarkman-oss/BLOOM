/** All engine amounts are non-negative bigint base units, never display floats. */

/** Compatible with @bark/solana's RoundingMode without a runtime or declaration dependency. */
export type RoundingMode = "floor" | "ceil";

export interface ExactRational {
  readonly numerator: bigint;
  /** Strictly positive. */
  readonly denominator: bigint;
}

/** TODO(Q01): asset identity and decimal conventions are provider decisions, not SOL defaults. */
export interface QuoteAsset {
  readonly assetId: string;
  readonly decimals: number;
}

/** Planning rates only. The applicable policy and composition are TODO(Q03). */
export interface FeeRates {
  readonly serviceBps: number;
  readonly creatorBps: number;
  readonly restrictedSupportBps: number;
  readonly poolBps: number;
}

/** Explicit unit-resolved inputs to the future engine; no implicit config conversion. */
export interface CurveParams {
  readonly maxSupply: bigint;
  readonly saleInventory: bigint;
  readonly teamTokens: bigint;
  /** Net token inventory intended to reach the graduated pool. */
  readonly netPoolTokens: bigint;
  /** Gross reserved pool inventory, including any explicit provider deductions. */
  readonly grossPoolTokens: bigint;
  /** Actual quote target for the pool in the selected quote asset's base units. */
  readonly netQuoteTarget: bigint;
  readonly tokenDecimals: number;
  readonly quoteAsset: QuoteAsset;
  /** Quote base units per token base unit (exact, not a display decimal). */
  readonly openingPrice: ExactRational;
  readonly terminalPrice: ExactRational;
  readonly feeRates: FeeRates;
}

export interface CurveState {
  readonly tokensSold: bigint;
  /** Current effective pricing reserves, including virtual offsets. */
  readonly virtualTokenReserve: bigint;
  readonly virtualQuoteReserve: bigint;
  /** Actual quote backing. Virtual quote is not backing. */
  readonly actualQuoteReserve: bigint;
}

/** Component amounts in quote base units. No extra referral fee is implied. */
export interface FeeComponents {
  readonly service: bigint;
  readonly creator: bigint;
  readonly restrictedSupport: bigint;
  readonly pool: bigint;
  readonly total: bigint;
}

export type QuoteSide = "buy" | "sell";

/** Exact-input request: quote units on buy, token units on sell. */
export interface QuoteInput<S extends QuoteSide = QuoteSide> {
  readonly side: S;
  readonly amountIn: bigint;
  readonly rounding: RoundingMode;
}

/** Hypothetical quote only, never evidence of a fill. */
export interface Quote<S extends QuoteSide = QuoteSide> {
  readonly input: QuoteInput<S>;
  /** Gross amount that would be debited, including input-side fees. */
  readonly amountIn: bigint;
  /** Net amount that would be received, after output-side fees. */
  readonly amountOut: bigint;
  /** Exact, unrounded net output for the same input and fee policy. */
  readonly exactAmountOut: ExactRational;
  readonly fees: FeeComponents;
  readonly stateAfter: CurveState;
}

/** TODO(Q01): provider deduction details; callers must not infer absent deductions as zero. */
export interface ProviderDeductions {
  /** Additional, not previously reserved, token-unit deduction from gross pool inventory. */
  readonly poolTokens: bigint;
}

/** The observed provider fill is distinct from a pre-trade quote. */
export interface ProviderFinalFill {
  readonly fillReference: string;
  readonly side: QuoteSide;
  readonly tokenAmount: bigint;
  readonly quoteAmount: bigint;
  readonly quoteAsset: QuoteAsset;
  readonly tokenDecimals: number;
}

export type ProviderFillObservation =
  | { readonly status: "unknown" }
  | { readonly status: "unavailable"; readonly reason: string }
  | { readonly status: "observed"; readonly fill: ProviderFinalFill };

/** TODO(frontier: F2) Q01: adapt already-obtained final-fill evidence; no provider or fill logic yet. */
export interface ProviderFillAdapter {
  adaptFinalFill(evidence: unknown): ProviderFillObservation;
}
