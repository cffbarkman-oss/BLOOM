import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_AMM_FEES,
  effectiveQuote,
  quoteBuy,
  quoteBuyForBase,
  quoteSell,
  spotPrice,
  splitAmmFees,
  splitFromGross,
  type AmmFeeConfig,
  type PoolReserves,
} from "../src/math.js";

// pumpswap-math-input-validation. Synthetic only: hand-made pools and rates,
// offline. Every refusal is matched on its error type and on the field it
// names. An incidental error from deeper in the arithmetic, such as
// BigInt(NaN) or a property read on null, does not pass.

const POOL: PoolReserves = { base: 1_000_000n, quote: 1_000_000n, virtualQuote: 0n };
const ZERO_FEES: AmmFeeConfig = { lpFeeBps: 0, protocolFeeBps: 0, coinCreatorFeeBps: 0 };
const FIELDS = ["lpFeeBps", "protocolFeeBps", "coinCreatorFeeBps"] as const;

/** A malformed value, typed as a careless caller would pass it. */
function bad<T>(value: unknown): T {
  return value as T;
}

function refused(fn: () => unknown, name: "TypeError" | "RangeError", message: RegExp, label = ""): void {
  assert.throws(fn, { name, message }, label);
}

/** Written apart from math.ts: ceil(amount x bps / 10,000) for a non-negative amount. */
function ceilBps(amount: bigint, bps: number): bigint {
  return (amount * BigInt(bps) + 9_999n) / 10_000n;
}

test("effectiveQuote accepts real depth and a signed virtual reserve", () => {
  assert.equal(effectiveQuote(POOL), 1_000_000n);
  assert.equal(effectiveQuote({ base: 1_000n, quote: 1_500n, virtualQuote: 500n }), 2_000n);
  // signed by design: the captured buy's pool runs below its own token account
  assert.equal(effectiveQuote({ base: 1_000n, quote: 1_500n, virtualQuote: -500n }), 1_000n);
  assert.equal(effectiveQuote({ base: 0n, quote: 0n, virtualQuote: 0n }), 0n);
  // exact past u64 and past Number precision
  assert.equal(effectiveQuote({ base: 1n, quote: 2n ** 64n - 1n, virtualQuote: 2n ** 64n }), 2n ** 65n - 1n);
});

test("effectiveQuote refuses reserves that are not an object", () => {
  for (const reserves of [null, undefined, 0, "pool", 1n, true]) {
    refused(() => effectiveQuote(bad(reserves)), "TypeError", /^reserves must be a PoolReserves object$/, String(reserves));
  }
});

test("effectiveQuote refuses a negative or non-bigint base or quote", () => {
  for (const field of ["base", "quote"] as const) {
    const named = new RegExp("^reserves\\." + field + " must be");
    for (const value of [-1n, -(2n ** 64n)]) {
      refused(() => effectiveQuote({ ...POOL, [field]: value }), "RangeError", named, field + " " + value.toString());
    }
    for (const value of [1_000, "1000", undefined, null, Number.NaN]) {
      refused(() => effectiveQuote(bad({ ...POOL, [field]: value })), "TypeError", named, field + " " + String(value));
    }
  }
  // a missing field is not read as zero
  refused(() => effectiveQuote(bad({ quote: 1n, virtualQuote: 0n })), "TypeError", /^reserves\.base must be a bigint$/);
});

test("effectiveQuote refuses a virtual reserve that is not a bigint", () => {
  for (const value of [0, -500, "0", undefined, null]) {
    refused(
      () => effectiveQuote(bad({ ...POOL, virtualQuote: value })),
      "TypeError",
      /^reserves\.virtualQuote must be a bigint$/,
      String(value),
    );
  }
});

test("the pricing helpers refuse a negative quote reserve before pricing", () => {
  // 2,000 virtual units would leave positive depth, so only the check stops these
  const negative: PoolReserves = { base: 1_000n, quote: -1n, virtualQuote: 2_000n };
  const named = /^reserves\.quote must be non-negative$/;
  refused(() => quoteBuy(negative, 10_000n, DEFAULT_AMM_FEES), "RangeError", named);
  refused(() => quoteSell(negative, 10n, DEFAULT_AMM_FEES), "RangeError", named);
  refused(() => quoteBuyForBase(negative, 10n, DEFAULT_AMM_FEES), "RangeError", named);
  refused(() => spotPrice(negative), "RangeError", named);
  // an empty base no longer hides a malformed quote
  refused(() => spotPrice({ base: 0n, quote: -1n, virtualQuote: 0n }), "RangeError", named);
  refused(() => spotPrice(bad(null)), "TypeError", /^reserves must be a PoolReserves object$/);
  assert.equal(spotPrice({ base: 0n, quote: 1n, virtualQuote: 0n }), 0);
});

