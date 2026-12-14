import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { fromHex } from "@bark/solana";
import { decodeBondingCurve } from "../src/accounts.js";
import {
  DEFAULT_CURVE_PARAMS,
  completionQuoteReserves,
  initialCurveState,
  quoteBuy,
  quoteSell,
  type CurveParams,
  type CurveState,
} from "../src/curve.js";
import { curveGraduation, formatGraduation, type CurveGraduation } from "../src/progress.js";
import { TRADE_CAPTURE } from "./fixtures.js";

/**
 * Expected numbers come from a separate exact-integer model of the same rule
 * (Python, floor(rT x vQ / (vT - rT)) + 1 and the curve.ts buy rounding), not
 * from the code under test. Curves are synthetic unless they say otherwise.
 */

const SOL = 1_000_000_000n;
const ZERO_FEES: CurveParams = { ...DEFAULT_CURVE_PARAMS, protocolFeeBps: 0, creatorFeeBps: 0 };
const CURVE = "DGfgKzvaiBnU3nfPywB952u3QAeCBAsDySXtPDgMn5GB";

/** Quote into a fresh curve that takes every real token (curve.test.ts FINAL_BUY_COST). */
const FRESH_QUOTE_TO_GRADUATE = 85_005_359_057n;

function bonding(graduation: CurveGraduation): Extract<CurveGraduation, { status: "bonding" }> {
  assert.equal(graduation.status, "bonding");
  return graduation as Extract<CurveGraduation, { status: "bonding" }>;
}

