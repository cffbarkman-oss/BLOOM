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
   * Orders this tick would not evaluate. Closed orders are never listed. The market input is
   * for another mint, names no mint, or has no valid clock or event time; the order itself
   * cannot be read (its status included); or the trailing distance is invalid. Reported apart
   * from `waiting` because waiting does not fix them.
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
 * The market input describes exactly one mint (CLAUDE-execution-003). An order for any other
 * mint, unless it is closed, is refused before anything else is looked at: it does not fire,
 * does not expire and its trailing state is left as carried, so one token's price or event can
 * never move another token's order. The caller ticks each mint's orders with that mint's own
 * input.
 *
 * Neither the input nor an order is trusted to be well formed (CLAUDE-execution-011). An input
 * with no valid clock or event time is refused for every order, and so is an order whose fields
 * cannot be read (a trigger `op` that is not exactly "above" or "below", an unknown trigger kind,
 * `trailing: null`, a missing creation time, an entry that is no order at all). Each is reported
 * in `refused` with its reason; none fires, expires, waits or moves trailing state, and none can
 * throw away the tick for the other orders.
 *
 * Only an order whose status is exactly "fired", "cancelled" or "expired" is skipped. Any other
 * status that is not "open" (missing, null, "Open", or an entry of `{}` or `[]`) is not known to
 * be closed: it is refused and reported like every other order that cannot be read.
 */
export function tick(orders: Order[], market: Market, state: KeeperState): TickResult {
  const fired: TickResult["fired"] = [];
  const expired: TickResult["expired"] = [];
  const refused: TickResult["refused"] = [];
  const trailing: Record<string, TrailingState> = { ...state.trailing };
  let waiting = 0;
  // An input with a missing or empty mint speaks for no order at all.
  const named = typeof market === "object" && market !== null && typeof market.mint === "string" && market.mint !== "";

  // Sorting must not be what loses a tick: an entry with no integer creation time is placed after
  // the others, and one with no string id is compared as "". Both are refused below.
  const createdOf = (order: Order): number => (Number.isSafeInteger(order?.createdAt) ? order.createdAt : Infinity);
  const idOf = (order: Order): string => (typeof order?.id === "string" ? order.id : "");
  const sorted = [...orders].sort((a, b) =>
    createdOf(a) === createdOf(b) ? idOf(a).localeCompare(idOf(b)) : createdOf(a) - createdOf(b),
  );

  for (const order of sorted) {
    // An entry that is no order at all is reported like any other order that cannot be read.
    if (typeof order !== "object" || order === null) {
      refused.push({ order, evaluation: evaluate(order, market) });
      continue;
    }
    // Closed orders are skipped, and only those: a stored stop with a damaged status must not be
    // dropped with no report. It goes on, and the mint guard or evaluate() refuses it.
    if (order.status === "fired" || order.status === "cancelled" || order.status === "expired") continue;

    if (!named || order.mint !== market.mint) {
      const reason = named
        ? "market input is for mint " + market.mint + ", not this order's mint"
        : "market input names no mint";
      refused.push({ order, evaluation: { decision: "refuse", reason } });
      continue;
    }

    // evaluate() checks the clock, the last event's time and every field of the order before it
    // decides anything. Its refusal is taken here, before the trailing branch, so that a trailing
    // stop is held to the same checks and nothing below reads a value that was not checked.
    const evaluation = evaluate(order, market);
    if (evaluation.decision === "refuse") {
      refused.push({ order, evaluation });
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

    if (evaluation.decision === "fire") {
      fired.push({ order, evaluation });
    } else if (evaluation.decision === "expire") {
      expired.push({ order, evaluation });
    } else if (evaluation.decision === "wait") {
      waiting += 1;
    }
  }

  return { fired, expired, refused, waiting, state: { trailing } };
}
