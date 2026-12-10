import assert from "node:assert/strict";
import { test } from "node:test";
import { fromHex } from "@bark/solana";
import { decodeSwapEvent } from "../src/events.js";
import { DEFAULT_AMM_FEES, effectiveQuote, quoteBuy, quoteBuyForBase, quoteSell, spotPrice } from "../src/math.js";
import { AMM_CAPTURE } from "./fixtures.js";

const event = decodeSwapEvent(fromHex(AMM_CAPTURE.sellEventHex));
if (event === null || event.layout !== "sell") {
  throw new Error("fixture must be a sell event");
}

/** The event reports the pool's reserves BEFORE the swap. */
const preReserves = {
  base: event.poolBaseTokenReserves,
  quote: event.poolQuoteTokenReserves,
  virtualQuote: event.virtualQuoteReserves,
};

/** A 0% configuration must quote exactly on every path (owner H17, 7 Dec 2026; F1 B, 8 Dec 2026). */
const ZERO_FEES = { lpFeeBps: 0, protocolFeeBps: 0, coinCreatorFeeBps: 0 };

test("reproduces the captured sell to the lamport", async (t) => {
  const quote = quoteSell(preReserves, event.baseAmountIn);

  assert.equal(quote.reservesAfter.base, event.poolBaseTokenReserves + event.baseAmountIn);
  // Exact: gross is floor(baseIn x effectiveQuote / (base + baseIn)).
  assert.equal(quote.grossQuote, 8_415_430_628n);
  assert.equal(quote.grossQuote, event.quoteAmountOut);
  assert.equal(quote.fees.lp, event.lpFee);
  assert.equal(quote.fees.protocol, event.protocolFee);
  assert.equal(quote.fees.coinCreator, event.coinCreatorFee);
  assert.equal(quote.netQuote, event.userQuoteAmountOut);
  assert.equal(quote.reservesAfter.quote, event.poolQuoteTokenReserves - event.quoteAmountOut);
  assert.equal(quote.reservesAfter.virtualQuote, event.virtualQuoteReserves);

  await t.test("rounding leaves the remainder in the pool, so the product never shrinks", () => {
    const k = (r: { base: bigint; quote: bigint; virtualQuote: bigint }) => r.base * effectiveQuote(r);
    const sell = quoteSell(preReserves, event.baseAmountIn);
    assert.ok(k(sell.reservesAfter) >= k(preReserves));
    assert.ok(k(sell.reservesAfter) - k(preReserves) < sell.reservesAfter.base);

    const buy = quoteBuy(preReserves, 1_000_000_000n);
    assert.ok(k(buy.reservesAfter) >= k(preReserves));
    assert.ok(k(buy.reservesAfter) - k(preReserves) < effectiveQuote(buy.reservesAfter));
  });

  await t.test("a zero-fee sell of the captured size pays out the whole gross", () => {
    const free = quoteSell(preReserves, event.baseAmountIn, ZERO_FEES);
    assert.deepEqual(free.fees, { lp: 0n, protocol: 0n, coinCreator: 0n, total: 0n });
    assert.equal(free.netQuote, free.grossQuote);
    // the rates change the proceeds, not the curve leg or the base the pool takes in
    assert.equal(free.grossQuote, event.quoteAmountOut);
    assert.equal(free.reservesAfter.base, event.poolBaseTokenReserves + event.baseAmountIn);
    // the seller keeps exactly what the captured sell paid in fees
    assert.equal(free.netQuote - event.userQuoteAmountOut, event.lpFee + event.protocolFee + event.coinCreatorFee);

    // characterization, not qualification: research-03 F4. At every rate this
    // model takes the whole gross from the quote reserve, so the zero-fee sell
    // leaves the reserves of the default-fee quote. On chain a sell leaves the
    // LP fee in the pool (the event's quote out without LP fee is gross minus
    // 16,830,862), so the real reserve after the captured sell is expected to
    // be that much higher; no post-trade capture checks it. Adding the fee
    // back changes quote behaviour, so it is a separate item.
    assert.deepEqual(free.reservesAfter, quote.reservesAfter);
  });

  await t.test("what the trader receives floors, on a synthetic pool with a visible remainder", () => {
    // Synthetic: 1,000 base against 1,000 quote, so 3 in prices
    // 3 x 1,000 / 1,003 = 2.99 out on either side. Floor gives 2; a ceiling
    // or round-to-nearest gives 3. (The captured remainder is only 0.12 of a
    // unit, so the golden above cannot tell floor from round-to-nearest.)
    const pool = { base: 1_000n, quote: 1_000n, virtualQuote: 0n };
    const sell = quoteSell(pool, 3n, ZERO_FEES);
    assert.equal(sell.grossQuote, 2n);
    assert.equal(sell.reservesAfter.quote, 998n);
    const buy = quoteBuy(pool, 3n, ZERO_FEES);
    assert.equal(buy.baseOut, 2n);
    assert.equal(buy.reservesAfter.base, 998n);

    // the same depth reached through a negative virtual offset prices the same
    const offset = { base: 1_000n, quote: 1_500n, virtualQuote: -500n };
    assert.equal(quoteSell(offset, 3n, ZERO_FEES).grossQuote, 2n);
    assert.equal(quoteBuy(offset, 3n, ZERO_FEES).baseOut, 2n);
  });
});

