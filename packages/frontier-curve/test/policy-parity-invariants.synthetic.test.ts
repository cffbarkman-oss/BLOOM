import assert from "node:assert/strict";
import test from "node:test";
import type { CurveParams, ExactRational } from "@bark/curve";
import { runSynthetic, shortfall, type SyntheticEntry } from "../src/corpus.js";
import { createTestEngine, idealPrice, recalibrate, type EngineQuote } from "../src/engine.js";
import { adapters, type Instruction, type State } from "../src/model.synthetic.js";
import { compareTrade } from "../src/parity.synthetic.js";
import { ConservativeIntegerPolicy, ExactRationalPolicy, idealOpening, type ReservePolicy } from "../src/policy.js";
import { ceil, compare, difference, divide, floor, multiply, rational, shift } from "../src/rational.js";

const policies = [ExactRationalPolicy, ConservativeIntegerPolicy] as const;
const sizes = [1n, 10n, 10n ** 9n, 10n ** 15n];
const fraction = (numerator: bigint, denominator = 1n) => ({ numerator, denominator });

function params(sale: bigint, pool: bigint, target: bigint): CurveParams {
  return {
    saleInventory: sale, netPoolTokens: pool, grossPoolTokens: pool, teamTokens: 0n,
    maxSupply: sale + pool, netQuoteTarget: target,
    openingPrice: fraction(pool * target, sale * sale), terminalPrice: fraction(target, pool),
    tokenDecimals: 0, quoteAsset: { assetId: "synthetic-quote", decimals: 0 },
    feeRates: { serviceBps: 0, creatorBps: 0, restrictedSupportBps: 0, poolBps: 0 },
  };
}

// For each a = 1 mod 3, x = 16a/3 and y = 13a/3.
// Thus x = y + a. Rounding makes x one unit smaller than y + a.
const boundary = (a: bigint) => params(4n * a, a, 13n * a);

test("scaled openings floor base and ceil quote", () => {
  for (const a of sizes) {
    const seed = idealOpening(boundary(a));
    assert.deepEqual(ExactRationalPolicy.opening(seed), { x: fraction(16n * a, 3n), y: fraction(13n * a, 3n) });
    assert.deepEqual(ConservativeIntegerPolicy.opening(seed), {
      x: fraction((16n * a - 1n) / 3n), y: fraction((13n * a + 2n) / 3n),
    });
  }
});

test("exact-in buys lose one token at each scaled boundary", () => {
  for (const a of sizes) {
    const [exact, integer] = policies.map(policy => {
      const engine = createTestEngine(boundary(a), policy, "bounded-exact-in");
      const q = engine.quote(engine.opening, "buy", "exact-in", a);
      assert.deepEqual([q.amountIn, q.unusedInput, q.fees.total], [a, 0n, 0n]);
      return q;
    });
    assert.deepEqual(exact.reserveStage, fraction(a));
    assert.deepEqual([exact.amountOut, integer.amountOut, integer.dust], [a, a - 1n, a === 1n]);
    assert.equal(compare(integer.reserveStage, exact.reserveStage), -1);
    assert.equal(integer.stateAfter.actualQuoteReserve, a);
  }
});

test("exact-out buys need one extra unit at each scaled boundary", () => {
  for (const a of sizes) {
    const debits = policies.map(policy => {
      const engine = createTestEngine(boundary(a), policy, "exact-out");
      const q = engine.quote(engine.opening, "buy", "exact-out", a);
      assert.deepEqual([q.amountOut, q.fees.total], [a, 0n]);
      const cheaper = () => engine.quote(engine.opening, "buy", "exact-in", q.amountIn - 1n);
      if (q.amountIn === 1n) assert.throws(cheaper, /invalid request/);
      else assert.ok(cheaper().amountOut < a);
      return q.amountIn;
    });
    assert.deepEqual(debits, [a, a + 1n]);
  }
});

const scale = 10n ** 15n;
const large = params(4n * scale, scale, 5n * scale);

