/** Pure reference simulation, never a quote provider or execution/settlement system. */
import { randomUUID } from "node:crypto";
import { FrontierPendingError } from "@bark/frontier";
import type { Quote } from "@bark/orderentry";
import type { SettlementStatus } from "@bark/execution";
import {
  referenceDisclosure, type PaperAccountId, type PaperFill, type PaperObservation,
  type PaperOrder, type PaperOrderId, type PaperResult,
} from "./types.js";
import {
  advancePaperBridge, isPaperBridgeOver, paperBridgeNativeCoin, PAPER_BRIDGE_OUTCOMES, PaperBridgeError,
  readChosenBridgeOffers, readPaperBridgeChoice,
  type PaperBridgeChoice, type PaperBridgeMovement, type PaperBridgeOutcome, type PaperBridgeRefusal,
  type PaperBridgeTransfer,
} from "./simulated-bridge-choice.js";
import { checkContext, checkOrder, validTime } from "./validation.js";

/** With a supplied current time, a quote may be dated at most this long after it (clock skew only). */
export const PAPER_QUOTE_MAX_LEAD_MS = 60_000;

/** Without a current time, a quote may be dated at most this long after its order's creation.
 * One day is deliberately wide, because refusing an honest late quote ends the order. It still
 * bounds the harm: a wrong quote time holds an account back for about a day at most.
 * `PaperRecords` passes its event time to the simulator: with `atMs`, a quote may be at most
 * `PAPER_QUOTE_MAX_LEAD_MS` after `atMs`, whatever the order's age. Only without `atMs` does it use this limit.
 */
export const PAPER_QUOTE_MAX_ORDER_LAG_MS = 86_400_000;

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
  /** Unix milliseconds. A time too far ahead is an `invalid-quote`; see the two limits above. */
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
  /** `atMs` is the caller's current time in Unix milliseconds; no clock is read here. */
  simulate(order: PaperOrder, quote: PaperQuoteInput, atMs?: number): SimulationResult;
}

/** Exact quoted all-in price (never better), plus a fixed seed-selected simulated delay.
 * No additional market impact, liquidity modelling, queueing, actual waiting or repricing.
 *
 * A fill inherits the quote's time, and paper history only moves forward, so a quote dated far
 * ahead would refuse every later order. Such a quote is rejected as `invalid-quote`: more than
 * `PAPER_QUOTE_MAX_LEAD_MS` after `atMs`, or, when the caller supplies no `atMs`, more than
 * `PAPER_QUOTE_MAX_ORDER_LAG_MS` after the order's creation. Both limits are inclusive.
 * Old quotes still fill: there is no expiry model.
 */
export class ReferenceSimulator implements FillSimulator {
  readonly #disclosure;

  constructor(seed: number) {
    this.#disclosure = referenceDisclosure(seed);
  }

