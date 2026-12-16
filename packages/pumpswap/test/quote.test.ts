import assert from "node:assert/strict";
import { test } from "node:test";
import { fromHex } from "@bark/solana";
import {
  decodeBuyEvent,
  decodeSellEvent,
  quoteBuy,
  quotePumpswapBuyExactIn,
  quotePumpswapBuyExactOut,
  quotePumpswapSellExactIn,
  PumpswapQuoteError,
  type AmmFeeConfig,
  type PoolReserves,
  type PumpswapQuote,
  type PumpswapQuoteErrorCode,
  type PumpswapQuoteRequest,
} from "../src/index.js";
import { AMM_BUY_CAPTURE, AMM_CAPTURE } from "./fixtures.js";

/**
 * Offline, deterministic. Expected amounts are written out by hand from the
 * rounding rules in math.ts (every fee and an exact-out curve leg round up,
 * every output floors), and on the two recorded trades from their events.
 */

const sellEvent = decodeSellEvent(fromHex(AMM_CAPTURE.sellEventHex));
const buyEvent = decodeBuyEvent(fromHex(AMM_BUY_CAPTURE.buyEventHex));

const reservesBefore = (event: typeof sellEvent | typeof buyEvent): PoolReserves => ({
  base: event.poolBaseTokenReserves,
  quote: event.poolQuoteTokenReserves,
  virtualQuote: event.virtualQuoteReserves,
});
const ratesOf = (event: typeof sellEvent | typeof buyEvent): AmmFeeConfig => ({
  lpFeeBps: event.lpFeeBasisPoints,
  protocolFeeBps: event.protocolFeeBasisPoints,
  coinCreatorFeeBps: event.coinCreatorFeeBasisPoints,
});

/** 1,000,000 base against 1,000,000 quote and no virtual depth: small enough to price by hand. */
const SMALL_POOL: PoolReserves = { base: 1_000_000n, quote: 1_000_000n, virtualQuote: 0n };
/** 1% in total: 20 / 5 / 75 bps. */
const ONE_PERCENT: AmmFeeConfig = { lpFeeBps: 20, protocolFeeBps: 5, coinCreatorFeeBps: 75 };
/** A 0% configuration must quote exactly on every path (owner H17, 7 Dec 2026; F1 B, 8 Dec 2026). */
const ZERO_FEES: AmmFeeConfig = { lpFeeBps: 0, protocolFeeBps: 0, coinCreatorFeeBps: 0 };

const ZERO_LINE = { bps: 0, amount: 0n };

function request(amount: bigint, slippageBps = 0, fees: AmmFeeConfig | null = ONE_PERCENT,
  reserves: PoolReserves = SMALL_POOL): PumpswapQuoteRequest {
  return { reserves, fees, amount, slippageBps };
}

function refusedWith(code: PumpswapQuoteErrorCode, run: () => unknown): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof PumpswapQuoteError, "a PumpswapQuoteError");
    assert.ok(error instanceof RangeError, "also a RangeError, as math.ts throws");
    assert.equal(error.code, code);
    return true;
  });
}

test("quotes the recorded sell with each fee itemised", () => {
  const quote = quotePumpswapSellExactIn(request(sellEvent.baseAmountIn, 100, ratesOf(sellEvent), reservesBefore(sellEvent)));

  assert.equal(quote.side, "sell");
  assert.equal(quote.kind, "exact-in");
  assert.equal(quote.amountIn, 1_140_772_847_528n);
  assert.equal(quote.grossQuote, 8_415_430_628n);
  assert.deepEqual(quote.fees, {
    lp: { bps: 20, amount: 16_830_862n },
    protocol: { bps: 5, amount: 4_207_716n },
    coinCreator: { bps: 75, amount: 63_115_730n },
    bark: ZERO_LINE,
    total: 84_154_308n,
    chargedOn: "gross-quote",
  });
  assert.equal(quote.netQuote, 8_331_276_320n);
  assert.equal(quote.amountOut, 8_331_276_320n);
  // floor(8,331,276,320 x 9,900 / 10,000)
  assert.equal(quote.minimumOut, 8_247_963_556n);
  assert.equal(quote.maximumIn, quote.amountIn);
  assert.equal(quote.unspentQuote, 0n);
  assert.equal(quote.token2022TransferFee, "not-applied");

  // the event agrees field by field
  assert.equal(quote.grossQuote, sellEvent.quoteAmountOut);
  assert.equal(quote.fees.lp.amount, sellEvent.lpFee);
  assert.equal(quote.fees.protocol.amount, sellEvent.protocolFee);
  assert.equal(quote.fees.coinCreator.amount, sellEvent.coinCreatorFee);
  assert.equal(quote.amountOut, sellEvent.userQuoteAmountOut);
});

