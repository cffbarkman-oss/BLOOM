import assert from "node:assert/strict";
import { test } from "node:test";
import {
  OrderError, emptyState, evaluate, evaluateTrailing, tick, usablePrice, validateOrder,
  type KeeperState, type Market, type Order, type TrailingState, type Trigger,
} from "../src/index.js";

const mint = "synthetic-token";
const quote = { quoteMint: "synthetic-quote", venue: "synthetic-venue", pool: "synthetic-pool" };
const settings = { slippageBps: 0, priorityLamports: 0n, maxPriceAgeSeconds: 5 };
const invalidPrices = [NaN, Infinity, -Infinity, 0, -1];

function order(overrides: Partial<Order> = {}): Order {
  return {
    id: "below", mint, quote: { ...quote }, side: "sell", sizeLamports: 1n,
    trigger: { kind: "price", op: "below", price: 9_500 },
    settings: { ...settings }, createdAt: 10, status: "open", ...overrides,
  };
}

function stop(id: string, distanceBps: number): Order {
  return order({ id, trigger: { kind: "immediate" }, trailing: { distanceBps } });
}

function market(price: number, now: number): Market {
  return { mint, ...quote, price, priceObservedAt: now, priceSlot: now, now };
}

function checkedTick(orders: Order[], input: Market, state: KeeperState) {
  const before = structuredClone({ orders, input, state });
  const result = tick(orders, input, state);
  assert.deepEqual({ orders, input, state }, before);
  return result;
}

test("unusable prices hold both price directions and a running stop", () => {
  const trail = stop("trail", 500);
  const above = order({ id: "above", trigger: { kind: "price", op: "above", price: 9_500 } });
  const orders = [order(), above, trail];
  const running = checkedTick([trail], market(10_000, 14), emptyState()).state;
  const atLimit = { ...market(9_500, 20), priceObservedAt: 15 };
  for (const candidate of orders) {
    assert.equal(usablePrice(candidate, atLimit), true);
    assert.equal(evaluate(candidate, atLimit).decision, "fire");
  }
  assert.deepEqual(checkedTick(orders, atLimit, running).fired.map(({ order }) => order.id), ["above", "below", "trail"]);

  const cases = [
    ...[undefined, ...invalidPrices].map(price => [{ ...atLimit, price }, "no-price"] as const),
    [{ ...atLimit, priceObservedAt: 14 }, "stale-price"],
    [{ ...atLimit, priceObservedAt: undefined }, "price-age-unknown"],
    [{ ...atLimit, priceObservedAt: 21 }, "price-age-unknown"],
    [{ ...atLimit, priceSlot: undefined }, "price-age-unknown"],
  ] as const;
  for (const [input, expected] of cases) {
    for (const candidate of orders) {
      const label = `${candidate.id} price=${input.price} observed=${input.priceObservedAt} slot=${input.priceSlot}`;
      assert.equal(usablePrice(candidate, input), false, label);
      const result = evaluate(candidate, input);
      assert.equal(result.decision, "wait", label);
      assert.equal(result.state, expected, label);
    }
    const result = checkedTick(orders, input, running);
    assert.deepEqual(result.waiting.map(({ order, evaluation }) => [order.id, evaluation.state]), [
      ["above", expected], ["below", expected], ["trail", expected],
    ]);
    assert.deepEqual([result.fired, result.expired, result.refused], [[], [], []]);
    assert.deepEqual(result.state, running);
  }
});

test("a bad clock or foreign pool refuses even a crossed price", () => {
  const crossed = market(9_499, 20);
  for (const [input, reason] of [
    [{ ...crossed, now: NaN }, "market input has no valid clock"],
    [{ ...crossed, pool: "other" }, "price pool is other, not this order's pool synthetic-pool"],
  ] as const) {
    const candidate = order();
    assert.equal(usablePrice(candidate, input), false);
    assert.deepEqual(evaluate(candidate, input), { decision: "refuse", reason });
  }
});

