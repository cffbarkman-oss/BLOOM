import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { WHIRLPOOL_ACCOUNT_SIZE, WHIRLPOOL_DISCRIMINATOR, decodeOrcaWhirlpool, type OrcaWhirlpool } from "../src/orca-whirlpool.js";
import {
  WHIRLPOOL_MAX_SQRT_PRICE_X64,
  WHIRLPOOL_MIN_SQRT_PRICE_X64,
  quoteWhirlpoolExactIn,
  quoteWhirlpoolExactOut,
  readWhirlpoolQuoteInput,
  whirlpoolSqrtPriceAtTick,
  type WhirlpoolQuote,
  type WhirlpoolQuoteRequest,
  type WhirlpoolQuoteResult,
} from "../src/whirlpool-quote.js";

// Vectors: the simple pools below are derived by hand in the comments. The "messy" pool and the bit table come
// from outside this module: an independent Python model of the reference program's full swap loop (boundary
// treated as an initialized tick) and the reference commit's own tick_math test vectors.

const Q64 = 1n << 64n;
const U64_MAX = Q64 - 1n;
/** sqrt_price_from_tick_index(64), from the reference tick_math test vectors. */
const SQRT_TICK_64 = 18505865242158250041n;

function pool(overrides: Partial<OrcaWhirlpool> = {}): OrcaWhirlpool {
  return {
    whirlpoolsConfig: "config",
    tickSpacing: 64,
    feeRateHundredthsBps: 3000,
    protocolFeeRateBps: 1300,
    liquidity: Q64,
    sqrtPrice: Q64,
    tickCurrentIndex: 0,
    tokenMintA: "mint-a",
    tokenVaultA: "vault-a",
    tokenMintB: "mint-b",
    tokenVaultB: "vault-b",
    rewardLastUpdatedTimestamp: 0n,
    ...overrides,
  };
}

function request(p: OrcaWhirlpool, inputMint: string, amount: bigint): WhirlpoolQuoteRequest {
  return { pool: p, tickSpacingSeed: p.tickSpacing, inputMint, amount };
}

function ok(result: WhirlpoolQuoteResult): WhirlpoolQuote {
  if (!result.ok) assert.fail("expected a quote, got " + result.error.code + ": " + result.error.message);
  return result.quote;
}

function refusal(result: WhirlpoolQuoteResult, code: string) {
  if (result.ok) assert.fail("expected refusal " + code);
  assert.equal(result.error.code, code, result.error.message);
  return result.error;
}

function crossing(result: WhirlpoolQuoteResult) {
  const error = refusal(result, "crosses-tick");
  if (error.code !== "crosses-tick") assert.fail("not a crossing");
  return error;
}

function quoteOf(exactIn: boolean, req: WhirlpoolQuoteRequest): WhirlpoolQuoteResult {
  return exactIn ? quoteWhirlpoolExactIn(req) : quoteWhirlpoolExactOut(req);
}

