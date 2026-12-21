import assert from "node:assert/strict";
import { test } from "node:test";
import { AmountError, PublicKey } from "@bark/solana";
import {
  feeBreakdown,
  initialCurveState,
  invariant,
  quoteBuy,
  quoteBuyForTokens,
  quoteBuyWithBudget,
  quoteSell,
  spotPrice,
  spotPriceExact,
  type CurveParams,
} from "../src/curve.js";
import { deriveBondingCurveAddress } from "../src/derive.js";

const params: CurveParams = {
  initialVirtualTokenReserves: 1_000_000n,
  initialVirtualQuoteReserves: 400_000n,
  initialRealTokenReserves: 600_000n,
  tokenTotalSupply: 900_000n,
  protocolFeeBps: 37,
  creatorFeeBps: 19,
};
const maxU64 = (1n << 64n) - 1n;
const noFees = { protocol: 0n, creator: 0n, total: 0n };

test("launch product uses virtual reserves even before the first deposit", () => {
  const state = initialCurveState(params);
  assert.deepEqual(state, {
    virtualTokenReserves: 1_000_000n,
    virtualQuoteReserves: 400_000n,
    realTokenReserves: 600_000n,
    realQuoteReserves: 0n,
    tokenTotalSupply: 900_000n,
    complete: false,
  });
  assert.equal(invariant(state), 400_000_000_000n);
});

test("two near-u64 reserves retain all 128 product bits", () => {
  const state = { virtualTokenReserves: maxU64, virtualQuoteReserves: maxU64 - 2n };
  assert.equal(invariant(state), 340_282_366_920_938_463_389_587_631_136_930_004_995n);
});

test("an exact round trip restores reserves and charges both fees twice", () => {
  const start = initialCurveState(params);
  const buy = quoteBuy(start, 100_000n, params);
  assert.equal(buy.tokensOut, 200_000n);
  assert.deepEqual(buy.fees, { protocol: 370n, creator: 190n, total: 560n });
  assert.equal(buy.totalCost, 100_560n);
  assert.equal(invariant(buy.state), 400_000_000_000n);
  const sell = quoteSell(buy.state, 200_000n, params);
  assert.equal(sell.grossQuote, 100_000n);
  assert.deepEqual(sell.state, start);
  assert.equal(buy.totalCost - sell.netQuote, 1_120n);
});

test("successive buys raise spot and sells lower it at each step", () => {
  const start = initialCurveState(params);
  const first = quoteBuy(start, 100_000n, params).state;
  const second = quoteBuy(first, 22_222n, params).state;
  const third = quoteSell(second, 17_779n, params).state;
  const fourth = quoteSell(third, 77_777n, params).state;
  assert.equal(spotPrice(start), 0.0004);
  assert.equal(spotPrice(first), 0.000625);
  assert.ok(spotPrice(first) > spotPrice(start));
  assert.ok(spotPrice(second) > spotPrice(first));
  assert.ok(spotPrice(third) < spotPrice(second));
  assert.ok(spotPrice(fourth) < spotPrice(third));
});

test("exact spot distinguishes adjacent quote reserves above Number precision", () => {
  const state = { ...initialCurveState(params), virtualQuoteReserves: maxU64 - 1n };
  const before = spotPriceExact(state);
  const after = spotPriceExact({ ...state, virtualQuoteReserves: maxU64 });
  assert.equal(before.denominator, 1_000_000_000_000_000n);
  assert.equal(after.denominator, before.denominator);
  assert.equal(after.numerator, maxU64 * 1_000_000n);
  assert.equal(after.numerator - before.numerator, 1_000_000n);
});

test("each rounded trade adds exactly its division remainder to the product", () => {
  // For a buy, Δk = input × oldTokens − tokensOut × newQuote.
  // Selling reverses the roles of the reserves.
  let state = initialCurveState(params);
  for (const input of [3n, 101n, 10_001n, 99_999n]) {
    const buy = quoteBuy(state, input, params);
    const quote = state.virtualQuoteReserves + input;
    const remainder = (input * state.virtualTokenReserves) % quote;
    assert.equal(buy.state.virtualQuoteReserves, quote);
    assert.equal(buy.state.realQuoteReserves, state.realQuoteReserves + input);
    assert.equal(invariant(buy.state), invariant(state) + remainder);

    const sell = quoteSell(buy.state, buy.tokensOut, params);
    const tokens = buy.state.virtualTokenReserves + buy.tokensOut;
    const sellRemainder = (buy.tokensOut * quote) % tokens;
    assert.equal(sell.state.virtualTokenReserves, state.virtualTokenReserves);
    assert.equal(sell.state.realTokenReserves, state.realTokenReserves);
    assert.equal(invariant(sell.state), invariant(buy.state) + sellRemainder);
    state = sell.state;
  }
});

