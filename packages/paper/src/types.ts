import type { PaperAccount as ProjectPaperAccount, Order as ProjectOrder } from "@bark/project";
import type { Quote } from "@bark/orderentry";
import type { OrderRecord, SettlementReport, SwapIntent } from "@bark/execution";
import type { Position, WeightedAveragePosition } from "@bark/pnl";

export type PaperAccountId = `paper:account:${string}`;
export type PaperOrderId = `paper:order:${string}`;
export type PaperFillId = `paper:fill:${string}`;
export type PaperReceiptId = `paper:receipt:${string}`;

/** Fictional USD cents, never a token, wallet balance, or currency conversion. */
export const PAPER_QUOTE_ASSET = "paper-usd-cent" as const;

export interface SimulatedResultsDisclosure {
  readonly simulated: true;
  readonly verification: "not-verified";
  readonly model: "reference-naive";
  readonly latencyModel: {
    readonly kind: "seeded-fixed";
    readonly delayMs: number;
  };
  readonly impactModel: "quote-only-no-additional-impact";
  readonly seed: number;
  readonly statement: "Simulated results only; not live or verified performance.";
}

/** A fixed delay selected once from an explicit seed, not an empirical latency distribution. */
export function referenceDisclosure(seed: number): SimulatedResultsDisclosure {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffff_ffff) {
    throw new RangeError("Paper simulation seed must be an unsigned 32-bit integer");
  }
  return Object.freeze({
    simulated: true,
    verification: "not-verified",
    model: "reference-naive",
    latencyModel: Object.freeze({ kind: "seeded-fixed", delayMs: 100 + seed % 101 }),
    impactModel: "quote-only-no-additional-impact",
    seed,
    statement: "Simulated results only; not live or verified performance.",
  });
}

export interface PaperResult {
  readonly mode: ProjectPaperAccount["mode"];
  readonly disclosure: SimulatedResultsDisclosure;
}

export interface PaperAccount extends PaperResult, Pick<ProjectPaperAccount, "creatorId"> {
  readonly id: PaperAccountId;
  /** Unix milliseconds. */
  readonly openedAtMs: number;
  readonly resetFrom: PaperAccountId | null;
  readonly quoteAsset: typeof PAPER_QUOTE_ASSET;
}

/** Reuse vocabulary only; deliberately not assignable to an execution order or swap intent. */
export interface PaperOrder extends PaperResult {
  readonly id: PaperOrderId;
  readonly accountId: PaperAccountId;
  readonly baseAssetId: string;
  readonly side: ProjectOrder["side"];
  readonly baseUnits: SwapIntent["inAmount"];
  readonly quoteRequestId: Quote["requestId"];
  readonly createdAtMs: OrderRecord["createdAt"];
}

/** Exact simulated quantities, inclusive of everything in the supplied all-in quote. */
export interface PaperFill extends PaperResult {
  readonly id: PaperFillId;
  readonly accountId: PaperAccountId;
  readonly orderId: PaperOrderId;
  readonly quoteRequestId: Quote["requestId"];
  readonly baseAssetId: string;
  readonly side: PaperOrder["side"];
  readonly baseUnits: SwapIntent["inAmount"];
  readonly quoteUnits: SettlementReport["spent"];
  readonly filledAtMs: number;
}

/** An observed value here is a supplied/derived simulation fact, not a chain observation. */
export type PaperObservation<T> =
  | { readonly status: "observed"; readonly value: T }
  | { readonly status: "unknown" }
  | { readonly status: "unavailable"; readonly reason: string };

export interface ReturnRatio {
  readonly numerator: bigint;
  readonly denominator: bigint;
}

export interface PaperPosition extends Omit<Readonly<Position>, "wallet" | "mint"> {
  readonly baseAssetId: string;
}

/** Never an input to settlement, rewards, allocation or live PnL. */
export type PaperReportingObservation<T> = PaperObservation<T> & {
  readonly purpose: "reporting-only";
};

export type PaperLifetimeObservation<T> = PaperReportingObservation<T> & {
  readonly scope: "account-lifetime-through-end";
};

/** Exact rational average, cost and released basis; no rounding for paper reporting. */
export interface PaperWeightedAveragePosition extends Omit<Readonly<WeightedAveragePosition>, "wallet" | "mint" | "quoteMint" | "quoteDecimals"> {
  readonly baseAssetId: string;
  readonly quoteAsset: typeof PAPER_QUOTE_ASSET;
}

export interface PaperPerformance extends PaperResult {
  readonly purpose: "reporting-only";
  readonly accountId: PaperAccountId;
  readonly quoteAsset: typeof PAPER_QUOTE_ASSET;
  readonly period: { readonly startsAtMs: number; readonly endsAtMs: number };
  readonly primaryReturn: "time-weighted";
  readonly timeWeightedReturn: PaperObservation<ReturnRatio>;
  /** Annualized XIRR (Actual/365), separate from the primary non-annualized time-weighted return. */
  readonly moneyWeightedReturn: PaperReportingObservation<number>;
  readonly flowNeutralPnl: PaperObservation<bigint>;
  readonly fifo: {
    readonly scope: "account-lifetime-through-end";
    readonly positions: PaperObservation<readonly PaperPosition[]>;
    readonly realizedPnl: PaperObservation<bigint>;
    readonly unrealizedPnl: PaperObservation<bigint>;
    readonly unvalued: PaperObservation<readonly string[]>;
  };
  readonly weightedAverageCost: PaperLifetimeObservation<readonly PaperWeightedAveragePosition[]>;
  /** Count of FIFO matched buy/sell slices, excluding open lots; not the count of flat-to-flat cycles. */
  readonly roundTrips: PaperLifetimeObservation<number>;
}
