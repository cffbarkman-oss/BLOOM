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

type Decisions = NonNullable<KeeperState["terminal"]>;
type Mark = KeeperState["trailing"][string];
const unreadableInput = "the order or the market input threw when read";
const unreadableHistory = "keeper decision record cannot be read";
const unreadableMark = "carried trailing state cannot be read";

// Malformed values must stay detached and unreadable across ticks.
function copyMalformed<T>(value: T): T {
  try {
    const copy = structuredClone(value);
    // Structured cloning accepts cycles and bigints. Neither survives JSON storage.
    JSON.stringify(copy);
    return copy;
  } catch {
    return null as T;
  }
}

// Share the captured fields, but detach each persisted entry from orders and other ids.
function copyStateEntry<T>(
  nested: NestedSnapshots, key: "decision" | "mark" | "quote", entry: T, failed?: () => void,
): T {
  if (typeof entry !== "object" || entry === null) return copyMalformed(entry);
  const copy: Record<string, unknown> = {};
  const fields = captureNested(nested, key, entry, field => {
    if (field !== "quote") copy[field] = null;
    if (field !== "distanceBps") failed?.();
  });
  for (const [field, value] of Object.entries(fields)) {
    if (field === "quote") copy.quote = copyStateEntry(nested, "quote", value, failed);
    else copy[field] = typeof value === "string" || typeof value === "number" || typeof value === "boolean"
      ? value : copyMalformed(value);
  }
  return copy as T;
}

