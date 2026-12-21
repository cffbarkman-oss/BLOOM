import assert from "node:assert/strict";
import { test } from "node:test";
import {
  OrderError,
  emptyState,
  summarizeOrderBatch,
  tick,
  type Market,
  type Order,
  type OrderBatchSummary,
  type OrderSettings,
} from "../src/index.js";

// Synthetic fixtures only: no network, no keys, no clock. Every price input is built by `priced`.
const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const OTHER_MINT = "So11111111111111111111111111111111111111112";
const QUOTE = { quoteMint: "SYNTHETIC-quote-sol", venue: "pumpswap", pool: "SYNTHETIC-pool-A" };
const AGED: OrderSettings = { slippageBps: 300, priorityLamports: 1_000n, maxPriceAgeSeconds: 60 };
const NOW = 1_100;

function order(id: string, overrides: Partial<Order> = {}): Order {
  return {
    id,
    mint: MINT,
    side: "sell",
    sizeLamports: 1_000_000n,
    trigger: { kind: "immediate" },
    settings: { ...AGED },
    createdAt: 1_000,
    status: "open",
    quote: { ...QUOTE },
    ...overrides,
  };
}

/** A price from the orders' own quote mint, venue and pool, observed `age` seconds before `now`. */
function priced(price: number, age = 10, now = NOW): Market {
  return { mint: MINT, now, price, priceSlot: 7, priceObservedAt: now - age, ...QUOTE };
}

const below = (id: string, price = 2, overrides: Partial<Order> = {}): Order =>
  order(id, { trigger: { kind: "price", op: "below", price }, ...overrides });
const above = (id: string, price = 2, overrides: Partial<Order> = {}): Order =>
  order(id, { trigger: { kind: "price", op: "above", price }, ...overrides });
const trailingSell = (id: string, distanceBps: unknown = 500, overrides: Partial<Order> = {}): Order =>
  order(id, { trailing: { distanceBps } as { distanceBps: number }, ...overrides });

/**
 * Runs the summary and checks its shape on every call: one result per order in batch order, each
 * id in the one list its decision names, and a state on every wait and on nothing else.
 */
function summarize(orders: readonly unknown[], market: unknown, settings?: unknown): OrderBatchSummary {
  const summary = summarizeOrderBatch(orders as Order[], market as Market, settings as never);
  assert.equal(summary.total, orders.length);
  assert.deepEqual(summary.results.map((r) => r.position), Array.from({ length: orders.length }, (_, i) => i));
  const ids = (decision: string): string[] => summary.results.filter((r) => r.decision === decision).map((r) => r.orderId);
  assert.deepEqual(summary.fireable, ids("fire"));
  assert.deepEqual(summary.waiting, ids("wait"));
  assert.deepEqual(summary.expired, ids("expire"));
  assert.deepEqual(summary.closed, ids("cancelled"));
  assert.deepEqual(
    summary.refused,
    summary.results.filter((r) => r.decision === "refuse").map((r) => ({ orderId: r.orderId, reason: r.reason, position: r.position })),
  );
  const listed = summary.fireable.length + summary.waiting.length + summary.expired.length + summary.closed.length + summary.refused.length;
  assert.equal(listed, orders.length);
  for (const result of summary.results) assert.equal(result.state !== undefined, result.decision === "wait");
  return summary;
}

/** [id, decision, wait state or ""] per order, for compact assertions. */
function outcome(summary: OrderBatchSummary): Array<[string, string, string]> {
  return summary.results.map((r) => [r.orderId, r.decision, r.state ?? ""]);
}

function reasonOf(summary: OrderBatchSummary, position: number): string {
  const result = summary.results[position];
  assert.ok(result, "no result at position " + position);
  return result.reason;
}

test("an empty batch summarizes to nothing", () => {
  assert.deepEqual(summarizeOrderBatch([], priced(2)), {
    total: 0, fireable: [], waiting: [], expired: [], closed: [], refused: [], results: [],
  });
});

