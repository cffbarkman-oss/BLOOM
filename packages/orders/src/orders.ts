/**
 * Conditional orders.
 *
 * The two products that document automation (F52, F53) converge on four trigger types, and none of
 * them documents all four. This module treats the trigger as a discriminant rather than as a
 * separate feature per product, because the alternative - a TP/SL engine beside a limit-order
 * engine - is how a product ends up with two components disagreeing about whether a position closed.
 *
 * Evaluation is pure: the keeper supplies the market, the order decides, and nothing here reads a
 * clock or a price feed. The market input names the one mint it was observed for, and an order
 * for any other mint is refused rather than decided.
 */

export type Side = "buy" | "sell";

export type Trigger =
  | { kind: "immediate" }
  | { kind: "price"; op: "above" | "below"; price: number }
  | { kind: "event"; event: "migration" | "graduation" }
  | { kind: "time"; at: number };

export type OrderStatus = "open" | "fired" | "cancelled" | "expired";

export interface OrderSettings {
  slippageBps: number;
  priorityLamports: bigint;
  /** Maximum age of a price used by this simulated order, in seconds. */
  maxPriceAgeSeconds?: number;
}

export interface Order {
  id: string;
  mint: string;
  side: Side;
  /** Quote amount, in lamports for SOL-denominated orders. */
  sizeLamports: bigint;
  trigger: Trigger;
  /** Set for protective orders attached to an open position. */
  positionId?: string;
  settings: OrderSettings;
  createdAt: number;
  expiresAt?: number;
  status: OrderStatus;
  /** When set, the keeper maintains a high-water mark and fires on the drawdown. */
  trailing?: { distanceBps: number };
}

export interface Market {
  /**
   * The one mint every field of this input was observed for (CLAUDE-execution-003). An order for
   * any other mint is refused: it must not fire, expire or move trailing state on this input.
   */
  mint: string;
  price?: number;
  priceObservedAt?: number;
  priceSlot?: number;
  migrationSupport?: "unsupported";
  /** The most recent chain event the keeper observed. */
  lastEvent?: { kind: "migration" | "graduation"; at: number };
  now: number;
}

export type Decision = "fire" | "wait" | "expire" | "cancelled" | "refuse";

export interface Evaluation {
  decision: Decision;
  reason: string;
}

export class OrderError extends Error {
  public override readonly name = "OrderError";
}

function validTime(value: number | undefined): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Why this market input must not be used for this order, or null when it is the order's own mint.
 * A missing or empty mint is refused as well: an input that names no mint speaks for no order.
 */
function mintRefusal(order: Order, market: Market): string | null {
  if (typeof market.mint !== "string" || market.mint === "") return "market input names no mint";
  if (market.mint !== order.mint) return "market input is for mint " + market.mint + ", not this order's mint";
  return null;
}

export function usablePrice(order: Order, market: Market): market is Market & { price: number } {
  if (mintRefusal(order, market) !== null) return false; // another mint's price is not this order's price
  if (market.price === undefined || !Number.isFinite(market.price) || market.price <= 0) return false;
  const limit = order.settings.maxPriceAgeSeconds;
  if (limit === undefined) return true; // Historical offline replay has no age policy.
  return validTime(limit) && validTime(market.now) && validTime(market.priceSlot) &&
    validTime(market.priceObservedAt) && market.priceObservedAt <= market.now &&
    market.now - market.priceObservedAt <= limit;
}

