import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyState, tick } from "../src/keeper.js";
import type { Order } from "../src/orders.js";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const OTHER_MINT = "So11111111111111111111111111111111111111112";

function order(id: string, overrides: Partial<Order> = {}): Order {
  return {
    id,
    mint: MINT,
    side: "buy",
    sizeLamports: 1_000_000n,
    trigger: { kind: "immediate" },
    settings: { slippageBps: 300, priorityLamports: 1_000n },
    createdAt: 1_000,
    status: "open",
    ...overrides,
  };
}

test("a tick fires immediate orders and counts the rest as waiting", async (t) => {
  const result = tick(
    [order("a"), order("b", { trigger: { kind: "time", at: 5_000 } })],
    { mint: MINT, now: 1_100 },
    emptyState(),
  );
  assert.equal(result.fired.length, 1);
  assert.equal(result.fired[0]?.order.id, "a");
  assert.equal(result.waiting, 1);
  assert.deepEqual(result.refused, []);

  const settings = { slippageBps: 100, priorityLamports: 0n, maxPriceAgeSeconds: 60 };
  const fresh = { now: 1_100, price: 1, priceSlot: 7, priceObservedAt: 1_090 };
  // one order of every kind, each of which fires or expires when the input is for its own mint
  const everyKind = (): Order[] => [
    order("stop-loss", { side: "sell", trigger: { kind: "price", op: "below", price: 5 }, settings }),
    order("limit", { trigger: { kind: "price", op: "above", price: 0.5 }, settings }),
    order("now"),
    order("timed", { trigger: { kind: "time", at: 1_050 } }),
    order("graduation", { trigger: { kind: "event", event: "graduation" } }),
    order("lapsed", { expiresAt: 1_050 }),
    order("trail", { side: "sell", positionId: "p-1", trailing: { distanceBps: 500 }, settings }),
  ];
  const carried = { trailing: { trail: { highWater: 100, distanceBps: 500 } } };
  const lastEvent = { kind: "graduation" as const, at: 1_080 };

  await t.test("CLAUDE-execution-003: the same mint fires, expires and trails as before", () => {
    const own = tick(everyKind(), { mint: MINT, ...fresh, lastEvent }, carried);
    assert.deepEqual(own.fired.map((f) => f.order.id).sort(), ["graduation", "limit", "now", "stop-loss", "timed", "trail"]);
    assert.deepEqual(own.expired.map((e) => e.order.id), ["lapsed"]);
    assert.deepEqual(own.refused, []);
    assert.equal(own.waiting, 0);
  });

  await t.test("CLAUDE-execution-003: another mint's input fires nothing and changes nothing", () => {
    const orders = everyKind();
    const before = structuredClone(orders);
    const foreign = tick(orders, { mint: OTHER_MINT, ...fresh, lastEvent }, carried);
    assert.deepEqual(foreign.fired, []);
    assert.deepEqual(foreign.expired, []);
    assert.equal(foreign.waiting, 0);
    assert.deepEqual(foreign.state, carried, "the high-water mark must not move on another mint's price");
    assert.deepEqual(foreign.refused.map((r) => r.order.id).sort(), before.map((o) => o.id).sort());
    for (const refusal of foreign.refused) {
      assert.deepEqual(refusal.evaluation, {
        decision: "refuse",
        reason: "market input is for mint " + OTHER_MINT + ", not this order's mint",
      });
    }
    assert.deepEqual(orders, before, "refused orders stay open and untouched");
  });

  await t.test("CLAUDE-execution-003: one tick decides only the orders of the input's mint", () => {
    const mixed = tick(
      [order("mine"), order("theirs", { mint: OTHER_MINT }), order("theirs-lapsed", { mint: OTHER_MINT, expiresAt: 1_050 })],
      { mint: MINT, now: 1_100 },
      emptyState(),
    );
    assert.deepEqual(mixed.fired.map((f) => f.order.id), ["mine"]);
    assert.deepEqual(mixed.expired, []);
    assert.deepEqual(mixed.refused.map((r) => r.order.id), ["theirs", "theirs-lapsed"]);
  });

  await t.test("CLAUDE-execution-003: an input that names no mint is refused for every order", () => {
    // untyped callers (scripts, stored JSON) can still hand over an input with no usable mint
    for (const mint of [undefined, "", 7, null]) {
      const unbound = tick(everyKind(), { ...fresh, lastEvent, mint } as never, carried);
      assert.deepEqual(unbound.fired, []);
      assert.deepEqual(unbound.expired, []);
      assert.equal(unbound.refused.length, 7);
      assert.equal(unbound.refused[0]?.evaluation.reason, "market input names no mint");
      assert.deepEqual(unbound.state, carried);
    }
    const emptyOnBoth = tick([order("blank", { mint: "" })], { mint: "", now: 1_100 }, emptyState());
    assert.deepEqual(emptyOnBoth.fired, []);
    assert.equal(emptyOnBoth.refused.length, 1);
  });
});