test("quotes the recorded buy both exact-in and exact-out", async (t) => {
  const reserves = reservesBefore(buyEvent);
  const rates = ratesOf(buyEvent);

  await t.test("exact-in spends the recorded payment to the lamport", () => {
    const quote = quotePumpswapBuyExactIn(request(37_575_185_568n, 50, rates, reserves));
    assert.equal(quote.side, "buy");
    assert.equal(quote.kind, "exact-in");
    assert.equal(quote.amountIn, 37_575_185_568n);
    assert.equal(quote.grossQuote, 37_575_185_568n);
    assert.equal(quote.netQuote, 37_462_797_176n);
    assert.deepEqual(quote.fees, {
      lp: { bps: 25, amount: 93_656_993n },
      protocol: { bps: 5, amount: 18_731_399n },
      coinCreator: { bps: 0, amount: 0n },
      bark: ZERO_LINE,
      total: 112_388_392n,
      chargedOn: "net-quote",
    });
    assert.equal(quote.amountOut, 19_063_707n);
    assert.equal(quote.unspentQuote, 0n);
    // floor(19,063,707 x 9,950 / 10,000)
    assert.equal(quote.minimumOut, 18_968_388n);
    assert.equal(quote.maximumIn, 37_575_185_568n);

    assert.equal(quote.netQuote, buyEvent.userQuoteAmountIn);
    assert.equal(quote.fees.lp.amount, buyEvent.lpFee);
    assert.equal(quote.fees.protocol.amount, buyEvent.protocolFee);
    assert.equal(quote.amountOut, buyEvent.baseAmountOut);
  });

  await t.test("exact-out prices the recorded base amount from the smallest net", () => {
    const quote = quotePumpswapBuyExactOut(request(19_063_707n, 100, rates, reserves));
    assert.equal(quote.side, "buy");
    assert.equal(quote.kind, "exact-out");
    assert.equal(quote.amountOut, 19_063_707n);
    // net = ceil(19,063,707 x effectiveQuote / (base - 19,063,707))
    assert.equal(quote.netQuote, 37_462_796_867n);
    assert.deepEqual(quote.fees, {
      lp: { bps: 25, amount: 93_656_993n },
      protocol: { bps: 5, amount: 18_731_399n },
      coinCreator: { bps: 0, amount: 0n },
      bark: ZERO_LINE,
      total: 112_388_392n,
      chargedOn: "net-quote",
    });
    assert.equal(quote.amountIn, 37_575_185_259n);
    assert.equal(quote.grossQuote, quote.amountIn);
    assert.equal(quote.minimumOut, 19_063_707n);
    // floor(37,575,185,259 x 10,100 / 10,000)
    assert.equal(quote.maximumIn, 37_950_937_111n);
    assert.equal(quote.unspentQuote, 0n);
    // 309 lamports below what the recorded exact-in buy paid for the same amount
    assert.equal(buyEvent.quoteAmountIn - quote.amountIn, 309n);
  });
});

