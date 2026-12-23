import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import {
  PumpswapQuoteError,
  quotePumpswapBuyExactIn,
  quotePumpswapBuyExactOut,
  quotePumpswapSellExactIn,
  type PumpswapQuoteErrorCode,
  type PumpswapQuoteRequest,
} from "../src/index.js";

const runs = { seed: 0x25c5, numRuns: 10_000 };
const limit = 1n << 63n;
const noFees = { lpFeeBps: 0, protocolFeeBps: 0, coinCreatorFeeBps: 0 };
const slippages = [0, 1, 9_999, 10_000];
const reserve = fc.bigInt({ min: 256n, max: limit });
const units = fc.bigInt({ min: 1n, max: limit });
const rate = fc.integer({ min: 0, max: 2_500 });

// Construct fillable trades without discarding any runs. Depth ranges from 0.5x to 1.5x real quote.
// Target <= base/4 keeps twice the cost within u64 at 75% fees.
// Selling at most the base reserve draws at most half the effective depth.
// The lower bounds leave room for three fee ceilings and a one-unit underbid.
const trades = fc.record({
  base: reserve, quote: reserve,
  offset: fc.constantFrom(-1n, 0n, 1n),
  target: units, offer: units, sale: units,
  fees: fc.oneof(
    fc.constant(noFees),
    fc.constant({ lpFeeBps: 20, protocolFeeBps: 5, coinCreatorFeeBps: 75 }),
    fc.record({ lpFeeBps: rate, protocolFeeBps: rate, coinCreatorFeeBps: rate }),
  ),
}).map(({ base, quote, offset, target, offer, sale, fees }) => {
  const virtualQuote = offset * (quote / 2n);
  const pool = { reserves: { base, quote, virtualQuote }, fees, slippageBps: 0 };
  return {
    base,
    depth: quote + virtualQuote,
    buyOut: { ...pool, amount: base / 8n + target % (base / 8n + 1n) },
    buyIn: { ...pool, amount: quote / 8n + offer % (quote - quote / 8n + 1n) },
    sell: { ...pool, amount: base / 8n + sale % (base - base / 8n + 1n) },
  };
});

test("exact-out cost buys at least the requested base through exact-in", () => {
  fc.assert(fc.property(trades, ({ buyOut }) => {
    const cost = quotePumpswapBuyExactOut(buyOut);
    const fill = quotePumpswapBuyExactIn({ ...buyOut, amount: cost.amountIn });
    assert.equal(cost.amountOut, buyOut.amount);
    assert.ok(fill.amountOut >= buyOut.amount);
    assert.equal(fill.amountIn, cost.amountIn);
    assert.equal(fill.netQuote, cost.netQuote);
    assert.equal(fill.unspentQuote, 0n);
  }), runs);
});

test("one quote unit below exact-out cost always falls short", () => {
  fc.assert(fc.property(trades, ({ buyOut }) => {
    const { amountIn } = quotePumpswapBuyExactOut(buyOut);
    const short = quotePumpswapBuyExactIn({ ...buyOut, amount: amountIn - 1n });
    assert.ok(short.amountOut < buyOut.amount);
  }), runs);
});

// The LP credit offsets the virtual debit on buys. Only net advances effective depth.
// A one-unit change in the rounded leg would move k by the opposite reserve.
function checkProduct(before: bigint, after: bigint, step: bigint): void {
  assert.ok(after >= before, "k decreased");
  assert.ok(after - before < step, "rounding cost at least one extra unit");
}

test("exact-in buys preserve k and floor base output", () => {
  fc.assert(fc.property(trades, ({ base, depth, buyIn }) => {
    const fill = quotePumpswapBuyExactIn(buyIn);
    const after = depth + fill.netQuote;
    checkProduct(base * depth, (base - fill.amountOut) * after, after);
  }), runs);
});

test("exact-out buys preserve k and ceil net quote cost", () => {
  fc.assert(fc.property(trades, ({ base, depth, buyOut }) => {
    const fill = quotePumpswapBuyExactOut(buyOut);
    const after = base - buyOut.amount;
    checkProduct(base * depth, after * (depth + fill.netQuote), after);
  }), runs);
});

test("sells preserve k and floor gross quote output", () => {
  fc.assert(fc.property(trades, ({ base, depth, sell }) => {
    const fill = quotePumpswapSellExactIn(sell);
    const after = base + sell.amount;
    assert.equal(fill.amountIn, sell.amount);
    assert.ok(fill.grossQuote <= sell.reserves.quote);
    checkProduct(base * depth, after * (depth - fill.grossQuote), after);
  }), runs);
});

test("exact-in slippage floors both minima and preserves the full offer", () => {
  fc.assert(fc.property(trades, ({ buyIn, sell }) => {
    for (const [quote, request] of [[quotePumpswapBuyExactIn, buyIn], [quotePumpswapSellExactIn, sell]] as const) {
      const nominal = quote(request).amountOut;
      for (const slippageBps of slippages) {
        const fill = quote({ ...request, slippageBps });
        assert.equal(fill.amountOut, nominal);
        assert.equal(fill.minimumOut, nominal * BigInt(10_000 - slippageBps) / 10_000n);
        assert.ok(fill.minimumOut <= nominal);
        assert.equal(fill.maximumIn, request.amount);
        assert.equal(fill.amountIn + fill.unspentQuote, request.amount);
      }
    }
  }), runs);
});

