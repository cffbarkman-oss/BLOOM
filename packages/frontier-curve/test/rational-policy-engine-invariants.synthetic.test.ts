import assert from "node:assert/strict";
import test from "node:test";
import type { CurveParams, ExactRational } from "@bark/curve";
import { createTestEngine, idealPrice, recalibrate } from "../src/engine.js";
import { ConservativeIntegerPolicy, ExactRationalPolicy, idealOpening } from "../src/policy.js";
import { ceil, compare, difference, divide, floor, multiply, rational, shift } from "../src/rational.js";

const wide = 1n << 80n;
const fraction = (numerator: bigint, denominator = 1n) => ({ numerator, denominator });

test("rational removes wide common factors and canonicalizes zero", () => {
  for (const n of [-17n, 17n]) {
    assert.deepEqual(rational(n * wide, 31n * wide), fraction(n, 31n));
  }
  assert.deepEqual(rational(0n, wide + 1n), fraction(0n));
  assert.throws(() => rational(0n, -wide), /positive denominator required/);
});

test("multiply and divide cancel wide factors without losing the sign", () => {
  const a = fraction(-wide - 1n, wide);
  const b = fraction(wide + 2n, wide + 1n);
  const product = fraction(-(wide / 2n + 1n), wide / 2n);
  assert.deepEqual(multiply(a, b), product);
  assert.deepEqual(divide(product, b), a);
  assert.deepEqual(multiply(divide(a, b), b), a);
  assert.deepEqual(divide(fraction(0n), b), fraction(0n));
});

test("divide rejects zero and negative divisors even for negative dividends", () => {
  // The divisor numerator becomes part of the denominator.
  for (const n of [0n, -1n, -wide]) {
    assert.throws(() => divide(fraction(-7n, 3n), fraction(n, 5n)),
      { name: "RangeError", message: "positive denominator required" });
  }
});

test("compare and difference resolve a single cross-product unit", () => {
  const larger = fraction(wide + 1n, wide);
  const smaller = fraction(wide + 2n, wide + 1n);
  const denominator = wide * (wide + 1n);
  assert.equal(compare(larger, smaller), 1);
  assert.equal(compare(smaller, larger), -1);
  assert.deepEqual(difference(larger, smaller), fraction(1n, denominator));
  assert.deepEqual(difference(smaller, larger), fraction(-1n, denominator));
  const equivalent = fraction(3n * (wide + 1n), 3n * wide);
  assert.equal(compare(larger, equivalent), 0);
  assert.deepEqual(difference(larger, equivalent), fraction(0n));
});

test("shift preserves order and distance across zero", () => {
  const a = fraction(-5n, 7n);
  const b = fraction(3n, 11n);
  for (const units of [-wide, wide]) {
    const left = shift(a, units);
    const right = shift(b, units);
    assert.deepEqual(left, fraction(7n * units - 5n, 7n));
    assert.deepEqual(shift(right, -units), b);
    assert.equal(compare(left, right), -1);
    assert.deepEqual(difference(left, right), fraction(-76n, 77n));
  }
});

test("floor and ceil bracket both neighbors of signed integers", () => {
  for (const whole of [-wide, -1n, 0n, 1n, wide]) {
    for (const offset of [-1n, 0n, 1n]) {
      const q = fraction(whole * wide + offset, wide);
      assert.equal(floor(q), offset < 0n ? whole - 1n : whole);
      assert.equal(ceil(q), offset > 0n ? whole + 1n : whole);
    }
  }
});

function allocation(sale: bigint, pool: bigint, target: bigint): CurveParams {
  return {
    saleInventory: sale, netPoolTokens: pool, grossPoolTokens: pool + 2n, teamTokens: 3n,
    maxSupply: sale + pool + 5n, netQuoteTarget: target,
    tokenDecimals: 0, quoteAsset: { assetId: "synthetic-quote", decimals: 0 },
    openingPrice: fraction(target * pool, sale * sale), terminalPrice: fraction(target, pool),
    feeRates: { serviceBps: 0, creatorBps: 0, restrictedSupportBps: 0, poolBps: 0 },
  };
}

function* allocations() {
  for (let sale = 2n; sale <= 9n; sale++) {
    for (let pool = 1n; pool < sale; pool++) {
      for (const target of [1n, 7n, 23n]) yield allocation(sale, pool, target);
    }
  }
  yield allocation(wide + 3n, wide / 2n, wide + 1n);
}

function assertRatio(actual: ExactRational, numerator: bigint, denominator: bigint) {
  assert.ok(actual.denominator > 0n);
  assert.equal(actual.numerator * denominator, numerator * actual.denominator);
}