// Proxy enumeration can silently omit configurable own ids, even on an empty tick.
// Collection entries are not own ids either. Display tags say nothing about either property.
function isDecisionRecord(value: unknown): value is Decisions {
  if (typeof value !== "object" || value === null || types.isProxy(value) || Array.isArray(value)) return false;
  // Removing a prototype leaves internal collection entries invisible to enumeration.
  if (types.isMap(value) || types.isSet(value) || types.isWeakMap(value) || types.isWeakSet(value) ||
      types.isMapIterator(value) || types.isSetIterator(value) || types.isGeneratorObject(value) ||
      types.isAnyArrayBuffer(value) || types.isArrayBufferView(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === null || (!types.isProxy(prototype) && Object.getPrototypeOf(prototype) === null);
}

// Undefined means absent. Null means a proxy intervened before the lookup finished.
function lookupField(source: object, key: string) {
  for (let owner: object | null = source; owner !== null; owner = Object.getPrototypeOf(owner)) {
    if (types.isProxy(owner)) return null;
    const descriptor = Object.getOwnPropertyDescriptor(owner, key);
    if (descriptor) return { owner, descriptor };
  }
  return undefined;
}

type SnapshotMode = "tick" | "summary";

function captureHistory(
  state: KeeperState | undefined, mode: SnapshotMode, nested: NestedSnapshots,
): { terminal: Decisions; damaged?: unknown } {
  const terminal: Decisions = Object.create(null);
  if (mode === "tick" && (typeof state !== "object" || state === null)) {
    return { terminal, damaged: null };
  }
  try {
    if (state == null) return { terminal };
    const before = lookupField(state, "terminal");
    if (before === null) return { terminal, damaged: null };
    const prior: unknown = state.terminal;
    // A getter can install real history while returning an empty record.
    const after = lookupField(state, "terminal");
    if (after === null || before?.owner !== after?.owner || before?.descriptor.get !== after?.descriptor.get ||
        (after && "value" in after.descriptor && !Object.is(after.descriptor.value, prior))) {
      return { terminal, damaged: null };
    }
    if (prior === undefined) {
      // Legacy snapshots omit history or store undefined directly.
      if (before && (before.owner !== state || !("value" in before.descriptor))) {
        return { terminal, damaged: null };
      }
      return { terminal };
    }
    if (!isDecisionRecord(prior)) {
      // Keep damaged evidence. A collection must never serialize as empty history.
      const damaged = copyMalformed(prior);
      // Cloning a class can strip its private storage and prototype.
      if (isDecisionRecord(damaged)) return { terminal, damaged: null };
      if (typeof damaged === "object" && damaged !== null && !Array.isArray(damaged)) {
        Object.defineProperty(damaged, "toJSON", { value: () => null });
      }
      return { terminal, damaged };
    }
    for (const id of Object.getOwnPropertyNames(prior)) {
      try {
        // JSON must retain the id even when its value is unreadable.
        const entry = prior[id];
        terminal[id] = entry && typeof entry === "object" ? copyStateEntry(nested, "decision", entry) : null as never;
      } catch {
        terminal[id] = null as never;
      }
    }
    return { terminal };
  } catch {
    return { terminal, damaged: null };
  }
}

function captureMarks(state: KeeperState | undefined, mode: SnapshotMode, nested: NestedSnapshots) {
  const trailing: KeeperState["trailing"] = Object.create(null);
  const unreadable: Record<string, boolean> = Object.create(null);
  try {
    const marks = state?.trailing;
    if (mode === "tick" && marks === undefined && typeof state === "object" && state !== null &&
        !types.isProxy(state) && !hasUncertainAbsence(state, "trailing")) {
      return { trailing, unreadable, incomplete: false };
    }
    if (typeof marks !== "object" || marks === null || Array.isArray(marks)) {
      return { trailing, unreadable, incomplete: true };
    }
    for (const id of Object.getOwnPropertyNames(marks)) {
      try {
        trailing[id] = copyStateEntry(nested, "mark", marks[id], () => { unreadable[id] = true; });
      } catch {
        unreadable[id] = true;
        trailing[id] = null as never;
      }
    }
    return { trailing, unreadable, incomplete: false };
  } catch {
    return { trailing, unreadable, incomplete: true };
  }
}

// Do not probe a getter twice to distinguish absence from a masked value.
function hasUncertainAbsence(source: object, key: string, wasPresent = false): boolean {
  // Proxy descriptors cannot prove that a present field was undefined.
  if (types.isProxy(source)) return wasPresent || key in source || Object.hasOwn(source, key);
  const found = lookupField(source, key);
  if (found === undefined) return wasPresent;
  return !found || found.owner !== source || !("value" in found.descriptor) || found.descriptor.value !== undefined;
}

// Use normal property access with the original receiver, including class getters.
// Missing optional fields stay absent. An exception cannot turn a stop into a market sell.
function captureFields<T>(source: T, fields: readonly string[], failed: (field: string) => void): T {
  if (typeof source !== "object" || source === null) return source;
  const result = {} as T & object;
  for (const field of fields) {
    try {
      const present = field in source;
      const value = Reflect.get(source, field);
      if (present || value !== undefined) Reflect.set(result, field, value);
    } catch {
      failed(field);
    }
  }
  return result;
}

const orderFields = ["id", "status", "createdAt", "mint", "trailing", "quote", "settings", "trigger",
  "side", "sizeLamports", "positionId", "expiresAt"] as const;
const quoteFields = ["quoteMint", "venue", "pool"] as const;
const nestedFields = {
  decision: ["mint", "status"],
  mark: ["mint", "highWater", "distanceBps", "quote"],
  trigger: ["kind", "op", "price", "event", "at"],
  settings: ["priorityLamports", "slippageBps", "maxPriceAgeSeconds"],
  quote: quoteFields,
  trailing: ["distanceBps"],
} as const;

type NestedKey = keyof typeof nestedFields;
type NestedSnapshots = WeakMap<object, Partial<Record<NestedKey, { value: unknown; failures: string[] }>>>;

// Each role reads its own fields once, including failures shared by several orders.
function captureNested<T>(snapshots: NestedSnapshots, key: NestedKey, source: T, failed: (field: string) => void): T {
  if (typeof source !== "object" || source === null) return source;
  let roles = snapshots.get(source);
  if (!roles) {
    roles = {};
    snapshots.set(source, roles);
  }
  let snapshot = roles[key];
  if (!snapshot) {
    const failures: string[] = [];
    const value = captureFields(source, nestedFields[key], field => failures.push(field));
    snapshot = { value, failures };
    roles[key] = snapshot;
  }
  for (const field of snapshot.failures) failed(field);
  return snapshot.value as T;
}

function captureOrder(source: Order, nested: NestedSnapshots): { order: Order; source: Order; original?: Order; problem?: string } {
  let problem: string | undefined;
  const failed = () => { problem = unreadableInput; };
  const order = captureFields(source, orderFields, failed);
  if (typeof order !== "object" || order === null) return { order, source, original: undefined, problem };
  const original = { ...order };
  if (order.trigger !== undefined) order.trigger = captureNested(nested, "trigger", order.trigger, failed);
  if (order.settings !== undefined) order.settings = captureNested(nested, "settings", order.settings, failed);
  if (order.quote !== undefined) order.quote = captureNested(nested, "quote", order.quote, failed);
  if (order.trailing !== undefined) order.trailing = captureNested(nested, "trailing", order.trailing, failed);
  for (const key of ["trailing", "expiresAt"] as const) {
    if (order[key] !== undefined) continue;
    try {
      if (hasUncertainAbsence(source, key, Object.hasOwn(order, key))) failed();
    } catch {
      failed();
    }
  }

  return { order, source, original, problem };
}

// Check references after the last order getter has run.
// Never invoke an accessor or proxy to construct a report.
function matchesData(source: unknown, captured: unknown, fields: readonly string[]): boolean {
  if (typeof source !== "object" || source === null || typeof captured !== "object" || captured === null) {
    return Object.is(source, captured);
  }
  if (types.isProxy(source)) return false;
  return fields.every(key => {
    if (!Object.hasOwn(captured, key)) return lookupField(source, key) === undefined;
    const descriptor = Object.getOwnPropertyDescriptor(source, key);
    return descriptor !== undefined && "value" in descriptor && Object.is(descriptor.value, Reflect.get(captured, key));
  });
}

function finishOrder({ order, source, original, problem }: ReturnType<typeof captureOrder>) {
  if (!original) return { order, report: order, problem };
  if (!problem && order.status === "open" && !types.isProxy(source)) {
    for (const field of ["id", "mint", "status"] as const) {
      const descriptor = Object.getOwnPropertyDescriptor(source, field);
      if (descriptor && "value" in descriptor && !Object.is(descriptor.value, order[field])) {
        problem = field === "status" ? "the keeper gives this trailing stop no decision"
          : "order identity changed while reading the batch";
        break;
      }
    }
  }
  const report = { ...order };
  for (const key of ["settings", "trigger", "quote", "trailing"] as const) {
    if (Object.hasOwn(original, key) && matchesData(original[key], order[key], nestedFields[key])) {
      Object.assign(report, { [key]: original[key] });
    }
  }
  return { order, report: !problem && matchesData(source, report, orderFields) ? source : report, problem };
}

/** @internal Shared boundary for the keeper and the read-only batch summary. */
export function snapshotKeeperBatch(orders: readonly Order[], input: Market, state?: KeeperState, mode: SnapshotMode = "summary") {
  const nested: NestedSnapshots = new WeakMap();
  const { terminal, damaged } = captureHistory(state, mode, nested);
  const { trailing, unreadable, incomplete } = captureMarks(state, mode, nested);
  const failures = new Set<string>();
  const failed = (field: string) => failures.add(field);
  const market = captureFields(input, ["mint", "now", "price", "priceSlot", "priceObservedAt",
    ...quoteFields, "lastEvent", "migrationSupport"], failed);
  if (market?.lastEvent !== undefined) market.lastEvent = captureFields(market.lastEvent, ["kind", "at"], failed);
  const marketProblem = ["mint", "now", "lastEvent", "at"].some(field => failures.has(field)) ? unreadableInput : undefined;

  function evaluateCaptured(order: Order): Evaluation {
    const outcome = evaluate(order, market);
    // Validation and clock-based expiry precede price and event triggers.
    if (!failures.size || (outcome.decision !== "fire" && outcome.decision !== "wait")) return outcome;
    if (outcome.decision === "wait" && outcome.state !== "not-met") {
      if ((outcome.state === "no-price" && failures.has("price")) ||
          (outcome.state === "price-age-unknown" && (failures.has("priceSlot") || failures.has("priceObservedAt")))) {
        return { decision: "refuse", reason: unreadableInput };
      }
      return outcome;
    }
    if (order.trigger.kind === "event" && (failures.has("kind") ||
        (order.trigger.event === "migration" && failures.has("migrationSupport")))) {
      return { decision: "refuse", reason: unreadableInput };
    }
    return outcome;
  }

  const passed: Record<string, number> = Object.create(null);
  const captured = new WeakMap<Order, ReturnType<typeof captureOrder>>();
  const entries = Array.from({ length: orders.length }, (_, position) => {
    let entry;
    try {
      const source = orders[position];
      entry = captured.get(source) ?? captureOrder(source, nested);
      if (typeof source === "object" && source !== null) captured.set(source, entry);
    } catch {
      const order = {} as Order;
      entry = { order, source: order, original: undefined, problem: unreadableInput };
    }
    const id = typeof entry.order === "object" ? entry.order?.id : undefined;
    if (typeof id === "string") passed[id] = (passed[id] ?? 0) + 1;
    return entry;
  }).map(finishOrder);

  function batchSettings(settings?: Pick<Order["settings"], "maxPriceAgeSeconds">) {
    const snapshot = settings && nested.get(settings)?.settings;
    if (!snapshot) return settings;
    return snapshot.failures.includes("maxPriceAgeSeconds") ? null : snapshot.value;
  }

  function replayRefusal(id: string): string | undefined {
    if (damaged !== undefined) return unreadableHistory;
    if (typeof id !== "string" || !Object.hasOwn(terminal, id)) return undefined;
    const previous = terminal[id];
    return (previous?.status === "fired" || previous?.status === "expired") &&
      typeof previous.mint === "string" && previous.mint !== ""
      ? `keeper already ${previous.status} this order id for mint ${previous.mint}`
      : unreadableHistory;
  }

  function decideTrailing(order: Order, evaluation: Evaluation): ReturnType<typeof decideStop> {
    if (incomplete || unreadable[order.id]) {
      return { evaluation: { decision: "refuse", reason: unreadableMark } };
    }
    return decideStop(order, market, evaluation, trailing[order.id]);
  }

  return {
    entries, market, marketProblem, passed, terminal, damaged, trailing, incomplete,
    replayRefusal, evaluateCaptured, decideTrailing, batchSettings,
  };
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
export function tick(orders: Order[], input: Market, state: KeeperState): TickResult {
  const fired: TickResult["fired"] = [];
  const expired: TickResult["expired"] = [];
  const refused: TickResult["refused"] = [];
  const waiting: TickResult["waiting"] = [];
  const {
    entries, market, marketProblem, passed, terminal, damaged, trailing, incomplete,
    replayRefusal, evaluateCaptured, decideTrailing,
  } = snapshotKeeperBatch(orders, input, state, "tick");
  const named = typeof market === "object" && market !== null && typeof market.mint === "string" && market.mint !== "";

  // Sorting must not be what loses a tick: an entry with no integer creation time is placed after
  // the others, and one with no string id is compared as "". Both are refused below.
  const createdOf = (order: Order): number =>
    typeof order === "object" && Number.isSafeInteger(order?.createdAt) ? order.createdAt : Infinity;
  const idOf = (order: Order): string =>
    typeof order === "object" && typeof order?.id === "string" ? order.id : "";
  const sorted = entries.sort(({ order: a }, { order: b }) => {
    // Native array sorting places undefined entries last.
    if (a === undefined || b === undefined) return Number(a === undefined) - Number(b === undefined);
    return createdOf(a) === createdOf(b) ? idOf(a).localeCompare(idOf(b)) : createdOf(a) - createdOf(b);
  });

  for (const { order, report, problem } of sorted) {
    // An entry that is no order at all is reported like any other order that cannot be read.
    if (typeof order !== "object" || order === null) {
      refused.push({ order: report, evaluation: evaluate(order, market) });
      continue;
    }
    // Closed orders are skipped, and only those: a stored stop with a damaged status must not be
    // dropped with no report. It goes on, and the mint guard or evaluate() refuses it.
    if (order.status === "fired" || order.status === "cancelled" || order.status === "expired") {
      const closedMark = typeof order.id === "string" && passed[order.id] === 1 ? trailing[order.id] : undefined;
      if (typeof closedMark === "object" && closedMark !== null && closedMark.mint === order.mint &&
          sameQuote(closedMark.quote, order.quote)) {
        delete trailing[order.id];
      }
      continue;
    }

    // A different mint or a later expiry cannot reopen this id.
    const replay = replayRefusal(order.id);
    if (replay !== undefined) {
      refused.push({ order: report, evaluation: { decision: "refuse", reason: replay } });
      continue;
    }
    if (marketProblem || (named && problem)) {
      refused.push({ order: report, evaluation: { decision: "refuse", reason: problem ?? unreadableInput } });
      continue;
    }

    if (!named || order.mint !== market.mint) {
      const reason = named
        ? "market input is for mint " + market.mint + ", not this order's mint"
        : "market input names no mint";
      refused.push({ order: report, evaluation: { decision: "refuse", reason } });
      continue;
    }

    if (typeof order.id === "string" && passed[order.id]! > 1) {
      refused.push({
        order: report,
        evaluation: { decision: "refuse", reason: "order id " + order.id + " is passed more than once in this tick" },
      });
      continue;
    }

    // evaluate() checks the clock, the last event's time and every field of the order before it
    // decides anything. Its refusal is taken here, before the trailing branch, so that a trailing
    // stop is held to the same checks and nothing below reads a value that was not checked.
    const evaluation = evaluateCaptured(order);
    if (evaluation.decision === "refuse") {
      refused.push({ order: report, evaluation });
      continue;
    }

    // Only the stop can fire a protective sell, regardless of its base trigger.
    const decision = order.trailing !== undefined && evaluation.decision !== "expire"
      ? decideTrailing(order, evaluation) : { evaluation };
    if (decision.mark) trailing[order.id] = decision.mark;
    const outcome = decision.evaluation;
    if (outcome.decision === "fire" || outcome.decision === "expire") {
      const status = outcome.decision === "fire" ? "fired" : "expired";
      terminal[order.id] = { mint: order.mint, status };
      (status === "fired" ? fired : expired).push({ order: report, evaluation: outcome });
    } else if (outcome.decision === "wait") {
      waiting.push({ order: report, evaluation: outcome });
    } else {
      refused.push({ order: report, evaluation: outcome });
    }
  }

  // Preserve unreadable input as null through storage until repaired.
  const next: KeeperState = { trailing: incomplete ? null as never : { ...trailing } };
  if (damaged !== undefined) next.terminal = damaged as KeeperState["terminal"];
  else if (Object.keys(terminal).length > 0) next.terminal = { ...terminal };
  return { fired, expired, refused, waiting, state: next };
}

/** Decide a validated, unexpired stop. Only tick persists the updated mark. */
function decideStop(
  order: Order, market: Market, evaluation: Evaluation, carried: Mark | undefined,
): { evaluation: Evaluation; mark?: Mark } {
  const distanceBps = order.trailing!.distanceBps;
  const problem = carried === undefined ? null : carriedRefusal(carried, order);
  if (!Number.isInteger(distanceBps) || distanceBps <= 0 || distanceBps > 10_000) {
    // Track a running stop's true peak while the distance needs repair.
    const mark = !problem && carried && usablePrice(order, market) && market.price > carried.highWater
      ? { highWater: market.price, distanceBps: carried.distanceBps, mint: carried.mint, quote: carried.quote } : undefined;
    return { mark, evaluation: { decision: "refuse", reason: "invalid trailing distance " + String(distanceBps) + " bps" } };
  }
  if (problem) return { evaluation: { decision: "refuse", reason: problem } };
  if (!usablePrice(order, market)) {
    return { evaluation: evaluation.decision === "wait" ? evaluation :
      { decision: "refuse", reason: "trailing stop has no usable price" } };
  }

  const previous = { highWater: carried?.highWater ?? market.price, distanceBps };
  const { fire, updated } = evaluateTrailing(previous, market.price);
  const { quoteMint, venue, pool } = order.quote!;
  const mark = { ...updated, mint: order.mint, quote: { quoteMint, venue, pool } };
  const reason = "trailing stop: price " + market.price + (fire ? " fell " : " has not fallen ") +
    distanceBps + " bps below the high-water mark " + updated.highWater;
  return { mark, evaluation: fire ? { decision: "fire", reason } : { decision: "wait", reason, state: "not-met" } };
}

/**
 * Why a carried trailing entry must not be used for `order`, or null when it may. The entry can
 * come from storage or from an older keeper, so every field is checked by its value. An entry that
 * names no mint is not known to be this mint's, and one that names no quote binding (every entry
 * written before exec-02) is not known to be in this order's units, so both are refused as well.
 */
function carriedRefusal(carried: unknown, order: Order): string | null {
  if (typeof carried !== "object" || carried === null) return unreadableMark;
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