test("one fixed curve preserves buy ordering across all four sizes", () => {
  const [exact, integer] = policies.map(policy => createTestEngine(large, policy, "bounded-exact-in"));
  for (const a of sizes) {
    const r = exact.quote(exact.opening, "buy", "exact-in", a);
    const i = integer.quote(integer.opening, "buy", "exact-in", a);
    assert.deepEqual([r.amountIn, i.amountIn], [a, a]);
    assert.equal(r.amountOut, 16n * scale * a / (5n * scale + 3n * a));
    assert.equal(i.amountOut, (16n * scale - 1n) * a / (5n * scale + 1n + 3n * a));
    assert.ok(0n < i.amountOut && i.amountOut <= r.amountOut);
    const rOut = exact.quote(exact.opening, "buy", "exact-out", a);
    const iOut = integer.quote(integer.opening, "buy", "exact-out", a);
    assert.deepEqual([rOut.amountOut, iOut.amountOut], [a, a]);
    assert.ok(iOut.amountIn >= rOut.amountIn);
    // Both debits must be minimal. Clear the common denominator of three.
    for (const [debit, x, y] of [
      [rOut.amountIn, 16n * scale, 5n * scale],
      [iOut.amountIn, 16n * scale - 1n, 5n * scale + 1n],
    ]) {
      const remaining = x - 3n * a;
      assert.ok((debit - 1n) * remaining < y * a && y * a <= debit * remaining);
    }
  }
});

function funded(policy: ReservePolicy) {
  const engine = createTestEngine(boundary(1n), policy, "bounded-exact-in");
  const { stateAfter: state } = engine.quote(engine.opening, "buy", "exact-in", 4n);
  assert.deepEqual([state.tokensSold, state.actualQuoteReserve], [2n, 4n]);
  return { engine, state };
}

test("selling one token pays an extra quote unit under integer reserves", () => {
  const sales = policies.map(policy => {
    const { engine, state } = funded(policy);
    const q = engine.quote(state, "sell", "exact-in", 1n);
    assert.deepEqual([q.amountIn, q.fees.total, q.stateAfter.tokensSold], [1n, 0n, 1n]);
    assert.equal(q.incrementalPrincipalExcess, null);
    return [q.reserveStage, q.amountOut, q.stateAfter.actualQuoteReserve];
  });
  assert.deepEqual(sales, [[fraction(25n, 13n), 1n, 3n], [fraction(9n, 4n), 2n, 2n]]);
});

test("integer reserves cut the exact-out sell debit by one token", () => {
  const sales = policies.map(policy => {
    const { engine, state } = funded(policy);
    const q = engine.quote(state, "sell", "exact-out", 2n);
    assert.deepEqual([q.amountOut, q.fees.total, q.stateAfter.actualQuoteReserve], [2n, 0n, 2n]);
    return [q.amountIn, q.rawFloor, q.stateAfter.tokensSold];
  });
  // Continuous costs are 20/19 and 6/7. Only the requested quote leaves backing.
  assert.deepEqual(sales, [[2n, 3n, 0n], [1n, 2n, 1n]]);
});

test("sell limits distinguish circulating supply from actual backing", () => {
  for (const policy of policies) {
    const { engine, state } = funded(policy);
    assert.equal(engine.quote(state, "sell", "exact-in", 2n).amountOut, 3n);
    assert.throws(() => engine.quote(state, "sell", "exact-in", 3n), /oversell/);
    assert.throws(() => engine.quote(state, "sell", "exact-out", 4n), /oversell/);
    assert.throws(() => engine.quote(state, "sell", "exact-out", 5n), /insufficient backing/);
  }
});

const wide = (1n << 96n) + 1n;

