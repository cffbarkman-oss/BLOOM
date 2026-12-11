import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AmountError,
  applyBps,
  BPS_DENOMINATOR,
  formatAmount,
  lamportsToSol,
  mulDivCeil,
  mulDivFloor,
  parseAmount,
  solToLamports,
} from "../src/units.js";

test("parses and formats decimal amounts exactly", () => {
  assert.equal(parseAmount("1.5", 6), 1_500_000n);
  assert.equal(parseAmount("0.000001", 6), 1n);
  assert.equal(parseAmount("-2.25", 2), -225n);
  assert.equal(formatAmount(1_500_000n, 6), "1.5");
  assert.equal(formatAmount(1n, 6), "0.000001");
  assert.equal(formatAmount(0n, 6), "0");
});

test("rejects precision the mint cannot represent", () => {
  assert.throws(() => parseAmount("0.0000001", 6), /more than 6 decimal places/);
  assert.throws(() => parseAmount("abc", 6), /Invalid decimal amount/);
});

test("converts SOL without floating point drift", () => {
  assert.equal(solToLamports("1.25"), 1_250_000_000n);
  assert.equal(solToLamports("0.000000001"), 1n);
  assert.equal(lamportsToSol(2_500_000_000n), 2.5);
});

test("rounds integer division in both directions", async (t) => {
  assert.equal(mulDivFloor(10n, 3n, 4n), 7n);
  assert.equal(mulDivCeil(10n, 3n, 4n), 8n);
  assert.equal(applyBps(1_000_000n, 100), 10_000n);
  assert.equal(applyBps(1n, 100, "ceil"), 1n);

  const isAmountDivisionByZero = (error: unknown) =>
    error instanceof AmountError && error.name === "AmountError" && error.message === "Division by zero";

  await t.test("F13: a zero divisor throws AmountError, never the native BigInt RangeError", () => {
    for (const mulDiv of [mulDivFloor, mulDivCeil]) {
      assert.throws(() => mulDiv(10n, 3n, 0n), isAmountDivisionByZero);
      // A zero numerator does not bypass the divisor guard.
      assert.throws(() => mulDiv(0n, 0n, 0n), isAmountDivisionByZero);
      assert.throws(() => mulDiv(-10n, 3n, 0n), isAmountDivisionByZero);
    }
  });

  await t.test("F13: zero operands and exact quotients round the same in both directions", () => {
    for (const mulDiv of [mulDivFloor, mulDivCeil]) {
      assert.equal(mulDiv(0n, 3n, 4n), 0n);
      assert.equal(mulDiv(10n, 0n, 4n), 0n);
      assert.equal(mulDiv(12n, 3n, 4n), 9n);
    }
    // Smallest nonzero remainder.
    assert.equal(mulDivFloor(1n, 1n, 3n), 0n);
    assert.equal(mulDivCeil(1n, 1n, 3n), 1n);
    assert.equal(mulDivFloor(2n, 1n, 3n), 0n);
    assert.equal(mulDivCeil(2n, 1n, 3n), 1n);
    // The intermediate product is exact well past u64 (no Number or u64 wrap).
    const u64Max = (1n << 64n) - 1n;
    assert.equal(mulDivFloor(u64Max, u64Max, u64Max), u64Max);
    assert.equal(mulDivCeil(u64Max, u64Max, u64Max), u64Max);
    assert.equal(mulDivFloor(u64Max, u64Max, 1n << 64n), u64Max - 1n);
    assert.equal(mulDivCeil(u64Max, u64Max, 1n << 64n), u64Max);
  });

  await t.test("F13: negative operands are not rejected and round toward zero", () => {
    // characterization, not qualification: F13. Both helpers document "non-negative
    // operands" but do not enforce it. BigInt division truncates toward zero, so for a
    // negative product "floor" rounds up and "ceil" overshoots by one.
    // True values: floor(-7.5) = -8, ceil(-7.5) = -7.
    assert.equal(mulDivFloor(-10n, 3n, 4n), -7n);
    assert.equal(mulDivCeil(-10n, 3n, 4n), -6n);
    assert.equal(mulDivFloor(10n, -3n, 4n), -7n);
    assert.equal(mulDivFloor(10n, 3n, -4n), -7n);
    assert.equal(mulDivCeil(10n, 3n, -4n), -6n);
    // Two negative operands give a positive product and round normally.
    assert.equal(mulDivFloor(-10n, -3n, 4n), 7n);
    assert.equal(mulDivCeil(-10n, -3n, 4n), 8n);
  });

  await t.test("F13: applyBps keeps a 0 bps rate valid and rejects a negative rate", () => {
    assert.equal(BPS_DENOMINATOR, 10_000n);
    for (const rounding of ["floor", "ceil"] as const) {
      assert.equal(applyBps(1_000_000n, 0, rounding), 0n);
      assert.equal(applyBps(1_000_000n, 0n, rounding), 0n);
      assert.equal(applyBps(0n, 100, rounding), 0n);
      assert.equal(applyBps(1_234_567n, 10_000, rounding), 1_234_567n);
      assert.throws(
        () => applyBps(1_000_000n, -1, rounding),
        (error: unknown) => error instanceof AmountError && error.message === "Basis points must be non-negative",
      );
      assert.throws(() => applyBps(1_000_000n, -1n, rounding), AmountError);
    }
    assert.equal(applyBps(1n, 100), 0n);
    assert.equal(applyBps(9_999n, 1, "floor"), 0n);
    assert.equal(applyBps(9_999n, 1, "ceil"), 1n);
  });

  await t.test("F13: applyBps does not reject a negative amount", () => {
    // characterization, not qualification: F13. Only the rate is validated. Through the
    // truncating mulDivCeil a negative amount can round to a positive result.
    assert.equal(applyBps(-1_000_000n, 100), -10_000n);
    assert.equal(applyBps(-1n, 100, "floor"), 0n);
    assert.equal(applyBps(-1n, 100, "ceil"), 1n);
  });
});

test("AUD-073: decimal strings preserve exact lamport units and reject excess precision", () => {
  assert.equal(solToLamports("0"), 0n);
  assert.equal(solToLamports("0.000000001"), 1n);
  assert.equal(solToLamports("9007199.254740993"), 9_007_199_254_740_993n);
  assert.throws(() => solToLamports("0.0000000001"), /more than 9 decimal places/);
});

test("AUD-073 rejects floating inputs at the exact decimal boundary", () => {
  assert.throws(() => solToLamports(1e-9 as unknown as string), /decimal string/);
});

test("AUD-074: integer-denominated formatAmount round-trips under both trim modes", () => {
  for (const trim of [true, false]) {
    for (const amount of [0n, 100n, -1234n]) {
      const formatted = formatAmount(amount, 0, { trim });
      assert.equal(formatted, amount.toString());
      assert.equal(parseAmount(formatted, 0), amount);
    }
    assert.equal(formatAmount(-1234n, 0, { trim, grouping: true }), "-1,234");
  }
});
