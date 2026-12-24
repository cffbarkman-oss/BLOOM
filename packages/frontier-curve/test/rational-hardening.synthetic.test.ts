import assert from "node:assert/strict";
import test from "node:test";
import type { ExactRational } from "@bark/curve";
import { ceil, compare, difference, divide, floor, multiply, rational, shift } from "../src/rational.js";

const wide = 1n << 80n;
const refusal = { name: "RangeError", message: "positive denominator required" };
// Operands are literals, so no expected value depends on the code under test.
const fraction = (numerator: bigint, denominator = 1n): ExactRational => ({ numerator, denominator });

function range(from: bigint, to: bigint): bigint[] {
  return Array.from({ length: Number(to - from) + 1 }, (_, i) => from + BigInt(i));
}

/** Every n/d with |n| <= 6 and 1 <= d <= 6, reduced or not. */
const grid = range(-6n, 6n).flatMap(n => range(1n, 6n).map(d => fraction(n, d)));

/** Asserts that `actual` is n/d (d not zero) in its one canonical form. No GCD is computed. */
function assertCanonical(actual: ExactRational, n: bigint, d: bigint) {
  const label = `${actual.numerator}/${actual.denominator} for ${n}/${d}`;
  assert.deepEqual(Object.keys(actual), ["numerator", "denominator"], label);
  assert.ok(actual.denominator > 0n, label);
  assert.equal(actual.numerator * d, n * actual.denominator, label);
  for (let k = 2n; k <= actual.denominator; k++) {
    assert.ok(actual.numerator % k !== 0n || actual.denominator % k !== 0n, label);
  }
}

test("rational returns the same value in lowest terms for every small fraction in range", () => {
  for (const n of range(-40n, 40n)) {
    for (const d of range(1n, 40n)) assertCanonical(rational(n, d), n, d);
  }
});

test("rational writes zero as 0/1 and carries the sign on its numerator only", () => {
  for (const d of [1n, 5n, wide]) assert.deepEqual(rational(0n, d), fraction(0n, 1n));
  assert.deepEqual(rational(-6n, 4n), fraction(-3n, 2n));
  assert.deepEqual(rational(6n, 4n), fraction(3n, 2n));
  assert.deepEqual(rational(-5n), fraction(-5n, 1n));
  // Consecutive integers share no factor, so the common scale must cancel.
  assert.deepEqual(rational(-(wide + 1n) * 60n, wide * 60n), fraction(-(wide + 1n), wide));
});

test("rational refuses a denominator at or below zero for every numerator", () => {
  for (const n of [-wide, -4n, 0n, 4n, wide]) {
    for (const d of [0n, -1n, -2n, -wide]) assert.throws(() => rational(n, d), refusal, `${n}/${d}`);
  }
});

test("arithmetic is exact and canonical for every pair of small operands", () => {
  for (const a of grid) {
    for (const b of grid) {
      const denominator = a.denominator * b.denominator;
      const delta = a.numerator * b.denominator - b.numerator * a.denominator;
      assertCanonical(multiply(a, b), a.numerator * b.numerator, denominator);
      assertCanonical(difference(a, b), delta, denominator);
      assert.equal(compare(a, b), delta === 0n ? 0 : delta > 0n ? 1 : -1);
      if (b.numerator > 0n) {
        assertCanonical(divide(a, b), a.numerator * b.denominator, a.denominator * b.numerator);
      }
    }
    for (const units of [-7n, 0n, 7n]) {
      assertCanonical(shift(a, units), a.numerator + units * a.denominator, a.denominator);
    }
  }
});

test("divide keeps the sign of the dividend and reduces the quotient", () => {
  assert.deepEqual(divide(fraction(-3n, 4n), fraction(9n, 2n)), fraction(-1n, 6n));
  assert.deepEqual(divide(fraction(3n, 4n), fraction(9n, 2n)), fraction(1n, 6n));
  assert.deepEqual(divide(fraction(0n, 4n), fraction(9n, 2n)), fraction(0n, 1n));
  assert.deepEqual(divide(fraction(-wide, 3n), fraction(wide, 5n)), fraction(-5n, 3n));
});