test("hand vectors on a small pool at 1% fees", async (t) => {
  await t.test("sell 10,000 base", () => {
    // gross floor(10,000 x 1,000,000 / 1,010,000) = 9,900; fees ceil 19.8, 4.95, 74.25
    const quote = quotePumpswapSellExactIn(request(10_000n, 100));
    assert.deepEqual(summary(quote), {
      amountIn: 10_000n, amountOut: 9_800n, grossQuote: 9_900n, netQuote: 9_800n,
      lp: 20n, protocol: 5n, coinCreator: 75n, total: 100n, unspentQuote: 0n,
      minimumOut: 9_702n, maximumIn: 10_000n,
    });
  });

  await t.test("buy exact-in with 10,100 quote", () => {
    // net 10,000 carries fees of exactly 100; base out floor(1,000,000 x 10,000 / 1,010,000) = 9,900
    const quote = quotePumpswapBuyExactIn(request(10_100n, 50));
    assert.deepEqual(summary(quote), {
      amountIn: 10_100n, amountOut: 9_900n, grossQuote: 10_100n, netQuote: 10_000n,
      lp: 20n, protocol: 5n, coinCreator: 75n, total: 100n, unspentQuote: 0n,
      minimumOut: 9_850n, maximumIn: 10_100n,
    });
  });

  await t.test("buy exact-out of 9,900 base", () => {
    // net ceil(9,900 x 1,000,000 / 990,100) = 9,999; fees ceil 19.998, 4.9995, 74.9925
    const quote = quotePumpswapBuyExactOut(request(9_900n, 100));
    assert.deepEqual(summary(quote), {
      amountIn: 10_099n, amountOut: 9_900n, grossQuote: 10_099n, netQuote: 9_999n,
      lp: 20n, protocol: 5n, coinCreator: 75n, total: 100n, unspentQuote: 0n,
      minimumOut: 9_900n, maximumIn: 10_199n,
    });
    // the exact-in quote one lamport cheaper falls short of the amount
    assert.ok(quotePumpswapBuyExactIn(request(10_098n)).amountOut < 9_900n);
  });

  await t.test("an offer the fee ceilings cannot use is left unspent", () => {
    // Up to a net of 133 each fee is one unit, so a net n costs n + 3. Net 134
    // pays a 2-unit creator fee and costs 138: no net costs exactly 137.
    const exact = quotePumpswapBuyExactIn(request(136n));
    assert.equal(exact.netQuote, 133n);
    assert.equal(exact.unspentQuote, 0n);
    const loose = quotePumpswapBuyExactIn(request(137n, 100));
    assert.deepEqual(summary(loose), {
      amountIn: 136n, amountOut: 132n, grossQuote: 136n, netQuote: 133n,
      lp: 1n, protocol: 1n, coinCreator: 1n, total: 3n, unspentQuote: 1n,
      // floor(132 x 9,900 / 10,000) = floor(130.68); the bound on the input is the whole offer
      minimumOut: 130n, maximumIn: 137n,
    });
  });
});

test("a zero-fee pool shows every fee line as 0", () => {
  const sell = quotePumpswapSellExactIn(request(10_000n, 0, ZERO_FEES));
  const buyIn = quotePumpswapBuyExactIn(request(10_000n, 0, ZERO_FEES));
  const buyOut = quotePumpswapBuyExactOut(request(9_900n, 0, ZERO_FEES));
  for (const quote of [sell, buyIn, buyOut]) {
    assert.deepEqual(
      [quote.fees.lp, quote.fees.protocol, quote.fees.coinCreator, quote.fees.bark, quote.fees.total],
      [ZERO_LINE, ZERO_LINE, ZERO_LINE, ZERO_LINE, 0n],
    );
    assert.equal(quote.netQuote, quote.grossQuote);
  }
  // sell: floor(10,000 x 1,000,000 / 1,010,000) = 9,900, all of it paid out
  assert.equal(sell.amountOut, 9_900n);
  // buy exact-in: floor(1,000,000 x 10,000 / 1,010,000) = 9,900
  assert.equal(buyIn.amountOut, 9_900n);
  // buy exact-out: the net 9,999 alone
  assert.equal(buyOut.amountIn, 9_999n);
});

