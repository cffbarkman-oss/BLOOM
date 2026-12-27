import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DLMM_FEE_PRECISION,
  DLMM_MAX_EXPONENTIAL,
  DlmmInsufficientLiquidityError,
  DlmmQuoteError,
  dlmmBinPrice,
  dlmmFeeRates,
  quoteDlmmExactIn,
  type DlmmBin,
  type DlmmBinFill,
  type DlmmFeeParameters,
  type DlmmQuote,
  type DlmmQuoteRequest,
  type DlmmSwapDirection,
} from "../src/meteora-dlmm-quote.js";

// SYNTHETIC only. The quote keeps one squaring ladder per call; before that it recomputed the ladder for
// every bin. The references below are test-local copies of the per-bin code, so each comparison is
// old result against new result, value for value and error for error. No network, no environment, no files.

const ONE = 1n << 64n;
const U64_MAX = (1n << 64n) - 1n;
const U128_MAX = (1n << 128n) - 1n;
const MAX_ID = DLMM_MAX_EXPONENTIAL - 1;
// At 10,000 the base is exactly 2, the one step where U128_MAX / base differs from 2^128 / base.
const BIN_STEPS = [1, 2, 10, 25, 100, 400, 10_000, 65_535] as const;

const FEES: DlmmFeeParameters = {
  baseFactor: 10_000,
  filterPeriod: 30,
  decayPeriod: 600,
  reductionFactor: 5_000,
  variableFeeControl: 40_000,
  maxVolatilityAccumulator: 350_000,
  baseFeePowerFactor: 0,
  volatilityAccumulator: 0,
  volatilityReference: 0,
  indexReference: 0,
  lastUpdateTimestamp: 1_000n,
};

/** The price function as it was: two divisions and 18 squarings on every call. */
function oldBinPrice(binId: number, binStep: number): bigint {
  if (!Number.isInteger(binId) || binId < -MAX_ID || binId > MAX_ID) throw new DlmmQuoteError("binId must be an integer in " + -MAX_ID + ".." + MAX_ID);
  if (!Number.isInteger(binStep) || binStep < 1 || binStep > 0xffff) throw new DlmmQuoteError("binStep must be an integer in 1..65535");
  if (binId === 0) return ONE;
  const base = ONE + (BigInt(binStep) << 64n) / 10_000n;
  let invert = binId < 0;
  const exp = Math.abs(binId);
  let squared = U128_MAX / base;
  invert = !invert;
  let result = ONE;
  for (let bit = 0; bit < 19; bit += 1) {
    if ((exp & (1 << bit)) !== 0) result = (result * squared) >> 64n;
    if (bit < 18) squared = (squared * squared) >> 64n;
  }
  if (result === 0n) throw new DlmmQuoteError("bin " + binId + " has no representable price at bin step " + binStep);
  return invert ? U128_MAX / result : result;
}

function ceilDiv(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator - 1n) / denominator;
}

function u64(value: bigint, what: string): bigint {
  if (value < 0n || value > U64_MAX) throw new DlmmQuoteError(what + " does not fit in u64");
  return value;
}

