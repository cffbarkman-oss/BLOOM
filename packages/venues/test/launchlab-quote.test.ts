import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import {
  LAUNCHLAB_CURVE_CONSTANT_PRODUCT,
  LAUNCHLAB_FEE_RATE_DENOMINATOR,
  launchLabGraduationDistance,
  quoteLaunchLabBuyExactIn,
  quoteLaunchLabSellExactIn,
} from "../src/launchlab-quote.js";
import type {
  LaunchLabCurvePool,
  LaunchLabFeeRates,
  LaunchLabGraduationResult,
  LaunchLabQuote,
  LaunchLabQuoteErrorCode,
  LaunchLabQuoteResult,
  LaunchLabTradeRequest,
} from "../src/launchlab-quote.js";

// Two kinds of fixture:
// - RECORDED: the three finalized devnet LaunchLab trades in packages/frontier-solana (read, never fetched here).
// - SYNTHETIC: a small hand-made pool. Every expected number was worked out by hand from the formulas in the
//   module header (ceil fee, floored platform and creator split, floored exact-in output, ceiled cap cost).

const U64_MAX = 0xffff_ffff_ffff_ffffn;

// 0.25% protocol, 1% platform and 0.5% creator: 1.75% in all, the rates of the first recorded platform.
const RATES: LaunchLabFeeRates = { protocolFeeRate: 2_500n, platformFeeRate: 10_000n, creatorFeeRate: 5_000n };
const NO_FEES: LaunchLabFeeRates = { protocolFeeRate: 0n, platformFeeRate: 0n, creatorFeeRate: 0n };

// Virtual reserves 1,000,000 base and 1,000 quote; the curve sells 800,000 base. Selling all of it takes
// 1,000 x 800,000 / 200,000 = 4,000 quote, which is the target, as Initialize derives it.
function pool(overrides: Partial<LaunchLabCurvePool> = {}): LaunchLabCurvePool {
  return {
    status: 0,
    virtualBase: 1_000_000n,
    virtualQuote: 1_000n,
    realBase: 0n,
    realQuote: 0n,
    totalBaseSell: 800_000n,
    totalQuoteFundRaising: 4_000n,
    ...overrides,
  };
}

// 790,000 base sold for ceil(1,000 x 790,000 / 210,000) = 3,762 quote: 10,000 base left before the curve closes.
const NEAR_END = { realBase: 790_000n, realQuote: 3_762n };

function request(amountIn: bigint, overrides: Partial<LaunchLabTradeRequest> = {}): LaunchLabTradeRequest {
  return { pool: pool(), curveType: LAUNCHLAB_CURVE_CONSTANT_PRODUCT, feeRates: RATES, amountIn, ...overrides };
}

function quoted(result: LaunchLabQuoteResult): LaunchLabQuote {
  assert.ok(result.ok, result.ok ? "" : result.error.code + ": " + result.error.message);
  return result.quote;
}

function refused(result: LaunchLabQuoteResult | LaunchLabGraduationResult, code: LaunchLabQuoteErrorCode): void {
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.error.code, code);
    assert.ok(result.error.message.length > 0);
  }
}

function distanceOf(result: LaunchLabGraduationResult) {
  assert.ok(result.ok, result.ok ? "" : result.error.code + ": " + result.error.message);
  return result.distance;
}

interface RecordedTrade {
  action: string;
  amountIn: string;
  eventAmountOut: string;
  shareFeeRate: string;
  tradeEventHex: string;
  accounts: { kind: string; dataHex: string }[];
}

const recordedPath = join(
  process.cwd(),
  "packages/frontier-solana/test/fixtures/recorded/devnet/launchlab-account-bytes.recorded.json",
);

function accountBytes(trade: RecordedTrade, kind: string): Buffer {
  const account = trade.accounts.find((entry) => entry.kind === kind);
  assert.ok(account !== undefined, "recorded trade has no " + kind + " account");
  return Buffer.from(account.dataHex, "hex");
}

