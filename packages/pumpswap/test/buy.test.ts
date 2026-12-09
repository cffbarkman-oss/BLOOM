import assert from "node:assert/strict";
import { test } from "node:test";
import { fromHex } from "@bark/solana";
import { decodeBuyEvent } from "../src/events.js";
import { DEFAULT_AMM_FEES, quoteBuy, quoteBuyForBase, splitAmmFees, splitFromGross } from "../src/math.js";
import { AMM_BUY_CAPTURE } from "./fixtures.js";

const payload = fromHex(AMM_BUY_CAPTURE.buyEventHex);
const event = decodeBuyEvent(payload);

const preReserves = {
  base: event.poolBaseTokenReserves,
  quote: event.poolQuoteTokenReserves,
  virtualQuote: event.virtualQuoteReserves,
};

const fees = {
  lpFeeBps: event.lpFeeBasisPoints,
  protocolFeeBps: event.protocolFeeBasisPoints,
  coinCreatorFeeBps: event.coinCreatorFeeBasisPoints,
};

test("decodes a live buy event", () => {
  assert.equal(payload.length, 515);
  assert.equal(event.layout, "buy");
  assert.equal(event.quoteAmountIn, 37_575_185_568n);
  assert.equal(event.userQuoteAmountIn, 37_462_797_176n);
  assert.equal(event.lpFee, 93_656_993n);
  assert.equal(event.protocolFee, 18_731_399n);
  assert.equal(event.quoteAmountInWithLpFee, 37_556_454_169n);
});

test("the buy fee base is the net amount, not the gross", () => {
  const gross = event.quoteAmountIn;
  const net = event.userQuoteAmountIn;
  const onGross = (gross * 5n + 9_999n) / 10_000n;
  assert.notEqual(onGross, event.protocolFee);
  assert.equal((net * 5n + 9_999n) / 10_000n, event.protocolFee);
  assert.equal((net * 25n + 9_999n) / 10_000n, event.lpFee);
});

test("splitFromGross reproduces the program's split", async (t) => {
  const split = splitFromGross(event.quoteAmountIn, fees);
  assert.equal(split.net, event.userQuoteAmountIn);
  assert.equal(split.fees.lp, event.lpFee);
  assert.equal(split.fees.protocol, event.protocolFee);
  assert.equal(split.intoPool, event.quoteAmountInWithLpFee);
  // the captured payment is spent to the last lamport
  assert.equal(split.unspent, 0n);
  assert.equal(split.net + split.fees.total, event.quoteAmountIn);

  await t.test("splitFromGross adds up exactly for every small input", () => {
    for (let gross = 0n; gross < 20_000n; gross += 1n) {
      assertSplit(gross, DEFAULT_AMM_FEES);
      assertSplit(gross, fees);
    }
  });

  await t.test("splitFromGross adds up exactly across magnitudes and fee configurations", () => {
    const configs = [
      DEFAULT_AMM_FEES,
      fees,
      { lpFeeBps: 0, protocolFeeBps: 0, coinCreatorFeeBps: 0 },
      { lpFeeBps: 1, protocolFeeBps: 1, coinCreatorFeeBps: 1 },
      { lpFeeBps: 3_333, protocolFeeBps: 3_333, coinCreatorFeeBps: 3_334 },
    ];
    // deterministic pseudo-random walk, so a failure names a reproducible input
    let seed = 0x2545f4914f6cdd1dn;
    for (let i = 0; i < 4_000; i += 1) {
      seed = (seed * 6_364_136_223_846_793_005n + 1_442_695_040_888_963_407n) % (1n << 64n);
      const gross = seed % 10n ** BigInt(1 + (i % 19));
      assertSplit(gross, configs[i % configs.length]!);
    }
  });

  await t.test("a zero-fee configuration spends the whole input as net", () => {
    const split = splitFromGross(1_000_000_007n, { lpFeeBps: 0, protocolFeeBps: 0, coinCreatorFeeBps: 0 });
    assert.equal(split.net, 1_000_000_007n);
    assert.equal(split.fees.total, 0n);
    assert.equal(split.unspent, 0n);
  });

  await t.test("dust inputs produce no negative amounts", () => {
    // 20/5/75 bps: one unit of net carries three one-unit ceilings, so 1..3 buy nothing
    for (const dust of [0n, 1n, 2n, 3n]) {
      const split = splitFromGross(dust, DEFAULT_AMM_FEES);
      assert.equal(split.net, 0n);
      assert.equal(split.fees.total, 0n);
      assert.equal(split.unspent, dust);

      const quote = quoteBuy(preReserves, dust, DEFAULT_AMM_FEES);
      assert.equal(quote.baseOut, 0n);
      assert.equal(quote.netQuote, 0n);
      assert.equal(quote.quoteIntoPool, 0n);
      assert.equal(quote.userQuoteIn, 0n);
      assert.equal(quote.unspentQuote, dust);
      assert.deepEqual(quote.reservesAfter, preReserves);
    }
    assert.equal(splitFromGross(4n, DEFAULT_AMM_FEES).net, 1n);
    assert.throws(() => splitFromGross(-1n, DEFAULT_AMM_FEES), RangeError);
  });

  await t.test("a buy never charges more than was offered", () => {
    for (const offered of [1n, 5n, 99n, 1_001n, 123_456_789n, 37_575_185_567n, 37_575_185_569n]) {
      const quote = quoteBuy(preReserves, offered, DEFAULT_AMM_FEES);
      assert.equal(quote.userQuoteIn, quote.netQuote + quote.fees.total);
      assert.equal(quote.userQuoteIn + quote.unspentQuote, offered);
      assert.ok(quote.userQuoteIn <= offered);
      assert.ok(quote.baseOut >= 0n);
    }
  });
});