/** The walk as it was, pricing every bin with `oldBinPrice`. Only for requests with a static fee reference. */
function oldQuote({ pair, fees, bins, amountIn, direction }: DlmmQuoteRequest): DlmmQuote {
  const byId = new Map(bins.map((bin) => [bin.binId, bin]));
  const xToY = direction === "xToY";
  let activeId = pair.activeId;
  let remaining = amountIn;
  let amountOut = 0n;
  let fee = 0n;
  const fills: DlmmBinFill[] = [];
  while (remaining > 0n) {
    const bin = byId.get(activeId);
    if (bin === undefined) throw new DlmmInsufficientLiquidityError(activeId, remaining);
    const accumulator = fees.volatilityReference + Math.abs(fees.indexReference - activeId) * 10_000;
    const volatilityAccumulator = Math.min(accumulator, fees.maxVolatilityAccumulator);
    const maxOut = xToY ? bin.amountY : bin.amountX;
    if (maxOut > 0n) {
      const price = oldBinPrice(activeId, pair.binStep);
      const feeRates = dlmmFeeRates(fees, pair.binStep, volatilityAccumulator);
      const rate = feeRates.total;
      const maxInBeforeFee = u64(xToY ? ceilDiv(maxOut << 64n, price) : ceilDiv(maxOut * price, ONE), "bin " + activeId + " max input");
      const maxFee = u64(ceilDiv(maxInBeforeFee * rate, DLMM_FEE_PRECISION - rate), "fee");
      const maxIn = u64(maxInBeforeFee + maxFee, "bin " + activeId + " max input with fee");
      let fill = { amountIn: maxIn, amountOut: maxOut, fee: maxFee };
      if (remaining <= maxIn) {
        const feeIn = u64(ceilDiv(remaining * rate, DLMM_FEE_PRECISION), "fee");
        const afterFee = remaining - feeIn;
        const out = u64(xToY ? (afterFee * price) >> 64n : (afterFee << 64n) / price, "bin " + activeId + " output");
        fill = { amountIn: remaining, amountOut: out < maxOut ? out : maxOut, fee: feeIn };
      }
      remaining -= fill.amountIn;
      amountOut = u64(amountOut + fill.amountOut, "total output");
      fee = u64(fee + fill.fee, "total fee");
      fills.push({ binId: activeId, price, ...fill, volatilityAccumulator, feeRates });
    }
    if (remaining > 0n) activeId += xToY ? -1 : 1;
  }
  return { direction, amountIn, amountOut, fee, fills, endActiveId: activeId };
}

/** What a call did: its value, or every field of the error it threw. */
type Outcome<T> = { value: T } | { error: string; message: string; nextBinId?: number; amountInRemaining?: bigint };

function outcome<T>(run: () => T): Outcome<T> {
  try {
    return { value: run() };
  } catch (error) {
    // Anything but the module's own refusal is a bug in the code or in this test: let it fail the test.
    if (!(error instanceof DlmmQuoteError)) throw error;
    const base = { error: error.name, message: error.message };
    return error instanceof DlmmInsufficientLiquidityError ? { ...base, nextBinId: error.nextBinId, amountInRemaining: error.amountInRemaining } : base;
  }
}

/** Runs old and new, requires the same outcome, and returns it for the caller's own assertions. */
function sameQuote(request: DlmmQuoteRequest, label: string): Outcome<DlmmQuote> {
  const actual = outcome(() => quoteDlmmExactIn(request));
  assert.deepEqual(actual, outcome(() => oldQuote(request)), label);
  return actual;
}

function filled(result: Outcome<DlmmQuote>): DlmmQuote {
  assert.ok("value" in result, "expected a quote, got: " + ("message" in result ? result.message : ""));
  return result.value;
}

function refused(result: Outcome<unknown>): { error: string; message: string; nextBinId?: number; amountInRemaining?: bigint } {
  assert.ok("error" in result, "expected a refusal, got a value");
  return result;
}

/** A request at a bin step, inside the filter period, so the volatility reference stays as given. */
function request(binStep: number, activeId: number, bins: readonly DlmmBin[], amountIn: bigint, direction: DlmmSwapDirection): DlmmQuoteRequest {
  return { pair: { activeId, binStep, status: 0 }, fees: { ...FEES, indexReference: activeId }, bins, amountIn, direction, nowUnixSeconds: 1_000n };
}

/** Both sides hold the same amount, so one bin set serves both directions. */
function range(from: number, to: number, amount: (binId: number) => bigint): DlmmBin[] {
  return Array.from({ length: to - from + 1 }, (_, i) => ({ binId: from + i, amountX: amount(from + i), amountY: amount(from + i) }));
}

/** The input that drains every supplied bin exactly: what a quote for the largest u64 has used when it runs out. */
function capacity(binStep: number, activeId: number, bins: readonly DlmmBin[], direction: DlmmSwapDirection): bigint {
  const short = refused(sameQuote(request(binStep, activeId, bins, U64_MAX, direction), "capacity"));
  assert.ok(short.amountInRemaining !== undefined, short.message);
  return U64_MAX - short.amountInRemaining;
}

