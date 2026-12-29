/**
 * The keeper loop.
 *
 * An evaluator with no caller is a claim; a tick with a caller is a system. This is the smallest
 * complete keeper: given orders, a market snapshot and the state carried from last time, decide what
 * fires, what expires and what waits - without reading a clock, a price feed or a database.
 *
 * Carry the returned state into each successive tick. It holds trailing high-water marks and
 * remembers terminal decisions even when the caller leaves an order open.
 * The mark records the mint it was built from (exec-03, H3), so a mark can never move from one
 * token's order to another's, and the quote mint, venue and pool of the prices that built it
 * (exec-02, H1), so a mark in one quote asset's units or from one pool is never compared with a
 * price from another.
 */

import { types } from "node:util";
import { usablePrice, evaluate, evaluateTrailing, type Evaluation, type Market, type Order, type TrailingState } from "./orders.js";

export interface KeeperState {
  /**
   * Trailing state per order id. Absent means "not started". Each entry names the mint and the
   * quote binding (quote mint, venue and pool) it was built from; an entry for another mint or
   * another binding, with no mint or no binding, or with no valid high-water mark is never used:
   * the order is refused and reported, and the entry is left as carried for the caller to repair
   * (a caller that drops it restarts the stop from the next usable price).
   */
  trailing: Record<string, TrailingState & { mint: string; quote: NonNullable<Order["quote"]> }>;
  /**
   * First fire or expiry by order id. Legacy snapshots have no record.
   * Closing an order drops its mark but keeps this history against stale replays.
   */
  terminal?: Record<string, { mint: string; status: "fired" | "expired" }>;
}

export interface TickResult {
  fired: Array<{ order: Order; evaluation: Evaluation }>;
  expired: Array<{ order: Order; evaluation: Evaluation }>;
  /**
   * Orders this tick would not evaluate. Closed orders are never listed. The keeper already
   * fired or expired this id, its decision record cannot be read, or the market input is
   * for another mint, names no mint, or has no valid clock or event time; the order itself
   * cannot be read (its status included); it is a trailing buy or a price-dependent order with
   * no maximum price age or no quote binding; the price is from another quote asset, venue or
   * pool than the order's, or does not say which; its id is passed more than once; its carried
   * trailing state is for another mint or binding, names none or cannot be read; or the trailing
   * distance is invalid. Reported apart from `waiting` because waiting does not fix them.
   */
  refused: Array<{ order: Order; evaluation: Evaluation }>;
  /**
   * Every order that waits, each with why (exec-03, M1): `evaluation.state` is "not-met" only when
   * the input was usable and the condition was checked; "no-price", "stale-price",
   * "price-age-unknown" and "source-cannot-observe" say what the input could not show.
   */
  waiting: Array<{ order: Order; evaluation: Extract<Evaluation, { decision: "wait" }> }>;
  state: KeeperState;
}

export function emptyState(): KeeperState {
  return { trailing: {} };
}

// Malformed values must stay detached and unreadable across ticks.
function copyMalformed<T>(value: T): T {
  try {
    return structuredClone(value);
  } catch {
    return null as T;
  }
}

// Unreadable entries must stay reserved.
function readEntry<T>(entries: Record<string, T>, id: string): T {
  try {
    return entries[id];
  } catch {
    return null as T;
  }
}

// Read scalar fields even on proxies and non-enumerable legacy records.
// Keep absent fields absent so damaged entries retain their refusals.
function copyScalars<T extends object>(entry: T, fields: readonly (keyof T)[]): T {
  if (typeof entry === "function") return copyMalformed(entry);
  if (typeof entry !== "object" || entry === null) return entry;
  const copy = {} as T;
  for (const field of fields) {
    try {
      const value = entry[field];
      if (value === undefined && !(field in entry)) continue;
      copy[field] = typeof value === "object" || typeof value === "function" ? copyMalformed(value) : value;
    } catch {
      // One damaged field must not discard the readable ones.
      copy[field] = null as T[keyof T];
    }
  }
  return copy;
}

function copyMark(mark: KeeperState["trailing"][string]): KeeperState["trailing"][string] {
  const copy = copyScalars(mark, ["mint", "highWater", "distanceBps"]);
  if (typeof mark !== "object" || mark === null) return copy;
  try {
    const quote = mark.quote;
    if (quote !== undefined || "quote" in mark) copy.quote = copyScalars(quote, ["quoteMint", "venue", "pool"]);
  } catch {
    // A missing binding still refuses the stop.
  }
  return copy;
}

