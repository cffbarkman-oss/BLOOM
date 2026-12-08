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
  /**
   * Open orders this tick would not evaluate: the market input is for another mint, or the
   * trailing distance is invalid. Reported apart from `waiting` because waiting does not fix them.
   */
  refused: Array<{ order: Order; evaluation: Evaluation }>;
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
 *
 * The market input describes exactly one mint (CLAUDE-execution-003). An open order for any other
 * mint is refused before anything else is looked at: it does not fire, does not expire and its
 * trailing state is left as carried, so one token's price or event can never move another token's
 * order. The caller ticks each mint's orders with that mint's own input.
 */
export function tick(orders: Order[], market: Market, state: KeeperState): TickResult {
  const fired: TickResult["fired"] = [];
  const expired: TickResult["expired"] = [];
  const refused: TickResult["refused"] = [];
  const trailing: Record<string, TrailingState> = { ...state.trailing };
  let waiting = 0;
  // An input with a missing or empty mint speaks for no order at all.
  const named = typeof market.mint === "string" && market.mint !== "";

  const sorted = [...orders].sort((a, b) =>
    a.createdAt === b.createdAt ? a.id.localeCompare(b.id) : a.createdAt - b.createdAt,
  );

  for (const order of sorted) {
    if (order.status !== "open") continue;

    if (!named || order.mint !== market.mint) {
      const reason = named
        ? "market input is for mint " + market.mint + ", not this order's mint"
        : "market input names no mint";
      refused.push({ order, evaluation: { decision: "refuse", reason } });
      continue;
    }

    // a trailing order's exit condition IS the trailing stop; evaluating its base trigger as well
    // would turn a protective sell into an immediate market sell
    if (order.trailing !== undefined && !(order.expiresAt !== undefined && market.now > order.expiresAt)) {
      // An invalid distance used to be evaluated and then never fire, counted as waiting: a
      // protective sell that silently protects nothing. It is refused and reported instead. The
      // high-water mark of a stop that was already running keeps rising on usable prices, so a
      // repaired distance measures the drawdown from the true peak; nothing fires from here.
      const distanceBps = order.trailing.distanceBps;
      if (!Number.isInteger(distanceBps) || distanceBps <= 0 || distanceBps > 10_000) {
        const running = trailing[order.id];
        if (running !== undefined && running.highWater > 0 && usablePrice(order, market) &&
            market.price > running.highWater) {
          trailing[order.id] = { highWater: market.price, distanceBps: running.distanceBps };
        }
        refused.push({
          order,
          evaluation: { decision: "refuse", reason: "invalid trailing distance " + String(distanceBps) + " bps" },
        });
        continue;
      }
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
    } else if (evaluation.decision === "refuse") {
      refused.push({ order, evaluation });
    } else if (evaluation.decision === "wait") {
      waiting += 1;
    }
  }

  return { fired, expired, refused, waiting, state: { trailing } };
}