describe("Raydium LaunchLab curve quote", () => {
  test("replays the recorded devnet trades to the exact TradeEvent amounts", () => {
    const capture = JSON.parse(readFileSync(recordedPath, "utf8")) as {
      recorded: boolean;
      synthetic: boolean;
      cluster: string;
      commitment: string;
      transactions: RecordedTrade[];
    };
    assert.equal(capture.recorded, true);
    assert.equal(capture.synthetic, false);
    assert.equal(capture.cluster, "devnet");
    assert.equal(capture.commitment, "finalized");
    assert.deepEqual(capture.transactions.map((trade) => trade.action), ["buy_exact_in", "sell_exact_in", "buy_exact_in"]);

    for (const trade of capture.transactions) {
      // TradeEvent (IDL order): 8-byte event discriminator, pool_state, then thirteen u64s and three u8s.
      const event = Buffer.from(trade.tradeEventHex, "hex");
      assert.equal(event.length, 147);
      const u64 = (index: number): bigint => event.readBigUInt64LE(40 + 8 * index);
      const [totalBaseSell, virtualBase, virtualQuote, realBaseBefore, realQuoteBefore, realBaseAfter, realQuoteAfter,
        amountIn, amountOut, protocolFee, platformFee, creatorFee, shareFee] =
        Array.from({ length: 13 }, (_, index) => u64(index)) as [bigint, bigint, bigint, bigint, bigint, bigint, bigint,
          bigint, bigint, bigint, bigint, bigint, bigint];
      const direction = event[144];
      assert.equal(event[146], 1, "exact_in");
      assert.equal(amountIn, BigInt(trade.amountIn));
      assert.equal(amountOut, BigInt(trade.eventAmountOut));
      // Bark passes no referral share; neither did these trades.
      assert.equal(trade.shareFeeRate, "0");
      assert.equal(shareFee, 0n);

      // GlobalConfig: curve_type u8 at 16, trade_fee_rate u64 at 27. PlatformConfig: fee_rate u64 at 104 and
      // creator_fee_rate u64 at 720. PoolState: total_quote_fund_raising u64 at 69 (fixed at Initialize).
      const global = accountBytes(trade, "global_config");
      const platform = accountBytes(trade, "platform_config");
      const poolBytes = accountBytes(trade, "pool_state");
      const curveType = global[16] as number;
      assert.equal(curveType, LAUNCHLAB_CURVE_CONSTANT_PRODUCT);
      const feeRates: LaunchLabFeeRates = {
        protocolFeeRate: global.readBigUInt64LE(27),
        platformFeeRate: platform.readBigUInt64LE(104),
        creatorFeeRate: platform.readBigUInt64LE(720),
      };
      const before: LaunchLabCurvePool = {
        status: 0,
        virtualBase,
        virtualQuote,
        realBase: realBaseBefore,
        realQuote: realQuoteBefore,
        totalBaseSell,
        totalQuoteFundRaising: poolBytes.readBigUInt64LE(69),
      };

      const tradeRequest: LaunchLabTradeRequest = { pool: before, curveType, feeRates, amountIn };
      const quote = quoted(direction === 0 ? quoteLaunchLabBuyExactIn(tradeRequest) : quoteLaunchLabSellExactIn(tradeRequest));
      assert.equal(quote.kind, trade.action === "buy_exact_in" ? "buy-exact-in" : "sell-exact-in");
      assert.equal(quote.amountIn, amountIn);
      assert.equal(quote.capped, false);
      assert.equal(quote.amountOut, amountOut);
      assert.equal(quote.fees.protocol, protocolFee);
      assert.equal(quote.fees.platform, platformFee);
      assert.equal(quote.fees.creator, creatorFee);
      assert.equal(quote.fees.total, protocolFee + platformFee + creatorFee);
      assert.equal(quote.realBaseAfter, realBaseAfter);
      assert.equal(quote.realQuoteAfter, realQuoteAfter);
      assert.equal(quote.barkFeeBps, 0);
    }
  });

  test("buy exact-in on a fresh pool: fee off the input, floored base out", () => {
    const quote = quoted(quoteLaunchLabBuyExactIn(request(1_000n)));
    // fee ceil(1,000 x 17,500 / 1e6) = 18, net 982, out floor(982 x 1,000,000 / 1,982) = 495,459.
    assert.deepEqual(quote, {
      kind: "buy-exact-in",
      requestedAmountIn: 1_000n,
      amountIn: 1_000n,
      amountOut: 495_459n,
      curveQuote: 982n,
      // platform floor(18 x 10,000 / 17,500) = 10, creator floor(18 x 5,000 / 17,500) = 5, protocol keeps 3.
      fees: { total: 18n, protocol: 3n, platform: 10n, creator: 5n },
      capped: false,
      realBaseAfter: 495_459n,
      realQuoteAfter: 982n,
      baseRemainingAfter: 304_541n,
      barkFeeBps: 0,
      token2022TransferFee: "not-applied",
    });
  });

  test("sell exact-in: floored gross proceeds, fee off the proceeds", () => {
    const quote = quoted(quoteLaunchLabSellExactIn(request(100_000n, { pool: pool({ realBase: 495_459n, realQuote: 982n }) })));
    // gross floor(100,000 x 1,982 / 604,541) = 327, fee ceil(327 x 0.0175) = 6, out 321.
    assert.equal(quote.kind, "sell-exact-in");
    assert.equal(quote.curveQuote, 327n);
    assert.equal(quote.amountOut, 321n);
    assert.deepEqual(quote.fees, { total: 6n, protocol: 2n, platform: 3n, creator: 1n });
    assert.equal(quote.realBaseAfter, 395_459n);
    assert.equal(quote.realQuoteAfter, 655n);
    assert.equal(quote.baseRemainingAfter, 404_541n);
    assert.equal(quote.capped, false);
  });

  test("last buy before graduation: takes only the base left, charged its cost", () => {
    const near = pool(NEAR_END);
    const before = distanceOf(launchLabGraduationDistance({ pool: near, curveType: 0, feeRates: RATES }));
    // 10,000 base left: ceil(4,762 x 10,000 / 200,000) = 239 to the curve, grossed up ceil(239 x 1e6 / 982,500) = 244.
    assert.deepEqual(before, {
      targetQuote: 4_000n,
      quoteToTarget: 238n,
      baseRemaining: 10_000n,
      curveQuoteToComplete: 239n,
      amountInToComplete: 244n,
      feesToComplete: { total: 5n, protocol: 2n, platform: 2n, creator: 1n },
      curveComplete: false,
      barkFeeBps: 0,
    });

    // Offering 1,000 would buy 35,901 base uncapped; the curve sells 10,000 and charges 244 of the 1,000.
    const last = quoted(quoteLaunchLabBuyExactIn(request(1_000n, { pool: near })));
    assert.equal(last.capped, true);
    assert.equal(last.requestedAmountIn, 1_000n);
    assert.equal(last.amountIn, before.amountInToComplete);
    assert.equal(last.amountOut, 10_000n);
    assert.equal(last.curveQuote, 239n);
    assert.deepEqual(last.fees, before.feesToComplete);
    assert.equal(last.realBaseAfter, 800_000n);
    // One unit over the target: rounding of the earlier trades stays in the pool.
    assert.equal(last.realQuoteAfter, 4_001n);
    assert.equal(last.baseRemainingAfter, 0n);

    // Offering exactly amountInToComplete also sells the curve out at the same charge.
    const exact = quoted(quoteLaunchLabBuyExactIn(request(244n, { pool: near })));
    assert.equal(exact.capped, true);
    assert.equal(exact.amountIn, 244n);
    assert.equal(exact.amountOut, 10_000n);

    // After it the curve is complete and takes no further buy.
    const after = pool({ realBase: last.realBaseAfter, realQuote: last.realQuoteAfter });
    const done = distanceOf(launchLabGraduationDistance({ pool: after, curveType: 0, feeRates: RATES }));
    assert.equal(done.curveComplete, true);
    assert.equal(done.baseRemaining, 0n);
    assert.equal(done.quoteToTarget, 0n);
    assert.equal(done.amountInToComplete, 0n);
    refused(quoteLaunchLabBuyExactIn(request(1_000n, { pool: after })), "curve-sold-out");
  });

  test("a buy just under the remaining base is not capped", () => {
    const quote = quoted(quoteLaunchLabBuyExactIn(request(240n, { pool: pool(NEAR_END) })));
    // fee ceil(240 x 0.0175) = 5, net 235, out floor(235 x 210,000 / 4,997) = 9,875 of the 10,000 left.
    assert.equal(quote.capped, false);
    assert.equal(quote.amountIn, 240n);
    assert.equal(quote.amountOut, 9_875n);
    assert.equal(quote.baseRemainingAfter, 125n);
  });

  test("graduation distance on a fresh pool matches the decoded target", () => {
    const distance = distanceOf(launchLabGraduationDistance({ pool: pool(), curveType: 0, feeRates: RATES }));
    assert.equal(distance.quoteToTarget, 4_000n);
    assert.equal(distance.curveQuoteToComplete, 4_000n);
    assert.equal(distance.baseRemaining, 800_000n);
    // ceil(4,000 x 1e6 / 982,500) = 4,072, of which 72 is venue fee.
    assert.equal(distance.amountInToComplete, 4_072n);
    assert.deepEqual(distance.feesToComplete, { total: 72n, protocol: 11n, platform: 41n, creator: 20n });
    assert.equal(distance.curveComplete, false);
  });

  test("a pool that left funding is complete for the distance and closed for trades", () => {
    for (const status of [1, 2]) {
      const closed = pool({ ...NEAR_END, status });
      const distance = distanceOf(launchLabGraduationDistance({ pool: closed, curveType: 0, feeRates: RATES }));
      assert.equal(distance.curveComplete, true);
      assert.equal(distance.amountInToComplete, 0n);
      assert.equal(distance.curveQuoteToComplete, 0n);
      assert.equal(distance.quoteToTarget, 238n);
      refused(quoteLaunchLabBuyExactIn(request(100n, { pool: closed })), "curve-closed");
      refused(quoteLaunchLabSellExactIn(request(100n, { pool: closed })), "curve-closed");
    }
    refused(launchLabGraduationDistance({ pool: pool({ status: 3 }), curveType: 0, feeRates: RATES }), "unknown-pool-status");
    refused(quoteLaunchLabBuyExactIn(request(100n, { pool: pool({ status: 255 }) })), "unknown-pool-status");
  });

  test("unknown curve types are refused and fixed or linear curves are not quoted", () => {
    for (const curveType of [3, 255, -1, 0.5, Number.NaN]) {
      refused(quoteLaunchLabBuyExactIn(request(1_000n, { curveType })), "unknown-curve-type");
      refused(quoteLaunchLabSellExactIn(request(1_000n, { curveType, pool: pool({ realBase: 1_000n, realQuote: 1n }) })), "unknown-curve-type");
      refused(launchLabGraduationDistance({ pool: pool(), curveType, feeRates: RATES }), "unknown-curve-type");
    }
    for (const curveType of [1, 2]) {
      refused(quoteLaunchLabBuyExactIn(request(1_000n, { curveType })), "unsupported-curve-type");
      refused(launchLabGraduationDistance({ pool: pool(), curveType, feeRates: RATES }), "unsupported-curve-type");
    }
  });

  test("missing or impossible fee rates refuse the quote instead of pricing it at zero", () => {
    refused(quoteLaunchLabBuyExactIn(request(1_000n, { feeRates: null })), "unknown-fee-config");
    refused(launchLabGraduationDistance({ pool: pool(), curveType: 0, feeRates: null }), "unknown-fee-config");
    refused(quoteLaunchLabBuyExactIn(request(1_000n, { feeRates: { ...RATES, creatorFeeRate: -1n } })), "unknown-fee-config");
    refused(quoteLaunchLabBuyExactIn(request(1_000n, { feeRates: { ...RATES, platformFeeRate: 10_000 as unknown as bigint } })), "unknown-fee-config");
    refused(quoteLaunchLabBuyExactIn(request(1_000n, { feeRates: { ...RATES, protocolFeeRate: U64_MAX + 1n } })), "unknown-fee-config");
    const full = { protocolFeeRate: 500_000n, platformFeeRate: 400_000n, creatorFeeRate: LAUNCHLAB_FEE_RATE_DENOMINATOR - 900_000n };
    refused(quoteLaunchLabBuyExactIn(request(1_000n, { feeRates: full })), "unknown-fee-config");
  });

  test("zero venue fees charge nothing and Bark never adds a fee", () => {
    const fresh = quoted(quoteLaunchLabBuyExactIn(request(1_000n, { feeRates: NO_FEES })));
    assert.equal(fresh.amountOut, 500_000n);
    assert.equal(fresh.curveQuote, 1_000n);
    assert.deepEqual(fresh.fees, { total: 0n, protocol: 0n, platform: 0n, creator: 0n });
    assert.equal(fresh.barkFeeBps, 0);
    const last = quoted(quoteLaunchLabBuyExactIn(request(1_000n, { pool: pool(NEAR_END), feeRates: NO_FEES })));
    assert.equal(last.capped, true);
    assert.equal(last.amountIn, 239n);
    assert.equal(last.fees.total, 0n);
  });

  test("bad amounts, impossible sells and empty outputs are refused", () => {
    refused(quoteLaunchLabBuyExactIn(request(0n)), "zero-amount");
    refused(quoteLaunchLabBuyExactIn(request(-5n)), "invalid-amount");
    refused(quoteLaunchLabBuyExactIn(request(U64_MAX + 1n)), "invalid-amount");
    refused(quoteLaunchLabBuyExactIn(request(1_000 as unknown as bigint)), "invalid-amount");
    // fee ceil(1 x 0.0175) = 1 leaves nothing for the curve.
    refused(quoteLaunchLabBuyExactIn(request(1n)), "zero-output");
    const sold = pool({ realBase: 495_459n, realQuote: 982n });
    refused(quoteLaunchLabSellExactIn(request(495_460n, { pool: sold })), "exceeds-sold-base");
    refused(quoteLaunchLabSellExactIn(request(1n, { pool: sold })), "zero-output");
    // real_quote below what the curve would pay out: the program's subtraction would fail.
    refused(quoteLaunchLabSellExactIn(request(100_000n, { pool: pool({ realBase: 100_000n, realQuote: 50n }) })), "exceeds-real-quote");
  });

  test("pools no initialized constant-product curve holds are refused", () => {
    refused(quoteLaunchLabBuyExactIn(request(1_000n, { pool: pool({ realBase: 800_001n }) })), "invalid-pool");
    refused(quoteLaunchLabBuyExactIn(request(1_000n, { pool: pool({ totalBaseSell: 1_000_000n }) })), "invalid-pool");
    refused(quoteLaunchLabBuyExactIn(request(1_000n, { pool: pool({ virtualQuote: 0n }) })), "invalid-pool");
    refused(launchLabGraduationDistance({ pool: pool({ totalQuoteFundRaising: 0n }), curveType: 0, feeRates: RATES }), "invalid-pool");
    refused(quoteLaunchLabBuyExactIn(request(1_000n, { pool: pool({ virtualBase: U64_MAX + 1n }) })), "invalid-pool");
    refused(quoteLaunchLabBuyExactIn(request(1_000n, { pool: pool({ realQuote: 7 as unknown as bigint }) })), "invalid-pool");
  });

  test("round trip: selling the bought base straight back never returns more than was paid", () => {
    for (const offered of [57n, 999n, 1_000n, 4_071n, 4_072n, 12_345n, 1_000_000n]) {
      const buy = quoted(quoteLaunchLabBuyExactIn(request(offered)));
      const back = quoted(quoteLaunchLabSellExactIn(request(buy.amountOut, {
        pool: pool({ realBase: buy.realBaseAfter, realQuote: buy.realQuoteAfter }),
      })));
      assert.ok(back.amountOut < buy.amountIn, offered + ": paid " + buy.amountIn + ", got back " + back.amountOut);
      assert.ok(back.realQuoteAfter >= 0n);
    }
  });
});