test("slippage bounds hold at both ends of the range", async (t) => {
  await t.test("0 bps bounds sit on the quote itself", () => {
    const sell = quotePumpswapSellExactIn(request(10_000n, 0));
    assert.equal(sell.minimumOut, sell.amountOut);
    const exactOut = quotePumpswapBuyExactOut(request(9_900n, 0));
    assert.equal(exactOut.maximumIn, exactOut.amountIn);
  });

  await t.test("10,000 bps accepts any output and up to twice the input", () => {
    assert.equal(quotePumpswapSellExactIn(request(10_000n, 10_000)).minimumOut, 0n);
    assert.equal(quotePumpswapBuyExactIn(request(10_100n, 10_000)).minimumOut, 0n);
    assert.equal(quotePumpswapBuyExactOut(request(9_900n, 10_000)).maximumIn, 20_198n);
  });

  await t.test("bounds round in the pool's favour by under one unit", () => {
    // 9,800 x 9,999 / 10,000 = 9,799.02 and 10,099 x 10,001 / 10,000 = 10,100.0099
    assert.equal(quotePumpswapSellExactIn(request(10_000n, 1)).minimumOut, 9_799n);
    assert.equal(quotePumpswapBuyExactOut(request(9_900n, 1)).maximumIn, 10_100n);
  });

  await t.test("anything outside 0..10,000 whole bps is refused", () => {
    for (const slippageBps of [-1, 10_001, 0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      refusedWith("invalid-slippage", () => quotePumpswapSellExactIn(request(10_000n, slippageBps)));
      refusedWith("invalid-slippage", () => quotePumpswapBuyExactOut(request(9_900n, slippageBps)));
    }
  });
});

test("refuses what it cannot quote honestly", async (t) => {
  await t.test("unknown fee rates are refused, never priced at 0", () => {
    refusedWith("unknown-fee-config", () => quotePumpswapBuyExactIn(request(10_100n, 0, null)));
    refusedWith("unknown-fee-config", () => quotePumpswapSellExactIn(request(10_000n, 0, null)));
    refusedWith("unknown-fee-config", () => quotePumpswapBuyExactOut(request(9_900n, 0, null)));
    for (const bad of [-1, 10_001, 2.5, Number.NaN]) {
      refusedWith("unknown-fee-config", () => quotePumpswapSellExactIn(request(10_000n, 0, { ...ONE_PERCENT, lpFeeBps: bad })));
      refusedWith("unknown-fee-config", () => quotePumpswapSellExactIn(request(10_000n, 0, { ...ONE_PERCENT, protocolFeeBps: bad })));
      refusedWith("unknown-fee-config", () => quotePumpswapSellExactIn(request(10_000n, 0, { ...ONE_PERCENT, coinCreatorFeeBps: bad })));
    }
    // the top of the range is a rate, not a refusal
    assert.equal(quotePumpswapBuyExactIn(request(20_000n, 0, { ...ZERO_FEES, lpFeeBps: 10_000 })).netQuote, 10_000n);
  });

  await t.test("amounts must be positive bigints within u64", () => {
    refusedWith("zero-amount", () => quotePumpswapBuyExactIn(request(0n)));
    refusedWith("zero-amount", () => quotePumpswapBuyExactOut(request(0n)));
    refusedWith("zero-amount", () => quotePumpswapSellExactIn(request(0n)));
    refusedWith("invalid-amount", () => quotePumpswapSellExactIn(request(-1n)));
    refusedWith("invalid-amount", () => quotePumpswapSellExactIn(request(10 as unknown as bigint)));
    refusedWith("overflow", () => quotePumpswapBuyExactIn(request(2n ** 64n)));
    // u64::MAX itself is an amount
    assert.equal(quotePumpswapBuyExactIn(request(2n ** 64n - 1n)).amountIn > 0n, true);
  });

  await t.test("reserves must be bigints with real depth", () => {
    refusedWith("invalid-amount", () => quotePumpswapSellExactIn(request(10n, 0, ONE_PERCENT, { ...SMALL_POOL, base: -1n })));
    refusedWith("invalid-amount", () => quotePumpswapSellExactIn(request(10n, 0, ONE_PERCENT, { ...SMALL_POOL, quote: -1n })));
    refusedWith("invalid-amount",
      () => quotePumpswapSellExactIn(request(10n, 0, ONE_PERCENT, { ...SMALL_POOL, virtualQuote: 0 as unknown as bigint })));
    refusedWith("no-depth", () => quotePumpswapBuyExactIn(request(10n, 0, ONE_PERCENT, { ...SMALL_POOL, base: 0n })));
    // a signed virtual reserve that cancels the real one leaves no effective depth
    refusedWith("no-depth", () => quotePumpswapBuyExactOut(request(10n, 0, ONE_PERCENT, { base: 100n, quote: 5n, virtualQuote: -5n })));
    refusedWith("no-depth", () => quotePumpswapSellExactIn(request(10n, 0, ONE_PERCENT, { base: 100n, quote: 5n, virtualQuote: -6n })));
  });

  await t.test("a buy of the whole base reserve is refused", () => {
    refusedWith("exceeds-reserve", () => quotePumpswapBuyExactOut(request(1_000_000n)));
    refusedWith("exceeds-reserve", () => quotePumpswapBuyExactOut(request(1_000_001n)));
    // one unit less is priced: net 999,999 x 1,000,000 / 1
    assert.equal(quotePumpswapBuyExactOut(request(999_999n, 0, ZERO_FEES)).amountIn, 999_999_000_000n);
  });

  await t.test("a sell paying out beyond the real quote reserve is refused", () => {
    // effective depth 1,010 but only 10 real quote: gross floor(1,000 x 1,010 / 2,000) = 505
    refusedWith("exceeds-reserve", () => quotePumpswapSellExactIn(request(1_000n, 0, ZERO_FEES, { base: 1_000n, quote: 10n, virtualQuote: 1_000n })));
    // gross floor(10 x 1,010 / 1,010) = 10 is exactly the real reserve and is paid
    assert.equal(quotePumpswapSellExactIn(request(10n, 0, ZERO_FEES, { base: 1_000n, quote: 10n, virtualQuote: 1_000n })).amountOut, 10n);
  });

  await t.test("an exact-in trade that would receive nothing is refused", () => {
    // net floor(1 x 10,000 / 10,100) = 0: nothing reaches the curve
    refusedWith("zero-output", () => quotePumpswapBuyExactIn(request(1n)));
    // net 1 reaches the curve but floor(1,000,000 x 1 / 1,000,001) = 0
    refusedWith("zero-output", () => quotePumpswapBuyExactIn(request(4n)));
    // gross floor(1 x 1,000,000 / 1,000,001) = 0
    refusedWith("zero-output", () => quotePumpswapSellExactIn(request(1n)));
    // gross 2 but three one-unit fee ceilings: math.ts would report a net of -1
    refusedWith("zero-output", () => quotePumpswapSellExactIn(request(3n)));
    // gross 3 pays exactly the three ceilings: nothing left for the seller
    refusedWith("zero-output", () => quotePumpswapSellExactIn(request(4n)));
    // gross 4 leaves the seller 1
    assert.equal(quotePumpswapSellExactIn(request(5n)).amountOut, 1n);
  });

  await t.test("an exact-out bound above u64 is refused", () => {
    const deep: PoolReserves = { base: 10n, quote: 2n ** 63n, virtualQuote: 0n };
    // net ceil(9 x 2^63 / 1) is above u64
    refusedWith("overflow", () => quotePumpswapBuyExactOut(request(9n, 0, ZERO_FEES, deep)));
    // net ceil(1 x 2^63 / 9) fits, and so does its 10,000 bps bound
    const cost = quotePumpswapBuyExactOut(request(1n, 10_000, ZERO_FEES, deep));
    assert.equal(cost.amountIn, 1_024_819_115_206_086_201n);
    assert.equal(cost.maximumIn, 2_049_638_230_412_172_402n);
    // net ceil(5 x 2^63 / 5) = 2^63 fits, but at 10,000 bps its bound is 2^64
    assert.equal(quotePumpswapBuyExactOut(request(5n, 0, ZERO_FEES, deep)).maximumIn, 2n ** 63n);
    refusedWith("overflow", () => quotePumpswapBuyExactOut(request(5n, 10_000, ZERO_FEES, deep)));
    assert.equal(quotePumpswapBuyExactOut(request(5n, 9_999, ZERO_FEES, deep)).maximumIn, 2n ** 64n - 922_337_203_685_478n);
  });
});

test("itemised parts add up on every mode and size", () => {
  const configs = [ONE_PERCENT, ratesOf(buyEvent), ZERO_FEES, { lpFeeBps: 30, protocolFeeBps: 7, coinCreatorFeeBps: 33 }];
  const pools = [SMALL_POOL, reservesBefore(buyEvent), reservesBefore(sellEvent)];
  const sizes = [5n, 99n, 10_007n, 123_456_789n, 10n ** 10n];
  let priced = 0;
  for (const rates of configs) {
    for (const reserves of pools) {
      for (const amount of sizes) {
        const label = "rates " + JSON.stringify(rates) + " amount " + amount.toString();
        const quotes: PumpswapQuote[] = [];
        for (const quoteMode of [quotePumpswapBuyExactIn, quotePumpswapBuyExactOut, quotePumpswapSellExactIn]) {
          try {
            quotes.push(quoteMode(request(amount, 75, rates, reserves)));
          } catch (error) {
            assert.ok(error instanceof PumpswapQuoteError, label + ": only typed refusals");
          }
        }
        for (const quote of quotes) {
          priced += 1;
          const { lp, protocol, coinCreator, bark, total } = quote.fees;
          assert.equal(lp.amount + protocol.amount + coinCreator.amount + bark.amount, total, label);
          assert.equal(quote.netQuote + total, quote.grossQuote, label);
          assert.deepEqual([lp.bps, protocol.bps, coinCreator.bps, bark.bps],
            [rates.lpFeeBps, rates.protocolFeeBps, rates.coinCreatorFeeBps, 0], label);
          assert.ok(quote.minimumOut <= quote.amountOut && quote.maximumIn >= quote.amountIn, label);
          if (quote.side === "buy") {
            assert.equal(quote.grossQuote, quote.amountIn, label);
            // a buy's fees are on the net, each rounded up
            assert.equal(lp.amount, (quote.netQuote * BigInt(lp.bps) + 9_999n) / 10_000n, label);
          } else {
            assert.equal(quote.netQuote, quote.amountOut, label);
            assert.equal(lp.amount, (quote.grossQuote * BigInt(lp.bps) + 9_999n) / 10_000n, label);
          }
          if (quote.kind === "exact-out") {
            // the exact-out price buys the amount through math.ts, and one unit less does not
            assert.ok(quoteBuy(reserves, quote.amountIn, rates).baseOut >= amount, label);
            assert.ok(quoteBuy(reserves, quote.amountIn - 1n, rates).baseOut < amount, label);
            assert.equal(quote.unspentQuote, 0n, label);
          }
        }
      }
    }
  }
  // 156 of the 180 cases price. The 24 refusals: exact-out buys of 123,456,789
  // and 10^10 base from the 1,000,000-base pool, and trades of 5 and 99 units
  // whose output floors to 0 (buys on the recorded buy pool, sells on the
  // recorded sell pool).
  assert.equal(priced, 156);
});

function summary(quote: PumpswapQuote) {
  return {
    amountIn: quote.amountIn,
    amountOut: quote.amountOut,
    grossQuote: quote.grossQuote,
    netQuote: quote.netQuote,
    lp: quote.fees.lp.amount,
    protocol: quote.fees.protocol.amount,
    coinCreator: quote.fees.coinCreator.amount,
    total: quote.fees.total,
    unspentQuote: quote.unspentQuote,
    minimumOut: quote.minimumOut,
    maximumIn: quote.maximumIn,
  };
}
