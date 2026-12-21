import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DBC_QUOTE_MATRIX_MAX_STEPS,
  summarizeDbcQuoteMatrix,
  type DbcQuoteMatrix,
  type DbcQuoteMatrixQuotedStep,
  type DbcQuoteMatrixRequest,
  type DbcQuoteMatrixResult,
  type DbcQuoteMatrixStep,
} from "../src/dbc-quote-matrix.js";
import {
  DBC_MAX_CURVE_POINTS,
  quoteDbcExactIn,
  type DbcCurvePoint,
  type DbcQuoteConfig,
  type DbcQuotePool,
  type DbcQuoteRequest,
} from "../src/index.js";

/**
 * Synthetic, offline and deterministic. Most amounts out are the SDK-computed values that dbc-quote.test.ts
 * pins for these pools and configs. Every rate, slippage and impact below was worked out apart from the
 * module, with exact Python fractions: ceil(10,000 x (1 - rate / reference)) and ceil(10,000 x (1 - rate / spot)),
 * where a buy's spot rate is 2^128 / sqrt_price^2 base per quote and a sell's is its inverse.
 */

const Q = 1n << 64n;
const U64_MAX = (1n << 64n) - 1n;
const CONFIG = "48yNN4EC1YKsioWCmqQsZdJ8TZVaXetwncE3En5BpZ84";
const ZERO_POINT: DbcCurvePoint = { sqrtPrice: 0n, liquidity: 0n };

interface Geometry {
  start: bigint;
  curve: [bigint, bigint][];
  migration: bigint;
}

/** Vector F: sqrt range [Q, 2Q] and L = 12Q, so 12 quote buys 6 base. */
const F: Geometry = { start: Q, curve: [[2n * Q, 12n * Q]], migration: 2n * Q };
/** Two segments, with the migration price inside the second. */
const TWO: Geometry = { start: Q, curve: [[2n * Q, 12n * Q], [4n * Q, 40n * Q]], migration: 3n * Q };
/** The curve that dbc-quote.test.ts puts under the recorded mainnet VirtualPool's price. */
const RECORDED: Geometry = { start: 1n << 58n, curve: [[1n << 60n, 10n ** 30n]], migration: 3n << 58n };
const RECORDED_SQRT = 451851103559658999n;

function config(geometry: Geometry, overrides: Partial<DbcQuoteConfig> = {}): DbcQuoteConfig {
  const curve = geometry.curve.map(([sqrtPrice, liquidity]) => ({ sqrtPrice, liquidity }));
  while (curve.length < DBC_MAX_CURVE_POINTS) curve.push(ZERO_POINT);
  return {
    address: CONFIG,
    collectFeeMode: 0,
    activationType: 0,
    quoteTokenFlag: 0,
    migrationQuoteThreshold: 85_000_000_000n,
    migrationSqrtPrice: geometry.migration,
    sqrtStartPrice: geometry.start,
    curve,
    baseFee: { cliffFeeNumerator: 0n, firstFactor: 0n, secondFactor: 0n, thirdFactor: 0n, baseFeeMode: 0 },
    dynamicFee: { initialized: 0, binStep: 0n, variableFeeControl: 0n },
    ...overrides,
  };
}

function flatFee(cliffFeeNumerator: bigint): DbcQuoteConfig["baseFee"] {
  return { cliffFeeNumerator, firstFactor: 0n, secondFactor: 0n, thirdFactor: 0n, baseFeeMode: 0 };
}

function pool(sqrtPrice: bigint, overrides: Partial<DbcQuotePool> = {}): DbcQuotePool {
  return {
    config: CONFIG,
    creator: "synthetic",
    baseMint: "synthetic",
    baseVault: "synthetic",
    quoteVault: "synthetic",
    baseReserve: 800_000_000_000_000n,
    quoteReserve: 1_000_000n,
    sqrtPrice,
    isMigrated: false,
    migrationProgress: 0,
    creatorBaseFee: 0n,
    creatorQuoteFee: 0n,
    activationPoint: 100n,
    poolType: 0,
    volatilityAccumulator: 0n,
    ...overrides,
  };
}

function fields(overrides: Partial<DbcQuoteMatrixRequest["quote"]> = {}): DbcQuoteMatrixRequest["quote"] {
  return {
    pool: pool(Q),
    config: config(F),
    side: "buy",
    clock: { slot: 1_000n, unixTimestamp: 1_700_000_000n },
    baseTransferFee: null,
    ...overrides,
  };
}