test("all four trigger kinds are decided in one pass", () => {
  const batch = [
    order("now"),
    below("limit"),
    order("migration", { trigger: { kind: "event", event: "migration" } }),
    order("timed", { trigger: { kind: "time", at: NOW } }),
  ];
  const ready = summarize(batch, { ...priced(2), lastEvent: { kind: "migration", at: 1_080 } });
  assert.deepEqual(ready.fireable, ["now", "limit", "migration", "timed"]);
  assert.deepEqual(ready.results.map((r) => r.reason), ["immediate order", "price 2 crossed 2", "migration observed", "scheduled time reached"]);

  // one second earlier, a higher price and no event: only the immediate order fires
  const early = summarize(batch, priced(3, 10, NOW - 1));
  assert.deepEqual(outcome(early), [
    ["now", "fire", ""],
    ["limit", "wait", "not-met"],
    ["migration", "wait", "not-met"],
    ["timed", "wait", "not-met"],
  ]);
  assert.equal(reasonOf(early, 2), "no migration event yet");
  assert.equal(reasonOf(early, 3), "scheduled for 1100");
});

test("the batch order is kept, never sorted", () => {
  const batch = [order("c", { createdAt: 1_002 }), order("a", { createdAt: 1_001 }), order("b", { createdAt: 1_000 })];
  assert.deepEqual(summarize(batch, priced(2)).fireable, ["c", "a", "b"]);
  assert.deepEqual(summarize([...batch].reverse(), priced(2)).fireable, ["b", "a", "c"]);
});

test("a below trigger fires at equality and waits just above it", () => {
  assert.deepEqual(outcome(summarize([below("limit")], priced(2))), [["limit", "fire", ""]]);
  assert.deepEqual(outcome(summarize([below("limit")], priced(1.5))), [["limit", "fire", ""]]);
  const above2 = summarize([below("limit")], priced(2.0000001));
  assert.deepEqual(outcome(above2), [["limit", "wait", "not-met"]]);
  assert.equal(reasonOf(above2, 0), "price 2.0000001 has not crossed 2");
});

test("an above trigger fires at equality and waits just below it", () => {
  assert.deepEqual(outcome(summarize([above("take-profit")], priced(2))), [["take-profit", "fire", ""]]);
  assert.deepEqual(outcome(summarize([above("take-profit")], priced(2.5))), [["take-profit", "fire", ""]]);
  const short = summarize([above("take-profit")], priced(1.9999999));
  assert.deepEqual(outcome(short), [["take-profit", "wait", "not-met"]]);
  assert.equal(reasonOf(short, 0), "price 1.9999999 has not crossed 2");
});

test("an event trigger fires only on its own event after the order was created", () => {
  const batch = [
    order("migration", { trigger: { kind: "event", event: "migration" } }),
    order("graduation", { trigger: { kind: "event", event: "graduation" } }),
    // created in the same second as the event: the event is not after it
    order("late", { trigger: { kind: "event", event: "migration" }, createdAt: 1_080 }),
  ];
  const migrated = summarize(batch, { mint: MINT, now: NOW, lastEvent: { kind: "migration", at: 1_080 } });
  assert.deepEqual(outcome(migrated), [
    ["migration", "fire", ""],
    ["graduation", "wait", "not-met"],
    ["late", "wait", "not-met"],
  ]);
  assert.equal(reasonOf(migrated, 1), "no graduation event yet");
  assert.equal(reasonOf(migrated, 2), "the migration happened before this order was created");

  const graduated = summarize(batch, { mint: MINT, now: NOW, lastEvent: { kind: "graduation", at: 1_090 } });
  assert.deepEqual(graduated.fireable, ["graduation"]);

  // a source that cannot see migration says so; it is not "no migration yet"
  const blind = summarize(batch, { mint: MINT, now: NOW, migrationSupport: "unsupported", lastEvent: { kind: "migration", at: 1_080 } });
  assert.deepEqual(outcome(blind), [
    ["migration", "wait", "source-cannot-observe"],
    ["graduation", "wait", "not-met"],
    ["late", "wait", "source-cannot-observe"],
  ]);
});

