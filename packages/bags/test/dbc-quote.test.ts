import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import {
  DBC_MAX_CURVE_POINTS,
  decodeDbcQuotePool,
  quoteDbcExactIn,
  type DbcCurvePoint,
  type DbcQuoteConfig,
  type DbcQuotePool,
  type DbcQuoteRequest,
  type DbcQuoteResult,
} from "../src/index.js";

/**
 * Offline and deterministic. Every expected amount, fee and sqrt price below was computed separately with the
 * swap-quote arithmetic of the pinned MIT @meteora-ag/dynamic-bonding-curve-sdk 2.0.1 (getSwapResultFromExactInput,
 * run on bn.js 5.2.2, both checked against their npm integrity values), not with this module. The SDK is not a
 * dependency and is not loaded here. Matching it is evidence of SDK parity, not of deployed program parity.
 *
 * Pools and configs are synthetic unless they say otherwise. The one recorded account is the mainnet VirtualPool
 * fixture also pinned by meteora-live.test.ts; no PoolConfig account is recorded, so its config is synthetic.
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

/** Vector F of docs/frontier/meteora-raydium-transactions.md: sqrt range [Q, 2Q], L = 12Q, so 12 quote buys 6 base. */
const F: Geometry = { start: Q, curve: [[2n * Q, 12n * Q]], migration: 2n * Q };
/** Two segments, with the migration price inside the second. */
const TWO: Geometry = { start: Q, curve: [[2n * Q, 12n * Q], [4n * Q, 40n * Q]], migration: 3n * Q };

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

function request(overrides: Partial<DbcQuoteRequest> = {}): DbcQuoteRequest {
  return {
    pool: pool(Q),
    config: config(F),
    side: "buy",
    amountIn: 12n,
    clock: { slot: 1_000n, unixTimestamp: 1_700_000_000n },
    baseTransferFee: null,
    ...overrides,
  };
}

interface Expected {
  amountOut: bigint;
  nextSqrtPrice: bigint;
  curveAmountIn: bigint;
  trading: bigint;
  protocol: bigint;
  numerator?: bigint;
}

function assertQuote(result: DbcQuoteResult, expected: Expected): void {
  assert.equal(result.ok, true, result.ok ? "" : result.error.code + ": " + result.error.message);
  if (!result.ok) return;
  const quote = result.quote;
  assert.equal(quote.amountOut, expected.amountOut, "amountOut");
  assert.equal(quote.nextSqrtPrice, expected.nextSqrtPrice, "nextSqrtPrice");
  assert.equal(quote.curveAmountIn, expected.curveAmountIn, "curveAmountIn");
  assert.equal(quote.fee.trading, expected.trading, "trading fee");
  assert.equal(quote.fee.protocol, expected.protocol, "protocol fee");
  assert.equal(quote.fee.total, expected.trading + expected.protocol, "fee total");
  if (expected.numerator !== undefined) assert.equal(quote.fee.numerator, expected.numerator, "fee numerator");
  assert.equal(quote.fee.referral, 0n);
  assert.equal(quote.barkFeeBps, 0);
}

function assertRefused(result: DbcQuoteResult, code: string): void {
  assert.equal(result.ok, false, "expected a refusal: " + code);
  if (!result.ok) assert.equal(result.error.code, code, result.error.message);
}