test("closed status precedes expiry and all four satisfied triggers", () => {
  const due: Market = { ...market(9_500, 20), lastEvent: { kind: "migration", at: 20 } };
  const late = { ...due, now: 21 };
  const triggers: Trigger[] = [
    { kind: "immediate" }, { kind: "price", op: "below", price: 9_500 },
    { kind: "event", event: "migration" }, { kind: "time", at: 20 },
  ];
  for (const trigger of triggers) {
    const open = order({ trigger, expiresAt: 20 });
    assert.equal(evaluate(open, due).decision, "fire", trigger.kind);
    assert.deepEqual(evaluate(open, late), { decision: "expire", reason: "expired at 20" }, trigger.kind);
    for (const status of ["cancelled", "expired", "fired"] as const) {
      const closed = { ...open, status };
      for (const input of [due, late, { ...late, now: NaN }]) {
        const label = `${trigger.kind} ${status} at ${input.now}`;
        assert.deepEqual(evaluate(closed, input), { decision: "cancelled", reason: `order is ${status}` }, label);
        assert.deepEqual(tick([closed], input, emptyState()), {
          fired: [], expired: [], refused: [], waiting: [], state: emptyState(),
        }, label);
      }
    }
  }
});

test("trailing peaks survive dips and fire at the exact drawdown", () => {
  let state: TrailingState = { highWater: 10_000, distanceBps: 37 };
  // At 20,000 a 37 bps drawdown equals exactly 74 units.
  for (const [price, highWater, fire] of [
    [10_001, 10_001, false], [10_002, 10_002, false], [9_990, 10_002, false],
    [10_002, 10_002, false], [20_000, 20_000, false],
    [19_927, 20_000, false], [19_926, 20_000, true], [19_925, 20_000, true],
  ] as const) {
    const before = { ...state };
    const result = evaluateTrailing(Object.freeze(state), price);
    assert.deepEqual(state, before);
    assert.deepEqual(result, { updated: { highWater, distanceBps: 37 }, fire }, `price ${price}`);
    state = result.updated;
  }
});

test("distinct stops retain independent peaks across identical ticks after a fire", () => {
  const early = stop("early", 500);
  const late = { ...stop("late", 400), createdAt: 21, settings: { ...settings, maxPriceAgeSeconds: 0 } };
  const batch = [late, early];
  const first = checkedTick([early], market(10_000, 20), emptyState());
  const earlyMark = { mint, quote, highWater: 10_000, distanceBps: 500 };
  const lateMark = { mint, quote, highWater: 9_700, distanceBps: 400 };
  assert.deepEqual(first.waiting.map(({ order }) => order.id), ["early"]);
  assert.deepEqual(first.fired, []);
  assert.deepEqual(first.state.trailing, { early: earlyMark });
  const joined = checkedTick(batch, market(9_600, 21), first.state);
  assert.deepEqual(joined.state.trailing, { early: earlyMark, late: { ...lateMark, highWater: 9_600 } });
  const raised = checkedTick(batch, market(9_700, 22), joined.state);
  assert.deepEqual(raised.state.trailing, { early: earlyMark, late: lateMark });
  for (const result of [joined, raised]) {
    assert.deepEqual(result.waiting.map(({ order }) => order.id), ["early", "late"]);
    assert.deepEqual([result.fired, result.expired, result.refused], [[], [], []]);
  }

  // Only the late stop would raise its peak. Its age limit forbids it.
  const aged = checkedTick(batch, { ...market(9_800, 23), priceObservedAt: 22 }, raised.state);
  assert.deepEqual(aged.waiting.map(({ order, evaluation }) => [order.id, evaluation.state]), [
    ["early", "not-met"], ["late", "stale-price"],
  ]);
  assert.deepEqual([aged.fired, aged.expired, aged.refused], [[], [], []]);
  assert.deepEqual(aged.state, raised.state);

  const crossing = market(9_500, 24);
  const hit = checkedTick(batch, crossing, aged.state);
  assert.deepEqual(hit.fired.map(({ order }) => order.id), ["early"]);
  assert.deepEqual(hit.state, { ...raised.state, terminal: { early: { mint, status: "fired" } } });
  // The caller persists fired status.
  const persisted: Order[] = [late, { ...hit.fired[0].order, status: "fired" }];
  const replay = checkedTick(persisted, crossing, hit.state);
  for (const result of [hit, replay]) {
    assert.deepEqual(result.waiting.map(({ order, evaluation }) => [order.id, evaluation.state]), [["late", "not-met"]]);
    assert.deepEqual([result.expired, result.refused], [[], []]);
  }
  assert.deepEqual(replay.fired, []);
  assert.deepEqual(replay.state.trailing, { late: lateMark });
  assert.deepEqual(checkedTick(persisted, crossing, hit.state), replay);
  assert.deepEqual(checkedTick(persisted, crossing, replay.state), replay);
  const secondHit = checkedTick(persisted, market(9_312, 25), replay.state);
  assert.deepEqual(secondHit.fired.map(({ order }) => order.id), ["late"]);
  assert.deepEqual([secondHit.waiting, secondHit.expired, secondHit.refused], [[], [], []]);
});

