import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyState, tick } from "../src/keeper.js";
import type { Order } from "../src/orders.js";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const OTHER_MINT = "So11111111111111111111111111111111111111112";
// exec-02: the quote every order below was set against (synthetic labels). A priced input names the
// quote asset, venue and pool of its price with the same three fields, so `...QUOTE` binds it.
const QUOTE = { quoteMint: "SYNTHETIC-quote-sol", venue: "pumpswap", pool: "SYNTHETIC-pool-A" };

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
    quote: QUOTE,
    ...overrides,
  };
}

// exec-03: every price-dependent order carries a maximum price age, and every priced input an
// observation time and slot, or the keeper refuses (no age limit) or holds (no observation) it.
const AGED = { slippageBps: 300, priorityLamports: 1_000n, maxPriceAgeSeconds: 60 };
const quoted = (now: number, price: number) => ({ mint: MINT, now, price, priceSlot: 7, priceObservedAt: now - 10, ...QUOTE });
const states = (result: ReturnType<typeof tick>) => result.waiting.map((w) => [w.order.id, w.evaluation.state]);
const fired = { mint: MINT, status: "fired" } as const;
const expired = { mint: MINT, status: "expired" } as const;

test("a tick fires immediate orders and counts the rest as waiting", async (t) => {
  const result = tick(
    [order("a"), order("b", { trigger: { kind: "time", at: 5_000 } })],
    { mint: MINT, now: 1_100 },
    emptyState(),
  );
  assert.equal(result.fired.length, 1);
  assert.equal(result.fired[0]?.order.id, "a");
  assert.deepEqual(result.waiting.map((w) => [w.order.id, w.evaluation]), [
    ["b", { decision: "wait", reason: "scheduled for 5000", state: "not-met" }],
  ]);
  assert.deepEqual(result.refused, []);

  const settings = { slippageBps: 100, priorityLamports: 0n, maxPriceAgeSeconds: 60 };
  const fresh = { now: 1_100, price: 1, priceSlot: 7, priceObservedAt: 1_090, ...QUOTE };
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
  const carried = { trailing: { trail: { highWater: 100, distanceBps: 500, mint: MINT, quote: QUOTE } } };
  const lastEvent = { kind: "graduation" as const, at: 1_080 };

  await t.test("CLAUDE-execution-003: the same mint fires, expires and trails as before", () => {
    const own = tick(everyKind(), { mint: MINT, ...fresh, lastEvent }, carried);
    assert.deepEqual(own.fired.map((f) => f.order.id).sort(), ["graduation", "limit", "now", "stop-loss", "timed", "trail"]);
    assert.deepEqual(own.expired.map((e) => e.order.id), ["lapsed"]);
    assert.deepEqual(own.refused, []);
    assert.deepEqual(own.waiting, []);
  });

  await t.test("CLAUDE-execution-003: another mint's input fires nothing and changes nothing", () => {
    const orders = everyKind();
    const before = structuredClone(orders);
    const foreign = tick(orders, { mint: OTHER_MINT, ...fresh, lastEvent }, carried);
    assert.deepEqual(foreign.fired, []);
    assert.deepEqual(foreign.expired, []);
    assert.deepEqual(foreign.waiting, []);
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
    assert.deepEqual(states(gated), [["migration", "source-cannot-observe"]], "the migration order waits, unobservable");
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
    assert.deepEqual(result.waiting, [], label);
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
    assert.deepEqual(result.waiting, []);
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

  await t.test("exec-03 H2: a price-dependent order with no age limit is refused, never fired on an old price", () => {
    // Both used to fire on a 30-day-old price: the stop because the price crossed it, the trailing stop on the
    // drawdown from its carried mark. Neither reason mentioned the age.
    const noLimit = { slippageBps: 300, priorityLamports: 1_000n };
    const stop = order("stop-loss", { side: "sell", trigger: { kind: "price", op: "below", price: 5 }, settings: noLimit });
    const trail = order("trail", { side: "sell", positionId: "p-1", trailing: { distanceBps: 500 }, settings: noLimit });
    const refusal = { decision: "refuse", reason: "invalid order: price-dependent orders require an explicit maximum price age" };
    const now = 3_000_000;
    const monthOld = now - 30 * 86_400;
    for (const priceObservedAt of [monthOld, now - 10, undefined]) {
      for (const price of [1, 200]) {
        const result = tick([stop, trail], { mint: MINT, now, price, priceSlot: 7, priceObservedAt, ...QUOTE }, carried);
        assert.deepEqual(result.fired, [], "observed at " + String(priceObservedAt));
        assert.deepEqual(result.waiting, []);
        assert.deepEqual(result.refused.map((r) => [r.order.id, r.evaluation]), [["stop-loss", refusal], ["trail", refusal]]);
        assert.deepEqual(result.state, carried, "the high-water mark does not move");
      }
    }
    // expiry is not decided on such an order either: it is refused until it has a limit
    assert.deepEqual(tick([{ ...stop, expiresAt: 1_050 }], quoted(1_100, 1), carried).refused.map((r) => r.evaluation), [refusal]);
    // the same orders with a limit fire on the fresh price, and only on a fresh one
    const limited = [{ ...stop, settings }, { ...trail, settings }];
    assert.deepEqual(tick(limited, quoted(1_100, 1), carried).fired.map((f) => f.order.id), ["stop-loss", "trail"]);
    const old = tick(limited, { mint: MINT, now, price: 1, priceSlot: 7, priceObservedAt: monthOld, ...QUOTE }, carried);
    assert.deepEqual(old.fired, []);
    assert.deepEqual(states(old), [["stop-loss", "stale-price"], ["trail", "stale-price"]]);
    assert.deepEqual(old.state, carried);
  });

  await t.test("exec-03 M1: each waiting order says why it waits; only a checked condition is not-met", () => {
    const later = { kind: "time" as const, at: 5_000 };
    const below = { kind: "price" as const, op: "below" as const, price: 0.5 };
    const orders = [
      order("a-time", { trigger: later }),
      order("b-stop", { side: "sell", trigger: below, settings }),
      order("c-trail", { side: "sell", trailing: { distanceBps: 500 }, settings }),
      order("d-graduation", { trigger: { kind: "event", event: "graduation" }, createdAt: 1_090 }),
      order("e-migration", { trigger: { kind: "event", event: "migration" } }),
    ];
    const at = (market: object) => states(tick(orders, { mint: MINT, now: 1_100, migrationSupport: "unsupported", lastEvent, ...QUOTE, ...market }, emptyState()));
    // a usable price: the price conditions were checked and are not met
    assert.deepEqual(at({ price: 1, priceSlot: 7, priceObservedAt: 1_090 }), [
      ["a-time", "not-met"], ["b-stop", "not-met"], ["c-trail", "not-met"], ["e-migration", "source-cannot-observe"], ["d-graduation", "not-met"],
    ]);
    // the price orders say what is missing; the others are unchanged
    const priceStates = (market: object) => at(market).filter(([id]) => id === "b-stop" || id === "c-trail").map(([, state]) => state);
    for (const price of [undefined, 0, -1, NaN, Infinity, "1"]) {
      assert.deepEqual(priceStates({ price, priceSlot: 7, priceObservedAt: 1_090 }), ["no-price", "no-price"], "price " + String(price));
    }
    assert.deepEqual(priceStates({ price: 1, priceSlot: 7, priceObservedAt: 1_039 }), ["stale-price", "stale-price"]);
    assert.deepEqual(priceStates({ price: 1, priceSlot: 7, priceObservedAt: 1_040 }), ["not-met", "not-met"], "60 s old is within 60 s");
    for (const priceObservedAt of [undefined, 1_101, 1_090.5, -1]) {
      assert.deepEqual(priceStates({ price: 1, priceSlot: 7, priceObservedAt }), ["price-age-unknown", "price-age-unknown"], String(priceObservedAt));
    }
    assert.deepEqual(priceStates({ price: 1, priceObservedAt: 1_090 }), ["price-age-unknown", "price-age-unknown"], "no slot");
    // the reasons name the fact
    const reasons = tick([orders[1]!], { mint: MINT, now: 1_100, price: 1, priceSlot: 7, priceObservedAt: 1_000, ...QUOTE }, emptyState());
    assert.deepEqual(reasons.waiting.map((w) => w.evaluation.reason), ["stale price: observed at 1000, more than 60 s before 1100"]);
    const trailing = tick([orders[2]!], quoted(1_100, 99), { trailing: { "c-trail": { highWater: 100, distanceBps: 500, mint: MINT, quote: QUOTE } } });
    assert.deepEqual(trailing.waiting.map((w) => w.evaluation.reason), ["trailing stop: price 99 has not fallen 500 bps below the high-water mark 100"]);
    // without a usable price a trailing stop starts no state and moves none
    const unpriced = { trailing: { "c-trail": { highWater: 100, distanceBps: 500, mint: MINT, quote: QUOTE } } };
    assert.deepEqual(tick([orders[2]!], { mint: MINT, now: 1_100, price: 1, ...QUOTE }, unpriced).state, unpriced);
  });

  await t.test("exec-03 Money 16 A: a trailing buy is refused and reported, never fired", () => {
    // The post-merge review's probe: 500 bps from a high of 100. The buy fired at 94.
    const buy = order("trail", { side: "buy", trailing: { distanceBps: 500 }, settings });
    const probe = tick([buy], quoted(1_100, 94), carried);
    assert.deepEqual(probe.fired, []);
    assert.deepEqual(probe.waiting, []);
    assert.deepEqual(probe.refused.map((r) => r.evaluation), [
      { decision: "refuse", reason: "invalid order: trailing buys are not supported in v1" },
    ]);
    assert.deepEqual(probe.state, carried, "nothing is started or moved for a trailing buy");
    // any trailing value other than absent, on any trigger, with or without state, before or after expiry
    for (const trailing of [{ distanceBps: 500 }, { distanceBps: 0 }, null, {}, []]) {
      for (const extra of [{}, { trigger: { kind: "price" as const, op: "below" as const, price: 95 } }, { expiresAt: 1_050 }]) {
        const result = tick([order("trail", { side: "buy", settings, trailing: trailing as never, ...extra })], quoted(1_100, 94), emptyState());
        assert.deepEqual(result.refused.map((r) => r.evaluation.reason), ["invalid order: trailing buys are not supported in v1"]);
        assert.deepEqual([result.fired, result.expired, result.waiting, result.state], [[], [], [], emptyState()]);
      }
    }
    // trailing stops on sells are unchanged: the same numbers fire a trailing sell
    assert.deepEqual(tick([{ ...buy, side: "sell" }], quoted(1_100, 94), carried).fired.map((f) => f.order.id), ["trail"]);
    // and a buy without a trailing stop is unchanged
    assert.deepEqual(tick([order("plain", { side: "buy" })], quoted(1_100, 94), carried).fired.map((f) => f.order.id), ["plain"]);
  });

  const unpricedDecisions = { graduation: fired, now: fired, timed: fired, lapsed: expired };
  await t.test("exec-02 H1: a price from another quote asset, venue or pool is refused for each price-dependent order", () => {
    // On their own quote's price of 1 the three price orders (limit, stop-loss, trail) all fire; the other
    // four read no price and are decided as before, whatever the price's labels say.
    const words = { quoteMint: "quote asset", venue: "venue", pool: "pool" } as const;
    const cases: Array<[object, string]> = [
      [{ quoteMint: "SYNTHETIC-quote-usdc" }, "price quote asset is SYNTHETIC-quote-usdc, not this order's quote asset SYNTHETIC-quote-sol"],
      [{ venue: "pumpfun" }, "price venue is pumpfun, not this order's venue pumpswap"],
      [{ pool: "SYNTHETIC-pool-B" }, "price pool is SYNTHETIC-pool-B, not this order's pool SYNTHETIC-pool-A"],
      // a label the input does not name is unknown, and unknown is never a match
      ...(["quoteMint", "venue", "pool"] as const).flatMap((field) => [undefined, "", 7, null].map((value): [object, string] => [
        { [field]: value }, "price " + words[field] + " unknown: the market input does not name the " + words[field] + " of its price",
      ])),
    ];
    for (const [labels, reason] of cases) {
      const orders = everyKind();
      const before = structuredClone(orders);
      const label = JSON.stringify(labels) + " " + reason;
      const result = tick(orders, { mint: MINT, ...fresh, lastEvent, ...labels } as never, carried);
      assert.deepEqual(result.refused.map((r) => [r.order.id, r.evaluation]), [
        ["limit", { decision: "refuse", reason }], ["stop-loss", { decision: "refuse", reason }], ["trail", { decision: "refuse", reason }],
      ], label);
      assert.deepEqual(result.fired.map((f) => f.order.id), ["graduation", "now", "timed"], label);
      assert.deepEqual(result.expired.map((e) => e.order.id), ["lapsed"], label);
      assert.deepEqual(result.waiting, [], label);
      assert.deepEqual(result.state, { ...carried, terminal: unpricedDecisions }, label + ": the high-water mark is neither used nor moved");
      assert.deepEqual(orders, before, "refused orders stay open and untouched");
    }
    // expiry is decided on the clock before the price is attributed, and an input with no price at all has
    // nothing to attribute: the order waits on "no-price", as it does on its own quote
    const stop = everyKind()[0]!;
    const poolB = { mint: MINT, ...fresh, pool: "SYNTHETIC-pool-B" };
    assert.deepEqual(tick([{ ...stop, expiresAt: 1_050 }], poolB, carried).expired.map((e) => e.order.id), ["stop-loss"]);
    assert.deepEqual(states(tick([stop], { ...poolB, price: undefined }, carried)), [["stop-loss", "no-price"]]);
    // a stale price from another pool is not this order's price either: refused, not left waiting as stale
    assert.equal(tick([stop], { ...poolB, priceObservedAt: 1_000 }, carried).refused.length, 1);
  });

  await t.test("exec-02 H1 probe: a stop set in one quote asset never fires on a print in another", () => {
    // The post-merge review's probe: a stop "below 25", with a last SOL-quoted print of 30, fired on a later
    // USDC-quoted print of 6 for the same mint. A price is raw quote units per raw token unit: 6 is another unit.
    const usdc = { ...QUOTE, quoteMint: "SYNTHETIC-quote-usdc" };
    const stop = order("stop", { side: "sell", trigger: { kind: "price", op: "below", price: 25 }, settings });
    assert.deepEqual(states(tick([stop], { mint: MINT, ...fresh, price: 30 }, emptyState())), [["stop", "not-met"]]);
    const onUsdc = tick([stop], { mint: MINT, ...fresh, price: 6, ...usdc }, emptyState());
    assert.deepEqual(onUsdc.fired, [], "fired on another quote asset's price: " + onUsdc.fired[0]?.evaluation.reason);
    assert.deepEqual(onUsdc.refused.map((r) => r.evaluation.reason), [
      "price quote asset is SYNTHETIC-quote-usdc, not this order's quote asset SYNTHETIC-quote-sol",
    ]);
    // the binding decides, not the number: a stop the user set against the USDC quote is decided on the USDC print
    const usdcStop = { ...stop, id: "stop-usdc", quote: usdc };
    assert.deepEqual(tick([usdcStop], { mint: MINT, ...fresh, price: 6, ...usdc }, emptyState()).fired.map((f) => f.order.id), ["stop-usdc"]);
    // both stops in one tick: each is decided only on its own quote's price
    const both = tick([stop, usdcStop], { mint: MINT, ...fresh, price: 6, ...usdc }, emptyState());
    assert.deepEqual([both.fired.map((f) => f.order.id), both.refused.map((r) => r.order.id)], [["stop-usdc"], ["stop"]]);
  });

  await t.test("exec-02 H1: a price-dependent order with no quote binding is refused and reported", () => {
    // Every price-dependent order stored before exec-02 has no binding, and used to fire on any pool's price.
    const required = { decision: "refuse", reason: "invalid order: price-dependent orders require the quote mint, venue and pool they were set against" };
    const unbound = everyKind().map((o) => ({ ...o, quote: undefined }));
    const result = tick(unbound, { mint: MINT, ...fresh, lastEvent }, carried);
    assert.deepEqual(result.refused.map((r) => [r.order.id, r.evaluation]), [["limit", required], ["stop-loss", required], ["trail", required]]);
    assert.deepEqual(result.fired.map((f) => f.order.id), ["graduation", "now", "timed"], "orders that read no price need no binding");
    assert.deepEqual(result.expired.map((e) => e.order.id), ["lapsed"]);
    assert.deepEqual(result.state, { ...carried, terminal: unpricedDecisions }, "the high-water mark is neither used nor moved");
    // a binding that is set must name a quote mint, venue and pool as non-empty strings, on any order
    for (const quote of [null, 7, "SYNTHETIC-pool-A", {}, [], { ...QUOTE, pool: undefined }, { ...QUOTE, venue: "" }, { ...QUOTE, quoteMint: 7 }]) {
      const damaged = everyKind().map((o) => ({ ...o, quote: quote as never }));
      allRefused(tick(damaged, { mint: MINT, ...fresh, lastEvent }, carried),
        /^invalid order: a quote binding must name a quote mint, venue and pool$/, JSON.stringify(quote));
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

test("expired orders are reported separately from fires", async (t) => {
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

  await t.test("test-exec-04 M2: in its expiry second an order is decided by the keeper, not expired", () => {
    // `>=` in evaluate's expiry check used to pass every gated test: the keeper would have expired these a
    // second early instead of firing them.
    const due = [order("now", { expiresAt: 1_100 }), order("timed", { trigger: { kind: "time", at: 1_050 }, expiresAt: 1_100 })];
    const atExpiry = tick(due, { mint: MINT, now: 1_100 }, emptyState());
    assert.deepEqual(atExpiry.fired.map((f) => [f.order.id, f.evaluation.reason]), [["now", "immediate order"], ["timed", "scheduled time reached"]]);
    assert.deepEqual(atExpiry.expired, []);
    const after = tick(due, { mint: MINT, now: 1_101 }, emptyState());
    assert.deepEqual(after.fired, []);
    assert.deepEqual(after.expired.map((e) => [e.order.id, e.evaluation.reason]), [["now", "expired at 1100"], ["timed", "expired at 1100"]]);
  });
});

test("closed orders are skipped entirely", async (t) => {
  const result = tick([order("done", { status: "fired" })], { mint: MINT, now: 1_100 }, emptyState());
  assert.equal(result.fired.length, 0);
  assert.deepEqual(result.waiting, []);

  // research-02 F4 covers every trigger with and without caller status updates.
  const settings = { slippageBps: 100, priorityLamports: 0n, maxPriceAgeSeconds: 60 };
  const priced = (price: number, now: number) => ({ now, price, priceSlot: 7, priceObservedAt: now - 10, ...QUOTE });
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
  const carried = { trailing: { trail: { highWater: 100, distanceBps: 500, mint: MINT, quote: QUOTE } } };
  const close = (orders: Order[], decided: Array<{ order: Order }>, status: Order["status"]): Order[] => {
    const ids = new Set(decided.map((d) => d.order.id));
    return orders.map((o) => (ids.has(o.id) ? { ...o, status } : o));
  };
  const first = tick(live(), market, carried);
  const terminal = { graduation: fired, limit: fired, now: fired, timed: fired, trail: fired, lapsed: expired };

  await t.test("research-02 F4: the first tick fires each due order once and expires the lapsed one", () => {
    assert.deepEqual(first.fired.map((f) => f.order.id).sort(), due);
    assert.deepEqual(first.expired.map((e) => e.order.id), ["lapsed"]);
    assert.deepEqual(first.refused, []);
    assert.deepEqual(states(first), [["later", "not-met"]]);
    assert.deepEqual(first.state, { ...carried, terminal });
  });

  await t.test("research-02 F4: once marked, a fired or expired order is not decided again on later ticks", () => {
    const closed = close(close(live(), first.fired, "fired"), first.expired, "expired");
    // the same input again, and a later one: every closed trigger would still be due if it were evaluated
    for (const now of [1_100, 1_200]) {
      const again = tick(closed, { ...market, ...priced(1, now) }, first.state);
      assert.deepEqual(again.fired, [], "tick at " + now);
      assert.deepEqual(again.expired, []);
      assert.deepEqual(again.refused, []);
      assert.deepEqual(states(again), [["later", "not-met"]], "only the still-open order waits");
      // exec-03: a closed stop's high-water mark is dropped once it is passed closed, not carried for good
      assert.deepEqual(again.state, { trailing: {}, terminal }, "a closed stop's high-water mark is dropped");
    }
    // a new peak does not start a closed stop's mark again
    const peak = tick(closed, { ...market, ...priced(200, 1_300) }, first.state);
    assert.deepEqual(peak.fired, []);
    assert.deepEqual(peak.state, { trailing: {}, terminal });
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
    assert.deepEqual(settled.waiting, []);
  });

  await t.test("research-02 F4: every closed status is skipped, whatever its trigger would decide", () => {
    // at 5_000 with a fresh price every one of these orders would fire or expire if it were open
    for (const status of ["fired", "cancelled", "expired"] as const) {
      const skipped = tick(live().map((o) => ({ ...o, status })), { ...market, ...priced(1, 5_000) }, carried);
      assert.deepEqual(skipped.fired, [], status);
      assert.deepEqual(skipped.expired, []);
      assert.deepEqual(skipped.refused, []);
      assert.deepEqual(skipped.waiting, []);
      // exec-03: the closed stop's own mark is dropped, whichever closed status it has
      assert.deepEqual(skipped.state, { trailing: {} }, status);
    }
  });

  await t.test("research-02 F4: the keeper refuses repeats left open", () => {
    const unmarked = tick(live(), { ...market, ...priced(1, 1_200) }, first.state);
    assert.deepEqual(unmarked.fired, []);
    assert.deepEqual(unmarked.expired, []);
    assert.deepEqual(states(unmarked), [["later", "not-met"]]);
    assert.deepEqual(unmarked.refused.map((r) => r.order.id), ["graduation", "lapsed", "limit", "now", "timed", "trail"]);
    for (const { order, evaluation } of unmarked.refused) {
      assert.equal(evaluation.decision, "refuse");
      assert.match(evaluation.reason, order.id === "lapsed" ? /keeper already expired/ : /keeper already fired/);
    }
    assert.deepEqual(unmarked.state, first.state);
    // exec-03 H3 (decided): one tick does refuse an id passed twice. It used to fire the same open order twice.
    const twice = tick([order("now"), order("now")], { mint: MINT, now: 1_100 }, emptyState());
    assert.deepEqual(twice.fired, []);
    assert.deepEqual(twice.refused.map((r) => r.evaluation.reason), [
      "order id now is passed more than once in this tick", "order id now is passed more than once in this tick",
    ]);
  });

  await t.test("exec-03 H3: an id passed more than once refuses every entry that is not closed, and shares no state", () => {
    const duplicate = "order id trail is passed more than once in this tick";
    const stop = (mint: string): Order => order("trail", { mint, side: "sell", positionId: "p-1", trailing: { distanceBps: 500 }, settings });
    // two open stops share an id on two mints: on either mint's input neither fires, waits or moves the mark
    for (const input of [MINT, OTHER_MINT]) {
      const result = tick([stop(MINT), stop(OTHER_MINT)], { ...market, ...priced(1, 1_100), mint: input }, carried);
      assert.deepEqual([result.fired, result.expired, result.waiting], [[], [], []], input);
      assert.equal(result.refused.length, 2);
      assert.ok(result.refused.some((r) => r.order.mint === input && r.evaluation.reason === duplicate), input);
      assert.deepEqual(result.state, carried, "the mark is not used, moved or dropped");
    }
    // two open entries on one mint, whatever their triggers
    const same = tick([stop(MINT), order("trail", { trigger: { kind: "time", at: 1_050 } })], { ...market, ...priced(1, 1_100) }, carried);
    assert.deepEqual(same.refused.map((r) => r.evaluation.reason), [duplicate, duplicate]);
    assert.deepEqual(same.state, carried);
    // a closed entry and an open one with the same id: the open one is refused, the closed one is skipped,
    // and the mark is neither used by the open order nor dropped for the closed one
    const reused = tick([stop(MINT), { ...stop(MINT), status: "fired" }], { ...market, ...priced(1, 1_100) }, carried);
    assert.deepEqual(reused.refused.map((r) => [r.order.status, r.evaluation.reason]), [["open", duplicate]]);
    assert.deepEqual(reused.fired, []);
    assert.deepEqual(reused.state, carried);
    // control: with distinct ids the same stop fires on its own mark
    assert.deepEqual(tick([stop(MINT)], { ...market, ...priced(1, 1_100) }, carried).fired.map((f) => f.order.id), ["trail"]);
  });

  await t.test("exec-03 H3: a closed order's mark is dropped only when that order is passed closed, from its own mint", () => {
    const closedStop = order("trail", { side: "sell", positionId: "p-1", trailing: { distanceBps: 500 }, settings, status: "cancelled" });
    // dropped on any input, because closing is the order's own fact; another mint's input fires nothing
    for (const input of [MINT, OTHER_MINT]) {
      assert.deepEqual(tick([closedStop], { ...market, mint: input }, carried).state, { trailing: {} }, input);
    }
    // a mark built from another mint, or one that names no mint, is not this closed order's: it stays
    const foreignMark = { trailing: { trail: { highWater: 100, distanceBps: 500, mint: OTHER_MINT, quote: QUOTE } } };
    assert.deepEqual(tick([closedStop], market, foreignMark).state, foreignMark);
    const unnamedMark = { trailing: { trail: { highWater: 100, distanceBps: 500 } } } as never;
    assert.deepEqual(tick([closedStop], market, unnamedMark).state, unnamedMark);
    // an order that is not passed keeps its mark: the caller ticks one mint at a time
    assert.deepEqual(tick([order("now")], market, carried).state, { ...carried, terminal: { now: fired } });
    // a later order that reuses the id starts from a fresh mark: the old peak of 100 no longer fires it at 94
    const dropped = tick([closedStop], market, carried).state;
    const reuse = tick([{ ...closedStop, status: "open" }], { ...market, ...priced(94, 1_200) }, dropped);
    assert.deepEqual(reuse.fired, []);
    assert.deepEqual(reuse.state.trailing["trail"], { highWater: 94, distanceBps: 500, mint: MINT, quote: QUOTE });
  });
});

test("a trailing stop carries its high-water mark across ticks", async (t) => {
  const stop = order("t", { side: "sell", positionId: "p-1", trailing: { distanceBps: 1_000 }, settings: AGED });

  const first = tick([stop], quoted(1_100, 10), emptyState());
  assert.equal(first.fired.length, 0);
  assert.deepEqual(first.state.trailing["t"], { highWater: 10, distanceBps: 1_000, mint: MINT, quote: QUOTE }, "the mark names its mint");

  const second = tick([stop], quoted(1_200, 12), first.state);
  assert.equal(second.state.trailing["t"]?.highWater, 12);
  assert.equal(second.fired.length, 0);

  const third = tick([stop], quoted(1_300, 10.7), second.state);
  assert.equal(third.fired.length, 1);
  assert.match(third.fired[0]?.evaluation.reason ?? "", /trailing stop/);

  const invalidDistances = [NaN, Infinity, -Infinity, 0, -500, 0.5, 10_001, undefined];
  const withDistance = (distanceBps: number | undefined): Order =>
    order("t", { side: "sell", positionId: "p-1", trailing: { distanceBps: distanceBps as number }, settings: AGED });

  await t.test("an invalid trailing distance is refused, not evaluated or counted as waiting", () => {
    for (const distanceBps of invalidDistances) {
      // no state yet: nothing is started for a stop that never had a valid distance
      const fresh = tick([withDistance(distanceBps)], quoted(1_100, 10), emptyState());
      assert.deepEqual(fresh.fired, [], "distance " + String(distanceBps));
      assert.deepEqual(fresh.waiting, []);
      assert.deepEqual(fresh.state, emptyState());
      assert.deepEqual(fresh.refused.map((r) => [r.order.id, r.evaluation]), [
        ["t", { decision: "refuse", reason: "invalid trailing distance " + String(distanceBps) + " bps" }],
      ]);
      // a running stop: a price far below the mark still fires nothing, and is still refused
      const crashed = tick([withDistance(distanceBps)], quoted(1_400, 1), second.state);
      assert.deepEqual(crashed.fired, []);
      assert.equal(crashed.refused.length, 1);
      assert.deepEqual(crashed.state, second.state);
    }
  });

  await t.test("a refused stop keeps its high-water mark rising, so a repaired distance sees the true peak", () => {
    const peak = tick([withDistance(0)], quoted(1_400, 20), second.state);
    assert.deepEqual(peak.fired, []);
    assert.equal(peak.refused.length, 1);
    assert.deepEqual(peak.state.trailing["t"], { highWater: 20, distanceBps: 1_000, mint: MINT, quote: QUOTE });
    // without a usable price the mark stays where it was
    const settings = { slippageBps: 300, priorityLamports: 1_000n, maxPriceAgeSeconds: 10 };
    const stale = tick([{ ...withDistance(0), settings }], { mint: MINT, now: 1_500, price: 30, priceSlot: 1, priceObservedAt: 1_000, ...QUOTE }, peak.state);
    assert.deepEqual(stale.state, peak.state);
    assert.equal(stale.refused.length, 1);
    // corrupt carried state is preserved exactly, as evaluateTrailing preserves it (AUD-046)
    for (const highWater of [NaN, 0, -1, Infinity]) {
      const corrupt = { trailing: { t: { highWater, distanceBps: 1_000, mint: MINT, quote: QUOTE } } };
      assert.deepEqual(tick([withDistance(0)], quoted(1_400, 20), corrupt).state, corrupt);
    }
    // exec-03: nor is a mark built from another mint raised by this mint's peak
    const foreign = { trailing: { t: { highWater: 12, distanceBps: 1_000, mint: OTHER_MINT, quote: QUOTE } } };
    assert.deepEqual(tick([withDistance(0)], quoted(1_400, 20), foreign).state, foreign);
    // repaired: 18.5 is more than 5% under the peak of 20 seen while refused, so the stop fires
    const repaired = tick([withDistance(500)], quoted(1_600, 18.5), peak.state);
    assert.equal(repaired.fired.length, 1);
    assert.deepEqual(repaired.refused, []);
  });

  await t.test("expiry still wins over an invalid trailing distance", () => {
    const lapsed = tick([{ ...withDistance(0), expiresAt: 1_050 }], quoted(1_100, 10), second.state);
    assert.equal(lapsed.expired.length, 1);
    assert.deepEqual(lapsed.refused, []);
    assert.deepEqual(lapsed.state, { ...second.state, terminal: { t: expired } });
  });

  await t.test("test-exec-04 M2: a price exactly at the stop level fires the stop through the keeper", () => {
    // `<` in evaluateTrailing used to pass every gated test; the CLAUDE-execution-009 review test, which no
    // gate runs, was the only check. 500 bps from 100 is exactly 95, so 95 is the tie and not an ulp away.
    assert.equal(100 * (1 - 500 / 10_000), 95);
    const carried = { trailing: { t: { highWater: 100, distanceBps: 500, mint: MINT, quote: QUOTE } } };
    const tight = order("t", { side: "sell", positionId: "p-1", trailing: { distanceBps: 500 }, settings: AGED });
    const atLevel = tick([tight], quoted(1_100, 95), carried);
    assert.deepEqual(atLevel.fired.map((f) => [f.order.id, f.evaluation.reason]), [
      ["t", "trailing stop: price 95 fell 500 bps below the high-water mark 100"],
    ]);
    assert.deepEqual(atLevel.state, { ...carried, terminal: { t: fired } });
    const justAbove = tick([tight], quoted(1_100, 95.000001), carried);
    assert.deepEqual(justAbove.fired, []);
    assert.deepEqual(states(justAbove), [["t", "not-met"]]);
  });

  await t.test("exec-03 H3: a mark carried from another mint is not used and is reported", () => {
    // The post-merge review's probe: two stops share the id o-1 on mints A and B, and one state is carried to
    // each mint's tick. B's stop fired on "price 1 fell 500 bps below the high-water mark 100" built from A.
    const onMint = (mint: string): Order => order("o-1", { mint, side: "sell", positionId: "p-1", trailing: { distanceBps: 500 }, settings: AGED });
    const fromA = tick([onMint(MINT)], quoted(1_100, 100), emptyState());
    assert.deepEqual(fromA.state.trailing["o-1"], { highWater: 100, distanceBps: 500, mint: MINT, quote: QUOTE });
    const onB = tick([onMint(OTHER_MINT)], { ...quoted(1_200, 1), mint: OTHER_MINT }, fromA.state);
    assert.deepEqual(onB.fired, []);
    assert.deepEqual(onB.waiting, []);
    assert.deepEqual(onB.refused.map((r) => r.evaluation), [
      { decision: "refuse", reason: "carried trailing state is for mint " + MINT + ", not this order's mint" },
    ]);
    assert.deepEqual(onB.state, fromA.state, "A's mark is neither used nor overwritten by B's price");
    // A's own stop still uses its mark
    assert.deepEqual(tick([onMint(MINT)], quoted(1_200, 94), onB.state).fired.map((f) => f.order.id), ["o-1"]);
    // a mark that names no mint is not known to be this mint's; one with no valid high-water mark cannot be used
    const unusable: Array<[unknown, string]> = [
      [{ highWater: 100, distanceBps: 500 }, "carried trailing state names no mint"],
      [{ highWater: 100, distanceBps: 500, mint: "" }, "carried trailing state names no mint"],
      [{ highWater: 100, distanceBps: 500, mint: 7 }, "carried trailing state names no mint"],
      [null, "carried trailing state cannot be read"],
      ["100", "carried trailing state cannot be read"],
      ...[NaN, 0, -1, Infinity, "100", undefined].map((highWater): [unknown, string] => [
        { highWater, distanceBps: 500, mint: MINT, quote: QUOTE }, "carried trailing state has no valid high-water mark",
      ]),
    ];
    for (const [entry, reason] of unusable) {
      const carriedEntry = { trailing: { "o-1": entry } } as never;
      for (const price of [1, 200]) {
        const result = tick([onMint(MINT)], quoted(1_200, price), carriedEntry);
        assert.deepEqual(result.refused.map((r) => r.evaluation.reason), [reason], JSON.stringify(entry));
        assert.deepEqual([result.fired, result.waiting], [[], []]);
        assert.deepEqual(result.state, carriedEntry, "the entry is left as carried for the caller");
      }
    }
    // with distinct ids the stop on B starts its own mark and waits
    const distinct = tick([{ ...onMint(OTHER_MINT), id: "o-2" }], { ...quoted(1_200, 1), mint: OTHER_MINT }, fromA.state);
    assert.deepEqual(states(distinct), [["o-2", "not-met"]]);
    // an id that names an Object.prototype member is an ordinary id with no state
    const named = tick([{ ...onMint(MINT), id: "toString" }], quoted(1_100, 10), emptyState());
    assert.deepEqual(states(named), [["toString", "not-met"]]);
  });

  await t.test("exec-02 H1 probe: a print from a second pool of the same mint and quote never moves the mark", () => {
    // The post-merge review's probe: a 1000 bps stop saw prints of 30, then 150 on another pool, then 30
    // again. The 150 print moved the high-water mark for good, and the stop fired on the next normal print.
    const poolB = { ...QUOTE, pool: "SYNTHETIC-pool-B" };
    const at30 = tick([stop], quoted(1_100, 30), emptyState());
    assert.deepEqual(at30.state.trailing["t"], { highWater: 30, distanceBps: 1_000, mint: MINT, quote: QUOTE }, "the mark names its quote");
    const at150 = tick([stop], { ...quoted(1_200, 150), ...poolB }, at30.state);
    assert.deepEqual(at150.refused.map((r) => r.evaluation.reason), ["price pool is SYNTHETIC-pool-B, not this order's pool SYNTHETIC-pool-A"]);
    assert.deepEqual([at150.fired, at150.waiting], [[], []]);
    assert.deepEqual(at150.state, at30.state, "the other pool's 150 did not move the mark");
    const back = tick([stop], quoted(1_300, 30), at150.state);
    assert.deepEqual(back.fired, [], "fired on a mark another pool set: " + back.fired[0]?.evaluation.reason);
    assert.deepEqual(states(back), [["t", "not-met"]]);
    assert.equal(back.state.trailing["t"]?.highWater, 30);
    // the stop still fires on its own pool's drawdown (26 is more than 10% under 30), and not on a crash
    // that only the other pool printed
    assert.deepEqual(tick([stop], quoted(1_400, 26), back.state).fired.map((f) => f.order.id), ["t"]);
    assert.deepEqual(tick([stop], { ...quoted(1_400, 1), ...poolB }, back.state).fired, []);
  });

  await t.test("exec-02 H1: a mark built from another quote mint, venue or pool is not used and is reported", () => {
    // A stop whose binding changed, or a new order that reuses the id, must not compare prices of one unit or
    // pool with a mark built from another. second.state holds a mark of 12 built on SYNTHETIC-pool-A.
    const poolB = { ...QUOTE, pool: "SYNTHETIC-pool-B" };
    const rebound = { ...stop, quote: poolB };
    const onB = tick([rebound], { ...quoted(1_400, 1), ...poolB }, second.state);
    assert.deepEqual([onB.fired, onB.waiting], [[], []]);
    assert.deepEqual(onB.refused.map((r) => r.evaluation.reason), [
      "carried trailing state was built from another quote mint, venue or pool than this order's",
    ]);
    assert.deepEqual(onB.state, second.state, "the mark is neither used nor overwritten");
    // a mark written before exec-02 names no binding, so it is not known to be in this order's units
    for (const quote of [undefined, null, {}, { ...QUOTE, pool: "" }, { ...QUOTE, venue: 7 }]) {
      const old = { trailing: { t: { highWater: 12, distanceBps: 1_000, mint: MINT, quote } } } as never;
      const result = tick([stop], quoted(1_400, 1), old);
      assert.deepEqual(result.refused.map((r) => r.evaluation.reason), ["carried trailing state names no quote mint, venue and pool"]);
      assert.deepEqual([result.fired, result.state], [[], old], JSON.stringify(quote));
    }
    // a refused stop's new peak does not raise a mark of another binding, and a closed order of another
    // binding does not drop it; the closed order it was built for does
    assert.deepEqual(tick([{ ...withDistance(0), quote: poolB }], { ...quoted(1_400, 20), ...poolB }, second.state).state, second.state);
    assert.deepEqual(tick([{ ...rebound, status: "cancelled" }], quoted(1_400, 1), second.state).state, second.state);
    assert.deepEqual(tick([{ ...stop, status: "cancelled" }], quoted(1_400, 1), second.state).state, emptyState());
  });
});

test("a trailing stop without a price waits rather than firing", () => {
  // exec-03: a sell with a price age limit (a trailing buy is refused, and so is a stop with no limit)
  const stop = order("t", { side: "sell", trailing: { distanceBps: 1_000 }, settings: AGED });
  const result = tick([stop], { mint: MINT, now: 1_100 }, emptyState());
  assert.equal(result.fired.length, 0);
  assert.deepEqual(result.waiting.map((w) => w.evaluation.state), ["no-price"]);
  assert.equal(result.state.trailing["t"], undefined);
});

test("the state object is not mutated in place", () => {
  const stop = order("t", { side: "sell", trailing: { distanceBps: 500 }, settings: AGED });
  const initial = emptyState();
  assert.equal(tick([stop], quoted(1_100, 8), initial).state.trailing["t"]?.highWater, 8);
  assert.deepEqual(initial.trailing, {});
});

test("a tick with no orders is a no-op that preserves state", () => {
  const state = { trailing: { x: { highWater: 5, distanceBps: 100, mint: MINT, quote: QUOTE } } };
  const result = tick([], { mint: MINT, now: 1_100 }, state);
  assert.deepEqual(result.state, state);
  assert.deepEqual(result.waiting, []);
});

test("AUD-045: expiry wins before trailing price and state updates", async (t) => {
  const stop = order("t", { side: "sell", expiresAt: 1050, trailing: { distanceBps: 100 }, settings: AGED });
  for (const price of [undefined, 1]) {
    const result = tick([stop], { mint: MINT, now: 1100, price }, emptyState());
    assert.equal(result.expired.length, 1);
    assert.equal(result.fired.length, 0);
    assert.deepEqual(result.state, { trailing: {}, terminal: { t: expired } });
  }

  await t.test("test-exec-04 M2: in its expiry second a trailing stop is still a trailing stop, not its base trigger", () => {
    // `>=` in the keeper's own expiry check for trailing orders used to pass every gated test. In the
    // expiry second the stop then skipped its trailing check and fired its immediate base trigger: a
    // protective sell turned into a market sell, with no drawdown at all.
    const lapsing = order("t", { side: "sell", positionId: "p-1", expiresAt: 1_100, trailing: { distanceBps: 1_000 }, settings: AGED });
    const atExpiry = tick([lapsing], quoted(1_100, 10), emptyState());
    assert.deepEqual(atExpiry.fired, []);
    assert.deepEqual(atExpiry.expired, []);
    assert.deepEqual(states(atExpiry), [["t", "not-met"]]);
    assert.deepEqual(atExpiry.state.trailing["t"], { highWater: 10, distanceBps: 1_000, mint: MINT, quote: QUOTE });
    // in that second a drawdown still fires it, as a trailing stop
    const carried = { trailing: { t: { highWater: 12, distanceBps: 1_000, mint: MINT, quote: QUOTE } } };
    const fell = tick([lapsing], quoted(1_100, 10), carried);
    assert.deepEqual(fell.fired.map((f) => [f.order.id, f.evaluation.reason]), [
      ["t", "trailing stop: price 10 fell 1000 bps below the high-water mark 12"],
    ]);
    // one second later it expires, and its mark is left as carried
    const after = tick([lapsing], quoted(1_101, 10), carried);
    assert.deepEqual(after.fired, []);
    assert.deepEqual(after.expired.map((e) => [e.order.id, e.evaluation]), [["t", { decision: "expire", reason: "expired at 1100" }]]);
    assert.deepEqual(after.state, { ...carried, terminal: { t: expired } });
  });
});

test("AUD-047: explicit price age bounds apply before firing or changing trailing state", () => {
  const settings = { slippageBps: 0, priorityLamports: 0n, maxPriceAgeSeconds: 10 };
  const limit = order("limit", { trigger: { kind: "price", op: "above", price: 1 }, settings });
  const trailing = order("trail", { side: "sell", trailing: { distanceBps: 100 }, settings });
  const expected = { undefined: "price-age-unknown", 89: "stale-price", 101: "price-age-unknown" } as const;
  for (const priceObservedAt of [undefined, 89, 101] as const) {
    const result = tick([limit, trailing], { mint: MINT, now: 100, price: 2, priceSlot: 3, priceObservedAt, ...QUOTE }, emptyState());
    const state = expected[String(priceObservedAt) as keyof typeof expected];
    assert.deepEqual(states(result), [["limit", state], ["trail", state]]);
    assert.deepEqual(result.state, emptyState());
  }
  const recovered = tick([limit, trailing], { mint: MINT, now: 100, price: 2, priceSlot: 3, priceObservedAt: 90, ...QUOTE }, emptyState());
  assert.equal(recovered.fired[0]?.order.id, "limit");
  assert.equal(recovered.state.trailing.trail?.highWater, 2);
});
