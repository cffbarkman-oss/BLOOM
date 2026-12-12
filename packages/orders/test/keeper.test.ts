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

  await t.test("research-02 F5: a migration order waits while the market source cannot observe migration", () => {
    // packages/runner/src/market.ts builds every keeper input with migrationSupport "unsupported", so with
    // today's runner a migration order waits, even when a migration after its creation is in the input.
    const migration = order("migration", { trigger: { kind: "event", event: "migration" } });
    const lapsed = order("migration-lapsed", { trigger: { kind: "event", event: "migration" }, expiresAt: 1_050 });
    const observed = { mint: MINT, now: 1_100, lastEvent: { kind: "migration" as const, at: 1_080 } };
    const unsupported = { ...observed, migrationSupport: "unsupported" as const };
    const gated = tick([migration, lapsed], unsupported, emptyState());
    assert.deepEqual(gated.fired, []);
    assert.equal(gated.waiting, 1, "the migration order is counted as waiting");
    assert.deepEqual(gated.refused, [], "waiting on the gate is not a refusal");
    assert.deepEqual(gated.expired.map((e) => e.order.id), ["migration-lapsed"], "expiry is still decided first");
    // the gate holds on every tick, not only the first
    assert.deepEqual(tick([migration], { ...unsupported, now: 1_200 }, gated.state).fired, []);
    // the gate, not the event, holds it: the same input from a source that can observe migration fires it
    assert.deepEqual(tick([migration], observed, emptyState()).fired.map((f) => f.order.id), ["migration"]);
    // the gate is migration-only: a graduation order still fires on an "unsupported" input
    const graduation = order("graduation", { trigger: { kind: "event", event: "graduation" } });
    const graduated = tick([graduation], { ...unsupported, lastEvent: { kind: "graduation", at: 1_080 } }, emptyState());
    assert.deepEqual(graduated.fired.map((f) => f.order.id), ["graduation"]);
  });

  // Every order of everyKind() refused for one reason, with nothing else decided and no state moved.
  const allRefused = (result: ReturnType<typeof tick>, reason: RegExp, label: string): void => {
    assert.deepEqual(result.fired, [], label);
    assert.deepEqual(result.expired, [], label);
    assert.equal(result.waiting, 0, label);
    assert.deepEqual(result.state, carried, label + ": the high-water mark must not move");
    assert.deepEqual(result.refused.map((r) => r.order.id).sort(), everyKind().map((o) => o.id).sort(), label);
    for (const refusal of result.refused) {
      assert.equal(refusal.evaluation.decision, "refuse", label);
      assert.match(refusal.evaluation.reason, reason, label);
    }
  };

  await t.test("CLAUDE-execution-011: an input with no valid clock is refused for every order", () => {
    // with no `now` the lapsed order used to fire, because `undefined > expiresAt` is false
    for (const now of [undefined, null, NaN, Infinity, -1, 1_100.5, "1100", 2 ** 53]) {
      const orders = everyKind();
      const before = structuredClone(orders);
      const unclocked = tick(orders, { mint: MINT, ...fresh, lastEvent, now } as never, carried);
      allRefused(unclocked, /^market input has no valid clock$/, "now " + String(now));
      assert.deepEqual(orders, before, "refused orders stay open and untouched");
    }
    // an input that is no object at all is refused as one that names no mint
    for (const market of [undefined, null]) {
      allRefused(tick(everyKind(), market as never, carried), /^market input names no mint$/, String(market));
    }
  });

  await t.test("CLAUDE-execution-011: a last event with no valid time is refused for every order", () => {
    // an event with no `at` used to fire the graduation order
    for (const at of [undefined, null, NaN, Infinity, -1, 1_080.5, "1080"]) {
      const untimed = tick(everyKind(), { mint: MINT, ...fresh, lastEvent: { kind: "graduation", at } } as never, carried);
      allRefused(untimed, /^market input's last event has no valid time$/, "at " + String(at));
    }
    allRefused(tick(everyKind(), { mint: MINT, ...fresh, lastEvent: null } as never, carried),
      /^market input's last event has no valid time$/, "null event");
    // an event dated after the input's own clock has not happened yet
    allRefused(tick(everyKind(), { mint: MINT, ...fresh, lastEvent: { kind: "graduation", at: 1_101 } }, carried),
      /^market input's last event is dated after its clock$/, "future event");
  });

  await t.test("CLAUDE-execution-011: an order that cannot be read is refused and the rest of the tick is decided", () => {
    // "below 0.5" must wait at the price of 1. Any `op` but the exact string used to be read as "above" and
    // fired at once; an unknown kind, `trailing: null` or a missing id used to throw and lose the whole tick.
    const stop = { kind: "price", price: 0.5 };
    const unreadable: Array<[string, unknown]> = [
      ["invalid order: a price trigger must say above or below", order("op-case", { side: "sell", settings, trigger: { ...stop, op: "Below" } as never })],
      ["invalid order: a price trigger must say above or below", order("op-missing", { side: "sell", settings, trigger: stop as never })],
      ["invalid order: unknown trigger kind", order("kind-unknown", { trigger: { kind: "limit" } as never })],
      ["invalid order: a trailing stop must be an object when it is set", order("trailing-null", { side: "sell", settings, trailing: null as never })],
      ["invalid order: invalid order lifetime", order("no-created", { createdAt: undefined as never, trigger: { kind: "event", event: "graduation" } })],
      ["invalid order: invalid order lifetime", order("no-expiry-value", { expiresAt: NaN })],
      ["invalid order: an order needs settings", order("no-settings", { settings: undefined as never, trigger: { kind: "price", op: "above", price: 0.5 } })],
      ["invalid order: an order side must be buy or sell", order("no-side", { side: undefined as never })],
      ["invalid order: an order needs an id", { ...order("unnamed"), id: undefined }],
      // a status that is not one of the four strings used to be read as closed: skipped, in no list
      ["invalid order: an order status must be open, fired, cancelled or expired", order("status-missing", { status: undefined as never })],
      ["invalid order: an order status must be open, fired, cancelled or expired", order("status-null", { status: null as never })],
      ["invalid order: an order status must be open, fired, cancelled or expired", order("status-case", { status: "OPEN" as never })],
      // an entry with no fields has no status and no mint; the mint guard, which is first, refuses it
      ["market input is for mint " + MINT + ", not this order's mint", {}],
      ["market input is for mint " + MINT + ", not this order's mint", []],
      ["not an order", null],
      ["not an order", "o-1"],
    ];
    const result = tick([...unreadable.map(([, entry]) => entry as Order), ...everyKind()], { mint: MINT, ...fresh, lastEvent }, carried);
    // the well-formed orders are decided exactly as they are without the unreadable ones
    assert.deepEqual(result.fired.map((f) => f.order.id).sort(), ["graduation", "limit", "now", "stop-loss", "timed", "trail"]);
    assert.deepEqual(result.expired.map((e) => e.order.id), ["lapsed"]);
    assert.equal(result.waiting, 0);
    assert.deepEqual(Object.keys(result.state.trailing), ["trail"], "no trailing state is started for a refused order");
    assert.deepEqual(result.refused.map((r) => r.evaluation.reason).sort(), unreadable.map(([reason]) => reason).sort());
    for (const [reason, entry] of unreadable) {
      const refusal = result.refused.find((r) => r.order === entry);
      assert.deepEqual(refusal?.evaluation, { decision: "refuse", reason });
    }

    // A trailing stop is held to the same checks: with an unreadable base trigger it is refused, and a
    // new peak does not move its high-water mark.
    const unreadableTrail = order("trail", { side: "sell", settings, trailing: { distanceBps: 500 }, trigger: { kind: "limit" } as never });
    const peak = tick([unreadableTrail], { mint: MINT, ...fresh, price: 200 }, carried);
    assert.deepEqual(peak.refused.map((r) => r.evaluation.reason), ["invalid order: unknown trigger kind"]);
    assert.deepEqual(peak.fired, []);
    assert.deepEqual(peak.state, carried);
    // a trailing value that is an object with no usable distance is still reported by the keeper itself
    for (const trailing of [{}, []]) {
      const noDistance = tick([order("trail", { side: "sell", settings, trailing: trailing as never })], { mint: MINT, ...fresh }, carried);
      assert.deepEqual(noDistance.refused.map((r) => r.evaluation.reason), ["invalid trailing distance undefined bps"]);
      assert.deepEqual(noDistance.fired, []);
    }
  });

  await t.test("CLAUDE-execution-011: an order whose status cannot be read is refused and reported, never skipped", () => {
    // Only "fired", "cancelled" and "expired" are closed. Every order below fires or expires when it is
    // open; with any other status it used to be skipped: not fired, expired, refused or counted.
    for (const status of [undefined, null, "", "Open", "OPEN", " open", "Fired", 7, true, {}, [], ["open"]]) {
      const orders = everyKind().map((o) => ({ ...o, status: status as never }));
      const before = structuredClone(orders);
      const label = "status " + JSON.stringify(status);
      allRefused(tick(orders, { mint: MINT, ...fresh, lastEvent }, carried),
        /^invalid order: an order status must be open, fired, cancelled or expired$/, label);
      assert.deepEqual(orders, before, "refused orders are left untouched");
      // a new peak does not move the high-water mark of a stop whose status cannot be read
      allRefused(tick(orders, { mint: MINT, ...fresh, lastEvent, price: 200 }, carried),
        /^invalid order: an order status must be open, fired, cancelled or expired$/, label + " at a new peak");
      // the guards of the input are still first: another mint, no mint, no clock
      allRefused(tick(orders, { mint: OTHER_MINT, ...fresh, lastEvent }, carried), /^market input is for mint /, label);
      allRefused(tick(orders, { ...fresh, lastEvent } as never, carried), /^market input names no mint$/, label);
      allRefused(tick(orders, { mint: MINT, ...fresh, lastEvent, now: undefined } as never, carried),
        /^market input has no valid clock$/, label);
    }
    // an entry with no fields at all is reported as well, on every input
    for (const entry of [{}, []]) {
      const bare = tick([entry as never, order("live")], { mint: MINT, now: 1_100 }, emptyState());
      assert.deepEqual(bare.fired.map((f) => f.order.id), ["live"]);
      assert.equal(bare.refused.length, 1);
      assert.equal(bare.refused[0]?.order, entry);
      assert.equal(bare.refused[0]?.evaluation.decision, "refuse");
      const unbound = tick([entry as never], { now: 1_100 } as never, emptyState());
      assert.deepEqual(unbound.refused.map((r) => r.evaluation.reason), ["market input names no mint"]);
    }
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

  // research-02 F4: expired orders follow the same deterministic order as fires (creation time, then
  // id). The input order (q, z, m), the id order (m, q, z) and the reverse (q, m, z) all differ from it.
  const lapsed = tick(
    [
      order("q", { createdAt: 1_000, expiresAt: 1_050 }),
      order("z", { createdAt: 500, expiresAt: 1_050 }),
      order("m", { createdAt: 1_000, expiresAt: 1_050 }),
    ],
    { mint: MINT, now: 1_100 },
    emptyState(),
  );
  assert.deepEqual(lapsed.fired, []);
  assert.deepEqual(lapsed.expired.map((e) => e.order.id), ["z", "m", "q"], "expired by createdAt, then id");
});

test("closed orders are skipped entirely", async (t) => {
  const result = tick([order("done", { status: "fired" })], { mint: MINT, now: 1_100 }, emptyState());
  assert.equal(result.fired.length, 0);
  assert.equal(result.waiting, 0);

  // research-02 F4: tick() is pure and keeps no record of what it fired. The caller marks what fired "fired"
  // and what expired "expired"; that mark is the only thing that stops a second fire. The subtests below run
  // the whole tick -> fire -> mark -> tick loop for every trigger kind, the trailing stop included.
  const settings = { slippageBps: 100, priorityLamports: 0n, maxPriceAgeSeconds: 60 };
  const priced = (price: number, now: number) => ({ now, price, priceSlot: 7, priceObservedAt: now - 10 });
  const live = (): Order[] => [
    order("now"),
    order("limit", { trigger: { kind: "price", op: "above", price: 0.5 }, settings }),
    order("timed", { trigger: { kind: "time", at: 1_050 } }),
    order("graduation", { trigger: { kind: "event", event: "graduation" } }),
    order("trail", { side: "sell", positionId: "p-1", trailing: { distanceBps: 500 }, settings }),
    order("lapsed", { expiresAt: 1_050 }),
    order("later", { trigger: { kind: "time", at: 5_000 } }),
  ];
  const due = ["graduation", "limit", "now", "timed", "trail"];
  // price 1 is far under the carried mark of 100, so the trailing stop is due as well
  const market = { mint: MINT, ...priced(1, 1_100), lastEvent: { kind: "graduation" as const, at: 1_080 } };
  const carried = { trailing: { trail: { highWater: 100, distanceBps: 500 } } };
  const close = (orders: Order[], decided: Array<{ order: Order }>, status: Order["status"]): Order[] => {
    const ids = new Set(decided.map((d) => d.order.id));
    return orders.map((o) => (ids.has(o.id) ? { ...o, status } : o));
  };
  const first = tick(live(), market, carried);

  await t.test("research-02 F4: the first tick fires each due order once and expires the lapsed one", () => {
    assert.deepEqual(first.fired.map((f) => f.order.id).sort(), due);
    assert.deepEqual(first.expired.map((e) => e.order.id), ["lapsed"]);
    assert.deepEqual(first.refused, []);
    assert.equal(first.waiting, 1);
  });

  await t.test("research-02 F4: once marked, a fired or expired order is not decided again on later ticks", () => {
    const closed = close(close(live(), first.fired, "fired"), first.expired, "expired");
    // the same input again, and a later one: every closed trigger would still be due if it were evaluated
    for (const now of [1_100, 1_200]) {
      const again = tick(closed, { ...market, ...priced(1, now) }, first.state);
      assert.deepEqual(again.fired, [], "tick at " + now);
      assert.deepEqual(again.expired, []);
      assert.deepEqual(again.refused, []);
      assert.equal(again.waiting, 1, "only the still-open order waits");
      assert.deepEqual(again.state, first.state, "a closed stop's high-water mark is carried, not moved");
    }
    // a new peak does not move a closed stop's mark either
    const peak = tick(closed, { ...market, ...priced(200, 1_300) }, first.state);
    assert.deepEqual(peak.fired, []);
    assert.deepEqual(peak.state, first.state);
    // on another mint's input only the open order is refused: `refused` lists open orders, never closed ones
    const foreign = tick(closed, { ...market, mint: OTHER_MINT }, first.state);
    assert.deepEqual(foreign.refused.map((r) => r.order.id), ["later"]);
    assert.deepEqual(foreign.fired, []);
    // the order that was still waiting fires once when it comes due, and not again once marked
    const later = tick(closed, { mint: MINT, now: 5_000 }, first.state);
    assert.deepEqual(later.fired.map((f) => f.order.id), ["later"]);
    const settled = tick(close(closed, later.fired, "fired"), { mint: MINT, now: 5_100 }, later.state);
    assert.deepEqual(settled.fired, []);
    assert.deepEqual(settled.expired, []);
    assert.equal(settled.waiting, 0);
  });

  await t.test("research-02 F4: every closed status is skipped, whatever its trigger would decide", () => {
    // at 5_000 with a fresh price every one of these orders would fire or expire if it were open
    for (const status of ["fired", "cancelled", "expired"] as const) {
      const skipped = tick(live().map((o) => ({ ...o, status })), { ...market, ...priced(1, 5_000) }, carried);
      assert.deepEqual(skipped.fired, [], status);
      assert.deepEqual(skipped.expired, []);
      assert.deepEqual(skipped.refused, []);
      assert.equal(skipped.waiting, 0);
      assert.deepEqual(skipped.state, carried);
    }
  });

  await t.test("research-02 F4: the keeper itself remembers no fire; an order left open is decided again", () => {
    // characterization, not qualification: research-02 F4. tick() carries only the trailing high-water mark,
    // no fired set, so a caller that does not mark an order fires (or expires) it again on the next tick.
    // Not firing twice is the caller's job today; nothing in the keeper enforces it.
    const unmarked = tick(live(), { ...market, ...priced(1, 1_200) }, first.state);
    assert.deepEqual(unmarked.fired.map((f) => f.order.id).sort(), due);
    assert.deepEqual(unmarked.expired.map((e) => e.order.id), ["lapsed"]);
    // characterization, not qualification: research-02 F4. One tick does not de-duplicate by id either: the
    // same open order passed twice is fired twice, so the caller must pass each order once.
    const twice = tick([order("now"), order("now")], { mint: MINT, now: 1_100 }, emptyState());
    assert.deepEqual(twice.fired.map((f) => f.order.id), ["now", "now"]);
  });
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
