/**
 * Class C3 invariants (Wave 10); devnet/synthetic only; nothing here is cleared for mainnet or real funds.
 *
 * Properties of XIRR, drawdown statistics and the risk ratios in @bark/pnl. The example tests in
 * xirr.synthetic.test.ts, drawdown.test.ts and risk-ratios.test.ts pin hand-computed figures. This file
 * pins what must hold for whole families of input: an observed XIRR is the only root (counted by
 * Sturm's theorem in exact bigint arithmetic, sharing no code with the module), symmetries that a
 * rounding or indexing slip would break, exact mathematical bounds, and agreement between the three.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { drawdownStats, DrawdownInputError, type DrawdownEpisode, type DrawdownInputCode, type DrawdownReport, type EquityPoint } from "../src/drawdown.js";
import { PnlError } from "../src/pnl.js";
import {
  RISK_RATIO_SCALE, RiskRatioInputError, downsideDeviation, meanReturn, sampleStandardDeviation, sharpeRatio, sortinoRatio,
  type PeriodReturnBps, type RiskRatioInputCode,
} from "../src/risk-ratios.js";
import { xirr, type XirrCashflow, type XirrResult, type XirrUnavailableReason } from "../src/xirr.js";

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;
/** A figure v reads v / 1,000, so v * v is compared with MILLION times a squared ratio. */
const MILLION = 1_000_000n;

/** Deterministic 32-bit xorshift; the same seed gives the same inputs on every run. */
function generator(seed: number): (bound: number) => number {
  let state = seed >>> 0 || 1;
  return (bound) => {
    state ^= state << 13; state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5; state >>>= 0;
    return state % bound;
  };
}

// ---- XIRR helpers ----

const flow = (atMs: number, amount: bigint): XirrCashflow => ({ atMs, amount });
const yearly = (...amounts: bigint[]): XirrCashflow[] => amounts.map((amount, year) => flow(year * YEAR_MS, amount));
const noRate = (reason: XirrUnavailableReason) => ({ purpose: "reporting-only", status: "unavailable", reason });

/** Returns an observed XIRR value; every other state fails the test. */
function rate(result: XirrResult): number {
  assert.equal(result.purpose, "reporting-only");
  assert.ok(result.status === "observed", JSON.stringify(result));
  return result.value;
}

function near(actual: number, expected: number, relative = 1e-10): void {
  assert.ok(Math.abs(actual - expected) <= Math.abs(expected) * relative, actual + " is not " + expected);
}

// ---- Exact root counting (Sturm). Polynomials are bigint coefficients, lowest degree first. ----

/**
 * NPV times (1 + rate)^T as a polynomial in x = 1 + rate, for whole years and netted non-zero amounts.
 * The latest amount is the constant term, so x = 0 is never a root.
 */
function npvPolynomial(rows: readonly (readonly [year: number, amount: bigint])[]): bigint[] {
  const last = Math.max(...rows.map(([year]) => year));
  const coefficients = Array<bigint>(last - Math.min(...rows.map(([year]) => year)) + 1).fill(0n);
  for (const [year, amount] of rows) coefficients[last - year]! += amount;
  return coefficients;
}

/** The remainder of a / b, negated and divided by its content. Only positive factors are applied. */
function negatedRemainder(a: readonly bigint[], b: readonly bigint[]): bigint[] {
  const lead = b[b.length - 1]!;
  const rest = [...a];
  while (rest.length >= b.length) {
    const top = rest[rest.length - 1]! * (lead < 0n ? -1n : 1n);
    const shift = rest.length - b.length;
    for (let i = 0; i < rest.length; i++) rest[i] = rest[i]! * (lead < 0n ? -lead : lead);
    for (let i = 0; i < b.length; i++) rest[i + shift]! -= top * b[i]!;
    while (rest.length > 0 && rest[rest.length - 1] === 0n) rest.pop();
  }
  let content = 0n;
  for (const coefficient of rest) {
    let other = coefficient < 0n ? -coefficient : coefficient;
    while (other !== 0n) [content, other] = [other, content % other];
  }
  return rest.map((coefficient) => -coefficient / content);
}

function signVariations(values: readonly bigint[]): number {
  const signs = values.filter((value) => value !== 0n).map((value) => value > 0n);
  return signs.filter((positive, i) => i > 0 && positive !== signs[i - 1]).length;
}

/** Distinct real roots above 0, by Sturm's theorem. Repeated roots count once. */
function positiveRootCount(polynomial: readonly bigint[]): number {
  const chain: (readonly bigint[])[] = [polynomial, polynomial.slice(1).map((c, i) => c * BigInt(i + 1))];
  while (chain[chain.length - 1]!.length > 1) {
    const next = negatedRemainder(chain[chain.length - 2]!, chain[chain.length - 1]!);
    if (next.length === 0) break;
    chain.push(next);
  }
  return signVariations(chain.map((p) => p[0]!)) - signVariations(chain.map((p) => p[p.length - 1]!));
}

