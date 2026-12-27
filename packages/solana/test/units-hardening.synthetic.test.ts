import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  AmountError,
  applyBps,
  formatAmount,
  lamportsToSol,
  mulDivCeil,
  mulDivFloor,
  parseAmount,
  ratio,
  solToLamports,
  toNumber,
} from "../src/units.js";

// Synthetic inputs only. Nothing here reads a chain, a file or the environment.

/** Pass a deliberately mistyped value through the typed signatures. */
const bad = (value: unknown): never => value as never;

/** Accepts only an AmountError carrying this message. */
const amountError = (message: RegExp) => (error: unknown): boolean => {
  assert.ok(error instanceof AmountError, "expected AmountError, got " + String(error));
  assert.equal(error.name, "AmountError");
  assert.match(error.message, message);
  return true;
};

const DECIMALS = /^Decimals must be an integer from 0 to 1024$/;
const BASE_UNITS = /^Amount must be a bigint in base units$/;
const HUGE = 10n ** 400n;

/** Decimals values that must be refused before any padding or power is built. */
const BAD_DECIMALS: unknown[] = [
  -1, -255, 1.5, 0.1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY,
  1_025, 4_096, 1e9, 2 ** 31, 2 ** 53, Number.MAX_VALUE,
  "6", "", 6n, null, undefined, true, {}, [6], Symbol("decimals"),
];

/** Values that are not bigint base units. */
const NOT_BIGINT: unknown[] = [
  100, 0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "100", "", null, undefined, true, {}, [1n],
  Symbol("amount"), { valueOf: () => 1n },
];

describe("parseAmount refuses malformed input with AmountError", () => {
  test("non-string values are refused", () => {
    const values: unknown[] = [
      1, 0, 1.5, 1n, Number.NaN, null, undefined, true, {}, [], ["1"], Symbol("value"),
      { toString: () => "1", trim: () => "1" },
    ];
    for (const value of values) {
      assert.throws(() => parseAmount(bad(value), 6), amountError(/^Amount must be a decimal string$/));
    }
  });

  test("decimals outside 0..1024 or not a safe integer are refused", () => {
    for (const decimals of BAD_DECIMALS) {
      assert.throws(() => parseAmount("1", bad(decimals)), amountError(DECIMALS));
      // The decimals check runs first, so a wrong value type cannot mask it.
      assert.throws(() => parseAmount(bad(1), bad(decimals)), amountError(DECIMALS));
    }
  });

  test("the decimals boundary is inclusive at 0 and 1024", () => {
    assert.equal(parseAmount("7", 0), 7n);
    assert.equal(parseAmount("7", -0), 7n);
    assert.equal(parseAmount("1", 36), 10n ** 36n);
    assert.equal(parseAmount("1", 37), 10n ** 37n);
    assert.equal(parseAmount("1", 255), 10n ** 255n);
    assert.equal(parseAmount("1", 256), 10n ** 256n);
    assert.equal(parseAmount("1", 425), 10n ** 425n);
    assert.equal(parseAmount("1", 1_024), 10n ** 1_024n);
    assert.equal(parseAmount("0." + "0".repeat(1_023) + "1", 1_024), 1n);
    assert.equal(parseAmount("-0." + "0".repeat(1_023) + "1", 1_024), -1n);
    assert.throws(() => parseAmount("0." + "0".repeat(1_024) + "1", 1_024), amountError(/more than 1024 decimal places/));
    assert.throws(() => parseAmount("1", 1_025), amountError(DECIMALS));
  });

  test("valid strings keep their exact base-unit value", () => {
    assert.equal(parseAmount("1.5", 6), 1_500_000n);
    assert.equal(parseAmount(" 2.25 ", 2), 225n);
    assert.equal(parseAmount(".5", 1), 5n);
    assert.equal(parseAmount("5.", 1), 50n);
    assert.equal(parseAmount("-0", 9), 0n);
    assert.equal(parseAmount("18446744073709551615", 0), 18_446_744_073_709_551_615n);
    for (const text of ["", " ", ".", "-", "-.", "1e3", "+1", "0x10", "1.2.3", "--1", "1 000"]) {
      assert.throws(() => parseAmount(text, 6), amountError(/^Invalid decimal amount: /));
    }
  });

  test("solToLamports keeps its exact nine-decimal behaviour", () => {
    assert.equal(solToLamports("1.000000001"), 1_000_000_001n);
    assert.throws(() => solToLamports(bad(1)), amountError(/^SOL amount must be a decimal string$/));
  });
});

