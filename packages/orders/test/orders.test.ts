import assert from "node:assert/strict";
import { test } from "node:test";
import { OrderError, evaluate, evaluateTrailing, usablePrice, validateOrder, type Order } from "../src/orders.js";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const OTHER_MINT = "So11111111111111111111111111111111111111112";
// exec-02: the quote every order below was set against (synthetic labels). A priced input names the
// quote asset, venue and pool of its price with the same three fields, so `...QUOTE` binds it.
const QUOTE = { quoteMint: "SYNTHETIC-quote-sol", venue: "pumpswap", pool: "SYNTHETIC-pool-A" };

function order(overrides: Partial<Order> = {}): Order {
  return {
    id: "o-1",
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

// exec-03: a price-dependent order needs a maximum price age, and a priced input an observation time and slot.
const AGED = { slippageBps: 300, priorityLamports: 1_000n, maxPriceAgeSeconds: 60 };
const quoted = (now: number, price: number) => ({ mint: MINT, now, price, priceSlot: 7, priceObservedAt: now - 10, ...QUOTE });

test("an immediate order fires at once", () => {
  assert.deepEqual(evaluate(order(), { mint: MINT, now: 1_100 }), { decision: "fire", reason: "immediate order" });
  // CLAUDE-execution-003: not on an input for another mint, and not on one that names no mint
  assert.deepEqual(evaluate(order(), { mint: OTHER_MINT, now: 1_100 }), {
    decision: "refuse",
    reason: "market input is for mint " + OTHER_MINT + ", not this order's mint",
  });
  for (const mint of [undefined, "", 7]) {
    assert.deepEqual(evaluate(order(), { now: 1_100, mint } as never), { decision: "refuse", reason: "market input names no mint" });
  }
  assert.equal(evaluate(order({ mint: "" }), { mint: "", now: 1_100 }).decision, "refuse");
});

test("a price trigger fires only when the price crosses it", async (t) => {
  const below = order({ trigger: { kind: "price", op: "below", price: 2 }, settings: AGED });
  assert.deepEqual(evaluate(below, quoted(1_100, 2.5)), { decision: "wait", reason: "price 2.5 has not crossed 2", state: "not-met" });
  assert.equal(evaluate(below, quoted(1_100, 1.99)).decision, "fire");

  const above = order({ trigger: { kind: "price", op: "above", price: 2 }, settings: AGED });
  assert.equal(evaluate(above, quoted(1_100, 1.5)).decision, "wait");
  assert.equal(evaluate(above, quoted(1_100, 2.01)).decision, "fire");

  // CLAUDE-execution-003: the same crossing prices, observed for another mint, decide nothing
  assert.equal(evaluate(below, { ...quoted(1_100, 1.99), mint: OTHER_MINT }).decision, "refuse");
  assert.equal(evaluate(above, { ...quoted(1_100, 2.01), mint: OTHER_MINT }).decision, "refuse");
  assert.equal(usablePrice(below, quoted(1_100, 1.99)), true);
  assert.equal(usablePrice(below, { ...quoted(1_100, 1.99), mint: OTHER_MINT }), false);
  assert.equal(usablePrice(below, { now: 1_100, price: 1.99 } as never), false);
  // exec-03 H2: an order with no age limit admits no price at all; it used to admit a price of any age
  const unlimited = order({ trigger: { kind: "price", op: "below", price: 2 } });
  assert.equal(usablePrice(unlimited, quoted(1_100, 1.99)), false);
  assert.equal(usablePrice(unlimited, { mint: MINT, now: 1_100, price: 1.99 }), false);
  assert.equal(usablePrice({ ...below, settings: { ...AGED, maxPriceAgeSeconds: NaN } }, quoted(1_100, 1.99)), false);

  await t.test("test-exec-04 M2: a price exactly at the trigger crosses it, for below and for above", () => {
    // Inclusive on both sides: at exactly 2, "below 2" and "above 2" both fire. `<` for below, or `>` for
    // above, used to pass every gated test (post-merge review of #48, M2).
    assert.deepEqual(evaluate(below, quoted(1_100, 2)), { decision: "fire", reason: "price 2 crossed 2" });
    assert.deepEqual(evaluate(above, quoted(1_100, 2)), { decision: "fire", reason: "price 2 crossed 2" });
    // a step to the other side still waits, so the tie itself is the boundary
    assert.equal(evaluate(below, quoted(1_100, 2.000001)).decision, "wait");
    assert.equal(evaluate(above, quoted(1_100, 1.999999)).decision, "wait");
  });

  await t.test("test-exec-04: a price observed in the clock's own second is fresh; one dated a second later is not", () => {
    // Only a price dated after the clock has an unknown age. `>=` there used to pass every gated test,
    // which would hold every order on a price observed in the current second.
    const sameSecond = { ...quoted(1_100, 1.99), priceObservedAt: 1_100 };
    assert.equal(usablePrice(below, sameSecond), true);
    assert.deepEqual(evaluate(below, sameSecond), { decision: "fire", reason: "price 1.99 crossed 2" });
    assert.deepEqual(evaluate(below, { ...sameSecond, priceObservedAt: 1_101 }), {
      decision: "wait",
      reason: "price age unknown: the price has no valid observation time or slot, or is dated after the clock",
      state: "price-age-unknown",
    });
  });
});

test("a price trigger with no price waits rather than guessing", () => {
  const result = evaluate(order({ trigger: { kind: "price", op: "below", price: 2 }, settings: AGED }), { mint: MINT, now: 1_100 });
  assert.equal(result.decision, "wait");
  assert.match(result.reason, /no price/);
  // exec-03 M1: the wait says which fact is missing; only a checked condition is "not-met"
  assert.equal(result.decision === "wait" && result.state, "no-price");
});

test("an event trigger fires only for an event after the order existed", () => {
  const snipe = order({ trigger: { kind: "event", event: "migration" }, createdAt: 1_000 });
  assert.equal(evaluate(snipe, { mint: MINT, now: 1_100 }).decision, "wait");
  assert.equal(
    evaluate(snipe, { mint: MINT, now: 1_100, lastEvent: { kind: "migration", at: 900 } }).decision,
    "wait",
  );
  const fired = evaluate(snipe, { mint: MINT, now: 1_100, lastEvent: { kind: "migration", at: 1_050 } });
  assert.equal(fired.decision, "fire");
  assert.match(fired.reason, /migration observed/);
  // CLAUDE-execution-003: another mint's migration is not this order's migration
  const foreign = evaluate(snipe, { mint: OTHER_MINT, now: 1_100, lastEvent: { kind: "migration", at: 1_050 } });
  assert.equal(foreign.decision, "refuse");
  // research-02 F5: the runner's keeper input always says migrationSupport "unsupported"
  // (packages/runner/src/market.ts), so the same migration, after the order existed, must not fire it there.
  const unobservable = {
    mint: MINT, now: 1_100, migrationSupport: "unsupported" as const, lastEvent: { kind: "migration" as const, at: 1_050 },
  };
  assert.deepEqual(evaluate(snipe, unobservable), {
    decision: "wait", reason: "market source cannot observe verified migration", state: "source-cannot-observe",
  });
  // expiry is still decided before the gate, and the gate holds only migration orders
  assert.equal(evaluate({ ...snipe, expiresAt: 1_050 }, unobservable).decision, "expire");
  const graduation = order({ trigger: { kind: "event", event: "graduation" } });
  assert.deepEqual(evaluate(graduation, { ...unobservable, lastEvent: { kind: "graduation", at: 1_050 } }), {
    decision: "fire", reason: "graduation observed",
  });
});

test("the wrong event kind does not fire", async (t) => {
  const snipe = order({ trigger: { kind: "event", event: "graduation" } });
  assert.equal(
    evaluate(snipe, { mint: MINT, now: 1_100, lastEvent: { kind: "migration", at: 1_050 } }).decision,
    "wait",
  );

  // Hosted here, not in the event-trigger test above: that test's title line is pinned by digest in the
  // secret-scan allowlist (config/secret-scan-allowlist.json), so it stays byte-identical.
  await t.test("test-exec-04 M2: an event in the order's creation second does not fire it; one a second later does", () => {
    // `<` used to pass every gated test: an event in the same second as the order would have fired it,
    // though nothing says the order existed before the event.
    for (const kind of ["migration", "graduation"] as const) {
      const entered = order({ trigger: { kind: "event", event: kind }, createdAt: 1_000 });
      assert.deepEqual(evaluate(entered, { mint: MINT, now: 1_100, lastEvent: { kind, at: 1_000 } }), {
        decision: "wait", reason: "the " + kind + " happened before this order was created", state: "not-met",
      });
      assert.deepEqual(evaluate(entered, { mint: MINT, now: 1_100, lastEvent: { kind, at: 1_001 } }), {
        decision: "fire", reason: kind + " observed",
      });
    }
  });
});

test("a time trigger fires at or after its moment", () => {
  const scheduled = order({ trigger: { kind: "time", at: 2_000 } });
  assert.equal(evaluate(scheduled, { mint: MINT, now: 1_999 }).decision, "wait");
  assert.equal(evaluate(scheduled, { mint: MINT, now: 2_000 }).decision, "fire");
  assert.equal(evaluate(scheduled, { mint: OTHER_MINT, now: 2_000 }).decision, "refuse");
});

test("expiry wins over every trigger", async (t) => {
  const expiring = order({ expiresAt: 1_500 });
  const result = evaluate(expiring, { mint: MINT, now: 1_501 });
  assert.equal(result.decision, "expire");
  // ...but not over the mint binding: another mint's input does not even expire this order
  assert.equal(evaluate(expiring, { mint: OTHER_MINT, now: 1_501 }).decision, "refuse");

  await t.test("test-exec-04 M2: an order is still decided in its expiry second and expires one second later", () => {
    // `>=` used to pass every gated test: every order would have expired a second early, in the last
    // second it is valid, and a due order there would never fire.
    const input = { mint: MINT, price: 1, priceSlot: 7, priceObservedAt: 1_490, lastEvent: { kind: "graduation" as const, at: 1_080 }, ...QUOTE };
    const everyKind = [
      order({ expiresAt: 1_500 }),
      order({ trigger: { kind: "price", op: "below", price: 2 }, settings: AGED, expiresAt: 1_500 }),
      order({ trigger: { kind: "event", event: "graduation" }, expiresAt: 1_500 }),
      order({ trigger: { kind: "time", at: 1_050 }, expiresAt: 1_500 }),
    ];
    assert.deepEqual(everyKind.map((candidate) => evaluate(candidate, { ...input, now: 1_500 })), [
      { decision: "fire", reason: "immediate order" },
      { decision: "fire", reason: "price 1 crossed 2" },
      { decision: "fire", reason: "graduation observed" },
      { decision: "fire", reason: "scheduled time reached" },
    ]);
    for (const candidate of everyKind) {
      assert.deepEqual(evaluate(candidate, { ...input, now: 1_501 }), { decision: "expire", reason: "expired at 1500" });
    }
  });

  await t.test("CLAUDE-execution-011: an input with no valid clock is refused, so an expired order cannot fire", () => {
    const refused = { decision: "refuse", reason: "market input has no valid clock" };
    const settings = { slippageBps: 300, priorityLamports: 1_000n, maxPriceAgeSeconds: 60 };
    // one order of every trigger kind; on a valid clock of 1_501 the first expires and the others fire
    const everyKind = [
      expiring,
      order({ trigger: { kind: "price", op: "below", price: 2 }, settings }),
      order({ trigger: { kind: "event", event: "graduation" } }),
      order({ trigger: { kind: "time", at: 1_050 } }),
    ];
    const input = { mint: MINT, price: 1, priceSlot: 7, priceObservedAt: 1_490, lastEvent: { kind: "graduation" as const, at: 1_080 }, ...QUOTE };
    assert.deepEqual(everyKind.map((candidate) => evaluate(candidate, { ...input, now: 1_501 }).decision), [
      "expire", "fire", "fire", "fire",
    ]);
    // seconds as a non-negative safe integer: a missing, null, non-numeric, fractional, negative or unsafe clock
    for (const now of [undefined, null, NaN, Infinity, -1, 1_501.5, "1501", 2 ** 53]) {
      for (const candidate of everyKind) {
        assert.deepEqual(evaluate(candidate, { ...input, now } as never), refused, "now " + String(now));
      }
    }
    // an input that is no object at all names no mint, and is refused before its clock is read
    for (const market of [undefined, null, 7]) {
      assert.deepEqual(evaluate(expiring, market as never), { decision: "refuse", reason: "market input names no mint" });
    }
  });

  await t.test("CLAUDE-execution-011: a last event with no valid time is refused for every order", () => {
    const refused = { decision: "refuse", reason: "market input's last event has no valid time" };
    const graduation = order({ trigger: { kind: "event", event: "graduation" } });
    // seconds as a non-negative safe integer: a missing `at` used to fire the order
    for (const at of [undefined, null, NaN, Infinity, -1, 1_050.5, "1050"]) {
      const market = { mint: MINT, now: 1_100, lastEvent: { kind: "graduation", at } } as never;
      assert.deepEqual(evaluate(graduation, market), refused, "at " + String(at));
      // the input is refused as a whole: an order that never reads the event is not decided on it either
      assert.deepEqual(evaluate(order(), market), refused, "at " + String(at));
    }
    for (const lastEvent of [null, 7, "graduation"]) {
      assert.deepEqual(evaluate(graduation, { mint: MINT, now: 1_100, lastEvent } as never), refused);
    }
    // an event dated after the input's own clock has not happened yet
    assert.deepEqual(evaluate(graduation, { mint: MINT, now: 1_100, lastEvent: { kind: "graduation", at: 1_101 } }), {
      decision: "refuse", reason: "market input's last event is dated after its clock",
    });
    // at the clock's own second it has happened; and an absent event is not an invalid one
    assert.equal(evaluate(graduation, { mint: MINT, now: 1_100, lastEvent: { kind: "graduation", at: 1_100 } }).decision, "fire");
    assert.equal(evaluate(graduation, { mint: MINT, now: 1_100 }).decision, "wait");
    // the mint binding is still decided first
    assert.equal(
      evaluate(graduation, { mint: OTHER_MINT, now: 1_100, lastEvent: { kind: "graduation" } } as never).reason,
      "market input is for mint " + OTHER_MINT + ", not this order's mint",
    );
  });
});

test("a closed order is not re-evaluated", () => {
  assert.equal(evaluate(order({ status: "fired" }), { mint: MINT, now: 1_100 }).decision, "cancelled");
  assert.equal(evaluate(order({ status: "fired" }), { mint: OTHER_MINT, now: 1_100 }).decision, "cancelled");
  for (const status of ["fired", "cancelled", "expired"] as const) {
    assert.deepEqual(evaluate(order({ status }), { mint: MINT, now: 1_100 }), { decision: "cancelled", reason: "order is " + status });
  }
  // CLAUDE-execution-011: only those three exact strings close an order. A status that cannot be read
  // used to be answered "cancelled" ("order is undefined"): a definite state from a missing value.
  const unreadable = { decision: "refuse", reason: "invalid order: an order status must be open, fired, cancelled or expired" };
  for (const status of [undefined, null, "", "Open", "OPEN", "Fired", " fired", 7, true, {}, [], ["fired"]]) {
    assert.deepEqual(evaluate(order({ status: status as never }), { mint: MINT, now: 1_100 }), unreadable, "status " + JSON.stringify(status));
    // the guards of the input still decide first, as they do for an open order
    assert.deepEqual(evaluate(order({ status: status as never }), { mint: OTHER_MINT, now: 1_100 }), {
      decision: "refuse", reason: "market input is for mint " + OTHER_MINT + ", not this order's mint",
    });
    assert.deepEqual(evaluate(order({ status: status as never }), { mint: MINT } as never), {
      decision: "refuse", reason: "market input has no valid clock",
    });
  }
  // an entry with no fields at all has no status either: it is refused, not reported as closed
  for (const entry of [{}, []]) {
    assert.equal(evaluate(entry as never, { mint: MINT, now: 1_100 }).decision, "refuse");
  }
});

test("validation refuses impossible orders", async (t) => {
  assert.throws(() => validateOrder(order({ sizeLamports: 0n })), OrderError);
  assert.throws(() => validateOrder(order({ settings: { slippageBps: 20_000, priorityLamports: 1n } })), /slippage/);
  assert.throws(() => validateOrder(order({ trigger: { kind: "price", op: "below", price: 0 } })), /positive price/);
  assert.throws(
    () => validateOrder(order({ positionId: "p-1", side: "buy" })),
    /protective orders belong to sells/,
  );
  assert.doesNotThrow(() => validateOrder(order({ positionId: "p-1", side: "sell" })));

  const settings = { slippageBps: 300, priorityLamports: 1_000n, maxPriceAgeSeconds: 60 };
  // a fresh price of 10, and a graduation after every order below was created
  const market = {
    mint: MINT, now: 1_100, price: 10, priceSlot: 7, priceObservedAt: 1_090, lastEvent: { kind: "graduation" as const, at: 1_080 }, ...QUOTE,
  };

  await t.test("CLAUDE-execution-011: an order that cannot be read is refused, not fired, expired or left waiting", () => {
    // a stop "below 5" must wait at a price of 10; any `op` but the exact string used to be read as "above"
    const stop = { kind: "price", price: 5 };
    const unreadable: Array<[string, unknown]> = [
      ["a price trigger must say above or below", order({ side: "sell", settings, trigger: { ...stop, op: "Below" } as never })],
      ["a price trigger must say above or below", order({ side: "sell", settings, trigger: stop as never })],
      ["unknown trigger kind", order({ trigger: { kind: "limit" } as never })],
      ["unknown trigger kind", order({ trigger: {} as never })],
      ["an order needs a trigger", order({ trigger: null as never })],
      ["an event trigger must name migration or graduation", order({ trigger: { kind: "event", event: "Graduation" } as never })],
      ["a time trigger needs a finite timestamp", order({ trigger: { kind: "time" } as never })],
      ["a trailing stop must be an object when it is set", order({ side: "sell", settings, trailing: null as never })],
      ["an order side must be buy or sell", order({ side: "Sell" as never })],
      ["an order needs an id", order({ id: undefined as never })],
      ["an order needs a mint", { ...order(), mint: undefined }],
      ["an order needs a positive size", order({ sizeLamports: 1_000_000 as never })],
      ["an order needs settings", order({ settings: undefined as never })],
      ["slippage must be within 0..10000 bps", order({ settings: { slippageBps: 10_001, priorityLamports: 0n } })],
      // with no creation time the "event after the order existed" rule compared against nothing, and fired
      ["invalid order lifetime", order({ createdAt: undefined as never, trigger: { kind: "event", event: "graduation" } })],
      ["invalid order lifetime", order({ expiresAt: NaN })],
      ["invalid order lifetime", order({ expiresAt: null as never })],
      // a status that is not one of the four strings used to be read as closed, and skipped unreported
      ["an order status must be open, fired, cancelled or expired", order({ status: undefined as never })],
      ["an order status must be open, fired, cancelled or expired", order({ status: null as never })],
      ["an order status must be open, fired, cancelled or expired", order({ status: "Open" as never })],
    ];
    for (const [reason, candidate] of unreadable) {
      assert.throws(() => validateOrder(candidate as Order), { name: "OrderError", message: reason });
      assert.throws(() => validateOrder(candidate as Order, "keeper"), { name: "OrderError", message: reason });
      // an order with no mint is refused by the mint binding, which is checked first
      const expected = reason === "an order needs a mint"
        ? "market input is for mint " + MINT + ", not this order's mint" : "invalid order: " + reason;
      assert.deepEqual(evaluate(candidate as Order, market), { decision: "refuse", reason: expected }, reason);
    }
    for (const entry of [null, undefined, 7, "o-1"]) {
      assert.deepEqual(evaluate(entry as never, market), { decision: "refuse", reason: "not an order" });
      assert.throws(() => validateOrder(entry as never), { name: "OrderError", message: "an order must be an object" });
    }
  });

  await t.test("CLAUDE-execution-011: no missing or mistyped field makes an order fire, expire or throw", () => {
    // each of these fires or expires as written
    const due = [
      order(),
      order({ trigger: { kind: "price", op: "above", price: 2 }, settings }),
      order({ trigger: { kind: "event", event: "graduation" } }),
      order({ trigger: { kind: "time", at: 1_050 } }),
      order({ expiresAt: 1_050 }),
    ];
    assert.deepEqual(due.map((candidate) => evaluate(candidate, market).decision), ["fire", "fire", "fire", "fire", "expire"]);
    const junk = [undefined, null, NaN, "", -1, 1.5, {}, []];
    for (const candidate of due) {
      for (const field of ["id", "mint", "side", "sizeLamports", "trigger", "settings", "createdAt", "expiresAt", "status"]) {
        for (const value of junk) {
          if (field === "expiresAt" && value === undefined) continue; // no expiry is a valid order
          const decision = evaluate({ ...candidate, [field]: value } as never, market).decision;
          assert.equal(decision, "refuse", field + " = " + JSON.stringify(value) + " on " + candidate.trigger.kind);
        }
      }
      for (const field of ["mint", "now"]) {
        for (const value of junk) {
          const decision = evaluate(candidate, { ...market, [field]: value } as never).decision;
          assert.equal(decision, "refuse", "market " + field + " = " + JSON.stringify(value));
        }
      }
    }
  });

  await t.test("CLAUDE-execution-011: the keeper boundary reads the order; creation rules stay creation rules", () => {
    // exec-03 H2: the age-limit rule now holds at the keeper too. A price-dependent order with no age limit
    // used to be decided there and fired on a price of any age; it is refused instead.
    const ageRule = { decision: "refuse", reason: "invalid order: price-dependent orders require an explicit maximum price age" };
    for (const noAgeLimit of [
      order({ trigger: { kind: "price", op: "below", price: 20 } }),
      order({ side: "sell", trailing: { distanceBps: 500 } }),
    ]) {
      assert.throws(() => validateOrder(noAgeLimit), { name: "OrderError", message: "price-dependent orders require an explicit maximum price age" });
      assert.throws(() => validateOrder(noAgeLimit, "keeper"), { name: "OrderError", message: "price-dependent orders require an explicit maximum price age" });
      assert.deepEqual(evaluate(noAgeLimit, { mint: MINT, now: 1_100, price: 10 }), ageRule);
      assert.deepEqual(evaluate(noAgeLimit, { ...market, now: 3_000_000, priceObservedAt: 3_000_000 - 30 * 86_400 }), ageRule);
      // with any valid limit it is decided again
      assert.doesNotThrow(() => validateOrder({ ...noAgeLimit, settings }, "keeper"));
    }
    // tick() reports an invalid trailing distance itself and keeps a running stop's high-water mark
    // (keeper.test.ts), so the distance is not part of what evaluate refuses.
    const badDistance = order({ side: "sell", settings, trailing: { distanceBps: 0 } });
    assert.throws(() => validateOrder(badDistance), /invalid trailing distance/);
    assert.doesNotThrow(() => validateOrder(badDistance, "keeper"));
    const protectiveBuy = order({ positionId: "p-1", side: "buy" });
    assert.doesNotThrow(() => validateOrder(protectiveBuy, "keeper"));
    // each of the four statuses is a readable order at both boundaries
    for (const status of ["open", "fired", "cancelled", "expired"] as const) {
      assert.doesNotThrow(() => validateOrder(order({ status })));
      assert.doesNotThrow(() => validateOrder(order({ status }), "keeper"));
    }
    // a well-formed order of every kind passes both
    for (const candidate of [
      order(), order({ trigger: { kind: "time", at: 0 } }), order({ trigger: { kind: "event", event: "migration" } }),
      order({ side: "sell", positionId: "p-1", settings, trigger: { kind: "price", op: "above", price: 2 }, expiresAt: 1_000 }),
      order({ side: "sell", positionId: "p-1", settings, trailing: { distanceBps: 10_000 } }),
    ]) {
      assert.doesNotThrow(() => validateOrder(candidate));
      assert.doesNotThrow(() => validateOrder(candidate, "keeper"));
    }
  });

  await t.test("exec-03 Money 16 A: a buy with any trailing value is refused at creation and at the keeper", () => {
    const message = "trailing buys are not supported in v1";
    for (const trailing of [{ distanceBps: 500 }, { distanceBps: 0 }, null, {}, [], 7]) {
      // also with a position: the trailing rule is the one reported, before the protective-sell rule
      for (const extra of [{}, { positionId: "p-1" }, { trigger: { kind: "price" as const, op: "below" as const, price: 95 } }]) {
        const buy = order({ side: "buy", settings, trailing: trailing as never, ...extra });
        assert.throws(() => validateOrder(buy), { name: "OrderError", message }, JSON.stringify(trailing));
        assert.throws(() => validateOrder(buy, "keeper"), { name: "OrderError", message });
        assert.deepEqual(evaluate(buy, market), { decision: "refuse", reason: "invalid order: " + message });
      }
    }
    // trailing stops on sells are unchanged, and a buy with no trailing value is unchanged
    assert.doesNotThrow(() => validateOrder(order({ side: "sell", settings, trailing: { distanceBps: 500 } })));
    assert.doesNotThrow(() => validateOrder(order({ side: "buy", settings, trailing: undefined })));
  });

  await t.test("exec-03 M1: a trailing stop without a usable price waits on the price, never on its base trigger", () => {
    // its base trigger is immediate; without a usable price evaluate used to answer "fire" for it
    const trail = order({ side: "sell", settings, trailing: { distanceBps: 500 } });
    assert.deepEqual(evaluate(trail, { mint: MINT, now: 1_100 }), {
      decision: "wait", reason: "no price: the market input has no usable price", state: "no-price",
    });
    assert.equal(evaluate(trail, { ...market, priceObservedAt: 1_000 }).decision, "wait");
    assert.equal(evaluate(trail, { ...market, priceSlot: undefined }).decision, "wait");
    // expiry is still decided first
    assert.equal(evaluate({ ...trail, expiresAt: 1_050 }, { mint: MINT, now: 1_100 }).decision, "expire");
  });

  await t.test("exec-02 H1: a price-dependent order needs its quote binding and is decided only on that quote's price", () => {
    const required = "price-dependent orders require the quote mint, venue and pool they were set against";
    const stop = order({ side: "sell", settings, trigger: { kind: "price", op: "below", price: 20 } });
    const trail = order({ side: "sell", settings, trailing: { distanceBps: 500 } });
    for (const unbound of [{ ...stop, quote: undefined }, { ...trail, quote: undefined }]) {
      assert.throws(() => validateOrder(unbound), { name: "OrderError", message: required });
      assert.throws(() => validateOrder(unbound, "keeper"), { name: "OrderError", message: required });
      assert.deepEqual(evaluate(unbound, market), { decision: "refuse", reason: "invalid order: " + required });
      assert.equal(usablePrice(unbound, market), false);
    }
    // orders that never read a price need no binding
    for (const candidate of [order(), order({ trigger: { kind: "time", at: 0 } }), order({ trigger: { kind: "event", event: "graduation" } })]) {
      assert.doesNotThrow(() => validateOrder({ ...candidate, quote: undefined }));
      assert.doesNotThrow(() => validateOrder({ ...candidate, quote: undefined }, "keeper"));
    }
    // a binding that is set must name a quote mint, venue and pool as non-empty strings, on any order
    for (const quote of [null, 7, "SYNTHETIC-pool-A", {}, [], { ...QUOTE, pool: undefined }, { ...QUOTE, venue: "" }, { ...QUOTE, quoteMint: 7 }]) {
      for (const candidate of [stop, trail, order()]) {
        for (const boundary of ["creation", "keeper"] as const) {
          assert.throws(() => validateOrder({ ...candidate, quote } as never, boundary), {
            name: "OrderError", message: "a quote binding must name a quote mint, venue and pool",
          }, JSON.stringify(quote));
        }
      }
    }
    // the stop crosses at 10 on its own quote's price, and on no other
    assert.equal(evaluate(stop, market).decision, "fire");
    assert.equal(usablePrice(stop, market), true);
    const others: Array<[object, string]> = [
      [{ quoteMint: "SYNTHETIC-quote-usdc" }, "price quote asset is SYNTHETIC-quote-usdc, not this order's quote asset SYNTHETIC-quote-sol"],
      [{ venue: "pumpfun" }, "price venue is pumpfun, not this order's venue pumpswap"],
      [{ pool: "SYNTHETIC-pool-B" }, "price pool is SYNTHETIC-pool-B, not this order's pool SYNTHETIC-pool-A"],
      [{ quoteMint: undefined }, "price quote asset unknown: the market input does not name the quote asset of its price"],
      [{ venue: "" }, "price venue unknown: the market input does not name the venue of its price"],
      [{ pool: null }, "price pool unknown: the market input does not name the pool of its price"],
      [{ quoteMint: "" }, "price quote asset unknown: the market input does not name the quote asset of its price"],
      [{ pool: "" }, "price pool unknown: the market input does not name the pool of its price"],
      [{ mint: "" }, "market input names no mint"],
    ];
    for (const [labels, reason] of others) {
      for (const candidate of [stop, trail]) {
        assert.deepEqual(evaluate(candidate, { ...market, ...labels } as never), { decision: "refuse", reason });
        assert.equal(usablePrice(candidate, { ...market, ...labels } as never), false);
      }
    }
    // a direct caller of usablePrice gets no price for an order without a binding, whatever the input names
    assert.equal(usablePrice(order({ settings }), market), true);
    assert.equal(usablePrice(order({ settings, quote: undefined }), market), false);
    // expiry is decided on the clock first, and an input with no price has nothing to attribute: it waits
    assert.equal(evaluate({ ...stop, expiresAt: 1_050 }, { ...market, pool: "SYNTHETIC-pool-B" }).decision, "expire");
    assert.deepEqual(evaluate(stop, { mint: MINT, now: 1_100, pool: "SYNTHETIC-pool-B" }), {
      decision: "wait", reason: "no price: the market input has no usable price", state: "no-price",
    });
    // a stale price from another pool is refused, not left waiting as stale
    assert.equal(evaluate(stop, { ...market, priceObservedAt: 900, pool: "SYNTHETIC-pool-B" }).decision, "refuse");
    assert.equal(evaluate(stop, { ...market, priceObservedAt: 900 }).decision, "wait");
  });
});

test("a trailing stop tracks its high water mark and fires on the drawdown", async (t) => {
  let state = { highWater: 10, distanceBps: 1_000 };
  let result = evaluateTrailing(state, 12);
  state = result.updated;
  assert.equal(result.fire, false);
  assert.equal(state.highWater, 12);

  result = evaluateTrailing(state, 11);
  assert.equal(result.fire, false);

  result = evaluateTrailing(state, 10.5);
  assert.equal(result.fire, true);

  await t.test("test-exec-04 M2: a price exactly at the stop level fires", () => {
    // `<` used to pass every gated test (only the ungated CLAUDE-execution-009 review test caught it).
    // Each level below is exact in binary floating point, so the price is the tie and not an ulp away.
    for (const [highWater, distanceBps, level] of [[16, 2_500, 12], [100, 500, 95]] as const) {
      assert.equal(highWater * (1 - distanceBps / 10_000), level, "the stop level is exact");
      assert.deepEqual(evaluateTrailing({ highWater, distanceBps }, level), { updated: { highWater, distanceBps }, fire: true });
      assert.deepEqual(evaluateTrailing({ highWater, distanceBps }, level + 0.000001), { updated: { highWater, distanceBps }, fire: false });
    }
  });
});

test("AUD-046: invalid prices preserve the last valid high water", () => {
  const state = { highWater: 12, distanceBps: 1000 };
  for (const price of [NaN, Infinity, 0, -1]) {
    assert.deepEqual(evaluateTrailing(state, price), { updated: state, fire: false });
  }
  for (const highWater of [Infinity, NaN, -1, 0]) {
    const corrupt = { ...state, highWater };
    assert.deepEqual(evaluateTrailing(corrupt, 9), { updated: corrupt, fire: false });
  }
  assert.equal(evaluateTrailing(state, 9).fire, true);
});

test("AUD-052: numeric settings and timestamp domains are validated", () => {
  for (const overrides of [
    { settings: { slippageBps: 0.1, priorityLamports: 0n } }, { settings: { slippageBps: 0, priorityLamports: -1n } },
    { trigger: { kind: "price" as const, op: "above" as const, price: NaN } },
    { expiresAt: 999 }, { createdAt: Infinity },
  ]) assert.throws(() => validateOrder(order(overrides)), OrderError);
  // a sell with an age limit, so the distance itself is what is refused (a trailing buy is refused before it)
  assert.throws(() => validateOrder(order({ side: "sell", settings: AGED, trailing: { distanceBps: 0 } })), /invalid trailing distance/);
});

test("AUD-047: price-dependent order admission requires an explicit freshness limit", () => {
  for (const candidate of [order({ side: "sell", trailing: { distanceBps: 100 } }),
    order({ trigger: { kind: "price", op: "above", price: 2 } })]) {
    assert.throws(() => validateOrder(candidate), /maximum price age/);
    assert.throws(() => validateOrder(candidate, "keeper"), /maximum price age/); // exec-03 H2
    validateOrder({ ...candidate, settings: { ...candidate.settings, maxPriceAgeSeconds: 0 } });
  }
});