function matrixOf(result: DbcQuoteMatrixResult): DbcQuoteMatrix {
  assert.equal(result.ok, true, result.ok ? "" : result.error.code + ": " + result.error.message);
  if (!result.ok) throw new Error("unreachable");
  return result.matrix;
}

function quotedStep(step: DbcQuoteMatrixStep | undefined): DbcQuoteMatrixQuotedStep {
  assert.ok(step !== undefined, "missing step");
  assert.equal(step.ok, true, step.ok ? "" : "refused: " + step.error.code);
  if (!step.ok) throw new Error("unreachable");
  return step;
}

interface Row {
  out: bigint;
  rate: [bigint, bigint];
  slippage: bigint;
  impact: bigint;
  flags: [boolean | null, boolean | null];
}

function assertQuoted(step: DbcQuoteMatrixStep | undefined, position: number, amountIn: bigint, row: Row): void {
  const quoted = quotedStep(step);
  assert.equal(quoted.position, position, "position");
  assert.equal(quoted.amountIn, amountIn, "amountIn");
  assert.equal(quoted.quote.amountIn, amountIn, "quote.amountIn");
  assert.equal(quoted.quote.amountOut, row.out, "amountOut");
  assert.deepEqual(quoted.rate, { numerator: row.rate[0], denominator: row.rate[1] }, "rate");
  assert.equal(quoted.slippageBps, row.slippage, "slippageBps");
  assert.equal(quoted.priceImpactBps, row.impact, "priceImpactBps");
  assert.equal(quoted.outputMonotonic, row.flags[0], "outputMonotonic");
  assert.equal(quoted.slippageMonotonic, row.flags[1], "slippageMonotonic");
  assert.equal(quoted.quote.barkFeeBps, 0);
}

function assertRefusedStep(step: DbcQuoteMatrixStep | undefined, position: number, amountIn: bigint, code: string): void {
  assert.ok(step !== undefined, "missing step");
  assert.equal(step.ok, false, "expected a refusal: " + code);
  if (step.ok) return;
  assert.equal(step.position, position, "position");
  assert.equal(step.amountIn, amountIn, "amountIn");
  assert.equal(step.error.code, code, step.error.message);
}

function assertMatrixRefused(result: DbcQuoteMatrixResult, code: string): void {
  assert.equal(result.ok, false, "expected a matrix refusal: " + code);
  if (!result.ok) assert.equal(result.error.code, code, result.error.message);
}

test("an empty ladder evaluates nothing and reports every figure as absent", () => {
  // The pool here is not even valid: an empty ladder never reaches the quote.
  const matrix = matrixOf(summarizeDbcQuoteMatrix({ quote: fields({ pool: pool(Q, { baseReserve: -1n }) }), ladder: [] }));
  assert.deepEqual(matrix, {
    side: "buy",
    steps: [],
    quoted: 0,
    refused: 0,
    referencePosition: null,
    maxQuotedAmountIn: null,
    worstSlippageBps: null,
    worstPriceImpactBps: null,
    monotonic: null,
    barkFeeBps: 0,
  });
});

test("a one-amount ladder is its own reference with no verdict", () => {
  const matrix = matrixOf(summarizeDbcQuoteMatrix({ quote: fields(), ladder: [12n] }));
  assert.equal(matrix.steps.length, 1);
  // 12 quote buys 6 base at a spot rate of 1 base per quote: half the value is impact.
  assertQuoted(matrix.steps[0], 0, 12n, { out: 6n, rate: [1n, 2n], slippage: 0n, impact: 5_000n, flags: [null, null] });
  assert.equal(matrix.quoted, 1);
  assert.equal(matrix.refused, 0);
  assert.equal(matrix.referencePosition, 0);
  assert.equal(matrix.maxQuotedAmountIn, 12n);
  assert.equal(matrix.worstSlippageBps, 0n);
  assert.equal(matrix.worstPriceImpactBps, 5_000n);
  assert.equal(matrix.monotonic, null, "one quoted step proves nothing about monotonicity");
});