test("a time trigger fires at its second, not one second before", () => {
  const timed = order("timed", { trigger: { kind: "time", at: NOW } });
  assert.deepEqual(outcome(summarize([timed], { mint: MINT, now: NOW })), [["timed", "fire", ""]]);
  assert.deepEqual(outcome(summarize([timed], { mint: MINT, now: NOW - 1 })), [["timed", "wait", "not-met"]]);
});

test("expiry is decided on the clock, after its second and before any trigger", () => {
  const batch = [
    order("lapsed", { expiresAt: NOW - 1 }),
    order("last-second", { expiresAt: NOW }),
    below("lapsed-limit", 2, { expiresAt: NOW - 1 }),
    order("lapsed-event", { trigger: { kind: "event", event: "graduation" }, expiresAt: NOW - 1 }),
  ];
  // the crossing price does not save the lapsed limit order; expiry needs no price
  for (const market of [priced(1.5), { mint: MINT, now: NOW } as Market]) {
    const summary = summarize(batch, market);
    assert.deepEqual(summary.expired, ["lapsed", "lapsed-limit", "lapsed-event"]);
    assert.deepEqual(summary.fireable, ["last-second"]);
    assert.equal(reasonOf(summary, 0), "expired at 1099");
  }
});

test("a stale price never fires: the order waits on stale-price", () => {
  const batch = [below("limit"), above("take-profit", 1)];
  // the limit is 60 s: a price 60 s old is still usable, one 61 s old is not
  assert.deepEqual(summarize(batch, priced(1.5, 60)).fireable, ["limit", "take-profit"]);
  const stale = summarize(batch, priced(1.5, 61));
  assert.deepEqual(outcome(stale), [["limit", "wait", "stale-price"], ["take-profit", "wait", "stale-price"]]);
  assert.equal(reasonOf(stale, 0), "stale price: observed at 1039, more than 60 s before 1100");
  assert.deepEqual(stale.fireable, []);
});

test("missing price evidence waits as unknown, never as a checked condition", () => {
  const limit = below("limit");
  const cases: Array<[Market, string]> = [
    [{ mint: MINT, now: NOW }, "no-price"],
    [{ ...priced(1.5), price: Number.NaN }, "no-price"],
    [{ ...priced(1.5), price: 0 }, "no-price"],
    [{ ...priced(1.5), price: -1 }, "no-price"],
    [{ ...priced(1.5), priceObservedAt: NOW + 1 }, "price-age-unknown"],
    [{ ...priced(1.5), priceObservedAt: undefined }, "price-age-unknown"],
    [{ ...priced(1.5), priceSlot: undefined }, "price-age-unknown"],
    [{ ...priced(1.5), priceSlot: 1.5 }, "price-age-unknown"],
  ];
  for (const [market, state] of cases) {
    assert.deepEqual(outcome(summarize([limit], market)), [["limit", "wait", state]], JSON.stringify(market));
  }
});

test("H2: a price-dependent order with no maximum price age is refused", () => {
  const noLimit = { slippageBps: 300, priorityLamports: 1_000n };
  const batch = [
    below("limit", 2, { settings: noLimit }),
    trailingSell("trail", 500, { settings: noLimit }),
    // orders that never read a price need no age limit
    order("now", { settings: noLimit }),
    order("timed", { settings: noLimit, trigger: { kind: "time", at: NOW } }),
    below("bad-limit", 2, { settings: { ...noLimit, maxPriceAgeSeconds: -1 } }),
    below("fractional-limit", 2, { settings: { ...noLimit, maxPriceAgeSeconds: 1.5 } }),
  ];
  const summary = summarize(batch, priced(1.5));
  assert.deepEqual(summary.fireable, ["now", "timed"]);
  assert.deepEqual(summary.refused, [
    { orderId: "limit", position: 0, reason: "invalid order: price-dependent orders require an explicit maximum price age" },
    { orderId: "trail", position: 1, reason: "invalid order: price-dependent orders require an explicit maximum price age" },
    { orderId: "bad-limit", position: 4, reason: "invalid order: invalid maximum price age" },
    { orderId: "fractional-limit", position: 5, reason: "invalid order: invalid maximum price age" },
  ]);
});