describe("formatAmount and toNumber refuse malformed input", () => {
  test("non-bigint amounts are refused", () => {
    for (const amount of NOT_BIGINT) {
      assert.throws(() => formatAmount(bad(amount), 6), amountError(BASE_UNITS));
      assert.throws(() => toNumber(bad(amount), 6), amountError(BASE_UNITS));
    }
  });

  test("decimals outside 0..1024 or not a safe integer are refused", () => {
    for (const decimals of BAD_DECIMALS) {
      assert.throws(() => formatAmount(100n, bad(decimals)), amountError(DECIMALS));
      assert.throws(() => formatAmount(100n, bad(decimals), { trim: false }), amountError(DECIMALS));
      assert.throws(() => toNumber(100n, bad(decimals)), amountError(DECIMALS));
    }
  });

  test("format options must be an object holding boolean flags", () => {
    for (const options of [null, 0, 1, "trim", true, Symbol("options"), 1n]) {
      assert.throws(() => formatAmount(1n, 6, bad(options)), amountError(/^Format options must be an object$/));
    }
    for (const options of [{ trim: "no" }, { trim: 0 }, { grouping: 1 }, { grouping: "yes" }, { trim: true, grouping: {} }]) {
      assert.throws(() => formatAmount(1n, 6, bad(options)), amountError(/^Format options trim and grouping must be booleans$/));
    }
  });

  test("valid input formats exactly at the decimals boundary", () => {
    assert.equal(formatAmount(1_500_000n, 6), "1.5");
    assert.equal(formatAmount(1_500_000n, 6, undefined), "1.5");
    assert.equal(formatAmount(1_500_000n, 6, {}), "1.5");
    assert.equal(formatAmount(1_500_000n, 6, { trim: false }), "1.500000");
    assert.equal(formatAmount(-1_234_567_000n, 3, { grouping: true }), "-1,234,567");
    assert.equal(formatAmount(7n, -0), "7");
    assert.equal(formatAmount(1n, 255), "0." + "0".repeat(254) + "1");
    assert.equal(formatAmount(10n ** 255n, 255), "1");
    assert.equal(formatAmount(-(10n ** 255n), 255, { trim: false }), "-1." + "0".repeat(255));
    assert.equal(formatAmount(1n, 1_024), "0." + "0".repeat(1_023) + "1");
    assert.equal(formatAmount(10n ** 1_024n, 1_024), "1");
    assert.equal(formatAmount(-(10n ** 1_024n), 1_024, { trim: false }), "-1." + "0".repeat(1_024));
    // @bark/market prints terminating candle prices with up to 425 digits and recurring ones with up to 157.
    // A base size of 2^425 is the worst terminating case.
    const marketPrice = formatAmount(5n ** 425n, 425);
    assert.equal(marketPrice, "0." + (5n ** 425n).toString().padStart(425, "0"));
    assert.equal(marketPrice.length, 427);
    assert.equal(parseAmount(marketPrice, 425), 5n ** 425n);
    assert.equal(formatAmount(3n, 157), "0." + "0".repeat(156) + "3");
  });

  test("format and parse round-trip at every u8 decimals value, at 425 and at 1024", () => {
    const amounts = [0n, 1n, -1n, 9_007_199_254_740_993n, -(10n ** 300n) - 7n];
    const decimalsValues = [...Array.from({ length: 256 }, (_, index) => index), 425, 1_024];
    for (const decimals of decimalsValues) {
      for (const amount of amounts) {
        for (const trim of [true, false]) {
          assert.equal(parseAmount(formatAmount(amount, decimals, { trim }), decimals), amount);
        }
      }
    }
  });

  test("toNumber gives a finite display number for safe amounts up to 1024 decimals", () => {
    assert.equal(toNumber(1_500_000n, 6), 1.5);
    assert.equal(toNumber(-25n, 1), -2.5);
    assert.equal(toNumber(42n, 0), 42);
    assert.equal(toNumber(42n, -0), 42);
    const tiny = toNumber(1n, 255);
    assert.ok(Number.isFinite(tiny) && tiny > 0 && tiny < 1e-254, "got " + tiny);
    assert.equal(toNumber(9_007_199_254_740_991n, 1_024), 0);
  });
});

