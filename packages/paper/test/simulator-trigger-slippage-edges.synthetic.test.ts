import assert from "node:assert/strict";
import test from "node:test";
import { FrontierPendingError } from "@bark/frontier";
import {
  CalibratedSimulator, CONSTANT_PRODUCT_IMPACT_MODEL, constantProductDisclosure, constantProductQuoteUnits,
  evaluatePaperTrigger, PAPER_TRIGGER_BARK_FEE_BPS, ReferenceSimulator, referenceDisclosure, simulateConstantProductFill,
  type ConstantProductReserves, type FillRejectionReason, type PaperOrder, type PaperPriceObservation,
  type PaperQuoteInput, type PaperTriggerOrder, type PaperTriggerRefusal,
} from "../src/index.js";
import { simulationOrder, simulationQuote } from "./fixtures/simulator.synthetic.js";

const seed = 42;
const delay = referenceDisclosure(seed).latencyModel.delayMs;
const lastSafeStart = Number.MAX_SAFE_INTEGER - delay;
const nonFinite = [NaN, Infinity, -Infinity];

function observed<T>(value: T) {
  return { status: "observed", value } as const;
}

test("quote refusals preserve inputs and calibration stays pending across malformed states", () => {
  const order = simulationOrder(seed, "sell");
  const value = simulationQuote(order);
  const reference = new ReferenceSimulator(seed);
  const calibrated = new CalibratedSimulator({ describe: () => assert.fail("unexpected calibration read") });
  const cases: [unknown, FillRejectionReason][] = [
    [{ status: "unknown", value }, "unknown-quote"],
    [{ status: "unavailable", reason: "synthetic outage", value }, "unavailable-quote"],
    [{ status: "stale", value }, "invalid-quote"],
    [observed(undefined), "invalid-quote"],
    [observed({ ...value, baseUnits: value.baseUnits - 1n }), "quote-mismatch"],
    [observed({ ...value, baseAssetId: "foreign" }), "quote-mismatch"],
    [observed({ ...value, requestId: "other", allInQuoteUnits: 0n }), "quote-mismatch"],
    [observed({ ...value, allInQuoteUnits: 0n }), "invalid-quote"],
    [observed({ ...value, quotedAtMs: 1.5 }), "invalid-quote"],
  ];
  for (const bad of nonFinite) {
    cases.push(
      [observed({ ...value, baseUnits: bad }), "quote-mismatch"],
      [observed({ ...value, allInQuoteUnits: bad }), "invalid-quote"],
      [observed({ ...value, quotedAtMs: bad }), "invalid-quote"],
    );
  }
  for (const [raw, reason] of cases) {
    const quote = raw as PaperQuoteInput;
    const before = structuredClone({ order, quote });
    const result = reference.simulate(order, quote);
    assert.deepEqual({ order, quote }, before);
    assert.equal(result.status, "rejected");
    assert.equal(result.reason, reason);
    assert.equal("fill" in result, false);

    // Calibration has no rejection result until F15 is resolved.
    assert.throws(() => calibrated.simulate(order, quote), error =>
      error instanceof FrontierPendingError && error.item === "F15" && error.question === "Q09" &&
      error.site === "@bark/paper.CalibratedSimulator.simulate");
    assert.deepEqual({ order, quote }, before);
  }
});

test("either timestamp can exhaust the reference fill delay", () => {
  const order = simulationOrder(seed);
  const quote = simulationQuote(order);
  const simulator = new ReferenceSimulator(seed);
  for (const clock of ["order", "quote"] as const) {
    const run = (time: number) => simulator.simulate(
      { ...order, createdAtMs: clock === "order" ? time : time - 1 }, // a quote must stay near its order
      observed(clock === "quote" ? { ...quote, quotedAtMs: time } : quote),
    );
    const edge = run(lastSafeStart);
    assert.equal(edge.status, "filled");
    assert.equal(edge.fill.filledAtMs, Number.MAX_SAFE_INTEGER);
    const overflow = run(lastSafeStart + 1);
    assert.equal(overflow.status, "rejected");
    assert.equal(overflow.reason, "invalid-quote");
  }
});

const triggerUnits = (1n << 80n) + 1n;
function triggerOrder(side: PaperOrder["side"], kind: "limit" | "stop"): PaperTriggerOrder {
  return { ...simulationOrder(seed, side), baseUnits: 3n, trigger: { kind, quoteUnits: triggerUnits } };
}