test("Money 16 A: a trailing buy is refused, a trailing sell is not", () => {
  const batch = [
    trailingSell("trail-buy", 500, { side: "buy" }),
    order("null-trail-buy", { side: "buy", trailing: null as never }),
    trailingSell("trail-sell"),
    order("plain-buy", { side: "buy" }),
  ];
  const summary = summarize(batch, priced(1.5));
  assert.deepEqual(summary.refused.map((r) => [r.orderId, r.reason]), [
    ["trail-buy", "invalid order: trailing buys are not supported in v1"],
    ["null-trail-buy", "invalid order: trailing buys are not supported in v1"],
  ]);
  assert.deepEqual(outcome(summary).slice(2), [["trail-sell", "wait", "high-water-mark-unknown"], ["plain-buy", "fire", ""]]);
});

test("an order for another mint is refused, never fired or expired", () => {
  const batch = [
    order("now", { mint: OTHER_MINT }),
    below("limit", 2, { mint: OTHER_MINT }),
    order("migration", { mint: OTHER_MINT, trigger: { kind: "event", event: "migration" } }),
    order("timed", { mint: OTHER_MINT, trigger: { kind: "time", at: NOW } }),
    order("lapsed", { mint: OTHER_MINT, expiresAt: NOW - 1 }),
    order("done", { mint: OTHER_MINT, status: "fired" }),
  ];
  const market = { ...priced(1.5), lastEvent: { kind: "migration" as const, at: 1_080 } };
  const foreign = summarize(batch, market);
  assert.deepEqual(foreign.fireable, []);
  assert.deepEqual(foreign.expired, []);
  assert.deepEqual(foreign.waiting, []);
  assert.deepEqual(foreign.closed, ["done"]);
  assert.deepEqual(foreign.refused.map((r) => r.orderId), ["now", "limit", "migration", "timed", "lapsed"]);
  for (const refusal of foreign.refused) assert.equal(refusal.reason, "market input is for mint " + MINT + ", not this order's mint");

  // the same input, read for the other mint, decides them all
  const own = summarize(batch, { ...market, mint: OTHER_MINT });
  assert.deepEqual(own.fireable, ["now", "limit", "migration", "timed"]);
  assert.deepEqual(own.expired, ["lapsed"]);

  // an input that names no mint speaks for no order
  for (const input of [{ ...market, mint: undefined }, { ...market, mint: "" }, { ...market, mint: 7 }, null, undefined, "market"]) {
    const unnamed = summarize([order("now"), below("limit")], input);
    assert.deepEqual(unnamed.refused.map((r) => r.reason), ["market input names no mint", "market input names no mint"]);
  }
});

test("an input with no valid clock refuses each open order, and nothing throws", () => {
  const batch = [
    order("now"),
    below("limit"),
    order("migration", { trigger: { kind: "event", event: "migration" } }),
    order("timed", { trigger: { kind: "time", at: 1_050 } }),
    trailingSell("trail"),
    order("lapsed", { expiresAt: 1_050 }),
    order("done", { status: "cancelled" }),
  ];
  for (const now of [undefined, null, Number.NaN, -1, 1.5, Number.POSITIVE_INFINITY, 2 ** 53, "1100"]) {
    const market = { ...priced(1.5), now, lastEvent: { kind: "migration", at: 1_080 } } as unknown;
    const summary = summarize(batch, market);
    assert.deepEqual(summary.refused.map((r) => r.orderId), ["now", "limit", "migration", "timed", "trail", "lapsed"], String(now));
    for (const refusal of summary.refused) assert.equal(refusal.reason, "market input has no valid clock");
    // a closed order's status is stored, not decided by the input
    assert.deepEqual(summary.closed, ["done"]);
    assert.equal(reasonOf(summary, 6), "order is cancelled");
  }
});

