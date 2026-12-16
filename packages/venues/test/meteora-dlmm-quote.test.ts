import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { LB_PAIR_DISCRIMINATOR, LB_PAIR_SIZE, decodeMeteoraLbPair } from "../src/meteora-dlmm.js";
import {
  DLMM_MAX_EXPONENTIAL,
  DLMM_MAX_FEE_RATE,
  DlmmInsufficientLiquidityError,
  DlmmQuoteError,
  decodeDlmmFeeParameters,
  dlmmBinPrice,
  dlmmFeeRates,
  quoteDlmmExactIn,
  type DlmmBin,
  type DlmmFeeParameters,
  type DlmmQuoteRequest,
} from "../src/meteora-dlmm-quote.js";

const ONE = 1n << 64n;
const U64_MAX = (1n << 64n) - 1n;

// Synthetic pair: bin step 10, base fee 10,000 x 10 x 10 = 1,000,000 per 1e9 (0.1%), variable fee off.
const FEES: DlmmFeeParameters = {
  baseFactor: 10_000,
  filterPeriod: 30,
  decayPeriod: 600,
  reductionFactor: 5_000,
  variableFeeControl: 0,
  maxVolatilityAccumulator: 350_000,
  baseFeePowerFactor: 0,
  volatilityAccumulator: 0,
  volatilityReference: 0,
  indexReference: 0,
  lastUpdateTimestamp: 1_000n,
};
const PAIR = { activeId: 0, binStep: 10, status: 0 };

function request(overrides: Partial<DlmmQuoteRequest>): DlmmQuoteRequest {
  return { pair: PAIR, fees: FEES, bins: [], amountIn: 1_000n, direction: "xToY", nowUnixSeconds: 1_000n, ...overrides };
}

function yBin(binId: number, amountY: bigint): DlmmBin {
  return { binId, amountX: 0n, amountY };
}

const fixture = JSON.parse(readFileSync(join(process.cwd(), "packages/venues/test/fixtures/meteora-dlmm-lbpair.json"), "utf8"));
const recordedBytes = new Uint8Array(Buffer.from(fixture.dataBase64, "base64"));

test("the recorded LbPair yields its fee parameters at the IDL offsets", () => {
  const fees = decodeDlmmFeeParameters(recordedBytes);
  assert.deepEqual(fees, {
    baseFactor: 10_000,
    filterPeriod: 30,
    decayPeriod: 600,
    reductionFactor: 5_000,
    variableFeeControl: 120_000,
    maxVolatilityAccumulator: 300_000,
    baseFeePowerFactor: 0,
    volatilityAccumulator: 20_277,
    volatilityReference: 277,
    indexReference: -6_728,
    lastUpdateTimestamp: 1_795_210_062n,
  });
  // The stored accumulator is the reference plus 10,000 per bin between the reference and the active bin.
  const pair = decodeMeteoraLbPair(recordedBytes);
  assert.equal(fees.volatilityReference + Math.abs(fees.indexReference - pair.activeId) * 10_000, fees.volatilityAccumulator);
});

test("the fee-parameter reader refuses a wrong length or discriminator", () => {
  assert.throws(() => decodeDlmmFeeParameters(new Uint8Array(903)), /904 bytes, got 903/);
  assert.throws(() => decodeDlmmFeeParameters(new Uint8Array(LB_PAIR_SIZE)), /Not a Meteora DLMM/);
  const bytes = new Uint8Array(LB_PAIR_SIZE);
  for (let i = 0; i < 8; i += 1) bytes[i] = Number.parseInt(LB_PAIR_DISCRIMINATOR.slice(i * 2, i * 2 + 2), 16);
  bytes[48] = 0xff; bytes[49] = 0xff; bytes[50] = 0xff; bytes[51] = 0xff; // indexReference -1
  bytes[16] = 0xff; bytes[17] = 0xff; bytes[18] = 0xff; bytes[19] = 0xff; // variableFeeControl u32 max
  const fees = decodeDlmmFeeParameters(bytes);
  assert.equal(fees.indexReference, -1);
  assert.equal(fees.variableFeeControl, 0xffffffff);
});