// Ignore display tags on records. Collections do not expose their entries as own ids.
function isDecisionRecord(value: unknown): value is NonNullable<KeeperState["terminal"]> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  // Node's internal brand checks alone miss proxied collections.
  if (types.isProxy(value) && (value instanceof Map || value instanceof Set ||
      value instanceof WeakMap || value instanceof WeakSet)) return false;
  return !types.isMap(value) && !types.isSet(value) && !types.isWeakMap(value) && !types.isWeakSet(value) &&
    !types.isDate(value) && !types.isRegExp(value) && !types.isBoxedPrimitive(value) && !types.isNativeError(value) &&
    !types.isAnyArrayBuffer(value) && !types.isArrayBufferView(value) && !types.isPromise(value);
}

// Pin the id for counting. Capture mint and trailing only on first use.
// Read getters on the original order, including fields supplied by proxies.
function bindIdentity(entry: Order): Order {
  if (typeof entry !== "object" || entry === null) return entry;
  const bound: Order = Object.create(entry, { id: { value: entry.id } });
  return new Proxy(bound, {
    get(target, field) {
      if (field === "mint" || field === "trailing") {
        if (!Object.hasOwn(target, field)) Object.defineProperty(target, field, { value: entry[field] });
        return target[field];
      }
      return field === "id" ? target.id : Reflect.get(entry, field);
    },
  });
}

// Preserve references when the original still reports the captured identity.
function reportedOrder(bound: Order): Order {
  if (typeof bound !== "object" || bound === null) return bound;
  const original: Order = Object.getPrototypeOf(bound);
  const { id, mint } = bound;
  if (!types.isProxy(original) && Object.getOwnPropertyDescriptor(original, "id")?.value === id &&
      Object.getOwnPropertyDescriptor(original, "mint")?.value === mint) return original;
  const report = { id, mint } as Order;
  const fields = ["side", "sizeLamports", "trigger", "positionId", "settings", "createdAt", "expiresAt", "status", "trailing", "quote"] as const;
  for (const field of fields) {
    try {
      const value = bound[field];
      if (value !== undefined || field in original) Object.assign(report, { [field]: value });
    } catch {
      // An unreadable optional field cannot undo the decision.
    }
  }
  return report;
}

/**
 * Evaluates every order once.
 *
 * Ordering is deliberate: by creation time, then id. A keeper that reports fires in a different
 * order each tick produces non-deterministic logs, and non-deterministic logs are the reason people
 * stop trusting a trading system.
 *
 * The market input describes exactly one mint (CLAUDE-execution-003). An order for any other
 * mint, unless it is closed, is refused before evaluation: it does not fire,
 * does not expire and its trailing state is left as carried, so one token's price or event can
 * never move another token's order. The caller ticks each mint's orders with that mint's own
 * input.
 *
 * A price-dependent order is decided only on a price from its own quote mint, venue and pool
 * (exec-02, H1). On a price from another quote asset, venue or pool, or one that does not say
 * which, `evaluate` refuses it: it does not fire, and its trailing mark is neither started,
 * moved nor dropped. A price from another pool of the same mint therefore never sets a stop's
 * high-water mark.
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
 *
 * One id is one order (exec-03, H3). An id passed more than once in one tick, whatever the other
 * entries' statuses and mints, refuses every entry with that id that is not closed: none fires,
 * expires, waits or moves trailing state, so two orders never share one high-water mark. The
 * trailing state of a closed order is dropped in the first tick that is passed that order closed,
 * alone under its id and with state built from its own mint and quote binding. A terminal id
 * stays reserved across mints. State is never dropped for an order that is not
 * passed: the caller ticks one mint at a time, so an absent id is not a closed one.
 */