/** The exact sign of the polynomial at x = numerator / 2^60. */
function signAt(polynomial: readonly bigint[], numerator: bigint): number {
  let sum = 0n;
  let power = 1n;
  for (let i = polynomial.length - 1; i >= 0; i--) {
    sum = sum * numerator + polynomial[i]! * power;
    power <<= 60n;
  }
  return sum > 0n ? 1 : sum < 0n ? -1 : 0;
}

/** There is one root above -100%, and the figure is within one part in 10^9 of it (in 1 + rate). */
function assertOnlyRoot(polynomial: readonly bigint[], value: number): void {
  assert.equal(positiveRootCount(polynomial), 1, "roots of " + polynomial.join(","));
  const x = BigInt(Math.round((1 + value) * 2 ** 60));
  const delta = x / 1_000_000_000n + 1n;
  assert.equal(signAt(polynomial, x - delta) * signAt(polynomial, x + delta), -1, "no root at " + value);
}

const wholeYears = (amounts: readonly bigint[]) => amounts.map((amount, year) => [year, amount] as const);

// ---- Drawdown helpers ----

/** Short series with many ties; half of them dip to zero or below. */
function randomCurve(next: (bound: number) => number): EquityPoint[] {
  const offset = next(2) === 0 ? 0n : -4n;
  let atMs = next(1_000);
  return Array.from({ length: 2 + next(30) }, () => {
    atMs += 1 + next(50);
    return { atMs, equity: offset + BigInt(next(12)) };
  });
}

const episodesOf = (report: DrawdownReport): readonly DrawdownEpisode[] => report.status === "drawdown" ? report.episodes : [];

/** A copy of a report with `change` applied to every value stored under one of `keys`, at any depth. */
function mapKeys(value: unknown, keys: ReadonlySet<string>, change: (field: unknown) => unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => mapKeys(item, keys, change));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value)
    .map(([key, field]) => [key, keys.has(key) ? change(field) : mapKeys(field, keys, change)]));
}

/** Equity after each yearly period, compounding (10,000 + r) / 10,000 exactly. */
function equityCurve(returnsBps: readonly bigint[]): EquityPoint[] {
  let equity = 10_000n ** BigInt(returnsBps.length);
  return [{ atMs: 0, equity }, ...returnsBps.map((r, i) => {
    equity = equity * (10_000n + r) / 10_000n;
    return { atMs: (i + 1) * YEAR_MS, equity };
  })];
}

/** The money put in at the start of a curve and taken out at its end. */
const holding = (curve: readonly EquityPoint[]): XirrCashflow[] =>
  [flow(0, -curve[0]!.equity), flow(curve[curve.length - 1]!.atMs, curve[curve.length - 1]!.equity)];

// ---- Risk ratio helpers ----

/** Returns an observed figure; every other state fails the test. */
function figure(result: { readonly status: string; readonly value?: bigint }): bigint {
  assert.ok(result.status === "observed" && typeof result.value === "bigint", "not observed: " + result.status);
  return result.value;
}

/** 2 to 21 period returns of -2,000 to 3,000 bps, sometimes from a tiny set to force ties. */
function randomReturns(next: (bound: number) => number): bigint[] {
  const coarse = next(4) === 0;
  return Array.from({ length: 2 + next(20) }, () => coarse ? BigInt(next(3) - 1) * 100n : BigInt(next(5_001) - 2_000));
}

const total = (values: readonly bigint[]): bigint => values.reduce((sum, value) => sum + value, 0n);

const everyFigure = [meanReturn, sampleStandardDeviation, downsideDeviation, sharpeRatio, sortinoRatio] as const;

// ---- XIRR ----

test("a par bond earns exactly its coupon rate, whatever the horizon", () => {
  for (const [coupon, expected] of [[1n, 0.01], [7n, 0.07], [25n, 0.25]] as const) {
    for (const years of [1, 5, 10, 30, 100]) {
      // Pay 100, collect the coupon each year, then get the 100 back.
      const amounts = [-100n, ...Array.from({ length: years - 1 }, () => coupon), 100n + coupon];
      near(rate(xirr(yearly(...amounts))), expected);
    }
  }
});

test("XIRR recovers exact rates over fractions of a year and over a century", () => {
  near(rate(xirr([flow(0, -1n), flow(YEAR_MS / 4, 2n)])), 15);
  near(rate(xirr([flow(0, -1n), flow(YEAR_MS / 5, 2n)])), 31);
  near(rate(xirr([flow(0, -2n), flow(YEAR_MS / 5, 1n)])), -0.96875);
  near(rate(xirr([flow(0, -400n), flow(YEAR_MS / 2, 200n)])), -0.75);
  // Exact integer cashflows for (21/20)^100, (5/4)^50 and (4/5)^50.
  near(rate(xirr([flow(0, -(20n ** 100n)), flow(100 * YEAR_MS, 21n ** 100n)])), 0.05);
  near(rate(xirr([flow(0, -(4n ** 50n)), flow(50 * YEAR_MS, 5n ** 50n)])), 0.25);
  near(rate(xirr([flow(0, -(5n ** 50n)), flow(50 * YEAR_MS, 4n ** 50n)])), -0.2);
});

