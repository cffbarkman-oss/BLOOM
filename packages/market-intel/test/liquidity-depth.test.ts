import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { NATIVE_SOL_MINT, UNKNOWN_QUOTE_MINT } from "@bark/solana";
import {
  analyseLiquidityDepth,
  DEFAULT_DEPTH_LIMITS_BPS,
  POOL_CURVE_KINDS,
  STANDARD_SOL_SIZES,
  type LiquidityDepthOptions,
  type LiquidityDepthReport,
  type PoolReserveObservation,
  type TradeImpact,
} from "../src/liquidity-depth.js";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SOL = 1_000_000_000n;

/** A synthetic SOL-quoted pool: 100 SOL against 1e15 base units, no virtual depth. */
function pool(overrides: Partial<PoolReserveObservation> = {}): PoolReserveObservation {
  return {
    pool: "SyntheticPoo1111111111111111111111111111111",
    source: "synthetic",
    curve: "constant-product",
    base: { mint: MINT, decimals: 6 },
    quote: { mint: NATIVE_SOL_MINT, decimals: 9 },
    reserves: { base: 1_000_000_000_000_000n, quote: 100n * SOL, virtualBase: 0n, virtualQuote: 0n },
    observedAt: 1_765_000_000,
    slot: 330_000_000,
    ...overrides,
  };
}

type Observed = Extract<LiquidityDepthReport, { status: "observed" }>;

function observed(report: LiquidityDepthReport): Observed {
  assert.equal(report.status, "observed");
  return report as Observed;
}

function rows(report: LiquidityDepthReport) {
  const sizes = observed(report).sizes;
  assert.equal(sizes.status, "observed");
  return (sizes as Extract<typeof sizes, { status: "observed" }>).bySize;
}

function filled(impact: TradeImpact) {
  assert.equal(impact.fill, "filled");
  return impact as Extract<TradeImpact, { fill: "filled" }>;
}

function analyse(observation: PoolReserveObservation, options?: LiquidityDepthOptions) {
  return analyseLiquidityDepth(observation, options);
}