test("signed fractions stay between adjacent integer bounds", () => {
  for (const whole of [-wide, 0n, wide]) {
    for (const offset of [-1n, 0n, 1n]) {
      const q = rational(whole * wide + offset, wide);
      const lo = floor(q), hi = ceil(q);
      assert.ok(lo * wide <= whole * wide + offset && whole * wide + offset <= hi * wide);
      assert.equal(hi - lo, offset === 0n ? 0n : 1n);
      assert.ok(compare(fraction(lo), q) <= 0 && compare(q, fraction(hi)) <= 0);
    }
  }
});

test("wide comparisons are antisymmetric and transitive at subunit distances", () => {
  const [a, b, c] = [wide + 2n, wide + 1n, wide].map(d => fraction(wide * d + 1n, d));
  for (const [left, right] of [[a, b], [b, c], [a, c]]) {
    assert.equal(compare(left, right), -1);
    assert.equal(compare(right, left), 1);
  }
  assert.equal(compare(a, fraction(2n * a.numerator, 2n * a.denominator)), 0);
  assert.deepEqual(difference(c, b), fraction(1n, wide * (wide + 1n)));
});

test("wide multiplication and division preserve a fractional reserve across zero", () => {
  const price = rational(wide + 1n, wide);
  const reserve = shift(price, -2n);
  assert.deepEqual(reserve, fraction(1n - wide, wide));
  const product = multiply(price, reserve);
  assert.deepEqual(product, fraction(1n - wide ** 2n, wide ** 2n));
  assert.deepEqual(divide(product, price), reserve);
});

test("a zero denominator or divisor fails closed even for zero dividends", () => {
  for (const n of [-wide, 0n, wide]) {
    assert.throws(() => rational(n, 0n), RangeError);
    assert.throws(() => divide(fraction(n), rational(0n)), RangeError);
  }
});

test("successive buys move both reserves by the settled amounts", () => {
  for (const policy of policies) {
    const engine = createTestEngine(large, policy, "bounded-exact-in");
    let state = engine.opening;
    for (const amount of sizes) {
      const q = engine.quote(state, "buy", "exact-in", amount);
      const next = q.stateAfter;
      assert.deepEqual([q.amountIn, q.fees.total, q.unusedInput], [amount, 0n, 0n]);
      assert.ok(q.amountOut > 0n);
      assert.equal(next.tokensSold, state.tokensSold + q.amountOut);
      assert.equal(next.actualQuoteReserve, state.actualQuoteReserve + amount);
      assert.deepEqual(difference(state.x, next.x), fraction(q.amountOut));
      assert.deepEqual(difference(next.y, state.y), fraction(amount));
      assert.ok(next.x.numerator > 0n && next.y.numerator > 0n);
      assert.ok(compare(multiply(next.x, next.y), multiply(state.x, state.y)) >= 0);
      state = next;
    }
  }
});

test("the last buy closes both sides with positive virtual reserves", () => {
  for (const [policy, budget] of [[ExactRationalPolicy, 13n], [ConservativeIntegerPolicy, 18n]] as const) {
    const { engine, state } = funded(policy);
    assert.equal(engine.budget(state), budget);
    assert.throws(() => engine.quote(state, "buy", "exact-in", budget + 1n), /above remaining budget/);
    assert.throws(() => engine.quote(state, "buy", "exact-out", 3n), /output exceeds inventory/);
    assert.equal(engine.quote(state, "buy", "exact-in", budget - 1n).amountOut, 1n);
    const closed = engine.quote(state, "buy", "exact-in", budget).stateAfter;
    assert.equal(closed.tokensSold, 4n);
    assert.equal(closed.actualQuoteReserve, 4n + budget);
    assert.ok(closed.x.numerator > 0n && closed.y.numerator > 0n);
    assert.equal(engine.budget(closed), 0n);
    for (const side of ["buy", "sell"] as const) {
      assert.throws(() => engine.quote(closed, side, "exact-in", 1n), /sale closed/);
    }
  }
});

const path = "launchlab-cpmm";
type Trade = Extract<Instruction, { kind: "trade" }>;