describe("Orca Whirlpool quote inside one tick spacing interval", () => {
  test("tick to sqrt price matches the reference bit vectors", () => {
    const vectors: [number, bigint, bigint][] = [
      [0, 18446744073709551616n, 18446744073709551616n],
      [1, 18447666387855959850n, 18445821805675392311n],
      [2, 18448588748116922571n, 18444899583751176498n],
      [4, 18450433606991734263n, 18443055278223354162n],
      [8, 18454123878217468680n, 18439367220385604838n],
      [16, 18461506635090006701n, 18431993317065449817n],
      [32, 18476281010653910144n, 18417254355718160513n],
      [64, 18505865242158250041n, 18387811781193591352n],
      [128, 18565175891880433522n, 18329067761203520168n],
      [256, 18684368066214940582n, 18212142134806087854n],
      [512, 18925053041275764671n, 17980523815641551639n],
      [1024, 19415764168677886926n, 17526086738831147013n],
      [2048, 20435687552633177494n, 16651378430235024244n],
      [4096, 22639080592224303007n, 15030750278693429944n],
      [8192, 27784196929998399742n, 12247334978882834399n],
      [16384, 41848122137994986128n, 8131365268884726200n],
      [32768, 94936283578220370716n, 3584323654723342297n],
      [65536, 488590176327622479860n, 696457651847595233n],
      [131072, 12941056668319229769860n, 26294789957452057n],
      [262144, 9078618265828848800676189n, 37481735321082n],
    ];
    for (const [tick, positive, negative] of vectors) {
      assert.equal(whirlpoolSqrtPriceAtTick(tick), positive, "tick " + tick);
      assert.equal(whirlpoolSqrtPriceAtTick(-tick), negative, "tick -" + tick);
    }
    assert.equal(whirlpoolSqrtPriceAtTick(443636), WHIRLPOOL_MAX_SQRT_PRICE_X64);
    assert.equal(whirlpoolSqrtPriceAtTick(-443636), WHIRLPOOL_MIN_SQRT_PRICE_X64);
    assert.throws(() => whirlpoolSqrtPriceAtTick(443637), RangeError);
    assert.throws(() => whirlpoolSqrtPriceAtTick(1.5), RangeError);
  });

  test("selling B exact-in: hand-computed quote and range", () => {
    // Liquidity 2^64 at sqrt price 2^64 (tick 0), spacing 64, fee 3000 (0.30%), protocol 1300 bps.
    // moved = floor(1e9 x 997000 / 1e6) = 997,000,000; next = 2^64 + floor(997e6 x 2^64 / 2^64).
    // out = floor(2^64 x 997e6 / (2^64 + 997e6)) = 996,999,999 (997e6^2 < 2^64); fee = 1e9 - 997e6.
    const q = ok(quoteWhirlpoolExactIn(request(pool(), "mint-b", 1_000_000_000n)));
    assert.equal(q.kind, "exact-in");
    assert.equal(q.direction, "b-to-a");
    assert.equal(q.inputMint, "mint-b");
    assert.equal(q.outputMint, "mint-a");
    assert.equal(q.amountIn, 1_000_000_000n);
    assert.equal(q.amountOut, 996_999_999n);
    assert.equal(q.feeAmount, 3_000_000n);
    assert.equal(q.protocolFee, 390_000n);
    assert.equal(q.lpFee, 2_610_000n);
    assert.equal(q.sqrtPriceAfterX64, Q64 + 997_000_000n);
    // Boundary: tick 64. To reach it takes D = sqrt(64) - 2^64 of B (exact: liquidity is 2^64), so the largest
    // amount that stays inside is ceil(D x 1e6 / 997000) - 1.
    const d = SQRT_TICK_64 - Q64;
    assert.equal(d, 59_121_168_448_698_425n);
    assert.equal(q.boundaryTickIndex, 64);
    assert.equal(q.boundarySqrtPriceX64, SQRT_TICK_64);
    assert.equal(q.maxAmountInRange, (d * 1_000_000n + 996_999n) / 997_000n - 1n);
    assert.equal(q.maxAmountInRange, 59_299_065_645_635_330n);
  });

  test("selling B exact-out: hand-computed quote", () => {
    // Buy 1e9 of A: next = ceil(2^128 / (2^64 - 1e9)) = 2^64 + 1e9 + 1; B in = next - 2^64 = 1,000,000,001;
    // fee = ceil(1,000,000,001 x 3000 / 997000) = 3,009,028.
    const q = ok(quoteWhirlpoolExactOut(request(pool(), "mint-b", 1_000_000_000n)));
    assert.equal(q.kind, "exact-out");
    assert.equal(q.sqrtPriceAfterX64, Q64 + 1_000_000_001n);
    assert.equal(q.amountOut, 1_000_000_000n);
    assert.equal(q.feeAmount, 3_009_028n);
    assert.equal(q.amountIn, 1_000_000_001n + 3_009_028n);
    assert.equal(q.protocolFee, 391_173n);
    assert.equal(q.maxAmountInRange, 58_932_292_515_960_261n);
  });

  test("selling A: hand-computed exact-in and exact-out quotes", () => {
    // Sqrt price 2^64 + 2^48 sits inside tick 0 (sqrt(1) = 2^64 + 922314146298234); the boundary is tick 0.
    const p = pool({ sqrtPrice: Q64 + (1n << 48n) });
    const buy = ok(quoteWhirlpoolExactOut(request(p, "mint-a", 1_000_000_000n)));
    // Exact-out of B: next = price - ceil(1e9 x 2^64 / 2^64); the range ends where D = 2^48 of B is out, so
    // floor(D x L / 2^64) - 1 = 2^48 - 1, and the price-before-boundary bound ((D - 1) x L) >> 64 agrees.
    assert.equal(buy.direction, "a-to-b");
    assert.equal(buy.sqrtPriceAfterX64, Q64 + (1n << 48n) - 1_000_000_000n);
    assert.equal(buy.amountOut, 1_000_000_000n);
    assert.equal(buy.amountIn, 1_002_978_420n);
    assert.equal(buy.feeAmount, 3_008_936n);
    assert.equal(buy.maxAmountInRange, (1n << 48n) - 1n);
    const sell = ok(quoteWhirlpoolExactIn(request(p, "mint-a", 1_000_000_000n)));
    // Exact-in of A: A to the boundary = ceil(2^128 x 2^48 / ((2^64 + 2^48) x 2^64)) = ceil(2^64 / 65537), and
    // 2^64 = 65537 x 281470681808895 + 1, so it is 281,470,681,808,896.
    assert.equal(sell.amountIn, 1_000_000_000n);
    assert.equal(sell.amountOut, 997_030_426n);
    assert.equal(sell.feeAmount, 3_000_000n);
    assert.equal(sell.sqrtPriceAfterX64, 18_447_025_547_689_231_846n);
    assert.equal(sell.maxAmountInRange, (281_470_681_808_896n * 1_000_000n + 996_999n) / 997_000n - 1n);
  });

  test("the largest in-range amount quotes; one more crosses", () => {
    const tick = -18_123;
    const messy = pool({
      tickSpacing: 8,
      tickCurrentIndex: tick,
      sqrtPrice: 7_454_401_134_180_879_543n,
      liquidity: 98_765_432_109_876_543_210n,
      feeRateHundredthsBps: 2500,
    });
    const cases: [boolean, string, number, bigint, bigint, bigint, bigint][] = [
      // exact-in, input, boundary tick, max, amount in, amount out, fee
      [true, "mint-a", -18_128, 66_510_820_035_202_397n, 66_510_820_035_202_397n, 10_831_120_960_370_960n, 166_277_050_088_037n],
      [false, "mint-a", -18_128, 10_831_120_960_370_960n, 66_510_820_035_202_366n, 10_831_120_960_370_960n, 166_277_050_088_006n],
      [true, "mint-b", -18_120, 5_144_400_122_232_725n, 5_144_400_122_232_725n, 31_419_967_821_488_319n, 12_861_000_305_586n],
      [false, "mint-b", -18_120, 31_419_967_821_488_319n, 5_144_400_122_232_721n, 31_419_967_821_488_319n, 12_861_000_305_582n],
    ];
    for (const [exactIn, input, boundaryTick, max, amountIn, amountOut, fee] of cases) {
      const label = (exactIn ? "exact-in " : "exact-out ") + input;
      const q = ok(quoteOf(exactIn, request(messy, input, max)));
      assert.equal(q.boundaryTickIndex, boundaryTick, label);
      assert.equal(q.maxAmountInRange, max, label);
      assert.equal(q.amountIn, amountIn, label);
      assert.equal(q.amountOut, amountOut, label);
      assert.equal(q.feeAmount, fee, label);
      // At the limit the price stops one unit short of the boundary, never on it.
      const boundary = whirlpoolSqrtPriceAtTick(boundaryTick);
      assert.equal(q.sqrtPriceAfterX64, input === "mint-a" ? boundary + 1n : boundary - 1n, label);
      const over = crossing(quoteOf(exactIn, request(messy, input, max + 1n)));
      assert.equal(over.maxAmountInRange, max, label);
      assert.equal(over.boundaryTickIndex, boundaryTick, label);
      assert.equal(over.boundarySqrtPriceX64, boundary, label);
    }
    for (const [exactIn, input, max] of [[true, "mint-b", 59_299_065_645_635_330n], [false, "mint-b", 58_932_292_515_960_261n]] as const) {
      ok(quoteOf(exactIn, request(pool(), input, max)));
      assert.equal(crossing(quoteOf(exactIn, request(pool(), input, max + 1n))).maxAmountInRange, max);
    }
  });

  test("a price on the boundary tick leaves an empty range", () => {
    // Sqrt price 2^64 is tick 0 itself: selling A must cross tick 0 first, so nothing stays inside.
    for (const exactIn of [true, false]) {
      const error = crossing(quoteOf(exactIn, request(pool(), "mint-a", 1n)));
      assert.equal(error.maxAmountInRange, 0n);
      assert.equal(error.boundaryTickIndex, 0);
    }
    // A sale of A that ended exactly on tick 64 leaves the index at 63 and the price at sqrt(64).
    const landed = pool({ tickCurrentIndex: 63, sqrtPrice: SQRT_TICK_64 });
    const up = crossing(quoteWhirlpoolExactIn(request(landed, "mint-b", 1n)));
    assert.equal(up.boundaryTickIndex, 64);
    assert.equal(up.maxAmountInRange, 0n);
    const down = ok(quoteWhirlpoolExactIn(request(landed, "mint-a", 1_000_000n)));
    assert.equal(down.boundaryTickIndex, 0);
    assert.equal(down.maxAmountInRange, 59_109_621_380_100_564n);
  });

  test("boundaries follow tick spacing, floor below zero, clamp at bounds", () => {
    const belowZero = pool({ tickCurrentIndex: -1, sqrtPrice: whirlpoolSqrtPriceAtTick(-1) });
    assert.equal(ok(quoteWhirlpoolExactIn(request(belowZero, "mint-a", 1_000_000n))).boundaryTickIndex, -64);
    assert.equal(ok(quoteWhirlpoolExactIn(request(belowZero, "mint-b", 1_000_000n))).boundaryTickIndex, 0);
    const nearMin = pool({ tickCurrentIndex: -443_630, sqrtPrice: whirlpoolSqrtPriceAtTick(-443_630), liquidity: 1000n });
    const low = crossing(quoteWhirlpoolExactIn(request(nearMin, "mint-a", U64_MAX)));
    assert.equal(low.boundaryTickIndex, -443_636);
    assert.equal(low.boundarySqrtPriceX64, WHIRLPOOL_MIN_SQRT_PRICE_X64);
    const nearMax = pool({ tickCurrentIndex: 443_630, sqrtPrice: whirlpoolSqrtPriceAtTick(443_630), liquidity: 1000n });
    const high = crossing(quoteWhirlpoolExactIn(request(nearMax, "mint-b", U64_MAX)));
    assert.equal(high.boundaryTickIndex, 443_636);
    assert.equal(high.boundarySqrtPriceX64, WHIRLPOOL_MAX_SQRT_PRICE_X64);
  });

  test("a zero-fee pool charges no venue fee and Bark adds none", () => {
    // Fee 0: next = 2^64 + 1e9 and out = floor(2^64 x 1e9 / (2^64 + 1e9)) = 999,999,999.
    const q = ok(quoteWhirlpoolExactIn(request(pool({ feeRateHundredthsBps: 0, protocolFeeRateBps: 0 }), "mint-b", 1_000_000_000n)));
    assert.equal(q.feeAmount, 0n);
    assert.equal(q.protocolFee, 0n);
    assert.equal(q.amountOut, 999_999_999n);
    assert.equal(q.barkFeeBps, 0);
    assert.equal(q.token2022TransferFee, "not-applied");
    assert.equal(ok(quoteWhirlpoolExactIn(request(pool(), "mint-b", 1_000n))).barkFeeBps, 0);
  });

  test("dust that buys nothing is refused, not quoted", () => {
    // 1 unit: floor(1 x 997000 / 1e6) = 0 moves the price by nothing, so all of it would be fee.
    refusal(quoteWhirlpoolExactIn(request(pool(), "mint-b", 1n)), "zero-output");
    // 334 units: 332 move the price, out = 331, and the 2 left over are fee.
    const q = ok(quoteWhirlpoolExactIn(request(pool(), "mint-b", 334n)));
    assert.equal(q.amountOut, 331n);
    assert.equal(q.feeAmount, 2n);
  });

  test("fee model, mint, amount and liquidity refusals are typed", () => {
    const p = pool();
    refusal(quoteWhirlpoolExactIn({ ...request(p, "mint-b", 1_000n), tickSpacingSeed: null }), "unknown-fee-model");
    refusal(quoteWhirlpoolExactIn({ ...request(p, "mint-b", 1_000n), tickSpacingSeed: 1088 }), "unknown-fee-model");
    refusal(quoteWhirlpoolExactOut(request(p, "mint-c", 1_000n)), "unknown-mint");
    refusal(quoteWhirlpoolExactIn(request(p, "mint-b", 0n)), "zero-amount");
    refusal(quoteWhirlpoolExactIn(request(p, "mint-b", -1n)), "invalid-amount");
    refusal(quoteWhirlpoolExactIn(request(p, "mint-b", 5 as unknown as bigint)), "invalid-amount");
    refusal(quoteWhirlpoolExactOut(request(p, "mint-b", U64_MAX + 1n)), "overflow");
    refusal(quoteWhirlpoolExactIn(request(pool({ liquidity: 0n }), "mint-b", 1_000n)), "zero-liquidity");
  });

  test("decoded fields the program cannot hold are refused", () => {
    const bad: Partial<OrcaWhirlpool>[] = [
      { feeRateHundredthsBps: 60_001 },
      { protocolFeeRateBps: 2_501 },
      { tickSpacing: 0 },
      { liquidity: 1n << 128n },
      { sqrtPrice: WHIRLPOOL_MIN_SQRT_PRICE_X64 - 1n },
      { tickCurrentIndex: 443_637 },
      { tickCurrentIndex: 5 },
    ];
    for (const fields of bad) {
      const p = pool(fields);
      refusal(quoteWhirlpoolExactIn({ ...request(p, "mint-b", 1_000n), tickSpacingSeed: 64 }), "invalid-pool");
    }
  });

  test("checked maths failures are refused as overflow", () => {
    // Buying 1000 of A at tick 400000 would cost more than u64 of B, though it stays inside the range.
    const dear = pool({ tickCurrentIndex: 400_000, sqrtPrice: whirlpoolSqrtPriceAtTick(400_000) });
    assert.equal(ok(quoteWhirlpoolExactOut(request(dear, "mint-b", 1n))).maxAmountInRange, 121_590_028n);
    refusal(quoteWhirlpoolExactOut(request(dear, "mint-b", 1_000n)), "overflow");
    // Liquidity 2^127 at tick 20000: liquidity x price passes 2^192, where the program's shift overflows.
    const deep = pool({ tickCurrentIndex: 20_000, sqrtPrice: whirlpoolSqrtPriceAtTick(20_000), liquidity: 1n << 127n });
    refusal(quoteWhirlpoolExactIn(request(deep, "mint-a", 1_000_000n)), "overflow");
  });

  test("readWhirlpoolQuoteInput decodes the pool and its seed", () => {
    const bytes = new Uint8Array(WHIRLPOOL_ACCOUNT_SIZE);
    for (let i = 0; i < 8; i += 1) bytes[i] = Number.parseInt(WHIRLPOOL_DISCRIMINATOR.slice(i * 2, i * 2 + 2), 16);
    bytes[41] = 64;                       // tick spacing 64
    bytes[43] = 64;                       // tick_spacing_seed 64
    bytes[45] = 0xb8; bytes[46] = 0x0b;   // fee rate 3000
    bytes[47] = 0x14; bytes[48] = 0x05;   // protocol fee rate 1300
    bytes[49 + 8] = 1;                    // liquidity 2^64
    bytes[65 + 8] = 1;                    // sqrt price 2^64, tick 0
    bytes.fill(1, 101, 133);              // token mint A
    bytes.fill(2, 181, 213);              // token mint B
    const input = readWhirlpoolQuoteInput(bytes);
    assert.deepEqual(input.pool, decodeOrcaWhirlpool(bytes));
    assert.equal(input.tickSpacingSeed, 64);
    const q = ok(quoteWhirlpoolExactIn({ ...input, inputMint: input.pool.tokenMintB, amount: 1_000_000_000n }));
    assert.equal(q.amountOut, 996_999_999n);
    bytes[43] = 0x40; bytes[44] = 0x04;   // a seed that is not the tick spacing
    const other = readWhirlpoolQuoteInput(bytes);
    assert.equal(other.tickSpacingSeed, 1088);
    refusal(quoteWhirlpoolExactIn({ ...other, inputMint: other.pool.tokenMintB, amount: 1_000n }), "unknown-fee-model");
    bytes[0] = 0;
    assert.throws(() => readWhirlpoolQuoteInput(bytes), /Not an Orca Whirlpool/);
  });
});
