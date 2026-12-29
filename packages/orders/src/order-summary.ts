/**
 * Conditional-order batch summary (M2).
 *
 * One pass over an order batch and one mint's market input. An API, UI or runner reads what
 * would fire, what waits and on what, what expired, what is closed and what is refused, and why.
 * Every order is decided by `evaluate` from `./orders.js`, the evaluator the keeper uses. When the
 * caller also passes the keeper's carried state, `tick` from `./keeper.js` decides each trailing
 * stop on its own.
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

import { types } from "node:util";
import { tick, type KeeperState } from "./keeper.js";
import { OrderError, evaluate, usablePrice, type Decision, type Evaluation, type Market, type Order, type OrderSettings } from "./orders.js";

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
  const limit: unknown = (settings as OrderBatchSettings).maxPriceAgeSeconds;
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
  return Object.create(order, { settings: { value: { ...order.settings, maxPriceAgeSeconds: limit } } });
}

/**
 * A shallow copy of the carried trailing marks, by order id; null when they cannot be read. It is
 * the same copy that `tick` takes, but made once per batch. An array is refused: it has no order ids,
 * and read as "no marks yet" it would restart every stop from the current price.
 */
function copyCarriedMarks(carried: unknown): Record<string, unknown> | null {
  try {
    if (typeof carried !== "object" || carried === null) return null;
    const marks: unknown = (carried as { trailing?: unknown }).trailing;
    if (typeof marks !== "object" || marks === null || Array.isArray(marks)) return null;
    return Object.fromEntries(Object.getOwnPropertyNames(marks).map(id => [id, (marks as Record<string, unknown>)[id]]));
  } catch {
    return null;
  }
}

// Slice plain records without invoking getters. The keeper validates other containers.
function terminalFor(carried: KeeperState, id: string): KeeperState["terminal"] {
  const prior = Object.hasOwn(carried, "terminal") ? carried.terminal : undefined;
  if (!prior || types.isProxy(prior)) return prior;
  const prototype = Object.getPrototypeOf(prior);
  if (prototype !== Object.prototype && prototype !== null) return prior;
  const entry = Object.getOwnPropertyDescriptor(prior, id);
  if (!entry) return undefined;
  return "value" in entry ? { [id]: entry.value } : prior;
}

/**
 * The keeper's own decision on one open trailing stop: `tick` on that order alone, with a state
 * that holds only that id's mark or terminal decision. Unreadable marks (null) are passed
 * on as an entry that cannot be read, so `tick` refuses the stop with its own reason.
 */
function decideTrailing(
  order: Order, market: Market, marks: Readonly<Record<string, unknown>> | null, terminal?: KeeperState["terminal"],
): Verdict {
  const id = order.id;
  const own = marks === null ? { [id]: null } : Object.hasOwn(marks, id) ? { [id]: marks[id] } : {};
  try {
    const { fired, expired, refused, waiting } = tick([order], market, { trailing: own as KeeperState["trailing"], terminal });
    const decided = fired[0] ?? expired[0] ?? refused[0] ?? waiting[0];
    return decided?.evaluation ?? { decision: "refuse", reason: "the keeper gives this trailing stop no decision" };
  } catch {
    // The carried entry may throw when read.
    return { decision: "refuse", reason: "carried trailing state cannot be read" };
  }
}

/**
 * Decides one entry the way the keeper's tick would. `marks` is undefined when the caller passed
 * no carried state; then a trailing stop with a usable price is left undecided.
 */