test("XIRR counts a leap year as 366 days of a 365-day year", () => {
  const growth = (from: number, to: number) => rate(xirr([flow(from, -1_000n), flow(to, 1_100n)]));
  near(growth(Date.UTC(2025, 0, 1), Date.UTC(2026, 0, 1)), 0.1);
  const leap = growth(Date.UTC(2024, 0, 1), Date.UTC(2025, 0, 1));
  near(leap, Math.expm1(Math.log1p(0.1) * 365 / 366));
  assert.ok(leap < 0.0998, String(leap));
});

test("XIRR results do not depend on where the calendar starts", () => {
  const series: readonly (readonly XirrCashflow[])[] = [
    yearly(-100n, 110n),
    [flow(0, -10_000n), flow(YEAR_MS + 12_345, 2_500n), flow(2 * YEAR_MS, -2_000n), flow(3 * YEAR_MS - 1, 12_485n)],
    yearly(-100n, 230n, -132n),
    [flow(0, -5n), flow(7, 6n)],
  ];
  const outcomes = series.map((rows) => {
    const result = xirr(rows);
    return result.status === "observed" ? result.status : result.reason;
  });
  assert.deepEqual(outcomes, ["observed", "observed", "ambiguous-root", "no-convergence"]);
  for (const rows of series) {
    for (const offset of [1, Date.UTC(2026, 11, 22), Number.MAX_SAFE_INTEGER - 3 * YEAR_MS]) {
      assert.deepEqual(xirr(rows.map((row) => flow(row.atMs + offset, row.amount))), xirr(rows));
    }
  }
});

test("XIRR does not depend on the quote unit of the amounts", () => {
  const amounts = [-10_000n, 2_500n, -2_000n, 12_485n];
  const scaledBy = (factor: bigint) => xirr(yearly(...amounts.map((amount) => amount * factor)));
  const base = scaledBy(1n);
  // A power of ten only moves decimal exponents, so the result is bit-identical.
  for (const power of [1n, 18n, 400n]) assert.deepEqual(scaledBy(10n ** power), base);
  for (const factor of [3n, 7n * 10n ** 25n, 2n ** 1_000n]) near(rate(scaledBy(factor)), rate(base), 1e-9);
});

test("XIRR drops a timestamp that nets to zero before it looks for a root", () => {
  const rows = [flow(0, -100n), flow(2 * YEAR_MS, 150n), flow(3 * YEAR_MS, 10n)];
  const plain = xirr(rows);
  assertOnlyRoot(npvPolynomial([[0, -100n], [2, 150n], [3, 10n]]), rate(plain));
  const wash = (year: number, size: bigint) => [flow(year * YEAR_MS, size), flow(year * YEAR_MS, -size)];
  // Kept as a row, a zero would add sign changes, and a zero last row would refuse the root.
  for (const extra of [wash(1, 60n), wash(4, 5n), wash(1, 10n ** 40n)]) {
    assert.deepEqual(xirr([...rows, ...extra]), plain);
    assert.deepEqual(xirr([...extra, ...rows]), plain);
  }
  assert.deepEqual(xirr([...wash(0, 1n), ...wash(1, 1n)]), noRate("no-sign-change"));
});

test("XIRR accepts a zero prefix or zero suffix and refuses one unit past it", () => {
  // Running sums of the first series from the start are -100, 0 and -50.
  // Those of the second from the end are 20, 0 and 30.
  for (const amounts of [[-100n, 100n, -50n, 60n], [-100n, 30n, -20n, 20n]]) {
    assertOnlyRoot(npvPolynomial(wholeYears(amounts)), rate(xirr(yearly(...amounts))));
  }
  for (const amounts of [[-100n, 101n, -51n, 60n], [-100n, 30n, -31n, 20n]]) {
    assert.deepEqual(xirr(yearly(...amounts)), noRate("ambiguous-root"));
  }
});

