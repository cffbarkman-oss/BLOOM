import type { ExactRational as Q } from "@bark/curve";

function requirePositive(denominator: bigint): void {
  // Plain numbers are refused too. With two of them the GCD loop below never ends.
  if (typeof denominator !== "bigint" || denominator <= 0n) throw new RangeError("positive denominator required");
}
// The type promises a positive denominator, but a value built by hand can break that promise.
// Without a check, 1/0 divides to 0, two negative denominators cancel, and a single one reverses
// order and rounding.
function checkOperands(...operands: readonly Q[]): void {
  for (const { denominator } of operands) requirePositive(denominator);
}

/** The canonical fraction: lowest terms, a positive denominator, and zero as 0/1. */
export function rational(numerator: bigint, denominator = 1n): Q {
  requirePositive(denominator);
  let a = numerator < 0n ? -numerator : numerator;
  let b = denominator;
  while (b !== 0n) [a, b] = [b, a % b];
  return { numerator: numerator / a, denominator: denominator / a };
}

export function compare(a: Q, b: Q): number {
  checkOperands(a, b);
  const delta = a.numerator * b.denominator - b.numerator * a.denominator;
  return delta < 0n ? -1 : delta > 0n ? 1 : 0;
}
export function shift(a: Q, units: bigint): Q {
  checkOperands(a);
  return rational(a.numerator + units * a.denominator, a.denominator);
}
export function multiply(a: Q, b: Q): Q {
  checkOperands(a, b);
  return rational(a.numerator * b.numerator, a.denominator * b.denominator);
}
/**
 * The exact quotient by a positive divisor. The dividend may have either sign.
 *
 * The curve divides only by reserves, their sums and their squares. A divisor at or below zero
 * therefore means an empty or overdrawn reserve. Moving its sign to the numerator would turn that
 * into a negative cost, so it is refused, not normalized.
 */
export function divide(a: Q, b: Q): Q {
  checkOperands(a, b);
  requirePositive(b.numerator); // it becomes part of the quotient's denominator
  return rational(a.numerator * b.denominator, a.denominator * b.numerator);
}
/** The greatest integer at or below `a`. BigInt division truncates toward zero instead. */
export function floor(a: Q): bigint {
  checkOperands(a);
  const quotient = a.numerator / a.denominator;
  return a.numerator % a.denominator < 0n ? quotient - 1n : quotient;
}
/** The least integer at or above `a`. */
export function ceil(a: Q): bigint {
  checkOperands(a);
  const quotient = a.numerator / a.denominator;
  return a.numerator % a.denominator > 0n ? quotient + 1n : quotient;
}

export function difference(a: Q, b: Q): Q {
  checkOperands(a, b);
  return rational(a.numerator*b.denominator - b.numerator*a.denominator, a.denominator*b.denominator);
}