function price(order: PaperTriggerOrder, observedAtMs: number, ticks = 0n) {
  return observed({
    baseAssetId: order.baseAssetId, observedAtMs, source: "synthetic-feed",
    baseUnits: 3n * order.baseUnits, quoteUnits: 3n * order.trigger.quoteUnits + ticks,
  });
}

test("a one-tick miss precedes exact fractional equality in every trigger direction", () => {
  assert.equal(PAPER_TRIGGER_BARK_FEE_BPS, 0);
  for (const [side, kind, miss] of [
    ["buy", "limit", 1n], ["sell", "limit", -1n], ["buy", "stop", -1n], ["sell", "stop", 1n],
  ] as const) {
    const order = triggerOrder(side, kind);
    const start = order.createdAtMs;
    const tie = price(order, start + 1);
    const series = [
      price(order, start - 1), price(order, start, miss), { status: "unknown" }, tie, price(order, start + 2, -miss),
    ] as const;
    const policy = { atMs: start + 2, maxObservationAgeMs: 1 };
    const result = evaluatePaperTrigger(order, series, policy);
    assert.deepEqual(result, evaluatePaperTrigger(order, series, policy));
    assert.equal(result.status, "triggered");
    const { receipt } = result;
    assert.deepEqual(receipt.observation, tie.value);
    assert.equal(receipt.previousObservedAtMs, start);
    assert.equal(receipt.crossing, "at-trigger");
    assert.equal(receipt.fill.filledAtMs, start + 1 + delay);
    assert.equal(receipt.fill.quoteUnits, triggerUnits);
    assert.equal(receipt.adverseQuoteUnits, 0n);
    assert.equal(receipt.barkFeeBps, 0);
    assert.equal(receipt.otherCosts, "not-modelled");
  }
});

test("the first bad observation overrides a crossing even across missing readings", () => {
  const order = triggerOrder("buy", "stop");
  const atMs = order.createdAtMs + 2;
  const crossing = price(order, atMs - 1);
  const point = price(order, atMs).value;
  const cases: [PaperPriceObservation, PaperTriggerRefusal][] = [
    [observed({ ...point, baseAssetId: "foreign" }), "asset-mismatch"],
    [price(order, atMs - 1), "not-ascending"],
    [price(order, atMs - 2), "not-ascending"],
    [price(order, atMs + 1), "future-observation"],
    [observed({ ...point, baseUnits: -1n }), "invalid-observation"],
    [observed({ ...point, quoteUnits: -1n }), "invalid-observation"],
    [observed({ ...point, source: " " }), "invalid-observation"],
    [{ status: "unavailable", reason: " " }, "invalid-observation"],
  ];
  for (const time of [...nonFinite, Number.MAX_SAFE_INTEGER + 1, atMs - 0.5]) {
    cases.push([price(order, time), "invalid-observation"]);
  }
  for (const [bad, reason] of cases) {
    const result = evaluatePaperTrigger(order, [
      crossing, { status: "unknown" }, { status: "unavailable", reason: "synthetic gap" }, bad, price(order, atMs + 2),
    ], { atMs, maxObservationAgeMs: 1 });
    assert.equal(result.status, "refused");
    assert.equal(result.position, 3);
    assert.equal(result.reason, reason);
    assert.equal("receipt" in result, false);
  }
});

test("trigger timestamps include the last safe millisecond before latency overflow", () => {
  const order = triggerOrder("sell", "limit");
  const run = (atMs: number) => evaluatePaperTrigger(order, [
    price(order, atMs - 1, -1n), price(order, atMs),
  ], { atMs, maxObservationAgeMs: 1 });
  const edge = run(lastSafeStart);
  assert.equal(edge.status, "triggered");
  assert.equal(edge.receipt.fill.filledAtMs, Number.MAX_SAFE_INTEGER);
  const overflow = run(lastSafeStart + 1);
  assert.equal(overflow.status, "refused");
  assert.equal(overflow.position, 1);
  assert.equal(overflow.reason, "invalid-observation");
});

// Synthetic pool with an integral mid price in fictional cents.
const baseReserve = 12n << 60n;
const mid = 101n;
function pool(order: PaperOrder): ConstantProductReserves {
  return {
    baseAssetId: order.baseAssetId, baseReserve, quoteReserve: baseReserve * mid,
    observedAtMs: order.createdAtMs, sourceReference: "synthetic-pool",
  };
}