test("bin prices follow (1 + binStep/10,000)^id in Q64.64", () => {
  assert.equal(dlmmBinPrice(0, 10), ONE);
  // One step up is the base itself: 2^64 + floor(10 x 2^64 / 10,000).
  assert.equal(dlmmBinPrice(1, 10), ONE + (10n * ONE) / 10_000n);
  for (const binStep of [1, 4, 10, 25, 100]) {
    for (const binId of [-1_000, -1, 1, 7, 1_000, 2_000, binStep <= 10 ? -6_730 : -1_500]) {
      const approx = Number(dlmmBinPrice(binId, binStep)) / 2 ** 64;
      const expected = Math.pow(1 + binStep / 10_000, binId);
      assert.ok(Math.abs(approx / expected - 1) < 1e-10, "bin " + binId + " step " + binStep);
    }
  }
  // 1.01^-6,730 (about 1e-29) is below the smallest Q64.64 step: refused, as the program refuses it.
  assert.throws(() => dlmmBinPrice(-6_730, 100), /no representable price/);
  assert.ok(dlmmBinPrice(-1, 10) < ONE && dlmmBinPrice(-1, 10) > (ONE * 998n) / 1_000n);
  assert.throws(() => dlmmBinPrice(DLMM_MAX_EXPONENTIAL, 1), DlmmQuoteError);
  assert.throws(() => dlmmBinPrice(1, 0), DlmmQuoteError);
  // (1.0001)^524,287 has no Q64.64 representation: refused, never rounded to some value.
  assert.throws(() => dlmmBinPrice(DLMM_MAX_EXPONENTIAL - 1, 1), /no representable price/);
});

test("a single bin: the fee comes off the input and the rest trades at the bin price", () => {
  const quote = quoteDlmmExactIn(request({ bins: [yBin(0, 1_000_000n)], amountIn: 1_000n }));
  // fee = ceil(1,000 x 1,000,000 / 1e9) = 1; out = 999 x 1.0
  assert.equal(quote.fee, 1n);
  assert.equal(quote.amountOut, 999n);
  assert.equal(quote.endActiveId, 0);
  assert.equal(quote.fills.length, 1);
  assert.deepEqual(quote.fills[0]?.feeRates, { base: 1_000_000n, variable: 0n, total: 1_000_000n });

  const up = quoteDlmmExactIn(request({ bins: [{ binId: 0, amountX: 1_000_000n, amountY: 0n }], amountIn: 1_000n, direction: "yToX" }));
  assert.equal(up.fee, 1n);
  assert.equal(up.amountOut, 999n);
  assert.equal(up.endActiveId, 0);
});

test("crossing bins: a drained bin takes its full input plus fee on top, the next bin takes the rest", () => {
  const quote = quoteDlmmExactIn(request({ bins: [yBin(0, 100n), yBin(-1, 100n)], amountIn: 150n }));
  // Bin 0 at price 1: needs 100 X, fee on top ceil(100 x 1e6 / (1e9 - 1e6)) = 1, so 101 drains it.
  assert.deepEqual(
    quote.fills.map((f) => [f.binId, f.amountIn, f.amountOut, f.fee]),
    [
      [0, 101n, 100n, 1n],
      // Bin -1 at price 0.999...: fee ceil(49 x 1e6 / 1e9) = 1, out floor(48 x 0.999) = 47.
      [-1, 49n, 47n, 1n],
    ],
  );
  assert.equal(quote.amountOut, 147n);
  assert.equal(quote.fee, 2n);
  assert.equal(quote.endActiveId, -1);
  // Moving one bin away from the reference adds 10,000 to the accumulator.
  assert.equal(quote.fills[1]?.volatilityAccumulator, 10_000);
});

test("an input that exactly drains a bin stays in it; one more unit needs the next bin", () => {
  const exact = quoteDlmmExactIn(request({ bins: [yBin(0, 100n)], amountIn: 101n }));
  assert.equal(exact.amountOut, 100n);
  assert.equal(exact.fee, 1n);
  assert.equal(exact.endActiveId, 0);

  assert.throws(
    () => quoteDlmmExactIn(request({ bins: [yBin(0, 100n)], amountIn: 102n })),
    (error: unknown) => error instanceof DlmmInsufficientLiquidityError && error.nextBinId === -1 && error.amountInRemaining === 1n,
  );
});