test("an event with no valid time or dated after the clock refuses open orders", () => {
  const batch = [order("now"), below("limit"), order("graduation", { trigger: { kind: "event", event: "graduation" } })];
  const broken: Array<[unknown, string]> = [
    [{ kind: "migration" }, "market input's last event has no valid time"],
    [{ kind: "migration", at: Number.NaN }, "market input's last event has no valid time"],
    [{ kind: "migration", at: -5 }, "market input's last event has no valid time"],
    [null, "market input's last event has no valid time"],
    ["migration", "market input's last event has no valid time"],
    [{ kind: "graduation", at: NOW + 1 }, "market input's last event is dated after its clock"],
  ];
  for (const [lastEvent, reason] of broken) {
    const summary = summarize(batch, { ...priced(1.5), lastEvent });
    assert.deepEqual(summary.refused.map((r) => [r.orderId, r.reason]), batch.map((o) => [o.id, reason]));
  }
  // an event exactly at the clock is valid
  assert.deepEqual(summarize(batch, { ...priced(1.5), lastEvent: { kind: "graduation", at: NOW } }).fireable, ["now", "limit", "graduation"]);
});

test("a price from another quote asset, venue or pool is refused, not fired", () => {
  const batch = [below("limit"), order("now")];
  const otherPool = summarize(batch, { ...priced(1.5), pool: "SYNTHETIC-pool-B" });
  assert.deepEqual(otherPool.refused, [
    { orderId: "limit", position: 0, reason: "price pool is SYNTHETIC-pool-B, not this order's pool SYNTHETIC-pool-A" },
  ]);
  // the immediate order reads no price, so the label does not matter to it
  assert.deepEqual(otherPool.fireable, ["now"]);
  const unlabelled = summarize(batch, { ...priced(1.5), venue: undefined });
  assert.equal(unlabelled.refused[0]?.reason, "price venue unknown: the market input does not name the venue of its price");
  const unbound = summarize([below("limit", 2, { quote: undefined })], priced(1.5));
  assert.equal(
    unbound.refused[0]?.reason,
    "invalid order: price-dependent orders require the quote mint, venue and pool they were set against",
  );
});

test("a trailing stop is never fireable from one input: its mark is the keeper's", () => {
  const batch = [
    trailingSell("trail"),
    trailingSell("trail-limit", 500, { trigger: { kind: "price", op: "below", price: 2 } }),
    trailingSell("widest", 10_000),
  ];
  // even an immediate or crossed base trigger does not fire a trailing stop
  const usable = summarize(batch, priced(1.5));
  assert.deepEqual(usable.fireable, []);
  assert.deepEqual(outcome(usable).map((o) => o[2]), ["high-water-mark-unknown", "high-water-mark-unknown", "high-water-mark-unknown"]);
  assert.equal(reasonOf(usable, 0), "trailing stop: decided only from the keeper's high-water mark, which this summary does not hold");

  // without a usable price it waits on what the price lacks
  assert.deepEqual(outcome(summarize([trailingSell("trail")], { mint: MINT, now: NOW })), [["trail", "wait", "no-price"]]);
  assert.deepEqual(outcome(summarize([trailingSell("trail")], priced(1.5, 61))), [["trail", "wait", "stale-price"]]);
  // an expired stop expires, whatever its distance
  assert.deepEqual(summarize([trailingSell("trail", 0, { expiresAt: NOW - 1 })], priced(1.5)).expired, ["trail"]);

  // a distance that protects nothing is refused, priced input or not
  for (const distance of [0, -1, 10_001, 1.5, "500", undefined, Number.NaN]) {
    for (const market of [priced(1.5), { mint: MINT, now: NOW } as Market]) {
      // built by hand: trailingSell() would replace an undefined distance with its default
      const refused = summarize([order("trail", { trailing: { distanceBps: distance } as never })], market);
      assert.deepEqual(refused.refused, [{ orderId: "trail", position: 0, reason: "invalid trailing distance " + String(distance) + " bps" }]);
    }
  }
});

