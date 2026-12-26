/**
 * SYNTHETIC histories only. Differential check of weightedAverageCost against the original
 * algorithm (a full reduction after every fill), copied below and never imported from source.
 * Numerators and denominators are compared as they are, so an equal but unreduced fraction fails.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { roundReportingRatio, weightedAverageCost, type Rational, type ReportingFill } from "../src/reporting-cost.js";

// --- Original algorithm -----------------------------------------------------------------------
function gcd(a: bigint, b: bigint): bigint {
  if (a < 0n) a = -a;
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}
function rational(numerator: bigint, denominator = 1n): Rational {
  const divisor = gcd(numerator, denominator);
  return { numerator: numerator / divisor, denominator: denominator / divisor };
}
function add(a: Rational, b: Rational): Rational {
  const common = gcd(a.denominator, b.denominator);
  return rational(a.numerator * (b.denominator / common) + b.numerator * (a.denominator / common),
    a.denominator * (b.denominator / common));
}
function subtract(a: Rational, b: Rational): Rational {
  return add(a, { numerator: -b.numerator, denominator: b.denominator });
}
function proportion(value: Rational, size: bigint, total: bigint): Rational {
  return rational(value.numerator * size, value.denominator * total);
}
/** One wallet, mint and quote, fills already in sequence order. Null when a sell exceeds the holding. */
function original(history: readonly ReportingFill[]) {
  let baseHeld = 0n;
  let costBasis = rational(0n);
  let releasedCost = rational(0n);
  let realizedPnl = rational(0n);
  for (const fill of history) {
    if (fill.side === "buy") {
      baseHeld += fill.baseSize;
      costBasis = add(costBasis, rational(fill.quoteSize));
    } else {
      if (fill.baseSize > baseHeld) return null;
      const released = proportion(costBasis, fill.baseSize, baseHeld);
      baseHeld -= fill.baseSize;
      costBasis = subtract(costBasis, released);
      releasedCost = add(releasedCost, released);
      realizedPnl = add(realizedPnl, subtract(rational(fill.quoteSize), released));
    }
  }
  return {
    baseHeld, costBasis, releasedCost, realizedPnl,
    averageCost: baseHeld === 0n ? null : proportion(costBasis, 1n, baseHeld),
  };
}
// ----------------------------------------------------------------------------------------------

function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let v = state;
    v = Math.imul(v ^ (v >>> 15), v | 1);
    v ^= v + Math.imul(v ^ (v >>> 7), v | 61);
    return ((v ^ (v >>> 14)) >>> 0) / 4294967296;
  };
}

/** Uniform in [1, max]; 128 random bits are plenty for u64 bounds. */
function amount(next: () => number, max: bigint): bigint {
  let v = 0n;
  for (let i = 0; i < 4; i += 1) v = (v << 32n) | BigInt(Math.floor(next() * 4294967296));
  return 1n + v % max;
}

const U64 = 2n ** 64n - 1n;
// Primes just below 2^31, 2^61 and 2^64: base amounts that share no factor with one another.
const PRIMES = [2147483647n, 2147483629n, 2305843009213693951n, 18446744073709551557n, 18446744073709551533n];

interface Shape {
  readonly name: string;
  readonly base: (next: () => number) => bigint;
  readonly quote: (next: () => number) => bigint;
  /** Chance that a sell closes the position, and that a sell asks for more than is held. */
  readonly flat: number;
  readonly oversell: number;
  /** Fee in basis points, taken from sale proceeds and added to buy cost, rounded down. */
  readonly feesBps: readonly bigint[];
}

const shapes: readonly Shape[] = [
  { name: "small amounts", base: n => amount(n, 12n), quote: n => amount(n, 40n), flat: 0.2, oversell: 0, feesBps: [0n] },
  { name: "mixed fees", base: n => amount(n, 10n ** 9n), quote: n => amount(n, 10n ** 8n), flat: 0.1, oversell: 0, feesBps: [0n, 1n, 30n, 100n, 125n] },
  { name: "never flat", base: n => amount(n, 10n ** 9n), quote: n => amount(n, 10n ** 9n), flat: 0, oversell: 0, feesBps: [0n] },
  { name: "often flat", base: n => amount(n, 10n ** 6n), quote: n => amount(n, 10n ** 6n), flat: 0.8, oversell: 0, feesBps: [0n, 25n] },
  { name: "zero cost", base: n => amount(n, 1000n), quote: n => n() < 0.7 ? 0n : amount(n, 3n), flat: 0.2, oversell: 0, feesBps: [0n] },
  { name: "huge u64", base: n => n() < 0.2 ? U64 : amount(n, U64), quote: n => n() < 0.2 ? U64 : amount(n, U64), flat: 0.1, oversell: 0, feesBps: [0n, 100n] },
  { name: "coprime primes", base: n => PRIMES[Math.floor(n() * PRIMES.length)]!, quote: n => PRIMES[Math.floor(n() * PRIMES.length)]!, flat: 0.05, oversell: 0, feesBps: [0n] },
  { name: "round lots", base: n => 10n ** 6n * amount(n, 9n), quote: n => 10n ** 5n * amount(n, 9n), flat: 0.2, oversell: 0, feesBps: [0n] },
  { name: "oversell", base: n => n() < 0.5 ? 1n : amount(n, 1000n), quote: n => amount(n, 1000n), flat: 0.1, oversell: 0.05, feesBps: [0n] },
];

