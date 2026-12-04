/** Pure reference simulation, never a quote provider or execution/settlement system. */
import { FrontierPendingError } from "@bark/frontier";
import type { Quote } from "@bark/orderentry";
import type { SettlementStatus } from "@bark/execution";
import {
  referenceDisclosure, type PaperAccountId, type PaperFill, type PaperObservation,
  type PaperOrder, type PaperOrderId, type PaperResult,
} from "./types.js";
import { checkOrder, validTime } from "./validation.js";

/** Caller-supplied all-in quote for exactly this order's base units, in fictional USD cents.
 * No network, fees, FX, or price discovery; the total already includes all quoted costs.
 */
export interface PaperQuote extends Pick<Quote, "requestId"> {
  readonly mode: "paper";
  readonly accountId: PaperAccountId;
  readonly orderId: PaperOrderId;
  readonly baseAssetId: string;
  readonly side: PaperOrder["side"];
  readonly baseUnits: bigint;
  readonly allInQuoteUnits: bigint;
  readonly quotedAtMs: number;
}

export type PaperQuoteInput = PaperObservation<PaperQuote>;
export type FillRejectionReason = "unknown-quote" | "unavailable-quote" | "quote-mismatch" | "invalid-quote";

export type SimulationResult = PaperResult & {
  readonly accountId: PaperAccountId;
  readonly orderId: PaperOrderId;
} & (
  | { readonly status: Extract<SettlementStatus, "filled">; readonly fill: PaperFill }
  | { readonly status: "rejected"; readonly reason: FillRejectionReason }
);

export interface FillSimulator {
  simulate(order: PaperOrder, quote: PaperQuoteInput): SimulationResult;
}

/** Exact quoted all-in price (never better), plus a fixed seed-selected simulated delay.
 * No additional market impact, liquidity modelling, queueing, actual waiting or repricing.
 */
export class ReferenceSimulator implements FillSimulator {
  readonly #disclosure;

  constructor(seed: number) {
    this.#disclosure = referenceDisclosure(seed);
  }

  simulate(order: PaperOrder, quote: PaperQuoteInput): SimulationResult {
    checkOrder(order, this.#disclosure.seed);
    const result = {
      mode: "paper" as const, disclosure: this.#disclosure,
      accountId: order.accountId, orderId: order.id,
    };
    const reject = (reason: FillRejectionReason): SimulationResult => ({ ...result, status: "rejected", reason });

    if (quote == null || quote.status === "unknown") return reject("unknown-quote");
    if (quote.status === "unavailable") return reject("unavailable-quote");
    if (quote.status !== "observed" || quote.value == null) return reject("invalid-quote");
    const q = quote.value;
    if (q.mode !== "paper" || q.accountId !== order.accountId || q.orderId !== order.id ||
        q.requestId !== order.quoteRequestId || q.baseAssetId !== order.baseAssetId ||
        q.side !== order.side || q.baseUnits !== order.baseUnits) {
      return reject("quote-mismatch");
    }
    if (typeof q.allInQuoteUnits !== "bigint" || q.allInQuoteUnits <= 0n || !validTime(q.quotedAtMs)) {
      return reject("invalid-quote");
    }
    const filledAtMs = Math.max(order.createdAtMs, q.quotedAtMs) + this.#disclosure.latencyModel.delayMs;
    if (!validTime(filledAtMs)) return reject("invalid-quote");

    const fill: PaperFill = {
      mode: "paper", disclosure: this.#disclosure,
      id: `paper:fill:${order.id.slice("paper:order:".length)}`,
      orderId: order.id, accountId: order.accountId, quoteRequestId: order.quoteRequestId,
      baseAssetId: order.baseAssetId, side: order.side, baseUnits: order.baseUnits,
      quoteUnits: q.allInQuoteUnits, filledAtMs,
    };
    return { ...result, status: "filled", fill };
  }
}

/** TODO(frontier: F15) Q09: calibration corpus provenance/coverage and adequacy criteria are undecided.
 * This port describes a possible source, not live orders, credentials, or a history collector.
 */
export interface CalibrationSource {
  describe(): PaperObservation<{
    readonly sourceReference: string;
    readonly sampleCount: number;
    readonly windowStartMs: number;
    readonly windowEndMs: number;
  }>;
}

export { FrontierPendingError as NotImplementedError };

/** No calibrated fill, uncertainty estimate, or fallback to a falsely labelled reference result. */
export class CalibratedSimulator implements FillSimulator {
  constructor(_source: CalibrationSource) {}
  simulate(_order: PaperOrder, _quote: PaperQuoteInput): SimulationResult {
    throw new FrontierPendingError("F15", "@bark/paper.CalibratedSimulator.simulate", "Q09"); // TODO(frontier: F15) Q09
  }
}
