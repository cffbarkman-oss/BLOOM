import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildOrderEvaluationDiagnostics,
  findOrderDiagnosticViolations,
  type OrderDiagnostic,
  type OrderEvaluationDiagnostics,
} from "../src/order-diagnostics.js";
import { OrderError, type Market, type Order, type OrderSettings } from "../src/orders.js";

// Synthetic fixtures only: no network, no keys, no clock and no real mint. Every price input is built
// by `priced`. Mutations this suite catches include making a price stale at its own limit
// (`>` to `>=` in the evaluator's age check) and letting `holdsBack` accept any batch decision.
const MINT = "SYNTHETIC-mint-A";
const OTHER_MINT = "SYNTHETIC-mint-B";
const QUOTE = { quoteMint: "SYNTHETIC-quote-sol", venue: "pumpswap", pool: "SYNTHETIC-pool-A" };
const AGED: OrderSettings = { slippageBps: 300, priorityLamports: 1_000n, maxPriceAgeSeconds: 60 };
const NOW = 1_100;
const THREW = "the order or the market input threw when read";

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
function priced(price: unknown, age = 10, now = NOW): Market {
  return { mint: MINT, now, price: price as number, priceSlot: 7, priceObservedAt: now - age, ...QUOTE };
}

const below = (id: string, price = 2, overrides: Partial<Order> = {}): Order =>
  order(id, { trigger: { kind: "price", op: "below", price }, ...overrides });
const above = (id: string, price = 2, overrides: Partial<Order> = {}): Order =>
  order(id, { trigger: { kind: "price", op: "above", price }, ...overrides });

/** Runs the diagnostics and requires a clean report: conserved, and no broken fail-closed rule. */
function diagnose(orders: readonly unknown[], market: unknown, settings?: unknown): OrderEvaluationDiagnostics {
  const report = buildOrderEvaluationDiagnostics(orders as Order[], market as Market, settings as never);
  assert.deepEqual(report.violations, []);
  assert.equal(report.conserved, true);
  assert.equal(report.total, orders.length);
  assert.deepEqual(report.orders.map((d) => d.position), Array.from({ length: orders.length }, (_, i) => i));
  return report;
}

function at(report: OrderEvaluationDiagnostics, position: number): OrderDiagnostic {
  const diagnostic = report.orders[position];
  assert.ok(diagnostic, "no diagnostic at position " + position);
  return diagnostic;
}

/** Decision and wait state ("" if none) of the order alone, then of the order in the batch. */
function views(diagnostic: OrderDiagnostic): [string, string, string, string] {
  const { evaluation, batch } = diagnostic;
  return [evaluation.decision, evaluation.state ?? "", batch.decision, batch.state ?? ""];
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key]);
  }
  return value;
}

test("an empty batch gives an empty conserved report", () => {
  const report = diagnose([], priced(2));
  assert.deepEqual(report.totals, { fire: 0, wait: 0, expire: 0, cancelled: 0, refuse: 0 });
  assert.deepEqual(report.waitCauses, {
    "not-met": 0, "no-price": 0, "stale-price": 0, "price-age-unknown": 0, "source-cannot-observe": 0, "high-water-mark-unknown": 0,
  });
  assert.deepEqual([report.usablePrices, report.creationRejected, report.keeperRejected, report.diverged], [0, 0, 0, 0]);
  assert.deepEqual(report.orders, []);
  assert.deepEqual(report.summary.results, []);
});