test("sell reserves release gross while both rounded fees reduce net", () => {
  const state = quoteBuy(initialCurveState(params), 100_000n, params).state;
  const sell = quoteSell(state, 17_779n, params);
  assert.equal(sell.grossQuote, 10_870n);
  assert.deepEqual(sell.fees, { protocol: 41n, creator: 21n, total: 62n });
  assert.equal(sell.netQuote + sell.fees.protocol + sell.fees.creator, sell.grossQuote);
  assert.equal(state.virtualQuoteReserves - sell.state.virtualQuoteReserves, sell.grossQuote);
  assert.equal(state.realQuoteReserves - sell.state.realQuoteReserves, sell.grossQuote);
});

test("sell proceeds conserve every unit across fee thresholds and large balances", () => {
  // Selling the virtual token balance releases half the virtual quote.
  for (const gross of [2n, 270n, 271n, 526n, 527n, 10_000n, maxU64 / 2n]) {
    const state = {
      ...initialCurveState(params),
      virtualTokenReserves: 800_000n,
      realTokenReserves: 100_000n,
      virtualQuoteReserves: 2n * gross + 1n,
      realQuoteReserves: gross,
    };
    const sell = quoteSell(state, 800_000n, params);
    const fees = feeBreakdown(gross, params);
    assert.equal(sell.grossQuote, gross);
    assert.equal(sell.state.realQuoteReserves, 0n);
    assert.deepEqual(sell.fees, fees);
    assert.equal(fees.total, fees.protocol + fees.creator);
    assert.equal(sell.netQuote + fees.protocol + fees.creator, gross);
    // Rounding adds less than one unit per fee.
    for (const [fee, bps] of [[fees.protocol, 37n], [fees.creator, 19n]] as const) {
      const excess = fee * 10_000n - gross * bps;
      assert.ok(excess >= 0n && excess < 10_000n, `gross=${gross}, bps=${bps}`);
    }
  }
});

test("fees round independently on both sides of a basis point boundary", () => {
  assert.deepEqual(feeBreakdown(1n, params), { protocol: 1n, creator: 1n, total: 2n });
  for (const amount of [9_999n, 10_000n]) {
    assert.deepEqual(feeBreakdown(amount, params), { protocol: 37n, creator: 19n, total: 56n });
  }
  assert.deepEqual(feeBreakdown(10_001n, params), { protocol: 38n, creator: 20n, total: 58n });
});

test("maximum u64 fees preserve each last unit and respect disabled components", () => {
  const protocol = 68_252_953_072_725_341n;
  const creator = 35_048_813_740_048_149n;
  assert.deepEqual(feeBreakdown(maxU64, params), { protocol, creator, total: protocol + creator });
  assert.deepEqual(feeBreakdown(maxU64, { ...params, creatorFeeBps: 0 }), {
    protocol, creator: 0n, total: protocol,
  });
  assert.deepEqual(feeBreakdown(maxU64, { ...params, protocolFeeBps: 0 }), {
    protocol: 0n, creator, total: creator,
  });
});

test("fractional and nonfinite fee rates cannot produce quotes", () => {
  for (const rate of [0.5, NaN, Infinity]) {
    assert.throws(() => feeBreakdown(10_000n, { ...params, protocolFeeBps: rate }), RangeError);
    assert.throws(() => feeBreakdown(10_000n, { ...params, creatorFeeBps: rate }), RangeError);
  }
});

test("an oversized budget pays only for remaining inventory", () => {
  const buy = quoteBuyWithBudget(initialCurveState(params), maxU64, params);
  assert.equal(buy.tokensOut, 600_000n);
  assert.equal(buy.quoteIntoCurve, 600_001n);
  assert.deepEqual(buy.fees, { protocol: 2_221n, creator: 1_141n, total: 3_362n });
  assert.equal(buy.totalCost, 603_363n);
  assert.equal(buy.totalCost + buy.unspent, maxU64);
  assert.equal(buy.state.realTokenReserves, 0n);
  assert.equal(buy.state.complete, true);
  // Exact-output pricing adds one even on exact division.
  assert.equal(invariant(buy.state), 400_000_400_000n);
  assert.throws(() => quoteBuy(buy.state, 1n, params), RangeError);
});

test("zero input moves no reserves and charges no fees", () => {
  const state = Object.freeze(initialCurveState(params));
  assert.deepEqual(feeBreakdown(0n, params), noFees);
  for (const buy of [quoteBuy(state, 0n, params), quoteBuyWithBudget(state, 0n, params)]) {
    assert.equal(buy.tokensOut, 0n);
    assert.equal(buy.quoteIntoCurve, 0n);
    assert.equal(buy.totalCost, 0n);
    assert.equal(buy.unspent, 0n);
    assert.deepEqual(buy.fees, noFees);
    assert.deepEqual(buy.state, state);
  }
  const sell = quoteSell(state, 0n, params);
  assert.equal(sell.grossQuote, 0n);
  assert.equal(sell.netQuote, 0n);
  assert.deepEqual(sell.fees, noFees);
  assert.deepEqual(sell.state, state);
});