test("one id is one order: a repeated id is refused for every open entry", () => {
  const twins = summarize([order("a"), order("a", { trigger: { kind: "time", at: NOW } }), order("b")], priced(1.5));
  assert.deepEqual(twins.refused, [
    { orderId: "a", position: 0, reason: "order id a is passed more than once in this batch" },
    { orderId: "a", position: 1, reason: "order id a is passed more than once in this batch" },
  ]);
  assert.deepEqual(twins.fireable, ["b"]);

  // ids are compared as plain strings, prototype names included
  assert.deepEqual(summarize([order("__proto__"), order("constructor")], priced(1.5)).fireable, ["__proto__", "constructor"]);
  assert.equal(summarize([order("__proto__"), order("__proto__")], priced(1.5)).refused.length, 2);

  // a closed entry still counts: its id is taken
  const reused = summarize([order("a", { status: "fired" }), order("a")], priced(1.5));
  assert.deepEqual(outcome(reused), [["a", "cancelled", ""], ["a", "refuse", ""]]);

  // the evaluator's own refusal comes first, as for an entry from another mint
  const mixed = summarize([order("a", { mint: OTHER_MINT }), order("a")], priced(1.5));
  assert.deepEqual(mixed.refused.map((r) => r.reason), [
    "market input is for mint " + MINT + ", not this order's mint",
    "order id a is passed more than once in this batch",
  ]);
});

test("entries that cannot be read are refused in place, and the rest are decided", () => {
  const throwing = {
    id: "throws",
    get status(): never {
      throw new Error("synthetic read failure");
    },
  };
  // index 2 is a hole: the batch is sparse
  const batch: unknown[] = [null, 7];
  batch[3] = { id: 5, mint: MINT, status: "open" };
  batch[4] = throwing;
  batch[5] = order("good");
  batch[6] = order("bad-op", { trigger: { kind: "price", op: "at" as never, price: 2 } });
  const summary = summarize(batch, priced(1.5));
  assert.deepEqual(summary.fireable, ["good"]);
  assert.deepEqual(summary.refused, [
    { orderId: "", position: 0, reason: "not an order" },
    { orderId: "", position: 1, reason: "not an order" },
    { orderId: "", position: 2, reason: "not an order" },
    { orderId: "", position: 3, reason: "invalid order: an order needs an id" },
    { orderId: "throws", position: 4, reason: "the order or the market input threw when read" },
    { orderId: "bad-op", position: 6, reason: "invalid order: a price trigger must say above or below" },
  ]);

  // an input whose fields throw refuses each order rather than losing the summary
  const hostile = new Proxy({}, {
    get(): never {
      throw new Error("synthetic read failure");
    },
  });
  assert.deepEqual(summarize([order("now"), order("done", { status: "expired" })], hostile).refused, [
    { orderId: "now", position: 0, reason: "the order or the market input threw when read" },
  ]);
});