test("invalid amounts fail at the order, quote or reserve boundary", () => {
  for (const side of ["buy", "sell"] as const) {
    const order = { ...simulationOrder(seed, side), baseUnits: 1n };
    const quote = observed(simulationQuote(order, mid));
    const reserves = pool(order);
    for (const raw of [0n, -1n, 1, ...nonFinite]) {
      const bad = raw as bigint; // Exercise malformed runtime inputs without coercion.
      assert.equal(constantProductQuoteUnits(side, bad, baseReserve, mid), null);
      assert.equal(constantProductQuoteUnits(side, 1n, bad, mid), null);
      assert.equal(constantProductQuoteUnits(side, 1n, baseReserve, bad), null);

      const invalid = { ...order, baseUnits: bad };
      assert.throws(
        () => simulateConstantProductFill(seed, invalid, observed(simulationQuote(invalid)), observed(reserves)),
        { name: "TypeError", message: "Invalid paper order" },
      );
      for (const [input, liquidity, reason] of [
        [observed(simulationQuote(order, bad)), reserves, "invalid-quote"],
        [quote, { ...reserves, baseReserve: bad }, "invalid-reserves"],
        [quote, { ...reserves, quoteReserve: bad }, "invalid-reserves"],
      ] as const) {
        const result = simulateConstantProductFill(seed, order, input, observed(liquidity));
        assert.equal(result.status, "rejected");
        assert.equal(result.reason, reason);
        assert.equal("fill" in result, false);
        assert.deepEqual(result.disclosure, constantProductDisclosure(seed));
      }
    }
  }
});

test("exact-base fills conserve the reserve product with minimal rounding and increasing unit impact", () => {
  assert.equal(CONSTANT_PRODUCT_IMPACT_MODEL, "constant-product-exact-base-v1");
  const disclosure = constantProductDisclosure(seed);
  assert.equal(disclosure.impactModel, CONSTANT_PRODUCT_IMPACT_MODEL);
  for (const side of ["buy", "sell"] as const) {
    let previous: { size: bigint; impact: bigint } | undefined;
    for (const size of [1n, baseReserve / 12n, baseReserve / 4n, baseReserve / 2n, baseReserve - 1n]) {
      const order = { ...simulationOrder(seed, side), baseUnits: size };
      const reserves = pool(order);
      const reference = size * mid;
      const quote = constantProductQuoteUnits(side, size, baseReserve, reference);
      assert.ok(quote);
      const input = observed(simulationQuote(order, reference));
      const result = simulateConstantProductFill(seed, order, input, observed(reserves));
      assert.equal(result.status, "filled");
      const { fill } = result;
      assert.deepEqual(result.disclosure, disclosure);
      assert.deepEqual(fill.disclosure, disclosure);
      assert.equal(fill.impact.model, CONSTANT_PRODUCT_IMPACT_MODEL);
      assert.equal(fill.impact.addedFeeBps, 0);
      assert.equal(fill.baseUnits, size);
      assert.equal(fill.quoteUnits, quote.quoteUnits);

      // One more cent in the trader's favour must break the invariant.
      const k = baseReserve * reserves.quoteReserve;
      const x = side === "buy" ? baseReserve - size : baseReserve + size;
      const y = side === "buy" ? reserves.quoteReserve + fill.quoteUnits : reserves.quoteReserve - fill.quoteUnits;
      assert.ok(x * y >= k, `${side} ${size} reduced the reserve product`);
      assert.ok(x * (y - 1n) < k, `${side} ${size} overcharged the trader`);
      assert.deepEqual(quote.impactFactor, { numerator: baseReserve, denominator: x });
      assert.deepEqual(fill.impact.impactFactor, quote.impactFactor);

      const impact = side === "buy" ? fill.quoteUnits - reference : reference - fill.quoteUnits;
      assert.equal(fill.impact.impactQuoteUnits, impact);
      assert.ok(impact > 0n);
      if (previous) assert.ok(impact * previous.size > previous.impact * size, `${side} impact at ${size}`);
      previous = { size, impact };
    }
  }
});

test("changing quote reserves changes provenance without repricing a supplied quote", () => {
  for (const side of ["buy", "sell"] as const) {
    const order = { ...simulationOrder(seed, side), baseUnits: baseReserve / 2n };
    const quote = observed(simulationQuote(order, 9n));
    for (const quoteReserve of [1n, baseReserve * mid]) {
      const reserves = { ...pool(order), quoteReserve };
      const result = simulateConstantProductFill(seed, order, quote, observed(reserves));
      assert.equal(result.status, "filled");
      assert.equal(result.fill.quoteUnits, side === "buy" ? 18n : 6n);
      assert.deepEqual(result.fill.impact.reserves, reserves);
    }
  }
});
