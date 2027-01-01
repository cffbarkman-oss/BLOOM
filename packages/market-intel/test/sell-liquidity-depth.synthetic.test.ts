import assert from "node:assert/strict";
import { test } from "node:test";
import { NATIVE_SOL_MINT, UNKNOWN_QUOTE_MINT } from "@bark/solana";
import {
  analyseLiquidityDepth,
  POOL_CURVE_KINDS,
  type ConstantProductReserves,
  type PoolReserveObservation,
} from "../src/liquidity-depth.js";
import {
  sellLiquidityDepth,
  type MarketplaceSellSize,
  type SellDepthPolicy,
  type SellLiquidityDepth,
} from "../src/sell-liquidity-depth.js";

// Synthetic fixtures only. Nothing here reads a network.
const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SOL = 1_000_000_000n;
const READ_AT = 1_765_000_000;
/** Pays exactly 1 SOL from the default pool. One unit less pays less. */
const ONE_SOL_SELL = 10_101_010_101_011n;

function reserves(base: bigint, quote: bigint, virtualBase = 0n, virtualQuote = 0n): ConstantProductReserves {
  return { base, quote, virtualBase, virtualQuote };
}

/** 100 SOL against 1e15 base units, no virtual depth. */
function pool(overrides: Partial<PoolReserveObservation> = {}): PoolReserveObservation {
  return {
    pool: "SyntheticPoo1111111111111111111111111111111",
    source: "synthetic",
    curve: "constant-product",
    base: { mint: MINT, decimals: 6 },
    quote: { mint: NATIVE_SOL_MINT, decimals: 9 },
    reserves: reserves(1_000_000_000_000_000n, 100n * SOL),
    observedAt: READ_AT,
    slot: 330_000_000,
    ...overrides,
  };
}

function size(amount: bigint = ONE_SOL_SELL, overrides: Partial<MarketplaceSellSize> = {}): MarketplaceSellSize {
  return { tokenMint: MINT, quoteMint: NATIVE_SOL_MINT, amount, ...overrides };
}

function policy(overrides: Partial<SellDepthPolicy> = {}): SellDepthPolicy {
  return { limitBps: 500n, asOf: READ_AT + 10, maxAgeSeconds: 30, ...overrides };
}

type Observed = Extract<SellLiquidityDepth, { status: "observed" }>;

function observed(result: SellLiquidityDepth): Observed {
  assert.equal(result.status, "observed", JSON.stringify(result, (_key, value) => typeof value === "bigint" ? String(value) : value));
  return result as Observed;
}

function reasonOf(result: SellLiquidityDepth): string | null {
  return "reason" in result ? result.reason : null;
}

/** Only these keys may appear without a fresh, priced reading. */
function assertNoFigures(result: SellLiquidityDepth): void {
  const allowed = ["ageSeconds", "amount", "asOf", "evidence", "limitBps", "quoteMint", "reason", "status", "tokenMint"];
  for (const key of Object.keys(result)) assert.ok(allowed.includes(key), "unexpected field " + key);
}

test("observed depth covering the sell size is reported as observed, with exact figures", () => {
  const result = sellLiquidityDepth(size(), pool(), policy());
  // floor(100e9 * in / (1e15 + in)) is 1 SOL. The spot price falls by 1 - 0.99^2, about 1.99%.
  assert.deepEqual(result, {
    tokenMint: MINT,
    quoteMint: NATIVE_SOL_MINT,
    amount: ONE_SOL_SELL,
    limitBps: 500n,
    asOf: READ_AT + 10,
    status: "observed",
    evidence: {
      pool: "SyntheticPoo1111111111111111111111111111111",
      source: "synthetic",
      curve: "constant-product",
      observedAt: READ_AT,
      slot: 330_000_000,
      reserves: reserves(1_000_000_000_000_000n, 100n * SOL),
      method: "constant-product-exact",
    },
    ageSeconds: 10,
    sell: { fill: "filled", quote: SOL, base: ONE_SOL_SELL, priceImpactBps: 200n, averagePriceGapBps: 101n },
    barkFeeBps: 0,
    venueFee: "not-applied",
  });
  assert.equal(observed(sellLiquidityDepth(size(ONE_SOL_SELL - 1n), pool(), policy())).sell.quote, SOL - 1n);
});