  simulate(order: PaperOrder, quote: PaperQuoteInput, atMs?: number): SimulationResult {
    checkOrder(order, this.#disclosure.seed);
    if (atMs !== undefined && (!validTime(atMs) || atMs < order.createdAtMs)) {
      throw new TypeError("Invalid paper simulation time");
    }
    const result = {
      mode: "paper" as const, disclosure: this.#disclosure,
      accountId: order.accountId, orderId: order.id,
    };
    const reject = (reason: FillRejectionReason): SimulationResult => ({ ...result, status: "rejected", reason });

    if (quote == null || quote.status === "unknown") return reject("unknown-quote");
    if (quote.status === "unavailable") return reject("unavailable-quote");
    if (quote.status !== "observed" || quote.value == null) return reject("invalid-quote");
    const q = quote.value;
    // Read once: the amount and time that pass the checks are the ones the fill carries.
    const { allInQuoteUnits, quotedAtMs } = q;
    if (q.mode !== "paper" || q.accountId !== order.accountId || q.orderId !== order.id ||
        q.requestId !== order.quoteRequestId || q.baseAssetId !== order.baseAssetId ||
        q.side !== order.side || q.baseUnits !== order.baseUnits) {
      return reject("quote-mismatch");
    }
    if (typeof allInQuoteUnits !== "bigint" || allInQuoteUnits <= 0n || !validTime(quotedAtMs)) {
      return reject("invalid-quote");
    }
    // Subtract, never add: the difference of two valid times is always exact.
    const tooFarAhead = atMs === undefined
      ? quotedAtMs - order.createdAtMs > PAPER_QUOTE_MAX_ORDER_LAG_MS
      : quotedAtMs - atMs > PAPER_QUOTE_MAX_LEAD_MS;
    if (tooFarAhead) return reject("invalid-quote");
    const filledAtMs = Math.max(order.createdAtMs, quotedAtMs) + this.#disclosure.latencyModel.delayMs;
    if (!validTime(filledAtMs)) return reject("invalid-quote");

    const fill: PaperFill = {
      mode: "paper", disclosure: this.#disclosure,
      id: `paper:fill:${order.id.slice("paper:order:".length)}`,
      orderId: order.id, accountId: order.accountId, quoteRequestId: order.quoteRequestId,
      baseAssetId: order.baseAssetId, side: order.side, baseUnits: order.baseUnits,
      quoteUnits: allInQuoteUnits, filledAtMs,
    };
    return { ...result, status: "filled", fill };
  }

  /** The transfer as it starts from the chosen offer. Its movements take `sourceUnits` and the fixed fee.
   * It stores nothing and knows no balance. `PaperRecords.startBridge` does both.
   *
   * Throws a `PaperBridgeError` for bad input, or when the chosen offer cannot start a transfer at `atMs`. */
  startBridge(input: PaperBridgeChoice): PaperBridgeTransfer {
    const choice = readPaperBridgeChoice(input);
    const { accountId, requestId, from, to, sourceUnits, atMs } = choice;
    const [offer, alternative] = readChosenBridgeOffers(choice);
    const { status, terms } = offer;
    if (!offer.choosable || terms === null) {
      throw new PaperBridgeError(status === "quoted" ? "quote-unknown" : `quote-${status}`,
        "The chosen bridge offer is " + status + ". Ask for a new quote");
    }
    const movements: PaperBridgeMovement[] = [{ kind: "sent", asset: from, units: -sourceUnits }];
    const { nativeFee } = terms.costs;
    if (nativeFee) movements.push({ kind: "native-fee", asset: paperBridgeNativeCoin(from.network), units: -nativeFee });
    return advancePaperBridge({
      mode: "paper", disclosure: this.#disclosure, id: `paper:bridge-transfer:${randomUUID()}`,
      accountId, requestId, from, to, sourceUnits, offer, terms, alternative,
      minReceiveDifference: alternative.choosable && alternative.terms !== null
        ? terms.minReceive - alternative.terms.minReceive : null,
      startedAtMs: atMs, barkFeeBps: 0,
    }, "in-transit", atMs, movements);
  }

  /** The transfer after the outcome that the caller wants to practise. A delivery pays exactly `minReceive`.
   * A refund pays exactly what the quote says comes back. All other outcomes move no units.
   *
   * Throws a `PaperBridgeError` when the outcome is not possible at `atMs`. */
  simulateBridge(transfer: PaperBridgeTransfer, outcome: PaperBridgeOutcome, atMs: number): PaperBridgeTransfer {
    checkContext(transfer, this.#disclosure.seed);
    const refuse = (reason: PaperBridgeRefusal, message: string): never => {
      throw new PaperBridgeError(reason, message);
    };
    if (!PAPER_BRIDGE_OUTCOMES.includes(outcome)) refuse("invalid-input", "Expected a paper bridge outcome");
    if (isPaperBridgeOver(transfer.status)) refuse("transfer-settled", "The paper bridge transfer has ended");
    if (!validTime(atMs) || atMs < transfer.updatedAtMs) {
      refuse("invalid-input", "Paper bridge event time must not precede the transfer's last event");
    }
    if (outcome === "unknown" || outcome === "stale" || outcome === "partial") {
      return advancePaperBridge(transfer, outcome, atMs);
    }

    if (atMs - transfer.startedAtMs < this.#disclosure.latencyModel.delayMs) {
      refuse("too-early", "The simulated delay is not over yet");
    }
    const { from, to, terms: { minReceive, deadline, refund } } = transfer;
    // The deadline is the last whole second in which the order can be filled.
    const fillable = deadline === null || atMs < (Number(deadline) + 1) * 1_000;
    const movements: PaperBridgeMovement[] = [];
    if (outcome === "completed") {
      if (!fillable) refuse("deadline-passed", "The order can only be refunded after its deadline");
      movements.push({ kind: "delivered", asset: to, units: minReceive });
    } else if (outcome === "refunded") {
      if (refund.opens === "after-deadline" && fillable) refuse("refund-not-open", "The order can still be filled");
      if (refund.units === null) return refuse("quote-partial", "The refund of this quote is not known");
      if (refund.units > 0n) movements.push({ kind: "refunded", asset: from, units: refund.units });
      const coin = paperBridgeNativeCoin(from.network);
      if (refund.nativeUnits) movements.push({ kind: "native-fee-refunded", asset: coin, units: refund.nativeUnits });
    }
    return advancePaperBridge(transfer, outcome, atMs, movements);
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