function orderError(message: string) {
  return (error: unknown) => error instanceof OrderError && error.message === message;
}

test("creation and keeper validation agree on malformed fields", () => {
  for (const boundary of ["creation", "keeper"] as const) {
    function rejects(change: Partial<Order>, message: string, value: unknown) {
      assert.throws(() => validateOrder(order(change), boundary), orderError(message), `${boundary}: ${message} (${value})`);
    }
    for (const side of ["", "Sell", "hold", null]) {
      rejects({ side: side as Order["side"] }, "an order side must be buy or sell", side);
    }
    for (const op of ["above", "below"] as const) {
      for (const price of [...invalidPrices, "9500", undefined]) {
        const trigger: Trigger = { kind: "price", op, price: price as number };
        rejects({ trigger }, "a price trigger needs a positive price", price);
      }
    }
    const badOp = { kind: "price", op: "Below", price: 9_500 };
    rejects({ trigger: badOp as Trigger }, "a price trigger must say above or below", badOp.op);
    for (const value of [NaN, Infinity, -Infinity, -1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
      rejects({ trigger: { kind: "time", at: value } }, "a time trigger needs a finite timestamp", value);
      rejects({ settings: { ...settings, maxPriceAgeSeconds: value } }, "invalid maximum price age", value);
      rejects({ settings: { ...settings, slippageBps: value } }, "slippage must be within 0..10000 bps", value);
      rejects({ createdAt: value }, "invalid order lifetime", value);
      rejects({ expiresAt: value }, "invalid order lifetime", value);
    }
    const limits = { ...settings, maxPriceAgeSeconds: 0, slippageBps: 10_000 };
    assert.doesNotThrow(() => validateOrder(order({ side: "buy", settings: limits }), boundary));
    assert.doesNotThrow(() => validateOrder(order(), boundary));
  }
});

test("creation rejects invalid trailing distances and the keeper reports them", () => {
  for (const distance of [...invalidPrices, 0.5, 10_001]) {
    const invalid = stop("damaged", distance);
    assert.throws(() => validateOrder(invalid, "creation"), orderError("invalid trailing distance"));
    assert.doesNotThrow(() => validateOrder(invalid, "keeper"));
    const evaluation = { decision: "refuse", reason: `invalid trailing distance ${distance} bps` };
    assert.deepEqual(checkedTick([invalid], market(9_500, 20), emptyState()), {
      fired: [], expired: [], waiting: [], refused: [{ order: invalid, evaluation }], state: emptyState(),
    });
  }
});