test("the size is a token amount, not a quote amount", () => {
  // 1e9 token units are dust in this pool. As a quote size, 1e9 would be 1 SOL.
  const sell = observed(sellLiquidityDepth(size(SOL), pool(), policy())).sell;
  assert.deepEqual([sell.base, sell.quote], [SOL, 99_999n]);
});

test("figures agree with the size table of liquidity-depth.ts for the quote this sell pays", () => {
  const readings = [
    pool(),
    pool({ reserves: reserves(206_900_000_000_000n, 11_900_000_000n, 0n, 17_600_000_000n) }),
    pool({ reserves: reserves(1_000_000_000_000n, 85n * SOL, 278_900_000_000_000n, 30n * SOL) }),
  ];
  for (const reading of readings) {
    for (const quote of [1n, 999n, SOL / 100n, SOL, 3n * SOL, 10n * SOL]) {
      const table = analyseLiquidityDepth(reading, { sizes: [quote] });
      assert.ok(table.status === "observed" && table.sizes.status === "observed");
      const expected = table.sizes.bySize[0]!.sell;
      assert.ok(expected.fill === "filled");
      // The table's base is the smallest input that pays this quote, so both describe one trade.
      const actual = observed(sellLiquidityDepth(size(expected.base), reading, policy({ limitBps: 9_999n })));
      assert.deepEqual(actual.sell, expected);
    }
  }
});

test("coverage ends exactly where the depth level of liquidity-depth.ts ends", () => {
  const readings = [
    pool(),
    pool({ reserves: reserves(206_900_000_000_000n, 11_900_000_000n, 0n, 17_600_000_000n) }),
    pool({ reserves: reserves(0xffff_ffff_ffff_ffffn, 0xffff_ffff_ffff_ffffn) }),
  ];
  for (const reading of readings) {
    for (const limitBps of [1n, 100n, 500n, 1_000n]) {
      const report = analyseLiquidityDepth(reading, { limitsBps: [limitBps], sizes: [1n] });
      assert.ok(report.status === "observed");
      const level = report.depth[0]!;
      const edge = observed(sellLiquidityDepth(size(level.sellBase), reading, policy({ limitBps })));
      assert.equal(edge.sell.quote, level.sellQuote);
      assert.ok(edge.sell.priceImpactBps <= limitBps);
      // The smallest input that pays one more quote unit.
      const { base: xb, quote: xq } = report.spotPrice;
      const more = (xb * (level.sellQuote + 1n) + (xq - level.sellQuote - 1n) - 1n) / (xq - level.sellQuote - 1n);
      const past = sellLiquidityDepth(size(more), reading, policy({ limitBps }));
      assert.deepEqual([past.status, reasonOf(past)], ["not-covered", "exceeds-price-limit"]);
    }
  }
});

test("a fall of exactly the limit is covered and one bps less is not", () => {
  // 25 into 100/100 pays 20. The spot price goes from 1 to 80/125, a fall of exactly 36%.
  const flat = pool({ reserves: reserves(100n, 100n) });
  const at = observed(sellLiquidityDepth(size(25n), flat, policy({ limitBps: 3_600n })));
  assert.deepEqual(at.sell, { fill: "filled", quote: 20n, base: 25n, priceImpactBps: 3_600n, averagePriceGapBps: 2_000n });
  const past = sellLiquidityDepth(size(25n), flat, policy({ limitBps: 3_599n }));
  assert.deepEqual([past.status, reasonOf(past)], ["not-covered", "exceeds-price-limit"]);
  assertNoFigures(past);
});

test("virtual quote prices the sell but only the real balance can pay it", () => {
  // 100 base against 40 real plus 60 virtual quote.
  const reading = pool({ reserves: reserves(100n, 40n, 0n, 60n) });
  const wide = policy({ limitBps: 9_999n });
  // 67 pays floor(6700 / 167) = 40, the whole real balance. 70 would need 41.
  assert.equal(observed(sellLiquidityDepth(size(67n), reading, wide)).sell.quote, 40n);
  const past = sellLiquidityDepth(size(70n), reading, wide);
  assert.deepEqual([past.status, reasonOf(past)], ["not-covered", "exceeds-reserve"]);
  assertNoFigures(past);
  // A real balance of zero was measured, so it is an answer and not an unknown.
  const drained = sellLiquidityDepth(size(70n), pool({ reserves: reserves(100n, 0n, 0n, 60n) }), wide);
  assert.deepEqual([drained.status, reasonOf(drained)], ["not-covered", "exceeds-reserve"]);
});

