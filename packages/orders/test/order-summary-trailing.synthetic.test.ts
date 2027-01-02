import assert from "node:assert/strict";
import { test } from "node:test";
import {
  emptyState,
  summarizeOrderBatch,
  tick,
  type KeeperState,
  type Market,
  type Order,
  type OrderBatchSummary,
  type OrderSettings,
} from "../src/index.js";

// Synthetic fixtures only: no network, no keys, no clock. Labels are not real addresses.
const MINT = "SYNTHETIC-mint-A";
const OTHER_MINT = "SYNTHETIC-mint-B";
const QUOTE = { quoteMint: "SYNTHETIC-quote-sol", venue: "pumpswap", pool: "SYNTHETIC-pool-A" };
const AGED: OrderSettings = { slippageBps: 300, priorityLamports: 1_000n, maxPriceAgeSeconds: 60 };
const NOW = 1_100;
const UNREADABLE = "carried trailing state cannot be read";

type Mark = KeeperState["trailing"][string];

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

const stop = (id: string, distanceBps = 500, overrides: Partial<Order> = {}): Order =>
  order(id, { trailing: { distanceBps }, ...overrides });

/** A price from the orders' own quote mint, venue and pool, observed `age` seconds before `now`. */
function priced(price: number, age = 10, now = NOW): Market {
  return { mint: MINT, now, price, priceSlot: 7, priceObservedAt: now - age, ...QUOTE };
}

/** One carried mark; `overrides` can hold any damaged value. */
function mark(highWater = 100, overrides: Record<string, unknown> = {}): Mark {
  return { highWater, distanceBps: 500, mint: MINT, quote: { ...QUOTE }, ...overrides } as unknown as Mark;
}

const carry = (trailing: Record<string, Mark>): KeeperState => ({ trailing });

/** What one order got: its decision, its reason, and why it waits. */
interface Outcome {
  readonly decision: string;
  readonly reason: string;
  readonly state?: string;
}

/** The summary's outcome per position. It also checks that each order sits in exactly one list. */
function outcomes(summary: OrderBatchSummary, total: number): Outcome[] {
  assert.equal(summary.total, total);
  assert.equal(summary.results.length, total);
  const ids = (decision: string): string[] => summary.results.filter((r) => r.decision === decision).map((r) => r.orderId);
  assert.deepEqual(summary.fireable, ids("fire"));
  assert.deepEqual(summary.waiting, ids("wait"));
  assert.deepEqual(summary.expired, ids("expire"));
  assert.deepEqual(summary.closed, ids("cancelled"));
  assert.deepEqual(summary.refused.map((r) => r.orderId), ids("refuse"));
  return summary.results.map((result, position) => {
    assert.equal(result.position, position);
    assert.equal(result.state !== undefined, result.decision === "wait");
    const { decision, reason, state } = result;
    return state === undefined ? { decision, reason } : { decision, reason, state };
  });
}

/** The keeper's outcome for `entry`: read from the tick's own lists, never from the summary. */
function keeperOutcome(entry: Order, ticked: ReturnType<typeof tick>): Outcome | undefined {
  const all = [...ticked.fired, ...ticked.expired, ...ticked.refused, ...ticked.waiting];
  const found = all.filter((listed) => listed.order === entry);
  assert.ok(found.length <= 1, "the keeper lists an order at most once");
  return found[0]?.evaluation;
}

/**
 * Summarizes the batch with the carried state. Every open order is checked against `tick` on the
 * whole batch: the same list, the same reason and the same wait state.
 */
function decide(batch: Order[], market: Market, carried: KeeperState): Outcome[] {
  const got = outcomes(summarizeOrderBatch(batch, market, undefined, carried), batch.length);
  const ticked = tick(batch, market, carried);
  batch.forEach((entry, position) => {
    const kept = keeperOutcome(entry, ticked);
    if (kept === undefined) assert.equal(got[position]?.decision, "cancelled", entry.id);
    else assert.deepEqual(got[position], kept, entry.id);
  });
  return got;
}