/** The largest bin id the old function prices at a bin step. Below it, prices reach the last units of Q64.64. */
function lastPricedId(binStep: number): number {
  let id = 0;
  for (let bit = 18; bit >= 0; bit -= 1) if ("value" in outcome(() => oldBinPrice(id + 2 ** bit, binStep))) id += 2 ** bit;
  return id;
}

/** 0, +-1, +-2, every power of two with both neighbours, the last priced id with the next one, and both extremes. */
function parityIds(binStep: number): number[] {
  const last = lastPricedId(binStep);
  const ids = new Set([0, 1, 2, last, last + 1, MAX_ID]);
  for (let bit = 2; bit < 19; bit += 1) for (const near of [-1, 0, 1]) ids.add(2 ** bit + near);
  return [...ids].flatMap((id) => (id === 0 ? [0] : [-id, id])).sort((a, b) => a - b);
}

test("bin prices equal the old function bit for bit, and so do the refusals of unrepresentable ids", () => {
  for (const binStep of BIN_STEPS) {
    const ids = parityIds(binStep);
    assert.equal(ids[0], -MAX_ID);
    assert.equal(ids.at(-1), MAX_ID);
    let priced = 0;
    let unrepresentable = 0;
    for (const binId of ids) {
      const actual = outcome(() => dlmmBinPrice(binId, binStep));
      assert.deepEqual(actual, outcome(() => oldBinPrice(binId, binStep)), "bin " + binId + " step " + binStep);
      if ("value" in actual) priced += 1;
      else {
        assert.equal(actual.message, "bin " + binId + " has no representable price at bin step " + binStep);
        unrepresentable += 1;
      }
    }
    assert.equal(dlmmBinPrice(0, binStep), ONE);
    // Both outcomes occur at every step, so neither branch passes by never running.
    assert.ok(priced >= 9 && unrepresentable >= 2, "step " + binStep + ": " + priced + " priced, " + unrepresentable + " unrepresentable");
  }
});

test("range refusals keep their messages and their order: bin id first, then bin step, then bin 0", () => {
  for (const [binId, binStep, message] of [
    [DLMM_MAX_EXPONENTIAL, 10, /^binId must be an integer in -524287\.\.524287$/],
    [-DLMM_MAX_EXPONENTIAL, 10, /^binId must be/],
    [0.5, 10, /^binId must be/],
    [Number.NaN, 10, /^binId must be/],
    [DLMM_MAX_EXPONENTIAL, 0, /^binId must be/],
    [0, 0, /^binStep must be an integer in 1\.\.65535$/],
    [1, 65_536, /^binStep must be/],
    [1, 1.5, /^binStep must be/],
  ] as const) {
    const actual = refused(outcome(() => dlmmBinPrice(binId, binStep)));
    assert.match(actual.message, message);
    assert.deepEqual(actual, outcome(() => oldBinPrice(binId, binStep)));
  }
});

test("a quote that crosses bin 0 equals the old walk at every bin step, in both directions", () => {
  for (const binStep of BIN_STEPS) {
    const bins = range(-4, 4, (binId) => 1_000_003n + BigInt(binId));
    for (const [direction, walk] of [["xToY", [4, 3, 2, 1, 0, -1, -2, -3, -4]], ["yToX", [-4, -3, -2, -1, 0, 1, 2, 3, 4]]] as const) {
      const label = direction + " step " + binStep;
      const all = capacity(binStep, walk[0], bins, direction);
      // Every bin drained to the last unit, then one unit less: the last bin fills partly.
      for (const amountIn of [all, all - 1n]) {
        const quote = filled(sameQuote(request(binStep, walk[0], bins, amountIn, direction), label));
        assert.deepEqual(quote.fills.map((fill) => fill.binId), walk, label);
        assert.equal(quote.fills[4]?.price, ONE, label);
        for (const fill of quote.fills) assert.equal(fill.price, dlmmBinPrice(fill.binId, binStep), label);
      }
      // One unit more needs a tenth bin.
      assert.equal(refused(sameQuote(request(binStep, walk[0], bins, all + 1n, direction), label)).amountInRemaining, 1n, label);
    }
  }
});

