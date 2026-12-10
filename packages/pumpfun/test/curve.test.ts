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

/** A 0% configuration must quote exactly on every path (owner H17, 7 Dec 2026; F1 B, 8 Dec 2026). */
const ZERO_FEES = { ...DEFAULT_CURVE_PARAMS, protocolFeeBps: 0, creatorFeeBps: 0 };

/** Synthetic: reserves small enough that every remainder is visible. */
const SMALL_CURVE: CurveState = {
  virtualTokenReserves: 1_000n,
  virtualQuoteReserves: 1_000n,
  realTokenReserves: 800n,
  realQuoteReserves: 500n,
  tokenTotalSupply: 1_000n,
  complete: false,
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

test("fees round up, matching on-chain arithmetic", async (t) => {
  const fees = feeBreakdown(1_559_679_685n, DEFAULT_CURVE_PARAMS);
  assert.equal(fees.protocol, 14_816_958n);
  assert.equal(fees.creator, 4_679_040n);
  assert.equal(fees.total, 19_495_998n);
  // a ceiling adds nothing to an exact product (10,000 at 95 + 30 bps) and a
  // whole unit to any remainder, however small (1 lamport)
  assert.deepEqual(feeBreakdown(10_000n, DEFAULT_CURVE_PARAMS), { total: 125n, protocol: 95n, creator: 30n });
  assert.deepEqual(feeBreakdown(1n, DEFAULT_CURVE_PARAMS), { total: 2n, protocol: 1n, creator: 1n });

  await t.test("a zero-fee configuration charges nothing on any quote path", () => {
    const none = { total: 0n, protocol: 0n, creator: 0n };
    for (const amount of [0n, 1n, 1_559_679_685n, 10n ** 30n]) {
      assert.deepEqual(feeBreakdown(amount, ZERO_FEES), none);
    }
    const state = initialCurveState();

    // buy: the curve amount is the whole cost, and the curve moves exactly as
    // it does when the fees are charged on top
    const buy = quoteBuy(state, SOL, ZERO_FEES);
    assert.deepEqual(buy.fees, none);
    assert.equal(buy.totalCost, SOL);
    assert.deepEqual(buy.state, quoteBuy(state, SOL).state);
    // the smallest buy costs 1 lamport, where 95 + 30 bps adds two 1-lamport ceilings
    assert.equal(quoteBuy(state, 1n, ZERO_FEES).totalCost, 1n);
    assert.equal(quoteBuy(state, 1n).totalCost, 3n);

    // budget: nothing is set aside for fees
    assert.deepEqual(splitBudget(SOL, ZERO_FEES), { quoteIntoCurve: SOL, fees: none });
    const budget = quoteBuyWithBudget(state, SOL, ZERO_FEES);
    assert.equal(budget.totalCost, SOL);
    assert.equal(budget.unspent, 0n);
    assert.deepEqual(budget.state, buy.state);

    // exact output: the captured launch amount costs exactly its curve amount
    assert.equal(totalCostForTokens(state, LAUNCH_BUY.tokensOut, ZERO_FEES), LAUNCH_BUY.quoteIntoCurve);

    // sell: the seller receives the whole gross, and the curve moves exactly as
    // it does when the fees come out of the proceeds
    const sell = quoteSell(buy.state, buy.tokensOut, ZERO_FEES);
    assert.deepEqual(sell.fees, none);
    assert.equal(sell.netQuote, sell.grossQuote);
    assert.deepEqual(sell.state, quoteSell(buy.state, buy.tokensOut).state);
    // so the round trip loses only the two floors: 1 lamport here
    assert.equal(sell.netQuote, SOL - 1n);
  });
});

test("spot price matches 30 SOL over the virtual token supply", () => {
  const price = spotPrice(initialCurveState());
  assert.ok(Math.abs(price - 30 / 1.073e9) < 1e-20, "unexpected spot price: " + price);
});

test("rounding leaves the remainder in the curve, so the constant product never shrinks", async (t) => {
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

  await t.test("what the trader receives floors, on a synthetic curve with a visible remainder", () => {
    // 3 in prices 3 x 1,000 / 1,003 = 2.99 out on either side. Floor gives 2;
    // a ceiling or round-to-nearest gives 3. (The remainders in the captured
    // trades are below half a unit, so those goldens cannot tell floor from
    // round-to-nearest.)
    assert.equal(quoteBuy(SMALL_CURVE, 3n, ZERO_FEES).tokensOut, 2n);
    const out = quoteSell(SMALL_CURVE, 3n, ZERO_FEES);
    assert.equal(out.grossQuote, 2n);
    assert.equal(out.state.realQuoteReserves, SMALL_CURVE.realQuoteReserves - 2n);
  });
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

test("a budget is split into curve amount plus fees without overspending", async (t) => {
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

  await t.test("the split is the largest curve amount that fits, reached in a few steps, at any rates", () => {
    const rates: Array<[number, number]> = [
      [95, 30], [0, 0], [95, 0], [0, 30], [10_000, 0], [65_535, 65_535], [1_000_000, 1],
    ];
    for (const [protocolFeeBps, creatorFeeBps] of rates) {
      for (let small = 0n; small < 5_000n; small += 1n) {
        assertBudgetSplit(small, protocolFeeBps, creatorFeeBps);
      }
      for (const large of [SOL, 85_005_359_057n, 10n ** 18n, (1n << 64n) - 1n, 10n ** 30n]) {
        assertBudgetSplit(large, protocolFeeBps, creatorFeeBps);
      }
    }
  });

  await t.test("fractional rates are refused, negative rates are not", () => {
    assert.throws(() => splitBudget(10_000n, { protocolFeeBps: 0.5, creatorFeeBps: 0.5 }), RangeError);

    // characterization, not qualification: research-03 F4. splitBudget does
    // not check its rates either: a -1% rate returns a curve amount above the
    // budget with a negative fee, and quoteBuyWithBudget then puts more than
    // the budget into the curve. Refusing these rates changes quote behaviour,
    // so it is a separate item for Charlie.
    const rebate = splitBudget(10_000n, { protocolFeeBps: -100, creatorFeeBps: 0 });
    assert.equal(rebate.quoteIntoCurve, 10_100n);
    assert.equal(rebate.fees.protocol, -101n);
    const rebateParams = { ...DEFAULT_CURVE_PARAMS, protocolFeeBps: -100, creatorFeeBps: 0 };
    const over = quoteBuyWithBudget(initialCurveState(), 10_000n, rebateParams);
    assert.equal(over.quoteIntoCurve, 10_100n);
    assert.equal(over.totalCost, 9_999n);
    assert.equal(over.unspent, 1n);
  });
});

/**
 * research-03 F4, the budget-side twin of CLAUDE-decoders-006: the split never
 * overspends, charges its fees on the curve amount, takes the largest curve
 * amount that still fits, and settles in a few steps. Each fee evaluation reads
 * the protocol rate once (plus once for the estimate); the getter throws past 8
 * reads, so a walk down from the budget fails here instead of hanging.
 */
function assertBudgetSplit(budget: bigint, protocolFeeBps: number, creatorFeeBps: number): void {
  const label = "budget " + budget.toString() + " at " + protocolFeeBps + "/" + creatorFeeBps + " bps";
  let reads = 0;
  const counted = {
    get protocolFeeBps() {
      reads += 1;
      if (reads > 8) throw new Error(label + ": more than 8 fee evaluations");
      return protocolFeeBps;
    },
    creatorFeeBps,
  };
  const split = splitBudget(budget, counted);
  const params = { protocolFeeBps, creatorFeeBps };
  assert.ok(split.quoteIntoCurve >= 0n, label + ": negative curve amount");
  assert.deepEqual(split.fees, feeBreakdown(split.quoteIntoCurve, params), label + ": fees not on the curve amount");
  assert.ok(split.quoteIntoCurve + split.fees.total <= budget, label + ": overspends");
  const next = split.quoteIntoCurve + 1n;
  assert.ok(next + feeBreakdown(next, params).total > budget, label + ": not the largest curve amount that fits");
}

test("quoteBuyForTokens inverts quoteBuy", async (t) => {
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

  await t.test("the exact-output price adds a whole unit even when the division is exact", () => {
    // characterization, not qualification: research-03 F11. The price is
    // floor(tokens x vQ / (vT - tokens)) + 1, as the module header documents.
    // When the division leaves a remainder that is the ceiling (2 tokens:
    // 2 x 1,000 / 998 = 2.004, so 3), as in the captured launch buy and the
    // final buy below. On an exact division (500 tokens: 500 x 1,000 / 500 =
    // 1,000) it is one unit above the exact price, so one unit less already
    // buys the target and the "minimal" check above holds only for inexact
    // divisions. No capture in this repo shows which rule the program applies
    // to an exact division.
    assert.equal(quoteBuyForTokens(SMALL_CURVE, 2n, ZERO_FEES), 3n);
    assert.equal(quoteBuy(SMALL_CURVE, 3n, ZERO_FEES).tokensOut, 2n);
    assert.equal(quoteBuy(SMALL_CURVE, 2n, ZERO_FEES).tokensOut, 1n);
    assert.equal(quoteBuyForTokens(SMALL_CURVE, 500n, ZERO_FEES), 1_001n);
    assert.equal(quoteBuy(SMALL_CURVE, 1_000n, ZERO_FEES).tokensOut, 500n);
  });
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

  await t.test("a zero-fee final buy costs exactly the curve's remaining price", () => {
    const state = initialCurveState();
    const capped = quoteBuy(state, 100n * SOL, ZERO_FEES);
    assert.equal(capped.tokensOut, state.realTokenReserves);
    assert.equal(capped.totalCost, FINAL_BUY_COST);
    assert.equal(capped.unspent, 100n * SOL - FINAL_BUY_COST);
    assert.equal(capped.state.complete, true);

    const budget = quoteBuyWithBudget(state, 100n * SOL, ZERO_FEES);
    assert.equal(budget.totalCost, FINAL_BUY_COST);
    assert.equal(budget.unspent, 100n * SOL - FINAL_BUY_COST);
    assert.equal(graduationProgress(budget.state), 1);
  });

  await t.test("a sell is not capped at the curve's real quote reserves", () => {
    // characterization, not qualification: research-03 F3. Buys stop at the
    // real token reserves (above); sells have no matching cap. quoteSell
    // prices any token amount on the virtual reserves, and the real quote
    // reserve that pays the seller goes negative. graduationProgress then
    // clamps it to 0, which hides it. A cap changes quote behaviour, so it is
    // a separate item for Charlie.
    const fresh = initialCurveState();
    const intoEmpty = quoteSell(fresh, 1_000_000_000_000n);
    assert.equal(intoEmpty.grossQuote, 27_932_960n);
    assert.equal(intoEmpty.state.realQuoteReserves, -27_932_960n);
    // and the real token reserve rises above its starting value, by tokens that never left the curve
    assert.equal(intoEmpty.state.realTokenReserves, fresh.realTokenReserves + 1_000_000_000_000n);
    assert.equal(graduationProgress(intoEmpty.state), 0);

    // selling twice what a 1 SOL buy received asks for more than the curve holds
    const bought = quoteBuy(fresh, SOL);
    const oversold = quoteSell(bought.state, 2n * bought.tokensOut);
    assert.equal(oversold.grossQuote, 1_937_499_999n);
    assert.equal(oversold.state.realQuoteReserves, SOL - 1_937_499_999n);
  });

  await t.test("a completed curve still quotes sells", () => {
    // characterization, not qualification: research-03 F3. Every buy quote
    // refuses a completed curve (above); quoteSell does not read `complete`.
    // A completed curve graduates and its liquidity migrates to PumpSwap, so
    // this prices a trade the curve is not expected to fill (not checked
    // against a capture). The state it returns is still complete, with real
    // tokens back on it.
    const done = quoteBuy(initialCurveState(), 100n * SOL).state;
    const late = quoteSell(done, 1_000_000_000_000n);
    assert.equal(late.grossQuote, 409_417_440n);
    assert.equal(late.state.complete, true);
    assert.equal(late.state.realTokenReserves, 1_000_000_000_000n);
    assert.throws(() => quoteBuy(late.state, SOL), RangeError);
  });

  await t.test("a sell on reserves the formula cannot price is not refused", () => {
    // characterization, not qualification: research-03 F3. The buy side
    // refuses a curve without virtual quote depth (above). The sell side
    // prices it: no depth quotes 0, and negative depth quotes negative
    // proceeds with negative fees.
    const sellIn = 1_000_000_000_000n;
    const flat = quoteSell({ ...initialCurveState(), virtualQuoteReserves: 0n }, sellIn);
    assert.equal(flat.grossQuote, 0n);
    assert.equal(flat.netQuote, 0n);
    const negative = quoteSell({ ...initialCurveState(), virtualQuoteReserves: -1_000_000n }, sellIn);
    assert.equal(negative.grossQuote, -931n);
    assert.equal(negative.fees.total, -8n);
    assert.equal(negative.netQuote, -923n);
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