test("an observed XIRR is the only root, checked on thousands of random series", () => {
  // The oracle itself: roots 1, 2 and 3; then a double root, which counts once; then none.
  assert.equal(positiveRootCount([6n, -11n, 6n, -1n]), 3);
  assert.equal(positiveRootCount([1n, -2n, 1n]), 1);
  assert.equal(positiveRootCount([1n, 0n, 1n]), 0);
  // Three rates solve this series and its nominal total is zero: it must not be reported as 0%.
  assert.deepEqual(xirr(yearly(-1n, 6n, -11n, 6n)), noRate("ambiguous-root"));

  const next = generator(0xc3_2026);
  let observed = 0;
  let observedWithSeveralChanges = 0;
  let refusedWithSeveralRoots = 0;
  for (let round = 0; round < 4_000; round++) {
    let year = 0;
    const count = 2 + next(5);
    // Half the series pay in much at the start and take out much at the end, around small middle flows.
    // That is where the certificates for several sign changes apply.
    const framed = next(2) === 0;
    const rows = Array.from({ length: count }, (_, i) => {
      year += 1 + next(2);
      const frame = framed && (i === 0 || i === count - 1) ? (i === 0 ? -(20 + next(60)) : 20 + next(60)) : null;
      return [year, BigInt(frame ?? next(41) - 20)] as const;
    });
    // Some amounts arrive in two parts at one instant, so netting is exercised too.
    const flows = rows.flatMap(([at, amount]) => next(4) === 0
      ? [flow(at * YEAR_MS, amount + 9n), flow(at * YEAR_MS, -9n)] : [flow(at * YEAR_MS, amount)]);
    const result = xirr(flows.reverse());
    const netted = rows.filter(([, amount]) => amount !== 0n);
    if (!netted.some(([, amount]) => amount > 0n) || !netted.some(([, amount]) => amount < 0n)) {
      assert.deepEqual(result, noRate("no-sign-change"));
      continue;
    }
    const polynomial = npvPolynomial(netted);
    if (result.status === "observed") {
      observed++;
      if (signVariations(netted.map(([, amount]) => amount)) > 1) observedWithSeveralChanges++;
      assertOnlyRoot(polynomial, result.value);
    } else {
      assert.deepEqual(result, noRate("ambiguous-root"));
      if (positiveRootCount(polynomial) > 1) refusedWithSeveralRoots++;
    }
  }
  assert.ok(observed > 1_500 && observedWithSeveralChanges > 300 && refusedWithSeveralRoots > 100,
    [observed, observedWithSeveralChanges, refusedWithSeveralRoots].join(" / "));
});

test("running a series backwards in time inverts its growth factor", () => {
  // Reflecting every date turns each root x = 1 + rate into 1 / x, so the two directions must agree.
  const next = generator(0xc4_2026);
  let observed = 0;
  let refused = 0;
  for (let round = 0; round < 3_000; round++) {
    const amounts = Array.from({ length: 4 + next(3) }, () => BigInt(next(31) - 15));
    const forward = xirr(yearly(...amounts));
    const backward = xirr(yearly(...[...amounts].reverse()));
    assert.equal(backward.status, forward.status, amounts.join(","));
    if (forward.status === "observed") {
      observed++;
      near(1 + rate(backward), 1 / (1 + forward.value), 1e-9);
    } else {
      refused++;
      assert.deepEqual(backward, forward);
    }
  }
  assert.ok(observed > 500 && refused > 500, observed + " / " + refused);

  // Current behaviour: the certificate is sufficient but not necessary.
  // Each series below has one root and yet is still refused: a running sum from one end
  // crosses zero one flow short of the other.
  for (const amounts of [[-10n, 5n, -2n, 8n, 3n], [-3n, -8n, 2n, -5n, 10n]]) {
    assert.equal(positiveRootCount(npvPolynomial(wholeYears(amounts))), 1);
    assert.deepEqual(xirr(yearly(...amounts)), noRate("ambiguous-root"));
  }
});

test("XIRR names the first broken precondition and refuses every non-array", () => {
  // A bad guess is reported before the cashflows are looked at.
  assert.deepEqual(xirr(null as unknown as XirrCashflow[], Number.NaN), noRate("invalid-guess"));
  assert.deepEqual(xirr(yearly(-100n, 110n), "0.1" as unknown as number), noRate("invalid-guess"));
  const rows = yearly(-100n, 110n);
  for (const input of [null, undefined, "flows", 5, { length: 2, 0: rows[0], 1: rows[1] }, new Set(rows)]) {
    assert.deepEqual(xirr(input as unknown as XirrCashflow[]), noRate("invalid-cashflows"));
  }
  // A hole in the array is not skipped.
  assert.deepEqual(xirr([rows[0], , rows[1]] as XirrCashflow[]), noRate("invalid-cashflows"));
  // A guess just inside the domain is a starting point, not an error.
  near(rate(xirr(rows, -1 + Number.EPSILON)), 0.1);
  // Nothing, one instant, or money that only ever moves one way has no rate.
  for (const flows of [[], [flow(0, -100n), flow(0, 110n)], yearly(-1n, -2n, -3n), yearly(0n, 5n, 5n), yearly(0n, 0n)]) {
    assert.deepEqual(xirr(flows), noRate("no-sign-change"));
  }
});

// ---- Drawdown ----

test("drawdown figures ignore where the series sits on the clock", () => {
  const clock = new Set(["atMs", "asOfMs", "firstAtMs", "lastAtMs", "peakAtMs", "troughAtMs"]);
  const next = generator(0xd0_2026);
  for (let round = 0; round < 500; round++) {
    const curve = randomCurve(next);
    const offset = [1, 86_400_000, Date.UTC(2026, 11, 22), Number.MAX_SAFE_INTEGER - 1_000_000][next(4)]!;
    const moved = drawdownStats(curve.map(({ atMs, equity }) => ({ atMs: atMs + offset, equity })));
    // Every instant moves by the offset; every amount, bps figure and duration stays.
    assert.deepEqual(moved, mapKeys(drawdownStats(curve), clock, (atMs) => (atMs as number) + offset));
  }
});