test("a quote that starts in bin 0 equals the old walk, also when it trades only there", () => {
  for (const direction of ["xToY", "yToX"] as const) {
    const only = filled(sameQuote(request(25, 0, range(0, 0, () => 5_000n), 1_000n, direction), direction + " only bin 0"));
    assert.deepEqual(only.fills.map((fill) => [fill.binId, fill.price]), [[0, ONE]]);
    const onward = filled(sameQuote(request(25, 0, range(-3, 3, () => 5_000n), 12_000n, direction), direction + " from bin 0"));
    assert.deepEqual(onward.fills.map((fill) => fill.binId), direction === "xToY" ? [0, -1, -2] : [0, 1, 2]);
  }
});

test("empty bins before, between and after the traded ones change nothing", () => {
  for (const [direction, sign] of [["xToY", -1], ["yToX", 1]] as const) {
    // Liquidity at 2, 3 and 7 bins from the active one; every other bin is empty.
    const bins = range(-10, 10, (binId) => ([2, 3, 7].includes(binId * sign) ? 100_000n : 0n));
    const quote = filled(sameQuote(request(10, 0, bins, 250_000n, direction), direction));
    assert.deepEqual(quote.fills.map((fill) => fill.binId * sign), [2, 3, 7]);
    assert.equal(quote.endActiveId, 7 * sign);
  }
});

test("insufficient liquidity: the same bin id and the same input left", () => {
  for (const [direction, sign] of [["xToY", -1], ["yToX", 1]] as const) {
    const gap = range(-9, 9, () => 10_000n).filter((bin) => bin.binId !== 4 * sign);
    for (const [bins, next, label] of [
      [gap, 4 * sign, "a gap with liquidity behind it"],
      [range(-2, 2, () => 10_000n), 3 * sign, "the supplied range ends"],
      [range(-2, 2, () => 0n), 3 * sign, "only empty bins"],
      [[], 0, "no bins at all"],
    ] as const) {
      const short = refused(sameQuote(request(10, 0, bins, 1_000_000n, direction), direction + ": " + label));
      assert.equal(short.error, "DlmmInsufficientLiquidityError");
      assert.equal(short.nextBinId, next, direction + ": " + label);
      assert.ok(short.amountInRemaining !== undefined && short.amountInRemaining > 0n);
    }
  }
});

test("a later bin with no representable price is refused mid-walk", () => {
  for (const [direction, sign] of [["xToY", -1], ["yToX", 1]] as const) {
    // At bin step 65,535 the base is about 7.55: 1/base^|id| reaches zero in Q64.64 at 22 bins from 0.
    const walk = request(65_535, 0, range(-30, 30, (binId) => (Math.abs(binId) === 1 || Math.abs(binId) === 22 ? 1n : 0n)), 1_000n, direction);
    assert.equal(refused(sameQuote(walk, direction)).message, "bin " + 22 * sign + " has no representable price at bin step 65535");
  }
});

test("an out-of-range bin id is refused at every non-empty bin, not only the first", () => {
  const message = "binId must be an integer in -524287..524287";
  for (const [direction, sign] of [["xToY", -1], ["yToX", 1]] as const) {
    // First non-empty bin: the ladder has not been built yet.
    const edge = range(DLMM_MAX_EXPONENTIAL - 1, DLMM_MAX_EXPONENTIAL, (binId) => (binId === DLMM_MAX_EXPONENTIAL ? 5n : 0n)).map((bin) => ({ ...bin, binId: bin.binId * sign }));
    assert.equal(refused(sameQuote(request(1, MAX_ID * sign, edge, 10n, direction), direction)).message, message);

    // Later non-empty bin: a trade 420,000 bins from 0 builds the ladder, then come 104,287 empty bins.
    // Bit 19 of the next id lies outside the ladder, so it would otherwise be priced like bin 0.
    const start = 420_000;
    const far = range(start, DLMM_MAX_EXPONENTIAL, (binId) => (binId === start || binId === DLMM_MAX_EXPONENTIAL ? 1n : 0n)).map((bin) => ({ ...bin, binId: bin.binId * sign }));
    assert.equal(refused(sameQuote(request(1, start * sign, far, U64_MAX, direction), direction)).message, message);
    // Control: the same walk without that last bin trades at the start, then runs out of bins.
    const short = refused(sameQuote(request(1, start * sign, far.slice(0, -1), U64_MAX, direction), direction));
    assert.equal(short.nextBinId, DLMM_MAX_EXPONENTIAL * sign);
    assert.ok(short.amountInRemaining !== undefined && short.amountInRemaining < U64_MAX);
  }
});

