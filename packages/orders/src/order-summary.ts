/**
 * Conditional-order batch summary (M2).
 *
 * One pass over an order batch and one mint's market input. An API, UI or runner reads what
 * would fire, what waits and on what, what expired, what is closed and what is refused, and why.
 * Every order is decided by `evaluate` from `./orders.js`, the evaluator the keeper uses. When the
 * caller supplies keeper state, both paths use the same snapshot and stop evaluator.
 *
 * The summary is pure. It reads no clock, price feed or store, and it never changes the batch, an
 * order, the input or the carried state. Its lists keep the batch order, so one input always gives
 * one summary. Each order lands in exactly one list, and `results` explains each one by position.
 *
 * It keeps every fail-closed rule of the evaluator. An order for another mint is refused, never
 * fired or expired. An input with no valid clock or event time refuses every order that is not
 * already closed. A buy with a trailing stop is refused (Money 16 A). So is a price-dependent order
 * with no maximum price age (H2). A price older than the order's own limit never fires anything:
 * the order waits with the state "stale-price", never "not-met" (exec-03, M1).
 *
 * Two keeper rules sit outside `evaluate`, and the summary applies both. An id passed more than
 * once is refused for every entry that is not closed (exec-03, H3). A trailing stop with an
 * invalid distance is refused.
 *
 * A trailing stop with a usable price can be judged only from the keeper's high-water mark. Without
 * the carried state the summary does not hold that mark, so the stop is never listed as fireable.
 * It waits, with the state "high-water-mark-unknown": the condition was not checked. With the
 * carried state, the stop gets the decision and the reason that `tick` would give it:
 * - the keeper refuses any id it already fired or expired;
 * - it fires or waits as "not-met" on its own mark, raised first by a higher price;
 * - with no mark yet, it starts from this input's price, as on the keeper's first tick;
 * - it is refused on a mark for another mint, quote mint, venue or pool, or with no valid
 *   high-water value, and on a carried state that cannot be read.
 * The raised mark is not returned. Only the keeper moves its state.
 */

import { snapshotKeeperBatch, type KeeperState } from "./keeper.js";
import { OrderError, usablePrice, type Decision, type Evaluation, type Market, type Order, type OrderSettings } from "./orders.js";

/**
 * What a waiting order waits on. The evaluator's own states, and one more: a trailing stop whose
 * drawdown was not judged, because the caller passed no carried keeper state. Only "not-met" means
 * that the input was usable and the condition was checked.
 */
export type OrderWaitCause = Extract<Evaluation, { decision: "wait" }>["state"] | "high-water-mark-unknown";

/**
 * Batch-wide limits on top of each order's own settings. Any `OrderSettings` value is one. Only
 * `maxPriceAgeSeconds` is read, and it only tightens. An order's own shorter limit stays. An
 * order with no limit gets none from the batch; H2 still refuses it.
 */
export type OrderBatchSettings = Pick<OrderSettings, "maxPriceAgeSeconds">;

/** The decision on one order of the batch, at its position in the batch. */
export interface OrderBatchResult {
  /** Where the order sits in the batch, from 0. */
  readonly position: number;
  /** The order's id; "" when it has no readable string id (no valid order has the id ""). */
  readonly orderId: string;
  /** The evaluator's decision; "cancelled" is any closed order (fired, cancelled or expired). */
  readonly decision: Decision;
  readonly reason: string;
  /** Set on every wait, and only on a wait. */
  readonly state?: OrderWaitCause;
}

export interface OrderBatchSummary {
  /** The number of orders in the batch; every one is in exactly one list below. */
  readonly total: number;
  /** Ids of the orders that would fire on this input. */
  readonly fireable: readonly string[];
  /** Ids of the orders that wait; `results` says what each one waits on. */
  readonly waiting: readonly string[];
  /** Ids of the orders that expire on this input's clock. */
  readonly expired: readonly string[];
  /** Ids of the orders that were already closed: their status is fired, cancelled or expired. */
  readonly closed: readonly string[];
  /** Orders this input cannot decide, each with why. Waiting does not fix these. */
  readonly refused: readonly { readonly orderId: string; readonly reason: string; readonly position: number }[];
  /** One result per order, in batch order. */
  readonly results: readonly OrderBatchResult[];
}

/** An evaluation, or the one wait the summary adds for a trailing stop without carried state. */
type Verdict = Evaluation | { decision: "wait"; reason: string; state: "high-water-mark-unknown" };