test("scaling all equity keeps each bps figure, duration and selection", () => {
  const money = new Set(["equity", "peakEquity", "troughEquity", "amount"]);
  const next = generator(0xd1_2026);
  let selected = 0;
  for (let round = 0; round < 500; round++) {
    const curve = randomCurve(next);
    const factor = [3n, 10_000n, 10n ** 40n + 7n][next(3)]!;
    const report = drawdownStats(curve);
    const grown = drawdownStats(curve.map(({ atMs, equity }) => ({ atMs, equity: equity * factor })));
    assert.deepEqual(grown, mapKeys(report, money, (amount) => (amount as bigint) * factor));
    if (report.status === "drawdown" && report.maxRelativeDrawdown.status === "observed") selected++;
  }
  assert.ok(selected > 150, String(selected));
});

test("later points never rewrite a recovered drawdown", () => {
  const next = generator(0xd2_2026);
  let closed = 0;
  let open = 0;
  for (let round = 0; round < 300; round++) {
    const curve = randomCurve(next);
    const final = episodesOf(drawdownStats(curve));
    let worst = 0n;
    for (let length = 2; length <= curve.length; length++) {
      const report = drawdownStats(curve.slice(0, length));
      for (const [i, episode] of episodesOf(report).entries()) {
        const later = final[i]!;
        if (episode.recovery.status === "recovered") {
          closed++;
          assert.deepEqual(later, episode);
        } else {
          open++;
          // An open drawdown runs to the last point seen, not only to its trough.
          assert.equal(episode.durationMs, curve[length - 1]!.atMs - episode.peakAtMs);
          assert.equal(later.peakAtMs, episode.peakAtMs);
          assert.equal(later.peakEquity, episode.peakEquity);
          assert.ok(later.troughEquity <= episode.troughEquity);
          assert.ok(later.durationMs >= episode.durationMs);
        }
      }
      const amount = report.status === "drawdown" ? report.maxDrawdown.amount : 0n;
      assert.ok(amount >= worst, "the worst drawdown shrank");
      worst = amount;
    }
  }
  assert.ok(closed > 500 && open > 500, closed + " / " + open);
});

test("drawdown reads each point once and accepts zero or negative equity", () => {
  let pointReads = 0;
  let clockReads = 0;
  const dip = { get atMs(): number { clockReads++; return clockReads === 1 ? 10 : -1; }, equity: -30n };
  const curve: EquityPoint[] = [{ atMs: 0, equity: 0n }, { atMs: 1, equity: 0n }];
  Object.defineProperty(curve, 1, {
    enumerable: true,
    get(): EquityPoint { pointReads++; return pointReads === 1 ? dip : { atMs: 20, equity: 1n }; },
  });
  // A non-positive curve is data, not bad input: only the share of a non-positive peak is unavailable.
  const only: DrawdownEpisode = {
    peakAtMs: 0, peakEquity: 0n, troughAtMs: 10, troughEquity: -30n, amount: 30n,
    bps: { status: "unavailable", reason: "peak-not-positive" }, declineMs: 10, durationMs: 10,
    recovery: { status: "not-recovered", asOfMs: 10 },
  };
  assert.deepEqual(drawdownStats(curve), {
    purpose: "reporting-only", status: "drawdown", points: 2, firstAtMs: 0, lastAtMs: 10, episodes: [only],
    maxDrawdown: only, longestDrawdown: only,
    maxRelativeDrawdown: { status: "unavailable", reason: "peak-not-positive", unratedEpisodes: 1 },
  });
  assert.equal(pointReads, 1);
  assert.equal(clockReads, 1);
});

test("the first bad point is named, whatever faults follow it", () => {
  const good = (atMs: number) => ({ atMs, equity: 1n });
  const refused = (series: readonly unknown[], code: DrawdownInputCode, index: number) => {
    assert.throws(() => drawdownStats(series as readonly EquityPoint[]), (error: unknown) =>
      error instanceof DrawdownInputError && error instanceof PnlError && error.name === "PnlError"
      && error.code === code && error.index === index);
  };
  // A point's fields are checked before its order in time.
  refused([good(5), { atMs: 4, equity: 1 }], "invalid-equity", 1);
  refused([good(5), { atMs: Number.NaN, equity: 1 }], "invalid-timestamp", 1);
  refused([good(5), good(5), null], "duplicate-timestamp", 1);
  refused([good(5), good(6), good(4), good(Number.NaN)], "unordered-timestamps", 2);
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    refused([good(bad)], "invalid-timestamp", 0);
    refused([good(0), { atMs: 1, equity: bad }], "invalid-equity", 1);
  }
});

// ---- Risk ratios ----