test("a price exactly at its age limit is usable, and one second older it is stale", () => {
  const atLimit = at(diagnose([below("limit")], priced(2, 60)), 0);
  assert.deepEqual(atLimit.price, { usable: true, cause: "usable", ageSeconds: 60, limitSeconds: 60 });
  assert.deepEqual(views(atLimit), ["fire", "", "fire", ""]);
  assert.equal(atLimit.evaluation.reason, "price 2 crossed 2");

  const report = diagnose([below("limit")], priced(2, 61));
  const stale = at(report, 0);
  assert.deepEqual(stale.price, { usable: false, cause: "stale-price", ageSeconds: 61, limitSeconds: 60 });
  // a stale price is never "not-met": the condition was not checked (exec-03, M1)
  assert.deepEqual(views(stale), ["wait", "stale-price", "wait", "stale-price"]);
  assert.equal(stale.batch.reason, "stale price: observed at 1039, more than 60 s before 1100");
  assert.deepEqual(report.totals, { fire: 0, wait: 1, expire: 0, cancelled: 0, refuse: 0 });
  assert.equal(report.waitCauses["stale-price"], 1);
  assert.equal(report.usablePrices, 0);
});

test("invalid prices are never usable and hold every price trigger", () => {
  const prices: unknown[] = [0, -1, Number.NaN, Number.POSITIVE_INFINITY, "2", undefined, 2n];
  for (const value of prices) {
    const report = diagnose([below("limit"), order("now")], priced(value));
    const limit = at(report, 0);
    assert.deepEqual(limit.price, { usable: false, cause: "no-price" }, String(value));
    assert.deepEqual(views(limit), ["wait", "no-price", "wait", "no-price"], String(value));
    assert.equal(limit.evaluation.reason, "no price: the market input has no usable price");
    // an immediate order needs no price, so it fires on the same input and breaks no rule
    const now = at(report, 1);
    assert.deepEqual([now.priceDependent, now.price.usable, now.evaluation.decision], [false, false, "fire"]);
    assert.equal(report.waitCauses["no-price"], 1);
  }
});

test("a price with no judgeable age is never usable", () => {
  const cases: Array<[string, Market]> = [
    ["dated after the clock", { ...priced(2), priceObservedAt: NOW + 1 }],
    ["no slot", { ...priced(2), priceSlot: undefined }],
    ["fractional observation time", { ...priced(2), priceObservedAt: 1_090.5 }],
    ["negative clock", { ...priced(2), now: -1, priceObservedAt: -11 }],
  ];
  for (const [label, market] of cases) {
    const diagnostic = at(diagnose([above("take-profit", 1)], market), 0);
    assert.deepEqual(diagnostic.price, { usable: false, cause: "price-age-unknown" }, label);
    if (label === "negative clock") {
      assert.deepEqual(views(diagnostic), ["refuse", "", "refuse", ""], label);
      assert.equal(diagnostic.evaluation.reason, "market input has no valid clock");
    } else {
      assert.deepEqual(views(diagnostic), ["wait", "price-age-unknown", "wait", "price-age-unknown"], label);
      // the full text is pinned by orders.test.ts; here the prefix and the batch's agreement
      assert.ok(diagnostic.evaluation.reason.startsWith("price age unknown: "), label);
      assert.equal(diagnostic.batch.reason, diagnostic.evaluation.reason, label);
    }
  }
  // An order with no limit of its own admits no price at all (H2). A price order is refused;
  // an immediate one still fires, since it reads no price.
  const unlimited: OrderSettings = { slippageBps: 300, priorityLamports: 1_000n };
  const report = diagnose([below("limit", 2, { settings: unlimited }), order("now", { settings: unlimited })], priced(2));
  assert.deepEqual(at(report, 0).price, { usable: false, cause: "price-age-unknown" });
  assert.equal(at(report, 0).evaluation.reason, "invalid order: price-dependent orders require an explicit maximum price age");
  assert.deepEqual(at(report, 1).price, { usable: false, cause: "price-age-unknown" });
  assert.deepEqual(views(at(report, 1)), ["fire", "", "fire", ""]);
});