test("a two-segment buy ladder pins every rate, slippage and impact to the unit", () => {
  const matrix = matrixOf(summarizeDbcQuoteMatrix({ quote: fields({ config: config(TWO) }), ladder: [12n, 20n, 32n, 52n, 53n] }));
  assertQuoted(matrix.steps[0], 0, 12n, { out: 6n, rate: [1n, 2n], slippage: 0n, impact: 5_000n, flags: [null, null] });
  assertQuoted(matrix.steps[1], 1, 20n, { out: 7n, rate: [7n, 20n], slippage: 3_000n, impact: 6_500n, flags: [true, true] });
  // 10 / 32 is stored reduced.
  assertQuoted(matrix.steps[2], 2, 32n, { out: 10n, rate: [5n, 16n], slippage: 3_750n, impact: 6_875n, flags: [true, true] });
  // 7/13 of 10,000 is 5384.6 and 10/13 of it is 7692.3: both round up.
  assertQuoted(matrix.steps[3], 3, 52n, { out: 12n, rate: [3n, 13n], slippage: 5_385n, impact: 7_693n, flags: [true, true] });
  assertRefusedStep(matrix.steps[4], 4, 53n, "exceeds-curve");
  assert.equal(matrix.steps.length, 5);
  assert.equal(matrix.quoted, 4);
  assert.equal(matrix.refused, 1);
  assert.equal(matrix.referencePosition, 0);
  assert.equal(matrix.maxQuotedAmountIn, 52n, "the refused 53 is not quoted depth");
  assert.equal(matrix.worstSlippageBps, 5_385n);
  assert.equal(matrix.worstPriceImpactBps, 7_693n);
  assert.equal(matrix.monotonic, true);
  assert.equal(matrix.barkFeeBps, 0);
});

test("a sell ladder measures impact against the inverse spot rate", () => {
  // At 3Q the spot price is 9 quote per base.
  const quote = fields({ pool: pool(3n * Q), config: config(TWO), side: "sell" });
  const matrix = matrixOf(summarizeDbcQuoteMatrix({ quote, ladder: [5n, 6n, 9n, 10n] }));
  assert.equal(matrix.side, "sell");
  assertQuoted(matrix.steps[0], 0, 5n, { out: 32n, rate: [32n, 5n], slippage: 0n, impact: 2_889n, flags: [null, null] });
  assertQuoted(matrix.steps[1], 1, 6n, { out: 37n, rate: [37n, 6n], slippage: 365n, impact: 3_149n, flags: [true, true] });
  assertQuoted(matrix.steps[2], 2, 9n, { out: 46n, rate: [46n, 9n], slippage: 2_014n, impact: 4_321n, flags: [true, true] });
  assertQuoted(matrix.steps[3], 3, 10n, { out: 47n, rate: [47n, 10n], slippage: 2_657n, impact: 4_778n, flags: [true, true] });
  assert.equal(matrix.worstSlippageBps, 2_657n);
  assert.equal(matrix.worstPriceImpactBps, 4_778n);
  assert.equal(matrix.monotonic, true);
  // The buy formula here would give a negative impact, as 1 - 6.4 / (1/9) is far below 0.
  assert.ok(matrix.steps.every(step => !step.ok || step.priceImpactBps > 0n));
});

test("integer rounding can give a larger buy a better rate, which the flag shows", () => {
  const matrix = matrixOf(summarizeDbcQuoteMatrix({ quote: fields(), ladder: [1n, 11n, 12n, 13n] }));
  assertRefusedStep(matrix.steps[0], 0, 1n, "zero-output");
  // The first quoted step, not the first amount, is the reference.
  assertQuoted(matrix.steps[1], 1, 11n, { out: 5n, rate: [5n, 11n], slippage: 0n, impact: 5_455n, flags: [null, null] });
  // 6/12 beats 5/11 by exactly 10%. The rate flag turns false while the output still rises.
  assertQuoted(matrix.steps[2], 2, 12n, { out: 6n, rate: [1n, 2n], slippage: -1_000n, impact: 5_000n, flags: [true, false] });
  assertRefusedStep(matrix.steps[3], 3, 13n, "exceeds-curve");
  assert.equal(matrix.referencePosition, 1);
  assert.equal(matrix.monotonic, false);
  assert.equal(matrix.worstSlippageBps, 0n, "a better rate never counts as the worst slippage");
  assert.equal(matrix.worstPriceImpactBps, 5_455n);
  assert.equal(matrix.quoted, 2);
  assert.equal(matrix.refused, 2);
});