function summarizeEntry(
  entry: unknown,
  market: Market,
  limit: number | undefined,
  timesPassed: (id: string) => number,
  marks: Readonly<Record<string, unknown>> | null | undefined,
  carried?: KeeperState,
): Verdict {
  const order = buildAgeLimitedOrder(entry, limit) as Order;
  const evaluation = evaluate(order, market);
  if (evaluation.decision === "cancelled" || (evaluation.decision === "refuse" && !carried)) return evaluation;
  const trailing = order?.trailing;
  const terminal = carried && trailing !== undefined && typeof order.id === "string"
    ? terminalFor(carried, order.id) : undefined;
  // A recorded id takes precedence over duplicate, expiry and price checks.
  if (evaluation.decision === "refuse" && terminal === undefined) return evaluation;
  if (timesPassed(order.id) > 1 && !(terminal && Object.hasOwn(terminal, order.id))) {
    if (evaluation.decision === "refuse") return evaluation;
    return { decision: "refuse", reason: "order id " + order.id + " is passed more than once in this batch" };
  }
  if (trailing !== undefined && (terminal !== undefined || evaluation.decision !== "expire")) {
    if (marks !== undefined) return decideTrailing(order, market, marks, terminal);
    const distanceBps: unknown = trailing.distanceBps;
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
 * stop is decided as the next tick would decide it. A carried state that cannot be read refuses
 * every open trailing stop that has not expired. It changes no other order. A batch that is not an
 * array is a caller error: it throws an `OrderError`. Any other input is reported per order, never
 * thrown, even an order, input or carried state whose fields throw.
 */
export function summarizeOrderBatch(
  orders: readonly Order[],
  market: Market,
  settings?: OrderBatchSettings,
  carried?: KeeperState,
): OrderBatchSummary {
  if (!Array.isArray(orders)) throw new OrderError("an order batch must be an array");
  const batch = checkBatchSettings(settings);
  const marks = carried === undefined ? undefined : copyCarriedMarks(carried);
  // One id is one order (exec-03, H3): count each readable id, closed entries included.
  const seen: Record<string, number> = Object.create(null);
  const entries = Array.from({ length: orders.length }, (_, position) => {
    const entry = orders[position];
    if (typeof entry !== "object" || entry === null) return { entry, order: entry, orderId: "" };
    let orderId = "";
    try {
      const id = entry.id;
      if (typeof id === "string") {
        orderId = id;
        seen[id] = (seen[id] ?? 0) + 1;
      }
      const status = entry.status;
      if (status === "fired" || status === "cancelled" || status === "expired") {
        return { entry, order: entry, orderId, closed: status };
      }
      // Keep the original receiver under tighter batch limits.
      const order = new Proxy({ id, mint: entry.mint } as Order, {
        get(target, field) {
          if (field === "trailing" && !Object.hasOwn(target, field)) target.trailing = entry.trailing;
          return Object.hasOwn(target, field) ? Reflect.get(target, field) : Reflect.get(entry, field);
        },
      });
      return { entry, order, orderId };
    } catch {
      return { entry, order: entry, orderId, unreadable: true };
    }
  });
  const timesPassed = (id: string): number => seen[id] ?? 0;

  const fireable: string[] = [];
  const waiting: string[] = [];
  const expired: string[] = [];
  const closed: string[] = [];
  const refused: { orderId: string; reason: string; position: number }[] = [];
  const results: OrderBatchResult[] = [];
  for (const [position, { entry, order, orderId, closed: status, unreadable }] of entries.entries()) {
    let verdict: Verdict;
    try {
      // Refuse changes since counting. Only the pinned identity reaches the keeper.
      if (status !== undefined) {
        verdict = { decision: "cancelled", reason: "order is " + status };
      } else if (unreadable) {
        verdict = { decision: "refuse", reason: "the order or the market input threw when read" };
      } else if (entry !== order && (!Object.is(entry.id, order.id) || !Object.is(entry.mint, order.mint))) {
        verdict = { decision: "refuse", reason: "order identity changed while reading the batch" };
      } else if ("refusal" in batch) {
        // A closed order stays closed; no other order is decided under settings that cannot be read.
        const evaluation = evaluate(order, market);
        verdict = evaluation.decision === "cancelled" ? evaluation : { decision: "refuse", reason: batch.refusal };
      } else {
        verdict = summarizeEntry(order, market, batch.limit, timesPassed, marks, carried);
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