test("a price from another mint, quote asset, venue or pool is never this order's own price", () => {
  const cases: Array<[string, Market, string, string]> = [
    ["other mint", { ...priced(2), mint: OTHER_MINT }, "other-mint", "market input is for mint SYNTHETIC-mint-B, not this order's mint"],
    ["no mint", { ...priced(2), mint: "" }, "no-market-mint", "market input names no mint"],
    ["unnamed venue", { ...priced(2), venue: undefined }, "quote-unknown",
      "price venue unknown: the market input does not name the venue of its price"],
    ["other pool", { ...priced(2), pool: "SYNTHETIC-pool-B" }, "quote-mismatch", "price pool is SYNTHETIC-pool-B, not this order's pool SYNTHETIC-pool-A"],
    ["other quote asset", { ...priced(2), quoteMint: "SYNTHETIC-quote-usdc" }, "quote-mismatch",
      "price quote asset is SYNTHETIC-quote-usdc, not this order's quote asset SYNTHETIC-quote-sol"],
  ];
  for (const [label, market, cause, reason] of cases) {
    const diagnostic = at(diagnose([below("limit")], market), 0);
    assert.deepEqual(diagnostic.price, { usable: false, cause }, label);
    assert.deepEqual(views(diagnostic), ["refuse", "", "refuse", ""], label);
    assert.equal(diagnostic.evaluation.reason, reason, label);
    assert.equal(diagnostic.batch.reason, reason, label);
  }
  // an order with no quote binding reads no price; only a price-dependent one is refused for it
  const unbound = diagnose([order("now", { quote: undefined }), below("limit", 2, { quote: undefined })], priced(2));
  assert.deepEqual(at(unbound, 0).price, { usable: false, cause: "no-quote-binding" });
  assert.deepEqual(views(at(unbound, 0)), ["fire", "", "fire", ""]);
  assert.deepEqual(at(unbound, 1).keeper, {
    valid: false, reason: "price-dependent orders require the quote mint, venue and pool they were set against",
  });
  assert.equal(at(unbound, 1).evaluation.decision, "refuse");
});

test("validateOrder rejections are reported per boundary with their reasons", () => {
  const unreadable = order("getter");
  Object.defineProperty(unreadable, "id", { get() { throw new Error("unreadable id"); }, enumerable: true });
  const batch: unknown[] = [
    order("slippage", { settings: { ...AGED, slippageBps: 10_001 } }),
    order("trail-zero", { trailing: { distanceBps: 0 } }),
    order("protect-buy", { side: "buy", positionId: "SYNTHETIC-position" }),
    order("trail-buy", { side: "buy", trailing: { distanceBps: 500 } }),
    order("status", { status: "Open" as never }),
    null,
    unreadable,
    order("closed-bad", { status: "fired", settings: { ...AGED, slippageBps: -1 } }),
    order("fine"),
  ];
  const report = diagnose(batch, priced(2));
  const reasons = (check: OrderDiagnostic["creation"]): string => (check.valid ? "" : check.reason);
  assert.deepEqual(report.orders.map((d) => [d.orderId, reasons(d.creation), reasons(d.keeper)]), [
    ["slippage", "slippage must be within 0..10000 bps", "slippage must be within 0..10000 bps"],
    ["trail-zero", "invalid trailing distance", ""],
    ["protect-buy", "protective orders belong to sells; a buy cannot protect a position", ""],
    ["trail-buy", "trailing buys are not supported in v1", "trailing buys are not supported in v1"],
    ["status", "an order status must be open, fired, cancelled or expired", "an order status must be open, fired, cancelled or expired"],
    ["", "an order must be an object", "an order must be an object"],
    ["", "the order threw when read", "the order threw when read"],
    ["closed-bad", "slippage must be within 0..10000 bps", "slippage must be within 0..10000 bps"],
    ["fine", "", ""],
  ]);
  assert.deepEqual([report.creationRejected, report.keeperRejected], [8, 6]);
  // a closed order stays closed even when it cannot be read. Every other keeper rejection is a refusal.
  assert.deepEqual(report.orders.map((d) => d.evaluation.decision),
    ["refuse", "fire", "fire", "refuse", "refuse", "refuse", "refuse", "cancelled", "fire"]);
  assert.equal(at(report, 6).evaluation.reason, "invalid order: unreadable id");
  // the batch adds the trailing-distance rule the keeper applies outside `evaluate`
  assert.deepEqual([at(report, 1).batch.decision, at(report, 1).batch.reason], ["refuse", "invalid trailing distance 0 bps"]);
  assert.deepEqual(report.totals, { fire: 2, wait: 0, expire: 0, cancelled: 1, refuse: 6 });
});