test("empty bins are crossed without trading, and the fee where the swap fills is priced at its distance", () => {
  const fees = { ...FEES, variableFeeControl: 10_000 };
  const quote = quoteDlmmExactIn(request({
    fees,
    bins: [yBin(0, 0n), { binId: -1, amountX: 500n, amountY: 0n }, yBin(-2, 10_000_000n)],
    amountIn: 1_000_000n,
  }));
  assert.equal(quote.fills.length, 1);
  const fill = quote.fills[0];
  assert.equal(fill?.binId, -2);
  // Two bins from the reference: accumulator 20,000; variable fee ceil(10,000 x (20,000 x 10)^2 / 1e11) = 4,000.
  assert.equal(fill?.volatilityAccumulator, 20_000);
  assert.deepEqual(fill?.feeRates, { base: 1_000_000n, variable: 4_000n, total: 1_004_000n });
  // fee = ceil(1,000,000 x 1,004,000 / 1e9) = 1,004; out = floor(998,996 x price(-2)).
  assert.equal(quote.fee, 1_004n);
  assert.equal(quote.amountOut, (998_996n * dlmmBinPrice(-2, 10)) >> 64n);
  assert.equal(quote.amountOut, 997_001n);
  assert.equal(quote.endActiveId, -2);
});

test("the recorded pair: X in walks down at rising fees, Y in walks up towards the reference at falling fees", () => {
  const fees = decodeDlmmFeeParameters(recordedBytes);
  const pair = decodeMeteoraLbPair(recordedBytes);
  const bins = [-6_732, -6_731, -6_730, -6_729, -6_728].map((binId) => ({ binId, amountX: 5_000_000_000n, amountY: 400_000_000n }));
  const now = fees.lastUpdateTimestamp + 10n; // inside the filter period: references unchanged

  const down = quoteDlmmExactIn({ pair, fees, bins, amountIn: 7_000_000_000n, direction: "xToY", nowUnixSeconds: now });
  // Base 10,000 x 4 x 10 = 400,000. Variable ceil(120,000 x (acc x 4)^2 / 1e11): acc 20,277 -> 7,895; acc 30,277 -> 17,601.
  assert.deepEqual(down.fills.map((f) => [f.binId, f.volatilityAccumulator, f.feeRates.total]), [
    [-6_730, 20_277, 407_895n],
    [-6_731, 30_277, 417_601n],
  ]);
  const drained = down.fills[0];
  assert.ok(drained !== undefined);
  assert.equal(drained.amountOut, 400_000_000n);
  const needed = (400_000_000n * ONE + drained.price - 1n) / drained.price;
  const feeOnTop = (needed * 407_895n + (1_000_000_000n - 407_895n) - 1n) / (1_000_000_000n - 407_895n);
  assert.equal(drained.amountIn, needed + feeOnTop);
  assert.equal(drained.fee, feeOnTop);
  const partial = down.fills[1];
  assert.ok(partial !== undefined);
  assert.equal(partial.amountIn, 7_000_000_000n - drained.amountIn);
  assert.equal(partial.fee, (partial.amountIn * 417_601n + 999_999_999n) / 1_000_000_000n);
  assert.equal(partial.amountOut, ((partial.amountIn - partial.fee) * partial.price) >> 64n);
  assert.equal(down.amountOut, drained.amountOut + partial.amountOut);
  assert.equal(down.fee, drained.fee + partial.fee);
  assert.equal(down.endActiveId, -6_731);
  // Sanity against the human price: about 67.8 USDC per SOL at bin -6,730, step 4.
  assert.ok(Math.abs(Number(drained.price) / 2 ** 64 * 1_000 - 67.78) < 0.01);

  const up = quoteDlmmExactIn({ pair, fees, bins, amountIn: 600_000_000n, direction: "yToX", nowUnixSeconds: now });
  // One bin from the reference: acc 10,277 -> variable 2,028, cheaper than the active bin.
  assert.deepEqual(up.fills.map((f) => [f.binId, f.volatilityAccumulator, f.feeRates.total]), [
    [-6_730, 20_277, 407_895n],
    [-6_729, 10_277, 402_028n],
  ]);
  assert.equal(up.fills[0]?.amountOut, 5_000_000_000n);
  assert.equal(up.endActiveId, -6_729);
});