test("an equal output or an equal rate keeps both flags true", () => {
  // Vector F outputs come from a separate Python model of the one-segment buy. 2, 4, 8 buy 1, 2, 4 and 6, 7, 8 buy 4 each.
  const even = matrixOf(summarizeDbcQuoteMatrix({ quote: fields(), ladder: [2n, 4n, 8n] }));
  assertQuoted(even.steps[0], 0, 2n, { out: 1n, rate: [1n, 2n], slippage: 0n, impact: 5_000n, flags: [null, null] });
  assertQuoted(even.steps[1], 1, 4n, { out: 2n, rate: [1n, 2n], slippage: 0n, impact: 5_000n, flags: [true, true] });
  assertQuoted(even.steps[2], 2, 8n, { out: 4n, rate: [1n, 2n], slippage: 0n, impact: 5_000n, flags: [true, true] });
  assert.equal(even.monotonic, true, "an unchanged rate is not an improvement");
  const flat = matrixOf(summarizeDbcQuoteMatrix({ quote: fields(), ladder: [6n, 7n, 8n] }));
  assertQuoted(flat.steps[0], 0, 6n, { out: 4n, rate: [2n, 3n], slippage: 0n, impact: 3_334n, flags: [null, null] });
  assertQuoted(flat.steps[1], 1, 7n, { out: 4n, rate: [4n, 7n], slippage: 1_429n, impact: 4_286n, flags: [true, true] });
  assertQuoted(flat.steps[2], 2, 8n, { out: 4n, rate: [1n, 2n], slippage: 2_500n, impact: 5_000n, flags: [true, true] });
  assert.equal(flat.monotonic, true, "an unchanged output is not a fall");
});

test("an input fee raises impact and a negative slippage rounds up toward zero", () => {
  const quote = fields({ config: config(F, { baseFee: flatFee(100_000_000n) }) });
  const matrix = matrixOf(summarizeDbcQuoteMatrix({ quote, ladder: [13n, 14n, 15n] }));
  // 13 quote pays a fee of 2, and the 11 left reach the curve and buy 5.
  assertQuoted(matrix.steps[0], 0, 13n, { out: 5n, rate: [5n, 13n], slippage: 0n, impact: 6_154n, flags: [null, null] });
  // 10,000 x (1 - (3/7) / (5/13)) is -1142.86: the ceiling is -1142, never the floor -1143.
  assertQuoted(matrix.steps[1], 1, 14n, { out: 6n, rate: [3n, 7n], slippage: -1_142n, impact: 5_715n, flags: [true, false] });
  assertRefusedStep(matrix.steps[2], 2, 15n, "exceeds-curve");
  const first = quotedStep(matrix.steps[0]);
  assert.equal(first.quote.fee.total, 2n);
  assert.equal(first.quote.fee.token, "quote");
  assert.equal(matrix.monotonic, false);
  assert.equal(matrix.worstPriceImpactBps, 6_154n);
});

test("zero, negative and above-u64 amounts are refused per step with the quote's own reason", () => {
  const matrix = matrixOf(summarizeDbcQuoteMatrix({ quote: fields(), ladder: [-1n, 0n, 12n, U64_MAX + 1n] }));
  assertRefusedStep(matrix.steps[0], 0, -1n, "invalid-amount");
  assertRefusedStep(matrix.steps[1], 1, 0n, "zero-amount");
  assertQuoted(matrix.steps[2], 2, 12n, { out: 6n, rate: [1n, 2n], slippage: 0n, impact: 5_000n, flags: [null, null] });
  assertRefusedStep(matrix.steps[3], 3, U64_MAX + 1n, "invalid-amount");
  assert.equal(matrix.quoted, 1);
  assert.equal(matrix.refused, 3);
  assert.equal(matrix.referencePosition, 2);
  assert.equal(matrix.maxQuotedAmountIn, 12n);
  assert.equal(matrix.monotonic, null);
});

