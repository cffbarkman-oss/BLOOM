/**
 * Conditional orders.
 *
 * The two products that document automation (F52, F53) converge on four trigger types, and none of
 * them documents all four. This module treats the trigger as a discriminant rather than as a
 * separate feature per product, because the alternative - a TP/SL engine beside a limit-order
 * engine - is how a product ends up with two components disagreeing about whether a position closed.
 *
 * Evaluation is pure: the keeper supplies the market, the order decides, and nothing here reads a
 * clock or a price feed.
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
  price?: number;
  /** The most recent chain event the keeper observed. */
  lastEvent?: { kind: "migration" | "graduation"; at: number };
  now: number;
}

export type Decision = "fire" | "wait" | "expire" | "cancelled";

export interface Evaluation {
  decision: Decision;
  reason: string;
}

export class OrderError extends Error {
  public override readonly name = "OrderError";
}

export function validateOrder(order: Order): void {
  if (order.sizeLamports <= 0n) throw new OrderError("an order needs a positive size");
  if (order.settings.slippageBps < 0 || order.settings.slippageBps > 10_000) {
    throw new OrderError("slippage must be within 0..10000 bps");
  }
  if (order.trigger.kind === "price" && order.trigger.price <= 0) {
    throw new OrderError("a price trigger needs a positive price");
  }
  if (order.trigger.kind === "time" && !Number.isFinite(order.trigger.at)) {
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
  if (order.expiresAt !== undefined && market.now > order.expiresAt) {
    return { decision: "expire", reason: "expired at " + order.expiresAt };
  }

  switch (order.trigger.kind) {
    case "immediate":
      return { decision: "fire", reason: "immediate order" };

    case "price": {
      if (market.price === undefined) return { decision: "wait", reason: "no price available" };
      const crossed =
        order.trigger.op === "below" ? market.price <= order.trigger.price : market.price >= order.trigger.price;
      return crossed
        ? { decision: "fire", reason: "price " + market.price + " crossed " + order.trigger.price }
        : { decision: "wait", reason: "price " + market.price + " has not crossed " + order.trigger.price };
    }

    case "event": {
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
  const highWater = Math.max(state.highWater, price);
  const stopLevel = highWater * (1 - state.distanceBps / 10_000);
  return { updated: { highWater, distanceBps: state.distanceBps }, fire: price <= stopLevel };
}
