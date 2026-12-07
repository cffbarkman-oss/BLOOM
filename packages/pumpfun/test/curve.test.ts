import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_CURVE_PARAMS,
  completionQuoteReserves,
  feeBreakdown,
  graduationProgress,
  initialCurveState,
  invariant,
  marketCapQuote,
  maximumIn,
  minimumOut,
  quoteBuy,
  quoteBuyForTokens,
  quoteBuyWithBudget,
  quoteSell,
  splitBudget,
  spotPrice,
  totalCostForTokens,
  type CurveState,
} from "../src/curve.js";

const SOL = 1_000_000_000n;

test("apply Block 0 tax to reference quotes (Q01)", { todo: "TODO(frontier: F11)" }, () => {});

/**
 * Golden values from the launch captured on 2026-11-08: a creator bought
 * 8,741,264,595,445 base units on a brand-new curve and 246,404,309 lamports
 * entered it. The buy named the token amount and the program derived the
 * quote, so the exact-output function is the one that reproduces both numbers.
 */
const LAUNCH_BUY = {
  quoteIntoCurve: 246_404_309n,
  tokensOut: 8_741_264_595_445n,
  postVirtualQuote: 30_246_404_309n,
  fee: 2_340_841n,
  creatorFee: 739_213n,
};

test("a fresh curve starts at the observed launch parameters", () => {
  const state = initialCurveState();
  assert.equal(state.virtualQuoteReserves, 30n * SOL);
  assert.equal(state.virtualTokenReserves, 1_073_000_000_000_000n);
  assert.equal(state.realTokenReserves, 793_100_000_000_000n);
  assert.equal(state.realQuoteReserves, 0n);
  assert.equal(state.complete, false);
});

test("reproduces the real on-chain launch buy exactly", () => {
  const state = initialCurveState();
  // Exact output: the captured token amount costs exactly the captured quote.
  assert.equal(quoteBuyForTokens(state, LAUNCH_BUY.tokensOut), LAUNCH_BUY.quoteIntoCurve);
  assert.equal(
    totalCostForTokens(state, LAUNCH_BUY.tokensOut),
    LAUNCH_BUY.quoteIntoCurve + LAUNCH_BUY.fee + LAUNCH_BUY.creatorFee,
  );

  const quote = quoteBuy(state, LAUNCH_BUY.quoteIntoCurve);
  assert.equal(quote.state.virtualQuoteReserves, LAUNCH_BUY.postVirtualQuote);
  assert.equal(quote.state.realQuoteReserves, LAUNCH_BUY.quoteIntoCurve);
  assert.equal(quote.fees.protocol, LAUNCH_BUY.fee);
  assert.equal(quote.fees.creator, LAUNCH_BUY.creatorFee);
  assert.equal(quote.totalCost, LAUNCH_BUY.quoteIntoCurve + LAUNCH_BUY.fee + LAUNCH_BUY.creatorFee);
  assert.equal(quote.unspent, 0n);
  assert.equal(quote.completesCurve, false);

  // Exact input with the same lamports buys floor(in x vT / (vQ + in)), which
  // is 14,257 base units more than the event. That is not drift: one lamport
  // is worth about 35,766 base units here, the exact-output price rounds up to
  // a whole lamport, and the last lamport is only partly used by the request.
  assert.equal(quote.tokensOut, 8_741_264_609_702n);
  assert.equal(
    quote.tokensOut,
    (LAUNCH_BUY.quoteIntoCurve * 1_073_000_000_000_000n) / LAUNCH_BUY.postVirtualQuote,
  );
  // One lamport less no longer reaches the captured amount.
  assert.ok(quoteBuy(state, LAUNCH_BUY.quoteIntoCurve - 1n).tokensOut < LAUNCH_BUY.tokensOut);
});

test("reproduces a real on-chain sell from its pre-trade state", () => {
  // Reconstructed from the captured sell: post reserves minus the traded token
  // amount, and the pre-trade quote reserve implied by the constant product.
  const preTrade: CurveState = {
    virtualTokenReserves: 777_401_209_009_339n,
    virtualQuoteReserves: 41_407_191_130n,
    realTokenReserves: 497_501_209_009_339n,
    realQuoteReserves: 11_407_191_130n,
    tokenTotalSupply: 1_000_000_000_000_000n,
    complete: false,
  };
  const quote = quoteSell(preTrade, 30_428_421_475_159n);

  // Exact: the proceeds are floor(in x vQ / (vT + in)), to the lamport.
  assert.equal(quote.state.virtualTokenReserves, 807_829_630_484_498n);
  assert.equal(quote.grossQuote, 1_559_679_685n);
  assert.equal(quote.state.virtualQuoteReserves, 39_847_511_445n);
  assert.equal(quote.fees.total, 19_495_998n);
  assert.equal(quote.netQuote, 1_559_679_685n - 19_495_998n);
  // reserves move by gross, so virtual minus real stays exactly 30 SOL
  assert.equal(
    quote.state.virtualQuoteReserves - quote.state.realQuoteReserves,
    30_000_000_000n,
  );
});