describe("lamportsToSol and mulDiv refuse non-bigint operands", () => {
  test("lamportsToSol refuses a number instead of rounding it", () => {
    assert.equal(lamportsToSol(2_500_000_000n), 2.5);
    for (const lamports of NOT_BIGINT) {
      assert.throws(() => lamportsToSol(bad(lamports)), amountError(BASE_UNITS));
    }
  });

  test("mulDiv refuses numbers that would return a fraction", () => {
    const operands = /^mulDiv operands must be bigints$/;
    for (const mulDiv of [mulDivFloor, mulDivCeil]) {
      assert.throws(() => mulDiv(bad(10), bad(3), bad(4)), amountError(operands));
      assert.throws(() => mulDiv(10n, bad(3), 4n), amountError(operands));
      assert.throws(() => mulDiv(10n, 3n, bad(4)), amountError(operands));
      // A number zero divisor must not pass the bigint zero check.
      assert.throws(() => mulDiv(1n, 1n, bad(0)), amountError(operands));
      assert.throws(() => mulDiv(bad("10"), 3n, 4n), amountError(operands));
      assert.throws(() => mulDiv(1n, 1n, 0n), amountError(/^Division by zero$/));
    }
    assert.equal(mulDivFloor(10n, 3n, 4n), 7n);
    assert.equal(mulDivCeil(10n, 3n, 4n), 8n);
  });
});

describe("applyBps refuses malformed amount, rate and rounding", () => {
  test("non-bigint amounts are refused", () => {
    for (const amount of NOT_BIGINT) {
      assert.throws(() => applyBps(bad(amount), 100), amountError(BASE_UNITS));
    }
  });

  test("rates that are not a bigint or safe integer are refused", () => {
    const rates: unknown[] = [
      Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 1.5, 0.5, -0.5, 2 ** 53, -(2 ** 53),
      "100", "", null, undefined, true, {}, [100], Symbol("bps"),
    ];
    for (const bps of rates) {
      for (const rounding of ["floor", "ceil"] as const) {
        assert.throws(() => applyBps(1_000_000n, bad(bps), rounding), amountError(/^Basis points must be a bigint or a safe integer$/));
      }
    }
  });

  test("rounding other than floor or ceil is refused", () => {
    for (const rounding of ["round", "FLOOR", "Ceil", "ceiling", "", " floor", null, 0, 1, true, {}, Symbol("ceil")]) {
      assert.throws(() => applyBps(1_000_000n, 100, bad(rounding)), amountError(/^Rounding must be "floor" or "ceil"$/));
    }
  });

  test("valid rates keep exact rounding, zero and the negative refusal", () => {
    // Bark's own fee is 0 bps: a zero rate stays valid and charges nothing.
    for (const zero of [0, -0, 0n]) {
      assert.equal(applyBps(1_000_000n, zero), 0n);
      assert.equal(applyBps(1_000_000n, zero, "ceil"), 0n);
    }
    assert.equal(applyBps(9_999n, 1), 0n);
    assert.equal(applyBps(9_999n, 1, undefined), 0n);
    assert.equal(applyBps(9_999n, 1n, "ceil"), 1n);
    assert.equal(applyBps(1_234_567n, 10_000n, "ceil"), 1_234_567n);
    const u64Max = (1n << 64n) - 1n;
    assert.equal(applyBps(u64Max, Number.MAX_SAFE_INTEGER), (u64Max * 9_007_199_254_740_991n) / 10_000n);
    assert.equal(applyBps(u64Max, 10n ** 30n, "ceil"), u64Max * 10n ** 26n);
    for (const negative of [-1, -1n, Number.MIN_SAFE_INTEGER]) {
      assert.throws(() => applyBps(1_000_000n, negative), amountError(/^Basis points must be non-negative$/));
    }
  });
});

