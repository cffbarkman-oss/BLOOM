import type { ExactRational as Q } from "@bark/curve";

export function rational(numerator: bigint, denominator = 1n): Q {
  if (denominator <= 0n) throw new RangeError("positive denominator required");
  let a = numerator < 0n ? -numerator : numerator;
  let b = denominator;
  while (b !== 0n) [a, b] = [b, a % b];
  return { numerator: numerator / a, denominator: denominator / a };
}

export function compare(a: Q, b: Q): number {
  const delta = a.numerator * b.denominator - b.numerator * a.denominator;
  return delta < 0n ? -1 : delta > 0n ? 1 : 0;
}
export function shift(a: Q, units: bigint): Q {
  return rational(a.numerator + units * a.denominator, a.denominator);
}
export function multiply(a: Q, b: Q): Q {
  return rational(a.numerator * b.numerator, a.denominator * b.denominator);
}
export function divide(a: Q, b: Q): Q {
  return rational(a.numerator * b.denominator, a.denominator * b.numerator);
}
export function floor(a: Q): bigint {
  const quotient = a.numerator / a.denominator;
  return a.numerator % a.denominator < 0n ? quotient - 1n : quotient;
}
export function ceil(a: Q): bigint {
  const quotient = a.numerator / a.denominator;
  return a.numerator % a.denominator > 0n ? quotient + 1n : quotient;
}

export function difference(a: Q, b: Q): Q {
  return rational(a.numerator*b.denominator - b.numerator*a.denominator, a.denominator*b.denominator);
}