test("a sell that pays nothing is not covered", () => {
  // 1,001 units pay floor(1,001,000 / 1,001,001) = 0. One unit more pays one.
  const reading = pool({ reserves: reserves(1_000_000n, 1_000n) });
  const dust = sellLiquidityDepth(size(1_001n), reading, policy());
  assert.deepEqual([dust.status, reasonOf(dust)], ["not-covered", "zero-output"]);
  assertNoFigures(dust);
  assert.equal(observed(sellLiquidityDepth(size(1_002n), reading, policy())).sell.quote, 1n);
});

test("every small pool and size matches a brute-force search", () => {
  let covered = 0;
  let refused = 0;
  for (let xb = 1n; xb <= 7n; xb++) {
    for (let real = 0n; real <= 6n; real++) {
      for (let virtual = 0n; virtual <= 3n; virtual++) {
        const xq = real + virtual;
        if (xq === 0n) continue;
        for (let amount = 1n; amount <= 12n; amount++) {
          for (const limitBps of [1n, 2_500n, 5_000n, 7_500n, 9_999n]) {
            // Independent rule: the largest payout that never shrinks the reserve product.
            let paid = 0n;
            while ((xq - paid - 1n) * (xb + amount) >= xq * xb) paid++;
            const within = 10_000n * (xq - paid) * xb >= (10_000n - limitBps) * xq * (xb + amount);
            const expected = paid === 0n ? "zero-output" : paid > real ? "exceeds-reserve" : within ? null : "exceeds-price-limit";
            const result = sellLiquidityDepth(size(amount), pool({ reserves: reserves(xb, real, 0n, virtual) }), policy({ limitBps }));
            assert.equal(reasonOf(result), expected, [xb, real, virtual, amount, limitBps].join("/"));
            assert.equal(result.status, expected === null ? "observed" : "not-covered");
            if (result.status === "observed") {
              covered++;
              assert.equal(result.sell.quote, paid);
            } else refused++;
          }
        }
      }
    }
  }
  assert.ok(covered > 500 && refused > 500, covered + " covered, " + refused + " refused");
});

test("unknown depth is unknown: neither enough liquidity nor too little", () => {
  const cases: Array<[Partial<PoolReserveObservation>, string, string]> = [
    [{ curve: "unknown" }, "unknown", "curve-unknown"],
    [{ base: { mint: MINT, decimals: 300 } }, "unknown", "denomination-unknown"],
    [{ quote: { mint: NATIVE_SOL_MINT, decimals: 6 } }, "unknown", "denomination-unknown"],
    [{ reserves: reserves(0n, 100n * SOL) }, "unknown", "no-priceable-depth"],
    [{ reserves: reserves(10n, 5n, 0n, -5n) }, "unknown", "no-priceable-depth"],
    [{ observedAt: null }, "unknown", "age-unknown"],
    [{ observedAt: READ_AT + 11 }, "unknown", "age-unknown"],
    [{ reserves: null }, "unavailable", "reserves-unavailable"],
    [{ reserves: null, observedAt: null, slot: null }, "unavailable", "reserves-unavailable"],
  ];
  for (const kind of POOL_CURVE_KINDS.filter(kind => kind !== "constant-product" && kind !== "unknown")) {
    cases.push([{ curve: kind }, "unavailable", "curve-not-constant-product"]);
  }
  // With a full reading, one sell is covered and the other is not.
  const tooLarge = size(1_000_000_000_000_000n);
  assert.equal(sellLiquidityDepth(size(), pool(), policy()).status, "observed");
  assert.equal(sellLiquidityDepth(tooLarge, pool(), policy()).status, "not-covered");
  for (const [overrides, status, reason] of cases) {
    for (const sell of [size(), tooLarge]) {
      const result = sellLiquidityDepth(sell, pool(overrides), policy());
      assert.deepEqual([result.status, reasonOf(result)], [status, reason]);
      assertNoFigures(result);
      assert.equal(result.evidence?.observedAt, overrides.observedAt === undefined ? READ_AT : overrides.observedAt);
    }
  }
});