describe("ratio never returns NaN or Infinity", () => {
  test("non-finite operands and a zero denominator give 0", () => {
    assert.equal(ratio(1, Number.NaN), 0);
    assert.equal(ratio(Number.NaN, 1), 0);
    assert.equal(ratio(Number.NaN, Number.NaN), 0);
    assert.equal(ratio(Number.POSITIVE_INFINITY, 1), 0);
    assert.equal(ratio(Number.NEGATIVE_INFINITY, 1n), 0);
    assert.equal(ratio(1, Number.POSITIVE_INFINITY), 0);
    assert.equal(ratio(1, 0), 0);
    assert.equal(ratio(1, -0), 0);
    assert.equal(ratio(1n, 0n), 0);
    assert.equal(ratio(0n, 0n), 0);
    // Bigints beyond the Number range convert to Infinity.
    assert.equal(ratio(HUGE, 1n), 0);
    assert.equal(ratio(1n, HUGE), 0);
    assert.equal(ratio(-HUGE, HUGE), 0);
  });

  test("a finite quotient that overflows gives 0", () => {
    assert.equal(ratio(Number.MAX_VALUE, 0.5), 0);
    assert.equal(ratio(1, Number.MIN_VALUE), 0);
    assert.equal(ratio(-Number.MAX_VALUE, 0.1), 0);
  });

  test("operands that are not numbers or bigints give 0", () => {
    let coerced = 0;
    const hostile = { valueOf: () => { coerced += 1; return 1; } };
    for (const value of ["1", "", null, undefined, true, {}, [2], Symbol("part"), hostile]) {
      assert.equal(ratio(bad(value), 2), 0);
      assert.equal(ratio(1, bad(value)), 0);
    }
    assert.equal(coerced, 0, "ratio must not call valueOf on an object operand");
  });

  test("finite operands keep the plain quotient", () => {
    assert.equal(ratio(1n, 4n), 0.25);
    assert.equal(ratio(3, 4), 0.75);
    assert.equal(ratio(5n, 4), 1.25);
    assert.equal(ratio(-1n, 4n), -0.25);
    assert.equal(ratio(0n, 5n), 0);
    assert.equal(ratio(Number.MAX_VALUE, Number.MAX_VALUE), 1);
    assert.equal(ratio(85_000_000_000n, 85_000_000_000n), 1);
  });

  test("every pairing of edge operands gives a finite result", () => {
    const edges: Array<number | bigint> = [
      0, -0, 1, -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY,
      Number.MAX_VALUE, -Number.MAX_VALUE, Number.MIN_VALUE, Number.EPSILON, Number.MAX_SAFE_INTEGER,
      0n, 1n, -1n, (1n << 64n) - 1n, HUGE, -HUGE,
    ];
    for (const part of edges) {
      for (const whole of edges) {
        const result = ratio(part, whole);
        assert.ok(Number.isFinite(result), "ratio(" + String(part) + ", " + String(whole) + ") = " + result);
      }
    }
  });
});
