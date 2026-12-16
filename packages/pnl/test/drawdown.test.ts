import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { PnlError } from "../src/pnl.js";
import {
  DrawdownInputError, drawdownStats,
  type DrawdownEpisode, type DrawdownInputCode, type DrawdownReport, type EquityPoint,
} from "../src/drawdown.js";

// Synthetic equity series only: no fills, venues or network.
const p = (atMs: number, equity: bigint): EquityPoint => ({ atMs, equity });

const series = (...rows: [number, bigint][]): EquityPoint[] => rows.map(([atMs, equity]) => p(atMs, equity));

function drawdown(report: DrawdownReport) {
  assert.equal(report.status, "drawdown", JSON.stringify(report, (_, v) => typeof v === "bigint" ? v + "n" : v));
  return report as Extract<DrawdownReport, { status: "drawdown" }>;
}

function refused(input: unknown, code: DrawdownInputCode, index: number | null, message: RegExp): void {
  assert.throws(() => drawdownStats(input as EquityPoint[]), (error: unknown) => {
    assert.ok(error instanceof DrawdownInputError, String(error));
    assert.ok(error instanceof PnlError);
    assert.equal(error.name, "PnlError");
    assert.equal(error.code, code);
    assert.equal(error.index, index);
    assert.match(error.message, message);
    return true;
  });
}

/**
 * Independent model: mark each point underwater when it is below the running maximum, take maximal
 * underwater runs as drawdowns (the peak is the point just before a run, the recovery the point just
 * after it), and rank them with plain loops. It shares no code with the module under test.
 */
function oracle(points: readonly EquityPoint[]) {
  let high = points[0]!.equity;
  const below = points.map(({ equity }) => {
    if (equity >= high) high = equity;
    return equity < high;
  });
  const found: DrawdownEpisode[] = [];
  for (let start = 1; start < points.length; start++) {
    if (!below[start] || below[start - 1]) continue;
    let end = start;
    while (end + 1 < points.length && below[end + 1]) end++;
    const peak = points[start - 1]!;
    let trough = points[start]!;
    for (let k = start; k <= end; k++) if (points[k]!.equity < trough.equity) trough = points[k]!;
    const amount = peak.equity - trough.equity;
    let bps: DrawdownEpisode["bps"] = { status: "unavailable", reason: "peak-not-positive" };
    if (peak.equity > 0n) {
      const scaled = amount * 10_000n;
      bps = { status: "observed", value: scaled / peak.equity + (scaled % peak.equity === 0n ? 0n : 1n), rounding: "ceil" };
    }
    const after = points[end + 1];
    const last = points[points.length - 1]!;
    found.push({
      peakAtMs: peak.atMs, peakEquity: peak.equity, troughAtMs: trough.atMs, troughEquity: trough.equity,
      amount, bps, declineMs: trough.atMs - peak.atMs,
      durationMs: (after ?? last).atMs - peak.atMs,
      recovery: after === undefined
        ? { status: "not-recovered", asOfMs: last.atMs }
        : { status: "recovered", atMs: after.atMs, equity: after.equity, troughToRecoveryMs: after.atMs - trough.atMs },
    });
    start = end;
  }
  return found;
}

/** Largest e[i] - e[j] over all i < j, by brute force; 0n when equity never fell at all. */
function pairwiseMax(points: readonly EquityPoint[]): bigint {
  let best = 0n;
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const fall = points[i]!.equity - points[j]!.equity;
      if (fall > best) best = fall;
    }
  }
  return best;
}

/** Deterministic 32-bit xorshift; the same seed gives the same series on every run. */
function generator(seed: number) {
  let state = seed >>> 0 || 1;
  return (bound: number): number => {
    state ^= state << 13; state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5; state >>>= 0;
    return state % bound;
  };
}

