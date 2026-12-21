/**
 * Order evaluation diagnostics (M2).
 *
 * One pure report that puts the four views of an order batch side by side, per order:
 * - `validateOrder` at both boundaries;
 * - `usablePrice`, with the exact cause behind its answer;
 * - `evaluate` on the order alone;
 * - the decision `summarizeOrderBatch` gives the order within the batch.
 *
 * An API, UI or runner can show why each order does what it does. The report also flags any
 * fail-closed rule that the views break, so that a caller can raise an alarm. Nothing here decides
 * an order: every decision comes from `./orders.js` or `./order-summary.js`. The keeper loop
 * (`./keeper.js`) is not used here.
 *
 * The report is pure. It reads no clock, price feed, store or environment, and it never changes
 * the batch, an order or the input. One input always gives one report, in batch order.
 *
 * The price cause repeats the checks of `usablePrice`, in its order, so a UI can name the
 * missing fact. The usable flag itself always comes from `usablePrice`. A cause that disagrees with
 * it is reported as a violation, never trusted. Age and limit are given only where an age was
 * judged: on a usable or a stale price of the order's own mint and quote.
 *
 * A violation is a broken fail-closed rule. On a correct evaluator the list is empty, so any
 * entry is a defect to report and never a state to act on. The rules are these:
 * - "price-cause-mismatch": the cause and `usablePrice` disagree.
 * - "fire-without-usable-price": a price-dependent order fires on a price it cannot use.
 * - "not-met-without-usable-price": it waits as "not-met" on such a price (exec-03, M1).
 * - "decided-while-invalid": an order the keeper boundary rejects fires, expires or waits.
 * - "batch-looser-than-evaluate": the batch decides other than `evaluate`, and not by holding
 *   the order back. It may refuse an order, or wait where `evaluate` fires, and nothing else.
 * - "totals-not-conserved": the batch lists do not hold each order exactly once.
 */

import { summarizeOrderBatch, type OrderBatchResult, type OrderBatchSettings, type OrderBatchSummary, type OrderWaitCause } from "./order-summary.js";
import { OrderError, evaluate, usablePrice, validateOrder, type Decision, type Market, type Order } from "./orders.js";

/**
 * Why `usablePrice` answers as it does for one order, checked in its own order: the input's mint,
 * then the quote binding, then the price and its age. "unreadable" is an order or input that threw.
 */
export type PriceUsabilityCause =
  | "usable"
  | "unreadable"
  | "no-market-mint"
  | "other-mint"
  | "no-quote-binding"
  | "quote-unknown"
  | "quote-mismatch"
  | "no-price"
  | "price-age-unknown"
  | "stale-price";

export interface PriceDiagnostic {
  /** `usablePrice(order, market)`; false when it threw. */
  readonly usable: boolean;
  readonly cause: PriceUsabilityCause;
  /** Seconds between observation and the input's clock; only for a usable or stale price. */
  readonly ageSeconds?: number;
  /** The order's own maximum price age; only for a usable or stale price. */
  readonly limitSeconds?: number;
}

/** `validateOrder` at one boundary: valid, or rejected with its reason. */
export type OrderCheck = { readonly valid: true } | { readonly valid: false; readonly reason: string };

/** One decision on one order: from `evaluate` alone, or from the batch summary. */
export interface OrderView {
  readonly decision: Decision;
  readonly reason: string;
  /** Set on every wait, and only on a wait. */
  readonly state?: OrderWaitCause;
}

export interface OrderDiagnostic {
  /** Where the order sits in the batch, from 0. */
  readonly position: number;
  /** The id the batch summary reads; "" when the order has no readable string id. */
  readonly orderId: string;
  /** True for a readable price trigger or trailing stop: an order that needs a usable price. */
  readonly priceDependent: boolean;
  readonly creation: OrderCheck;
  readonly keeper: OrderCheck;
  readonly price: PriceDiagnostic;
  /** `evaluate(order, market)` on this order alone, without the batch rules. */
  readonly evaluation: OrderView;
  /** The batch summary's decision at this position. */
  readonly batch: OrderView;
}

export type OrderDiagnosticViolationKind =
  | "price-cause-mismatch"
  | "fire-without-usable-price"
  | "not-met-without-usable-price"
  | "decided-while-invalid"
  | "batch-looser-than-evaluate"
  | "totals-not-conserved";

export interface OrderDiagnosticViolation {
  readonly kind: OrderDiagnosticViolationKind;
  /** The order's position, or null for a rule on the batch as a whole. */
  readonly position: number | null;
  readonly orderId: string | null;
  readonly detail: string;
}