function synthetic(next: () => number, count: number, shape: Shape, mint: string): ReportingFill[] {
  let held = 0n;
  return Array.from({ length: count }, (_, sequence) => {
    const wanted = shape.base(next);
    let side: ReportingFill["side"] = "buy";
    let baseSize = wanted;
    if (next() < shape.oversell) {
      side = "sell";
      baseSize = held + wanted;
    } else if (held > 1n && next() < 0.5) {
      side = "sell";
      // At least one unit stays unless this sell closes the position.
      baseSize = next() < shape.flat ? held : wanted < held ? wanted : amount(next, held - 1n);
    }
    held = side === "buy" ? held + baseSize : baseSize > held ? 0n : held - baseSize;
    const gross = shape.quote(next);
    const fee = gross * shape.feesBps[Math.floor(next() * shape.feesBps.length)]! / 10_000n;
    return {
      synthetic: true, wallet: "synthetic-wallet", mint, quoteMint: "synthetic-quote", quoteDecimals: 6,
      id: `${mint}-${sequence}`, sequence, side, baseSize, quoteSize: side === "buy" ? gross + fee : gross - fee, at: sequence,
    };
  });
}

function assertSame(fills: readonly ReportingFill[], label: string): "observed" | "unavailable" {
  const expected = original(fills);
  const result = weightedAverageCost(fills);
  if (expected === null) {
    assert.deepEqual(result, { purpose: "reporting-only", status: "unavailable", reason: "incomplete-fill-history" }, label);
    return "unavailable";
  }
  assert.deepEqual(result, { purpose: "reporting-only", status: "observed", value: [{
    purpose: "reporting-only", wallet: "synthetic-wallet", mint: fills[0]!.mint, quoteMint: "synthetic-quote", quoteDecimals: 6,
    ...expected,
  }] }, label);
  assert.equal(result.status, "observed");
  // The rounding boundary sees the same fraction, so every mode displays the same integer.
  const actual = result.status === "observed" ? result.value[0]! : assert.fail();
  for (const mode of ["floor", "ceil", "toward-zero", "half-even"] as const) {
    for (const field of ["costBasis", "releasedCost", "realizedPnl", "averageCost"] as const) {
      if (expected[field] === null) continue;
      assert.equal(roundReportingRatio(actual[field]!, mode), roundReportingRatio(expected[field], mode), label);
    }
  }
  return "observed";
}

for (const [index, shape] of shapes.entries()) {
  test(`SYNTHETIC average cost equals the original algorithm fraction for fraction: ${shape.name}`, () => {
    const seen = { observed: 0, unavailable: 0 };
    let fractional = 0;
    let open = 0;
    for (let seed = 1; seed <= 200; seed += 1) {
      const next = random(index * 10_000 + seed);
      const fills = synthetic(next, 1 + Math.floor(next() * 50), shape, "synthetic-base");
      seen[assertSame(fills, `${shape.name}, seed ${seed}`)] += 1;
      const expected = original(fills);
      if (expected !== null && expected.costBasis.denominator > 1n) fractional += 1;
      if (expected !== null && expected.baseHeld > 0n) open += 1;
    }
    // The generator really reaches the cases it is named after.
    if (shape.oversell > 0) assert.ok(seen.unavailable > 50 && seen.observed > 10, JSON.stringify(seen));
    else assert.equal(seen.unavailable, 0);
    if (shape.name === "often flat") assert.ok(open > 50 && open < 180, `${open} open positions`);
    else if (shape.oversell === 0) assert.ok(open > 100);
    if (shape.name === "never flat") assert.equal(open, 200);
    if (shape.oversell === 0) assert.ok(fractional > 20, `${fractional} fractional results`);
  });
}

test("SYNTHETIC average cost equals the original on long histories that never go flat", () => {
  for (const name of ["never flat", "coprime primes", "huge u64"]) {
    const shape = { ...shapes.find(row => row.name === name)!, flat: 0 };
    assert.equal(assertSame(synthetic(random(77), 200, shape, "synthetic-base"), name), "observed");
  }
});