test("a batch maximum price age only tightens an order's own limit", () => {
  const limit = below("limit");
  // 60 s own limit, 30 s batch limit: a 45 s old price is stale, a 30 s old one is not
  const tightened = summarize([limit], priced(1.5, 45), { maxPriceAgeSeconds: 30 });
  assert.deepEqual(outcome(tightened), [["limit", "wait", "stale-price"]]);
  assert.equal(reasonOf(tightened, 0), "stale price: observed at 1055, more than 30 s before 1100");
  assert.deepEqual(summarize([limit], priced(1.5, 30), { maxPriceAgeSeconds: 30 }).fireable, ["limit"]);
  assert.deepEqual(summarize([limit], priced(1.5, 0), { maxPriceAgeSeconds: 0 }).fireable, ["limit"]);
  // a longer batch limit never loosens the order's own
  assert.deepEqual(outcome(summarize([limit], priced(1.5, 61), { maxPriceAgeSeconds: 600 })), [["limit", "wait", "stale-price"]]);
  // a batch limit never supplies a missing one (H2)
  const unlimited = below("unlimited", 2, { settings: { slippageBps: 300, priorityLamports: 1_000n } });
  assert.equal(summarize([unlimited], priced(1.5), { maxPriceAgeSeconds: 30 }).refused.length, 1);
  // a full OrderSettings value is accepted; only its age limit is read
  const full: OrderSettings = { slippageBps: 9_999, priorityLamports: 0n, maxPriceAgeSeconds: 30 };
  assert.deepEqual(outcome(summarize([limit], priced(1.5, 45), full)), [["limit", "wait", "stale-price"]]);
  // no age limit in the settings is no batch limit
  assert.deepEqual(summarize([limit], priced(1.5, 45), {}).fireable, ["limit"]);
});

test("batch settings that cannot be read refuse every open order", () => {
  const batch = [order("now"), below("limit"), order("done", { status: "fired" })];
  const cases: Array<[unknown, string]> = [
    [{ maxPriceAgeSeconds: -1 }, "batch maximum price age must be whole seconds, 0 or more"],
    [{ maxPriceAgeSeconds: 1.5 }, "batch maximum price age must be whole seconds, 0 or more"],
    [{ maxPriceAgeSeconds: "30" }, "batch maximum price age must be whole seconds, 0 or more"],
    [{ maxPriceAgeSeconds: Number.NaN }, "batch maximum price age must be whole seconds, 0 or more"],
    [null, "batch settings cannot be read"],
    [30, "batch settings cannot be read"],
  ];
  for (const [settings, reason] of cases) {
    const summary = summarize(batch, priced(1.5), settings);
    assert.deepEqual(summary.refused.map((r) => [r.orderId, r.reason]), [["now", reason], ["limit", reason]]);
    assert.deepEqual(summary.closed, ["done"]);
  }
});

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}

test("the summary leaves its inputs unchanged and reads no wall clock", (t) => {
  const batch = [
    order("now"),
    below("limit"),
    trailingSell("trail"),
    below("tight"),
    order("a"),
    order("a"),
    order("done", { status: "fired" }),
  ];
  const market = { ...priced(1.5, 45), lastEvent: { kind: "graduation" as const, at: 1_090 } };
  const settings = { maxPriceAgeSeconds: 50 };
  const before = structuredClone({ batch, market, settings });
  deepFreeze(batch);
  deepFreeze(market);
  deepFreeze(settings);

  const dateNow = t.mock.method(Date, "now");
  const perfNow = t.mock.method(performance, "now");
  const RealDate = globalThis.Date;
  let constructed = 0;
  globalThis.Date = new Proxy(RealDate, {
    construct(target, args, newTarget) {
      constructed += 1;
      return Reflect.construct(target, args, newTarget);
    },
    apply(target, self, args) {
      constructed += 1;
      return Reflect.apply(target, self, args);
    },
  });
  let first: OrderBatchSummary;
  let second: OrderBatchSummary;
  try {
    first = summarize(batch, market, settings);
    second = summarize(batch, market, settings);
  } finally {
    globalThis.Date = RealDate;
  }
  assert.equal(dateNow.mock.callCount(), 0);
  assert.equal(perfNow.mock.callCount(), 0);
  assert.equal(constructed, 0);
  assert.deepEqual(second, first);
  assert.deepEqual({ batch, market, settings }, before);
  assert.notEqual(first.results, second.results, "each call returns its own lists");
  // a frozen batch is still decided: nothing was written to it
  assert.deepEqual(outcome(first), [
    ["now", "fire", ""],
    ["limit", "fire", ""],
    ["trail", "wait", "high-water-mark-unknown"],
    ["tight", "fire", ""],
    ["a", "refuse", ""],
    ["a", "refuse", ""],
    ["done", "cancelled", ""],
  ]);
});