/** The outcome of one stop on one input, after the same keeper check. */
function decideOne(entry: Order, market: Market, trailing: Record<string, Mark>): Outcome {
  const [only] = decide([entry], market, carry(trailing));
  assert.ok(only);
  return only;
}

const refuse = (reason: string): Outcome => ({ decision: "refuse", reason });
const notMet = (price: number, bps: number, high: number): Outcome => ({
  decision: "wait",
  reason: "trailing stop: price " + price + " has not fallen " + bps + " bps below the high-water mark " + high,
  state: "not-met",
});
const fires = (price: number, bps: number, high: number): Outcome => ({
  decision: "fire",
  reason: "trailing stop: price " + price + " fell " + bps + " bps below the high-water mark " + high,
});

test("a stop fires at its exact drawdown from the carried mark, like the keeper", () => {
  // 500 bps below a mark of 100 is exactly 95
  assert.deepEqual(decideOne(stop("trail"), priced(95), { trail: mark() }), fires(95, 500, 100));
  assert.deepEqual(decideOne(stop("trail"), priced(94), { trail: mark() }), fires(94, 500, 100));
  const summary = summarizeOrderBatch([stop("trail")], priced(95), undefined, carry({ trail: mark() }));
  assert.deepEqual(summary.fireable, ["trail"]);
  assert.deepEqual(summary.waiting, []);
});

test("just above the drawdown a stop waits on a condition that was checked", () => {
  assert.deepEqual(decideOne(stop("trail"), priced(95.0000001), { trail: mark() }), notMet(95.0000001, 500, 100));
  // a price above the mark raises it first: the reason names the new peak, 110
  assert.deepEqual(decideOne(stop("trail"), priced(110), { trail: mark() }), notMet(110, 500, 110));
  // the base trigger of a trailing stop never decides it, crossed or not
  const crossed = stop("trail", 500, { trigger: { kind: "price", op: "below", price: 99 } });
  assert.deepEqual(decideOne(crossed, priced(98), { trail: mark() }), notMet(98, 500, 100));
});

test("the distance comes from the order, not from the carried mark", () => {
  // the mark was built at 500 bps; the user has since set 300 or 1,000 bps
  assert.deepEqual(decideOne(stop("trail", 300), priced(97), { trail: mark() }), fires(97, 300, 100));
  assert.deepEqual(decideOne(stop("trail", 1_000), priced(94), { trail: mark() }), notMet(94, 1_000, 100));
  // a damaged stored distance is never read
  assert.deepEqual(decideOne(stop("trail"), priced(95), { trail: mark(100, { distanceBps: "x" }) }), fires(95, 500, 100));
});

test("a stop with no carried mark starts from this input's price", () => {
  const started = notMet(95, 500, 95);
  assert.deepEqual(decideOne(stop("trail"), priced(95), {}), started);
  // another order's mark is not this order's
  assert.deepEqual(decideOne(stop("trail"), priced(95), { other: mark() }), started);
  assert.deepEqual(outcomes(summarizeOrderBatch([stop("trail")], priced(95), undefined, emptyState()), 1), [started]);
  // inherited names are not marks, and an own one is
  for (const id of ["constructor", "__proto__", "toString"]) {
    assert.deepEqual(decideOne(stop(id), priced(95), {}), started, id);
    assert.deepEqual(decideOne(stop(id), priced(95), { [id]: mark() }), fires(95, 500, 100), id);
  }
});