/**
 * CLAUDE-decoders-008. The shape of the pool in the module header: 11.9 SOL of
 * real quote priced against 29.5 SOL of effective depth. Effective depth sets
 * the price; only the real reserve can leave the pool.
 */
const SHALLOW = { base: 1_000_000_000_000n, quote: 11_900_000_000n, virtualQuote: 17_600_000_000n };

test("virtual reserves are a large part of the effective depth", async (t) => {
  const eff = effectiveQuote(preReserves);
  assert.equal(eff, event.poolQuoteTokenReserves + event.virtualQuoteReserves);
  const share = Number(event.virtualQuoteReserves) / Number(eff);
  assert.ok(share > 0.02, "virtual depth should be a material share, got " + share);

  await t.test("a sell cannot be quoted more quote than the pool holds", () => {
    // 10x the base would release 26.8 SOL gross from a pool holding 11.9 SOL
    assert.throws(() => quoteSell(SHALLOW, 10_000_000_000_000n), RangeError);

    // gross = floor(baseIn x 29.5e9 / (1e12 + baseIn)); the largest fillable sell
    // is the last baseIn whose gross is still within the 11.9e9 real reserve
    const limit = (SHALLOW.quote * SHALLOW.base) / (effectiveQuote(SHALLOW) - SHALLOW.quote);
    let last = limit;
    while (quoteGross(SHALLOW, last + 1n) <= SHALLOW.quote) last += 1n;
    const fillable = quoteSell(SHALLOW, last);
    assert.ok(fillable.grossQuote <= SHALLOW.quote);
    assert.ok(fillable.reservesAfter.quote >= 0n);
    assert.equal(fillable.reservesAfter.quote, SHALLOW.quote - fillable.grossQuote);
    assert.throws(() => quoteSell(SHALLOW, last + 1n), RangeError);
  });

  await t.test("no sell size produces a negative quote reserve", () => {
    for (const baseIn of [0n, 1n, 1_000n, 10n ** 9n, 10n ** 11n, 5n * 10n ** 11n, 10n ** 12n, 10n ** 15n]) {
      let quote;
      try {
        quote = quoteSell(SHALLOW, baseIn);
      } catch (error) {
        assert.ok(error instanceof RangeError);
        continue;
      }
      assert.ok(quote.grossQuote <= SHALLOW.quote);
      assert.ok(quote.reservesAfter.quote >= 0n);
      assert.ok(quote.netQuote >= 0n);
    }
  });

  await t.test("a pool without priceable depth is refused, not quoted", () => {
    const empty = { base: 0n, quote: 1_000n, virtualQuote: 0n };
    const inverted = { base: 1_000_000n, quote: 1_000n, virtualQuote: -1_000n };
    for (const reserves of [empty, inverted, { ...inverted, virtualQuote: -5_000n }]) {
      assert.throws(() => quoteSell(reserves, 1n), RangeError);
      assert.throws(() => quoteBuy(reserves, 1_000_000n), RangeError);
      assert.throws(() => quoteBuyForBase(reserves, 1n), RangeError);
    }
  });

  await t.test("one unit of effective depth is still priced, and a negative base is refused", () => {
    // Synthetic: 1,000 real quote against a virtual offset of -999.
    const thin = { base: 1_000_000n, quote: 1_000n, virtualQuote: -999n };
    assert.equal(effectiveQuote(thin), 1n);
    assert.equal(quoteSell(thin, 1_000_000n, ZERO_FEES).grossQuote, 0n);
    assert.equal(quoteBuy(thin, 1_000n, ZERO_FEES).baseOut, 999_000n);
    assert.equal(quoteBuyForBase(thin, 1n, ZERO_FEES), 1n);
    assert.throws(() => quoteSell({ base: -1n, quote: 1_000n, virtualQuote: 0n }, 1n), RangeError);
  });

  await t.test("no buy size empties the base reserve", () => {
    for (const reserves of [SHALLOW, preReserves]) {
      for (const offered of [1n, 10n ** 9n, 10n ** 15n, 10n ** 21n, 10n ** 30n]) {
        for (const fees of [DEFAULT_AMM_FEES, ZERO_FEES]) {
          const quote = quoteBuy(reserves, offered, fees);
          const label = "offered " + offered.toString();
          assert.equal(quote.reservesAfter.base, reserves.base - quote.baseOut, label);
          assert.ok(quote.reservesAfter.base >= 1n, label + ": the buy emptied the base reserve");
        }
      }
    }
  });
});