test("no reading at all is unknown", () => {
  assert.deepEqual(sellLiquidityDepth(size(), null, policy()), {
    tokenMint: MINT,
    quoteMint: NATIVE_SOL_MINT,
    amount: ONE_SOL_SELL,
    limitBps: 500n,
    asOf: READ_AT + 10,
    status: "unknown",
    reason: "no-matching-depth",
    evidence: null,
  });
});

test("a token paired with itself is unknown", () => {
  const same = { mint: MINT, decimals: 6 };
  const result = sellLiquidityDepth(size(1n, { quoteMint: MINT }), pool({ base: same, quote: same }), policy());
  assert.deepEqual([result.status, reasonOf(result)], ["unknown", "self-paired"]);
  assertNoFigures(result);
});

test("stale depth is not current, covering or not", () => {
  const limit = policy({ asOf: READ_AT + 30 });
  const late = policy({ asOf: READ_AT + 31 });
  for (const amount of [1n, ONE_SOL_SELL, 1_000_000_000_000_000n]) {
    assert.notEqual(sellLiquidityDepth(size(amount), pool(), limit).status, "stale");
    const result = sellLiquidityDepth(size(amount), pool(), late);
    assert.equal(result.status, "stale");
    assert.equal(result.status === "stale" && result.ageSeconds, 31);
    assert.equal(result.evidence?.observedAt, READ_AT);
    assertNoFigures(result);
  }
  // With no allowance, only a reading of this second is current.
  assert.equal(sellLiquidityDepth(size(), pool(), policy({ asOf: READ_AT, maxAgeSeconds: 0 })).status, "observed");
  assert.equal(sellLiquidityDepth(size(), pool(), policy({ asOf: READ_AT + 1, maxAgeSeconds: 0 })).status, "stale");
});

test("an old reading delivered again is stale, not current", () => {
  const now = policy({ asOf: READ_AT + 40 });
  const drained = pool({ observedAt: READ_AT + 35, slot: 330_000_090, reserves: reserves(99_000_000_000_000_000n, SOL) });
  assert.equal(sellLiquidityDepth(size(), pool(), policy()).status, "observed");
  assert.equal(sellLiquidityDepth(size(1_000_000_000_000_000_000n), drained, now).status, "not-covered");
  // The same old reading, delivered again after the newer one.
  assert.equal(sellLiquidityDepth(size(), pool(), now).status, "stale");
});

test("depth for another mint is ignored", () => {
  const none = sellLiquidityDepth(size(), null, policy());
  const others: Array<Partial<PoolReserveObservation>> = [
    { base: { mint: USDC, decimals: 6 } },
    // Same token, paid in another asset.
    { quote: { mint: USDC, decimals: 6 } },
    // The pair the wrong way round prices the other asset.
    { base: { mint: NATIVE_SOL_MINT, decimals: 9 }, quote: { mint: MINT, decimals: 6 } },
    { base: { mint: UNKNOWN_QUOTE_MINT, decimals: null } },
    { quote: { mint: UNKNOWN_QUOTE_MINT, decimals: null } },
    { base: { mint: MINT.toLowerCase(), decimals: 6 } },
    // Trouble with another token's reading says nothing about this one.
    { base: { mint: USDC, decimals: 6 }, curve: "stable-swap" },
    { base: { mint: USDC, decimals: 6 }, reserves: null },
    { base: { mint: USDC, decimals: 6 }, observedAt: 1 },
  ];
  for (const overrides of others) assert.deepEqual(sellLiquidityDepth(size(), pool(overrides), policy()), none);
  // The same readings answer for the token they do price.
  const usdc = sellLiquidityDepth(size(ONE_SOL_SELL, { tokenMint: USDC }), pool({ base: { mint: USDC, decimals: 6 } }), policy());
  assert.equal(observed(usdc).tokenMint, USDC);
});