export function tick(orders: Order[], market: Market, state: KeeperState): TickResult {
  const fired: TickResult["fired"] = [];
  const expired: TickResult["expired"] = [];
  const refused: TickResult["refused"] = [];
  const waiting: TickResult["waiting"] = [];
  // Null prototypes make writes safe even for an id of "__proto__".
  const trailing: KeeperState["trailing"] = Object.create(null);
  const marks = state.trailing;
  // Decide against the carried marks first. Detach the survivors after evaluation.
  for (const id of Object.getOwnPropertyNames(marks ?? {})) trailing[id] = readEntry(marks, id);
  let prior: unknown;
  let unreadable = false;
  const terminal: NonNullable<KeeperState["terminal"]> = Object.create(null);
  try {
    prior = Object.hasOwn(state, "terminal") ? state.terminal : undefined;
    if (isDecisionRecord(prior)) {
      for (const id of Object.getOwnPropertyNames(prior)) {
        terminal[id] = copyScalars(readEntry(prior, id), ["mint", "status"]);
      }
    } else unreadable = prior !== undefined;
  } catch {
    // Unknown ids must stay blocked on subsequent ticks too.
    prior = null;
    unreadable = true;
  }
  // An input with a missing or empty mint speaks for no order at all.
  const named = typeof market === "object" && market !== null && typeof market.mint === "string" && market.mint !== "";
  // How often each readable id is passed in this tick, closed entries included.
  const passed: Record<string, number> = Object.create(null);
  const entries = Array.from(orders, bindIdentity);
  for (const order of entries) {
    if (typeof order === "object" && order !== null && typeof order.id === "string") passed[order.id] = (passed[order.id] ?? 0) + 1;
  }
  const carriedFor = (id: string): unknown => (Object.hasOwn(trailing, id) ? trailing[id] : undefined);

  // Sorting must not be what loses a tick: an entry with no integer creation time is placed after
  // the others, and one with no string id is compared as "". Both are refused below.
  const createdOf = (order: Order): number => (Number.isSafeInteger(order?.createdAt) ? order.createdAt : Infinity);
  const idOf = (order: Order): string => (typeof order?.id === "string" ? order.id : "");
  const sorted = entries.sort((a, b) =>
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
    if (order.status === "fired" || order.status === "cancelled" || order.status === "expired") {
      const closedMark = typeof order.id === "string" && passed[order.id] === 1 ? carriedFor(order.id) : undefined;
      if (typeof closedMark === "object" && closedMark !== null && (closedMark as { mint?: unknown }).mint === order.mint &&
          sameQuote((closedMark as { quote?: unknown }).quote, order.quote)) {
        delete trailing[order.id];
      }
      continue;
    }

    // A different mint or a later expiry cannot reopen this id.
    if (unreadable || (typeof order.id === "string" && Object.hasOwn(terminal, order.id))) {
      const previous = unreadable ? undefined : terminal[order.id];
      const reason = (previous?.status === "fired" || previous?.status === "expired") &&
        typeof previous.mint === "string" && previous.mint !== ""
        ? `keeper already ${previous.status} this order id for mint ${previous.mint}`
        : "keeper decision record cannot be read";
      refused.push({ order, evaluation: { decision: "refuse", reason } });
      continue;
    }

    if (!named || order.mint !== market.mint) {
      const reason = named
        ? "market input is for mint " + market.mint + ", not this order's mint"
        : "market input names no mint";
      refused.push({ order, evaluation: { decision: "refuse", reason } });
      continue;
    }

    if (typeof order.id === "string" && passed[order.id]! > 1) {
      refused.push({
        order,
        evaluation: { decision: "refuse", reason: "order id " + order.id + " is passed more than once in this tick" },
      });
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
      // H3: a carried mark is used only when it was built from this order's own mint, and (exec-02)
      // from prices of this order's own quote mint, venue and pool.
      const carried = carriedFor(order.id);
      const carriedProblem = carried === undefined ? null : carriedRefusal(carried, order);
      const running = carriedProblem === null ? (carried as KeeperState["trailing"][string] | undefined) : undefined;
      if (!Number.isInteger(distanceBps) || distanceBps <= 0 || distanceBps > 10_000) {
        if (running !== undefined && usablePrice(order, market) && market.price > running.highWater) {
          trailing[order.id] = { highWater: market.price, distanceBps: running.distanceBps, mint: running.mint, quote: running.quote };
        }
        refused.push({
          order,
          evaluation: { decision: "refuse", reason: "invalid trailing distance " + String(distanceBps) + " bps" },
        });
        continue;
      }
      if (carriedProblem !== null) {
        refused.push({ order, evaluation: { decision: "refuse", reason: carriedProblem } });
        continue;
      }
      if (!usablePrice(order, market)) {
        // evaluate() held this price-dependent order and said which fact about the price is missing;
        // any other answer is reported, so the stop is never dropped from every list
        if (evaluation.decision === "wait") waiting.push({ order, evaluation });
        else refused.push({ order, evaluation: { decision: "refuse", reason: "trailing stop has no usable price" } });
        continue;
      }
      // Use the carried peak with the order's current distance.
      const previous = { highWater: running?.highWater ?? market.price, distanceBps: order.trailing.distanceBps };
      const result = evaluateTrailing(previous, market.price);
      // evaluate() admitted this order only with a readable binding that matches the input's price
      const { quoteMint, venue, pool } = order.quote!;
      trailing[order.id] = {
        highWater: result.updated.highWater, distanceBps: result.updated.distanceBps, mint: order.mint, quote: { quoteMint, venue, pool },
      };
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
        waiting.push({
          order,
          evaluation: {
            decision: "wait",
            reason:
              "trailing stop: price " + market.price + " has not fallen " + order.trailing.distanceBps +
              " bps below the high-water mark " + result.updated.highWater,
            state: "not-met",
          },
        });
      }
      continue;
    }

    if (evaluation.decision === "fire") {
      fired.push({ order, evaluation });
    } else if (evaluation.decision === "expire") {
      expired.push({ order, evaluation });
    } else if (evaluation.decision === "wait") {
      waiting.push({ order, evaluation });
    }
  }

  // Record final outcomes only. A trailing stop can wait despite a firing base trigger.
  for (const { order } of fired) terminal[order.id] = { mint: order.mint, status: "fired" };
  for (const { order } of expired) terminal[order.id] = { mint: order.mint, status: "expired" };
  for (const list of [fired, expired, refused, waiting]) {
    for (const item of list) item.order = reportedOrder(item.order);
  }
  for (const id of Object.keys(trailing)) trailing[id] = copyMark(trailing[id]);
  const next: KeeperState = { trailing: { ...trailing } };
  if (unreadable) next.terminal = copyMalformed(prior) as KeeperState["terminal"];
  else if (Object.keys(terminal).length > 0) next.terminal = { ...terminal };
  return { fired, expired, refused, waiting, state: next };
}