test("each order lands in the keeper's list for the same input", () => {
  const noLimit = { slippageBps: 300, priorityLamports: 1_000n };
  const orders = (): unknown[] => [
    order("now"),
    below("limit"),
    above("take-profit"),
    order("migration", { trigger: { kind: "event", event: "migration" } }),
    order("graduation", { trigger: { kind: "event", event: "graduation" } }),
    order("timed", { trigger: { kind: "time", at: NOW } }),
    order("later", { trigger: { kind: "time", at: NOW + 100 } }),
    order("lapsed", { expiresAt: 1_050 }),
    trailingSell("trail"),
    trailingSell("trail-limit", 500, { trigger: { kind: "price", op: "below", price: 2 } }),
    trailingSell("trail-zero", 0),
    trailingSell("trail-buy", 500, { side: "buy" }),
    below("no-limit", 2, { settings: noLimit }),
    below("unbound", 2, { quote: undefined }),
    order("fired", { status: "fired" }),
    order("cancelled", { status: "cancelled" }),
    order("other", { mint: OTHER_MINT }),
    order("bad-op", { trigger: { kind: "price", op: "at" as never, price: 2 } }),
    order("bad-status", { status: "Open" as never }),
    null,
  ];
  const markets: unknown[] = [
    priced(2),
    priced(1.5),
    priced(2.5),
    priced(1.5, 61),
    { ...priced(1.5), lastEvent: { kind: "migration", at: 1_080 } },
    { ...priced(1.5), lastEvent: { kind: "graduation", at: NOW + 1 } },
    { ...priced(1.5), migrationSupport: "unsupported", lastEvent: { kind: "migration", at: 1_080 } },
    { ...priced(1.5), pool: "SYNTHETIC-pool-B" },
    { mint: MINT, now: NOW },
    { ...priced(1.5), now: undefined },
    { ...priced(1.5), mint: OTHER_MINT },
    { ...priced(1.5), mint: undefined },
  ];
  const listOf = { fire: "fired", expire: "expired", refuse: "refused", wait: "waiting", cancelled: "none" } as const;
  for (const market of markets) {
    const batch = orders();
    const summary = summarize(batch, market);
    const keeper = tick(batch as Order[], market as Market, emptyState());
    const keeperList = (entry: unknown): { list: string; reason: string } => {
      for (const list of ["fired", "expired", "refused", "waiting"] as const) {
        const found = keeper[list].find((e) => e.order === entry);
        if (found) return { list, reason: found.evaluation.reason };
      }
      return { list: "none", reason: "" };
    };
    for (const result of summary.results) {
      const kept = keeperList(batch[result.position]);
      const label = JSON.stringify(market) + " #" + result.position;
      assert.equal(listOf[result.decision], kept.list, label);
      // only the trailing mark, which the summary does not hold, may change a reason
      if (result.state === "high-water-mark-unknown") assert.match(kept.reason, /^trailing stop: price /u, label);
      else if (result.decision !== "cancelled") assert.equal(result.reason, kept.reason, label);
    }
  }
});

test("a batch that is not an array is a caller error", () => {
  for (const batch of [null, undefined, { length: 1, 0: order("now") }, "orders"]) {
    assert.throws(() => summarizeOrderBatch(batch as never, priced(2)), (error: unknown) =>
      error instanceof OrderError && error.message === "an order batch must be an array");
  }
});