test("each caller field is read exactly once", () => {
  const reads = new Map<string, number>();
  /** Every field answers truthfully once, then with a value that would change the result. */
  function once<T extends object>(name: string, source: T, later: Partial<T>): T {
    const target = {} as T;
    for (const key of Object.keys(source) as Array<keyof T & string>) {
      Object.defineProperty(target, key, {
        enumerable: true,
        get() {
          const id = name + "." + key;
          const count = (reads.get(id) ?? 0) + 1;
          reads.set(id, count);
          return count > 1 && key in later ? later[key] : source[key];
        },
      });
    }
    return target;
  }
  const plain = pool();
  const reading = once<PoolReserveObservation>("depth", {
    ...plain,
    base: once("base", plain.base, { mint: USDC }),
    quote: once("quote", plain.quote, { mint: USDC }),
    reserves: once("reserves", plain.reserves!, { base: 1n, quote: 10_000n * SOL }),
  }, { observedAt: 1, curve: "unknown", reserves: null });
  const result = sellLiquidityDepth(
    once("size", size(), { tokenMint: USDC, amount: 1n }),
    reading,
    once("policy", policy(), { limitBps: 1n, asOf: READ_AT + 9_999 }),
  );
  assert.deepEqual(result, sellLiquidityDepth(size(), pool(), policy()));
  assert.equal(reads.size, 22);
  for (const [id, count] of reads) assert.equal(count, 1, id);
});

test("the evidence is a copy and the input stays untouched", () => {
  const reading = pool();
  const result = observed(sellLiquidityDepth(size(), reading, policy()));
  assert.deepEqual(reading, pool());
  reading.reserves!.quote = 1n;
  assert.equal(result.evidence.reserves?.quote, 100n * SOL);
});

test("malformed input throws instead of becoming a status", () => {
  const good = pool();
  const bad: Array<[string, unknown, unknown, unknown]> = [
    ["empty token", size(1n, { tokenMint: "" }), good, policy()],
    ["padded token", size(1n, { tokenMint: " " + MINT }), good, policy()],
    ["unknown token", size(1n, { tokenMint: UNKNOWN_QUOTE_MINT }), good, policy()],
    ["unknown payment asset", size(1n, { quoteMint: UNKNOWN_QUOTE_MINT }), good, policy()],
    ["missing payment asset", { tokenMint: MINT, amount: 1n }, good, policy()],
    ["zero amount", size(0n), good, policy()],
    ["negative amount", size(-1n), good, policy()],
    ["number amount", { ...size(), amount: 1 }, good, policy()],
    ["zero limit", size(), good, policy({ limitBps: 0n })],
    ["full limit", size(), good, policy({ limitBps: 10_000n })],
    ["number limit", size(), good, { ...policy(), limitBps: 500 }],
    ["missing limit", size(), good, { asOf: READ_AT, maxAgeSeconds: 30 }],
    ["fractional clock", size(), good, policy({ asOf: READ_AT + 0.5 })],
    ["missing clock", size(), good, { limitBps: 500n, maxAgeSeconds: 30 }],
    ["negative age limit", size(), good, policy({ maxAgeSeconds: -1 })],
    ["endless age limit", size(), good, policy({ maxAgeSeconds: Infinity })],
    ["missing reading", size(), undefined, policy()],
    ["reading without a base", size(), { ...good, base: null }, policy()],
    ["negative reserve", size(), pool({ reserves: reserves(-1n, 1n) }), policy()],
    ["number reserve", size(), pool({ reserves: { ...good.reserves!, quote: 5 as never } }), policy()],
    ["missing virtual reserve", size(), pool({ reserves: { base: 1n, quote: 1n } as never }), policy()],
    ["unlisted curve", size(), pool({ curve: "constant-sum" as never }), policy()],
    ["fractional read time", size(), pool({ observedAt: 1.5 }), policy()],
  ];
  for (const [name, sell, reading, limits] of bad) {
    assert.throws(
      () => sellLiquidityDepth(sell as MarketplaceSellSize, reading as PoolReserveObservation, limits as SellDepthPolicy),
      (error: unknown) => error instanceof TypeError || error instanceof RangeError,
      name,
    );
    // A bad size or policy is refused without a reading too.
    if (reading === good) {
      assert.throws(
        () => sellLiquidityDepth(sell as MarketplaceSellSize, null, limits as SellDepthPolicy),
        (error: unknown) => error instanceof TypeError || error instanceof RangeError,
        name + ", no reading",
      );
    }
  }
});