test("fired orders are reported in creation order, then by id", () => {
  const result = tick(
    [order("c", { createdAt: 2_000 }), order("b", { createdAt: 1_000 }), order("a", { createdAt: 1_000 })],
    { mint: MINT, now: 3_000 },
    emptyState(),
  );
  assert.deepEqual(result.fired.map((f) => f.order.id), ["a", "b", "c"]);
});

test("expired orders are reported separately from fires", () => {
  const result = tick([order("old", { expiresAt: 1_050 })], { mint: MINT, now: 1_100 }, emptyState());
  assert.equal(result.fired.length, 0);
  assert.equal(result.expired.length, 1);
  assert.equal(result.expired[0]?.order.id, "old");
});

test("closed orders are skipped entirely", () => {
  const result = tick([order("done", { status: "fired" })], { mint: MINT, now: 1_100 }, emptyState());
  assert.equal(result.fired.length, 0);
  assert.equal(result.waiting, 0);
});

test("a trailing stop carries its high-water mark across ticks", async (t) => {
  const stop = order("t", { side: "sell", positionId: "p-1", trailing: { distanceBps: 1_000 } });

  const first = tick([stop], { mint: MINT, now: 1_100, price: 10 }, emptyState());
  assert.equal(first.fired.length, 0);
  assert.equal(first.state.trailing["t"]?.highWater, 10);

  const second = tick([stop], { mint: MINT, now: 1_200, price: 12 }, first.state);
  assert.equal(second.state.trailing["t"]?.highWater, 12);
  assert.equal(second.fired.length, 0);

  const third = tick([stop], { mint: MINT, now: 1_300, price: 10.7 }, second.state);
  assert.equal(third.fired.length, 1);
  assert.match(third.fired[0]?.evaluation.reason ?? "", /trailing stop/);

  const invalidDistances = [NaN, Infinity, -Infinity, 0, -500, 0.5, 10_001, undefined];
  const withDistance = (distanceBps: number | undefined): Order =>
    order("t", { side: "sell", positionId: "p-1", trailing: { distanceBps: distanceBps as number } });

  await t.test("an invalid trailing distance is refused, not evaluated or counted as waiting", () => {
    for (const distanceBps of invalidDistances) {
      // no state yet: nothing is started for a stop that never had a valid distance
      const fresh = tick([withDistance(distanceBps)], { mint: MINT, now: 1_100, price: 10 }, emptyState());
      assert.deepEqual(fresh.fired, [], "distance " + String(distanceBps));
      assert.equal(fresh.waiting, 0);
      assert.deepEqual(fresh.state, emptyState());
      assert.deepEqual(fresh.refused.map((r) => [r.order.id, r.evaluation]), [
        ["t", { decision: "refuse", reason: "invalid trailing distance " + String(distanceBps) + " bps" }],
      ]);
      // a running stop: a price far below the mark still fires nothing, and is still refused
      const crashed = tick([withDistance(distanceBps)], { mint: MINT, now: 1_400, price: 1 }, second.state);
      assert.deepEqual(crashed.fired, []);
      assert.equal(crashed.refused.length, 1);
      assert.deepEqual(crashed.state, second.state);
    }
  });

  await t.test("a refused stop keeps its high-water mark rising, so a repaired distance sees the true peak", () => {
    const peak = tick([withDistance(0)], { mint: MINT, now: 1_400, price: 20 }, second.state);
    assert.deepEqual(peak.fired, []);
    assert.equal(peak.refused.length, 1);
    assert.deepEqual(peak.state.trailing["t"], { highWater: 20, distanceBps: 1_000 });
    // without a usable price the mark stays where it was
    const settings = { slippageBps: 300, priorityLamports: 1_000n, maxPriceAgeSeconds: 10 };
    const stale = tick([{ ...withDistance(0), settings }], { mint: MINT, now: 1_500, price: 30, priceSlot: 1, priceObservedAt: 1_000 }, peak.state);
    assert.deepEqual(stale.state, peak.state);
    assert.equal(stale.refused.length, 1);
    // corrupt carried state is preserved exactly, as evaluateTrailing preserves it (AUD-046)
    for (const highWater of [NaN, 0, -1, Infinity]) {
      const corrupt = { trailing: { t: { highWater, distanceBps: 1_000 } } };
      assert.deepEqual(tick([withDistance(0)], { mint: MINT, now: 1_400, price: 20 }, corrupt).state, corrupt);
    }
    // repaired: 18.5 is more than 5% under the peak of 20 seen while refused, so the stop fires
    const repaired = tick([withDistance(500)], { mint: MINT, now: 1_600, price: 18.5 }, peak.state);
    assert.equal(repaired.fired.length, 1);
    assert.deepEqual(repaired.refused, []);
  });

  await t.test("expiry still wins over an invalid trailing distance", () => {
    const lapsed = tick([{ ...withDistance(0), expiresAt: 1_050 }], { mint: MINT, now: 1_100, price: 10 }, second.state);
    assert.equal(lapsed.expired.length, 1);
    assert.deepEqual(lapsed.refused, []);
    assert.deepEqual(lapsed.state, second.state);
  });
});