test("a mark for another mint or quote binding is refused", () => {
  const otherQuote = "carried trailing state was built from another quote mint, " + "venue or pool than this order's";
  const noQuote = "carried trailing state names no quote mint, venue and pool";
  const cases: Array<[Record<string, unknown>, string]> = [
    [{ mint: OTHER_MINT }, "carried trailing state is for mint " + OTHER_MINT + ", not this order's mint"],
    [{ mint: "" }, "carried trailing state names no mint"],
    [{ mint: undefined }, "carried trailing state names no mint"],
    [{ quote: { ...QUOTE, quoteMint: "SYNTHETIC-quote-usd" } }, otherQuote],
    [{ quote: { ...QUOTE, venue: "launchlab" } }, otherQuote],
    [{ quote: { ...QUOTE, pool: "SYNTHETIC-pool-B" } }, otherQuote],
    [{ quote: { ...QUOTE, pool: "" } }, noQuote],
    [{ quote: undefined }, noQuote],
    [{ quote: null }, noQuote],
  ];
  // a price that would fire, one that would wait, and no price at all: waiting never fixes the mark
  const inputs: Market[] = [priced(50), priced(100), { mint: MINT, now: NOW }];
  for (const [overrides, reason] of cases) {
    for (const input of inputs) {
      assert.deepEqual(decideOne(stop("trail"), input, { trail: mark(100, overrides) }), refuse(reason), JSON.stringify(overrides));
    }
  }
});

test("a mark with no valid high-water value is refused", () => {
  for (const highWater of [Number.NaN, 0, -1, Number.POSITIVE_INFINITY, "100", 100n, null, undefined]) {
    for (const input of [priced(50), priced(100), { mint: MINT, now: NOW }]) {
      const got = decideOne(stop("trail"), input, { trail: mark(100, { highWater }) });
      assert.deepEqual(got, refuse("carried trailing state has no valid high-water mark"), String(highWater));
    }
  }
  // an entry that is no record is refused; the keeper reads only an explicit undefined as absent
  for (const entry of [null, 7, "100", true]) {
    assert.deepEqual(decideOne(stop("trail"), priced(50), { trail: entry as never }), refuse(UNREADABLE), String(entry));
  }
  assert.deepEqual(decideOne(stop("trail"), priced(50), { trail: undefined as never }), notMet(50, 500, 50));
});

test("the evaluator's refusals and holds come before the carried mark", () => {
  const trail = { trail: mark() };
  assert.deepEqual(decideOne(stop("trail"), priced(50, 61), trail), {
    decision: "wait", reason: "stale price: observed at 1039, more than 60 s before 1100", state: "stale-price",
  });
  assert.deepEqual(decideOne(stop("trail"), { mint: MINT, now: NOW }, trail), {
    decision: "wait", reason: "no price: the market input has no usable price", state: "no-price",
  });
  assert.deepEqual(
    decideOne(stop("trail"), { ...priced(50), pool: "SYNTHETIC-pool-B" }, trail),
    refuse("price pool is SYNTHETIC-pool-B, not this order's pool SYNTHETIC-pool-A"),
  );
  assert.deepEqual(decideOne(stop("trail"), { ...priced(50), now: Number.NaN }, trail), refuse("market input has no valid clock"));
  assert.deepEqual(
    decideOne(stop("trail", 500, { side: "buy" }), priced(50), trail),
    refuse("invalid order: trailing buys are not supported in v1"),
  );
  assert.deepEqual(
    decideOne(stop("trail", 500, { mint: OTHER_MINT }), priced(50), trail),
    refuse("market input is for mint " + MINT + ", not this order's mint"),
  );
  assert.deepEqual(decideOne(stop("trail", 0), priced(50), trail), refuse("invalid trailing distance 0 bps"));
  assert.deepEqual(decideOne(stop("trail", 500, { expiresAt: NOW - 1 }), priced(50), trail), { decision: "expire", reason: "expired at 1099" });
  assert.deepEqual(decideOne(stop("trail", 500, { expiresAt: NOW }), priced(50), trail), fires(50, 500, 100));
  assert.deepEqual(decideOne(stop("trail", 500, { status: "fired" }), priced(50), trail), { decision: "cancelled", reason: "order is fired" });
});

