export interface Exact {
  readonly numerator: bigint;
  readonly denominator: bigint;
}

export function check(value: unknown, reason: string): asserts value {
  if (!value) throw new RangeError(reason);
}

export function exact(numerator: bigint, denominator = 1n): Exact {
  check(typeof numerator === "bigint" && typeof denominator === "bigint" &&
    numerator >= 0n && denominator > 0n, "invalid unsigned fraction");
  let a = numerator;
  let b = denominator;
  while (b !== 0n) [a, b] = [b, a % b];
  return Object.freeze({ numerator: numerator / a, denominator: denominator / a });
}

export function plus(a: Exact, b: Exact): Exact {
  return exact(a.numerator * b.denominator + b.numerator * a.denominator, a.denominator * b.denominator);
}

export function minus(a: Exact, b: Exact): Exact {
  return exact(a.numerator * b.denominator - b.numerator * a.denominator, a.denominator * b.denominator);
}

export function scale(a: Exact, n: bigint, d: bigint): Exact {
  return exact(a.numerator * n, a.denominator * d);
}

export function compare(a: Exact, b: Exact): bigint {
  return a.numerator * b.denominator - b.numerator * a.denominator;
}

export function decodeFraction(input: { numerator: string; denominator: string }): Exact {
  for (const value of [input.numerator, input.denominator]) {
    check(typeof value === "string" && /^(0|[1-9][0-9]*)$/.test(value), "invalid integer encoding");
  }
  const amount = exact(BigInt(input.numerator), BigInt(input.denominator));
  check(String(amount.numerator) === input.numerator && String(amount.denominator) === input.denominator,
    "noncanonical fraction");
  return amount;
}