test("ignoring virtual depth would distort the quote badly", () => {
  const withVirtual = quoteSell(preReserves, event.baseAmountIn).grossQuote;
  const withoutVirtual = quoteSell({ ...preReserves, virtualQuote: 0n }, event.baseAmountIn).grossQuote;
  const error = Number(absDiff(withVirtual, withoutVirtual)) / Number(withVirtual);
  assert.ok(error > 0.02, "expected a material error without virtual depth, got " + error);
});

test("selling moves price down and reports negative impact", () => {
  const quote = quoteSell(preReserves, event.baseAmountIn);
  assert.ok(quote.priceAfter < quote.priceBefore);
  assert.ok(quote.priceImpact < 0);
});

test("a buy followed by a sell never returns the input", () => {
  const buy = quoteBuy(preReserves, 1_000_000_000n);
  const sell = quoteSell(buy.reservesAfter, buy.baseOut);
  assert.ok(sell.netQuote < 1_000_000_000n, "round trip must lose money");
  assert.ok(sell.netQuote > 900_000_000n, "round trip should not lose a tenth");

  // with every rate at 0 only the two floors cost anything: one lamport here
  const freeBuy = quoteBuy(preReserves, 1_000_000_000n, ZERO_FEES);
  const freeSell = quoteSell(freeBuy.reservesAfter, freeBuy.baseOut, ZERO_FEES);
  assert.equal(freeSell.netQuote, 999_999_999n);
});

test("fees keep the LP share in the pool and skim the rest", () => {
  const buy = quoteBuy(preReserves, 1_000_000_000n, DEFAULT_AMM_FEES);
  assert.equal(buy.quoteIntoPool, buy.netQuote + buy.fees.lp);
  assert.ok(buy.baseOut > 0n);
  assert.equal(buy.reservesAfter.quote, preReserves.quote + buy.quoteIntoPool);
  assert.equal(buy.reservesAfter.virtualQuote, preReserves.virtualQuote - buy.fees.lp);
  // effective depth advances by exactly the amount the curve priced against
  assert.equal(
    effectiveQuote(buy.reservesAfter),
    effectiveQuote(preReserves) + buy.netQuote,
  );
});

test("spot price divides effective depth by base", () => {
  assert.equal(spotPrice(preReserves), Number(effectiveQuote(preReserves)) / Number(preReserves.base));
  assert.equal(spotPrice({ base: 0n, quote: 1n, virtualQuote: 0n }), 0);

  // characterization, not qualification: research-03 F3. Every quote refuses
  // a pool whose effective depth is zero or negative, but spotPrice guards only
  // an empty base: zero depth reads as a price of 0 and negative depth as a
  // negative price. No current caller shows that value: the CLI pool view
  // (renderPool) computes it, then throws in quoteBuy before printing
  // anything. A future direct caller would get the raw value.
  assert.equal(spotPrice({ base: 1_000_000n, quote: 1_000n, virtualQuote: -1_000n }), 0);
  assert.equal(spotPrice({ base: 1_000_000n, quote: 1_000n, virtualQuote: -5_000n }), -0.004);
});

function quoteGross(reserves: { base: bigint; quote: bigint; virtualQuote: bigint }, baseIn: bigint): bigint {
  return (baseIn * effectiveQuote(reserves)) / (reserves.base + baseIn);
}

function absDiff(a: bigint, b: bigint): bigint {
  return a > b ? a - b : b - a;
}