test("the batch age limit holds a stop its mark would fire", () => {
  const carried = carry({ trail: mark() });
  const run = (age: number, limit: number): Outcome[] =>
    outcomes(summarizeOrderBatch([stop("trail")], priced(50, age), { maxPriceAgeSeconds: limit }, carried), 1);
  // the order's own limit is 60 s
  assert.deepEqual(run(30, 30), [fires(50, 500, 100)]);
  const stale: Outcome = { decision: "wait", reason: "stale price: observed at 1069, more than 30 s before 1100", state: "stale-price" };
  assert.deepEqual(run(31, 30), [stale]);
  // the keeper says the same of a stop whose own limit is 30 s
  const tightened = stop("trail", 500, { settings: { ...AGED, maxPriceAgeSeconds: 30 } });
  assert.deepEqual(decideOne(tightened, priced(50, 31), carried.trailing), stale);
  // a longer batch limit never loosens the order's own
  assert.equal(run(61, 600)[0]?.state, "stale-price");
  // settings that cannot be read refuse the stop before its mark is used
  assert.deepEqual(run(10, -1), [refuse("batch maximum price age must be whole seconds, 0 or more")]);
});

test("a repeated id is refused before its mark is used", () => {
  const carried = carry({ trail: mark(), solo: mark() });
  const twice = refuse("order id trail is passed more than once in this batch");
  const twins = [stop("trail"), stop("solo"), stop("trail", 300)];
  assert.deepEqual(outcomes(summarizeOrderBatch(twins, priced(50), undefined, carried), 3), [twice, fires(50, 500, 100), twice]);
  // the keeper refuses both twins as well
  assert.deepEqual(tick(twins, priced(50), carried).refused.map((r) => r.order), [twins[0], twins[2]]);
  // a closed twin still takes the id
  const reused = [stop("trail", 500, { status: "cancelled" }), stop("trail")];
  assert.deepEqual(outcomes(summarizeOrderBatch(reused, priced(50), undefined, carried), 2), [
    { decision: "cancelled", reason: "order is cancelled" }, twice,
  ]);
});

test("a carried state that cannot be read refuses each open stop and nothing else", () => {
  const boom = (): never => {
    throw new Error("synthetic read failure");
  };
  const batch = [
    stop("trail"),
    order("now"),
    stop("second", 300),
    order("limit", { trigger: { kind: "price", op: "below", price: 60 } }),
    stop("done", 500, { status: "fired" }),
    stop("lapsed", 500, { expiresAt: NOW - 1 }),
  ];
  const states: Array<[string, unknown]> = [
    ["null", null],
    ["a number", 7],
    ["a string", "state"],
    ["no trailing field", {}],
    ["null marks", { trailing: null }],
    ["marks as text", { trailing: "{}" }],
    ["marks as a list", { trailing: [] }],
    ["a throwing field", { get trailing(): never { return boom(); } }],
    ["a throwing proxy", new Proxy({}, { get: boom })],
    ["marks that cannot be listed", { trailing: new Proxy({}, { ownKeys: boom }) }],
  ];
  for (const [label, carried] of states) {
    for (const input of [priced(50), { ...priced(50), price: undefined }] as Market[]) {
      const got = outcomes(summarizeOrderBatch(batch, input, undefined, carried as KeeperState), batch.length);
      if (label === "a throwing proxy") {
        const unknown = refuse("keeper decision record cannot be read");
        assert.deepEqual(got, [unknown, unknown, unknown, unknown, { decision: "cancelled", reason: "order is fired" }, unknown]);
        continue;
      }
      assert.deepEqual(got[0], refuse(UNREADABLE), label);
      assert.deepEqual(got[2], refuse(UNREADABLE), label);
      assert.deepEqual(got[1], { decision: "fire", reason: "immediate order" }, label);
      assert.equal(got[3]?.decision, input.price === undefined ? "wait" : "fire", label);
      assert.deepEqual(got[4], { decision: "cancelled", reason: "order is fired" }, label);
      assert.deepEqual(got[5], { decision: "expire", reason: "expired at 1099" }, label);
    }
  }
});