/** Deterministic 32-bit generator (xorshift32), so a failure repeats with the same case number. */
function generator(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) % below;
  };
}

test("600 generated walks equal the old walk, with the bin step changing between quotes", () => {
  const next = generator(0x20260707);
  const seen = { filled: 0, crossedZero: 0, short: 0, otherRefusal: 0 };
  for (let i = 0; i < 600; i += 1) {
    const binStep = BIN_STEPS[next(BIN_STEPS.length)] as number;
    const activeId = next(41) - 20;
    const direction = next(2) === 0 ? "xToY" : "yToX";
    const bins = range(activeId - 12, activeId + 12, () => (next(4) === 0 ? 0n : BigInt(next(1_000_000)))).filter(() => next(40) !== 0);
    // Inputs from one unit to about 10^13 cover partial fills, long walks and shortfalls.
    const amountIn = BigInt(1 + next(1_000_000)) * 10n ** BigInt(next(8));
    const result = sameQuote(request(binStep, activeId, bins, amountIn, direction), "case " + i);
    if ("value" in result) {
      seen.filled += 1;
      const ids = result.value.fills.map((fill) => fill.binId);
      if (Math.min(...ids) < 0 && Math.max(...ids) > 0) seen.crossedZero += 1;
    } else if (result.nextBinId !== undefined) seen.short += 1;
    else seen.otherRefusal += 1;
  }
  assert.ok(seen.filled >= 100 && seen.crossedZero >= 10 && seen.short >= 50 && seen.otherRefusal >= 1, JSON.stringify(seen));
});

test("a quote builds one ladder, however many bins it trades in", (t) => {
  // The ladder starts from BigInt(binStep), so counting that conversion counts ladders without a clock.
  // The step is a value no other parameter has. Fee rates convert it too: measured here, then subtracted.
  const binStep = 97;
  const spy = t.mock.method(globalThis, "BigInt");
  const conversions = (run: () => unknown): number => {
    const before = spy.mock.callCount();
    run();
    return spy.mock.calls.slice(before).filter((call) => call.arguments[0] === binStep).length;
  };
  const perPrice = conversions(() => dlmmBinPrice(7, binStep));
  const perFeeRate = conversions(() => dlmmFeeRates(FEES, binStep, 0));
  assert.equal(perPrice, 1);
  assert.ok(perFeeRate >= 1);

  for (const [direction, sign] of [["xToY", -1], ["yToX", 1]] as const) {
    for (const count of [1, 2, 40]) {
      const bins = range(-60, 60, (binId) => (binId * sign >= 5 && binId * sign < 5 + count ? 1_000n : 0n));
      const amountIn = capacity(binStep, 0, bins, direction);
      let fills = 0;
      const total = conversions(() => { fills = quoteDlmmExactIn(request(binStep, 0, bins, amountIn, direction)).fills.length; });
      assert.equal(fills, count);
      assert.equal(total - fills * perFeeRate, perPrice, direction + ": ladders built for " + count + " fills");
    }
    // Nothing trades, so nothing is priced and no ladder is built.
    assert.equal(conversions(() => sameQuote(request(binStep, 0, range(-3, 3, () => 0n), 10n, direction), direction)), 0);
  }
});
