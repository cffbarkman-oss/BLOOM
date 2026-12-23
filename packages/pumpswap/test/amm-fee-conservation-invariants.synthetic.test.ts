import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import {
  DEFAULT_AMM_FEES,
  PumpswapQuoteError,
  quoteBuy,
  quoteBuyForBase,
  quotePumpswapBuyExactIn,
  quotePumpswapBuyExactOut,
  quotePumpswapSellExactIn,
  quoteSell,
  splitAmmFees,
  splitFromGross,
  type AmmFeeConfig,
  type PoolReserves,
  type PumpswapQuote,
  type PumpswapQuoteErrorCode,
} from "../src/index.js";

const free = { lpFeeBps: 0, protocolFeeBps: 0, coinCreatorFeeBps: 0 };
const full = { lpFeeBps: 3_333, protocolFeeBps: 3_333, coinCreatorFeeBps: 3_334 };
const rate = fc.integer({ min: 0, max: 2_500 });
const schedules = [
  free, DEFAULT_AMM_FEES, { ...free, protocolFeeBps: 1 },
  ...fc.sample(fc.record({ lpFeeBps: rate, protocolFeeBps: rate, coinCreatorFeeBps: rate }),
    { seed: 0x5801, numRuns: 64 }),
];
const amounts = [
  0n, 1n, 2n, 3n, 4n, 5n, 499n, 500n, 501n, 9_999n, 10_000n, 10_001n,
  (1n << 53n) + 1n, (1n << 64n) - 1n,
];
const pool = { base: 100_003n, quote: 70_001n, virtualQuote: 0n };
const request = { reserves: pool, fees: DEFAULT_AMM_FEES, amount: 1_000n, slippageBps: 0 };
const modes = [quotePumpswapBuyExactIn, quotePumpswapBuyExactOut, quotePumpswapSellExactIn];

function refused(code: PumpswapQuoteErrorCode, action: () => unknown) {
  assert.throws(action, (error: unknown) => error instanceof PumpswapQuoteError && error.code === code);
}

// Independent ceilings, including exact multiples and a zero basis.
function expectedFees(basis: bigint, rates: AmmFeeConfig) {
  const fee = (bps: number) => (basis * BigInt(bps) + 9_999n) / 10_000n;
  const lp = fee(rates.lpFeeBps);
  const protocol = fee(rates.protocolFeeBps);
  const coinCreator = fee(rates.coinCreatorFeeBps);
  return { lp, protocol, coinCreator, total: lp + protocol + coinCreator };
}

test("sell components reconstruct gross or the quote refuses settlement", () => {
  for (const fees of [...schedules, full]) {
    for (const gross of amounts) {
      const parts = splitAmmFees(gross, fees);
      assert.deepEqual(parts, expectedFees(gross, fees));
      // Matching the base reserve releases half the depth, floored.
      const reserves = { base: 1n, quote: gross || 1n, virtualQuote: gross };
      const sell = () => quotePumpswapSellExactIn({ reserves, amount: 1n, fees, slippageBps: 0 });
      if (parts.total >= gross) {
        refused("zero-output", sell);
      } else {
        const fill = sell();
        assert.ok(fill.amountOut > 0n);
        assert.equal(fill.amountOut + parts.lp + parts.protocol + parts.coinCreator, gross);
        assert.equal(fill.grossQuote, gross);
      }
    }
  }
});

test("buy splits conserve every unit and maximize affordable net", () => {
  for (const rates of [...schedules, full]) {
    for (const gross of amounts) {
      const { net, fees, unspent, intoPool } = splitFromGross(gross, rates);
      assert.ok(net >= 0n && unspent >= 0n);
      assert.deepEqual(fees, expectedFees(net, rates));
      assert.equal(net + fees.lp + fees.protocol + fees.coinCreator + unspent, gross);
      assert.equal(intoPool, net + fees.lp);
      assert.ok(net + 1n + expectedFees(net + 1n, rates).total > gross);
    }
  }
});

test("three simultaneous fee steps leave dust with the buyer", () => {
  // At net 10,000 all three default rates divide exactly.
  for (const dust of [0n, 1n, 2n, 3n]) {
    const amount = 10_100n + dust;
    const fill = quotePumpswapBuyExactIn({ ...request, amount });
    assert.equal(fill.netQuote, 10_000n);
    assert.equal(fill.amountIn, 10_100n);
    assert.equal(fill.unspentQuote, dust);
    assert.equal(fill.maximumIn, amount);
  }
  assert.equal(quoteBuy(pool, 10_104n).netQuote, 10_001n);
});

