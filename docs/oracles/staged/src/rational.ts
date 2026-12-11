// Test-only exact arithmetic. See docs/frontier/curve-engine-and-final-fill.md §4.
export interface Rational {
  readonly numerator: bigint;
  readonly denominator: bigint;
}

function checkDomain(numerator: bigint, denominator: bigint): void {
  if (typeof numerator !== "bigint" || typeof denominator !== "bigint") {
    throw new TypeError("rational components must be bigint");
  }
  if (numerator < 0n || denominator <= 0n) {
    throw new RangeError("rational requires nonnegative numerator and positive denominator");
  }
}

function divisor(a: bigint, b: bigint): bigint {
  while (b > 0n) {
    const remainder = a % b;
    a = b;
    b = remainder;
  }
  return a;
}

export function rational(numerator: bigint, denominator = 1n): Rational {
  checkDomain(numerator, denominator);
  const common = divisor(numerator, denominator);
  return { numerator: numerator / common, denominator: denominator / common };
}

function cross(a: Rational, b: Rational): readonly [bigint, bigint, bigint] {
  checkDomain(a.numerator, a.denominator);
  checkDomain(b.numerator, b.denominator);
  return [
    a.numerator * b.denominator,
    b.numerator * a.denominator,
    a.denominator * b.denominator,
  ];
}

export function add(a: Rational, b: Rational): Rational {
  const [left, right, denominator] = cross(a, b);
  return rational(left + right, denominator);
}

/** Negative monetary amounts are outside this domain. */
export function subtract(a: Rational, b: Rational): Rational {
  const [left, right, denominator] = cross(a, b);
  return rational(left - right, denominator);
}

export function multiply(a: Rational, b: Rational): Rational {
  checkDomain(a.numerator, a.denominator);
  checkDomain(b.numerator, b.denominator);
  return rational(a.numerator * b.numerator, a.denominator * b.denominator);
}

export function divide(a: Rational, b: Rational): Rational {
  checkDomain(a.numerator, a.denominator);
  checkDomain(b.numerator, b.denominator);
  return rational(a.numerator * b.denominator, a.denominator * b.numerator);
}

export function compare(a: Rational, b: Rational): -1 | 0 | 1 {
  const [left, right] = cross(a, b);
  return left < right ? -1 : left > right ? 1 : 0;
}

export function floor(a: Rational): bigint {
  checkDomain(a.numerator, a.denominator);
  return a.numerator / a.denominator;
}

export function ceil(a: Rational): bigint {
  checkDomain(a.numerator, a.denominator);
  const quotient = a.numerator / a.denominator;
  return quotient + (a.numerator % a.denominator === 0n ? 0n : 1n);
}