test("fees round up, matching on-chain arithmetic", () => {
  const fees = feeBreakdown(1_559_679_685n, DEFAULT_CURVE_PARAMS);
  assert.equal(fees.protocol, 14_816_958n);
  assert.equal(fees.creator, 4_679_040n);
  assert.equal(fees.total, 19_495_998n);
});

test("spot price matches 30 SOL over the virtual token supply", () => {
  const price = spotPrice(initialCurveState());
  assert.ok(Math.abs(price - 30 / 1.073e9) < 1e-20, "unexpected spot price: " + price);
});

test("rounding leaves the remainder in the curve, so the constant product never shrinks", () => {
  const state = initialCurveState();
  const buy = quoteBuy(state, SOL);
  assert.equal(buy.tokensOut, (SOL * state.virtualTokenReserves) / (state.virtualQuoteReserves + SOL));
  assert.ok(invariant(buy.state) >= invariant(state), "a buy must not shrink k");
  assert.ok(invariant(buy.state) - invariant(state) < buy.state.virtualQuoteReserves);
  assert.ok(buy.priceAfter > buy.priceBefore);

  const sell = quoteSell(buy.state, 123_456_789_012n);
  assert.ok(invariant(sell.state) >= invariant(buy.state), "a sell must not shrink k");
  assert.ok(invariant(sell.state) - invariant(buy.state) < sell.state.virtualTokenReserves);
  assert.ok(sell.priceAfter < sell.priceBefore);
});

test("buying then selling the same tokens never returns the input", () => {
  const state = initialCurveState();
  const buy = quoteBuy(state, 5n * SOL);
  const sell = quoteSell(buy.state, buy.tokensOut);
  // both legs round against the trader: gross comes back at most, never above
  assert.ok(sell.grossQuote <= 5n * SOL, "gross round trip must not be profitable");
  assert.ok(sell.grossQuote >= 5n * SOL - 1n, "rounding costs at most one unit: " + sell.grossQuote);
  // net is strictly worse once fees are paid on both sides
  assert.ok(sell.netQuote < 5n * SOL, "fees must make the round trip a loss");
  assert.ok(sell.netQuote > 4n * SOL, "round trip should not lose everything");
});

test("a budget is split into curve amount plus fees without overspending", () => {
  const budget = 1n * SOL;
  const split = splitBudget(budget, DEFAULT_CURVE_PARAMS);
  assert.equal(split.quoteIntoCurve + split.fees.total <= budget, true);
  assert.equal(budget - (split.quoteIntoCurve + split.fees.total) < 10n, true);

  const quote = quoteBuyWithBudget(initialCurveState(), budget);
  assert.equal(quote.totalCost <= budget, true);
  assert.equal(quote.totalCost + quote.unspent, budget);
  assert.equal(quote.quoteIntoCurve, split.quoteIntoCurve);
  assert.deepEqual(quote.fees, split.fees);
  assert.ok(quote.tokensOut > 0n);
});

test("quoteBuyForTokens inverts quoteBuy", () => {
  const state = initialCurveState();
  const target = 1_000_000_000_000n;
  const required = quoteBuyForTokens(state, target);
  assert.ok(quoteBuy(state, required).tokensOut >= target);
  // the price is minimal: one unit less buys strictly less than the target
  assert.ok(quoteBuy(state, required - 1n).tokensOut < target);
  assert.equal(
    totalCostForTokens(state, target),
    required + feeBreakdown(required, DEFAULT_CURVE_PARAMS).total,
  );
});

/**
 * CLAUDE-decoders-002. The curve holds 793,100,000,000,000 real base units and
 * taking all of them from a fresh curve costs
 * floor(793.1e12 x 30e9 / 279.9e12) + 1 = 85,005,359,057 lamports.
 */
const FINAL_BUY_COST = 85_005_359_057n;

