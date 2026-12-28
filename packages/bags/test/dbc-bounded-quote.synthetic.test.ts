import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import {
  quoteDbcBoundedExactIn,
  quoteDbcExactIn,
  type DbcBoundedQuoteResult,
  type DbcQuoteConfig,
  type DbcQuoteErrorCode,
  type DbcQuotePool,
  type DbcQuoteRequest,
} from "../src/index.js";

/**
 * Synthetic, offline and deterministic. The two priced vectors use output amounts of the pinned MIT SDK
 * (see dbc-quote.test.ts). Each expected minimum is a separately computed literal.
 */

const Q = 1n << 64n;
const U64_MAX = Q - 1n;
const CONFIG = "synthetic-config";

const flatFee = (cliffFeeNumerator: bigint): DbcQuoteConfig["baseFee"] =>
  ({ cliffFeeNumerator, firstFactor: 0n, secondFactor: 0n, thirdFactor: 0n, baseFeeMode: 0 });

/** One segment from Q to 2Q with the liquidity that holds exactly `quote` units of quote, and no fee. */
function config(quote: bigint, overrides: Partial<DbcQuoteConfig> = {}): DbcQuoteConfig {
  return {
    address: CONFIG,
    collectFeeMode: 0,
    activationType: 0,
    quoteTokenFlag: 0,
    migrationQuoteThreshold: U64_MAX,
    migrationSqrtPrice: 2n * Q,
    sqrtStartPrice: Q,
    curve: [{ sqrtPrice: 2n * Q, liquidity: quote * Q }],
    baseFee: flatFee(0n),
    dynamicFee: { initialized: 0, binStep: 0n, variableFeeControl: 0n },
    ...overrides,
  };
}