function checkFees(fill: PumpswapQuote, rates: AmmFeeConfig, side: "buy" | "sell") {
  const buy = side === "buy";
  const parts = expectedFees(buy ? fill.netQuote : fill.grossQuote, rates);
  assert.equal(fill.side, side);
  assert.deepEqual(fill.fees, {
    lp: { bps: rates.lpFeeBps, amount: parts.lp },
    protocol: { bps: rates.protocolFeeBps, amount: parts.protocol },
    coinCreator: { bps: rates.coinCreatorFeeBps, amount: parts.coinCreator },
    total: parts.total,
    bark: { bps: 0, amount: 0n },
    chargedOn: buy ? "net-quote" : "gross-quote",
  });
  assert.equal(fill.netQuote + parts.total, fill.grossQuote);
  if (buy) assert.equal(fill.amountIn, fill.grossQuote);
  else assert.equal(fill.amountOut, fill.netQuote);
}

// Cross products keep both the spot move and execution impact exact.
// One more output unit (or one less exact-out input unit) must break k.
function checkCurve(before: PoolReserves, fill: PumpswapQuote) {
  const depth = before.quote + before.virtualQuote;
  const buy = fill.side === "buy";
  const baseAfter = buy ? before.base - fill.amountOut : before.base + fill.amountIn;
  const depthAfter = buy ? depth + fill.netQuote : depth - fill.grossQuote;
  const change = baseAfter * depthAfter - before.base * depth;
  const step = buy && fill.kind === "exact-in" ? depthAfter : baseAfter;
  assert.ok(change >= 0n && change < step, "curve rounding exceeded one unit");
  const spotMove = depthAfter * before.base - depth * baseAfter;
  assert.ok(buy ? spotMove > 0n : spotMove < 0n);
  if (buy) assert.ok(fill.netQuote * before.base >= fill.amountOut * depth);
  else assert.ok(fill.grossQuote * before.base <= fill.amountIn * depth);
}

function* pools() {
  for (const virtualQuote of [-35_000n, 0n, 35_000n]) {
    for (const fees of schedules) yield { reserves: { ...pool, virtualQuote }, fees, slippageBps: 0 };
  }
}

test("exact-in buys advance depth by net and retain LP fees", () => {
  for (const market of pools()) {
    const { reserves, fees } = market;
    let previous = 0n;
    for (const amount of [101n, 10_103n, 50_000n, 100_000n]) {
      const buy = quoteBuy(reserves, amount, fees);
      const fill = quotePumpswapBuyExactIn({ ...market, amount });
      checkFees(fill, fees, "buy");
      assert.equal(fill.kind, "exact-in");
      checkCurve(reserves, fill);
      assert.equal(fill.amountOut, buy.baseOut);
      assert.equal(fill.amountIn, buy.userQuoteIn);
      assert.equal(fill.netQuote, buy.netQuote);
      assert.equal(fill.unspentQuote, buy.unspentQuote);
      assert.equal(fill.amountIn + fill.unspentQuote, amount);
      assert.deepEqual(buy.fees, expectedFees(buy.netQuote, fees));
      assert.equal(buy.quoteIntoPool, fill.netQuote + fill.fees.lp.amount);
      assert.deepEqual(buy.reservesAfter, {
        base: reserves.base - fill.amountOut,
        quote: reserves.quote + buy.quoteIntoPool,
        virtualQuote: reserves.virtualQuote - fill.fees.lp.amount,
      });
      assert.ok(Number.isFinite(buy.priceImpact) && buy.priceImpact > 0);
      assert.ok(fill.amountOut > previous);
      previous = fill.amountOut;
    }
  }
});

test("exact-out costs are minimal through the last available base unit", () => {
  for (const market of pools()) {
    const { reserves, fees } = market;
    let previous = 0n;
    for (const amount of [1n, 101n, 50_000n, reserves.base - 1n]) {
      const cost = quoteBuyForBase(reserves, amount, fees);
      const fill = quotePumpswapBuyExactOut({ ...market, amount });
      checkFees(fill, fees, "buy");
      assert.equal(fill.kind, "exact-out");
      checkCurve(reserves, fill);
      assert.equal(fill.amountOut, amount);
      assert.equal(fill.amountIn, cost);
      assert.equal(fill.unspentQuote, 0n);
      assert.ok(cost > previous);
      assert.ok(quoteBuy(reserves, cost, fees).baseOut >= amount);
      assert.ok(quoteBuy(reserves, cost - 1n, fees).baseOut < amount);
      previous = cost;
    }
  }
});