test("a trailing stop without a price waits rather than firing", () => {
  const stop = order("t", { trailing: { distanceBps: 1_000 } });
  const result = tick([stop], { mint: MINT, now: 1_100 }, emptyState());
  assert.equal(result.fired.length, 0);
  assert.equal(result.waiting, 1);
  assert.equal(result.state.trailing["t"], undefined);
});

test("a trailing order does not also fire its base trigger", () => {
  // an immediate sell with a trailing stop must not execute on the first tick
  const stop = order("t", { side: "sell", positionId: "p-1", trailing: { distanceBps: 1_000 } });
  const result = tick([stop], { mint: MINT, now: 1_100, price: 10 }, emptyState());
  assert.equal(result.fired.length, 0);
  assert.equal(result.waiting, 1);
});

test("the state object is not mutated in place", () => {
  const stop = order("t", { trailing: { distanceBps: 500 } });
  const initial = emptyState();
  tick([stop], { mint: MINT, now: 1_100, price: 8 }, initial);
  assert.deepEqual(initial.trailing, {});
});

test("a tick with no orders is a no-op that preserves state", () => {
  const state = { trailing: { x: { highWater: 5, distanceBps: 100 } } };
  const result = tick([], { mint: MINT, now: 1_100 }, state);
  assert.deepEqual(result.state, state);
  assert.equal(result.waiting, 0);
});

test("AUD-045: expiry wins before trailing price and state updates", () => {
  const stop = order("t", { expiresAt: 1050, trailing: { distanceBps: 100 } });
  for (const price of [undefined, 1]) {
    const result = tick([stop], { mint: MINT, now: 1100, price }, emptyState());
    assert.equal(result.expired.length, 1);
    assert.equal(result.fired.length, 0);
    assert.deepEqual(result.state, emptyState());
  }
});

test("AUD-047: explicit price age bounds apply before firing or changing trailing state", () => {
  const settings = { slippageBps: 0, priorityLamports: 0n, maxPriceAgeSeconds: 10 };
  const limit = order("limit", { trigger: { kind: "price", op: "above", price: 1 }, settings });
  const trailing = order("trail", { trailing: { distanceBps: 100 }, settings });
  for (const priceObservedAt of [undefined, 89, 101]) {
    const result = tick([limit, trailing], { mint: MINT, now: 100, price: 2, priceSlot: 3, priceObservedAt }, emptyState());
    assert.equal(result.waiting, 2);
    assert.deepEqual(result.state, emptyState());
  }
  const recovered = tick([limit, trailing], { mint: MINT, now: 100, price: 2, priceSlot: 3, priceObservedAt: 90 }, emptyState());
  assert.equal(recovered.fired[0]?.order.id, "limit");
  assert.equal(recovered.state.trailing.trail?.highWater, 2);
});