test("integer seeds floor tokens and ceil quote within one unit", () => {
  const rounding = new Set<string>();
  for (const p of allocations()) {
    const gap = p.saleInventory - p.netPoolTokens;
    const x = p.saleInventory ** 2n;
    const y = p.netQuoteTarget * p.netPoolTokens;
    const exact = ExactRationalPolicy.opening(idealOpening(p));
    const integer = ConservativeIntegerPolicy.opening(idealOpening(p));
    assertRatio(exact.x, x, gap);
    assertRatio(exact.y, y, gap);
    assert.equal(integer.x.denominator, 1n);
    assert.equal(integer.y.denominator, 1n);
    const loss = x - gap * integer.x.numerator;
    const gain = gap * integer.y.numerator - y;
    assert.ok(0n <= loss && loss < gap);
    assert.ok(0n <= gain && gain < gap);
    const rounded = [];
    if (loss > 0n) rounded.push("tokens");
    if (gain > 0n) rounded.push("quote");
    rounding.add(rounded.join("+") || "neither");
  }
  assert.deepEqual(rounding, new Set(["neither", "tokens", "quote", "tokens+quote"]));
});

// Clear the reserve denominators independently of the engine.
const roundUp = (n: bigint, d: bigint) => (n + d - 1n) / d;

function* matchedPositions() {
  for (const p of allocations()) {
    const sale = p.saleInventory;
    const gap = sale - p.netPoolTokens;
    const x = sale * sale;
    const y = p.netQuoteTarget * p.netPoolTokens;
    const ix = x / gap;
    const iy = roundUp(y, gap);
    const exact = createTestEngine(p, ExactRationalPolicy, "bounded-exact-in");
    const integer = createTestEngine(p, ConservativeIntegerPolicy, "bounded-exact-in");
    for (const sold of new Set([0n, sale / 2n, sale - 1n])) {
      // The integer curve's minimum backing also funds the exact curve.
      const backing = roundUp(iy * sold, ix - sold);
      yield {
        remaining: sale - sold,
        exact: { engine: exact, state: exact.snapshot(sold, backing),
          x: x - gap * sold, y: y + gap * backing, scale: gap },
        integer: { engine: integer, state: integer.snapshot(sold, backing), x: ix - sold, y: iy + backing, scale: 1n },
      };
    }
  }
}

test("matched exact-in buys never deliver more under integer seeds", () => {
  const outcomes = new Set<string>();
  for (const { exact, integer, remaining } of matchedPositions()) {
    const cap = roundUp(exact.y * remaining, exact.x - exact.scale * remaining);
    for (const debit of new Set([1n, (cap + 1n) / 2n, cap])) {
      const [r, i] = [exact, integer].map(({ engine, state, x, y, scale }) => {
        const q = engine.quote(state, "buy", "exact-in", debit);
        const denominator = y + scale * debit;
        assertRatio(q.reserveStage, x * debit, denominator);
        const residual = x * debit - q.rawFloor * denominator;
        assert.ok(0n <= residual && residual < denominator);
        assert.equal(q.amountOut, q.rawFloor < remaining ? q.rawFloor : remaining);
        assert.deepEqual(q.exactAmountOut, q.rawFloor >= remaining ? fraction(remaining) : q.reserveStage);
        assert.equal(q.amountIn, debit);
        assert.equal(q.fees.total, 0n);
        return q;
      });
      assert.ok(i.reserveStage.numerator * r.reserveStage.denominator <=
        r.reserveStage.numerator * i.reserveStage.denominator);
      assert.ok(i.amountOut <= r.amountOut);
      outcomes.add(i.amountOut === r.amountOut ? "equal" : "fewer tokens");
    }
  }
  assert.deepEqual(outcomes, new Set(["equal", "fewer tokens"]));
});

test("matched exact-out buys require minimal conservative debits", () => {
  const outcomes = new Set<string>();
  for (const { exact, integer, remaining } of matchedPositions()) {
    for (const out of new Set([1n, (remaining + 1n) / 2n, remaining])) {
      const [r, i] = [exact, integer].map(({ engine, state, x, y, scale }) => {
        const q = engine.quote(state, "buy", "exact-out", out);
        const denominator = x - scale * out;
        const excess = q.amountIn * denominator - y * out;
        assert.ok(0n <= excess && excess < denominator);
        assert.ok(q.incrementalPrincipalExcess);
        assertRatio(q.incrementalPrincipalExcess, excess, denominator);
        assert.equal(q.amountOut, out);
        assert.equal(q.fees.total, 0n);
        if (out === remaining) assert.equal(engine.budget(state), q.amountIn);
        return q.amountIn;
      });
      assert.ok(i >= r);
      outcomes.add(i === r ? "equal" : "more quote");
    }
  }
  assert.deepEqual(outcomes, new Set(["equal", "more quote"]));
});

test("matched sells can reverse the buy payout ordering", () => {
  // Smaller x and larger y favor sellers at equal backing.
  const p = allocation(8n, 2n, 7n);
  const receipts = [ExactRationalPolicy, ConservativeIntegerPolicy].map(policy => {
    const engine = createTestEngine(p, policy, "bounded-exact-in");
    const buy = engine.quote(engine.opening, "buy", "exact-in", 3n);
    const sell = engine.quote(engine.snapshot(5n, 3n), "sell", "exact-in", 5n);
    assert.equal(sell.fees.total, 0n);
    assert.equal(sell.stateAfter.actualQuoteReserve, 3n - sell.amountOut);
    return [buy.amountOut, sell.reserveStage, sell.amountOut];
  });
  assert.deepEqual(receipts, [[6n, fraction(5n, 2n), 2n], [5n, fraction(3n), 3n]]);
});