test("Sharpe and Sortino ignore a common positive factor", () => {
  const next = generator(0xa0_2026);
  for (let round = 0; round < 500; round++) {
    const returns = randomReturns(next);
    const threshold = BigInt(next(401) - 200);
    const periodsPerYear = [null, 12n, 365n][next(3)]!;
    const factor = [2n, 7n, 10n ** 30n + 1n][next(3)]!;
    const larger = returns.map((r) => r * factor);
    assert.deepEqual(sharpeRatio(larger, { riskFreeBps: threshold * factor, periodsPerYear }),
      { ...sharpeRatio(returns, { riskFreeBps: threshold, periodsPerYear }), riskFreeBps: threshold * factor });
    assert.deepEqual(sortinoRatio(larger, { targetBps: threshold * factor, periodsPerYear }),
      { ...sortinoRatio(returns, { targetBps: threshold, periodsPerYear }), targetBps: threshold * factor });
    // Deviations scale with the factor, within the one unit of their rounding up.
    const narrow = figure(sampleStandardDeviation(returns));
    const wide = figure(sampleStandardDeviation(larger));
    assert.ok(wide <= factor * narrow && wide > factor * (narrow - 1n), narrow + " -> " + wide);
  }
});

test("a common shift of returns and threshold moves only the mean", () => {
  const next = generator(0xa1_2026);
  for (let round = 0; round < 500; round++) {
    const returns = randomReturns(next);
    const threshold = BigInt(next(401) - 200);
    const periodsPerYear = [null, 12n, 365n][next(3)]!;
    const shift = [1n, -5_000n, 2n ** 90n][next(3)]!;
    const moved = returns.map((r) => r + shift);
    assert.equal(figure(meanReturn(moved)), figure(meanReturn(returns)) + shift * RISK_RATIO_SCALE);
    assert.deepEqual(sampleStandardDeviation(moved), sampleStandardDeviation(returns));
    assert.deepEqual(downsideDeviation(moved, { targetBps: threshold + shift }),
      { ...downsideDeviation(returns, { targetBps: threshold }), targetBps: threshold + shift });
    assert.deepEqual(sharpeRatio(moved, { riskFreeBps: threshold + shift, periodsPerYear }),
      { ...sharpeRatio(returns, { riskFreeBps: threshold, periodsPerYear }), riskFreeBps: threshold + shift });
    assert.deepEqual(sortinoRatio(moved, { targetBps: threshold + shift, periodsPerYear }),
      { ...sortinoRatio(returns, { targetBps: threshold, periodsPerYear }), targetBps: threshold + shift });
  }
});

test("negating the returns mirrors mean and Sharpe across the floor", () => {
  const next = generator(0xa2_2026);
  let exactRatios = 0;
  let roundedRatios = 0;
  for (let round = 0; round < 1_000; round++) {
    // Few distinct values, so many ratios are whole thousandths and many are not.
    const returns = Array.from({ length: 2 + next(3) }, () => BigInt(next(5) - 2) * 100n);
    const riskFreeBps = BigInt(next(3) - 1) * 100n;
    const mirrored = returns.map((r) => -r);
    const n = BigInt(returns.length);
    const sum = total(returns);

    // floor(-x) is -floor(x) when x is representable, and one less when it is not.
    const mean = figure(meanReturn(returns));
    assert.equal(figure(meanReturn(mirrored)), (sum * RISK_RATIO_SCALE) % n === 0n ? -mean : -mean - 1n);

    const sharpe = sharpeRatio(returns, { riskFreeBps });
    if (sharpe.status !== "observed") continue;
    // The ratio squared is (sum - n f)^2 (n - 1) / spread, with spread = the sum of (n r - sum)^2.
    const spread = total(returns.map((r) => (n * r - sum) ** 2n));
    const exact = sharpe.value ** 2n * spread === MILLION * (sum - n * riskFreeBps) ** 2n * (n - 1n);
    if (exact) exactRatios++; else roundedRatios++;
    assert.equal(figure(sharpeRatio(mirrored, { riskFreeBps: -riskFreeBps })), exact ? -sharpe.value : -sharpe.value - 1n);
  }
  assert.ok(exactRatios > 100 && roundedRatios > 100, exactRatios + " / " + roundedRatios);
});

test("Sortino never falls below minus the square root of the periods per year", () => {
  // The downside deviation is never less than the shortfall of the mean, so a per-period ratio is at least -1.
  const next = generator(0xa3_2026);
  let negative = 0;
  for (let round = 0; round < 500; round++) {
    const returns = randomReturns(next);
    const targetBps = BigInt(next(20_001) - 5_000);
    for (const periodsPerYear of [1n, 4n, 365n]) {
      const sortino = sortinoRatio(returns, { targetBps, periodsPerYear });
      if (sortino.status !== "observed" || sortino.value >= 0n) continue;
      negative++;
      // value >= floor(-1,000 sqrt(k)), stated without a square root.
      assert.ok((-sortino.value - 1n) ** 2n < MILLION * periodsPerYear, sortino.value + " at " + periodsPerYear);
    }
  }
  assert.ok(negative > 500, String(negative));
  // The bound is reached when every period misses the target by the same amount.
  assert.equal(figure(sortinoRatio([-30n, -30n, -30n])), -1_000n);
  assert.equal(figure(sortinoRatio([-30n, -30n], { periodsPerYear: 4n })), -2_000n);
  // sqrt(365) = 19.1049.., floored to -19.105.
  assert.equal(figure(sortinoRatio([-7n, -7n], { periodsPerYear: 365n })), -19_105n);
});