test("zero virtual depth yields a zero display price", () => {
  const state = initialCurveState(params);
  assert.equal(spotPrice({ ...state, virtualTokenReserves: 0n }), 0);
  assert.equal(spotPrice({ ...state, virtualQuoteReserves: 0n }), 0);
});

test("a zero sell denominator cannot produce proceeds", () => {
  for (const amount of [0n, 1n, maxU64]) {
    const state = { ...initialCurveState(params), virtualTokenReserves: -amount };
    assert.throws(() => quoteSell(state, amount, params), AmountError);
  }
});

test("buy paths reject nonpositive depth and exhausted inventory", () => {
  const state = initialCurveState(params);
  const noGap = { ...state, realTokenReserves: state.virtualTokenReserves };
  assert.throws(() => quoteBuy(noGap, 1n, params), RangeError);
  for (const field of ["virtualTokenReserves", "virtualQuoteReserves", "realTokenReserves"]) {
    for (const value of [0n, -1n, -maxU64]) {
      const invalid = { ...state, [field]: value };
      assert.throws(() => quoteBuy(invalid, 10n, params), RangeError, field);
      assert.throws(() => quoteBuyWithBudget(invalid, 10n, params), RangeError, field);
      assert.throws(() => quoteBuyForTokens(invalid, 1n, params), RangeError, field);
    }
  }
});

test("negative inputs and impossible exact outputs fail before settlement", () => {
  const state = initialCurveState(params);
  for (const amount of [-1n, -maxU64, -(1n << 128n)]) {
    assert.throws(() => quoteBuy(state, amount, params), RangeError);
    assert.throws(() => quoteBuyWithBudget(state, amount, params), RangeError);
    assert.throws(() => quoteBuyForTokens(state, amount, params), RangeError);
    assert.throws(() => quoteSell(state, amount, params), RangeError);
  }
  for (const amount of [600_001n, maxU64, maxU64 + 1n]) {
    assert.throws(() => quoteBuyForTokens(state, amount, params), RangeError);
  }
});

// PDA inputs are UTF-8 "bonding-curve" and 32 synthetic mint bytes.
// Fixtures 0 and 1 differ only in the final byte.
// Other fixtures count upwards from the seed, wrapping at 256.
const vectors = [
  [0, "XqFtuyf1VXT4MtnWYFf3DtHmP6jDhgmWf3yitGgZWsM", 255],
  [1, "6a4LFmuhp8nomd5ut4WGSLcGuDSJrKKxtT76fiKhKNs1", 254],
  [2, "3bWdss2wBK84ijUi1ePZHSVvgKQFPNLLGHjCvXjkbeHq", 253],
  [3, "CJAZVWsjnYHxCqPwXePeA3VubdMd6tD3BqgXT3m1LLPi", 255],
  [7, "BXe4u8pDaZhYUsTfgsTtXhi4rTcP5KdXgScEC7LgyWkc", 255],
  [9, "C8RWP1EGWMTAzBsJr6jX5D4yp11oFo6KX3SMBAffRi6v", 253],
  [16, "9kXsqnsVLcnKtm2QzMEwp3oq6wJpF8CJMJrWxjYYB9cp", 255],
  [31, "3DZEBYPraBTQRy2njY98HGCdBt7KbZxQdjckGsy5P78X", 253],
  [63, "76Z3NpNzqANL3obbVZo1CeGy3DF7Hva5hFerr6AwbVSg", 255],
  [127, "FbpG7fSXqq7pGQUngwsWCAcFF1khSzyWD2o2ZSFVSAir", 253],
  [128, "FXpqKLs4vopepdUD6NbeiDv9DW3V9xJgMn2hWgXrum2X", 255],
  [255, "E5HS4mFuXbDzKwxG6hFTPU5CGC1fatsV4tsZuCCTnSrY", 255],
] as const;

test("synthetic mints reproduce fixed bonding curve addresses and bumps", async (t) => {
  for (const [seed, address, bump] of vectors) {
    await t.test(`mint fixture ${seed}`, () => {
      const bytes = Uint8Array.from({ length: 32 }, (_, i) => seed + i);
      if (seed < 2) {
        bytes.fill(0);
        bytes[31] = seed;
      }
      const mint = new PublicKey(bytes);
      for (const input of [mint, mint.toBase58(), mint]) {
        const derived = deriveBondingCurveAddress(input);
        assert.equal(derived.address.toBase58(), address);
        assert.equal(derived.bump, bump);
      }
    });
  }
});

test("a truncated mint cannot yield a bonding curve address", () => {
  const shortMint = "1".repeat(31);
  assert.throws(() => deriveBondingCurveAddress(shortMint), /Invalid public key/);
});