test("completion threshold is derived and lands on the familiar 85 SOL", async (t) => {
  const threshold = completionQuoteReserves();
  assert.equal(threshold, 85_005_359_056n);
  const state = { ...initialCurveState(), realQuoteReserves: threshold };
  assert.equal(graduationProgress(state), 1);

  await t.test("a buy larger than the curve is capped at the real token reserves", () => {
    const state = initialCurveState();
    const quote = quoteBuy(state, 100n * SOL);

    assert.equal(quote.tokensOut, state.realTokenReserves);
    assert.equal(quote.quoteIntoCurve, FINAL_BUY_COST);
    assert.equal(quote.unspent, 100n * SOL - FINAL_BUY_COST);
    // fees are charged on what entered the curve, not on what was offered
    assert.deepEqual(quote.fees, feeBreakdown(FINAL_BUY_COST, DEFAULT_CURVE_PARAMS));
    assert.equal(quote.totalCost, FINAL_BUY_COST + quote.fees.total);

    assert.equal(quote.completesCurve, true);
    assert.equal(quote.state.complete, true);
    assert.equal(quote.state.realTokenReserves, 0n);
    assert.equal(quote.state.realQuoteReserves, FINAL_BUY_COST);
    assert.equal(quote.state.virtualTokenReserves, state.virtualTokenReserves - state.realTokenReserves);
    assert.equal(quote.state.virtualQuoteReserves, state.virtualQuoteReserves + FINAL_BUY_COST);
    assert.equal(graduationProgress(quote.state), 1);
  });

  await t.test("a budget larger than the curve is capped the same way and reports the rest", () => {
    const state = initialCurveState();
    const budget = 100n * SOL;
    const quote = quoteBuyWithBudget(state, budget);

    assert.equal(quote.tokensOut, state.realTokenReserves);
    assert.equal(quote.quoteIntoCurve, FINAL_BUY_COST);
    assert.equal(quote.totalCost, FINAL_BUY_COST + feeBreakdown(FINAL_BUY_COST, DEFAULT_CURVE_PARAMS).total);
    assert.equal(quote.totalCost + quote.unspent, budget);
    assert.ok(quote.unspent > 13n * SOL);
    assert.equal(quote.state.complete, true);
  });

  await t.test("the final curve trade lands exactly on empty real reserves", () => {
    const state = initialCurveState();
    assert.equal(quoteBuyForTokens(state, state.realTokenReserves), FINAL_BUY_COST);

    const last = quoteBuy(state, FINAL_BUY_COST);
    assert.equal(last.tokensOut, state.realTokenReserves);
    assert.equal(last.unspent, 0n);
    assert.equal(last.completesCurve, true);

    // one lamport short leaves tokens on the curve and the curve open
    const short = quoteBuy(state, FINAL_BUY_COST - 1n);
    assert.ok(short.tokensOut < state.realTokenReserves);
    assert.equal(short.unspent, 0n);
    assert.equal(short.completesCurve, false);
    assert.equal(short.state.complete, false);
    assert.equal(short.state.realTokenReserves, state.realTokenReserves - short.tokensOut);

    // the remainder is then a second, capped final trade
    const rest = quoteBuy(short.state, SOL);
    assert.equal(rest.tokensOut, short.state.realTokenReserves);
    assert.equal(rest.state.realTokenReserves, 0n);
    assert.equal(rest.state.complete, true);
    assert.ok(rest.unspent > 0n);
  });

  await t.test("a completed curve refuses every buy quote", () => {
    const done = quoteBuy(initialCurveState(), 100n * SOL).state;
    for (const state of [
      done,
      // the flag alone is enough, whatever the reserves say
      { ...initialCurveState(), complete: true },
      // and so are empty real reserves, whatever the flag says
      { ...done, complete: false },
    ]) {
      assert.throws(() => quoteBuy(state, SOL), RangeError);
      assert.throws(() => quoteBuy(state, 0n), RangeError);
      assert.throws(() => quoteBuyWithBudget(state, SOL), RangeError);
      assert.throws(() => quoteBuyForTokens(state, 1n), RangeError);
      assert.throws(() => totalCostForTokens(state, 1n), RangeError);
    }
  });

  await t.test("an exact-output buy cannot ask for more than the real reserves", () => {
    const state = initialCurveState();
    assert.throws(() => quoteBuyForTokens(state, state.realTokenReserves + 1n), RangeError);
    assert.throws(() => totalCostForTokens(state, state.realTokenReserves + 1n), RangeError);
    // above the real reserve but below the virtual one: priced before, refused now
    assert.throws(() => quoteBuyForTokens(state, 900_000_000_000_000n), RangeError);
    assert.throws(() => quoteBuyForTokens(state, -5n), RangeError);
  });

  await t.test("reserves the formula cannot price are refused rather than quoted", () => {
    const state = initialCurveState();
    assert.throws(
      () => quoteBuy({ ...state, realTokenReserves: state.virtualTokenReserves }, 100n * SOL),
      RangeError,
    );
    assert.throws(() => quoteBuy({ ...state, virtualQuoteReserves: 0n }, SOL), RangeError);
  });
});

test("market cap uses virtual reserves, not deposits", () => {
  const state = initialCurveState();
  assert.equal(
    marketCapQuote(state),
    (30n * SOL * 1_000_000_000_000_000n) / 1_073_000_000_000_000n,
  );
});

test("slippage helpers bound the trade", () => {
  assert.equal(minimumOut(1_000_000n, 100), 990_000n);
  assert.equal(maximumIn(1_000_000n, 100), 1_010_000n);
  assert.throws(() => minimumOut(1n, -1), RangeError);
});