export interface OrderEvaluationDiagnostics {
  /** The number of orders in the batch. */
  readonly total: number;
  /** How many orders the batch summary lists under each decision. */
  readonly totals: Readonly<Record<Decision, number>>;
  /** True when the batch lists hold every order exactly once, in the list its result names. */
  readonly conserved: boolean;
  /** How many batch results wait on each cause. */
  readonly waitCauses: Readonly<Record<OrderWaitCause, number>>;
  /** Orders whose price `usablePrice` admits. */
  readonly usablePrices: number;
  /** Orders `validateOrder` rejects at creation, and at the keeper boundary. */
  readonly creationRejected: number;
  readonly keeperRejected: number;
  /** Orders the batch decides other than `evaluate` alone does: a duplicate id, a trailing stop, the batch age limit or unreadable settings. */
  readonly diverged: number;
  /** Broken fail-closed rules; empty on a correct evaluator. */
  readonly violations: readonly OrderDiagnosticViolation[];
  /** One diagnostic per order, in batch order. */
  readonly orders: readonly OrderDiagnostic[];
  /** The batch summary the diagnostics were read from. */
  readonly summary: OrderBatchSummary;
}

const THREW = "the order or the market input threw when read";
const QUOTE_FIELDS = ["quoteMint", "venue", "pool"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Seconds as a non-negative safe integer, the way the evaluator reads every time. */
function isWholeSeconds(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** The price checks of `usablePrice`, in its order, naming the first that fails. */
function classifyPrice(order: Order, market: Market): { cause: PriceUsabilityCause; ageSeconds?: number; limitSeconds?: number } {
  if (!isRecord(market) || typeof market.mint !== "string" || market.mint === "") return { cause: "no-market-mint" };
  if (market.mint !== order.mint) return { cause: "other-mint" };
  const bound: unknown = order.quote;
  if (!isRecord(bound) || !QUOTE_FIELDS.every((field) => typeof bound[field] === "string" && bound[field] !== "")) {
    return { cause: "no-quote-binding" };
  }
  for (const field of QUOTE_FIELDS) {
    const seen: unknown = market[field];
    if (typeof seen !== "string" || seen === "") return { cause: "quote-unknown" };
    if (seen !== bound[field]) return { cause: "quote-mismatch" };
  }
  const price: unknown = market.price;
  if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) return { cause: "no-price" };
  // Read lazily, in the evaluator's order, so a field it never reads cannot change the cause.
  const limit: unknown = order.settings.maxPriceAgeSeconds;
  if (!isWholeSeconds(limit) || !isWholeSeconds(market.now) || !isWholeSeconds(market.priceSlot) ||
      !isWholeSeconds(market.priceObservedAt) || market.priceObservedAt > market.now) {
    return { cause: "price-age-unknown" };
  }
  const ageSeconds = market.now - market.priceObservedAt;
  return { cause: ageSeconds > limit ? "stale-price" : "usable", ageSeconds, limitSeconds: limit };
}

function diagnosePrice(order: Order, market: Market): PriceDiagnostic {
  let usable: boolean;
  try {
    usable = usablePrice(order, market);
  } catch {
    usable = false;
  }
  try {
    return { usable, ...classifyPrice(order, market) };
  } catch {
    return { usable, cause: "unreadable" };
  }
}

function checkOrder(order: Order, boundary: "creation" | "keeper"): OrderCheck {
  try {
    validateOrder(order, boundary);
    return { valid: true };
  } catch (error) {
    // Only the validator's own message is repeated. Any other throw is reported without its message.
    return { valid: false, reason: error instanceof OrderError ? error.message : "the order threw when read" };
  }
}

function viewEvaluation(order: Order, market: Market): OrderView {
  try {
    const evaluation = evaluate(order, market);
    return evaluation.decision === "wait"
      ? { decision: "wait", reason: evaluation.reason, state: evaluation.state }
      : { decision: evaluation.decision, reason: evaluation.reason };
  } catch {
    return { decision: "refuse", reason: THREW };
  }
}

function viewBatchResult(result: OrderBatchResult | undefined): OrderView {
  if (result === undefined) return { decision: "refuse", reason: "the batch summary has no result at this position" };
  return result.decision === "wait"
    ? { decision: "wait", reason: result.reason, state: result.state }
    : { decision: result.decision, reason: result.reason };
}

function isPriceDependent(order: Order): boolean {
  try {
    return isRecord(order) && ((isRecord(order.trigger) && order.trigger.kind === "price") || order.trailing !== undefined);
  } catch {
    return false;
  }
}

/** True when the batch decision only holds back what `evaluate` decided: the same, a refusal, or a wait instead of a fire. */
function holdsBack(alone: Decision, inBatch: Decision): boolean {
  if (inBatch === alone || inBatch === "refuse") return true;
  return inBatch === "wait" && alone === "fire";
}

/** True when every order is in exactly one list, the one its result names, in batch order. */
function isConserved(summary: OrderBatchSummary, total: number): boolean {
  const results = summary.results;
  if (summary.total !== total || results.length !== total) return false;
  for (let position = 0; position < total; position += 1) {
    if (results[position]?.position !== position) return false;
  }
  const same = (listed: readonly string[], decision: Decision): boolean => {
    const named = results.filter((result) => result.decision === decision);
    return listed.length === named.length && named.every((result, at) => listed[at] === result.orderId);
  };
  const refusals = results.filter((result) => result.decision === "refuse");
  const refusedMatch = summary.refused.length === refusals.length && refusals.every((result, at) => {
    const listed = summary.refused[at];
    return listed?.position === result.position && listed.orderId === result.orderId && listed.reason === result.reason;
  });
  return same(summary.fireable, "fire") && same(summary.waiting, "wait") && same(summary.expired, "expire") &&
    same(summary.closed, "cancelled") && refusedMatch;
}

/**
 * The fail-closed rules the diagnostics of one batch break, per order in batch order, then the
 * batch's own conservation rule. It is pure over the data it is given, so a stored or received
 * report can be checked again. `buildOrderEvaluationDiagnostics` calls it on every report it builds.
 */
export function findOrderDiagnosticViolations(
  diagnostics: readonly OrderDiagnostic[],
  summary: OrderBatchSummary,
): OrderDiagnosticViolation[] {
  const found: OrderDiagnosticViolation[] = [];
  const add = (kind: OrderDiagnosticViolationKind, at: OrderDiagnostic | null, detail: string): void => {
    found.push({ kind, position: at === null ? null : at.position, orderId: at === null ? null : at.orderId, detail });
  };
  for (const diagnostic of diagnostics) {
    const { price, evaluation, batch } = diagnostic;
    const views = [["evaluate", evaluation], ["batch", batch]] as const;
    if (price.usable !== (price.cause === "usable")) {
      add("price-cause-mismatch", diagnostic, "usablePrice says " + String(price.usable) + " but the cause is " + price.cause);
    }
    if (diagnostic.priceDependent && !price.usable) {
      for (const [name, view] of views) {
        if (view.decision === "fire") add("fire-without-usable-price", diagnostic, name + " fires on a price that is " + price.cause);
        if (view.state === "not-met") add("not-met-without-usable-price", diagnostic, name + " waits as not-met on a price that is " + price.cause);
      }
    }
    if (!diagnostic.keeper.valid) {
      for (const [name, view] of views) {
        if (view.decision === "fire" || view.decision === "expire" || view.decision === "wait") {
          add("decided-while-invalid", diagnostic, name + " decides " + view.decision + " on an order the keeper boundary rejects");
        }
      }
    }
    if (!holdsBack(evaluation.decision, batch.decision)) {
      add("batch-looser-than-evaluate", diagnostic, "the batch decides " + batch.decision + " where evaluate decides " + evaluation.decision);
    }
  }
  if (!isConserved(summary, diagnostics.length)) {
    add("totals-not-conserved", null, "the batch lists do not hold each of the " + diagnostics.length + " orders exactly once");
  }
  return found;
}

/**
 * Diagnoses one batch of orders on one mint's market input, in batch order.
 *
 * The arguments are those of `summarizeOrderBatch`, and so is the contract. A batch that is not an
 * array is a caller error, and it throws an `OrderError`. Any other input is reported per order, never
 * thrown, even an order or input whose fields throw. `settings` reaches the batch summary only:
 * `usablePrice` and `evaluate` see each order with its own limit, as the keeper does.
 */
export function buildOrderEvaluationDiagnostics(
  orders: readonly Order[],
  market: Market,
  settings?: OrderBatchSettings,
): OrderEvaluationDiagnostics {
  if (!Array.isArray(orders)) throw new OrderError("an order batch must be an array");
  const summary = summarizeOrderBatch(orders, market, settings);
  const perOrder: OrderDiagnostic[] = [];
  const waitCauses: Record<OrderWaitCause, number> = {
    "not-met": 0,
    "no-price": 0,
    "stale-price": 0,
    "price-age-unknown": 0,
    "source-cannot-observe": 0,
    "high-water-mark-unknown": 0,
  };
  let usablePrices = 0;
  let creationRejected = 0;
  let keeperRejected = 0;
  let diverged = 0;
  for (let position = 0; position < orders.length; position += 1) {
    const order = orders[position] as Order;
    const result = summary.results[position];
    const diagnostic: OrderDiagnostic = {
      position,
      orderId: result?.orderId ?? "",
      priceDependent: isPriceDependent(order),
      creation: checkOrder(order, "creation"),
      keeper: checkOrder(order, "keeper"),
      price: diagnosePrice(order, market),
      evaluation: viewEvaluation(order, market),
      batch: viewBatchResult(result),
    };
    perOrder.push(diagnostic);
    if (diagnostic.price.usable) usablePrices += 1;
    if (!diagnostic.creation.valid) creationRejected += 1;
    if (!diagnostic.keeper.valid) keeperRejected += 1;
    if (diagnostic.evaluation.decision !== diagnostic.batch.decision) diverged += 1;
    if (diagnostic.batch.state !== undefined) waitCauses[diagnostic.batch.state] += 1;
  }
  const violations = findOrderDiagnosticViolations(perOrder, summary);
  return {
    total: orders.length,
    totals: {
      fire: summary.fireable.length,
      wait: summary.waiting.length,
      expire: summary.expired.length,
      cancelled: summary.closed.length,
      refuse: summary.refused.length,
    },
    conserved: !violations.some((violation) => violation.kind === "totals-not-conserved"),
    waitCauses,
    usablePrices,
    creationRejected,
    keeperRejected,
    diverged,
    violations,
    orders: perOrder,
    summary,
  };
}
