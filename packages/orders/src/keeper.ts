/**
 * The keeper loop.
 *
 * An evaluator with no caller is a claim; a tick with a caller is a system. This is the smallest
 * complete keeper: given orders, a market snapshot and the state carried from last time, decide what
 * fires, what expires and what waits - without reading a clock, a price feed or a database.
 *
 * The only state that must persist between ticks is the trailing high-water mark. Everything else is
 * derivable from the order and the market, which is why this function can be replayed in a test.
 */

import { usablePrice, evaluate, evaluateTrailing, type Evaluation, type Market, type Order, type TrailingState } from "./orders.js";

export interface KeeperState {
  /** Trailing state per order id. Absent means "not started". */
  trailing: Record<string, TrailingState>;
}

export interface TickResult {
  fired: Array<{ order: Order; evaluation: Evaluation }>;
  expired: Array<{ order: Order; evaluation: Evaluation }>;
  waiting: number;
  state: KeeperState;
}

export function emptyState(): KeeperState {
  return { trailing: {} };
}

/**
 * Evaluates every order once.
 *
 * Ordering is deliberate: by creation time, then id. A keeper that reports fires in a different
 * order each tick produces non-deterministic logs, and non-deterministic logs are the reason people
 * stop trusting a trading system.
 */
export function tick(orders: Order[], market: Market, state: KeeperState): TickResult {
  const fired: TickResult["fired"] = [];
  const expired: TickResult["expired"] = [];
  const trailing: Record<string, TrailingState> = { ...state.trailing };
  let waiting = 0;

  const sorted = [...orders].sort((a, b) =>
    a.createdAt === b.createdAt ? a.id.localeCompare(b.id) : a.createdAt - b.createdAt,
  );

  for (const order of sorted) {
    if (order.status !== "open") continue;

    // a trailing order's exit condition IS the trailing stop; evaluating its base trigger as well
    // would turn a protective sell into an immediate market sell
    if (order.trailing !== undefined && !(order.expiresAt !== undefined && market.now > order.expiresAt)) {
      if (!usablePrice(order, market)) {
        waiting += 1;
        continue;
      }
      // Only the high-water mark is carried between ticks. The distance is read from the order
      // every time, so a stop the user tightens or loosens applies from this tick on, and the
      // reason below reports the distance that was actually used.
      const carried = trailing[order.id];
      const previous = { highWater: carried?.highWater ?? market.price, distanceBps: order.trailing.distanceBps };
      const result = evaluateTrailing(previous, market.price);
      trailing[order.id] = result.updated;
      if (result.fire) {
        fired.push({
          order,
          evaluation: {
            decision: "fire",
            reason:
              "trailing stop: price " + market.price + " fell " + order.trailing.distanceBps +
              " bps below the high-water mark " + result.updated.highWater,
          },
        });
      } else {
        waiting += 1;
      }
      continue;
    }

    const evaluation = evaluate(order, market);
    if (evaluation.decision === "fire") {
      fired.push({ order, evaluation });
    } else if (evaluation.decision === "expire") {
      expired.push({ order, evaluation });
    } else if (evaluation.decision === "wait") {
      waiting += 1;
    }
  }

  return { fired, expired, waiting, state: { trailing } };
}