test("volatility references: kept inside the filter period, decayed until the decay period, then reset", () => {
  const fees = decodeDlmmFeeParameters(recordedBytes);
  const pair = decodeMeteoraLbPair(recordedBytes);
  const bins = [{ binId: pair.activeId, amountX: 0n, amountY: 400_000_000n }];
  const accumulatorAfter = (elapsed: bigint) =>
    quoteDlmmExactIn({ pair, fees, bins, amountIn: 1_000_000_000n, direction: "xToY", nowUnixSeconds: fees.lastUpdateTimestamp + elapsed }).fills[0]?.volatilityAccumulator;
  assert.equal(accumulatorAfter(29n), 20_277);
  // From the filter period on, the reference moves to the active bin and keeps half the accumulator: floor(20,277 x 5,000 / 10,000).
  assert.equal(accumulatorAfter(30n), 10_138);
  assert.equal(accumulatorAfter(599n), 10_138);
  assert.equal(accumulatorAfter(600n), 0);
  // A clock behind the last update keeps the references.
  assert.equal(accumulatorAfter(-5n), 20_277);
  const reset = quoteDlmmExactIn({ pair, fees, bins, amountIn: 1_000_000_000n, direction: "xToY", nowUnixSeconds: fees.lastUpdateTimestamp + 600n });
  assert.equal(reset.fee, 400_000n);
});

test("the accumulator is capped at the pair's maximum", () => {
  const fees = { ...FEES, variableFeeControl: 10_000, maxVolatilityAccumulator: 25_000, indexReference: 30 };
  const quote = quoteDlmmExactIn(request({ fees, bins: [yBin(0, 1_000_000n)], amountIn: 1_000n }));
  assert.equal(quote.fills[0]?.volatilityAccumulator, 25_000);
  // ceil(10,000 x (25,000 x 10)^2 / 1e11) = 6,250
  assert.equal(quote.fills[0]?.feeRates.variable, 6_250n);
});

test("fee edge cases: one unit, the 10% cap, the power factor, a venue with no fee, ceiling on the variable part", () => {
  const tiny = quoteDlmmExactIn(request({ bins: [yBin(0, 1_000n)], amountIn: 1n }));
  assert.equal(tiny.fee, 1n);
  assert.equal(tiny.amountOut, 0n);

  const capped = { ...FEES, baseFactor: 65_535, baseFeePowerFactor: 1 };
  const capPair = { ...PAIR, binStep: 100 };
  assert.deepEqual(dlmmFeeRates(capped, 100, 0), { base: 655_350_000n, variable: 0n, total: DLMM_MAX_FEE_RATE });
  const capQuote = quoteDlmmExactIn(request({ pair: capPair, fees: capped, bins: [yBin(0, 1_000_000n)], amountIn: 1_000n }));
  assert.equal(capQuote.fee, 100n);
  assert.equal(capQuote.amountOut, 900n);

  assert.equal(dlmmFeeRates({ ...FEES, baseFactor: 5_000, baseFeePowerFactor: 2 }, 10, 0).base, 50_000_000n);

  // The venue's own fee configured to zero: nothing is charged and nothing is added for Bark.
  const free = quoteDlmmExactIn(request({ fees: { ...FEES, baseFactor: 0 }, bins: [yBin(0, 1_000_000n)], amountIn: 1_000n }));
  assert.equal(free.fee, 0n);
  assert.equal(free.amountOut, 1_000n);

  // 1 x (10,000 x 1)^2 / 1e11 = 0.001 rounds up to 1; zero control means no variable fee at any accumulator.
  assert.equal(dlmmFeeRates({ ...FEES, variableFeeControl: 1 }, 1, 10_000).variable, 1n);
  assert.equal(dlmmFeeRates(FEES, 10, 300_000).variable, 0n);
});

test("bins that run out stop the quote; nothing is extrapolated or skipped", () => {
  const isShort = (nextBinId: number, remaining: bigint) => (error: unknown) =>
    error instanceof DlmmInsufficientLiquidityError && error.name === "DlmmInsufficientLiquidityError" && error.nextBinId === nextBinId && error.amountInRemaining === remaining && /insufficient decoded liquidity/.test(error.message);
  assert.throws(() => quoteDlmmExactIn(request({ bins: [], amountIn: 500n })), isShort(0, 500n));
  // Bin -1 is missing although -2 has liquidity: the walk stops at -1.
  assert.throws(() => quoteDlmmExactIn(request({ bins: [yBin(0, 100n), yBin(-2, 1_000_000n)], amountIn: 150n })), isShort(-1, 49n));
  assert.throws(
    () => quoteDlmmExactIn(request({ bins: [{ binId: 0, amountX: 100n, amountY: 0n }], amountIn: 150n, direction: "yToX" })),
    isShort(1, 49n),
  );
  // Bins on the far side of the active bin are never used.
  assert.throws(() => quoteDlmmExactIn(request({ bins: [yBin(0, 10n), yBin(1, 1_000_000n)], amountIn: 100n })), isShort(-1, 89n));
});