test("a mark whose fields throw refuses its own stop only", () => {
  const broken = { get mint(): never { throw new Error("synthetic read failure"); } } as unknown as Mark;
  const batch = [stop("broken"), stop("trail")];
  const carried = carry({ broken, trail: mark() });
  assert.deepEqual(decide(batch, priced(95), carried), [refuse(UNREADABLE), fires(95, 500, 100)]);
  assert.deepEqual(tick(batch, priced(95), carried).state.terminal, { trail: { mint: MINT, status: "fired" } });
  const entries = carry({ get broken(): never { throw new Error("unreadable entry"); }, trail: mark() });
  assert.deepEqual(decide(batch, priced(95), entries), [refuse(UNREADABLE), fires(95, 500, 100)]);
  assert.deepEqual(decide([stop("trail")], priced(95), entries), [fires(95, 500, 100)]);
});

test("an order that closes itself while it is read is refused, not dropped", () => {
  const seen: Record<string, number> = {};
  for (let openReads = 0; openReads < 20; openReads += 1) {
    let reads = 0;
    const shifty = stop("trail");
    Object.defineProperty(shifty, "status", { enumerable: true, get: () => (reads++ < openReads ? "open" : "fired") });
    const [got] = outcomes(summarizeOrderBatch([shifty], priced(100), undefined, carry({ trail: mark() })), 1);
    assert.equal(reads, 1);
    assert.deepEqual(got, openReads === 0 ? { decision: "cancelled", reason: "order is fired" } : notMet(100, 500, 100));
    seen[got.reason] = (seen[got.reason] ?? 0) + 1;
  }
  // An actual mid-capture change is still refused under the original identity.
  const changing = stop("trail");
  Object.defineProperty(changing, "trigger", { get() {
    changing.status = "fired";
    return { kind: "immediate" };
  } });
  const [changed] = outcomes(summarizeOrderBatch([changing], priced(100), undefined, carry({ trail: mark() })), 1);
  assert.deepEqual(changed, refuse("the keeper gives this trailing stop no decision"));
  seen[changed.reason] = 1;
  assert.deepEqual(Object.keys(seen).sort(), [
    "order is fired",
    "the keeper gives this trailing stop no decision",
    notMet(100, 500, 100).reason,
  ].sort());
});

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}

test("the carried state is never changed, and is copied only once per batch", () => {
  const batch = [stop("up"), stop("down"), stop("new"), stop("zero", 0), stop("gone", 500, { status: "expired" })];
  const carried = carry({ up: mark(80), down: mark(200), zero: mark(80), gone: mark() });
  const before = structuredClone(carried);
  let listed = 0;
  const counted = {
    trailing: new Proxy(carried.trailing, {
      ownKeys(target) {
        listed += 1;
        return Reflect.ownKeys(target);
      },
      set: () => assert.fail("a mark was written"),
      defineProperty: () => assert.fail("a mark was written"),
      deleteProperty: () => assert.fail("a mark was dropped"),
    }),
  };
  // the keeper itself would raise "up" and "zero", start "new", and drop "gone"
  assert.notDeepEqual(tick(batch, priced(100), carried).state, before);
  const first = summarizeOrderBatch(batch, priced(100), undefined, counted);
  assert.equal(listed, 1);
  deepFreeze(carried);
  const second = summarizeOrderBatch(deepFreeze(batch), deepFreeze(priced(100)), undefined, carried);
  assert.deepEqual(second, first);
  assert.deepEqual(carried, before);
  assert.deepEqual(outcomes(second, 5).map((o) => o.decision), ["wait", "fire", "wait", "refuse", "cancelled"]);
});