function reference(a: bigint, instruction: Trade, overrides: Partial<State> = {}): SyntheticEntry {
  const pre = {
    base: 8n * a, quote: 13n * a, inventory: 4n * a, raised: 0n, threshold: 13n * a,
    migrationBase: a, sqrt: 1n, liquidity: 1n, migrated: false, ...overrides,
  };
  return {
    lane: "synthetic", synthetic: true, profile: "test", path, source: "scripted-mock", id: `synthetic-${a}`,
    ideal: { sale: 4n * a, netBase: a, netQuote: 13n * a },
    pre, instruction, observed: adapters[path].predict(pre, instruction),
  };
}

const zero = { units: 0n, sign: "zero" };
const plusOne = { units: 1n, sign: "positive" };
const minusOne = { units: -1n, sign: "negative" };

test("compareTrade exposes a dust receipt even when the reference fills", () => {
  const ix = { kind: "trade", side: "buy", mode: "bounded-exact-in", cap: 1n, target: 1n } as const;
  const row = reference(1n, ix, { base: 6n, quote: 5n });
  const c = compareTrade(row, ix, row.observed);
  assert.deepEqual(c.adapter, { path, status: "fill", debit: 1n, receipt: 1n });
  assert.equal(c.engineR.status, "fill");
  assert.equal(c.engineI.status, "outside-intent");
  assert.deepEqual(c.engineI.rounding, { direction: "floor-receipt", residual: fraction(-5n, 6n), sign: "negative" });
  assert.deepEqual(c.adapterMinusEngineI, { debit: zero, receipt: plusOne });
  assert.deepEqual(c.engineIMinusEngineR, { debit: zero, receipt: minusOne });
});

test("compareTrade separates reference debit drift from engine rounding", () => {
  const ix = { kind: "trade", side: "buy", mode: "exact-out", cap: 5n, target: 2n } as const;
  const row = reference(1n, ix);
  const c = compareTrade(row, ix, row.observed);
  assert.deepEqual(c.adapter, { path, status: "fill", debit: 5n, receipt: 2n });
  assert.equal(c.engineR.status, "fill");
  assert.equal(c.engineI.status, "fill");
  assert.deepEqual(c.adapterMinusEngineR, { debit: { units: 2n, sign: "positive" }, receipt: zero });
  assert.deepEqual(c.adapterMinusEngineI, { debit: plusOne, receipt: zero });
  assert.deepEqual(c.engineIMinusEngineR, { debit: plusOne, receipt: zero });
});

test("compareTrade resolves opposite receipt signs on a sell", () => {
  const ix = { kind: "trade", side: "sell", mode: "bounded-exact-in", cap: 1n, target: 1n } as const;
  const row = reference(1n, ix, { inventory: 2n, raised: 4n, base: 4n, quote: 9n });
  const c = compareTrade(row, ix, row.observed);
  assert.deepEqual(c.adapter, { path, status: "fill", debit: 1n, receipt: 1n });
  assert.equal(c.engineR.status, "fill");
  assert.equal(c.engineI.status, "fill");
  assert.deepEqual(c.adapterMinusEngineR, { debit: zero, receipt: zero });
  assert.deepEqual(c.adapterMinusEngineI, { debit: zero, receipt: minusOne });
  assert.deepEqual(c.engineIMinusEngineR, { debit: zero, receipt: plusOne });
});

test("one missing backing unit leaves only the exact comparison available", () => {
  const ix = { kind: "trade", side: "sell", mode: "bounded-exact-in", cap: 1n, target: 1n } as const;
  const row = reference(1n, ix, { inventory: 2n, raised: 3n, base: 4n, quote: 8n });
  const c = compareTrade(row, ix, row.observed);
  assert.equal(c.adapter.status, "fill");
  assert.equal(c.engineR.status, "fill");
  assert.deepEqual(c.adapterMinusEngineR, { debit: zero, receipt: zero });
  assert.equal(c.engineI.status, "unrepresentable-state");
  assert.equal(c.adapterMinusEngineI, null);
  assert.equal(c.engineIMinusEngineR, null);
});

