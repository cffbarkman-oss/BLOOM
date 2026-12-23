import assert from "node:assert/strict";
import { test } from "node:test";
import {
  OrderError, emptyState, evaluate, evaluateTrailing, tick, usablePrice, validateOrder,
  type Evaluation, type Market, type Order, type TickResult,
} from "../src/index.js";

const mint = "synthetic-token";
const quote = { quoteMint: "synthetic-quote", venue: "synthetic-venue", pool: "synthetic-pool" };
const settings = { slippageBps: 0, priorityLamports: 0n, maxPriceAgeSeconds: 5 };

function order(overrides: Partial<Order> = {}): Order {
  return {
    id: "stop", mint, quote: { ...quote }, side: "sell", sizeLamports: 1n,
    settings: { ...settings }, createdAt: 10, status: "open",
    trigger: { kind: "price", op: "below", price: 66 },
    ...overrides,
  };
}

function trailing(distanceBps = 3_400): Order {
  return order({ id: "trail", trigger: { kind: "immediate" }, trailing: { distanceBps } });
}

function market(price: number, now = 20): Market {
  return { mint, ...quote, price, now, priceSlot: now, priceObservedAt: now };
}

function assertWait(order: Order, input: Market, state: Extract<Evaluation, { decision: "wait" }>["state"]) {
  const result = evaluate(order, input);
  assert.equal(result.decision, "wait");
  assert.equal(result.state, state);
}

test("a 3400 bps stop from 100 fires at 66 and waits at 66.01", () => {
  const state = Object.freeze({ highWater: 100, distanceBps: 3_400 });
  assert.deepEqual(evaluateTrailing(state, 66.01), { updated: state, fire: false });
  assert.deepEqual(evaluateTrailing(state, 66), { updated: state, fire: true });
});

test("distances from 1 to 9999 bps respect exact cent boundaries", () => {
  for (const highWater of [100, 1_000, 10_000]) {
    // Each peak gives an integral number of cents per basis point.
    const centsPerBps = highWater / 100;
    for (let distanceBps = 1; distanceBps < 10_000; distanceBps++) {
      const stopCents = highWater * 100 - distanceBps * centsPerBps;
      const state = { highWater, distanceBps };
      const label = `peak ${highWater}, distance ${distanceBps} bps`;
      assert.equal(evaluateTrailing(state, stopCents / 100).fire, true, label + " at stop");
      assert.equal(evaluateTrailing(state, (stopCents + 1) / 100).fire, false, label + " above stop");
    }
  }
});

test("validateOrder rejects nonpositive and nonfinite price thresholds", () => {
  for (const price of [0, -1, NaN, Infinity, -Infinity]) {
    const invalid = order({ trigger: { kind: "price", op: "above", price } });
    assert.throws(() => validateOrder(invalid), OrderError);
    assert.equal(evaluate(invalid, market(66)).decision, "refuse");
  }
});

test("only positive bigint quantities survive creation and keeper validation", () => {
  for (const size of [0n, -1n, 1, 0.5, NaN, Infinity, "1"]) {
    const invalid = order({ sizeLamports: size as bigint });
    assert.throws(() => validateOrder(invalid), OrderError);
    assert.equal(evaluate(invalid, market(66)).decision, "refuse");
  }
  assert.doesNotThrow(() => validateOrder(order({ sizeLamports: 1n })));
});

test("basis point bounds distinguish slippage from trailing distance", () => {
  for (const slippageBps of [-1, 0.5, 10_001, NaN, Infinity]) {
    assert.throws(() => validateOrder(order({ settings: { ...settings, slippageBps } })), OrderError);
  }
  assert.doesNotThrow(() => validateOrder(order({ settings: { ...settings, slippageBps: 10_000 } })));
  for (const distance of [0, -1, 1.5, 10_001, NaN, Infinity]) {
    assert.throws(() => validateOrder(trailing(distance)), OrderError);
  }
  for (const distance of [1, 10_000]) assert.doesNotThrow(() => validateOrder(trailing(distance)));
  assert.throws(() => validateOrder({ ...trailing(), side: "buy" }), OrderError);
});