test("divide refuses a zero or negative divisor for every dividend", () => {
  // A divisor is a reserve, so its sign never moves to the quotient.
  for (const a of [...grid, fraction(-wide, 3n), fraction(wide, 3n)]) {
    for (const n of [0n, -1n, -5n, -wide]) {
      for (const d of [1n, 5n, wide]) assert.throws(() => divide(a, fraction(n, d)), refusal, `by ${n}/${d}`);
    }
  }
});

test("floor and ceil are the nearest integers on each side", () => {
  for (const [n, d, below, above] of [
    [-7n, 2n, -4n, -3n], [7n, 2n, 3n, 4n], [-1n, 3n, -1n, 0n], [1n, 3n, 0n, 1n],
    [-6n, 3n, -2n, -2n], [6n, 3n, 2n, 2n], [0n, 3n, 0n, 0n], [-2n, 1n, -2n, -2n],
    [-wide - 1n, wide, -2n, -1n], [wide + 1n, wide, 1n, 2n], [-wide * wide, wide, -wide, -wide],
  ]) {
    assert.equal(floor(fraction(n, d)), below, `floor ${n}/${d}`);
    assert.equal(ceil(fraction(n, d)), above, `ceil ${n}/${d}`);
  }
  for (const n of range(-60n, 60n)) {
    for (const d of range(1n, 13n)) {
      const below = floor(fraction(n, d));
      const above = ceil(fraction(n, d));
      assert.ok(below * d <= n && n < (below + 1n) * d, `floor ${n}/${d}`);
      assert.ok((above - 1n) * d < n && n <= above * d, `ceil ${n}/${d}`);
    }
  }
});

// Each helper that reads a fraction, with `q` in each operand position and valid operands elsewhere.
const helpers: readonly (readonly [string, (q: ExactRational) => unknown])[] = [
  ["compare left", q => compare(q, fraction(2n, 3n))],
  ["compare right", q => compare(fraction(2n, 3n), q)],
  ["compare both", q => compare(q, q)],
  ["difference left", q => difference(q, fraction(2n, 3n))],
  ["difference right", q => difference(fraction(2n, 3n), q)],
  ["difference both", q => difference(q, q)],
  ["multiply left", q => multiply(q, fraction(2n, 3n))],
  ["multiply right", q => multiply(fraction(2n, 3n), q)],
  ["multiply both", q => multiply(q, q)],
  ["divide dividend", q => divide(q, fraction(2n, 3n))],
  ["divide divisor", q => divide(fraction(2n, 3n), q)],
  ["divide both", q => divide(q, q)],
  ["shift", q => shift(q, 1n)],
  ["floor", floor],
  ["ceil", ceil],
];

test("every helper refuses a zero or negative denominator in every operand", () => {
  for (const [name, call] of helpers) {
    assert.doesNotThrow(() => call(fraction(5n, 2n)), name);
    for (const n of [-5n, 0n, 5n]) {
      for (const d of [0n, -1n, -2n, -wide]) {
        assert.throws(() => call(fraction(n, d)), refusal, `${name} ${n}/${d}`);
      }
    }
  }
});

test("two negative denominators never cancel into an accepted result", () => {
  const a = fraction(1n, -2n);
  const b = fraction(1n, -3n);
  for (const call of [compare, difference, multiply, divide]) {
    assert.throws(() => call(a, b), refusal, call.name);
  }
  // Here the divisor's sign and the dividend's denominator would cancel.
  assert.throws(() => divide(a, fraction(-1n, 3n)), refusal);
});

test("every helper refuses a denominator that is not a bigint, plain numbers included", () => {
  for (const denominator of [2, 0, Number.NaN, "2", null, undefined]) {
    // Numerators are plain numbers too: mixed arithmetic would already throw a TypeError.
    const q = { numerator: 5, denominator } as unknown as ExactRational;
    for (const [name, call] of helpers) assert.throws(() => call(q), refusal, `${name} ${String(denominator)}`);
  }
  assert.throws(() => rational(1 as unknown as bigint, 2 as unknown as bigint), refusal);
});