test("favorable final fills saturate only their own shortfall", () => {
  // Doubling the provider quote reserve releases exactly half its base.
  const rows = Array.from({ length: 101 }, (_, index) => {
    const a = 3n * BigInt(index) + 1n;
    return reference(a, { kind: "trade", side: "buy", mode: "bounded-exact-in", cap: 13n * a, target: 0n });
  });
  const report = runSynthetic(path, rows);
  assert.deepEqual(report.failures, []);
  assert.deepEqual(report.count, { finalFills: 101, migrations: 0, negatives: 0 });
  assert.deepEqual(report.deficit, { finalFills: 0, migrations: 20, negatives: 30 });
  assert.equal(report.verdict, "synthetic-incomplete");
  assert.equal(report.comparisons.length, rows.length);
  for (const c of report.comparisons) {
    assert.deepEqual(c.adapterMinusEngineI, { debit: zero, receipt: plusOne });
    assert.deepEqual(c.adapterMinusEngineR, { debit: zero, receipt: zero });
  }
});

test("shortfall clamps surplus evidence without erasing a missing fill", () => {
  assert.deepEqual(shortfall({ finalFills: 99, migrations: 21, negatives: 31 }),
    { finalFills: 1, migrations: 0, negatives: 0 });
  assert.deepEqual(shortfall({ finalFills: 100, migrations: 20, negatives: 30 }),
    { finalFills: 0, migrations: 0, negatives: 0 });
});

test("recalibration preserves supply through the last feasible deduction", () => {
  const original = params(7n, 1n, 13n);
  const last = recalibrate(original, 5n);
  assert.deepEqual(last, { ...params(2n, 1n, 13n), maxSupply: 8n, grossPoolTokens: 6n });
  assert.deepEqual(idealPrice(last, 1n), fraction(52n, 9n));
  assert.throws(() => recalibrate(original, 6n), /infeasible allocation/);
  assert.throws(() => recalibrate(original, -1n), /negative deduction/);
  assert.deepEqual(original, params(7n, 1n, 13n));
});

function replay(policy: ReservePolicy): EngineQuote[] {
  const p = recalibrate(params(7n, 1n, 13n), 3n);
  const engine = createTestEngine(p, policy, "partial-fill");
  const buy = engine.quote(engine.opening, "buy", "exact-in", 4n);
  const sell = engine.quote(buy.stateAfter, "sell", "exact-in", 1n);
  const replace = engine.quote(sell.stateAfter, "buy", "exact-out", 1n);
  const finish = engine.quote(replace.stateAfter, "buy", "exact-in", 21n);
  return [buy, sell, replace, finish];
}

function quoteBytes(quotes: EngineQuote[]) {
  return Buffer.from(JSON.stringify(quotes, (_, value: unknown) =>
    typeof value === "bigint" ? `${value}n` : value));
}

test("recalibrated quotes replay byte for byte through a partial fill", () => {
  for (const [policy, payout, finalDebit] of [
    [ExactRationalPolicy, 1n, 16n], [ConservativeIntegerPolicy, 2n, 20n],
  ] as const) {
    const quotes = replay(policy);
    assert.deepEqual(quotes.map(q => [q.amountIn, q.amountOut, q.unusedInput, q.fees.total]), [
      [4n, 2n, 0n, 0n], [1n, payout, 0n, 0n], [3n, 1n, 0n, 0n], [finalDebit, 2n, 21n - finalDebit, 0n],
    ]);
    const closed = quotes[3].stateAfter;
    assert.equal(closed.tokensSold, 4n);
    assert.equal(closed.actualQuoteReserve, 7n - payout + finalDebit);
    assert.equal(closed.deviation.principalOvershoot, closed.actualQuoteReserve - 13n);
    assert.deepEqual(quoteBytes(replay(policy)), quoteBytes(quotes));
  }
});