test("unusable prices cannot cross a trigger", () => {
  const stop = order();
  for (const price of [undefined, 0, -1, NaN, Infinity, -Infinity]) {
    const input = { ...market(66), price };
    assert.equal(usablePrice(stop, input), false);
    assertWait(stop, input, "no-price");
  }
});

test("price age is inclusive and missing evidence never passes", () => {
  const stop = order();
  const atLimit = { ...market(66), priceObservedAt: 15 };
  assert.equal(usablePrice(stop, atLimit), true);
  assert.equal(evaluate(stop, atLimit).decision, "fire");
  const stale = { ...atLimit, priceObservedAt: 14 };
  assert.equal(usablePrice(stop, stale), false);
  assertWait(stop, stale, "stale-price");
  for (const invalid of [
    { priceObservedAt: undefined }, { priceObservedAt: 21 }, { priceObservedAt: NaN },
    { priceSlot: undefined }, { priceSlot: -1 }, { priceSlot: Number.MAX_SAFE_INTEGER + 1 },
  ]) {
    const input = { ...atLimit, ...invalid };
    assert.equal(usablePrice(stop, input), false);
    assertWait(stop, input, "price-age-unknown");
  }
});

test("a malformed age limit admits no price", () => {
  for (const maxPriceAgeSeconds of [undefined, -1, 0.5, NaN, Infinity]) {
    const invalid = order({ settings: { ...settings, maxPriceAgeSeconds } });
    assert.throws(() => validateOrder(invalid), OrderError);
    assert.equal(usablePrice(invalid, market(66)), false);
    assert.equal(evaluate(invalid, market(66)).decision, "refuse");
  }
});

test("a crossing from another mint or quote is refused", () => {
  const stop = order();
  for (const field of ["mint", "quoteMint", "venue", "pool"]) {
    for (const value of ["", "other"]) {
      const input = { ...market(65), [field]: value };
      assert.equal(usablePrice(stop, input), false, field);
      assert.equal(evaluate(stop, input).decision, "refuse", field);
    }
  }
});

test("buy limits and sell stops wait above the threshold", () => {
  for (const side of ["buy", "sell"] as const) {
    const below = order({ side });
    assertWait(below, market(66.01), "not-met");
    assert.equal(evaluate(below, market(66)).decision, "fire");
    assert.equal(evaluate(below, market(65.99)).decision, "fire");
  }
});

test("sell limits and buy stops wait below the threshold", () => {
  for (const side of ["sell", "buy"] as const) {
    const above = order({ side, trigger: { kind: "price", op: "above", price: 66 } });
    assertWait(above, market(65.99), "not-met");
    assert.equal(evaluate(above, market(66)).decision, "fire");
    assert.equal(evaluate(above, market(66.01)).decision, "fire");
  }
});

test("drawdowns never lower the peak or move the stop backwards", () => {
  let state = { highWater: 80, distanceBps: 3_400 };
  for (const [price, highWater, fire] of [
    [90, 90, false], [75, 90, false], [100, 100, false], [100, 100, false],
    [66.01, 100, false], [66, 100, true], [65.99, 100, true],
  ] as const) {
    const result = evaluateTrailing(Object.freeze(state), price);
    assert.deepEqual(result, { updated: { highWater, distanceBps: 3_400 }, fire });
    state = result.updated;
  }
});

test("a full drawdown requires zero and cannot fire on positive prices", () => {
  const state = { highWater: 100, distanceBps: 10_000 };
  assert.deepEqual(evaluateTrailing(state, 0.01), { updated: state, fire: false });
  assert.deepEqual(evaluateTrailing(state, 101), { updated: { ...state, highWater: 101 }, fire: false });
});

test("bad prices and damaged trailing state never fire or advance", () => {
  const valid = Object.freeze({ highWater: 100, distanceBps: 3_400 });
  for (const value of [0, -1, NaN, Infinity, -Infinity]) {
    assert.deepEqual(evaluateTrailing(valid, value), { updated: valid, fire: false });
    const damaged = Object.freeze({ ...valid, highWater: value });
    assert.deepEqual(evaluateTrailing(damaged, 66), { updated: damaged, fire: false });
  }
  for (const distanceBps of [0, -1, 0.5, 10_001, NaN, Infinity]) {
    const damaged = Object.freeze({ ...valid, distanceBps });
    for (const price of [1, 101]) {
      assert.deepEqual(evaluateTrailing(damaged, price), { updated: damaged, fire: false });
    }
  }
});

