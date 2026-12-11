import type {
  CurveEngine, CurveParams, CurveState, ExactRational, FeeComponents, ProviderDeductions,
  Quote, QuoteInput,
} from "../../src/index.js";

/** Scripted, deliberately non-economic test doubles. Not a price/fee/curve implementation. */
export const fixture = {
  synthetic: true,
  params: {
    maxSupply: 8n,
    saleInventory: 3n,
    teamTokens: 1n,
    netPoolTokens: 4n,
    grossPoolTokens: 4n,
    netQuoteTarget: 3n,
    quoteAsset: { assetId: "synthetic-quote", decimals: 0 },
    tokenDecimals: 0,
    openingPrice: { numerator: 1n, denominator: 1n },
    terminalPrice: { numerator: 2n, denominator: 1n },
    feeRates: { serviceBps: 0, creatorBps: 0, restrictedSupportBps: 0, poolBps: 0 },
  } satisfies CurveParams,
  opening: {
    tokensSold: 0n,
    virtualTokenReserve: 10n,
    virtualQuoteReserve: 10n,
    actualQuoteReserve: 0n,
  } satisfies CurveState,
} as const;

export type Fault =
  | "floored-output"
  | "sell-floored-output"
  | "round-trip"
  | "monotonic-price"
  | "constant-product"
  | "sell-constant-product"
  | "sale-inventory"
  | "fee-components"
  | "sell-fee-components"
  | "recalibration-net"
  | "recalibration-supply"
  | "recalibration-gross"
  | "recalibration-hidden-net"
  | "no-positive-trade";

const fees: FeeComponents = { service: 0n, creator: 0n, restrictedSupport: 0n, pool: 0n, total: 0n };

export class SyntheticCurveEngine implements CurveEngine {
  readonly synthetic = true;
  constructor(private readonly fault?: Fault) {}

  solve(_params: CurveParams): CurveState {
    return { ...fixture.opening };
  }

  priceAt(_params: CurveParams, tokensSold: bigint): ExactRational {
    return {
      numerator: this.fault === "monotonic-price" ? (tokensSold === 0n ? 2n : 1n) : 1n,
      denominator: 1n,
    };
  }

  quoteBuy(_params: CurveParams, _state: CurveState, input: QuoteInput<"buy">): Quote<"buy"> {
    const amountOut = this.fault === "sale-inventory" ? 4n
      : this.fault === "no-positive-trade" ? 0n : 1n;
    return {
      input,
      amountIn: input.amountIn,
      amountOut,
      exactAmountOut: this.fault === "floored-output"
        ? { numerator: 1n, denominator: 2n }
        : { numerator: amountOut, denominator: 1n },
      fees: this.fault === "fee-components" ? { ...fees, creator: 1n } : { ...fees },
      stateAfter: {
        tokensSold: amountOut,
        virtualTokenReserve: 10n,
        virtualQuoteReserve: this.fault === "constant-product" ? 9n : 10n,
        actualQuoteReserve: 1n,
      },
    };
  }

  quoteSell(_params: CurveParams, _state: CurveState, input: QuoteInput<"sell">): Quote<"sell"> {
    const amountOut = this.fault === "round-trip" ? 4n : 1n;
    return {
      input,
      amountIn: input.amountIn,
      amountOut,
      exactAmountOut: this.fault === "sell-floored-output"
        ? { numerator: 1n, denominator: 2n }
        : { numerator: amountOut, denominator: 1n },
      fees: this.fault === "sell-fee-components" ? { ...fees, pool: 1n } : { ...fees },
      stateAfter: {
        ...fixture.opening,
        virtualQuoteReserve: this.fault === "sell-constant-product" ? 9n : 10n,
      },
    };
  }

  graduationThreshold(_params: CurveParams, _state: CurveState): bigint {
    return 3n;
  }

  recalibrateForDeductions(params: CurveParams, deductions: ProviderDeductions): CurveParams {
    // Static fixture records for the only three generated deduction values.
    let revised: CurveParams;
    switch (deductions.poolTokens) {
      case 0n: revised = { ...params }; break;
      case 1n: revised = { ...params, saleInventory: 2n, grossPoolTokens: 5n }; break;
      case 2n: revised = { ...params, saleInventory: 1n, grossPoolTokens: 6n }; break;
      default: throw new Error("outside synthetic fixture");
    }
    if (this.fault === "recalibration-net") return { ...revised, netPoolTokens: 3n };
    if (this.fault === "recalibration-supply") return { ...revised, maxSupply: 9n };
    if (this.fault === "recalibration-gross") return { ...params };
    if (this.fault === "recalibration-hidden-net" && deductions.poolTokens > 0n) {
      return { ...revised, netPoolTokens: revised.grossPoolTokens };
    }
    return revised;
  }
}