test("valid fee rates are charged exactly as before", () => {
  assert.deepEqual(DEFAULT_AMM_FEES, { lpFeeBps: 20, protocolFeeBps: 5, coinCreatorFeeBps: 75 });
  const configs: AmmFeeConfig[] = [
    DEFAULT_AMM_FEES,
    ZERO_FEES,
    { lpFeeBps: 25, protocolFeeBps: 5, coinCreatorFeeBps: 0 },
    { lpFeeBps: 1, protocolFeeBps: 1, coinCreatorFeeBps: 1 },
    { lpFeeBps: 10_000, protocolFeeBps: 0, coinCreatorFeeBps: 0 },
    { lpFeeBps: 0, protocolFeeBps: 10_000, coinCreatorFeeBps: 0 },
    { lpFeeBps: 0, protocolFeeBps: 0, coinCreatorFeeBps: 10_000 },
    { lpFeeBps: 3_333, protocolFeeBps: 3_333, coinCreatorFeeBps: 3_334 },
  ];
  const amounts = [0n, 1n, 2n, 3n, 4n, 9_999n, 10_000n, 10_001n, 123_456_789n, 2n ** 64n - 1n, 10n ** 30n];
  for (const rates of configs) {
    for (const amount of amounts) {
      const label = amount.toString() + " at " + rates.lpFeeBps + "/" + rates.protocolFeeBps + "/" + rates.coinCreatorFeeBps;
      const lp = ceilBps(amount, rates.lpFeeBps);
      const protocol = ceilBps(amount, rates.protocolFeeBps);
      const coinCreator = ceilBps(amount, rates.coinCreatorFeeBps);
      assert.deepEqual(splitAmmFees(amount, rates), { lp, protocol, coinCreator, total: lp + protocol + coinCreator }, label);

      const split = splitFromGross(amount, rates);
      assert.equal(split.net + split.fees.total + split.unspent, amount, label);
      assert.deepEqual(split.fees, splitAmmFees(split.net, rates), label);
      assert.equal(split.intoPool, split.net + split.fees.lp, label);
      // the largest net that fits
      const next = split.net + 1n;
      assert.ok(next + splitAmmFees(next, rates).total > amount, label + ": net is not maximal");
    }
  }
  // a 0% configuration charges nothing and spends the whole input on every path
  assert.deepEqual(splitFromGross(7n, ZERO_FEES), {
    net: 7n,
    fees: { lp: 0n, protocol: 0n, coinCreator: 0n, total: 0n },
    intoPool: 7n,
    unspent: 0n,
  });
  assert.equal(quoteSell(POOL, 10_000n, ZERO_FEES).fees.total, 0n);
  assert.equal(quoteBuy(POOL, 10_000n, ZERO_FEES).netQuote, 10_000n);
  assert.equal(quoteBuyForBase(POOL, 1n, ZERO_FEES), 2n);
});

test("splitAmmFees refuses a negative or non-bigint amount", () => {
  // unchecked, -1 at 20/5/75 bps used to charge three one-unit fees
  for (const amount of [-1n, -10_000n, -(10n ** 30n)]) {
    refused(() => splitAmmFees(amount, DEFAULT_AMM_FEES), "RangeError", /^amount must be non-negative$/, amount.toString());
    // charging nothing is no reason to skip the check
    refused(() => splitAmmFees(amount, ZERO_FEES), "RangeError", /^amount must be non-negative$/, amount + " at 0%");
  }
  for (const amount of [1, 1.5, "1", undefined, null]) {
    refused(() => splitAmmFees(bad(amount), DEFAULT_AMM_FEES), "TypeError", /^amount must be a bigint$/, String(amount));
  }
});

test("splitFromGross refuses a negative or non-bigint gross", () => {
  refused(() => splitFromGross(-1n, DEFAULT_AMM_FEES), "RangeError", /^gross must be non-negative$/);
  refused(() => splitFromGross(-1n, ZERO_FEES), "RangeError", /^gross must be non-negative$/, "at 0%");
  for (const gross of [10_000, "10000", undefined, null]) {
    refused(() => splitFromGross(bad(gross), DEFAULT_AMM_FEES), "TypeError", /^gross must be a bigint$/, String(gross));
  }
});

test("a fee config that is not an object is refused", () => {
  for (const fees of [null, undefined, "DEFAULT_AMM_FEES", 100, 100n]) {
    const named = /^fees must be an AmmFeeConfig object$/;
    refused(() => splitAmmFees(10_000n, bad(fees)), "TypeError", named, String(fees));
    refused(() => splitFromGross(10_000n, bad(fees)), "TypeError", named, String(fees));
  }
});