export function validateOrder(order: Order): void {
  if (typeof order.sizeLamports !== "bigint" || order.sizeLamports <= 0n) throw new OrderError("an order needs a positive size");
  if (!Number.isInteger(order.settings.slippageBps) || order.settings.slippageBps < 0 || order.settings.slippageBps > 10_000) {
    throw new OrderError("slippage must be within 0..10000 bps");
  }
  if (typeof order.settings.priorityLamports !== "bigint" || order.settings.priorityLamports < 0n)
    throw new OrderError("priority fee must be nonnegative lamports");
  if (order.settings.maxPriceAgeSeconds !== undefined && !validTime(order.settings.maxPriceAgeSeconds))
    throw new OrderError("invalid maximum price age");
  if (!validTime(order.createdAt) || (order.expiresAt !== undefined &&
      (!validTime(order.expiresAt) || order.expiresAt < order.createdAt))) throw new OrderError("invalid order lifetime");
  if (order.trailing && (!Number.isInteger(order.trailing.distanceBps) ||
      order.trailing.distanceBps <= 0 || order.trailing.distanceBps > 10000)) throw new OrderError("invalid trailing distance");
  if (order.trigger.kind === "price" && (!Number.isFinite(order.trigger.price) || order.trigger.price <= 0)) {
    throw new OrderError("a price trigger needs a positive price");
  }
  if ((order.trigger.kind === "price" || order.trailing !== undefined) && order.settings.maxPriceAgeSeconds === undefined) {
    throw new OrderError("price-dependent orders require an explicit maximum price age");
  }
  if (order.trigger.kind === "time" && !validTime(order.trigger.at)) {
    throw new OrderError("a time trigger needs a finite timestamp");
  }
  if (order.positionId !== undefined && order.side === "buy") {
    throw new OrderError("protective orders belong to sells; a buy cannot protect a position");
  }
}

/**
 * Decides what a keeper should do with an order.
 *
 * The event trigger carries a rule the competitors document and this encodes: an order created
 * after the event has already happened must not fire on it, because a migration snipe entered after
 * the pool exists is a market order wearing a different name.
 */
export function evaluate(order: Order, market: Market): Evaluation {
  if (order.status !== "open") {
    return { decision: "cancelled", reason: "order is " + order.status };
  }
  // Before expiry and before any trigger: an input for another mint decides nothing about this
  // order, not even that it expired (CLAUDE-execution-003).
  const refusal = mintRefusal(order, market);
  if (refusal !== null) return { decision: "refuse", reason: refusal };
  if (order.expiresAt !== undefined && market.now > order.expiresAt) {
    return { decision: "expire", reason: "expired at " + order.expiresAt };
  }

  switch (order.trigger.kind) {
    case "immediate":
      return { decision: "fire", reason: "immediate order" };

    case "price": {
      if (!usablePrice(order, market)) return { decision: "wait", reason: "no price within observation policy" };
      const crossed =
        order.trigger.op === "below" ? market.price <= order.trigger.price : market.price >= order.trigger.price;
      return crossed
        ? { decision: "fire", reason: "price " + market.price + " crossed " + order.trigger.price }
        : { decision: "wait", reason: "price " + market.price + " has not crossed " + order.trigger.price };
    }

    case "event": {
      if (order.trigger.event === "migration" && market.migrationSupport === "unsupported")
        return { decision: "wait", reason: "market source cannot observe verified migration" };
      const event = market.lastEvent;
      if (event === undefined || event.kind !== order.trigger.event) {
        return { decision: "wait", reason: "no " + order.trigger.event + " event yet" };
      }
      if (event.at <= order.createdAt) {
        return {
          decision: "wait",
          reason: "the " + order.trigger.event + " happened before this order was created",
        };
      }
      return { decision: "fire", reason: order.trigger.event + " observed" };
    }

    case "time":
      return market.now >= order.trigger.at
        ? { decision: "fire", reason: "scheduled time reached" }
        : { decision: "wait", reason: "scheduled for " + order.trigger.at };
  }
}

export interface TrailingState {
  /** Highest price seen since the position opened. */
  highWater: number;
  /** Distance from the high water mark, in basis points. */
  distanceBps: number;
}

/**
 * Trailing stops are stateful in a way the other triggers are not: they need the high-water mark,
 * which only the keeper can maintain. Keeping the state outside the order is deliberate - a stop
 * that recomputes its own high water from a single price reading is not a trailing stop.
 */
export function evaluateTrailing(state: TrailingState, price: number): { updated: TrailingState; fire: boolean } {
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(state.highWater) || state.highWater <= 0 ||
      !Number.isInteger(state.distanceBps) || state.distanceBps <= 0 || state.distanceBps > 10_000) {
    return { updated: state, fire: false };
  }
  const highWater = Math.max(state.highWater, price);
  const stopLevel = highWater * (1 - state.distanceBps / 10_000);
  return { updated: { highWater, distanceBps: state.distanceBps }, fire: price <= stopLevel };
}