test("tick sorts simultaneous fires by creation time then id", () => {
  const batch = [
    order({ id: "b" }), order({ id: "z", createdAt: 9 }), order({ id: "a" }),
    order({ id: "expired", expiresAt: 19 }), order({ id: "foreign", mint: "other" }), trailing(),
  ];
  const before = structuredClone(batch);
  const initial = emptyState();
  const result = tick(batch, market(66), initial);
  assert.deepEqual(batch, before);
  assert.deepEqual(initial, { trailing: {} });
  assert.deepEqual(tick([...batch].reverse(), market(66), emptyState()), result);
  assert.deepEqual(result.fired.map(({ order }) => order.id), ["z", "a", "b"]);
  assert.deepEqual(result.expired.map(({ order }) => order.id), ["expired"]);
  assert.deepEqual(result.refused.map(({ order }) => order.id), ["foreign"]);
  assert.deepEqual(result.waiting.map(({ order }) => order.id), ["trail"]);
});

test("unusable ticks neither seed nor raise nor trigger a trailing stop", () => {
  const stop = trailing();
  const started = tick([stop], market(100), emptyState()).state;
  assert.equal(started.trailing.trail.highWater, 100);
  for (const state of [emptyState(), started]) {
    const before = structuredClone(state);
    for (const price of [1, 200]) {
      const stale = tick([stop], { ...market(price, 26), priceObservedAt: 20 }, state);
      assert.deepEqual(stale.waiting.map(({ evaluation }) => evaluation.state), ["stale-price"]);
      assert.deepEqual(stale.fired, []);
      assert.deepEqual(stale.state, before);
      const foreign = tick([stop], { ...market(price, 26), pool: "other" }, state);
      assert.deepEqual(foreign.refused.map(({ evaluation }) => evaluation.decision), ["refuse"]);
      assert.deepEqual(foreign.fired, []);
      assert.deepEqual(foreign.state, before);
    }
    assert.deepEqual(state, before);
  }
});

test("replaying a tick sequence reproduces every transition through the exact stop", () => {
  function replay(): TickResult[] {
    const stop = trailing();
    const results: TickResult[] = [];
    let state = emptyState();
    for (const [step, price] of [80, 100, 90, 66.01, 66].entries()) {
      const result = tick([stop], market(price, 20 + step), state);
      results.push(result);
      state = result.state;
    }
    return results;
  }

  const results = replay();
  assert.deepEqual(replay(), results);
  assert.deepEqual(results.map(result => result.state), [80, 100, 100, 100, 100].map(highWater => ({
    trailing: { trail: { highWater, distanceBps: 3_400, mint, quote } },
  })));
  assert.deepEqual(results.map(result => result.fired.map(({ order }) => order.id)), [[], [], [], [], ["trail"]]);
  assert.deepEqual(results.map(result => result.waiting.map(({ evaluation }) => evaluation.state)),
    [["not-met"], ["not-met"], ["not-met"], ["not-met"], []]);
  for (const result of results) {
    assert.deepEqual(result.refused, []);
    assert.deepEqual(result.expired, []);
  }
});

test("fired and cancelled orders drop their marks once and stay closed", () => {
  const stop = trailing();
  const cancelled = { ...trailing(), id: "cancelled" };
  const running = tick([stop, cancelled], market(100), emptyState());
  assert.deepEqual(Object.keys(running.state.trailing).sort(), ["cancelled", "trail"]);
  const closed = { ...cancelled, status: "cancelled" as const };
  const hit = tick([stop, closed], market(66, 21), running.state);
  assert.deepEqual(hit.fired.map(({ order }) => order.id), ["trail"]);
  assert.deepEqual(Object.keys(hit.state.trailing), ["trail"]);

  // The caller persists the status after a fire.
  const orders = [{ ...stop, status: "fired" as const }, closed];
  const next = tick(orders, market(60, 22), hit.state);
  assert.deepEqual(next, { fired: [], expired: [], refused: [], waiting: [], state: emptyState() });
  assert.deepEqual(tick(orders, market(60, 22), next.state), next);
});