function pool(overrides: Partial<DbcQuotePool> = {}): DbcQuotePool {
  return {
    config: CONFIG,
    creator: "synthetic",
    baseMint: "synthetic",
    baseVault: "synthetic",
    quoteVault: "synthetic",
    baseReserve: U64_MAX,
    quoteReserve: U64_MAX - 1n,
    sqrtPrice: 2n * Q,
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

/** A sell that walks the whole segment from 2Q to Q. It pays out exactly `quote`. */
function drain(quote: bigint, overrides: Partial<DbcQuoteRequest> = {}): DbcQuoteRequest {
  return {
    pool: pool(),
    config: config(quote),
    side: "sell",
    amountIn: (quote + 1n) / 2n,
    clock: { slot: 1_000n, unixTimestamp: 1_700_000_000n },
    baseTransferFee: null,
    ...overrides,
  };
}

/** The curve dbc-quote.test.ts puts under the recorded pool's price, with a 1% fee. */
const priced: DbcQuoteRequest = drain(1n, {
  pool: pool({ sqrtPrice: 451851103559658999n, quoteReserve: 10_964_639_857n }),
  config: config(1n, {
    sqrtStartPrice: 1n << 58n,
    curve: [{ sqrtPrice: 1n << 60n, liquidity: 10n ** 30n }],
    migrationSqrtPrice: 3n << 58n,
    baseFee: flatFee(10_000_000n),
  }),
});

function minimumOf(result: DbcBoundedQuoteResult): bigint {
  if (!result.ok) assert.fail(result.error.code + ": " + result.error.message);
  return result.minimumOut;
}

function assertRefused(result: DbcBoundedQuoteResult, code: string, label: string): void {
  assert.equal(result.ok, false, label);
  if (!result.ok) assert.equal(result.error.code, code, label);
  assert.deepEqual(Object.keys(result), ["ok", "error"], label);
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") Object.values(Object.freeze(value)).forEach(deepFreeze);
  return value;
}

describe("DBC slippage-bounded exact-in quote", () => {
  test("a buy returns the whole quote and its floored minimum", () => {
    // 945,258,467,156 x 9,950 / 10,000 = 940,532,174,820.22
    assert.deepEqual(quoteDbcBoundedExactIn({ ...priced, side: "buy", amountIn: 1_000_000_000n }, 50), {
      ok: true,
      quote: {
        side: "buy",
        amountIn: 1_000_000_000n,
        curveAmountIn: 990_000_000n,
        curveAmountOut: 945_258_467_156n,
        amountOut: 945_258_467_156n,
        nextSqrtPrice: 788730646811388077n,
        fee: { token: "quote", numerator: 10_000_000n, total: 10_000_000n, protocol: 2_000_000n, trading: 8_000_000n, referral: 0n },
        barkFeeBps: 0,
        baseTransferFee: "not-applicable",
      },
      minimumOut: 940_532_174_820n,
    });
  });

  test("a sell bounds the quote received after the venue fee", () => {
    const result = quoteDbcBoundedExactIn({ ...priced, side: "sell", amountIn: 1_000_000_000_000n }, 100);
    // 409,132,862 x 9,900 / 10,000 = 405,041,533.38. The curve paid 413,265,518 before its fee.
    assert.equal(minimumOf(result), 405_041_533n);
    if (result.ok) {
      assert.equal(result.quote.amountOut, 409_132_862n);
      assert.equal(result.quote.curveAmountOut, 413_265_518n);
    }
  });

  test("zero slippage keeps the full output, down to one unit", () => {
    for (const quote of [1n, 2n, 9_999n, U64_MAX - 1n]) {
      assert.equal(minimumOf(quoteDbcBoundedExactIn(drain(quote), 0)), quote);
    }
  });

  test("a u64-sized output keeps every digit", () => {
    // Floating-point maths gives 18444899399302180864 for the first.
    assert.equal(minimumOf(quoteDbcBoundedExactIn(drain(U64_MAX - 1n), 1)), 18444899399302180658n);
    assert.equal(minimumOf(quoteDbcBoundedExactIn(drain(U64_MAX - 1n), 9_999)), 1844674407370955n);
  });

  test("a minimum that rounds to zero is refused, one unit more is not", () => {
    // [slippageBps, the smallest output with a non-zero minimum]
    const edges: [number, bigint][] = [[1, 2n], [5_000, 2n], [5_001, 3n], [9_000, 10n], [9_001, 11n], [9_999, 10_000n]];
    for (const [slippageBps, least] of edges) {
      const label = least + " out at " + slippageBps + " bps";
      assert.equal(minimumOf(quoteDbcBoundedExactIn(drain(least), slippageBps)), 1n, label);
      assert.equal(quoteDbcExactIn(drain(least - 1n)).ok, true, label);
      assertRefused(quoteDbcBoundedExactIn(drain(least - 1n), slippageBps), "zero-minimum-out", label);
    }
  });

  test("slippage outside 0 to 9,999 whole bps is refused", () => {
    const bad: [string, unknown][] = [
      ["negative", -1], ["10,000", 10_000], ["10,001", 10_001], ["half a bps", 0.5], ["just under the cap", 9_998.5],
      ["NaN", NaN], ["Infinity", Infinity], ["-Infinity", -Infinity], ["unsafe integer", 2 ** 53],
      ["string", "50"], ["bigint", 50n], ["null", null], ["undefined", undefined], ["true", true],
      ["array", [50]], ["boxed number", Object(50)], ["valueOf object", { valueOf: () => 50 }],
    ];
    for (const [label, value] of bad) {
      assertRefused(quoteDbcBoundedExactIn(drain(1_000_000n), value as number), "invalid-slippage", label);
    }
    for (const slippageBps of [0, 1, 9_998, 9_999]) {
      assert.equal(quoteDbcBoundedExactIn(drain(1_000_000n), slippageBps).ok, true, String(slippageBps));
    }
  });

  test("slippage has no default", () => {
    // @ts-expect-error the tolerance is a required argument
    assertRefused(quoteDbcBoundedExactIn(drain(1_000_000n)), "invalid-slippage", "missing");
  });

  test("bad slippage is refused before the request is read", () => {
    const unread = new Proxy({} as DbcQuoteRequest, { get: () => assert.fail("the request was read") });
    assertRefused(quoteDbcBoundedExactIn(unread, 10_000), "invalid-slippage", "unread request");
  });

  test("every quote refusal passes through unchanged", () => {
    const base = config(12n);
    const at = (overrides: Partial<DbcQuoteConfig>) => drain(12n, { config: config(12n, overrides) });
    const inPool = (overrides: Partial<DbcQuotePool>) => drain(12n, { pool: pool(overrides) });
    // The Record type demands one row per refusal code.
    const refusals: Record<DbcQuoteErrorCode, DbcQuoteRequest> = {
      "unknown-config": drain(12n, { config: null }),
      "config-mismatch": at({ address: "another-config" }),
      "unknown-curve": at({ curve: [] }),
      "unknown-collect-fee-mode": at({ collectFeeMode: 2 }),
      "unknown-activation-type": at({ activationType: 2 }),
      "unknown-base-fee-mode": at({ baseFee: { ...base.baseFee, baseFeeMode: 3 } }),
      "unsupported-base-fee-mode": at({ baseFee: { ...base.baseFee, baseFeeMode: 2 } }),
      "unknown-fee-config": at({ baseFee: flatFee(1_000_000_000n) }),
      "unsupported-quote-token": at({ quoteTokenFlag: 1 }),
      "unknown-quote-token": at({ quoteTokenFlag: 2 }),
      "unknown-pool-type": inPool({ poolType: 2 }),
      "unknown-transfer-fee": inPool({ poolType: 1 }),
      "unsupported-transfer-fee": drain(12n, { baseTransferFee: "charged" }),
      "invalid-pool": inPool({ sqrtPrice: 2n * Q + 1n }),
      "migrated": inPool({ isMigrated: true }),
      "curve-complete": inPool({ quoteReserve: U64_MAX }),
      "not-activated": inPool({ activationPoint: 1_001n }),
      "fee-math-error": at({ baseFee: { cliffFeeNumerator: 1n, firstFactor: 1n, secondFactor: 1n, thirdFactor: 2n, baseFeeMode: 0 } }),
      "invalid-amount": drain(12n, { amountIn: -1n }),
      "zero-amount": drain(12n, { amountIn: 0n }),
      "exceeds-curve": drain(12n, { amountIn: 7n }),
      "exceeds-reserve": inPool({ quoteReserve: 11n }),
      "overflow": drain(12n, {
        side: "buy", amountIn: 1n, pool: pool({ sqrtPrice: 1n }),
        config: config(12n, { sqrtStartPrice: 1n, migrationSqrtPrice: 2n, curve: [{ sqrtPrice: 2n, liquidity: 1n << 127n }] }),
      }),
      "zero-output": drain(12n, { side: "buy", amountIn: 1n, pool: pool({ sqrtPrice: Q }) }),
    };
    for (const [code, request] of Object.entries(refusals)) {
      const direct = quoteDbcExactIn(request);
      assert.equal(direct.ok, false, code);
      for (const slippageBps of [0, 50, 9_999]) {
        const bounded = quoteDbcBoundedExactIn(request, slippageBps);
        assertRefused(bounded, code, code + " at " + slippageBps + " bps");
        assert.deepEqual(bounded, direct, code);
      }
    }
    const missing = null as unknown as DbcQuoteRequest;
    assert.deepEqual(quoteDbcBoundedExactIn(missing, 50), quoteDbcExactIn(missing));
  });

  test("the minimum is the exact floor for any side, fee, amount and tolerance", () => {
    const tally = { bounded: 0, zero: 0 };
    // Uniform exponents, so tiny outputs are as common as u64-sized ones.
    const size = fc.integer({ min: 1, max: 63 }).chain(bits => fc.bigInt({ min: 1n, max: 1n << BigInt(bits) }));
    fc.assert(fc.property(
      size, fc.constantFrom("buy" as const, "sell" as const), fc.constantFrom(0, 1), fc.bigInt({ min: 0n, max: 999_999_999n }),
      fc.integer({ min: 0, max: 9_998 }),
      (quote, side, collectFeeMode, fee, slippageBps) => {
        const request = deepFreeze(drain(quote, {
          side, pool: pool({ sqrtPrice: side === "buy" ? Q : 2n * Q }),
          config: config(quote, { collectFeeMode, baseFee: flatFee(fee) }),
        }));
        const direct = quoteDbcExactIn(request);
        const bounded = quoteDbcBoundedExactIn(request, slippageBps);
        if (!direct.ok) return assert.deepEqual(bounded, direct);
        const kept = 10_000n - BigInt(slippageBps);
        const scaled = direct.quote.amountOut * kept;
        if (!bounded.ok) {
          tally.zero += 1;
          assert.equal(bounded.error.code, "zero-minimum-out");
          return assert.ok(scaled < 10_000n);
        }
        tally.bounded += 1;
        assert.deepEqual(bounded.quote, direct.quote);
        // The floor stated as a bracket, with no division.
        const { minimumOut } = bounded;
        assert.ok(minimumOut >= 1n && minimumOut * 10_000n <= scaled && scaled < (minimumOut + 1n) * 10_000n);
        const looser = quoteDbcBoundedExactIn(request, slippageBps + 1);
        assert.ok(!looser.ok || looser.minimumOut <= minimumOut, "more slippage never raises the minimum");
      },
    ), { seed: 3718, numRuns: 600 });
    assert.ok(tally.bounded > 300 && tally.zero > 20, JSON.stringify(tally));
  });
});
