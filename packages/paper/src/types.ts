import type { PaperAccount as ProjectPaperAccount, Order as ProjectOrder } from "@bark/project";
import type { Quote } from "@bark/orderentry";
import type { OrderRecord, SettlementReport, SwapIntent } from "@bark/execution";
import type { Position } from "@bark/pnl";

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

export interface PaperPerformance extends PaperResult {
  readonly accountId: PaperAccountId;
  readonly quoteAsset: typeof PAPER_QUOTE_ASSET;
  readonly period: { readonly startsAtMs: number; readonly endsAtMs: number };
  readonly primaryReturn: "time-weighted";
  readonly timeWeightedReturn: PaperObservation<ReturnRatio>;
  /** XIRR (annualized), when an appropriate paper-only analytics implementation exists. */
  readonly moneyWeightedReturn: PaperObservation<number>;
  readonly flowNeutralPnl: PaperObservation<bigint>;
  readonly fifo: {
    readonly scope: "account-lifetime-through-end";
    readonly positions: PaperObservation<readonly PaperPosition[]>;
    readonly realizedPnl: PaperObservation<bigint>;
    readonly unrealizedPnl: PaperObservation<bigint>;
    readonly unvalued: PaperObservation<readonly string[]>;
  };
  readonly weightedAverageCost: PaperObservation<readonly PaperPosition[]>;
  readonly roundTrips: PaperObservation<number>;
}