test("an invalid reserve refuses every step and leaves every figure absent", () => {
  for (const baseReserve of [-1n, U64_MAX + 1n]) {
    const matrix = matrixOf(summarizeDbcQuoteMatrix({ quote: fields({ pool: pool(Q, { baseReserve }) }), ladder: [11n, 12n] }));
    assertRefusedStep(matrix.steps[0], 0, 11n, "invalid-pool");
    assertRefusedStep(matrix.steps[1], 1, 12n, "invalid-pool");
    assert.equal(matrix.quoted, 0);
    assert.equal(matrix.refused, 2);
    assert.equal(matrix.referencePosition, null);
    assert.equal(matrix.maxQuotedAmountIn, null);
    assert.equal(matrix.worstSlippageBps, null);
    assert.equal(matrix.worstPriceImpactBps, null);
    assert.equal(matrix.monotonic, null, "no quote is not a monotonic curve");
  }
});

test("a reserve that the curve output would exceed refuses only the larger steps", () => {
  const buy = matrixOf(summarizeDbcQuoteMatrix({ quote: fields({ pool: pool(Q, { baseReserve: 6n }), config: config(TWO) }), ladder: [12n, 20n] }));
  assertQuoted(buy.steps[0], 0, 12n, { out: 6n, rate: [1n, 2n], slippage: 0n, impact: 5_000n, flags: [null, null] });
  assertRefusedStep(buy.steps[1], 1, 20n, "exceeds-reserve");
  assert.equal(buy.maxQuotedAmountIn, 12n);
  // A sell of 1 base from 2Q pays 3 quote; a sell of 6 would pay 12, above the 11 the pool holds.
  const sell = matrixOf(summarizeDbcQuoteMatrix({ quote: fields({ pool: pool(2n * Q, { quoteReserve: 11n }), side: "sell" }), ladder: [1n, 6n] }));
  assertQuoted(sell.steps[0], 0, 1n, { out: 3n, rate: [3n, 1n], slippage: 0n, impact: 2_500n, flags: [null, null] });
  assertRefusedStep(sell.steps[1], 1, 6n, "exceeds-reserve");
  assert.equal(sell.quoted, 1);
});

test("a curve output above u64 is refused on each step as an overflow", () => {
  const geometry: Geometry = { start: 1n, curve: [[2n, 1n << 127n]], migration: 2n };
  const quote = fields({ pool: pool(1n, { baseReserve: U64_MAX }), config: config(geometry) });
  const matrix = matrixOf(summarizeDbcQuoteMatrix({ quote, ladder: [0n, 1n, 2n] }));
  assertRefusedStep(matrix.steps[0], 0, 0n, "zero-amount");
  assertRefusedStep(matrix.steps[1], 1, 1n, "overflow");
  assertRefusedStep(matrix.steps[2], 2, 2n, "overflow");
  assert.equal(matrix.quoted, 0);
  assert.equal(matrix.worstPriceImpactBps, null);
});

test("malformed requests and ladders are refused before any quote runs", () => {
  assertMatrixRefused(summarizeDbcQuoteMatrix(null as unknown as DbcQuoteMatrixRequest), "invalid-request");
  assertMatrixRefused(summarizeDbcQuoteMatrix({ quote: null as unknown as DbcQuoteMatrixRequest["quote"], ladder: [12n] }), "invalid-request");
  assertMatrixRefused(summarizeDbcQuoteMatrix({ quote: fields({ side: "swap" as "buy" }), ladder: [12n] }), "invalid-request");
  assertMatrixRefused(summarizeDbcQuoteMatrix({ quote: fields(), ladder: "12" as unknown as bigint[] }), "invalid-ladder");
  assertMatrixRefused(summarizeDbcQuoteMatrix({ quote: fields(), ladder: [12n, 13 as unknown as bigint] }), "invalid-ladder");
  const holey: bigint[] = [11n];
  holey[2] = 12n;
  assertMatrixRefused(summarizeDbcQuoteMatrix({ quote: fields(), ladder: holey }), "invalid-ladder");
  assertMatrixRefused(summarizeDbcQuoteMatrix({ quote: fields(), ladder: [12n, 12n] }), "unordered-ladder");
  assertMatrixRefused(summarizeDbcQuoteMatrix({ quote: fields(), ladder: [12n, 11n] }), "unordered-ladder");
  // An unordered ladder is refused even when every amount alone would be refused.
  assertMatrixRefused(summarizeDbcQuoteMatrix({ quote: fields({ pool: pool(Q, { baseReserve: -1n }) }), ladder: [0n, -1n] }), "unordered-ladder");
});