test("refusals: bad amounts, a disabled pair, duplicate or malformed bins, and values the program cannot cast", () => {
  const bins = [yBin(0, 1_000n)];
  for (const amountIn of [0n, -1n, U64_MAX + 1n]) {
    assert.throws(() => quoteDlmmExactIn(request({ bins, amountIn })), /amountIn must be a positive u64/);
  }
  assert.throws(() => quoteDlmmExactIn(request({ bins, amountIn: 5 as unknown as bigint })), /amountIn/);
  assert.throws(() => quoteDlmmExactIn(request({ bins, pair: { ...PAIR, status: 1 } })), /status 1 is not enabled/);
  assert.throws(() => quoteDlmmExactIn(request({ bins: [yBin(0, 1n), yBin(0, 2n)] })), /supplied twice/);
  assert.throws(() => quoteDlmmExactIn(request({ bins: [yBin(0.5, 1n)] })), /binId must be an integer/);
  assert.throws(() => quoteDlmmExactIn(request({ bins: [yBin(0, -1n)] })), /does not fit in u64/);
  assert.throws(() => quoteDlmmExactIn(request({ bins: [yBin(0, U64_MAX + 1n)] })), /does not fit in u64/);
  assert.throws(() => quoteDlmmExactIn(request({ bins, direction: "sideways" as "xToY" })), /direction/);
  assert.throws(() => quoteDlmmExactIn(request({ bins, nowUnixSeconds: 1_000 as unknown as bigint })), /nowUnixSeconds/);
  assert.throws(() => quoteDlmmExactIn(request({ bins, pair: { ...PAIR, binStep: 0 } })), /binStep/);
  assert.throws(() => quoteDlmmExactIn(request({ bins, fees: { ...FEES, baseFactor: 70_000 } })), /baseFactor/);
  assert.throws(() => quoteDlmmExactIn(request({ bins, fees: { ...FEES, lastUpdateTimestamp: 1_000 as unknown as bigint } })), /lastUpdateTimestamp/);
  // A deep bin at a tiny price would need more than u64 X to drain: the program reverts, so the quote refuses.
  const deep = { ...PAIR, activeId: -1_000, binStep: 100 };
  assert.throws(() => quoteDlmmExactIn(request({ pair: deep, bins: [yBin(-1_000, U64_MAX)], amountIn: 10n })), /max input does not fit in u64/);
});

test("over a sweep of inputs the fills add up and more input never gives less output", () => {
  const fees = { ...FEES, variableFeeControl: 40_000 };
  const bins = [yBin(1, 999n), yBin(0, 5_000n), yBin(-1, 0n), yBin(-2, 7_000n), yBin(-3, 3_000n)];
  const upBins = [-1, 0, 1, 2, 3].map((binId) => ({ binId, amountX: 4_000n, amountY: 0n }));
  for (const [direction, binSet] of [["xToY", bins], ["yToX", upBins]] as const) {
    let previous = 0n;
    for (let amount = 1n; amount <= 12_000n; amount += 37n) {
      const quote = quoteDlmmExactIn(request({ fees, bins: binSet, amountIn: amount, direction }));
      assert.equal(quote.fills.reduce((sum, f) => sum + f.amountIn, 0n), amount);
      assert.equal(quote.fills.reduce((sum, f) => sum + f.amountOut, 0n), quote.amountOut);
      assert.equal(quote.fills.reduce((sum, f) => sum + f.fee, 0n), quote.fee);
      assert.ok(quote.amountOut >= previous, direction + " " + amount);
      for (const fill of quote.fills) assert.ok(fill.fee <= fill.amountIn && fill.fee * 10n <= fill.amountIn + 10n);
      previous = quote.amountOut;
    }
  }
});
