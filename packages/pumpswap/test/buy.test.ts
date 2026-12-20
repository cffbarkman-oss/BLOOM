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

/** A 0% configuration must quote exactly on every path (owner H17, 7 Dec 2026; F1 B, 8 Dec 2026). */
const ZERO_FEES = { lpFeeBps: 0, protocolFeeBps: 0, coinCreatorFeeBps: 0 };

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
    assert.equal(split.intoPool, 1_000_000_007n);
    // no ceiling to pay, so even one unit is spent (20/5/75 bps needs four)
    for (const dust of [1n, 2n, 3n]) {
      assert.deepEqual(splitFromGross(dust, ZERO_FEES), {
        net: dust,
        fees: { lp: 0n, protocol: 0n, coinCreator: 0n, total: 0n },
        intoPool: dust,
        unspent: 0n,
      });
    }
  });

  await t.test("splitFromGross settles in a few steps for any size and any accepted rates", () => {
    // research-03 F4: the split used to give up after 8 corrections with parts
    // that did not add up. It now starts from an estimate that is never below
    // the answer and whose net plus fees exceeds the input by at most 2, then
    // steps down one unit at a time. So the answer lies at most 2 below the
    // estimate; this walk checks that for sizes up to 10^30. A walk down from
    // the gross would not finish on inputs this large.
    // pumpswap-math-input-validation: the rates are checked and copied once,
    // so the getter is read exactly once per split.
    const rates: Array<[number, number, number]> = [
      [20, 5, 75],
      [0, 0, 0],
      [10_000, 0, 0],
      [0, 0, 10_000],
      [3_333, 3_333, 3_334],
      [9_999, 0, 1],
      [1, 1, 1],
    ];
    for (const [lpFeeBps, protocolFeeBps, coinCreatorFeeBps] of rates) {
      const config = { lpFeeBps, protocolFeeBps, coinCreatorFeeBps };
      const totalBps = BigInt(lpFeeBps + protocolFeeBps + coinCreatorFeeBps);
      for (const gross of [0n, 1n, 4n, 999n, event.quoteAmountIn, 10n ** 18n, (1n << 64n) - 1n, 10n ** 30n]) {
        const label = "gross " + gross.toString() + " at " + lpFeeBps + "/" + protocolFeeBps + "/" + coinCreatorFeeBps;
        let reads = 0;
        const counted = {
          get lpFeeBps() {
            reads += 1;
            return lpFeeBps;
          },
          protocolFeeBps,
          coinCreatorFeeBps,
        };
        const split = splitFromGross(gross, counted);
        assert.equal(reads, 1, label + ": the LP rate is read once");
        assert.equal(split.net + split.fees.total + split.unspent, gross, label);
        assert.ok(split.net >= 0n && split.unspent >= 0n, label + ": negative part");
        assert.deepEqual(split.fees, splitAmmFees(split.net, config), label);
        // the largest net that fits: one more unit does not
        const next = split.net + 1n;
        assert.ok(next + splitAmmFees(next, config).total > gross, label + ": net is not maximal");
        const estimate = (gross * 10_000n) / (10_000n + totalBps);
        assert.ok(split.net <= estimate && estimate - split.net <= 2n, label + ": net is more than 2 below the estimate");
      }
    }
  });

  await t.test("fractional, negative and out-of-range rates are refused", () => {
    const fractional = { lpFeeBps: 2.5, protocolFeeBps: 2.5, coinCreatorFeeBps: 0 };
    assert.throws(() => splitFromGross(10_000n, fractional), RangeError);

    // research-03 F4 pinned the unchecked rates here: -1% gave a negative fee
    // and a net above the input, and -200% gave a negative net. A total of
    // exactly -100% divided by zero. pumpswap-math-input-validation refuses
    // each of these by name before any arithmetic, as it does any single rate
    // above 10,000 bps.
    for (const lpFeeBps of [-100, -20_000, -10_000, -1, 10_001, 65_535, 1_000_000]) {
      assert.throws(
        () => splitFromGross(10_000n, { lpFeeBps, protocolFeeBps: 0, coinCreatorFeeBps: 0 }),
        { name: "RangeError", message: /fees\.lpFeeBps/ },
        "lpFeeBps " + lpFeeBps,
      );
    }
    // each rate in range, but together above 100%
    const sums: Array<[number, number, number]> = [[9_999, 9_999, 9_999], [10_000, 0, 1], [5_000, 5_000, 1]];
    for (const [lpFeeBps, protocolFeeBps, coinCreatorFeeBps] of sums) {
      assert.throws(
        () => splitFromGross(10_000n, { lpFeeBps, protocolFeeBps, coinCreatorFeeBps }),
        { name: "RangeError", message: /fees must sum to at most 10,000 bps/ },
        lpFeeBps + "/" + protocolFeeBps + "/" + coinCreatorFeeBps,
      );
    }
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
    // at 0% the price is that net alone
    assert.equal(quoteBuyForBase(preReserves, event.baseAmountOut, ZERO_FEES), net);
  });

  await t.test("a zero-fee buy prices the whole payment and books nothing to the virtual reserve", () => {
    const offered = event.quoteAmountIn;
    const free = quoteBuy(preReserves, offered, ZERO_FEES);
    assert.deepEqual(free.fees, { lp: 0n, protocol: 0n, coinCreator: 0n, total: 0n });
    assert.equal(free.netQuote, offered);
    assert.equal(free.userQuoteIn, offered);
    assert.equal(free.quoteIntoPool, offered);
    assert.equal(free.unspentQuote, 0n);
    // floor(base x offered / (effectiveQuote + offered)): more than the 19,063,707 the fees left
    assert.equal(free.baseOut, 19_120_894n);
    assert.equal(free.reservesAfter.base, preReserves.base - free.baseOut);
    assert.equal(free.reservesAfter.quote, preReserves.quote + offered);
    assert.equal(free.reservesAfter.virtualQuote, preReserves.virtualQuote);
  });

  await t.test("quoteBuyForBase rounds up a remainder and nothing else", () => {
    // Synthetic: 1,000 base against 1,000 quote and no virtual depth, at 0%
    // so only the curve leg is priced.
    const pool = { base: 1_000n, quote: 1_000n, virtualQuote: 0n };
    // 500 out needs exactly 500 x 1,000 / 500 = 1,000: nothing to round
    assert.equal(quoteBuyForBase(pool, 500n, ZERO_FEES), 1_000n);
    assert.equal(quoteBuy(pool, 1_000n, ZERO_FEES).baseOut, 500n);
    assert.equal(quoteBuy(pool, 999n, ZERO_FEES).baseOut, 499n);
    // 2 out needs 2 x 1,000 / 998 = 2.004, rounded up against the buyer to 3
    assert.equal(quoteBuyForBase(pool, 2n, ZERO_FEES), 3n);
    assert.equal(quoteBuy(pool, 3n, ZERO_FEES).baseOut, 2n);
    assert.equal(quoteBuy(pool, 2n, ZERO_FEES).baseOut, 1n);
    // fees follow the same rule: an exact product (10,000 at 20/5/75 bps) gets
    // nothing added, and a net of 3 pays three one-unit ceilings
    assert.deepEqual(splitAmmFees(10_000n, DEFAULT_AMM_FEES), { lp: 20n, protocol: 5n, coinCreator: 75n, total: 100n });
    assert.equal(quoteBuyForBase(pool, 2n, DEFAULT_AMM_FEES), 3n + 3n);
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