test("every fee rate must be a whole number of bps from 0 to 10,000", () => {
  // -5 bps used to come back as a negative fee; NaN reached BigInt(NaN)
  const outOfRange = [-5, -1, 10_001, 65_535, 2.5, 0.1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 2 ** 53];
  const wrongType = ["20", 20n, undefined, null, true, {}];
  for (const field of FIELDS) {
    const named = new RegExp("^fees\\." + field + " must be");
    for (const value of outOfRange) {
      const fees = bad<AmmFeeConfig>({ ...DEFAULT_AMM_FEES, [field]: value });
      const label = field + " " + String(value);
      refused(() => splitAmmFees(10_000n, fees), "RangeError", named, label);
      refused(() => splitFromGross(10_000n, fees), "RangeError", named, label);
    }
    for (const value of wrongType) {
      const fees = bad<AmmFeeConfig>({ ...DEFAULT_AMM_FEES, [field]: value });
      const label = field + " " + String(value);
      refused(() => splitAmmFees(10_000n, fees), "TypeError", named, label);
      refused(() => splitFromGross(10_000n, fees), "TypeError", named, label);
    }
  }
  // the very example the item names
  refused(() => splitAmmFees(10_000n, { ...DEFAULT_AMM_FEES, lpFeeBps: -5 }), "RangeError", /^fees\.lpFeeBps must be/);
  // negative LP rate with both other components zero (including -10_000 bps zero-denominator)
  for (const lpFeeBps of [-1, -100, -10_000, -20_000]) {
    const fees = { lpFeeBps, protocolFeeBps: 0, coinCreatorFeeBps: 0 };
    const label = "zero-base lpFeeBps " + String(lpFeeBps);
    refused(() => splitAmmFees(10_000n, fees), "RangeError", /^fees\.lpFeeBps must be/, label);
    refused(() => splitFromGross(10_000n, fees), "RangeError", /^fees\.lpFeeBps must be/, label);
  }
});

test("the rates may sum to exactly 10,000 bps but never more", () => {
  const whole = { lpFeeBps: 10_000, protocolFeeBps: 0, coinCreatorFeeBps: 0 };
  assert.deepEqual(splitAmmFees(10_000n, whole), { lp: 10_000n, protocol: 0n, coinCreator: 0n, total: 10_000n });
  assert.deepEqual(splitFromGross(20_000n, whole), {
    net: 10_000n,
    fees: { lp: 10_000n, protocol: 0n, coinCreator: 0n, total: 10_000n },
    intoPool: 20_000n,
    unspent: 0n,
  });
  const thirds = { lpFeeBps: 3_333, protocolFeeBps: 3_333, coinCreatorFeeBps: 3_334 };
  assert.equal(splitAmmFees(10_000n, thirds).total, 10_000n);

  const over: Array<[number, number, number]> = [
    [10_000, 1, 0],
    [0, 5_000, 5_001],
    [3_334, 3_333, 3_334],
    [9_999, 9_999, 9_999],
    [10_000, 10_000, 10_000],
    [10_000, 0, 1],
    [5_000, 5_000, 1],
  ];
  for (const [lpFeeBps, protocolFeeBps, coinCreatorFeeBps] of over) {
    const fees = { lpFeeBps, protocolFeeBps, coinCreatorFeeBps };
    const label = lpFeeBps + "/" + protocolFeeBps + "/" + coinCreatorFeeBps;
    refused(() => splitAmmFees(10_000n, fees), "RangeError", /^fees must sum to at most 10,000 bps$/, label);
    refused(() => splitFromGross(10_000n, fees), "RangeError", /^fees must sum to at most 10,000 bps$/, label);
  }
});

test("a missing rate is refused, never read as zero", () => {
  for (const field of FIELDS) {
    const fees: Record<string, number> = { ...DEFAULT_AMM_FEES };
    delete fees[field];
    const named = new RegExp("^fees\\." + field + " must be a number of bps$");
    refused(() => splitAmmFees(10_000n, bad(fees)), "TypeError", named, field);
    refused(() => splitFromGross(10_000n, bad(fees)), "TypeError", named, field);
  }
});

test("the rates charged are the rates checked", () => {
  // A config whose LP rate turns invalid after the first read. Each rate is
  // read once, so the split matches the plain 20/5/75 bps split.
  function shifty(): { config: AmmFeeConfig; reads: () => number } {
    let reads = 0;
    const config = {
      get lpFeeBps() {
        reads += 1;
        return reads === 1 ? 20 : -20_000;
      },
      protocolFeeBps: 5,
      coinCreatorFeeBps: 75,
    };
    return { config, reads: () => reads };
  }
  for (const gross of [0n, 4n, 10_000n, 37_575_185_568n, 10n ** 30n]) {
    const fromGross = shifty();
    assert.deepEqual(splitFromGross(gross, fromGross.config), splitFromGross(gross, DEFAULT_AMM_FEES), gross.toString());
    assert.equal(fromGross.reads(), 1, gross.toString());

    const fromAmount = shifty();
    assert.deepEqual(splitAmmFees(gross, fromAmount.config), splitAmmFees(gross, DEFAULT_AMM_FEES), gross.toString());
    assert.equal(fromAmount.reads(), 1, gross.toString());
  }
});

test("the quote helpers refuse a bad fee rate rather than quote with it", () => {
  // unchecked, each of these quoted a negative LP fee
  const rebate = { ...DEFAULT_AMM_FEES, lpFeeBps: -5 };
  const named = /^fees\.lpFeeBps must be/;
  refused(() => quoteSell(POOL, 10_000n, rebate), "RangeError", named);
  refused(() => quoteBuy(POOL, 10_000n, rebate), "RangeError", named);
  refused(() => quoteBuyForBase(POOL, 10n, rebate), "RangeError", named);
  refused(() => quoteBuy(POOL, 10_000n, bad(null)), "TypeError", /^fees must be an AmmFeeConfig object$/);
});