test("exact-out slippage floors the maximum and preserves requested base", () => {
  fc.assert(fc.property(trades, ({ buyOut }) => {
    const nominal = quotePumpswapBuyExactOut(buyOut).amountIn;
    for (const slippageBps of slippages) {
      const fill = quotePumpswapBuyExactOut({ ...buyOut, slippageBps });
      assert.equal(fill.amountIn, nominal);
      assert.equal(fill.maximumIn, nominal * BigInt(10_000 + slippageBps) / 10_000n);
      assert.ok(fill.maximumIn >= nominal);
      assert.equal(fill.minimumOut, buyOut.amount);
      assert.equal(fill.amountOut, buyOut.amount);
    }
  }), runs);
});

test("Bark charges zero and each venue fee rounds up independently", () => {
  fc.assert(fc.property(trades, ({ buyIn, buyOut, sell }) => {
    const { lpFeeBps, protocolFeeBps, coinCreatorFeeBps } = buyIn.fees;
    const quotes = [
      [quotePumpswapBuyExactIn(buyIn), "buy"],
      [quotePumpswapBuyExactOut(buyOut), "buy"],
      [quotePumpswapSellExactIn(sell), "sell"],
    ] as const;
    for (const [fill, side] of quotes) {
      const { fees, grossQuote, netQuote } = fill;
      const basis = side === "buy" ? netQuote : grossQuote;
      const fee = (bps: number) => (basis * BigInt(bps) + 9_999n) / 10_000n;
      assert.equal(fill.side, side);
      assert.deepEqual(fees.bark, { bps: 0, amount: 0n });
      assert.equal(fees.lp.amount, fee(lpFeeBps));
      assert.equal(fees.protocol.amount, fee(protocolFeeBps));
      assert.equal(fees.coinCreator.amount, fee(coinCreatorFeeBps));
      assert.equal(fees.total, fees.lp.amount + fees.protocol.amount + fees.coinCreator.amount);
      assert.equal(grossQuote, netQuote + fees.total);
      if (side === "buy") assert.equal(fill.amountIn, grossQuote);
      else assert.equal(fill.amountOut, netQuote);
    }
  }), runs);
});

test("matching the input reserve halves the opposite reserve before rounding", () => {
  fc.assert(fc.property(units, units, (base, quote) => {
    const pool = { reserves: { base, quote, virtualQuote: 0n }, fees: noFees, slippageBps: 0 };
    const buy = () => quotePumpswapBuyExactIn({ ...pool, amount: quote });
    const sell = () => quotePumpswapSellExactIn({ ...pool, amount: base });
    if (base === 1n) refused("zero-output", buy);
    else assert.equal(buy().amountOut, base / 2n);
    if (quote === 1n) refused("zero-output", sell);
    else assert.equal(sell().amountOut, quote / 2n);
  }), runs);
});

test("one-unit reserves and 2^63 hit exact division and slippage overflow", () => {
  const request = { fees: noFees, slippageBps: 0, amount: limit, reserves: { base: 1n, quote: limit, virtualQuote: 0n } };
  assert.equal(quotePumpswapSellExactIn(request).amountOut, limit - 1n);
  const tiny = { ...request, reserves: { base: limit, quote: 1n, virtualQuote: 0n }, amount: limit - 1n };
  assert.equal(quotePumpswapBuyExactOut(tiny).amountIn, limit - 1n);
  assert.equal(quotePumpswapBuyExactIn(tiny).amountOut, limit - 1n);
  const half = { ...request, amount: 1n, reserves: { ...request.reserves, base: 2n } };
  assert.equal(quotePumpswapBuyExactOut(half).amountIn, limit);
  refused("overflow", () => quotePumpswapBuyExactOut({ ...half, slippageBps: 10_000 }));
});

function refused(code: PumpswapQuoteErrorCode, quote: () => unknown): void {
  assert.throws(quote, (error: unknown) => {
    assert.ok(error instanceof PumpswapQuoteError);
    assert.equal(error.code, code);
    return true;
  });
}

test("every refusal carries the exact PumpSwap error class and code", () => {
  const reserves = { base: 100n, quote: 100n, virtualQuote: 0n };
  const request = { reserves, amount: 10n, fees: noFees, slippageBps: 0 };
  const failures = {
    "zero-amount": { amount: 0n },
    "invalid-amount": { amount: -1n },
    "overflow": { amount: 1n << 64n },
    "no-depth": { reserves: { ...reserves, virtualQuote: -reserves.quote } },
    "invalid-slippage": { slippageBps: 0.5 },
    "unknown-fee-config": { fees: null },
  } satisfies Partial<Record<PumpswapQuoteErrorCode, Partial<PumpswapQuoteRequest>>>;
  for (const quote of [quotePumpswapBuyExactIn, quotePumpswapBuyExactOut, quotePumpswapSellExactIn]) {
    for (const code of Object.keys(failures) as (keyof typeof failures)[]) {
      refused(code, () => quote({ ...request, ...failures[code] }));
    }
  }
  refused("exceeds-reserve", () => quotePumpswapBuyExactOut({ ...request, amount: reserves.base }));
  refused("exceeds-reserve", () => quotePumpswapSellExactIn({ ...request, reserves: { ...reserves, quote: 1n, virtualQuote: 100n } }));
  for (const quote of [quotePumpswapBuyExactIn, quotePumpswapSellExactIn]) {
    refused("zero-output", () => quote({ ...request, amount: 1n }));
  }
});