test("Sharpe is 1/sqrt(n) or more if nothing trails the risk-free rate", () => {
  // Non-negative excess returns spread the most when all but one of them are zero.
  const next = generator(0xa4_2026);
  let checked = 0;
  for (let round = 0; round < 1_000; round++) {
    const riskFreeBps = BigInt(next(201) - 100);
    const returns = Array.from({ length: 2 + next(10) }, () => riskFreeBps + BigInt(next(3) === 0 ? next(1_000) : 0));
    const sharpe = sharpeRatio(returns, { riskFreeBps });
    if (sharpe.status !== "observed") continue;
    checked++;
    assert.ok(sharpe.value >= 0n && (sharpe.value + 1n) ** 2n * BigInt(returns.length) > MILLION, String(sharpe.value));
  }
  assert.ok(checked > 500, String(checked));
  assert.equal(figure(sharpeRatio([0n, 0n, 0n, 100n])), 500n);
  assert.equal(figure(sharpeRatio([7n, 7n, 7n, 7n, 7n, 7n, 7n, 7n, 907n], { riskFreeBps: 7n })), 333n);
});

test("both deviations stay inside their exact bounds", () => {
  const next = generator(0xa5_2026);
  for (let round = 0; round < 1_000; round++) {
    const returns = randomReturns(next);
    const targetBps = BigInt(next(8_001) - 4_000);
    const n = BigInt(returns.length);
    const sorted = [...returns].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
    const range = sorted[sorted.length - 1]! - sorted[0]!;

    // range^2 / (2 (n - 1)) <= s^2 <= n range^2 / (4 (n - 1)), and the figure is 1,000 s rounded up.
    const spread = figure(sampleStandardDeviation(returns));
    assert.ok(spread ** 2n * 2n * (n - 1n) >= MILLION * range ** 2n, "below the lower bound: " + spread);
    if (range === 0n) assert.equal(spread, 0n);
    else assert.ok((spread - 1n) ** 2n * 4n * (n - 1n) < MILLION * n * range ** 2n, "above the upper bound: " + spread);

    // The shortfall of the mean <= downside deviation <= the largest single shortfall.
    const downside = figure(downsideDeviation(returns, { targetBps }));
    const largest = targetBps > sorted[0]! ? targetBps - sorted[0]! : 0n;
    assert.ok(downside <= largest * RISK_RATIO_SCALE, downside + " above " + largest);
    assert.ok(downside * n >= (n * targetBps - total(returns)) * RISK_RATIO_SCALE, downside + " under the mean shortfall");
  }
});

test("a higher threshold never flatters either ratio or the downside", () => {
  const next = generator(0xa6_2026);
  let compared = 0;
  for (let round = 0; round < 300; round++) {
    const returns = randomReturns(next);
    const periodsPerYear = [null, 12n, 365n][next(3)]!;
    const thresholds = Array.from({ length: 8 }, () => next(8_001) - 4_000).sort((a, b) => a - b).map(BigInt);
    let sharpeBefore: bigint | undefined;
    let sortinoBefore: bigint | undefined;
    let downsideBefore = 0n;
    for (const threshold of thresholds) {
      const downside = figure(downsideDeviation(returns, { targetBps: threshold }));
      assert.ok(downside >= downsideBefore, "downside fell as the target rose");
      downsideBefore = downside;
      const sharpe = sharpeRatio(returns, { riskFreeBps: threshold, periodsPerYear });
      if (sharpe.status === "observed") {
        if (sharpeBefore !== undefined) assert.ok(sharpe.value <= sharpeBefore, "Sharpe rose with the risk-free rate");
        sharpeBefore = sharpe.value;
      }
      const sortino = sortinoRatio(returns, { targetBps: threshold, periodsPerYear });
      if (sortino.status === "observed") {
        if (sortinoBefore !== undefined) {
          assert.ok(sortino.value <= sortinoBefore, "Sortino rose with the target");
          compared++;
        }
        sortinoBefore = sortino.value;
      }
    }
  }
  assert.ok(compared > 800, String(compared));
});

test("quadrupling the periods per year doubles each ratio within one unit", () => {
  const next = generator(0xa7_2026);
  const gaps = new Set<bigint>();
  for (let round = 0; round < 500; round++) {
    const returns = randomReturns(next);
    const periods = [1n, 3n, 12n, 91n][next(4)]!;
    for (const ratio of [sharpeRatio, sortinoRatio]) {
      const once = ratio(returns, { periodsPerYear: periods });
      if (once.status !== "observed") continue;
      // floor(2x) - 2 floor(x) is 0 or 1 for every real x.
      gaps.add(figure(ratio(returns, { periodsPerYear: 4n * periods })) - 2n * once.value);
    }
  }
  assert.deepEqual([...gaps].sort(), [0n, 1n]);
});

