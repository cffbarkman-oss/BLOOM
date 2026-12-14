import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { RaydiumCpmmPool } from "../src/raydium-cpmm.js";
import {
  RAYDIUM_CPMM_FEE_RATE_DENOMINATOR,
  quoteRaydiumCpmmExactIn,
  quoteRaydiumCpmmExactOut,
} from "../src/raydium-cpmm-quote.js";
import type {
  RaydiumCpmmFeeConfig,
  RaydiumCpmmQuote,
  RaydiumCpmmQuoteErrorCode,
  RaydiumCpmmQuoteRequest,
  RaydiumCpmmQuoteResult,
} from "../src/raydium-cpmm-quote.js";

// SYNTHETIC fixtures only: no account was read from any cluster. Addresses are labels, not keys.
// Every expected number below was worked out by hand from the raydium-cp-swap formulas named in the module
// header (ceil fees, floored protocol/fund/creator splits, floored exact-in output, ceiled exact-out input).

const CONFIG = "synthetic-amm-config";
const MINT0 = "synthetic-mint-0";
const MINT1 = "synthetic-mint-1";
const U64_MAX = 0xffff_ffff_ffff_ffffn;

// 0.25% trade fee, 12% and 4% of it to protocol and fund, 0.1% creator fee (applied only when enabled).
const FEES: RaydiumCpmmFeeConfig = {
  address: CONFIG,
  tradeFeeRate: 2_500n,
  protocolFeeRate: 120_000n,
  fundFeeRate: 40_000n,
  creatorFeeRate: 1_000n,
};

function pool(overrides: Partial<RaydiumCpmmPool> = {}): RaydiumCpmmPool {
  return {
    ammConfig: CONFIG,
    poolCreator: "synthetic-creator",
    token0Vault: "synthetic-vault-0",
    token1Vault: "synthetic-vault-1",
    lpMint: "synthetic-lp-mint",
    token0Mint: MINT0,
    token1Mint: MINT1,
    status: 0,
    token0Decimals: 9,
    token1Decimals: 6,
    lpSupply: 1_000_000n,
    creatorFeeOn: 0,
    enableCreatorFee: false,
    creatorFeesToken0: 0n,
    creatorFeesToken1: 0n,
    ...overrides,
  };
}

// Vaults hold 1,000,001,500 and 2,000,000,300 with 1,500 and 300 accrued, so the reserves are 1e9 and 2e9.
function request(overrides: Partial<RaydiumCpmmQuoteRequest> = {}): RaydiumCpmmQuoteRequest {
  return {
    pool: pool(),
    feeConfig: FEES,
    vaults: { token0: 1_000_001_500n, token1: 2_000_000_300n },
    accruedFees: { protocolFeesToken0: 1_000n, protocolFeesToken1: 200n, fundFeesToken0: 500n, fundFeesToken1: 100n },
    inputMint: MINT0,
    amount: 1_000_000n,
    ...overrides,
  };
}

function exactIn(overrides: Partial<RaydiumCpmmQuoteRequest> = {}): RaydiumCpmmQuoteResult {
  return quoteRaydiumCpmmExactIn(request(overrides));
}

function exactOut(overrides: Partial<RaydiumCpmmQuoteRequest> = {}): RaydiumCpmmQuoteResult {
  return quoteRaydiumCpmmExactOut(request(overrides));
}

function quoted(result: RaydiumCpmmQuoteResult): RaydiumCpmmQuote {
  if (!result.ok) assert.fail("expected a quote, got " + result.error.code + ": " + result.error.message);
  assert.equal(result.quote.barkFeeBps, 0);
  assert.equal(result.quote.token2022TransferFee, "not-applied");
  return result.quote;
}

function refused(result: RaydiumCpmmQuoteResult, code: RaydiumCpmmQuoteErrorCode): void {
  if (result.ok) assert.fail("expected refusal " + code + ", got a quote of " + result.quote.amountOut + " out");
  assert.equal(result.error.code, code, result.error.message);
}