test("the ladder cap admits 64 amounts and refuses 65", () => {
  assert.equal(DBC_QUOTE_MATRIX_MAX_STEPS, 64);
  const ladder: bigint[] = [];
  for (let amount = 1n; amount <= 64n; amount += 1n) ladder.push(amount);
  const matrix = matrixOf(summarizeDbcQuoteMatrix({ quote: fields(), ladder }));
  assert.equal(matrix.steps.length, 64);
  assert.equal(matrix.quoted + matrix.refused, 64);
  // Vector F takes at most 12 quote. So 12 is the last quoted amount, and all from 13 on are refused.
  assert.equal(matrix.maxQuotedAmountIn, 12n);
  assertRefusedStep(matrix.steps[12], 12, 13n, "exceeds-curve");
  assertRefusedStep(matrix.steps[63], 63, 64n, "exceeds-curve");
  assertMatrixRefused(summarizeDbcQuoteMatrix({ quote: fields(), ladder: [...ladder, 65n] }), "ladder-too-long");
});

test("at realistic sizes any worse rate shows at least one bps", () => {
  const at = { pool: pool(RECORDED_SQRT, { quoteReserve: 10_964_639_857n }), clock: { slot: 411_940_731n, unixTimestamp: 0n } };
  const ladder = [1_213_227_792n, 1_213_227_793n, 1_213_227_794n];
  const matrix = matrixOf(summarizeDbcQuoteMatrix({ quote: fields({ ...at, config: config(RECORDED) }), ladder }));
  assertQuoted(matrix.steps[0], 0, 1_213_227_792n,
    { out: 1_056_636_101_536n, rate: [66_039_756_346n, 75_826_737n], slippage: 0n, impact: 4_775n, flags: [null, null] });
  // One more quote unit buys 293 more base and reaches the migration price.
  // Its rate is worse by about 5e-6 bps, which rounds up to 1.
  assertQuoted(matrix.steps[1], 1, 1_213_227_793n,
    { out: 1_056_636_101_829n, rate: [1_056_636_101_829n, 1_213_227_793n], slippage: 1n, impact: 4_775n, flags: [true, true] });
  assertRefusedStep(matrix.steps[2], 2, 1_213_227_794n, "exceeds-curve");
  assert.equal(matrix.worstSlippageBps, 1n);
  assert.equal(matrix.monotonic, true);
  // With a 1% venue fee, both sides at the same price.
  const fee = config(RECORDED, { baseFee: flatFee(10_000_000n) });
  const buy = matrixOf(summarizeDbcQuoteMatrix({ quote: fields({ ...at, config: fee }), ladder: [1_000_000_000n] }));
  assert.equal(quotedStep(buy.steps[0]).quote.amountOut, 945_258_467_156n);
  assert.equal(quotedStep(buy.steps[0]).priceImpactBps, 4_329n);
  const sell = matrixOf(summarizeDbcQuoteMatrix({ quote: fields({ ...at, config: fee, side: "sell" }), ladder: [1_000_000_000_000n] }));
  assert.equal(quotedStep(sell.steps[0]).quote.amountOut, 409_132_862n);
  assert.equal(quotedStep(sell.steps[0]).priceImpactBps, 3_182n);
});

test("the matrix repeats exactly, matches single quotes and never changes the input it gets", () => {
  const quote = Object.freeze(fields({ config: config(TWO) }));
  const ladder = Object.freeze([1n, 12n, 20n, 32n, 52n, 53n]);
  const before = structuredClone(quote.pool);
  const first = matrixOf(summarizeDbcQuoteMatrix({ quote, ladder }));
  const second = matrixOf(summarizeDbcQuoteMatrix({ quote, ladder }));
  assert.deepEqual(second, first);
  assert.deepEqual(quote.pool, before);
  assert.deepEqual([...ladder], [1n, 12n, 20n, 32n, 52n, 53n]);
  for (const step of first.steps) {
    const single = quoteDbcExactIn({ ...quote, amountIn: step.amountIn } as DbcQuoteRequest);
    if (step.ok) assert.deepEqual(single, { ok: true, quote: step.quote });
    else assert.deepEqual(single, { ok: false, error: step.error });
  }
  assert.equal(first.quoted, 4);
  assert.equal(first.referencePosition, 1);
});