test("every trigger kind fires exactly at its boundary and not before", () => {
  const batch = [
    order("now"),
    below("limit"),
    above("take-profit"),
    order("timed", { trigger: { kind: "time", at: NOW } }),
    order("migration", { trigger: { kind: "event", event: "migration" } }),
    order("late", { trigger: { kind: "event", event: "migration" }, createdAt: 1_080 }),
  ];
  const ready = diagnose(batch, { ...priced(2), lastEvent: { kind: "migration", at: 1_080 } });
  assert.deepEqual(ready.orders.map((d) => [d.orderId, ...views(d)]), [
    ["now", "fire", "", "fire", ""],
    ["limit", "fire", "", "fire", ""],
    ["take-profit", "fire", "", "fire", ""],
    ["timed", "fire", "", "fire", ""],
    ["migration", "fire", "", "fire", ""],
    // the event happened in the second the order was created: not after it
    ["late", "wait", "not-met", "wait", "not-met"],
  ]);
  assert.equal(at(ready, 5).evaluation.reason, "the migration happened before this order was created");
  assert.deepEqual(ready.totals, { fire: 5, wait: 1, expire: 0, cancelled: 0, refuse: 0 });

  // one second earlier, with the price a hair above 2 and no event
  const early = diagnose(
    [below("limit"), above("take-profit"), order("timed", { trigger: { kind: "time", at: NOW } })],
    priced(2.0000001, 10, NOW - 1),
  );
  assert.deepEqual(early.orders.map((d) => [d.orderId, ...views(d)]), [
    ["limit", "wait", "not-met", "wait", "not-met"],
    ["take-profit", "fire", "", "fire", ""],
    ["timed", "wait", "not-met", "wait", "not-met"],
  ]);
  assert.equal(at(early, 0).evaluation.reason, "price 2.0000001 has not crossed 2");
  assert.equal(at(early, 2).evaluation.reason, "scheduled for 1100");
  const short = at(diagnose([above("take-profit")], priced(1.9999999)), 0);
  assert.deepEqual(views(short), ["wait", "not-met", "wait", "not-met"]);
  assert.equal(early.diverged, 0);
});

test("the batch only holds orders back and diverged counts each case", () => {
  const batch = [order("dup"), order("dup"), order("trailing", { trailing: { distanceBps: 500 } }), order("plain")];
  const report = diagnose(batch, priced(2, 10));
  assert.deepEqual(report.orders.map((d) => [d.orderId, ...views(d)]), [
    ["dup", "fire", "", "refuse", ""],
    ["dup", "fire", "", "refuse", ""],
    ["trailing", "fire", "", "wait", "high-water-mark-unknown"],
    ["plain", "fire", "", "fire", ""],
  ]);
  assert.equal(at(report, 0).batch.reason, "order id dup is passed more than once in this batch");
  assert.equal(report.diverged, 3);
  assert.equal(report.waitCauses["high-water-mark-unknown"], 1);

  // a batch limit of 5 s tightens the order's own limit of 60 s; `evaluate` alone uses 60 s
  const tight = diagnose([below("tight"), order("plain")], priced(2, 10), { maxPriceAgeSeconds: 5 });
  assert.deepEqual(tight.orders.map((d) => [d.orderId, ...views(d)]), [
    ["tight", "fire", "", "wait", "stale-price"],
    ["plain", "fire", "", "fire", ""],
  ]);
  assert.equal(at(tight, 0).batch.reason, "stale price: observed at 1090, more than 5 s before 1100");
  assert.deepEqual(at(tight, 0).price, { usable: true, cause: "usable", ageSeconds: 10, limitSeconds: 60 });
  assert.deepEqual([tight.diverged, tight.waitCauses["stale-price"]], [1, 1]);

  // settings that cannot be read refuse every open order in the batch, never a closed one
  const unread = diagnose([order("open"), order("done", { status: "cancelled" })], priced(2), "five");
  assert.deepEqual(unread.orders.map((d) => [d.orderId, ...views(d)]), [
    ["open", "fire", "", "refuse", ""],
    ["done", "cancelled", "", "cancelled", ""],
  ]);
  assert.equal(at(unread, 0).batch.reason, "batch settings cannot be read");
  assert.equal(unread.diverged, 1);
});