/** Seconds as a non-negative safe integer, the way the evaluator reads every time. */
function checkWholeSeconds(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/**
 * The batch's age limit, or a refusal when the settings cannot be read. Undefined settings, or
 * settings with no `maxPriceAgeSeconds`, set no limit. Anything else must be whole seconds.
 */
function checkBatchSettings(settings: unknown): { limit: number | undefined } | { refusal: string } {
  if (settings === undefined) return { limit: undefined };
  if (typeof settings !== "object" || settings === null) return { refusal: "batch settings cannot be read" };
  let limit: unknown;
  try {
    limit = (settings as OrderBatchSettings).maxPriceAgeSeconds;
  } catch {
    return { refusal: "batch settings cannot be read" };
  }
  if (limit === undefined) return { limit: undefined };
  if (!checkWholeSeconds(limit)) return { refusal: "batch maximum price age must be whole seconds, 0 or more" };
  return { limit };
}

/**
 * The entry as the evaluator sees it under the batch limit. A copy is made only when the
 * batch limit is shorter than the order's own valid limit; the entry itself is never changed.
 */
function buildAgeLimitedOrder(entry: unknown, limit: number | undefined): unknown {
  if (limit === undefined || typeof entry !== "object" || entry === null) return entry;
  const order = entry as Order;
  const settings: unknown = order.settings;
  if (typeof settings !== "object" || settings === null) return entry;
  const own: unknown = (settings as OrderSettings).maxPriceAgeSeconds;
  if (!checkWholeSeconds(own) || own <= limit) return entry;
  return { ...order, settings: { ...order.settings, maxPriceAgeSeconds: limit } };
}

function summarizeEntry(
  entry: Order,
  snapshot: ReturnType<typeof snapshotKeeperBatch>,
  limit: number | undefined,
  hasState: boolean,
): Verdict {
  const { market, passed, decideTrailing } = snapshot;
  const order = buildAgeLimitedOrder(entry, limit) as Order;
  const evaluation = snapshot.evaluateCaptured(order);
  if (evaluation.decision === "cancelled" || evaluation.decision === "refuse") return evaluation;
  if (passed[order.id] > 1) {
    return { decision: "refuse", reason: "order id " + order.id + " is passed more than once in this batch" };
  }
  if (order.trailing !== undefined && evaluation.decision !== "expire") {
    if (hasState) return decideTrailing(order, evaluation).evaluation;
    const distanceBps: unknown = order.trailing.distanceBps;
    if (typeof distanceBps !== "number" || !Number.isInteger(distanceBps) || distanceBps <= 0 || distanceBps > 10_000) {
      return { decision: "refuse", reason: "invalid trailing distance " + String(distanceBps) + " bps" };
    }
    if (!usablePrice(order, market)) {
      // evaluate() held this price-dependent order and said which fact about the price is missing
      return evaluation.decision === "wait" ? evaluation : { decision: "refuse", reason: "trailing stop has no usable price" };
    }
    return {
      decision: "wait",
      reason: "trailing stop: decided only from the keeper's high-water mark, which this summary does not hold",
      state: "high-water-mark-unknown",
    };
  }
  return evaluation;
}

/**
 * Summarizes what one market input decides for a batch of orders, in batch order.
 *
 * `market` is one mint's input, as for the keeper. `settings` can set a batch-wide maximum price
 * age, which only tightens each order's own. Settings that cannot be read refuse every order that
 * is not already closed. `carried` is the state from the keeper's last tick; with it, each trailing
 * stop uses the keeper's evaluator. Terminal history takes precedence for every open id.
 * Unreadable history blocks all open orders. Unreadable marks block unexpired stops.
 * A non-array batch throws an `OrderError`. Any other input is reported per order, never
 * thrown, even an order, input or carried state whose fields throw.
 */
export function summarizeOrderBatch(
  orders: readonly Order[],
  market: Market,
  settings?: OrderBatchSettings,
  carried?: KeeperState,
): OrderBatchSummary {
  if (!Array.isArray(orders)) throw new OrderError("an order batch must be an array");
  const snapshot = snapshotKeeperBatch(orders, market, carried);
  const { entries, marketProblem, replayRefusal } = snapshot;
  const batch = checkBatchSettings(snapshot.batchSettings(settings));

  const fireable: string[] = [];
  const waiting: string[] = [];
  const expired: string[] = [];
  const closed: string[] = [];
  const refused: { orderId: string; reason: string; position: number }[] = [];
  const results: OrderBatchResult[] = [];
  for (const [position, { order, problem }] of entries.entries()) {
    const entry = typeof order === "object" ? order : undefined;
    const orderId = typeof entry?.id === "string" ? entry.id : "";
    const status = entry?.status;
    const replay = replayRefusal(orderId);
    let verdict: Verdict;
    try {
      if (status === "fired" || status === "expired" || status === "cancelled") {
        verdict = { decision: "cancelled", reason: "order is " + status };
      } else if (replay !== undefined) {
        verdict = { decision: "refuse", reason: replay };
      } else if ("refusal" in batch) {
        verdict = { decision: "refuse", reason: batch.refusal };
      } else if (problem) {
        verdict = { decision: "refuse", reason: problem };
      } else if (marketProblem) {
        verdict = { decision: "refuse", reason: marketProblem };
      } else {
        verdict = summarizeEntry(order, snapshot, batch.limit, carried !== undefined);
      }
    } catch {
      verdict = { decision: "refuse", reason: "the order or the market input threw when read" };
    }
    if (verdict.decision === "wait") {
      waiting.push(orderId);
      results.push({ position, orderId, decision: "wait", reason: verdict.reason, state: verdict.state });
      continue;
    }
    if (verdict.decision === "fire") fireable.push(orderId);
    else if (verdict.decision === "expire") expired.push(orderId);
    else if (verdict.decision === "cancelled") closed.push(orderId);
    else refused.push({ orderId, reason: verdict.reason, position });
    results.push({ position, orderId, decision: verdict.decision, reason: verdict.reason });
  }
  return { total: entries.length, fireable, waiting, expired, closed, refused, results };
}