describe("curveGraduation", () => {
  test("a fresh curve is at 0% and needs the full buy-out", () => {
    const result = bonding(curveGraduation(initialCurveState()));
    assert.equal(result.quoteRaised, 0n);
    assert.equal(result.quoteToGraduate, FRESH_QUOTE_TO_GRADUATE);
    assert.deepEqual(result.progress, { numerator: 0n, denominator: FRESH_QUOTE_TO_GRADUATE });
    assert.equal(formatGraduation(result), "0.00%");
    // the final buy rounds up, so the exact target is one above the derived threshold
    assert.equal(FRESH_QUOTE_TO_GRADUATE, completionQuoteReserves() + 1n);
  });

  test("a mid curve after a 40 SOL buy", () => {
    const state = quoteBuy(initialCurveState(), 40n * SOL, ZERO_FEES).state;
    assert.equal(state.realTokenReserves, 179_957_142_857_143n);
    const result = bonding(curveGraduation(state));
    assert.equal(result.quoteRaised, 40n * SOL);
    assert.equal(result.quoteToGraduate, 45_005_359_057n);
    assert.deepEqual(result.progress, { numerator: 40n * SOL, denominator: 85_005_359_057n });
    assert.equal(formatGraduation(result), "47.05%");
    assert.equal(formatGraduation(result, 4), "47.0558%");
    assert.equal(formatGraduation(result, 0), "47%");
  });

  test("small synthetic reserves, checked by hand", () => {
    // floor(400 x 2,000 / (1,000 - 400)) + 1 = 1,333 + 1
    const result = bonding(curveGraduation({
      virtualTokenReserves: 1_000n,
      virtualQuoteReserves: 2_000n,
      realTokenReserves: 400n,
      realQuoteReserves: 1_000n,
      complete: false,
    }));
    assert.equal(result.quoteToGraduate, 1_334n);
    assert.deepEqual(result.progress, { numerator: 1_000n, denominator: 2_334n });
    assert.equal(formatGraduation(result), "42.84%");
    assert.equal(formatGraduation(result, 4), "42.8449%");
  });

  test("the recorded 166-byte curve decodes to 10.76%", () => {
    // recorded account bytes (fixtures.ts TRADE_CAPTURE), not synthetic
    const curve = decodeBondingCurve(CURVE, fromHex(TRADE_CAPTURE.bondingCurveHex));
    const result = bonding(curveGraduation(curve));
    assert.equal(result.quoteRaised, 9_147_553_199n);
    assert.equal(result.quoteToGraduate, 75_857_807_550n);
    assert.deepEqual(result.progress, { numerator: 9_147_553_199n, denominator: 85_005_360_749n });
    assert.equal(formatGraduation(result), "10.76%");
    assert.equal(formatGraduation(result, 4), "10.7611%");
  });

  test("one lamport short of graduating never reads 100%", () => {
    const short = quoteBuy(initialCurveState(), FRESH_QUOTE_TO_GRADUATE - 1n, ZERO_FEES).state;
    assert.equal(short.complete, false);
    assert.equal(short.realTokenReserves, 1_962n);
    const result = bonding(curveGraduation(short));
    assert.equal(result.quoteToGraduate, 1n);
    assert.deepEqual(result.progress, { numerator: 85_005_359_056n, denominator: 85_005_359_057n });
    assert.equal(formatGraduation(result), "99.99%");
    assert.equal(formatGraduation(result, 10), "99.9999999988%");
    assert.equal(formatGraduation(result, 0), "99%");

    // that last lamport takes the remaining 1,962 tokens and completes the curve
    const last = quoteBuy(short, result.quoteToGraduate, ZERO_FEES);
    assert.equal(last.tokensOut, 1_962n);
    assert.equal(last.completesCurve, true);
    assert.equal(curveGraduation(last.state).status, "graduated");
  });

  test("quoteToGraduate completes the curve and one lamport less does not", () => {
    let state: CurveState = initialCurveState();
    for (const amount of [SOL, 7n * SOL, 13n * SOL, 29n * SOL, 33n * SOL]) {
      state = quoteBuy(state, amount, ZERO_FEES).state;
      const { quoteToGraduate } = bonding(curveGraduation(state));
      assert.equal(quoteBuy(state, quoteToGraduate, ZERO_FEES).completesCurve, true);
      assert.equal(quoteBuy(state, quoteToGraduate - 1n, ZERO_FEES).completesCurve, false);
    }
  });

  test("a complete flag reports graduated whatever the reserves say", () => {
    const fresh = initialCurveState();
    const bought = quoteBuy(fresh, 100n * SOL, ZERO_FEES).state;
    assert.equal(bought.complete, true);
    for (const curve of [
      bought,
      { ...fresh, complete: true },
      // reserves emptied after migration, flag kept
      { ...fresh, virtualTokenReserves: 0n, virtualQuoteReserves: 0n, realTokenReserves: 0n, realQuoteReserves: 0n, complete: true },
      // the flag alone is enough; nothing else is read
      { complete: true },
    ]) {
      const result = curveGraduation(curve);
      assert.deepEqual(result, {
        status: "graduated",
        progress: { numerator: 1n, denominator: 1n },
        quoteToGraduate: 0n,
      });
      assert.equal(formatGraduation(result), "100.00%");
      assert.equal(formatGraduation(result, 0), "100%");
    }
  });

  test("a decoded legacy curve with the complete byte set", () => {
    // synthetic: the recorded 49-byte prefix with the complete flag (offset 48) set
    const data = fromHex(TRADE_CAPTURE.bondingCurveHex).slice(0, 49);
    assert.equal(data[48], 0);
    data[48] = 1;
    const curve = decodeBondingCurve(CURVE, data);
    assert.equal(curve.layout, "v1");
    assert.equal(curveGraduation(curve).status, "graduated");
  });

  test("missing fields report unknown and name each field", () => {
    const fresh = initialCurveState();
    const cases: [Parameters<typeof curveGraduation>[0], string[]][] = [
      [{}, ["complete", "virtualTokenReserves", "virtualQuoteReserves", "realTokenReserves", "realQuoteReserves"]],
      [{ ...fresh, realQuoteReserves: null }, ["realQuoteReserves"]],
      [{ ...fresh, complete: undefined }, ["complete"]],
      [{ ...fresh, complete: null, virtualQuoteReserves: undefined }, ["complete", "virtualQuoteReserves"]],
      // a number from an untyped record is not a reserve amount
      [{ ...fresh, realTokenReserves: 5 as unknown as bigint }, ["realTokenReserves"]],
      [{ ...fresh, complete: "false" as unknown as boolean }, ["complete"]],
    ];
    for (const [curve, missing] of cases) {
      const result = curveGraduation(curve);
      assert.deepEqual(result, { status: "unknown", reason: "missing-fields", missing });
      assert.equal(formatGraduation(result), "unknown");
    }
  });

  test("reserves that contradict an open curve report unknown", () => {
    const fresh = initialCurveState();
    const done = quoteBuy(fresh, 100n * SOL, ZERO_FEES).state;
    // the curve model lets a sell overdraw the real quote (curve.test.ts, research-03 F3)
    const overdrawn = quoteSell(fresh, 1_000_000_000_000n, ZERO_FEES).state;
    assert.ok(overdrawn.realQuoteReserves < 0n);
    for (const curve of [
      // no real tokens left, but the flag says open
      { ...done, complete: false },
      overdrawn,
      { ...fresh, virtualQuoteReserves: 0n },
      { ...fresh, realTokenReserves: fresh.virtualTokenReserves },
      { ...fresh, realTokenReserves: -1n },
    ]) {
      const result = curveGraduation(curve);
      assert.deepEqual(result, { status: "unknown", reason: "inconsistent-reserves" });
      assert.equal(formatGraduation(result), "unknown");
    }
  });

  test("formatGraduation refuses a bad digit count", () => {
    const result = curveGraduation(initialCurveState());
    for (const digits of [-1, 1.5, 19, Number.NaN]) {
      assert.throws(() => formatGraduation(result, digits), RangeError);
    }
    assert.equal(formatGraduation(result, 18), "0.000000000000000000%");
  });
});