test("recalibrate preserves the exact midpoint price formula after wide deductions", () => {
  const deduction = wide + 1n;
  for (const sale of [18n, wide + 6n]) {
    const target = sale + 5n;
    const original = allocation(sale + deduction, 5n, target);
    const revised = recalibrate(original, deduction);
    assert.deepEqual(revised, {
      ...allocation(sale, 5n, target), grossPoolTokens: 7n + deduction, maxSupply: sale + deduction + 10n,
    });
    // Midpoint price = 4B/R when R = S + B.
    assert.deepEqual(idealPrice(revised, sale / 2n), fraction(20n, target));
    assert.throws(() => idealPrice(revised, sale + 1n), /sold outside allocation/);
    assert.throws(() => recalibrate(original, deduction + sale - 5n), /infeasible allocation/);
    assert.deepEqual(original, allocation(sale + deduction, 5n, target));
  }
});

test("recalibrated midpoint quotes replay from the minimum funded snapshot", () => {
  const p = recalibrate(allocation(23n, 5n, 23n), 5n);
  // Exact seeds (324/13, 115/13) become (24, 9) under integer rounding.
  for (const [policy, debit, spot, budget] of [
    [ExactRationalPolicy, 5n, fraction(20n, 23n), 18n],
    [ConservativeIntegerPolicy, 6n, fraction(1n), 23n],
  ] as const) {
    const engine = createTestEngine(p, policy, "bounded-exact-in");
    const buy = engine.quote(engine.opening, "buy", "exact-out", 9n);
    assert.equal(buy.amountIn, debit);
    assert.equal(buy.amountOut, 9n);
    assert.throws(() => engine.snapshot(9n, debit - 1n), /invalid state/);
    const midway = engine.snapshot(9n, debit);
    assert.deepEqual(buy.stateAfter, midway);
    assert.deepEqual(engine.progress(midway), fraction(1n, 2n));
    assert.deepEqual(engine.spotPrice(midway), spot);
    assert.equal(engine.budget(midway), budget);
    const finish = engine.quote(midway, "buy", "exact-in", budget);
    assert.deepEqual(engine.quote(buy.stateAfter, "buy", "exact-in", budget), finish);
    assert.deepEqual(engine.quote(engine.opening, "buy", "exact-out", 9n), buy);
    assert.equal(finish.stateAfter.tokensSold, 18n);
    assert.equal(finish.stateAfter.actualQuoteReserve, debit + budget);
    assert.equal(finish.stateAfter.deviation.principalOvershoot, debit + budget - 23n);
    assert.equal(finish.fees.total, 0n);
  }
});

test("engine rejects degenerate seeds from a custom policy", () => {
  const p = allocation(8n, 2n, 7n);
  const ideal = idealOpening(p);
  for (const seeds of [
    { ...ideal, x: fraction(8n) }, { ...ideal, x: fraction(15n, 2n) },
    { ...ideal, y: fraction(0n) }, { ...ideal, y: fraction(-1n, wide) },
  ]) {
    const policy = { ...ExactRationalPolicy, opening: () => seeds };
    assert.throws(() => createTestEngine(p, policy, "exact-out"), { name: "RangeError", message: "invalid seeds" });
  }
});

test("equivalent prices still require positive denominators", () => {
  const p = allocation(8n, 2n, 7n);
  for (const key of ["openingPrice", "terminalPrice"] as const) {
    const { numerator, denominator } = p[key];
    for (const price of [fraction(0n, 0n), fraction(-numerator, -denominator)]) {
      assert.throws(() => createTestEngine({ ...p, [key]: price }, ExactRationalPolicy, "exact-out"),
        { name: "RangeError", message: "inconsistent price" });
    }
  }
});

test("snapshot rejects positions outside the sale even with surplus backing", () => {
  const p = allocation(8n, 2n, 7n);
  const engine = createTestEngine(p, ExactRationalPolicy, "exact-out");
  for (const [sold, backing] of [[-1n, 0n], [9n, wide], [0n, -1n]]) {
    assert.throws(() => engine.snapshot(sold, backing), { name: "RangeError", message: "invalid state" });
  }
});

test("all engine operations reject cloned and foreign positions", () => {
  const p = allocation(8n, 2n, 7n);
  const engine = createTestEngine(p, ExactRationalPolicy, "exact-out");
  const other = createTestEngine(p, ExactRationalPolicy, "exact-out");
  const state = engine.snapshot(5n, 3n);
  for (const foreign of [structuredClone(state), other.snapshot(5n, 3n)]) {
    assert.throws(() => engine.budget(foreign), /foreign state/);
    assert.throws(() => engine.progress(foreign), /foreign state/);
    assert.throws(() => engine.spotPrice(foreign), /foreign state/);
    assert.throws(() => engine.quote(foreign, "sell", "exact-in", 5n), /foreign state/);
  }
});