describe("DBC curve quote", () => {
  const fixture = JSON.parse(readFileSync(join(process.cwd(), "packages/bags/test/fixtures/meteora-dbc-virtual-pool.json"), "utf8"));
  const fixtureBytes = new Uint8Array(Buffer.from(fixture.dataBase64, "base64"));

  test("the recorded VirtualPool decodes the quote fields at the IDL offsets", () => {
    const decoded = decodeDbcQuotePool(fixtureBytes);
    assert.equal(decoded.config, CONFIG);
    assert.equal(decoded.sqrtPrice, 451851103559658999n);
    assert.equal(decoded.quoteReserve, 10964639857n);
    assert.equal(decoded.activationPoint, 411939731n);
    assert.equal(decoded.poolType, 1);
    assert.equal(decoded.volatilityAccumulator, 0n);
    assert.equal(decoded.isMigrated, true);
  });

  test("the recorded pool has migrated, so it is refused", () => {
    const fixturePool = decodeDbcQuotePool(fixtureBytes);
    const result = quoteDbcExactIn(request({
      pool: fixturePool,
      config: config({ start: 1n << 58n, curve: [[1n << 60n, 10n ** 30n]], migration: 3n << 58n }),
      baseTransferFee: "none",
      clock: { slot: 411940731n, unixTimestamp: 0n },
    }));
    assertRefused(result, "migrated");
  });

  test("the recorded pool, flag cleared, prices on a synthetic config", () => {
    const bytes = fixtureBytes.slice();
    bytes[305] = 0;
    const decoded = decodeDbcQuotePool(bytes);
    const synthetic = config({ start: 1n << 58n, curve: [[1n << 60n, 10n ** 30n]], migration: 3n << 58n }, {
      baseFee: { cliffFeeNumerator: 10_000_000n, firstFactor: 0n, secondFactor: 0n, thirdFactor: 0n, baseFeeMode: 0 },
    });
    const at = { pool: decoded, config: synthetic, baseTransferFee: "none" as const, clock: { slot: 411940731n, unixTimestamp: 0n } };
    const buy = quoteDbcExactIn(request({ ...at, side: "buy", amountIn: 1_000_000_000n }));
    assertQuote(buy, { amountOut: 945258467156n, nextSqrtPrice: 788730646811388077n, curveAmountIn: 990000000n,
      trading: 8000000n, protocol: 2000000n, numerator: 10_000_000n });
    if (buy.ok) assert.equal(buy.quote.baseTransferFee, "none");
    assertQuote(quoteDbcExactIn(request({ ...at, side: "sell", amountIn: 1_000_000_000_000n })), {
      amountOut: 409132862n, nextSqrtPrice: 311224134797161505n, curveAmountIn: 1_000_000_000_000n, trading: 3306125n, protocol: 826531n,
    });
    const outputMode = quoteDbcExactIn(request({ ...at, side: "buy", amountIn: 1_000_000_000n, config: { ...synthetic, collectFeeMode: 1 } }));
    assertQuote(outputMode, { amountOut: 941197853629n, nextSqrtPrice: 792133470480597462n, curveAmountIn: 1_000_000_000n,
      trading: 7605639222n, protocol: 1901409805n });
    if (outputMode.ok) assert.equal(outputMode.quote.fee.token, "base");
    // Token-2022 base mint (pool_type 1): the transfer fee must be read, never assumed absent.
    assertRefused(quoteDbcExactIn(request({ ...at, side: "buy", amountIn: 1_000_000_000n, baseTransferFee: null })), "unknown-transfer-fee");
    assertRefused(quoteDbcExactIn(request({ ...at, side: "buy", amountIn: 1_000_000_000n, baseTransferFee: "charged" })), "unsupported-transfer-fee");
  });

  test("the final buy on the recorded pool reaches the migration price", () => {
    const bytes = fixtureBytes.slice();
    bytes[305] = 0;
    // The segment holds 10^30 x (migration - sqrt) / 2^128 quote, between 1213227792 and 1213227793: the
    // capacity rounds up, so the lower amount is a part fill and the upper one reaches the migration price.
    const at = {
      pool: decodeDbcQuotePool(bytes),
      config: config({ start: 1n << 58n, curve: [[1n << 60n, 10n ** 30n]], migration: 3n << 58n }),
      baseTransferFee: "none" as const,
      clock: { slot: 411940731n, unixTimestamp: 0n },
    };
    assertQuote(quoteDbcExactIn(request({ ...at, amountIn: 1213227792n })),
      { amountOut: 1056636101536n, nextSqrtPrice: 864691128235683009n, curveAmountIn: 1213227792n, trading: 0n, protocol: 0n });
    assertQuote(quoteDbcExactIn(request({ ...at, amountIn: 1213227793n })),
      { amountOut: 1056636101829n, nextSqrtPrice: 3n << 58n, curveAmountIn: 1213227793n, trading: 0n, protocol: 0n });
    assertRefused(quoteDbcExactIn(request({ ...at, amountIn: 1213227794n })), "exceeds-curve");
  });

  test("vector F buys: exact at the bound, refused past it", () => {
    const at = { pool: pool(Q), config: config(F) };
    assertQuote(quoteDbcExactIn(request({ ...at, amountIn: 11n })),
      { amountOut: 5n, nextSqrtPrice: 35356259474609973930n, curveAmountIn: 11n, trading: 0n, protocol: 0n });
    const full = quoteDbcExactIn(request({ ...at, amountIn: 12n }));
    assertQuote(full, { amountOut: 6n, nextSqrtPrice: 2n * Q, curveAmountIn: 12n, trading: 0n, protocol: 0n });
    if (full.ok) assert.equal(full.quote.baseTransferFee, "not-applicable");
    assertRefused(quoteDbcExactIn(request({ ...at, amountIn: 13n })), "exceeds-curve");
    // One quote unit moves the price but buys less than one base unit.
    assertRefused(quoteDbcExactIn(request({ ...at, amountIn: 1n })), "zero-output");
  });

  test("vector F with a 10% fee on the quote input", () => {
    const at = { pool: pool(Q), config: config(F, { baseFee: { cliffFeeNumerator: 100_000_000n, firstFactor: 0n, secondFactor: 0n, thirdFactor: 0n, baseFeeMode: 0 } }) };
    assertQuote(quoteDbcExactIn(request({ ...at, amountIn: 13n })),
      { amountOut: 5n, nextSqrtPrice: 35356259474609973930n, curveAmountIn: 11n, trading: 2n, protocol: 0n });
    assertQuote(quoteDbcExactIn(request({ ...at, amountIn: 14n })),
      { amountOut: 6n, nextSqrtPrice: 2n * Q, curveAmountIn: 12n, trading: 2n, protocol: 0n });
    assertRefused(quoteDbcExactIn(request({ ...at, amountIn: 15n })), "exceeds-curve");
  });

  test("vector F with a 10% fee on the base output", () => {
    const fee = { cliffFeeNumerator: 100_000_000n, firstFactor: 0n, secondFactor: 0n, thirdFactor: 0n, baseFeeMode: 0 };
    const at = { pool: pool(Q), config: config(F, { collectFeeMode: 1, baseFee: fee }) };
    assertQuote(quoteDbcExactIn(request({ ...at, amountIn: 12n })),
      { amountOut: 5n, nextSqrtPrice: 2n * Q, curveAmountIn: 12n, trading: 1n, protocol: 0n });
    assertRefused(quoteDbcExactIn(request({ ...at, amountIn: 13n })), "exceeds-curve");
  });

  test("vector F sells walk back down to the start price", () => {
    const at = { pool: pool(2n * Q), side: "sell" as const };
    assertQuote(quoteDbcExactIn(request({ ...at, amountIn: 1n })),
      { amountOut: 3n, nextSqrtPrice: 31622989840644945628n, curveAmountIn: 1n, trading: 0n, protocol: 0n });
    assertQuote(quoteDbcExactIn(request({ ...at, amountIn: 6n })),
      { amountOut: 12n, nextSqrtPrice: Q, curveAmountIn: 6n, trading: 0n, protocol: 0n });
    assertRefused(quoteDbcExactIn(request({ ...at, amountIn: 7n })), "exceeds-curve");
    const fee = { cliffFeeNumerator: 100_000_000n, firstFactor: 0n, secondFactor: 0n, thirdFactor: 0n, baseFeeMode: 0 };
    // A sell pays its fee from the quote output in both collect modes.
    for (const collectFeeMode of [0, 1]) {
      const result = quoteDbcExactIn(request({ ...at, amountIn: 6n, config: config(F, { collectFeeMode, baseFee: fee }) }));
      assertQuote(result, { amountOut: 10n, nextSqrtPrice: Q, curveAmountIn: 6n, trading: 2n, protocol: 0n });
      if (result.ok) assert.equal(result.quote.fee.token, "quote");
    }
  });

  test("a buy crosses a curve point, then stops at migration", () => {
    const at = { pool: pool(Q), config: config(TWO) };
    assertQuote(quoteDbcExactIn(request({ ...at, amountIn: 12n })),
      { amountOut: 6n, nextSqrtPrice: 2n * Q, curveAmountIn: 12n, trading: 0n, protocol: 0n });
    assertQuote(quoteDbcExactIn(request({ ...at, amountIn: 20n })),
      { amountOut: 7n, nextSqrtPrice: 40582836962161013555n, curveAmountIn: 20n, trading: 0n, protocol: 0n });
    assertQuote(quoteDbcExactIn(request({ ...at, amountIn: 32n })),
      { amountOut: 10n, nextSqrtPrice: 46116860184273879040n, curveAmountIn: 32n, trading: 0n, protocol: 0n });
    // 12 quote fills the first segment and 40 the second up to 3Q, where the migration price stops the walk.
    assertQuote(quoteDbcExactIn(request({ ...at, amountIn: 52n })),
      { amountOut: 12n, nextSqrtPrice: 3n * Q, curveAmountIn: 52n, trading: 0n, protocol: 0n });
    assertRefused(quoteDbcExactIn(request({ ...at, amountIn: 53n })), "exceeds-curve");
  });

  test("a sell crosses a curve point using each segment's liquidity", () => {
    const at = { pool: pool(3n * Q), config: config(TWO), side: "sell" as const };
    const cases: [bigint, bigint, bigint][] = [
      [5n, 32n, 40247441615366294435n],
      [6n, 37n, 38165677393881830930n],
      [9n, 46n, 27670116110564327424n],
      [10n, 47n, 24595658764946068822n],
    ];
    for (const [amountIn, amountOut, nextSqrtPrice] of cases) {
      assertQuote(quoteDbcExactIn(request({ ...at, amountIn })), { amountOut, nextSqrtPrice, curveAmountIn: amountIn, trading: 0n, protocol: 0n });
    }
  });

  test("a sell past the start price fills when the clamp uses it all", () => {
    // The plain price after this one base unit lands below sqrt_start_price; the program stops the price
    // there, and the ceiling-rounded base for that move is the whole input, so nothing is left over.
    const start = 1208930122497324771422134n;
    const top = 1208930658442497405770395n;
    const geometry: Geometry = { start, curve: [[top, 96378967780120918178475802624n]], migration: top };
    const result = quoteDbcExactIn(request({ pool: pool(top, { quoteReserve: 1_000_000_000n }), config: config(geometry), side: "sell", amountIn: 1n }));
    assertQuote(result, { amountOut: 151797000n, nextSqrtPrice: start, curveAmountIn: 1n, trading: 0n, protocol: 0n });
  });

  test("the linear fee scheduler reduces per period, capped at its count", () => {
    const at = { pool: pool(2n * Q), side: "sell" as const, amountIn: 6n };
    const linear = (firstFactor: bigint) => config(F, {
      baseFee: { cliffFeeNumerator: 500_000_000n, firstFactor, secondFactor: 10n, thirdFactor: 100_000_000n, baseFeeMode: 0 },
    });
    // Period (125 - 100) / 10 = 2: 500M - 2 x 100M.
    assertQuote(quoteDbcExactIn(request({ ...at, config: linear(3n), clock: { slot: 125n, unixTimestamp: 0n } })),
      { amountOut: 8n, nextSqrtPrice: Q, curveAmountIn: 6n, trading: 4n, protocol: 0n, numerator: 300_000_000n });
    assertQuote(quoteDbcExactIn(request({ ...at, config: linear(3n), clock: { slot: 1_000n, unixTimestamp: 0n } })),
      { amountOut: 9n, nextSqrtPrice: Q, curveAmountIn: 6n, trading: 3n, protocol: 0n, numerator: 200_000_000n });
    // Six periods of 100M would take the fee below zero: the program's subtraction fails.
    assertRefused(quoteDbcExactIn(request({ ...at, config: linear(6n), clock: { slot: 1_000n, unixTimestamp: 0n } })), "fee-math-error");
  });

  test("the exponential fee scheduler compounds its reduction in Q64", () => {
    const at = { pool: pool(2n * Q), side: "sell" as const, amountIn: 6n, clock: { slot: 135n, unixTimestamp: 0n } };
    const exponential = (thirdFactor: bigint) => config(F, {
      baseFee: { cliffFeeNumerator: 500_000_000n, firstFactor: 10n, secondFactor: 10n, thirdFactor, baseFeeMode: 1 },
    });
    // Period 3 at 25% per period: 500M x 0.75^3.
    assertQuote(quoteDbcExactIn(request({ ...at, config: exponential(2_500n) })),
      { amountOut: 9n, nextSqrtPrice: Q, curveAmountIn: 6n, trading: 3n, protocol: 0n, numerator: 210_937_500n });
    // No reduction keeps the cliff fee, through the program's inverted power.
    assertQuote(quoteDbcExactIn(request({ ...at, config: exponential(0n) })),
      { amountOut: 6n, nextSqrtPrice: Q, curveAmountIn: 6n, trading: 5n, protocol: 1n, numerator: 500_000_000n });
    // A 100% reduction makes the power 0, which the program treats as an error.
    assertRefused(quoteDbcExactIn(request({ ...at, config: exponential(10_000n) })), "fee-math-error");
  });

  test("the scheduler reads the timestamp for activation type 1", () => {
    const fee = { cliffFeeNumerator: 500_000_000n, firstFactor: 3n, secondFactor: 10n, thirdFactor: 100_000_000n, baseFeeMode: 0 };
    const result = quoteDbcExactIn(request({
      pool: pool(2n * Q), side: "sell", amountIn: 6n,
      config: config(F, { activationType: 1, baseFee: fee }),
      clock: { slot: 99n, unixTimestamp: 125n },
    }));
    assertQuote(result, { amountOut: 8n, nextSqrtPrice: Q, curveAmountIn: 6n, trading: 4n, protocol: 0n, numerator: 300_000_000n });
    assertRefused(quoteDbcExactIn(request({
      pool: pool(2n * Q), side: "sell", amountIn: 6n,
      config: config(F, { activationType: 1, baseFee: fee }),
      clock: { slot: 1_000n, unixTimestamp: 99n },
    })), "not-activated");
  });

  test("the dynamic fee adds the volatility term and the total caps at 99%", () => {
    const fee = (cliffFeeNumerator: bigint) => ({ cliffFeeNumerator, firstFactor: 0n, secondFactor: 0n, thirdFactor: 0n, baseFeeMode: 0 });
    const sell = { side: "sell" as const, amountIn: 6n, pool: pool(2n * Q, { volatilityAccumulator: 1_000n }) };
    assertQuote(quoteDbcExactIn(request({ ...sell, config: config(F, { baseFee: fee(100_000_000n), dynamicFee: { initialized: 1, binStep: 100n, variableFeeControl: 50_000n } }) })),
      { amountOut: 10n, nextSqrtPrice: Q, curveAmountIn: 6n, trading: 2n, protocol: 0n, numerator: 100_005_000n });
    // Off: the stored accumulator is ignored.
    assertQuote(quoteDbcExactIn(request({ ...sell, config: config(F, { baseFee: fee(100_000_000n), dynamicFee: { initialized: 0, binStep: 100n, variableFeeControl: 50_000n } }) })),
      { amountOut: 10n, nextSqrtPrice: Q, curveAmountIn: 6n, trading: 2n, protocol: 0n, numerator: 100_000_000n });
    const wide: Geometry = { start: Q, curve: [[2n * Q, 12_000n * Q]], migration: 2n * Q };
    assertQuote(quoteDbcExactIn(request({ side: "sell", amountIn: 6_000n, pool: pool(2n * Q, { volatilityAccumulator: 1_000n, quoteReserve: 20_000n }),
      config: config(wide, { baseFee: fee(900_000_000n), dynamicFee: { initialized: 1, binStep: 100n, variableFeeControl: 4_294_967_295n } }) })),
    { amountOut: 120n, nextSqrtPrice: Q, curveAmountIn: 6_000n, trading: 9_504n, protocol: 2_376n, numerator: 990_000_000n });
  });

  test("unknown curve shapes are refused, not priced", () => {
    const shapes: [string, DbcQuoteConfig][] = [
      ["no points", { ...config(F), curve: [] }],
      ["only unused points", { ...config(F), curve: [ZERO_POINT] }],
      ["21 stored points", { ...config(F), curve: [...config(F).curve, ZERO_POINT] }],
      ["falling prices", config({ start: Q, curve: [[3n * Q, 12n * Q], [2n * Q, 12n * Q]], migration: 2n * Q })],
      ["first point at the start price", config({ start: Q, curve: [[Q, 12n * Q]], migration: Q })],
      ["a used point after an unused one", { ...config(F), curve: [{ sqrtPrice: 2n * Q, liquidity: 12n * Q }, ZERO_POINT, { sqrtPrice: 4n * Q, liquidity: Q }] }],
      ["a point with zero liquidity", { ...config(F), curve: [{ sqrtPrice: 2n * Q, liquidity: 0n }] }],
      ["a price above u128", { ...config(F), curve: [{ sqrtPrice: 1n << 128n, liquidity: Q }] }],
      ["a number liquidity", { ...config(F), curve: [{ sqrtPrice: 2n * Q, liquidity: 12 as unknown as bigint }] }],
      ["migration above the last point", config({ ...F, migration: 3n * Q })],
      ["migration at the start price", config({ ...F, migration: Q })],
    ];
    for (const [name, shape] of shapes) {
      const result = quoteDbcExactIn(request({ config: shape }));
      assert.equal(result.ok, false, name);
      if (!result.ok) assert.equal(result.error.code, "unknown-curve", name + ": " + result.error.message);
    }
  });

  test("unknown or unsupported config flags and fees are refused", () => {
    const fee = config(F).baseFee;
    const cases: [DbcQuoteConfig | null, string][] = [
      [null, "unknown-config"],
      [config(F, { address: "another-config" }), "config-mismatch"],
      [config(F, { migrationQuoteThreshold: 0n }), "unknown-config"],
      [config(F, { sqrtStartPrice: 0n }), "unknown-config"],
      [config(F, { collectFeeMode: 2 }), "unknown-collect-fee-mode"],
      [config(F, { activationType: 2 }), "unknown-activation-type"],
      [config(F, { quoteTokenFlag: 1 }), "unsupported-quote-token"],
      [config(F, { quoteTokenFlag: 7 }), "unknown-quote-token"],
      [config(F, { baseFee: { ...fee, baseFeeMode: 2 } }), "unsupported-base-fee-mode"],
      [config(F, { baseFee: { ...fee, baseFeeMode: 3 } }), "unknown-base-fee-mode"],
      [config(F, { baseFee: { ...fee, cliffFeeNumerator: 1_000_000_000n } }), "unknown-fee-config"],
      [config(F, { baseFee: { ...fee, firstFactor: 65_536n } }), "unknown-fee-config"],
      [config(F, { dynamicFee: { initialized: 2, binStep: 0n, variableFeeControl: 0n } }), "unknown-fee-config"],
      [config(F, { dynamicFee: { initialized: 1, binStep: 0n, variableFeeControl: 1n << 32n } }), "unknown-fee-config"],
    ];
    for (const [shape, code] of cases) assertRefused(quoteDbcExactIn(request({ config: shape })), code);
  });

  test("pool states the curve cannot quote are refused", () => {
    const cases: [Partial<DbcQuoteRequest>, string][] = [
      [{ pool: pool(Q, { poolType: 2 }) }, "unknown-pool-type"],
      [{ pool: pool(Q, { baseReserve: -1n }) }, "invalid-pool"],
      [{ pool: pool(Q, { sqrtPrice: Q - 1n }) }, "invalid-pool"],
      [{ pool: pool(2n * Q + 1n) }, "invalid-pool"],
      [{ pool: pool(Q, { isMigrated: true }) }, "migrated"],
      [{ pool: pool(Q, { quoteReserve: 85_000_000_000n }) }, "curve-complete"],
      [{ pool: pool(Q, { activationPoint: 1_001n }) }, "not-activated"],
      [{ pool: pool(Q, { baseReserve: 5n }) }, "exceeds-reserve"],
      [{ pool: pool(2n * Q, { quoteReserve: 11n }), side: "sell", amountIn: 6n }, "exceeds-reserve"],
      [{ amountIn: 0n }, "zero-amount"],
      [{ amountIn: U64_MAX + 1n }, "invalid-amount"],
      [{ side: "swap" as "buy" }, "invalid-amount"],
    ];
    for (const [overrides, code] of cases) assertRefused(quoteDbcExactIn(request(overrides)), code);
  });

  test("an output above u64 is refused as an overflow", () => {
    const geometry: Geometry = { start: 1n, curve: [[2n, 1n << 127n]], migration: 2n };
    assertRefused(quoteDbcExactIn(request({ pool: pool(1n, { baseReserve: U64_MAX }), config: config(geometry), amountIn: 1n })), "overflow");
  });
});
