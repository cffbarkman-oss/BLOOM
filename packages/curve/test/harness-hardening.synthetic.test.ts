import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import type { ExactRational } from "../src/index.js";
import { compareRationals, runCurveProperties } from "../src/harness.js";
import { fixture, SyntheticCurveEngine } from "./fixtures/engine.synthetic.js";

// Synthetic offline inputs only: hostile operands and large exact rationals.
const seed = 20261220;
const invalidRational =
  /^expected rational objects with non-negative bigint numerators and positive bigint denominators$/;
const one: ExactRational = { numerator: 1n, denominator: 1n };
const half: ExactRational = { numerator: 1n, denominator: 2n };

/** A function with rational-shaped fields: not a rational object. */
function callableRational(numerator: bigint, denominator: bigint): ExactRational {
  return Object.assign(() => numerator, { numerator, denominator }) as unknown as ExactRational;
}

function rejects(left: unknown, right: unknown): void {
  assert.throws(() => compareRationals(left as ExactRational, right as ExactRational), error => {
    assert.ok(error instanceof RangeError, String(error));
    assert.match(error.message, invalidRational);
    return true;
  });
}

/**
 * Independent oracle: compares by continued-fraction expansion (the Euclidean algorithm).
 * It never cross-multiplies, so it shares no arithmetic with compareRationals.
 */
function euclidOrder(left: ExactRational, right: ExactRational): number {
  let [an, ad, bn, bd] = [left.numerator, left.denominator, right.numerator, right.denominator];
  let sign = 1;
  for (;;) {
    const qa = an / ad;
    const qb = bn / bd;
    if (qa !== qb) return qa < qb ? -sign : sign;
    const ra = an % ad;
    const rb = bn % bd;
    if (ra === 0n || rb === 0n) return ra === rb ? 0 : ra === 0n ? -sign : sign;
    // Equal whole parts. Compare ra/ad with rb/bd through the reciprocals
    // ad/ra and bd/rb, which reverses the order.
    [an, ad, bn, bd] = [ad, ra, bd, rb];
    sign = 0 - sign;
  }
}

test("null and undefined operands throw RangeError on either side, never TypeError", () => {
  for (const missing of [null, undefined]) {
    rejects(missing, half);
    rejects(half, missing);
    rejects(missing, missing);
  }
});

test("primitives, boxed bigints, arrays and callables with rational fields are refused", () => {
  for (const value of [0, 1n, "1/2", true, Symbol("rational"), Object(1n), [1n, 2n], callableRational(1n, 2n)]) {
    rejects(value, half);
    rejects(half, value);
  }
});

test("invalid fields are refused at 256-bit magnitudes as well as at small ones", () => {
  const huge = 2n ** 256n;
  for (const value of [
    { numerator: huge, denominator: 0n },
    { numerator: -1n, denominator: huge },
    { numerator: 1n, denominator: 0n - huge },
    { numerator: 2 ** 60, denominator: 1n },
    { numerator: huge, denominator: 2 ** 60 },
  ]) {
    rejects(value, one);
    rejects(one, value);
  }
});

test("null-prototype, frozen and extended rational objects compare by value alone", () => {
  const bare = Object.assign(Object.create(null) as object, { numerator: 2n, denominator: 4n }) as ExactRational;
  assert.equal(compareRationals(bare, half), 0);
  assert.equal(compareRationals(Object.freeze({ numerator: 3n, denominator: 4n }), bare), 1);
  assert.equal(compareRationals({ ...half, label: "synthetic" } as ExactRational, bare), 0);
  // Exact zero is below positive values, even over 300-bit denominators.
  const zero = { numerator: 0n, denominator: 1n };
  assert.equal(compareRationals({ numerator: 0n, denominator: 2n ** 300n }, zero), 0);
  assert.equal(compareRationals(zero, { numerator: 1n, denominator: 2n ** 300n }), -1);
});

test("a getter cannot pass validation with one value and then supply a different one", () => {
  let numeratorReads = 0;
  const shiftingNumerator = {
    get numerator() { numeratorReads += 1; return numeratorReads === 1 ? 3n : 0n; },
    denominator: 1n,
  } as ExactRational;
  // Compared on the validated value, 3 > 1; a second read of 0 would give -1.
  assert.equal(compareRationals(shiftingNumerator, one), 1);
  assert.equal(numeratorReads, 1);

  let denominatorReads = 0;
  const shiftingDenominator = {
    numerator: 1n,
    get denominator() { denominatorReads += 1; return denominatorReads === 1 ? 4n : 1; },
  } as ExactRational;
  // A second read, the number 1, would throw a TypeError for mixed types.
  assert.equal(compareRationals(half, shiftingDenominator), 1);
  assert.equal(denominatorReads, 1);
});

test("values one unit from 2^128 that float division rounds to one keep exact order", () => {
  const n = 2n ** 128n;
  const above = { numerator: n + 1n, denominator: n };
  const below = { numerator: n - 1n, denominator: n };
  // The float view cannot tell any of the three apart.
  assert.equal(Number(above.numerator) / Number(above.denominator), 1);
  assert.equal(Number(below.numerator) / Number(below.denominator), 1);
  assert.equal(compareRationals(above, one), 1);
  assert.equal(compareRationals(one, above), -1);
  assert.equal(compareRationals(below, one), -1);
  assert.equal(compareRationals(below, above), -1);
  // Cross products 2^512 and 2^512 - 1: one unit apart.
  const m = 2n ** 256n;
  assert.equal(compareRationals({ numerator: m, denominator: m - 1n }, { numerator: m + 1n, denominator: m }), 1);
  // Equal values in encodings whose scale differs by 2^200.
  assert.equal(compareRationals({ numerator: 3n * 2n ** 200n, denominator: 2n ** 201n }, { numerator: 3n, denominator: 2n }), 0);
});