/**
 * CLAUDE-decoders-006. For every input the split must add up, stay
 * non-negative and take the largest net that still fits.
 */
function assertSplit(gross: bigint, config: typeof fees): void {
  const split = splitFromGross(gross, config);
  const label = "gross " + gross.toString();
  assert.equal(split.net + split.fees.total + split.unspent, gross, label + ": parts must sum to the input");
  for (const part of [split.net, split.fees.lp, split.fees.protocol, split.fees.coinCreator, split.unspent]) {
    assert.ok(part >= 0n, label + ": negative part");
  }
  assert.deepEqual(split.fees, splitAmmFees(split.net, config), label + ": fees are charged on net");
  assert.equal(split.intoPool, split.net + split.fees.lp, label);
  // maximal: one more unit of net would not fit, so at most the three
  // ceilings' worth of input is left unspent
  const next = split.net + 1n;
  assert.ok(next + splitAmmFees(next, config).total > gross, label + ": net is not maximal");
  assert.ok(split.unspent <= 3n, label + ": unspent " + split.unspent.toString());
}

test("reproduces the captured buy including its output", async (t) => {
  const quote = quoteBuy(preReserves, event.quoteAmountIn, fees);
  assert.equal(quote.quoteIntoPool, event.quoteAmountInWithLpFee);
  assert.equal(quote.netQuote, event.userQuoteAmountIn);
  assert.equal(quote.fees.lp, event.lpFee);
  assert.equal(quote.fees.protocol, event.protocolFee);

  // Exact: base out is floor(base x net / (effectiveQuote + net)).
  assert.equal(quote.baseOut, 19_063_707n);
  assert.equal(quote.baseOut, event.baseAmountOut);
  assert.equal(quote.userQuoteIn, event.quoteAmountIn);
  assert.equal(quote.unspentQuote, 0n);
  assert.equal(quote.reservesAfter.base, event.poolBaseTokenReserves - event.baseAmountOut);

  // the curve priced on net, the pool absorbed net + LP fee
  assert.equal(quote.netQuote + quote.fees.lp, quote.quoteIntoPool);
  assert.ok(quote.netQuote < quote.quoteIntoPool);

  // CLAUDE-decoders-003. The captured buy spent an exact quote amount
  // (buy_exact_quote_in_v2), so the chain's 37,575,185,568 is an upper bound on
  // the price of its 19,063,707 base units, not the price itself. The exact
  // price is the smallest net the curve needs, plus every fee on that net.
  await t.test("quoteBuyForBase charges the LP fee along with the other fees", () => {
    const cost = quoteBuyForBase(preReserves, event.baseAmountOut, fees);

    const net = 37_462_796_867n; // ceil(baseOut x effectiveQuote / (base - baseOut))
    const lp = (net * 25n + 9_999n) / 10_000n;
    const protocol = (net * 5n + 9_999n) / 10_000n;
    assert.equal(cost, net + lp + protocol);
    assert.equal(cost, 37_575_185_259n);
    assert.ok(cost <= event.quoteAmountIn, "the chain paid at least the exact price");

    const spent = quoteBuy(preReserves, cost, fees);
    assert.equal(spent.netQuote, net);
    assert.equal(spent.fees.lp, lp);
    assert.equal(spent.unspentQuote, 0n);
    assert.equal(spent.baseOut, event.baseAmountOut);
    // minimal: one lamport less cannot buy the requested amount
    assert.ok(quoteBuy(preReserves, cost - 1n, fees).baseOut < event.baseAmountOut);
  });

  await t.test("quoteBuyForBase inverts quoteBuy for every size and fee configuration", () => {
    const configs = [fees, DEFAULT_AMM_FEES, { lpFeeBps: 0, protocolFeeBps: 0, coinCreatorFeeBps: 0 }];
    const sizes = [1n, 2n, 999n, 19_063_707n, 10n ** 9n, preReserves.base / 3n, preReserves.base - 1n];
    for (const config of configs) {
      for (const baseOut of sizes) {
        const cost = quoteBuyForBase(preReserves, baseOut, config);
        const label = "baseOut " + baseOut.toString();
        assert.ok(quoteBuy(preReserves, cost, config).baseOut >= baseOut, label + ": cost does not buy the amount");
        assert.ok(quoteBuy(preReserves, cost - 1n, config).baseOut < baseOut, label + ": cost is not minimal");
      }
    }
    assert.equal(quoteBuyForBase(preReserves, 0n, fees), 0n);
  });

  await t.test("quoteBuyForBase refuses the whole pool and negative amounts", () => {
    assert.throws(() => quoteBuyForBase(preReserves, preReserves.base, fees), RangeError);
    assert.throws(() => quoteBuyForBase(preReserves, preReserves.base + 1n, fees), RangeError);
    assert.throws(() => quoteBuyForBase(preReserves, -1n, fees), RangeError);
  });
});