test("totals are conserved over a mixed batch", () => {
  const batch = [
    order("fire"),
    below("wait", 1),
    order("expire", { expiresAt: NOW - 1 }),
    order("closed", { status: "expired" }),
    order("refuse", { mint: OTHER_MINT }),
    order("source", { trigger: { kind: "event", event: "migration" } }),
    order("fire-2", { trigger: { kind: "time", at: NOW - 50 } }),
  ];
  const report = diagnose(batch, { ...priced(2), migrationSupport: "unsupported" });
  assert.deepEqual(report.totals, { fire: 2, wait: 2, expire: 1, cancelled: 1, refuse: 1 });
  const listed = Object.values(report.totals).reduce((sum, count) => sum + count, 0);
  assert.equal(listed, report.total);
  assert.equal(report.total, 7);
  assert.deepEqual(report.summary.fireable, ["fire", "fire-2"]);
  assert.deepEqual(report.summary.waiting, ["wait", "source"]);
  // the order is for mint B, and the reason names the input's mint A
  assert.deepEqual(report.summary.refused, [{ orderId: "refuse", position: 4, reason: "market input is for mint SYNTHETIC-mint-A, not this order's mint" }]);
  assert.deepEqual(report.waitCauses, {
    "not-met": 1, "no-price": 0, "stale-price": 0, "price-age-unknown": 0, "source-cannot-observe": 1, "high-water-mark-unknown": 0,
  });
  // the totals are the batch view counted per order: each order is counted once
  for (const decision of ["fire", "wait", "expire", "cancelled", "refuse"] as const) {
    assert.equal(report.orders.filter((d) => d.batch.decision === decision).length, report.totals[decision], decision);
  }
  // usable prices: all but the other mint's order
  assert.equal(report.usablePrices, 6);
});

test("the report is pure and gives one report per input", () => {
  const batch = deepFreeze([below("limit"), order("trailing", { trailing: { distanceBps: 500 } }), order("dup"), order("dup")]);
  const market = deepFreeze({ ...priced(2), lastEvent: { kind: "graduation" as const, at: 1_050 } });
  const settings = deepFreeze({ maxPriceAgeSeconds: 30 });
  const before = structuredClone([batch, market, settings]);
  const first = buildOrderEvaluationDiagnostics(batch, market, settings);
  const second = buildOrderEvaluationDiagnostics(batch, market, settings);
  assert.deepEqual(second, first);
  assert.notEqual(second.orders, first.orders);
  assert.deepEqual([batch, market, settings], before);
  assert.deepEqual(first.violations, []);
  assert.equal(first.diverged, 3);
});

test("a batch that is not an array throws an OrderError like the summary", () => {
  for (const value of [undefined, null, "orders", { length: 1, 0: order("x") }]) {
    assert.throws(() => buildOrderEvaluationDiagnostics(value as never, priced(2)), (error: unknown) =>
      error instanceof OrderError && error.message === "an order batch must be an array");
  }
});