test("consecutive Fibonacci ratios past 2^200 alternate in exact order, per Cassini", () => {
  // a, b, c are F(k), F(k+1), F(k+2). Cassini: F(k)F(k+2) - F(k+1)^2 = (-1)^(k+1).
  let [a, b, c] = [0n, 1n, 1n];
  let checked = 0;
  for (let k = 0; k < 400; k += 1) {
    if (a > 2n ** 200n) {
      const order = compareRationals({ numerator: a, denominator: b }, { numerator: b, denominator: c });
      assert.equal(order, k % 2 === 0 ? -1 : 1);
      assert.equal(compareRationals({ numerator: b, denominator: c }, { numerator: a, denominator: b }), 0 - order);
      checked += 1;
    }
    [a, b, c] = [b, c, b + c];
  }
  assert.equal(checked, 110);
});

test("comparison agrees with an independent Euclid oracle on random 256-bit rationals", () => {
  const rational = fc.record({
    numerator: fc.bigInt({ min: 0n, max: 2n ** 256n }),
    denominator: fc.bigInt({ min: 1n, max: 2n ** 256n }),
  });
  fc.assert(fc.property(rational, rational, (x, y) => {
    const order = compareRationals(x, y);
    assert.equal(order, euclidOrder(x, y));
    assert.equal(compareRationals(y, x), 0 - order);
    assert.equal(compareRationals(x, x), 0);
  }), { seed, numRuns: 200 });
});

test("equal and one-unit-apart encodings above 2^128 match the oracle and the offset sign", () => {
  fc.assert(fc.property(
    fc.bigInt({ min: 2n ** 128n, max: 2n ** 256n }),
    fc.bigInt({ min: 1n, max: 2n ** 256n }),
    fc.bigInt({ min: 1n, max: 2n ** 64n }),
    fc.constantFrom(-1n, 0n, 1n),
    (n, d, scale, offset) => {
      const x = { numerator: n, denominator: d };
      // y = x + offset / (d * scale): equal when offset is 0, otherwise one numerator unit away.
      const y = { numerator: n * scale + offset, denominator: d * scale };
      const expected = offset < 0n ? 1 : offset > 0n ? -1 : 0;
      assert.equal(compareRationals(x, y), expected);
      assert.equal(euclidOrder(x, y), expected);
      assert.equal(compareRationals(y, x), 0 - expected);
    },
  ), { seed, numRuns: 200 });
});

test("the harness reports a null, missing or callable exact output witness as floored-output", () => {
  for (const side of ["buy", "sell"] as const) {
    for (const witness of [null, undefined, callableRational(2n ** 64n, 1n)]) {
      class BadWitness extends SyntheticCurveEngine {
        override quoteBuy(...args: Parameters<SyntheticCurveEngine["quoteBuy"]>) {
          const quote = super.quoteBuy(...args);
          return side === "buy" ? { ...quote, exactAmountOut: witness as ExactRational } : quote;
        }
        override quoteSell(...args: Parameters<SyntheticCurveEngine["quoteSell"]>) {
          const quote = super.quoteSell(...args);
          return side === "sell" ? { ...quote, exactAmountOut: witness as ExactRational } : quote;
        }
      }
      assert.throws(() => runCurveProperties(new BadWitness(), fixture.params, seed), error => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /seed: 20261220/);
        assert.match(error.message, /Counterexample:/);
        assert.ok(error.cause instanceof Error);
        assert.equal(error.cause.message, "curve property [floored-output]: invalid exact output witness");
        return true;
      });
    }
  }
});

test("recalibrated prices that are null or callable count as unresolved units", () => {
  for (const price of [null, callableRational(1n, 1n)]) {
    class BadRevisedPrice extends SyntheticCurveEngine {
      override recalibrateForDeductions(...args: Parameters<SyntheticCurveEngine["recalibrateForDeductions"]>) {
        return { ...super.recalibrateForDeductions(...args), openingPrice: price as ExactRational };
      }
    }
    assert.throws(() => runCurveProperties(new BadRevisedPrice(), fixture.params, seed), error => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /Counterexample:/);
      assert.ok(error.cause instanceof Error);
      assert.equal(error.cause.message, "curve property [recalibration]: revised parameters need explicit resolved units");
      return true;
    });
  }
});

test("the harness fails closed when priceAt returns null or a non-object", () => {
  for (const price of [null, undefined, 1n]) {
    class NoPrice extends SyntheticCurveEngine {
      override priceAt(): ExactRational { return price as unknown as ExactRational; }
    }
    assert.throws(() => runCurveProperties(new NoPrice(), fixture.params, seed), error => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /Counterexample:/);
      assert.ok(error.cause instanceof RangeError, String(error.cause));
      assert.match(error.cause.message, invalidRational);
      return true;
    });
  }
});