test("SYNTHETIC interleaved positions: each one matches the original algorithm", () => {
  const next = random(4242);
  const mints = shapes.filter(shape => shape.oversell === 0).map((shape, index) =>
    synthetic(next, 40, shape, `synthetic-base-${index}`));
  const mixed = Array.from({ length: 40 }, (_, row) => mints.map(fills => fills[row]!)).flat();
  const result = weightedAverageCost(mixed);
  assert.equal(result.status, "observed");
  if (result.status !== "observed") return;
  assert.equal(result.value.length, mints.length);
  result.value.forEach((position, index) => {
    const { baseHeld, costBasis, releasedCost, realizedPnl, averageCost } = position;
    assert.deepEqual({ baseHeld, costBasis, releasedCost, realizedPnl, averageCost }, original(mints[index]!));
  });
});

/** Every history of up to `length` fills over these amounts, stopping each one at its first oversell. */
function* everyHistory(length: number, bases: readonly bigint[], quotes: readonly bigint[]): Generator<ReportingFill[]> {
  const open: { fills: ReportingFill[]; held: bigint }[] = [{ fills: [], held: 0n }];
  for (let row = open.pop(); row !== undefined; row = open.pop()) {
    for (const side of ["buy", "sell"] as const) for (const baseSize of bases) for (const quoteSize of quotes) {
      const sequence = row.fills.length;
      const fills = [...row.fills, {
        synthetic: true, wallet: "synthetic-wallet", mint: "synthetic-base", quoteMint: "synthetic-quote", quoteDecimals: 6,
        id: `synthetic-${sequence}`, sequence, side, baseSize, quoteSize, at: sequence,
      }];
      yield fills;
      const held = side === "buy" ? row.held + baseSize : row.held - baseSize;
      if (held >= 0n && fills.length < length) open.push({ fills, held });
    }
  }
}

test("SYNTHETIC exhaustive: every short history equals the original algorithm fraction for fraction", () => {
  const show = (value: Rational | null) => value === null ? "null" : `${value.numerator}/${value.denominator}`;
  let observed = 0;
  let refused = 0;
  for (const [length, bases, quotes] of [[4, [1n, 2n, 3n], [0n, 1n, 2n]], [5, [1n, 2n, 3n], [0n, 1n]], [4, [2n, 4n, 6n], [1n, 6n]]] as const) {
    for (const fills of everyHistory(length, bases, quotes)) {
      const expected = original(fills);
      const result = weightedAverageCost(fills);
      const label = () => fills.map(fill => `${fill.side} ${fill.baseSize} for ${fill.quoteSize}`).join(", ");
      if (result.status === "unavailable") {
        refused += 1;
        if (expected !== null || result.reason !== "incomplete-fill-history") assert.fail(label());
        continue;
      }
      observed += 1;
      const actual = result.value[0]!;
      if (expected === null || actual.baseHeld !== expected.baseHeld ||
          (["costBasis", "releasedCost", "realizedPnl", "averageCost"] as const)
            .some(field => show(actual[field]) !== show(expected[field]))) assert.fail(label());
    }
  }
  assert.deepEqual([observed, refused], [118_109, 13_759]);
});

test("SYNTHETIC long open histories: exact by remainder check (original too slow)", () => {
  // The original per-fill steps, kept as whole numbers modulo a prime over one common denominator:
  // released cost is added up sale by sale, so this shares no shortcut with the source.
  const primes = [2n ** 127n - 1n, 2n ** 521n - 1n];
  for (const name of ["never flat", "coprime primes", "huge u64"]) {
    const fills = synthetic(random(99), 1500, { ...shapes.find(row => row.name === name)!, flat: 0 }, "synthetic-base");
    const result = weightedAverageCost(fills);
    if (result.status !== "observed") return assert.fail(name);
    const { baseHeld, costBasis, releasedCost, realizedPnl, averageCost } = result.value[0]!;
    assert.ok(costBasis.denominator > 2n ** 1000n, name);
    for (const prime of primes) {
      let held = 0n, cost = 0n, released = 0n, pnl = 0n, whole = 1n;
      for (const { side, baseSize, quoteSize } of fills) {
        if (side === "buy") {
          held += baseSize;
          cost = (cost + quoteSize * whole) % prime;
          continue;
        }
        released = (released * held + cost * baseSize) % prime;
        pnl = (pnl * held + quoteSize * whole * held - cost * baseSize) % prime;
        cost = cost * (held - baseSize) % prime;
        whole = whole * held % prime;
        held -= baseSize;
      }
      assert.notEqual(whole, 0n);
      assert.equal(baseHeld, held);
      for (const [value, expected, scale] of [[costBasis, cost, 1n], [releasedCost, released, 1n], [realizedPnl, pnl, 1n], [averageCost!, cost, held]] as const) {
        assert.equal((value.numerator * whole * scale - expected * value.denominator) % prime, 0n, name);
      }
    }
    for (const value of [costBasis, releasedCost, realizedPnl, averageCost!]) {
      assert.ok(value.denominator > 0n);
      assert.equal(gcd(value.numerator, value.denominator), 1n, `${name}: not in lowest terms`);
    }
  }
});