/**
 * Why a carried trailing entry must not be used for `order`, or null when it may. The entry can
 * come from storage or from an older keeper, so every field is checked by its value. An entry that
 * names no mint is not known to be this mint's, and one that names no quote binding (every entry
 * written before exec-02) is not known to be in this order's units, so both are refused as well.
 */
function carriedRefusal(carried: unknown, order: Order): string | null {
  if (typeof carried !== "object" || carried === null) return "carried trailing state cannot be read";
  const entry = carried as { mint?: unknown; quote?: unknown; highWater?: unknown };
  if (typeof entry.mint !== "string" || entry.mint === "") return "carried trailing state names no mint";
  if (entry.mint !== order.mint) return "carried trailing state is for mint " + entry.mint + ", not this order's mint";
  if (!namesQuote(entry.quote)) return "carried trailing state names no quote mint, venue and pool";
  if (!sameQuote(entry.quote, order.quote)) {
    return "carried trailing state was built from another quote mint, venue or pool than this order's";
  }
  if (typeof entry.highWater !== "number" || !Number.isFinite(entry.highWater) || entry.highWater <= 0) {
    return "carried trailing state has no valid high-water mark";
  }
  return null;
}

/** True when `value` names a quote mint, venue and pool, each as a non-empty string. */
function namesQuote(value: unknown): value is NonNullable<Order["quote"]> {
  if (typeof value !== "object" || value === null) return false;
  const binding = value as Record<string, unknown>;
  return (["quoteMint", "venue", "pool"] as const).every((field) => typeof binding[field] === "string" && binding[field] !== "");
}

/**
 * True when `a` and `b` both name a quote mint, venue and pool and name the same three. Either side
 * can come from storage, so a missing or mistyped field is never a match.
 */
function sameQuote(a: unknown, b: unknown): boolean {
  return namesQuote(a) && namesQuote(b) && a.quoteMint === b.quoteMint && a.venue === b.venue && a.pool === b.pool;
}