test("an order or input that throws or is missing is reported, never thrown", () => {
  const throwingClock = { ...priced(2) } as Market;
  Object.defineProperty(throwingClock, "now", { get() { throw new Error("clock"); } });
  const report = diagnose([below("limit"), order("now")], throwingClock);
  for (const diagnostic of report.orders) {
    assert.deepEqual(diagnostic.price, { usable: false, cause: "unreadable" });
    assert.deepEqual(views(diagnostic), ["refuse", "", "refuse", ""]);
    assert.deepEqual([diagnostic.evaluation.reason, diagnostic.batch.reason], [THREW, THREW]);
  }

  // a missing batch entry, and a market input that is not an object
  const holes = diagnose([undefined, order("now")], null);
  assert.deepEqual(at(holes, 0).price, { usable: false, cause: "no-market-mint" });
  assert.deepEqual([at(holes, 0).evaluation.reason, at(holes, 0).batch.reason], ["not an order", "not an order"]);
  assert.equal(at(holes, 0).orderId, "");
  assert.deepEqual(at(holes, 1).price, { usable: false, cause: "no-market-mint" });
  assert.equal(at(holes, 1).evaluation.reason, "market input names no mint");
  const hole = at(diagnose([undefined], priced(2)), 0);
  assert.deepEqual([hole.price.cause, hole.priceDependent], ["unreadable", false]);
});

test("each broken fail-closed rule is found and named", () => {
  const report = diagnose([below("limit"), order("now")], priced(2, 61));
  const stale = at(report, 0);
  assert.deepEqual(findOrderDiagnosticViolations(report.orders, report.summary), []);
  const check = (diagnostic: OrderDiagnostic, summary = report.summary): Array<[string, number | null, string]> =>
    findOrderDiagnosticViolations([diagnostic, at(report, 1)], summary).map((v) => [v.kind, v.position, v.detail]);

  assert.deepEqual(check({ ...stale, evaluation: { decision: "fire", reason: "forced" } }), [
    ["fire-without-usable-price", 0, "evaluate fires on a price that is stale-price"],
  ]);
  assert.deepEqual(check({ ...stale, batch: { decision: "wait", reason: "forced", state: "not-met" } }), [
    ["not-met-without-usable-price", 0, "batch waits as not-met on a price that is stale-price"],
  ]);
  assert.deepEqual(check({ ...stale, price: { ...stale.price, usable: true } }), [
    ["price-cause-mismatch", 0, "usablePrice says true but the cause is stale-price"],
  ]);
  assert.deepEqual(check({ ...stale, keeper: { valid: false, reason: "forced" } }), [
    ["decided-while-invalid", 0, "evaluate decides wait on an order the keeper boundary rejects"],
    ["decided-while-invalid", 0, "batch decides wait on an order the keeper boundary rejects"],
  ]);
  for (const [alone, inBatch] of [["wait", "fire"], ["wait", "expire"], ["refuse", "wait"], ["expire", "wait"], ["cancelled", "fire"]] as const) {
    const looser: OrderDiagnostic = {
      ...stale, priceDependent: false, evaluation: { decision: alone, reason: "a" }, batch: { decision: inBatch, reason: "b" },
    };
    assert.deepEqual(check(looser), [
      ["batch-looser-than-evaluate", 0, "the batch decides " + inBatch + " where evaluate decides " + alone],
    ]);
  }
  // a summary that drops a listed id, reorders its results, or loses a result no longer conserves the batch
  const summaries = [
    { ...report.summary, fireable: [] },
    { ...report.summary, results: [...report.summary.results].reverse() },
    { ...report.summary, results: report.summary.results.slice(0, 1) },
    { ...report.summary, refused: [{ orderId: "now", reason: "forced", position: 1 }] },
  ];
  for (const summary of summaries) {
    assert.deepEqual(check(stale, summary), [
      ["totals-not-conserved", null, "the batch lists do not hold each of the 2 orders exactly once"],
    ]);
  }
  // a refusal listed with a reason its result does not give
  const refusing = diagnose([order("other", { mint: OTHER_MINT })], priced(2));
  const altered = { ...refusing.summary, refused: [{ ...refusing.summary.refused[0], reason: "forced" }] };
  assert.deepEqual(findOrderDiagnosticViolations(refusing.orders, altered).map((v) => v.kind), ["totals-not-conserved"]);
});