test("without the carried state the output is unchanged byte for byte", () => {
  const batch = [stop("trail"), stop("zero", 0), stop("lapsed", 500, { expiresAt: NOW - 1 }), order("now")];
  // written out in full from the summary as it was before it could take the carried state
  const expected =
    '{"total":4,"fireable":["now"],"waiting":["trail"],"expired":["lapsed"],"closed":[],' +
    '"refused":[{"orderId":"zero","reason":"invalid trailing distance 0 bps","position":1}],"results":[' +
    '{"position":0,"orderId":"trail","decision":"wait","reason":"trailing stop: decided only from the keeper\'s ' +
    'high-water mark, which this summary does not hold","state":"high-water-mark-unknown"},' +
    '{"position":1,"orderId":"zero","decision":"refuse","reason":"invalid trailing distance 0 bps"},' +
    '{"position":2,"orderId":"lapsed","decision":"expire","reason":"expired at 1099"},' +
    '{"position":3,"orderId":"now","decision":"fire","reason":"immediate order"}]}';
  assert.equal(JSON.stringify(summarizeOrderBatch(batch, priced(95))), expected);
  assert.equal(JSON.stringify(summarizeOrderBatch(batch, priced(95), undefined, undefined)), expected);
  // with the state, the same batch is decided: the pin above is not vacuous
  assert.deepEqual(summarizeOrderBatch(batch, priced(95), undefined, carry({ trail: mark() })).fireable, ["trail", "now"]);
});

test("every mix of price, mark, distance and age matches the keeper", () => {
  const marks: Array<Mark | undefined> = [
    undefined, mark(100), mark(100.5), mark(3), mark(1e-9), mark(Number.NaN), mark(100, { mint: OTHER_MINT }),
    mark(100, { quote: { ...QUOTE, pool: "SYNTHETIC-pool-B" } }),
  ];
  const distances = [1, 37, 500, 3_333, 9_999, 10_000, 0, 10_001];
  const trailing: Record<string, Mark> = {};
  const batch: Order[] = [];
  marks.forEach((held, m) => {
    for (const distance of distances) {
      const id = "m" + m + "-d" + distance;
      if (held !== undefined) trailing[id] = held;
      batch.push(stop(id, distance));
    }
  });
  const tally: Record<string, number> = {};
  for (const price of [undefined, 0, 1e-12, 1e-9, 2.9, 66.67, 95, 99.63, 99.99, 100, 100.5, 250]) {
    for (const age of [0, 60, 61]) {
      const input = { ...priced(100, age), price } as Market;
      for (const got of decide(batch, input, carry(trailing))) {
        const key = got.state ?? got.decision;
        tally[key] = (tally[key] ?? 0) + 1;
      }
    }
  }
  // each outcome a stop can have is reached, so the comparison is not vacuous
  assert.deepEqual(Object.keys(tally).sort(), ["fire", "no-price", "not-met", "refuse", "stale-price"]);
  assert.ok(tally["fire"]! > 100, JSON.stringify(tally));
});

test("before each tick of a price path the summary predicts what the keeper does", () => {
  const batch = [stop("tight", 100), stop("wide", 1_000), order("limit", { trigger: { kind: "price", op: "below", price: 90 } })];
  function predictions(shape: "legacy" | "current"): string[][] {
    let carried = emptyState();
    const fired: string[][] = [];
    [100, 104, 103, 102.96, 120, 119, 108, 107, 90].forEach((price, step) => {
      const input = priced(price, 5, NOW + step * 10);
      const summary = summarizeOrderBatch(batch, input, undefined, carried);
      decide(batch, input, carried);
      const result = tick(batch, input, carried);
      assert.deepEqual([...summary.fireable].sort(), result.fired.map((f) => f.order.id).sort(), "price " + price);
      fired.push([...summary.fireable]);
      carried = shape === "legacy" ? carry(result.state.trailing) : result.state;
    });
    return fired;
  }
  assert.deepEqual(predictions("current"), [[], [], [], ["tight"], [], [], ["wide"], [], ["limit"]]);
  // Legacy snapshots hold only the marks.
  const fired = predictions("legacy");
  // 1 % below 104 is 102.96; 1 % and 10 % below 120 are 118.8 and 108
  assert.deepEqual(fired, [[], [], [], ["tight"], [], [], ["tight", "wide"], ["tight", "wide"], ["tight", "wide", "limit"]]);
});