test("NaN and Infinity are refused, and an empty series is withheld", () => {
  const refused = (call: () => unknown, code: RiskRatioInputCode, index: number | null) => {
    assert.throws(call, (error: unknown) =>
      error instanceof RiskRatioInputError && error instanceof PnlError && error.name === "PnlError"
      && error.code === code && error.index === index);
  };
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const value = bad as unknown as bigint;
    const returns: PeriodReturnBps[] = [1n, 2n, value];
    for (const compute of everyFigure) refused(() => compute(returns), "invalid-return", 2);
    refused(() => downsideDeviation([1n, 2n], { targetBps: value }), "invalid-target", null);
    refused(() => sortinoRatio([1n, 2n], { targetBps: value }), "invalid-target", null);
    refused(() => sharpeRatio([1n, 2n], { riskFreeBps: value }), "invalid-risk-free", null);
    refused(() => sharpeRatio([1n, 2n], { periodsPerYear: value }), "invalid-periods-per-year", null);
    refused(() => sortinoRatio([1n, 2n], { periodsPerYear: value }), "invalid-periods-per-year", null);
    // The returns are read first, so with both wrong the return is named.
    refused(() => sharpeRatio(returns, { riskFreeBps: value }), "invalid-return", 2);
    refused(() => sortinoRatio(returns, { targetBps: value }), "invalid-return", 2);
  }
  // An empty series is not an error. It is "insufficient", never a zero figure.
  for (const compute of everyFigure) {
    assert.deepEqual(compute([]), { purpose: "reporting-only", status: "insufficient", reason: "no-periods", periods: 0 });
  }
});

// ---- The three together ----

test("a constant return reads the same in XIRR, Sharpe and drawdown", () => {
  for (const [periodBps, periods] of [[250n, 8], [0n, 5], [-400n, 12]] as const) {
    const returns = Array.from({ length: periods }, () => periodBps);
    const curve = equityCurve(returns);
    const value = rate(xirr(holding(curve)));
    if (periodBps === 0n) assert.equal(value, 0);
    else near(value, Number(periodBps) / 10_000);
    assert.equal(sharpeRatio(returns).status, "undefined-ratio");
    const report = drawdownStats(curve);
    if (periodBps >= 0n) {
      assert.equal(report.status, "no-drawdown");
      continue;
    }
    assert.ok(report.status === "drawdown" && report.episodes.length === 1);
    assert.equal(report.maxDrawdown.recovery.status, "not-recovered");
    assert.equal(report.maxDrawdown.amount, curve[0]!.equity - curve[periods]!.equity);
    // 1 - 0.96^12 = 0.38729.., rounded up.
    assert.deepEqual(report.maxDrawdown.bps, { status: "observed", value: 3_873n, rounding: "ceil" });
  }
});

test("falling periods, downside periods and drawdowns agree on one curve", () => {
  const next = generator(0xc0_2026);
  let fallen = 0;
  let neverFell = 0;
  for (let round = 0; round < 500; round++) {
    const lowest = next(3) === 0 ? 0 : -3_000;
    const returns = Array.from({ length: 2 + next(10) }, () => BigInt(lowest + next(3_001 - lowest)));
    const curve = equityCurve(returns);
    const downside = downsideDeviation(returns);
    assert.ok(downside.status === "observed");
    assert.equal(downside.periodsBelowTarget, returns.filter((r) => r < 0n).length);

    const report = drawdownStats(curve);
    assert.equal(sortinoRatio(returns).status === "undefined-ratio", report.status === "no-drawdown");
    if (report.status === "drawdown") {
      fallen++;
      // The first drawdown peaks on the point just before the first losing period.
      assert.equal(report.episodes[0]!.peakAtMs, returns.findIndex((r) => r < 0n) * YEAR_MS);
    } else neverFell++;

    const gained = curve[curve.length - 1]!.equity - curve[0]!.equity;
    assert.equal(Math.sign(rate(xirr(holding(curve)))), gained > 0n ? 1 : gained < 0n ? -1 : 0);
  }
  assert.ok(fallen > 200 && neverFell > 100, fallen + " / " + neverFell);

  // An average of returns is not a return: +25% then -20% averages +2.5% and earns nothing.
  const roundTrip = [2_500n, -2_000n];
  assert.equal(figure(meanReturn(roundTrip)), 250_000n);
  assert.equal(rate(xirr(holding(equityCurve(roundTrip)))), 0);
  const report = drawdownStats(equityCurve(roundTrip));
  assert.ok(report.status === "drawdown");
  assert.deepEqual(report.maxDrawdown.bps, { status: "observed", value: 2_000n, rounding: "ceil" });
  assert.equal(report.maxDrawdown.recovery.status, "not-recovered");

  // The other way round, the same 2,000 bps fall is made good one year later.
  const madeGood = drawdownStats(equityCurve([-2_000n, 2_500n]));
  assert.ok(madeGood.status === "drawdown");
  assert.deepEqual(madeGood.episodes, [{
    peakAtMs: 0, peakEquity: 100_000_000n, troughAtMs: YEAR_MS, troughEquity: 80_000_000n, amount: 20_000_000n,
    bps: { status: "observed", value: 2_000n, rounding: "ceil" }, declineMs: YEAR_MS, durationMs: 2 * YEAR_MS,
    recovery: { status: "recovered", atMs: 2 * YEAR_MS, equity: 100_000_000n, troughToRecoveryMs: YEAR_MS },
  }]);
});
