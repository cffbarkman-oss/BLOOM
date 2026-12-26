import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import {
  DBC_FEE_DENOMINATOR,
  DBC_MAX_CURVE_POINTS,
  DBC_MAX_FEE_NUMERATOR,
  quoteDbcExactIn,
  type DbcQuoteConfig,
  type DbcQuoteErrorCode,
  type DbcQuotePool,
  type DbcQuoteRequest,
} from "../src/index.js";

const Q = 1n << 64n;
const U64_MAX = Q - 1n;
// From 3Q, either direction consumes S units before changing liquidity.
// The next segment holds another 2S. Both capacities exceed the safe integer range.
const S = 9_900_000_000_000_000n;
const config: DbcQuoteConfig = {
  address: "synthetic-config",
  collectFeeMode: 0,
  activationType: 0,
  quoteTokenFlag: 0,
  migrationQuoteThreshold: U64_MAX,
  migrationSqrtPrice: 5n * Q,
  sqrtStartPrice: Q,
  curve: [
    { sqrtPrice: 2n * Q, liquidity: 4n * S * Q },
    { sqrtPrice: 3n * Q, liquidity: 6n * S * Q },
    { sqrtPrice: 4n * Q, liquidity: S * Q },
    { sqrtPrice: 5n * Q, liquidity: 2n * S * Q },
  ],
  baseFee: { baseFeeMode: 0, cliffFeeNumerator: 10_000_000n, firstFactor: 0n, secondFactor: 0n, thirdFactor: 0n },
  dynamicFee: { initialized: 0, binStep: 0n, variableFeeControl: 0n },
};
const pool: DbcQuotePool = {
  config: config.address,
  creator: "synthetic",
  baseMint: "synthetic",
  baseVault: "synthetic",
  quoteVault: "synthetic",
  baseReserve: U64_MAX,
  quoteReserve: 10n * S,
  sqrtPrice: 3n * Q,
  isMigrated: false,
  migrationProgress: 0,
  creatorBaseFee: 0n,
  creatorQuoteFee: 0n,
  activationPoint: 100n,
  poolType: 0,
  volatilityAccumulator: 0n,
};
const request: DbcQuoteRequest = {
  pool, config, side: "buy", amountIn: 10_001n,
  clock: { slot: pool.activationPoint, unixTimestamp: 0n },
  baseTransferFee: null,
};

function priced(input: DbcQuoteRequest) {
  const result = quoteDbcExactIn(input);
  if (!result.ok) assert.fail(`${input.side} ${input.amountIn}: ${result.error.code}`);
  assert.equal(result.quote.amountIn, input.amountIn);
  assert.equal(result.quote.barkFeeBps, 0);
  assert.ok(result.quote.amountOut > 0n);
  return result.quote;
}

function refused(overrides: Partial<DbcQuoteRequest>, code: DbcQuoteErrorCode) {
  for (const side of ["buy", "sell"] as const) {
    const result = quoteDbcExactIn({ ...request, ...overrides, side });
    assert.equal(result.ok, false, side);
    assert.equal(result.error.code, code, side);
    assert.equal("quote" in result, false, side);
  }
}

test("missing DBC config is refused on both sides", () => {
  refused({ config: null }, "unknown-config");
});

test("rate limiter cannot fall back to a fee scheduler", () => {
  refused({ config: { ...config, baseFee: { ...config.baseFee, baseFeeMode: 2 } } }, "unsupported-base-fee-mode");
});

const token2022 = { ...pool, poolType: 1 };

test("unread Token-2022 base transfer fee stays unknown", () => {
  refused({ pool: token2022, baseTransferFee: null }, "unknown-transfer-fee");
});

test("charged Token-2022 base transfer fee is unsupported", () => {
  refused({ pool: token2022, baseTransferFee: "charged" }, "unsupported-transfer-fee");
});

test("verified zero Token-2022 transfer fee permits a quote", () => {
  const quote = priced({ ...request, pool: token2022, baseTransferFee: "none" });
  assert.equal(quote.baseTransferFee, "none");
  assert.equal(quote.curveAmountIn, 9_900n);
});

test("one extra ordered point exceeds the stored curve limit", () => {
  assert.equal(DBC_MAX_CURVE_POINTS, 20);
  const curve = Array.from({ length: DBC_MAX_CURVE_POINTS }, (_, i) => ({
    sqrtPrice: BigInt(i + 2) * Q, liquidity: S * Q,
  }));
  priced({ ...request, config: { ...config, curve } });
  const extra = { sqrtPrice: 22n * Q, liquidity: S * Q };
  refused({ config: { ...config, curve: [...curve, extra] } }, "unknown-curve");
});

test("zero input has a distinct refusal", () => {
  refused({ amountIn: 0n }, "zero-amount");
});

test("one unit above u64 fails before curve traversal", () => {
  refused({ amountIn: U64_MAX + 1n }, "invalid-amount");
});

test("maximum u64 input buys exactly half rounded down", () => {
  const quote = priced({
    ...request, amountIn: U64_MAX, pool: { ...pool, sqrtPrice: Q },
    config: {
      ...config, migrationSqrtPrice: 2n * Q,
      curve: [{ sqrtPrice: 2n * Q, liquidity: U64_MAX * Q }],
      baseFee: { ...config.baseFee, cliffFeeNumerator: 0n },
    },
  });
  assert.equal(quote.amountOut, U64_MAX / 2n);
  assert.equal(quote.nextSqrtPrice, 2n * Q);
});