describe("drawdown statistics of an equity series", () => {
  test("monotonic, flat and negative rising series have exactly zero drawdown", () => {
    assert.deepEqual(drawdownStats(series([0, 100n], [1_000, 150n], [2_000, 150n], [3_000, 400n])),
      { purpose: "reporting-only", status: "no-drawdown", points: 4, firstAtMs: 0, lastAtMs: 3_000 });
    assert.deepEqual(drawdownStats(series([7, 5n], [9, 5n])),
      { purpose: "reporting-only", status: "no-drawdown", points: 2, firstAtMs: 7, lastAtMs: 9 });
    assert.equal(drawdownStats(series([0, -10n], [1, -5n], [2, 0n])).status, "no-drawdown");
  });

  test("one dip with recovery reports peak, trough, bps, duration and the recovery time", () => {
    const report = drawdownStats(series(
      [0, 1_000n], [10, 1_200n], [20, 900n], [30, 1_000n], [40, 840n], [50, 1_100n], [60, 1_250n], [70, 1_300n],
    ));
    const only: DrawdownEpisode = {
      peakAtMs: 10, peakEquity: 1_200n, troughAtMs: 40, troughEquity: 840n, amount: 360n,
      bps: { status: "observed", value: 3_000n, rounding: "ceil" }, declineMs: 30, durationMs: 50,
      recovery: { status: "recovered", atMs: 60, equity: 1_250n, troughToRecoveryMs: 20 },
    };
    assert.deepEqual(report, {
      purpose: "reporting-only", status: "drawdown", points: 8, firstAtMs: 0, lastAtMs: 70, episodes: [only],
      maxDrawdown: only, maxRelativeDrawdown: { status: "observed", episode: only }, longestDrawdown: only,
    });
  });

  test("equal equity recovers, and a drawdown starts from the latest point at the peak", () => {
    const report = drawdown(drawdownStats(series([0, 100n], [5, 100n], [10, 90n], [20, 100n], [30, 100n], [40, 95n], [50, 96n])));
    assert.deepEqual(report.episodes, [
      {
        peakAtMs: 5, peakEquity: 100n, troughAtMs: 10, troughEquity: 90n, amount: 10n,
        bps: { status: "observed", value: 1_000n, rounding: "ceil" }, declineMs: 5, durationMs: 15,
        recovery: { status: "recovered", atMs: 20, equity: 100n, troughToRecoveryMs: 10 },
      },
      {
        peakAtMs: 30, peakEquity: 100n, troughAtMs: 40, troughEquity: 95n, amount: 5n,
        bps: { status: "observed", value: 500n, rounding: "ceil" }, declineMs: 10, durationMs: 20,
        recovery: { status: "not-recovered", asOfMs: 50 },
      },
    ]);
    assert.equal(report.maxDrawdown, report.episodes[0]);
    assert.equal(report.longestDrawdown, report.episodes[1]);
  });

  test("of several dips the largest wins, and a tie keeps the earliest one", () => {
    const three = drawdown(drawdownStats(series([0, 100n], [1, 70n], [2, 100n], [3, 50n], [4, 120n], [5, 80n], [6, 130n])));
    assert.deepEqual(three.episodes.map((e) => [e.peakAtMs, e.amount, e.bps]), [
      [0, 30n, { status: "observed", value: 3_000n, rounding: "ceil" }],
      [2, 50n, { status: "observed", value: 5_000n, rounding: "ceil" }],
      // 40 / 120 is 3,333.3 bps, rounded up.
      [4, 40n, { status: "observed", value: 3_334n, rounding: "ceil" }],
    ]);
    assert.equal(three.maxDrawdown, three.episodes[1]);
    assert.deepEqual(three.maxRelativeDrawdown, { status: "observed", episode: three.episodes[1] });

    const tied = drawdown(drawdownStats(series([0, 100n], [1, 80n], [2, 100n], [3, 80n], [4, 100n])));
    assert.equal(tied.episodes.length, 2);
    assert.equal(tied.maxDrawdown, tied.episodes[0]);
    assert.equal(tied.longestDrawdown, tied.episodes[0]);
    assert.deepEqual(tied.maxRelativeDrawdown, { status: "observed", episode: tied.episodes[0] });

    // Two equal lows inside one drawdown: the earliest one is the trough.
    const lows = drawdown(drawdownStats(series([0, 100n], [1, 80n], [2, 90n], [3, 80n], [4, 85n])));
    assert.deepEqual(lows.episodes.map((e) => [e.troughAtMs, e.troughEquity, e.declineMs, e.durationMs]), [[1, 80n, 1, 4]]);
  });

  test("the largest share of the peak is ranked by exact ratio, not by amount or rounded bps", () => {
    // A 60% loss on a small account outranks a 5% loss on a much larger one.
    const grown = drawdown(drawdownStats(series([0, 1_000n], [1, 400n], [2, 1_000n], [3, 100_000n], [4, 95_000n], [5, 100_000n])));
    assert.equal(grown.maxDrawdown, grown.episodes[1]);
    assert.deepEqual(grown.maxRelativeDrawdown, { status: "observed", episode: grown.episodes[0] });

    // Both round up to 1 bps, yet 2 / 30,000 is a larger ratio than 1 / 20,000.
    const rounded = drawdown(drawdownStats(series([0, 20_000n], [1, 19_999n], [2, 30_000n], [3, 29_998n], [4, 30_000n])));
    assert.deepEqual(rounded.episodes.map((e) => e.bps), [
      { status: "observed", value: 1n, rounding: "ceil" }, { status: "observed", value: 1n, rounding: "ceil" },
    ]);
    assert.deepEqual(rounded.maxRelativeDrawdown, { status: "observed", episode: rounded.episodes[1] });

    // 10 / 100 and 20 / 200 tie exactly: the earliest keeps the ratio, the larger amount keeps the maximum amount.
    const even = drawdown(drawdownStats(series([0, 100n], [1, 90n], [2, 200n], [3, 180n], [4, 200n])));
    assert.deepEqual(even.maxRelativeDrawdown, { status: "observed", episode: even.episodes[0] });
    assert.equal(even.maxDrawdown, even.episodes[1]);
  });

  test("an unrecovered tail is reported as not recovered and counts toward the longest", () => {
    const report = drawdown(drawdownStats(series(
      [0, 500n], [1_000, 400n], [2_000, 500n], [3_000, 600n], [4_000, 300n], [5_000, 350n], [9_000, 590n],
    )));
    assert.deepEqual(report.episodes[1], {
      peakAtMs: 3_000, peakEquity: 600n, troughAtMs: 4_000, troughEquity: 300n, amount: 300n,
      bps: { status: "observed", value: 5_000n, rounding: "ceil" }, declineMs: 1_000, durationMs: 6_000,
      recovery: { status: "not-recovered", asOfMs: 9_000 },
    });
    assert.equal(report.episodes[0]!.durationMs, 2_000);
    assert.equal(report.maxDrawdown, report.episodes[1]);
    assert.equal(report.longestDrawdown, report.episodes[1]);

    // An open tail exactly as long as an earlier closed drawdown does not displace it.
    const level = drawdown(drawdownStats(series([0, 10n], [1, 5n], [2, 10n], [3, 5n], [4, 6n])));
    assert.deepEqual(level.episodes.map((e) => [e.durationMs, e.recovery.status]), [[2, "recovered"], [2, "not-recovered"]]);
    assert.equal(level.longestDrawdown, level.episodes[0]);
  });

  test("a peak at or below 0 has no bps; the relative maximum is unavailable", () => {
    const report = drawdown(drawdownStats(series([0, 0n], [1, -50n], [2, 0n], [3, -20n], [4, 100n], [5, 60n])));
    assert.deepEqual(report.episodes.map((e) => [e.peakAtMs, e.peakEquity, e.amount, e.bps]), [
      [0, 0n, 50n, { status: "unavailable", reason: "peak-not-positive" }],
      [2, 0n, 20n, { status: "unavailable", reason: "peak-not-positive" }],
      [4, 100n, 40n, { status: "observed", value: 4_000n, rounding: "ceil" }],
    ]);
    assert.equal(report.maxDrawdown, report.episodes[0]);
    assert.deepEqual(report.maxRelativeDrawdown, { status: "unavailable", reason: "peak-not-positive", unratedEpisodes: 2 });

    const negative = drawdown(drawdownStats(series([0, -100n], [1, -300n], [2, -150n])));
    assert.equal(negative.maxDrawdown.amount, 200n);
    assert.deepEqual(negative.maxDrawdown.bps, { status: "unavailable", reason: "peak-not-positive" });
    assert.deepEqual(negative.maxRelativeDrawdown, { status: "unavailable", reason: "peak-not-positive", unratedEpisodes: 1 });

    // A positive peak with its trough below zero loses more than the peak.
    assert.deepEqual(drawdown(drawdownStats(series([0, 100n], [1, -50n]))).maxDrawdown.bps,
      { status: "observed", value: 15_000n, rounding: "ceil" });
  });

  test("bps are rounded up, so a positive drawdown never reads as 0 bps", () => {
    const bps = (peak: bigint, trough: bigint) => drawdown(drawdownStats(series([0, peak], [1, trough]))).maxDrawdown.bps;
    assert.deepEqual(bps(1_000_000_000n, 999_999_999n), { status: "observed", value: 1n, rounding: "ceil" });
    assert.deepEqual(bps(3n, 2n), { status: "observed", value: 3_334n, rounding: "ceil" });
    assert.deepEqual(bps(10_000n, 9_999n), { status: "observed", value: 1n, rounding: "ceil" });
    assert.deepEqual(bps(7n, 0n), { status: "observed", value: 10_000n, rounding: "ceil" });
  });

  test("bigint equity above 2^53 and timestamps near the safe integer limit stay exact", () => {
    const k = 2n ** 70n + 1n;
    const peak = 10_000n * k;
    assert.ok(peak > BigInt(Number.MAX_SAFE_INTEGER));
    const last = Number.MAX_SAFE_INTEGER;
    const report = drawdown(drawdownStats(series(
      [0, peak],
      // 3333 + 1/k bps: a float quotient would lose the 1/k and show 3,333.
      [last - 3, peak - (3_333n * k + 1n)],
      [last - 2, peak],
      [last - 1, peak - 3_333n * k],
      [last, peak - (3_333n * k - 1n)],
    )));
    assert.deepEqual(report.episodes.map((e) => [e.amount, e.bps]), [
      [3_333n * k + 1n, { status: "observed", value: 3_334n, rounding: "ceil" }],
      [3_333n * k, { status: "observed", value: 3_333n, rounding: "ceil" }],
    ]);
    assert.equal(report.episodes[0]!.durationMs, last - 2);
    assert.equal(report.episodes[1]!.durationMs, 2);
    assert.deepEqual(report.episodes[1]!.recovery, { status: "not-recovered", asOfMs: last });
    // One unit apart above 2^80: Number() could not tell these two troughs apart.
    const fine = drawdown(drawdownStats(series([0, 2n ** 80n], [1, 2n ** 80n - 3n], [2, 2n ** 80n - 1n])));
    assert.equal(fine.maxDrawdown.amount, 3n);
    assert.equal(fine.maxDrawdown.troughEquity, 2n ** 80n - 3n);
  });

  test("an empty or single-point series is insufficient, never zero", () => {
    assert.deepEqual(drawdownStats([]), { purpose: "reporting-only", status: "insufficient", reason: "empty-series", points: 0 });
    for (const equity of [0n, -5n, 10n ** 30n]) {
      const report = drawdownStats([p(42, equity)]);
      assert.deepEqual(report, { purpose: "reporting-only", status: "insufficient", reason: "single-point", points: 1 });
      assert.ok(!("maxDrawdown" in report) && !("episodes" in report));
    }
  });

  test("unordered and duplicate timestamps are refused with typed errors", () => {
    refused(series([5, 1n], [5, 2n]), "duplicate-timestamp", 1, /point 1 repeats the timestamp of point 0/);
    refused(series([5, 1n], [10, 1n], [7, 1n]), "unordered-timestamps", 2, /point 2 is earlier than point 1/);
    refused(series([0, 1n], [1, 1n], [1, 9n], [0, 9n]), "duplicate-timestamp", 2, /repeats/);
  });

  test("malformed input of any kind is refused before a result", () => {
    refused("series", "invalid-series", null, /must be an array/);
    refused({ length: 2, 0: p(0, 1n), 1: p(1, 2n) }, "invalid-series", null, /must be an array/);
    refused(undefined, "invalid-series", null, /must be an array/);
    refused([null], "invalid-point", 0, /point 0 must be an object/);
    refused([p(0, 1n), 5], "invalid-point", 1, /point 1 must be an object/);
    refused([p(0, 1n), , p(2, 1n)], "invalid-point", 1, /point 1/);
    for (const atMs of [1.5, -1, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, "5", 5n, null]) {
      refused([p(0, 1n), { atMs, equity: 1n }], "invalid-timestamp", 1, /safe integer of Unix milliseconds/);
    }
    for (const equity of [100, 1.5, "100", undefined, null, Number.NaN]) {
      refused([{ atMs: 0, equity }], "invalid-equity", 0, /bigint of integer minor units/);
    }
    // A bad last point is found, even when the points before it already show a drawdown.
    refused([p(0, 10n), p(1, 5n), { atMs: 2, equity: 7 }], "invalid-equity", 2, /point 2/);
  });

  test("the input is read once per field and never modified", () => {
    const frozen = Object.freeze(series([0, 10n], [1, 4n], [2, 12n]).map((point) => Object.freeze(point)));
    assert.equal(drawdown(drawdownStats(frozen)).maxDrawdown.amount, 6n);

    let reads = 0;
    const shifting = {
      atMs: 1,
      get equity(): bigint {
        reads++;
        return reads === 1 ? 4n : 1_000n;
      },
    };
    const report = drawdown(drawdownStats([p(0, 10n), shifting as EquityPoint]));
    assert.equal(reads, 1);
    assert.equal(report.maxDrawdown.troughEquity, 4n);
  });

  test("seeded random series match an independent run-based model and a pairwise brute force", () => {
    const next = generator(0x5eed_2026);
    let withDrawdown = 0;
    let unrated = 0;
    for (let round = 0; round < 3_000; round++) {
      const length = 2 + next(24);
      // Small values force many ties; some rounds sit near zero, some above 2^64.
      const offset = [0n, -3n, 2n ** 64n][round % 3]!;
      const points: EquityPoint[] = [];
      let atMs = next(1_000);
      for (let i = 0; i < length; i++) {
        points.push(p(atMs, offset + BigInt(next(9)) - 2n));
        atMs += 1 + next(50);
      }
      const report = drawdownStats(points);
      const expected = oracle(points);
      const fall = pairwiseMax(points);
      if (expected.length === 0) {
        assert.equal(report.status, "no-drawdown");
        assert.equal(fall, 0n);
        continue;
      }
      withDrawdown++;
      const result = drawdown(report);
      assert.deepEqual(result.episodes, expected);
      assert.equal(result.maxDrawdown.amount, fall);

      let max = expected[0]!;
      let longest = expected[0]!;
      for (const e of expected) {
        if (e.amount > max.amount) max = e;
        if (e.durationMs > longest.durationMs) longest = e;
      }
      assert.deepEqual(result.maxDrawdown, max);
      assert.deepEqual(result.longestDrawdown, longest);

      const rated = expected.filter((e) => e.peakEquity > 0n);
      if (rated.length < expected.length) {
        unrated++;
        assert.deepEqual(result.maxRelativeDrawdown,
          { status: "unavailable", reason: "peak-not-positive", unratedEpisodes: expected.length - rated.length });
      } else {
        // The earliest drawdown whose ratio no other drawdown exceeds.
        const best = rated.find((e) => rated.every((o) => e.amount * o.peakEquity >= o.amount * e.peakEquity))!;
        assert.deepEqual(result.maxRelativeDrawdown, { status: "observed", episode: best });
      }
    }
    // The generator really exercised both kinds of series.
    assert.ok(withDrawdown > 1_000 && unrated > 100, withDrawdown + " / " + unrated);
  });
});