describe("Raydium CPMM quote", () => {
  test("exact-in with the creator fee disabled charges the trade fee only", () => {
    // Config creator rate 1,000 is ignored: enable_creator_fee is off. total = ceil(1e6 x 2,500 / 1e6) = 2,500,
    // to curve 997,500, out = floor(997,500 x 2e9 / 1,000,997,500) = 1,993,011.
    const quote = quoted(exactIn());
    assert.equal(quote.kind, "exact-in");
    assert.equal(quote.direction, "zero-for-one");
    assert.equal(quote.inputMint, MINT0);
    assert.equal(quote.outputMint, MINT1);
    assert.equal(quote.reserveIn, 1_000_000_000n);
    assert.equal(quote.reserveOut, 2_000_000_000n);
    assert.equal(quote.amountIn, 1_000_000n);
    assert.equal(quote.amountOut, 1_993_011n);
    assert.equal(quote.tradeFee, 2_500n);
    assert.equal(quote.protocolFee, 300n);
    assert.equal(quote.fundFee, 100n);
    assert.equal(quote.creatorFee, 0n);
    assert.equal(quote.creatorFeeEnabled, false);
    assert.equal(quote.creatorFeeOnInput, true);
    assert.equal(quote.feeConfigAddress, CONFIG);
    assert.equal(quote.reserveInAfter, 1_000_999_600n);
    assert.equal(quote.reserveOutAfter, 1_998_006_989n);
  });

  test("exact-in, creator fee on input: combined fee rounds up, split floors", () => {
    // total = ceil(1,234,567 x 3,500 / 1e6) = ceil(4,320.9845) = 4,321; creator = floor(4,321 x 1,000 / 3,500)
    // = 1,234; trade 3,087; protocol floor(370.44) = 370; fund floor(123.48) = 123; to curve 1,230,246;
    // out = floor(1,230,246 x 2e9 / 1,001,230,246) = 2,457,468.
    const quote = quoted(exactIn({ pool: pool({ enableCreatorFee: true }), amount: 1_234_567n }));
    assert.equal(quote.amountOut, 2_457_468n);
    assert.equal(quote.creatorFee, 1_234n);
    assert.equal(quote.tradeFee, 3_087n);
    assert.equal(quote.protocolFee, 370n);
    assert.equal(quote.fundFee, 123n);
    assert.equal(quote.creatorFeeOnInput, true);
    assert.equal(quote.creatorFeeMint, MINT0);
    assert.equal(quote.reserveInAfter, 1_001_232_840n);
    assert.equal(quote.reserveOutAfter, 1_997_542_532n);
  });

  test("exact-in, creator fee on output: taken from the curve output", () => {
    // OnlyToken1 and token0 in: trade = ceil(3,086.4175) = 3,087; to curve 1,231,480; curve out
    // floor(1,231,480 x 2e9 / 1,001,231,480) = 2,459,930; creator = ceil(2,459.93) = 2,460; out 2,457,470.
    const quote = quoted(exactIn({
      pool: pool({ enableCreatorFee: true, creatorFeeOn: 2 }),
      amount: 1_234_567n,
    }));
    assert.equal(quote.creatorFeeOnInput, false);
    assert.equal(quote.creatorFeeMint, MINT1);
    assert.equal(quote.tradeFee, 3_087n);
    assert.equal(quote.creatorFee, 2_460n);
    assert.equal(quote.amountOut, 2_457_470n);
    assert.equal(quote.reserveInAfter, 1_001_234_074n);
    assert.equal(quote.reserveOutAfter, 1_997_540_070n);
  });

  test("exact-in from token1 with OnlyToken0 takes the creator fee in token0", () => {
    // Reserves swap sides: in 2e9, out 1e9. trade 12,500 (protocol 1,500, fund 500); curve out
    // floor(4,987,500 x 1e9 / 2,004,987,500) = 2,487,546; creator ceil(2,487.546) = 2,488; out 2,485,058.
    const quote = quoted(exactIn({
      pool: pool({ enableCreatorFee: true, creatorFeeOn: 1 }),
      inputMint: MINT1,
      amount: 5_000_000n,
    }));
    assert.equal(quote.direction, "one-for-zero");
    assert.equal(quote.outputMint, MINT0);
    assert.equal(quote.reserveIn, 2_000_000_000n);
    assert.equal(quote.reserveOut, 1_000_000_000n);
    assert.equal(quote.tradeFee, 12_500n);
    assert.equal(quote.protocolFee, 1_500n);
    assert.equal(quote.fundFee, 500n);
    assert.equal(quote.creatorFeeMint, MINT0);
    assert.equal(quote.creatorFee, 2_488n);
    assert.equal(quote.amountOut, 2_485_058n);
    assert.equal(quote.reserveInAfter, 2_004_998_000n);
    assert.equal(quote.reserveOutAfter, 997_512_454n);
  });

  test("exact-out, creator fee on input: ceiled curve input, then grossed up", () => {
    // to curve ceil(1e9 x 1e6 / 1,999,000,000) = 500,251; in = ceil(500,251 x 1e6 / 996,500) = 502,009;
    // total 1,758; creator floor(1,758 x 1,000 / 3,500) = 502; trade 1,256; protocol 150; fund 50.
    const quote = quoted(exactOut({ pool: pool({ enableCreatorFee: true }) }));
    assert.equal(quote.kind, "exact-out");
    assert.equal(quote.amountOut, 1_000_000n);
    assert.equal(quote.amountIn, 502_009n);
    assert.equal(quote.creatorFee, 502n);
    assert.equal(quote.tradeFee, 1_256n);
    assert.equal(quote.protocolFee, 150n);
    assert.equal(quote.fundFee, 50n);
    assert.equal(quote.reserveInAfter, 1_000_501_307n);
    assert.equal(quote.reserveOutAfter, 1_999_000_000n);
  });

  test("exact-out, creator fee on output: output grossed up first", () => {
    // curve out ceil(1e6 x 1e6 / 999,000) = 1,001,002 (creator 1,002); to curve
    // ceil(1e9 x 1,001,002 / 1,998,998,998) = 500,752; in = ceil(500,752 x 1e6 / 997,500) = 502,008.
    const quote = quoted(exactOut({ pool: pool({ enableCreatorFee: true, creatorFeeOn: 2 }) }));
    assert.equal(quote.creatorFeeOnInput, false);
    assert.equal(quote.creatorFee, 1_002n);
    assert.equal(quote.amountIn, 502_008n);
    assert.equal(quote.tradeFee, 1_256n);
    assert.equal(quote.protocolFee, 150n);
    assert.equal(quote.fundFee, 50n);
    assert.equal(quote.reserveInAfter, 1_000_501_808n);
    assert.equal(quote.reserveOutAfter, 1_998_998_998n);
  });

  test("creator fee side follows creator_fee_on and the trade direction", () => {
    // states/pool.rs is_creator_fee_on_input: BothToken always input; OnlyToken0 input only when token0 goes
    // in; OnlyToken1 input only when token1 goes in.
    const table: [number, string, boolean][] = [
      [0, MINT0, true], [0, MINT1, true],
      [1, MINT0, true], [1, MINT1, false],
      [2, MINT0, false], [2, MINT1, true],
    ];
    for (const [creatorFeeOn, inputMint, onInput] of table) {
      const quote = quoted(exactIn({ pool: pool({ creatorFeeOn, enableCreatorFee: true }), inputMint }));
      assert.equal(quote.creatorFeeOnInput, onInput, "mode " + creatorFeeOn + " from " + inputMint);
      assert.equal(quote.creatorFeeMint, onInput ? inputMint : quote.outputMint);
      assert.ok(quote.creatorFee > 0n);
    }
  });

  test("accrued creator fees from the decoded pool are not liquidity", () => {
    const base = quoted(exactIn());
    const withCreatorFees = quoted(exactIn({
      pool: pool({ creatorFeesToken0: 7_000n, creatorFeesToken1: 9_000n }),
      vaults: { token0: 1_000_008_500n, token1: 2_000_009_300n },
    }));
    assert.deepEqual(withCreatorFees, base);
  });

  test("a zero-fee venue config quotes with no fees and Bark at 0 bps", () => {
    const zero: RaydiumCpmmFeeConfig = {
      address: CONFIG,
      tradeFeeRate: 0n,
      protocolFeeRate: 0n,
      fundFeeRate: 0n,
      creatorFeeRate: 0n,
    };
    const zeroIn = quoted(exactIn({ feeConfig: zero, pool: pool({ creatorFeeOn: 2 }) }));
    // floor(1e6 x 2e9 / 1,001,000,000) = 1,998,001
    assert.equal(zeroIn.amountOut, 1_998_001n);
    assert.equal(zeroIn.tradeFee + zeroIn.protocolFee + zeroIn.fundFee + zeroIn.creatorFee, 0n);
    const zeroOut = quoted(exactOut({ feeConfig: zero, pool: pool({ creatorFeeOn: 2 }), amount: 1_998_001n }));
    // ceil(1e9 x 1,998,001 / 1,998,001,999) = 1,000,000
    assert.equal(zeroOut.amountIn, 1_000_000n);
    assert.equal(zeroOut.tradeFee + zeroOut.creatorFee, 0n);
  });

  test("an input-side fee split over a 0 total rate is refused like the program", () => {
    // calculator.rs split_creator_fee divides by tradeFeeRate + creatorFeeRate; at 0 the swap fails.
    const zero: RaydiumCpmmFeeConfig = {
      address: CONFIG,
      tradeFeeRate: 0n,
      protocolFeeRate: 0n,
      fundFeeRate: 0n,
      creatorFeeRate: 5_000n,
    };
    refused(exactIn({ feeConfig: zero }), "fee-split-undefined");
    refused(exactOut({ feeConfig: zero }), "fee-split-undefined");
    // With the creator fee enabled the total rate is 5,000 and the split is defined.
    const enabled = quoted(exactIn({ feeConfig: zero, pool: pool({ enableCreatorFee: true }) }));
    assert.equal(enabled.tradeFee, 0n);
    assert.equal(enabled.creatorFee, 5_000n);
  });

  test("unknown fee config is refused, never priced at 0", () => {
    refused(exactIn({ feeConfig: null }), "unknown-fee-config");
    refused(exactOut({ feeConfig: null }), "unknown-fee-config");
    refused(exactIn({ feeConfig: { ...FEES, address: "synthetic-other-config" } }), "unknown-fee-config");
    const numberRate = { ...FEES, tradeFeeRate: 2_500 } as unknown as RaydiumCpmmFeeConfig;
    refused(exactIn({ feeConfig: numberRate }), "unknown-fee-config");
    refused(exactIn({ feeConfig: { ...FEES, fundFeeRate: -1n } }), "unknown-fee-config");
    refused(exactIn({ feeConfig: { ...FEES, protocolFeeRate: U64_MAX + 1n } }), "unknown-fee-config");
    // Program bounds: trade + creator below 1e6, protocol + fund at most 1e6.
    refused(exactIn({ feeConfig: { ...FEES, tradeFeeRate: 999_000n } }), "unknown-fee-config");
    quoted(exactIn({ feeConfig: { ...FEES, tradeFeeRate: 998_999n } }));
    refused(exactIn({ feeConfig: { ...FEES, fundFeeRate: 880_001n } }), "unknown-fee-config");
    quoted(exactIn({ feeConfig: { ...FEES, fundFeeRate: 880_000n } }));
    refused(exactIn({ pool: pool({ creatorFeeOn: 3 }) }), "unknown-fee-config");
    const flag = pool({ enableCreatorFee: 1 as unknown as boolean });
    refused(exactIn({ pool: flag }), "unknown-fee-config");
  });

  test("zero reserves and vaults below their accrued fees are refused", () => {
    refused(exactIn({ vaults: { token0: 1_500n, token1: 2_000_000_300n } }), "zero-reserve");
    refused(exactOut({ vaults: { token0: 1_000_001_500n, token1: 300n } }), "zero-reserve");
    refused(exactIn({ vaults: { token0: 1_499n, token1: 2_000_000_300n } }), "insufficient-vault");
    const creatorOwed = pool({ creatorFeesToken1: 1n });
    refused(exactIn({ pool: creatorOwed, vaults: { token0: 1_000_001_500n, token1: 300n } }), "insufficient-vault");
  });

  test("overflow anywhere above u64 is refused", () => {
    refused(exactIn({ amount: U64_MAX + 1n }), "overflow");
    refused(exactIn({ vaults: { token0: U64_MAX + 1n, token1: 2_000_000_300n } }), "overflow");
    const owed = { protocolFeesToken0: U64_MAX, protocolFeesToken1: 0n, fundFeesToken0: 1n, fundFeesToken1: 0n };
    refused(exactIn({ accruedFees: owed, vaults: { token0: U64_MAX, token1: 2_000_000_000n } }), "overflow");
    const noFeesOwed = { protocolFeesToken0: 0n, protocolFeesToken1: 0n, fundFeesToken0: 0n, fundFeesToken1: 0n };
    // The input vault cannot take amountIn without passing u64 (the output, 8, is not the problem).
    const fullVault = request({ accruedFees: noFeesOwed, vaults: { token0: U64_MAX - 5n, token1: U64_MAX } });
    refused(quoteRaydiumCpmmExactIn({ ...fullVault, amount: 10n }), "overflow");
    // An amount of 5 fills the vault to exactly u64 max: fee 1, curve in 4, out 4.
    assert.equal(quoted(quoteRaydiumCpmmExactIn({ ...fullVault, amount: 5n })).amountOut, 4n);
    // Exact-out: to curve ceil((u64 max - 10) x 1 / 1) fits, its fee gross-up does not.
    const deep = request({ accruedFees: noFeesOwed, vaults: { token0: U64_MAX - 10n, token1: 2n }, amount: 1n });
    refused(quoteRaydiumCpmmExactOut(deep), "overflow");
  });

  test("bad amounts, unknown mints and disabled swaps are refused", () => {
    refused(exactIn({ amount: 0n }), "zero-amount");
    refused(exactOut({ amount: 0n }), "zero-amount");
    refused(exactIn({ amount: -1n }), "invalid-amount");
    refused(exactIn({ amount: 5 as unknown as bigint }), "invalid-amount");
    refused(exactIn({ vaults: { token0: -1n, token1: 2_000_000_300n } }), "invalid-amount");
    refused(exactIn({ inputMint: "synthetic-other-mint" }), "unknown-mint");
    refused(exactIn({ pool: pool({ status: 4 }) }), "swap-disabled");
    refused(exactOut({ pool: pool({ status: 7 }) }), "swap-disabled");
    // Deposit and withdraw disabled (bits 0 and 1) still allows swaps.
    quoted(exactIn({ pool: pool({ status: 3 }) }));
  });

  test("dust exact-in and exact-out at the reserve are refused", () => {
    // ceil(1 x 2,500 / 1e6) = 1 takes the whole unit, so nothing reaches the curve.
    refused(exactIn({ amount: 1n }), "zero-output");
    refused(exactOut({ amount: 2_000_000_000n }), "exceeds-reserve");
    // One unit below the reserve still quotes when the creator fee is on the input side ...
    quoted(exactOut({ amount: 1_999_999_999n }));
    // ... but an output-side creator fee pushes the curve output past it.
    const onOutput = pool({ enableCreatorFee: true, creatorFeeOn: 2 });
    refused(exactOut({ pool: onOutput, amount: 1_999_999_999n }), "exceeds-reserve");
  });

  test("reserves after a swap match the next quote on updated vaults", () => {
    for (const creatorFeeOn of [0, 2]) {
      const first = request({ pool: pool({ enableCreatorFee: true, creatorFeeOn }), amount: 1_234_567n });
      const one = quoted(quoteRaydiumCpmmExactIn(first));
      const onInput = one.creatorFeeOnInput;
      const next = request({
        pool: pool({
          enableCreatorFee: true,
          creatorFeeOn,
          creatorFeesToken0: onInput ? one.creatorFee : 0n,
          creatorFeesToken1: onInput ? 0n : one.creatorFee,
        }),
        vaults: { token0: first.vaults.token0 + one.amountIn, token1: first.vaults.token1 - one.amountOut },
        accruedFees: {
          ...first.accruedFees,
          protocolFeesToken0: first.accruedFees.protocolFeesToken0 + one.protocolFee,
          fundFeesToken0: first.accruedFees.fundFeesToken0 + one.fundFee,
        },
      });
      const two = quoted(quoteRaydiumCpmmExactIn(next));
      assert.equal(two.reserveIn, one.reserveInAfter);
      assert.equal(two.reserveOut, one.reserveOutAfter);
    }
  });

  test("the product never shrinks and exact-out covers its own amount", () => {
    const amounts = [1n, 2n, 3n, 999n, 1_000n, 4_001n, 77_777n, 1_000_000n, 123_456_789n, 999_999_999n];
    let checked = 0;
    for (const creatorFeeOn of [0, 1, 2]) {
      for (const inputMint of [MINT0, MINT1]) {
        for (const amount of amounts) {
          const shape = request({ pool: pool({ enableCreatorFee: true, creatorFeeOn }), inputMint, amount });
          const outResult = quoteRaydiumCpmmExactOut(shape);
          if (!outResult.ok) {
            // Only 999,999,999 out of a 1e9 reserve with the creator fee on the output side.
            assert.equal(outResult.error.code, "exceeds-reserve");
            assert.equal(amount, 999_999_999n);
            continue;
          }
          checked += 1;
          const out = outResult.quote;
          assert.ok(out.reserveInAfter * out.reserveOutAfter >= out.reserveIn * out.reserveOut);
          // Paying the exact-out input as an exact-in amount receives at least the requested output.
          const back = quoted(quoteRaydiumCpmmExactIn({ ...shape, amount: out.amountIn }));
          assert.ok(back.amountOut >= amount, "mode " + creatorFeeOn + " amount " + amount);
          assert.ok(back.reserveInAfter * back.reserveOutAfter >= back.reserveIn * back.reserveOut);
        }
      }
    }
    // 60 shapes; the one exceeds-reserve case is OnlyToken0 from token1 (creator fee on the 1e9 output side).
    assert.equal(checked, 59);
    assert.equal(RAYDIUM_CPMM_FEE_RATE_DENOMINATOR, 1_000_000n);
  });
});
