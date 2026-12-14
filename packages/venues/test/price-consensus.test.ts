import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { priceConsensus, type PriceConsensusOptions, type PriceObservation } from "../src/price-consensus.js";

// Synthetic observations only: no network, no recorded mainnet data. Prices are quote units per base unit.
const NOW = 1_765_000_000_000;
const options: PriceConsensusOptions = { nowMs: NOW, maxAgeMs: 30_000, maxDeviationBps: 100n };

function seen(source: string, price: bigint, decimals: number, ageMs = 1_000): PriceObservation {
  return { source, price, decimals, observedAtMs: NOW - ageMs };
}

describe("price consensus across sources", () => {
  test("three fresh sources that agree give their exact median", () => {
    const observations = [
      seen("dexscreener", 15013n, 2),
      seen("pyth", 15012345678n, 8),
      seen("raydium-amm-v4", 1501210n, 4),
    ];
    const result = priceConsensus(observations, { ...options, maxDeviationBps: 50n });
    assert.equal(result.status, "consensus");
    assert.equal(result.reason, null);
    assert.deepEqual(result.price, { price: 15012345678n, decimals: 8 });
    assert.equal(result.fresh, 3);
    assert.equal(result.agreeing, 3);
    // (150.13 - 150.121) / 150.121 = 0.5995 bps, rounded up.
    assert.equal(result.freshSpreadBps, 1n);
    assert.equal(result.agreeingSpreadBps, 1n);
    assert.deepEqual(result.sources.map((s) => [s.source, s.verdict, s.reason, s.deviationBps, s.ageMs]), [
      ["dexscreener", "agrees", null, 1n, 1_000],
      ["pyth", "agrees", null, 0n, 1_000],
      ["raydium-amm-v4", "agrees", null, 1n, 1_000],
    ]);
  });

  test("one outlier is flagged with its distance and ignored", () => {
    const observations = [
      seen("pyth", 10000n, 2),
      seen("dexscreener", 10010n, 2),
      seen("raydium-amm-v4", 9995n, 2),
      seen("orca-whirlpool", 10500n, 2),
    ];
    const result = priceConsensus(observations, options);
    assert.equal(result.status, "consensus");
    // The median of the three agreeing sources, not of all four (100.05).
    assert.deepEqual(result.price, { price: 10000n, decimals: 2 });
    assert.equal(result.fresh, 4);
    assert.equal(result.agreeing, 3);
    const orca = result.sources.find((s) => s.source === "orca-whirlpool")!;
    assert.equal(orca.verdict, "outlier");
    assert.equal(orca.reason, "deviates-from-median");
    // |105.00 - 100.05| / 100.05 = 494.75 bps, rounded up.
    assert.equal(orca.deviationBps, 495n);
    assert.deepEqual(result.sources.filter((s) => s.verdict === "agrees").map((s) => [s.source, s.deviationBps]), [
      ["pyth", 5n], ["dexscreener", 5n], ["raydium-amm-v4", 10n],
    ]);
    // The spread over every fresh source shows the disagreement; the agreeing spread shows the consensus width.
    assert.equal(result.freshSpreadBps, 506n);
    assert.equal(result.agreeingSpreadBps, 16n);

    const wilder = priceConsensus([...observations.slice(0, 3), seen("orca-whirlpool", 100000n, 2)], options);
    assert.deepEqual(wilder.price, result.price);
    assert.equal(wilder.sources[3]!.verdict, "outlier");
  });

  test("all stale sources give no consensus and no price", () => {
    const observations = [
      seen("pyth", 10000n, 2, 60_000),
      seen("dexscreener", 10000n, 2, 45_000),
      seen("raydium-amm-v4", 10001n, 2, 30_001),
    ];
    const result = priceConsensus(observations, options);
    assert.equal(result.status, "no-consensus");
    assert.equal(result.reason, "too-few-fresh");
    assert.equal(result.price, null);
    assert.equal(result.fresh, 0);
    assert.equal(result.agreeing, 0);
    assert.equal(result.freshSpreadBps, null);
    assert.equal(result.agreeingSpreadBps, null);
    assert.deepEqual(result.sources.map((s) => [s.verdict, s.reason, s.deviationBps, s.ageMs]), [
      ["stale", "older-than-max-age", null, 60_000],
      ["stale", "older-than-max-age", null, 45_000],
      ["stale", "older-than-max-age", null, 30_001],
    ]);

    // Stale sources that happen to agree never top up a single fresh one.
    const one = priceConsensus([seen("orca-whirlpool", 10000n, 2), ...observations], options);
    assert.equal(one.status, "no-consensus");
    assert.equal(one.reason, "too-few-fresh");
    assert.equal(one.fresh, 1);
    assert.equal(one.price, null);
  });

  test("two disagreeing sources are both flagged, never split down the middle", () => {
    const result = priceConsensus([seen("pyth", 10000n, 2), seen("dexscreener", 10300n, 2)], options);
    assert.equal(result.status, "no-consensus");
    assert.equal(result.reason, "too-few-agreeing");
    assert.equal(result.price, null);
    assert.equal(result.fresh, 2);
    assert.equal(result.agreeing, 0);
    assert.equal(result.freshSpreadBps, 300n);
    // Each is 1.50 from the 101.50 midpoint: 147.8 bps, rounded up. Neither is singled out.
    assert.deepEqual(result.sources.map((s) => [s.source, s.verdict, s.deviationBps]), [
      ["pyth", "outlier", 148n],
      ["dexscreener", "outlier", 148n],
    ]);

    const close = priceConsensus([seen("pyth", 10000n, 2), seen("dexscreener", 10050n, 2)], options);
    assert.equal(close.status, "consensus");
    assert.deepEqual(close.price, { price: 10025n, decimals: 2 });
  });

  test("agreement without a strict majority of fresh sources is not consensus", () => {
    const result = priceConsensus([
      seen("pyth", 100n, 0), seen("dexscreener", 100n, 0), seen("orca-whirlpool", 120n, 0), seen("raydium-amm-v4", 80n, 0),
    ], options);
    assert.equal(result.status, "no-consensus");
    assert.equal(result.reason, "no-majority");
    assert.equal(result.agreeing, 2);
    assert.equal(result.fresh, 4);
    assert.equal(result.price, null);
    assert.deepEqual(result.sources.map((s) => s.deviationBps), [0n, 0n, 2000n, 2000n]);
  });

  test("comparison is exact across decimals and beyond float precision", () => {
    const strict = { ...options, maxDeviationBps: 0n };
    const same = priceConsensus([seen("pyth", 15n, 1), seen("dexscreener", 1_500_000n, 6)], strict);
    assert.equal(same.status, "consensus");
    assert.deepEqual(same.price, { price: 1_500_000n, decimals: 6 });
    assert.equal(same.freshSpreadBps, 0n);

    // 1.00000000000000000001 is 1 as a float, but not as a price.
    const tiny = 100_000_000_000_000_000_001n;
    assert.equal(Number(tiny) / 1e20, 1);
    const result = priceConsensus([seen("pyth", 1n, 0), seen("dexscreener", 1n, 0), seen("orca-whirlpool", tiny, 20)], strict);
    assert.equal(result.status, "consensus");
    assert.deepEqual(result.price, { price: 1n, decimals: 0 });
    assert.equal(result.sources[2]!.verdict, "outlier");
    assert.equal(result.sources[2]!.deviationBps, 1n);
    assert.equal(result.freshSpreadBps, 1n);

    // An even count with an odd sum is still exact, one decimal further.
    const half = priceConsensus([seen("pyth", 1n, 0), seen("dexscreener", 2n, 0)], { ...options, maxDeviationBps: 5_000n });
    assert.deepEqual(half.price, { price: 15n, decimals: 1 });
  });

  test("freshness and deviation limits are inclusive; future stamps are set aside", () => {
    const edge = priceConsensus([
      seen("pyth", 9900n, 2, 30_000), seen("dexscreener", 10000n, 2, 0), seen("raydium-amm-v4", 10100n, 2, 1),
      seen("orca-whirlpool", 10000n, 2, 30_001), { source: "jupiter", price: 10000n, decimals: 2, observedAtMs: NOW + 1 },
    ], options);
    assert.equal(edge.status, "consensus");
    assert.equal(edge.fresh, 3);
    assert.deepEqual(edge.sources.map((s) => [s.source, s.verdict, s.reason, s.deviationBps, s.ageMs]), [
      ["pyth", "agrees", null, 100n, 30_000],
      ["dexscreener", "agrees", null, 0n, 0],
      ["raydium-amm-v4", "agrees", null, 100n, 1],
      ["orca-whirlpool", "stale", "older-than-max-age", null, 30_001],
      ["jupiter", "future", "timestamp-after-now", null, -1],
    ]);
    assert.deepEqual(edge.price, { price: 10000n, decimals: 2 });

    const tighter = priceConsensus(edge.sources.map((s) => s.observation), { ...options, maxDeviationBps: 99n });
    assert.equal(tighter.status, "no-consensus");
    assert.equal(tighter.reason, "too-few-agreeing");
    assert.deepEqual(tighter.sources.slice(0, 3).map((s) => s.verdict), ["outlier", "agrees", "outlier"]);

    const quorum = priceConsensus(edge.sources.map((s) => s.observation), { ...options, minAgreeing: 4 });
    assert.equal(quorum.status, "no-consensus");
    assert.equal(quorum.reason, "too-few-fresh");
    assert.equal(priceConsensus([], options).reason, "too-few-fresh");
  });

  test("malformed observations and options are refused", () => {
    const ok = seen("pyth", 10000n, 2);
    assert.throws(() => priceConsensus([ok, seen("pyth", 10001n, 2)], options), /appears twice/);
    assert.throws(() => priceConsensus([seen(" ", 1n, 0)], options), /needs a source/);
    assert.throws(() => priceConsensus([seen("dexscreener", 0n, 2)], options), /positive bigint/);
    assert.throws(() => priceConsensus([seen("dexscreener", -5n, 2)], options), /positive bigint/);
    assert.throws(() => priceConsensus([seen("dexscreener", 5n, 256)], options), /decimals/);
    assert.throws(() => priceConsensus([seen("dexscreener", 5n, 1.5)], options), /decimals/);
    assert.throws(() => priceConsensus([{ ...ok, observedAtMs: Number.NaN }], options), /observedAtMs/);
    assert.throws(() => priceConsensus([ok], { ...options, nowMs: 1.5 }), /nowMs/);
    assert.throws(() => priceConsensus([ok], { ...options, maxAgeMs: -1 }), /maxAgeMs/);
    assert.throws(() => priceConsensus([ok], { ...options, maxDeviationBps: -1n }), /maxDeviationBps/);
    assert.throws(() => priceConsensus([ok], { ...options, minAgreeing: 1 }), /minAgreeing/);
  });
});