test("the other clock cannot activate a pool early", () => {
  const early = pool.activationPoint - 1n;
  refused({ clock: { slot: early, unixTimestamp: U64_MAX } }, "not-activated");
  refused({
    config: { ...config, activationType: 1 },
    clock: { slot: U64_MAX, unixTimestamp: early },
  }, "not-activated");
});

function checkMonotonic(side: DbcQuoteRequest["side"], seed: number) {
  // Sample adjacent inputs and wider gaps on both sides of the liquidity change.
  const amount = fc.bigInt({ min: 100n, max: 3n * S - 1n });
  fc.assert(fc.property(amount, amount, (a, b) => {
    for (const collectFeeMode of [0, 1]) {
      const input = { ...request, side, config: { ...config, collectFeeMode } };
      const onInput = side === "buy" && collectFeeMode === 0;
      // The 1% input fee absorbs the first unit past the crossing.
      const crossing = onInput ? S * 100n / 99n : S;
      const amounts = [100n, a, a + 1n, b, crossing - 1n, crossing, crossing + 1n, crossing + 2n, 3n * crossing];
      amounts.sort((x, y) => x < y ? -1 : x > y ? 1 : 0);
      const quotes = amounts.map(amountIn => priced({ ...input, amountIn }));
      for (let i = 1; i < quotes.length; i++) {
        const prev = quotes[i - 1];
        const next = quotes[i];
        assert.ok(next.amountOut >= prev.amountOut,
          `${side} mode ${collectFeeMode}: in ${prev.amountIn} → ${next.amountIn}, out ${prev.amountOut} → ${next.amountOut}`);
      }
      const boundary = quotes[amounts.indexOf(crossing)];
      const gross = side === "buy" ? S / 12n : 6n * S;
      assert.equal(boundary.nextSqrtPrice, (side === "buy" ? 4n : 2n) * Q);
      assert.equal(boundary.amountOut, onInput ? gross : gross * 99n / 100n);
      const last = quotes[quotes.length - 1];
      assert.equal(last.nextSqrtPrice, side === "buy" ? config.migrationSqrtPrice : config.sqrtStartPrice);
      assert.ok(quotes[0].amountOut < boundary.amountOut && boundary.amountOut < last.amountOut);
    }
  }), { seed, numRuns: 128 });
}

test("buy output never decreases in either collection mode", () => {
  checkMonotonic("buy", 2601);
});

test("sell output never decreases in either collection mode", () => {
  checkMonotonic("sell", 2602);
});

test("slot and timestamp schedulers cap the combined fee and round up", () => {
  assert.equal(DBC_FEE_DENOMINATOR, 1_000_000_000n);
  assert.equal(DBC_MAX_FEE_NUMERATOR, 990_000_000n);
  // Three ten-unit periods. Exponential steps halve exactly in Q64.
  const schedules = [
    { baseFeeMode: 0, thirdFactor: 120_000_000n, fees: [960_000_000n, 840_000_000n, 720_000_000n, 600_000_000n] },
    { baseFeeMode: 1, thirdFactor: 5_000n, fees: [960_000_000n, 480_000_000n, 240_000_000n, 120_000_000n] },
  ];
  const elapsed = fc.bigInt({ min: 0n, max: 50n });
  const control = fc.bigInt({ min: 0n, max: 800_000_000n });
  fc.assert(fc.property(elapsed, control, (delta, variableFeeControl) => {
    const point = pool.activationPoint + delta;
    for (const activationType of [0, 1]) {
      const clock = activationType === 0 ? { slot: point, unixTimestamp: 0n } : { slot: 0n, unixTimestamp: point };
      for (const { baseFeeMode, thirdFactor, fees } of schedules) {
        const input = {
          ...request, clock, pool: { ...pool, volatilityAccumulator: 10_000n },
          config: {
            ...config, activationType,
            baseFee: { baseFeeMode, cliffFeeNumerator: fees[0], firstFactor: 3n, secondFactor: 10n, thirdFactor },
            dynamicFee: { initialized: 1, binStep: 10n, variableFeeControl },
          },
        };
        // (10_000 × 10)² / 10¹¹ = 1/10. Round fractions up.
        const base = fees[delta < 10n ? 0 : delta < 20n ? 1 : delta < 30n ? 2 : 3];
        const combined = base + (variableFeeControl + 9n) / 10n;
        for (const side of ["buy", "sell"] as const) {
          const quote = priced({ ...input, side });
          const { numerator, total } = quote.fee;
          assert.ok(numerator <= DBC_MAX_FEE_NUMERATOR);
          assert.equal(numerator, combined > DBC_MAX_FEE_NUMERATOR ? DBC_MAX_FEE_NUMERATOR : combined);
          const product = (side === "buy" ? request.amountIn : quote.curveAmountOut) * numerator;
          assert.ok((total - 1n) * DBC_FEE_DENOMINATOR < product && product <= total * DBC_FEE_DENOMINATOR);
          assert.equal(quote.curveAmountIn, side === "buy" ? request.amountIn - total : request.amountIn);
          assert.equal(quote.amountOut, side === "sell" ? quote.curveAmountOut - total : quote.curveAmountOut);
        }
      }
    }
  }), {
    seed: 2603, numRuns: 128,
    examples: [
      // Uncapped numerators at cap − 1, cap and cap + 1.
      [0n, 299_999_990n], [0n, 300_000_000n], [0n, 300_000_001n],
      [9n, 0n], [10n, 1n], [20n, 0n], [30n, 0n], [U64_MAX - pool.activationPoint, 0n],
    ],
  });
});