test("sells reduce depth by gross with adverse signed impact", () => {
  for (const market of pools()) {
    const { reserves, fees } = market;
    let previous = 0n;
    for (const amount of [101n, 10_103n, 50_000n, 100_000n]) {
      const sell = quoteSell(reserves, amount, fees);
      const fill = quotePumpswapSellExactIn({ ...market, amount });
      checkFees(fill, fees, "sell");
      assert.equal(fill.kind, "exact-in");
      checkCurve(reserves, fill);
      assert.equal(fill.amountIn, amount);
      assert.equal(sell.baseIn, amount);
      assert.equal(fill.grossQuote, sell.grossQuote);
      assert.equal(fill.amountOut, sell.netQuote);
      assert.deepEqual(sell.fees, expectedFees(sell.grossQuote, fees));
      assert.deepEqual(sell.reservesAfter, {
        ...reserves, base: reserves.base + amount, quote: reserves.quote - fill.grossQuote,
      });
      // The API reports signed spot change. Adverse impact reverses sign on sells.
      assert.ok(Number.isFinite(sell.priceImpact) && -sell.priceImpact > 0);
      assert.ok(fill.amountOut > previous);
      previous = fill.amountOut;
    }
  }
});

test("selling either buy fill cannot recover more than the charge", () => {
  for (const market of pools()) {
    const { reserves, fees } = market;
    const order = { ...market, amount: 10_103n };
    for (const buy of [quotePumpswapBuyExactIn(order), quotePumpswapBuyExactOut(order)]) {
      // Exact-in can deliver extra base at the same cost.
      // Reverse only the actual fill.
      const after = {
        base: reserves.base - buy.amountOut,
        quote: reserves.quote + buy.netQuote + buy.fees.lp.amount,
        virtualQuote: reserves.virtualQuote - buy.fees.lp.amount,
      };
      const sell = quotePumpswapSellExactIn({ ...market, reserves: after, amount: buy.amountOut });
      const raw = quoteSell(after, buy.amountOut, fees);
      assert.equal(raw.reservesAfter.base, reserves.base);
      assert.equal(raw.netQuote, sell.amountOut);
      assert.ok(sell.amountOut + sell.fees.total + buy.fees.total <= buy.amountIn);
    }
  }
});

test("fee-free exact division breaks even on the updated reserves", () => {
  const reserves = { base: 100n, quote: 80n, virtualQuote: 20n };
  const buy = quoteBuy(reserves, 100n, free);
  assert.equal(buy.baseOut, 50n);
  const sell = quoteSell(buy.reservesAfter, buy.baseOut, free);
  assert.equal(sell.netQuote, 100n);
  assert.deepEqual(sell.reservesAfter, reserves);
});

test("zero orders are refused even when raw math permits zero", () => {
  for (const quote of modes) refused("zero-amount", () => quote({ ...request, amount: 0n }));
});

test("negative inputs never reach pricing or fee arithmetic", () => {
  for (const quote of modes) refused("invalid-amount", () => quote({ ...request, amount: -1n }));
  for (const quote of [quoteBuy, quoteSell, quoteBuyForBase]) {
    assert.throws(() => quote(pool, -1n), RangeError);
  }
  for (const split of [splitFromGross, splitAmmFees]) {
    assert.throws(() => split(-1n, free), RangeError);
  }
});

test("empty reserves and exhausted effective depth prevent pricing", () => {
  for (const reserves of [
    { ...pool, base: 0n }, { ...pool, quote: 0n },
    { ...pool, virtualQuote: -pool.quote }, { ...pool, virtualQuote: -pool.quote - 1n },
  ]) {
    for (const quote of modes) refused("no-depth", () => quote({ ...request, reserves }));
    for (const quote of [quoteBuy, quoteSell, quoteBuyForBase]) {
      assert.throws(() => quote(reserves, 1n), /no priceable depth/);
    }
  }
});

test("exact-out refuses the entire reserve and larger requests", () => {
  for (const amount of [pool.base, pool.base + 1n, (1n << 64n) - 1n]) {
    refused("exceeds-reserve", () => quotePumpswapBuyExactOut({ ...request, amount }));
    assert.throws(() => quoteBuyForBase(pool, amount), /entire pool/);
  }
});

test("virtual depth cannot fund a single missing payout unit", () => {
  const reserves = { base: 100n, quote: 50n, virtualQuote: 50n };
  const sell = { ...request, reserves, amount: 100n };
  assert.equal(quotePumpswapSellExactIn(sell).grossQuote, 50n);
  const short = { ...reserves, quote: 49n, virtualQuote: 51n };
  refused("exceeds-reserve", () => quotePumpswapSellExactIn({ ...sell, reserves: short }));
  assert.throws(() => quoteSell(short, sell.amount), /more quote than the pool holds/);
});

test("unaffordable dust cannot produce a buy fill", () => {
  for (const amount of [1n, 2n, 3n]) {
    const split = splitFromGross(amount, DEFAULT_AMM_FEES);
    assert.equal(split.unspent, amount);
    assert.equal(split.net, 0n);
    refused("zero-output", () => quotePumpswapBuyExactIn({ ...request, amount }));
  }
});

test("unknown rates never silently become free quotes", () => {
  for (const quote of modes) {
    refused("unknown-fee-config", () => quote({ ...request, fees: null }));
    refused("unknown-fee-config", () => quote({ ...request, fees: { ...free, lpFeeBps: 0.5 } }));
  }
});