describe("liquidity depth", () => {
  test("a SOL-quoted pool gets the standard sizes with exact amounts and hand-checked impacts", () => {
    const report = observed(analyse(pool()));
    assert.deepEqual(report.spotPrice, { quote: 100n * SOL, base: 1_000_000_000_000_000n });
    assert.equal(report.barkFeeBps, 0);
    assert.equal(report.venueFee, "not-applied");
    assert.equal(report.evidence.method, "constant-product-exact");
    assert.equal(report.sizes.status === "observed" && report.sizes.basis, "standard-sol");
    const bySize = rows(report);
    assert.deepEqual(bySize.map(row => row.size), [...STANDARD_SOL_SIZES]);

    // 1 SOL: floor(1e15 * 1e9 / 101e9) base out; the spot price rises by (101/100)^2 - 1, about 2.01%.
    const one = bySize[2]!;
    assert.equal(one.size, SOL);
    assert.deepEqual(filled(one.buy), {
      fill: "filled", quote: SOL, base: 9_900_990_099_009n, priceImpactBps: 201n, averagePriceGapBps: 101n,
    });
    // Receiving exactly 1 SOL needs ceil(1e15 * 1e9 / 99e9) base.
    assert.deepEqual(filled(one.sell), {
      fill: "filled", quote: SOL, base: 10_101_010_101_011n, priceImpactBps: 200n, averagePriceGapBps: 101n,
    });

    // 50 SOL out of a 100 SOL pool: half the quote out needs as much base again, the price falls 75%.
    const fifty = bySize[5]!;
    assert.deepEqual(filled(fifty.sell), {
      fill: "filled", quote: 50n * SOL, base: 1_000_000_000_000_000n, priceImpactBps: 7_500n, averagePriceGapBps: 5_000n,
    });
    assert.deepEqual(filled(fifty.buy), {
      fill: "filled", quote: 50n * SOL, base: 333_333_333_333_333n, priceImpactBps: 12_500n, averagePriceGapBps: 5_001n,
    });
  });

  test("impact never falls as the size grows, and the average-price gap is always positive", () => {
    const bySize = rows(analyse(pool()));
    for (const side of ["buy", "sell"] as const) {
      let previous = 0n;
      for (const row of bySize) {
        const impact = filled(row[side]);
        assert.ok(impact.priceImpactBps >= previous, side + " impact fell at " + row.size);
        assert.ok(impact.averagePriceGapBps >= 1n);
        previous = impact.priceImpactBps;
      }
    }
  });

  test("depth per limit matches the closed form and is the exact edge of the size table", () => {
    const report = observed(analyse(pool()));
    assert.deepEqual(report.depth.map(level => level.limitBps), [...DEFAULT_DEPTH_LIMITS_BPS]);
    // Continuous edges: buy xq * (sqrt(1 + t) - 1), sell xq * (1 - sqrt(1 - t)), floored.
    assert.deepEqual(report.depth[0], {
      limitBps: 100n, buyQuote: 498_756_211n, buyBase: 4_962_809_787_942n,
      sellQuote: 501_256_289n, sellBase: 5_037_815_255_798n,
    });
    assert.deepEqual(report.depth[1], {
      limitBps: 200n, buyQuote: 995_049_383n, buyBase: 9_852_457_017_239n,
      sellQuote: 1_005_050_633n, sellBase: 10_152_544_543_198n,
    });
    for (const level of report.depth) {
      const edge = rows(analyse(pool(), { sizes: [level.buyQuote, level.buyQuote + 1n] }));
      const at = filled(edge[0]!.buy);
      assert.equal(at.base, level.buyBase);
      assert.ok(at.priceImpactBps <= level.limitBps);
      assert.ok(filled(edge[1]!.buy).priceImpactBps > level.limitBps);
      const sellEdge = rows(analyse(pool(), { sizes: [level.sellQuote, level.sellQuote + 1n] }));
      assert.equal(filled(sellEdge[0]!.sell).base, level.sellBase);
      assert.ok(filled(sellEdge[0]!.sell).priceImpactBps <= level.limitBps);
      assert.ok(filled(sellEdge[1]!.sell).priceImpactBps > level.limitBps);
    }
  });

  test("virtual quote depth prices the curve, but only the real balance pays a sell", () => {
    // PumpSwap-style: 11.9 SOL real quote plus 17.6 SOL virtual.
    const reserves = { base: 206_900_000_000_000n, quote: 11_900_000_000n, virtualBase: 0n, virtualQuote: 17_600_000_000n };
    const withVirtual = analyse(pool({ reserves }), { sizes: [SOL, 12n * SOL] });
    const realOnly = analyse(pool({ reserves: { ...reserves, virtualQuote: 0n } }), { sizes: [SOL] });
    assert.deepEqual(observed(withVirtual).spotPrice, { quote: 29_500_000_000n, base: 206_900_000_000_000n });
    assert.equal(filled(rows(withVirtual)[0]!.buy).priceImpactBps, 690n);
    assert.equal(filled(rows(realOnly)[0]!.buy).priceImpactBps, 1_752n);
    // 12 SOL is below the 29.5 SOL pricing reserve but above the 11.9 SOL the pool holds.
    assert.deepEqual(rows(withVirtual)[1]!.sell, { fill: "exceeds-reserve" });
    assert.equal(rows(withVirtual)[1]!.buy.fill, "filled");
    for (const level of observed(withVirtual).depth) assert.ok(level.sellQuote <= reserves.quote);
  });

  test("a buy that needs more base than the curve holds does not fill, and depth stops at it", () => {
    // pump.fun-style: pricing on virtual reserves, only 1e12 real base left to sell.
    const reserves = { base: 1_000_000_000_000n, quote: 85n * SOL, virtualBase: 278_900_000_000_000n, virtualQuote: 30n * SOL };
    const report = analyse(pool({ reserves }), { sizes: [SOL / 100n, SOL] });
    assert.equal(rows(report)[0]!.buy.fill, "filled");
    assert.deepEqual(rows(report)[1]!.buy, { fill: "exceeds-reserve" });
    for (const level of observed(report).depth) {
      assert.ok(level.buyBase <= reserves.base);
      assert.ok(level.buyQuote > 0n);
    }
  });

  test("dust: a buy whose output floors to zero is not a fill, and a one-unit fill shows its rounding loss", () => {
    const tiny = { base: 1_000n, quote: 1_000n, virtualBase: 0n, virtualQuote: 0n };
    assert.deepEqual(rows(analyse(pool({ reserves: tiny }), { sizes: [1n] }))[0]!.buy, { fill: "zero-output" });
    // 1 lamport into 1,000 against 1,900 base: the curve owes 1.898 units and pays 1.
    const dust = filled(rows(analyse(pool({ reserves: { ...tiny, base: 1_900n } }), { sizes: [1n] }))[0]!.buy);
    assert.deepEqual(dust, { fill: "filled", quote: 1n, base: 1n, priceImpactBps: 16n, averagePriceGapBps: 9_000n });
    // One quote unit is 100% of this pool: no trade stays within 1%.
    const one = observed(analyse(pool({ reserves: { base: 1_000_000n, quote: 1n, virtualBase: 0n, virtualQuote: 0n } })));
    for (const level of one.depth) {
      assert.deepEqual([level.buyQuote, level.buyBase, level.sellQuote, level.sellBase], [0n, 0n, 0n, 0n]);
    }
    // 10 base units against 1e6 quote: every buy within 1% moves the price a little and receives nothing,
    // and one base unit sold already moves it about 9%. Neither side has depth at 1%.
    const dustPool = observed(analyse(pool({ reserves: { base: 10n, quote: 1_000_000n, virtualBase: 0n, virtualQuote: 0n } }), {
      sizes: [10_000n], limitsBps: [100n],
    }));
    assert.deepEqual(rows(dustPool)[0]!.buy, { fill: "zero-output" });
    assert.deepEqual(dustPool.depth, [{ limitBps: 100n, buyQuote: 0n, buyBase: 0n, sellQuote: 0n, sellBase: 0n }]);
  });

  test("a trade that moves the spot price by exactly the limit is within it", () => {
    // 100/100 pool: a 25 buy pays out 20, spot 125/80 = 1.5625; a 20 sell needs 25, spot 80/125 = 0.64.
    const flat = { base: 100n, quote: 100n, virtualBase: 0n, virtualQuote: 0n };
    const report = observed(analyse(pool({ reserves: flat }), { sizes: [20n, 25n], limitsBps: [3_600n, 5_625n] }));
    assert.equal(filled(rows(report)[1]!.buy).priceImpactBps, 5_625n);
    assert.equal(filled(rows(report)[0]!.sell).priceImpactBps, 3_600n);
    assert.deepEqual(report.depth, [
      { limitBps: 3_600n, buyQuote: 16n, buyBase: 13n, sellQuote: 20n, sellBase: 25n },
      { limitBps: 5_625n, buyQuote: 25n, buyBase: 20n, sellQuote: 33n, sellBase: 50n },
    ]);
  });

  test("buy depth ends at the real base balance", () => {
    // 5 real base plus 95 virtual against 100 quote: 6 buys 5 units, 7 would need 6.
    const reserves = { base: 5n, quote: 100n, virtualBase: 95n, virtualQuote: 0n };
    const report = observed(analyse(pool({ reserves }), { sizes: [6n, 7n], limitsBps: [9_999n] }));
    assert.equal(filled(rows(report)[0]!.buy).base, 5n);
    assert.deepEqual(rows(report)[1]!.buy, { fill: "exceeds-reserve" });
    // The sell side is limited by the curve only: 99 out of 100 quote moves the price by 99.99%.
    assert.deepEqual(report.depth, [{ limitBps: 9_999n, buyQuote: 6n, buyBase: 5n, sellQuote: 99n, sellBase: 9_900n }]);
  });

  test("a curve with no real balance left fills nothing but still reports its price", () => {
    const report = observed(analyse(pool({
      reserves: { base: 0n, quote: 0n, virtualBase: 279_900_000_000_000n, virtualQuote: 30n * SOL },
    })));
    for (const row of rows(report)) {
      assert.deepEqual(row.buy, { fill: "exceeds-reserve" });
      assert.deepEqual(row.sell, { fill: "exceeds-reserve" });
    }
    for (const level of report.depth) {
      assert.deepEqual([level.buyQuote, level.buyBase, level.sellQuote, level.sellBase], [0n, 0n, 0n, 0n]);
    }
  });

  test("sizes at or past the quote reserve cannot be received", () => {
    const bySize = rows(analyse(pool(), { sizes: [100n * SOL - 1n, 100n * SOL, 200n * SOL] }));
    assert.equal(bySize[0]!.sell.fill, "filled");
    assert.deepEqual(bySize[1]!.sell, { fill: "exceeds-reserve" });
    assert.deepEqual(bySize[2]!.sell, { fill: "exceeds-reserve" });
    // A buy of any size fills on a curve without virtual base: it never empties the base reserve.
    assert.equal(filled(bySize[2]!.buy).base < 1_000_000_000_000_000n, true);
  });

  test("u64-sized reserves stay exact", () => {
    const max = 0xffff_ffff_ffff_ffffn;
    const bySize = rows(analyse(pool({ reserves: { base: max, quote: max, virtualBase: 0n, virtualQuote: 0n } })));
    assert.deepEqual(filled(bySize[2]!.buy), { fill: "filled", quote: SOL, base: 999_999_999n, priceImpactBps: 1n, averagePriceGapBps: 1n });
    assert.deepEqual(filled(bySize[2]!.sell), { fill: "filled", quote: SOL, base: 1_000_000_001n, priceImpactBps: 1n, averagePriceGapBps: 1n });
  });

  test("curves other than constant product are unavailable, never approximated", () => {
    for (const curve of POOL_CURVE_KINDS.filter(kind => kind !== "constant-product" && kind !== "unknown")) {
      const report = analyse(pool({ curve }));
      assert.deepEqual(Object.keys(report).sort(), ["base", "evidence", "quote", "reason", "status"]);
      assert.equal(report.status, "unavailable");
      assert.equal(report.status === "unavailable" && report.reason, "curve-not-constant-product");
      assert.equal(report.evidence.curve, curve);
    }
    const unknown = analyse(pool({ curve: "unknown" }));
    assert.equal(unknown.status, "unknown");
    assert.equal(unknown.status === "unknown" && unknown.reason, "curve-unknown");
  });

  test("missing reserves are unavailable, not an empty pool", () => {
    const report = analyse(pool({ reserves: null, observedAt: null, slot: null }));
    assert.equal(report.status, "unavailable");
    assert.equal(report.status === "unavailable" && report.reason, "reserves-unavailable");
    assert.equal(report.evidence.reserves, null);
    assert.equal("depth" in report, false);
  });

  test("unestablished denominations, a self-paired pool and unpriceable reserves are unknown", () => {
    const cases: Array<[Partial<PoolReserveObservation>, string]> = [
      [{ quote: { mint: UNKNOWN_QUOTE_MINT, decimals: null } }, "denomination-unknown"],
      [{ quote: { mint: NATIVE_SOL_MINT, decimals: 6 } }, "denomination-unknown"],
      [{ base: { mint: " " + MINT, decimals: 6 } }, "denomination-unknown"],
      // The pool trades a mint against itself, like a self-transfer: no price is established.
      [{ base: { mint: MINT, decimals: 6 }, quote: { mint: MINT, decimals: 6 } }, "self-paired"],
      [{ reserves: { base: 0n, quote: 100n * SOL, virtualBase: 0n, virtualQuote: 0n } }, "no-priceable-depth"],
      [{ reserves: { base: 10n, quote: 5n, virtualBase: 0n, virtualQuote: -5n } }, "no-priceable-depth"],
    ];
    for (const [overrides, reason] of cases) {
      const report = analyse(pool(overrides));
      assert.equal(report.status, "unknown", reason);
      assert.equal(report.status === "unknown" && report.reason, reason);
      assert.equal("depth" in report || "sizes" in report, false);
    }
  });

  test("a non-SOL quote has no standard sizes; depth is still reported and caller sizes work", () => {
    const usdcPool = pool({ quote: { mint: USDC, decimals: 6 } });
    const report = observed(analyse(usdcPool));
    assert.deepEqual(report.sizes, { status: "unavailable", reason: "no-standard-sizes-for-quote" });
    assert.equal(report.depth.length, DEFAULT_DEPTH_LIMITS_BPS.length);
    const caller = observed(analyse(usdcPool, { sizes: [1_000_000n], limitsBps: [200n] }));
    assert.equal(caller.sizes.status === "observed" && caller.sizes.basis, "caller");
    assert.deepEqual(caller.depth.map(level => level.limitBps), [200n]);
  });

  test("evidence carries the observation and a copy of its reserves; output is deterministic", () => {
    const input = pool();
    const first = analyse(input);
    assert.deepEqual(first.evidence, {
      pool: input.pool, source: "synthetic", curve: "constant-product", observedAt: 1_765_000_000, slot: 330_000_000,
      reserves: input.reserves, method: "constant-product-exact",
    });
    assert.deepEqual(analyse(pool()), first);
    input.reserves!.quote = 1n;
    assert.equal(first.evidence.reserves!.quote, 100n * SOL);
  });

  test("malformed input throws instead of becoming a figure", () => {
    const reserves = pool().reserves!;
    const bad: Array<[PoolReserveObservation, LiquidityDepthOptions | undefined]> = [
      [pool({ pool: "" }), undefined],
      [pool({ source: " synthetic" }), undefined],
      [pool({ curve: "constant-sum" as never }), undefined],
      [pool({ observedAt: -1 }), undefined],
      [pool({ slot: 1.5 }), undefined],
      [pool({ quote: null as never }), undefined],
      [pool({ reserves: { ...reserves, base: -1n } }), undefined],
      [pool({ reserves: { ...reserves, quote: 100 as never } }), undefined],
      [pool({ reserves: { ...reserves, virtualQuote: undefined as never } }), undefined],
      [pool(), { sizes: [] }],
      [pool(), { sizes: [0n, SOL] }],
      [pool(), { sizes: [SOL, SOL] }],
      [pool(), { sizes: [2n * SOL, SOL] }],
      [pool(), { limitsBps: [0n] }],
      [pool(), { limitsBps: [10_000n] }],
      [pool(), { limitsBps: [200n, 100n] }],
      [pool(), { limitsBps: [100 as never] }],
    ];
    for (const [observation, options] of bad) {
      assert.throws(() => analyse(observation, options), (error: unknown) => error instanceof TypeError || error instanceof RangeError);
    }
  });
});
