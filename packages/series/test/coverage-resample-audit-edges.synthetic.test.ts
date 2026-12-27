/**
 * Edges the sibling files leave open across resampleOhlcv, summarizeResampleCoverage and
 * summarizeOhlcvResampleAudit.
 *
 * Aimed at: which fault wins when a bar has several, the last usable millisecond, a cap-sized
 * audit, and one row for every audit finding code. The compiler checks that table is complete.
 *
 * Expected values are written out by hand. No network, no clock, no environment, no files.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { summarizeResampleCoverage, type ResampleCoverageSummary } from "../src/coverage-summary.js";
import { summarizeOhlcvResampleAudit, type ResampleAuditFinding, type ResampleAuditFindingCode } from "../src/resample-audit.js";
import {
  RESAMPLE_MAX_BUCKETS,
  ResampleError,
  resampleOhlcv,
  type OhlcvBar,
  type ResampleErrorCode,
  type ResampleOptions,
  type ResampleResult,
  type ResampledBar,
  type ResampledBucket,
} from "../src/resample.js";

type Resampled = Extract<ResampleResult, { status: "resampled" }>;

const MINUTE = 60_000;
const FIVE = 5 * MINUTE;
const T0 = Date.UTC(2026, 11, 27, 12, 0, 0);
const OPTIONS: ResampleOptions = { baseIntervalMs: MINUTE, targetIntervalMs: FIVE };
const BIG = 9_007_199_254_740_993n; // 2^53 + 1, which no double can hold

function bar(minute: number, open: bigint, high: bigint, low: bigint, close: bigint, volume: bigint): OhlcvBar {
  return { startMs: T0 + minute * MINUTE, open, high, low, close, volume };
}

/** Minutes 0-1 and 10-14. Rolled up to five minutes: a thin bar, a gap, a full bar. */
const SOURCE: readonly OhlcvBar[] = [
  bar(0, 100n, 110n, 95n, 105n, BIG),
  bar(1, 105n, 120n, 90n, 115n, 2n),
  bar(10, 200n, 210n, 190n, 205n, 10n),
  bar(11, 205n, 230n, 200n, 220n, 20n),
  bar(12, 220n, 225n, 170n, 180n, 30n),
  bar(13, 180n, 185n, 175n, 182n, 40n),
  bar(14, 182n, 190n, 180n, 188n, 50n),
];
const THIN = BIG + 2n;
const BAD_START = " startMs must be a nonnegative safe integer of epoch milliseconds";

function flat(startMs: number, volume = 1n): OhlcvBar {
  return { startMs, open: 7n, high: 7n, low: 7n, close: 7n, volume };
}

function roll(bars: readonly OhlcvBar[], options: ResampleOptions = OPTIONS): Resampled {
  const result = resampleOhlcv(bars, options);
  assert.equal(result.status, "resampled");
  return result as Resampled;
}

function barAt(result: Resampled, position: number): ResampledBar {
  const bucket = result.buckets[position];
  assert.ok(bucket !== undefined && bucket.kind === "bar", "bucket " + position + " should be a bar");
  return bucket;
}

function gap(fromMinute: number, toMinute: number): ResampledBucket {
  return { kind: "gap", startMs: T0 + fromMinute * MINUTE, endMs: T0 + toMinute * MINUTE, partial: false };
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function refuses(run: () => unknown, code: ResampleErrorCode, position: number | null, message: string): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof ResampleError, "expected a ResampleError, got " + String(error));
    assert.deepEqual([error.code, error.position, error.message], [code, position, message]);
    return true;
  });
}

test("a value that is not a bigint is refused in every OHLCV field, non-finite numbers included", () => {
  const values: unknown[] = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 105, "105", null, undefined, Object(105n)];
  for (const field of ["open", "high", "low", "close", "volume"] as const) {
    for (const value of values) {
      for (const position of [0, 6]) {
        const bars = SOURCE.map((item, at) => (at === position ? { ...item, [field]: value } : item)) as OhlcvBar[];
        refuses(() => resampleOhlcv(bars, OPTIONS), "invalid-bar", position, "bar " + position + " " + field + " must be a bigint in minor units");
      }
    }
  }
  for (const startMs of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, String(T0), BigInt(T0), undefined]) {
    refuses(() => resampleOhlcv([SOURCE[0]!, { ...SOURCE[1]!, startMs } as unknown as OhlcvBar], OPTIONS),
      "invalid-bar", 1, "bar 1" + BAD_START);
  }
});

test("a bar with several faults reports them in one fixed order", () => {
  const range = "bar 0 open and close must lie within low..high";
  // Every fault at once. Each step repairs only the fault that was just reported.
  const broken: Record<string, unknown> = { startMs: -1, open: 9, high: 5n, low: 0n, close: 6n, volume: -1n };
  const steps: [repair: Record<string, unknown>, code: ResampleErrorCode, message: string][] = [
    [{}, "invalid-bar", "bar 0" + BAD_START],
    [{ startMs: T0 + 1 }, "invalid-bar", "bar 0 open must be a bigint in minor units"],
    [{ open: 9n }, "inconsistent-bar", "bar 0 prices must be positive"],
    [{ low: 6n }, "inconsistent-bar", range], // high 5 is under low 6
    [{ high: 8n }, "inconsistent-bar", range], // open 9 is over high 8
    [{ open: 8n }, "inconsistent-bar", "bar 0 volume must be nonnegative"],
    [{ volume: 0n }, "misaligned-bar", "bar 0 starts at " + (T0 + 1) + ", not on a 60000 ms boundary"],
  ];
  for (const [repair, code, message] of steps) {
    Object.assign(broken, repair);
    refuses(() => resampleOhlcv([broken] as unknown as OhlcvBar[], OPTIONS), code, 0, message);
  }
  Object.assign(broken, { startMs: T0 });
  assert.deepEqual(barAt(roll([broken] as unknown as OhlcvBar[]), 0), {
    kind: "bar", startMs: T0, endMs: T0 + FIVE, open: 8n, high: 8n, low: 6n, close: 6n,
    volume: 0n, sourceBars: 1, expectedSourceBars: 5, partial: true,
  });
});

test("prices may touch their bounds but not pass them", () => {
  const legal = { startMs: T0, high: 9n, low: 4n, volume: 0n };
  for (const [open, close] of [[4n, 9n], [9n, 4n], [4n, 4n], [9n, 9n]] as const) {
    const only = barAt(roll([{ ...legal, open, close }]), 0);
    assert.deepEqual([only.open, only.high, only.low, only.close], [open, 9n, 4n, close]);
  }
  for (const [open, close] of [[3n, 5n], [10n, 5n], [5n, 3n], [5n, 10n]] as const) {
    refuses(() => resampleOhlcv([{ ...legal, open, close }], OPTIONS), "inconsistent-bar", 0, "bar 0 open and close must lie within low..high");
  }
  // The smallest legal price is one minor unit.
  assert.equal(barAt(roll([bar(0, 1n, 1n, 1n, 1n, 0n)]), 0).low, 1n);
  for (const low of [0n, -1n]) {
    refuses(() => resampleOhlcv([bar(0, 1n, 1n, low, 1n, 0n)], OPTIONS), "inconsistent-bar", 0, "bar 0 prices must be positive");
  }
});

test("unusable intervals are refused with a message that names both values", () => {
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, 0, -MINUTE]) {
    for (const options of [{ ...OPTIONS, baseIntervalMs: value }, { ...OPTIONS, targetIntervalMs: value }]) {
      refuses(() => resampleOhlcv(SOURCE, options), "invalid-interval", null, "base and target intervals must be positive safe integers of milliseconds");
    }
  }
  refuses(() => resampleOhlcv(SOURCE, { ...OPTIONS, targetIntervalMs: 90_000 }), "non-multiple-target", null,
    "target interval 90000 ms is not a whole multiple" + " of base interval 60000 ms");
});

// The documented contract sorts bars that arrive out of order. It does not refuse them.
test("unsorted bars are sorted, and refusals name the caller's position", () => {
  const shuffled = [4, 0, 6, 2, 5, 1, 3].map((at) => SOURCE[at]!);
  assert.deepEqual(roll(shuffled), roll(SOURCE));
  // Positions 1 and 2 both miss the window. The earlier bar in time is named, not the earlier position.
  const window = { startMs: T0 + FIVE, endMs: T0 + 2 * FIVE };
  const strays = [flat(T0 + FIVE), flat(T0 + 2 * FIVE), flat(T0 + FIVE - MINUTE)];
  refuses(() => resampleOhlcv(strays, { ...OPTIONS, window }), "bar-outside-window", 2, "bar 2 lies outside the observed window");
  refuses(() => resampleOhlcv(strays.slice(0, 2), { ...OPTIONS, window }), "bar-outside-window", 1, "bar 1 lies outside the observed window");
  // Both edge slots of the half-open window are inside it.
  const edges = roll([flat(window.endMs - MINUTE), flat(window.startMs)], { ...OPTIONS, window });
  assert.deepEqual([edges.buckets.length, barAt(edges, 0).sourceBars, barAt(edges, 0).partial], [1, 2, false]);
});

test("the last usable millisecond resamples and one step further is refused", () => {
  const top = Number.MAX_SAFE_INTEGER;
  const fine = { baseIntervalMs: 1, targetIntervalMs: 1 };
  const last = roll([flat(top - 1)], fine);
  assert.deepEqual(last.coverage, { startMs: top - 1, endMs: top, from: "bars" });
  assert.deepEqual(last.buckets.map((bucket) => [bucket.kind, bucket.startMs, bucket.endMs, bucket.partial]), [["bar", top - 1, top, false]]);
  assert.equal(summarizeOhlcvResampleAudit([flat(top - 1)], last).exact, true);
  refuses(() => resampleOhlcv([flat(top)], fine), "invalid-bar", 0, "bar 0" + BAD_START);
  // The bar itself fits, but a two millisecond bucket around it would end on an unsafe integer.
  refuses(() => resampleOhlcv([flat(top - 1)], { ...fine, targetIntervalMs: 2 }), "too-many-buckets", null,
    "the last target bucket ends beyond the safe integer range");
});

test("a result at the bucket cap audits exact and one more bucket is refused", () => {
  const options = { baseIntervalMs: 1, targetIntervalMs: 2 };
  const span = RESAMPLE_MAX_BUCKETS * 2;
  const ends = [flat(span - 1, BIG), flat(0, 4n)];
  const audit = summarizeOhlcvResampleAudit(ends, roll(ends, options));
  assert.equal(audit.findings.length, 0);
  assert.deepEqual(audit.coverage, {
    barCount: 2, gapCount: 999_998, partialCount: 0, totalBuckets: 1_000_000, totalVolume: BIG + 4n, gapRatioBps: 9_999,
  });
  refuses(() => resampleOhlcv([flat(0), flat(span)], options), "too-many-buckets", null, "1000001 target buckets exceed the limit of 1000000");
});

test("every target interval keeps the same volume, extremes, first open and last close", () => {
  const factors = [1, 2, 3, 4, 5, 6, 7, 10, 15, 30, 60, 1_440];
  const barCounts: number[] = [];
  for (const factor of factors) {
    const result = roll(SOURCE, { baseIntervalMs: MINUTE, targetIntervalMs: factor * MINUTE });
    const bars = result.buckets.filter((bucket): bucket is ResampledBar => bucket.kind === "bar");
    const label = "factor " + factor;
    assert.equal(bars.reduce((sum, item) => sum + item.volume, 0n), 9_007_199_254_741_145n, label);
    assert.equal(bars.reduce((sum, item) => sum + item.sourceBars, 0), 7, label);
    assert.equal(bars.reduce((best, item) => (item.high > best ? item.high : best), 0n), 230n, label);
    assert.equal(bars.reduce((best, item) => (item.low < best ? item.low : best), 1_000n), 90n, label);
    assert.deepEqual([bars[0]!.open, bars.at(-1)!.close], [100n, 188n], label);
    for (const item of bars) {
      assert.ok(item.low <= item.open && item.open <= item.high && item.low <= item.close && item.close <= item.high, label);
    }
    assert.equal(summarizeOhlcvResampleAudit(SOURCE, result).exact, true, label);
    barCounts.push(bars.length);
  }
  assert.deepEqual(barCounts, [7, 4, 3, 3, 2, 3, 3, 2, 1, 1, 1, 1]);
});

test("a result shares nothing with its frozen source bars", () => {
  const source = deepFreeze(structuredClone(SOURCE));
  const result = roll(source);
  for (const bucket of result.buckets) {
    if (bucket.kind === "bar") bucket.volume = 0n;
    bucket.startMs = 0;
  }
  assert.deepEqual(source, SOURCE);
  assert.equal(barAt(roll(source), 0).volume, THIN);
});

test("empty, all-gap, single-bar and partial results give whole numbers without touching input", () => {
  const nothing = { barCount: 0, gapCount: 0, partialCount: 0, totalBuckets: 0, totalVolume: 0n, gapRatioBps: null };
  const window = (from: number, to: number): ResampleOptions => ({ ...OPTIONS, window: { startMs: T0 + from * MINUTE, endMs: T0 + to * MINUTE } });
  const cases: [label: string, bars: readonly OhlcvBar[], options: ResampleOptions, expected: ResampleCoverageSummary][] = [
    ["empty", [], OPTIONS, nothing],
    ["all gaps", [], window(0, 15), { ...nothing, gapCount: 3, totalBuckets: 3, gapRatioBps: 10_000 }],
    ["all gaps, cut at both ends", [], window(4, 11), { ...nothing, gapCount: 3, partialCount: 2, totalBuckets: 3, gapRatioBps: 10_000 }],
    ["one bar on its own", [SOURCE[0]!], OPTIONS, { ...nothing, barCount: 1, partialCount: 1, totalBuckets: 1, totalVolume: BIG, gapRatioBps: 0 }],
    ["one bar at the base interval", [SOURCE[0]!], { ...OPTIONS, targetIntervalMs: MINUTE }, { ...nothing, barCount: 1, totalBuckets: 1, totalVolume: BIG, gapRatioBps: 0 }],
    ["one bar among seven buckets", [SOURCE[2]!], window(0, 35), { ...nothing, barCount: 1, gapCount: 6, totalBuckets: 7, totalVolume: 10n, gapRatioBps: 8_571 }],
    ["thin bar, gap, full bar", SOURCE, OPTIONS, { ...nothing, barCount: 2, gapCount: 1, totalBuckets: 3, totalVolume: BIG + 152n, gapRatioBps: 3_333 }],
  ];
  for (const [label, bars, options, expected] of cases) {
    const result = deepFreeze(resampleOhlcv(bars, options));
    const before = structuredClone(result);
    const summary = summarizeResampleCoverage(result);
    assert.deepEqual(summary, expected, label);
    assert.deepEqual(summarizeResampleCoverage(result), summary, label);
    assert.deepEqual(result, before, label);
    for (const value of Object.values(summary)) {
      assert.ok(value === null || typeof value === "bigint" || Number.isSafeInteger(value), label);
    }
  }
});

interface Damage {
  /** Source bars to audit against, when not SOURCE. */
  bars?: readonly OhlcvBar[];
  damage: (result: Resampled) => void;
  /** Every finding the damage gives, as [code, subject, position, expected, actual]. */
  findings: [ResampleAuditFindingCode, ResampleAuditFinding["subject"], number | null, ResampleAuditFinding["expected"], ResampleAuditFinding["actual"]][];
  delta: bigint;
  volumeConserved: boolean;
  envelopeConserved: boolean;
}

/** Damage that keeps every volume and every envelope. */
const HARMLESS = { delta: 0n, volumeConserved: true, envelopeConserved: true };

/** One row per documented code. A code added to the source without a row here fails to compile. */
const DAMAGE: Record<ResampleAuditFindingCode, Damage> = {
  "status-mismatch": {
    // No bars and no buckets, yet the result claims it observed a range.
    bars: [],
    damage: (result) => { result.buckets = []; },
    findings: [["status-mismatch", "result", null, "empty", "resampled"]],
    delta: 0n, volumeConserved: false, envelopeConserved: false,
  },
  "coverage-start-mismatch": {
    damage: (result) => { result.coverage.startMs -= MINUTE; },
    findings: [["coverage-start-mismatch", "result", null, T0, T0 - MINUTE]],
    ...HARMLESS,
  },
  "coverage-end-mismatch": {
    damage: (result) => { result.coverage.endMs -= MINUTE; },
    findings: [["coverage-end-mismatch", "result", null, T0 + 15 * MINUTE, T0 + 14 * MINUTE]],
    ...HARMLESS,
  },
  "bucket-count-mismatch": {
    damage: (result) => { result.buckets.push(gap(15, 20)); },
    findings: [["bucket-count-mismatch", "result", null, 3, 4]],
    ...HARMLESS,
  },
  "bucket-bounds-mismatch": {
    damage: (result) => { result.buckets[1] = gap(5, 9); },
    findings: [["bucket-bounds-mismatch", "bucket", 1, (T0 + FIVE) + ".." + (T0 + 2 * FIVE), (T0 + FIVE) + ".." + (T0 + 9 * MINUTE)]],
    ...HARMLESS,
  },
  "partial-mismatch": {
    damage: (result) => { result.buckets[1]!.partial = true; },
    findings: [["partial-mismatch", "bucket", 1, false, true]],
    ...HARMLESS,
  },
  "expected-count-mismatch": {
    // A thin bar that lowers its own target would look complete.
    damage: (result) => { barAt(result, 0).expectedSourceBars = 2; },
    findings: [["expected-count-mismatch", "bucket", 0, 5, 2]],
    ...HARMLESS,
  },
  "gap-holds-source": {
    // The leftover volume on the forged gap must not count as reported volume.
    damage: (result) => { result.buckets[0] = { ...barAt(result, 0), kind: "gap" } as unknown as ResampledBucket; },
    findings: [["gap-holds-source", "bucket", 0, 0, 2]],
    delta: -THIN, volumeConserved: false, envelopeConserved: false,
  },
  "bar-without-source": {
    damage: (result) => { result.buckets[1] = { ...barAt(result, 0), ...gap(5, 10), kind: "bar", volume: 0n } as ResampledBar; },
    findings: [["bar-without-source", "bucket", 1, 0, 2]],
    delta: 0n, volumeConserved: true, envelopeConserved: false,
  },
  "volume-mismatch": {
    // One unit off above 2^53, which a double comparison would miss.
    damage: (result) => { barAt(result, 0).volume -= 1n; },
    findings: [["volume-mismatch", "bucket", 0, THIN, THIN - 1n]],
    delta: -1n, volumeConserved: false, envelopeConserved: true,
  },
  "high-below-source": {
    damage: (result) => { barAt(result, 2).high = 229n; },
    findings: [["high-below-source", "bucket", 2, 230n, 229n]],
    delta: 0n, volumeConserved: true, envelopeConserved: false,
  },
  "low-above-source": {
    damage: (result) => { barAt(result, 2).low = 171n; },
    findings: [["low-above-source", "bucket", 2, 170n, 171n]],
    delta: 0n, volumeConserved: true, envelopeConserved: false,
  },
  "high-above-source": {
    damage: (result) => { barAt(result, 2).high = 231n; },
    findings: [["high-above-source", "bucket", 2, 230n, 231n]],
    ...HARMLESS,
  },
  "low-below-source": {
    damage: (result) => { barAt(result, 2).low = 169n; },
    findings: [["low-below-source", "bucket", 2, 170n, 169n]],
    ...HARMLESS,
  },
  "open-mismatch": {
    damage: (result) => { barAt(result, 2).open = 199n; },
    findings: [["open-mismatch", "bucket", 2, 200n, 199n]],
    ...HARMLESS,
  },
  "close-mismatch": {
    damage: (result) => { barAt(result, 2).close = 189n; },
    findings: [["close-mismatch", "bucket", 2, 188n, 189n]],
    ...HARMLESS,
  },
  "source-count-mismatch": {
    damage: (result) => { barAt(result, 0).sourceBars = 5; },
    findings: [["source-count-mismatch", "bucket", 0, 2, 5]],
    ...HARMLESS,
  },
  "source-double-counted": {
    damage: (result) => { result.buckets.push({ ...barAt(result, 0) }); },
    findings: [
      ["bucket-count-mismatch", "result", null, 3, 4],
      ["source-double-counted", "source", 0, 1, 2],
      ["source-double-counted", "source", 1, 1, 2],
    ],
    delta: THIN, volumeConserved: false, envelopeConserved: true,
  },
  "source-unbucketed": {
    damage: (result) => { result.buckets.pop(); },
    findings: [
      ["bucket-count-mismatch", "result", null, 3, 2],
      ...[10, 11, 12, 13, 14].map((minute, at): Damage["findings"][number] =>
        ["source-unbucketed", "source", at + 2, T0 + minute * MINUTE, null]),
    ],
    delta: -150n, volumeConserved: false, envelopeConserved: false,
  },
};

test("each documented finding code has damage that gives exactly its findings", () => {
  const honest = roll(SOURCE);
  assert.equal(summarizeOhlcvResampleAudit(SOURCE, honest).exact, true);
  const rows = Object.entries(DAMAGE);
  assert.equal(rows.length, 19);
  for (const [code, row] of rows) {
    const bars = deepFreeze(structuredClone(row.bars ?? SOURCE));
    const result = structuredClone(honest);
    row.damage(result);
    deepFreeze(result);
    const audit = summarizeOhlcvResampleAudit(bars, result);
    assert.ok(row.findings.some((finding) => finding[0] === code), code);
    assert.deepEqual(audit.findings, row.findings.map(([found, subject, position, expected, actual]) =>
      ({ code: found, subject, position, expected, actual })), code);
    assert.deepEqual([audit.volumeDelta, audit.volumeConserved, audit.envelopeConserved, audit.exact],
      [row.delta, row.volumeConserved, row.envelopeConserved, false], code);
    assert.deepEqual(summarizeOhlcvResampleAudit(bars, result), audit, code);
  }
});

test("a result with bars but no source at all is wrong at every level", () => {
  const audit = summarizeOhlcvResampleAudit([], roll(SOURCE));
  assert.deepEqual(audit.findings.map(({ code, position, expected, actual }) => [code, position, expected, actual]), [
    ["status-mismatch", null, "empty", "resampled"],
    ["bucket-count-mismatch", null, 0, 3],
    ["bar-without-source", 0, 0, 2],
    ["volume-mismatch", 0, 0n, THIN],
    ["bar-without-source", 2, 0, 5],
    ["volume-mismatch", 2, 0n, 150n],
  ]);
  assert.deepEqual([audit.sourceBars, audit.sourceVolume, audit.volumeDelta], [0, 0n, THIN + 150n]);
});

test("a relabelled interval breaks the grid but not the value checks", () => {
  // Ten full minutes give two full five-minute bars.
  const source = Array.from({ length: 10 }, (_, minute) => bar(minute, 5n, 9n, 4n, 6n, 1n));
  const audited = (change: Partial<Resampled>): unknown[] => {
    const audit = summarizeOhlcvResampleAudit(source, { ...roll(source), ...change } as Resampled);
    assert.deepEqual([audit.volumeConserved, audit.envelopeConserved, audit.exact], [true, true, false]);
    return audit.findings.map(({ code, position, expected, actual }) => [code, position, expected, actual]);
  };
  // Half-minute base: the last bar would end 30 seconds sooner. Each bucket would need ten.
  assert.deepEqual(audited({ baseIntervalMs: MINUTE / 2 }), [
    ["coverage-end-mismatch", null, T0 + 9.5 * MINUTE, T0 + 10 * MINUTE],
    ["expected-count-mismatch", 0, 10, 5],
    ["partial-mismatch", 1, true, false],
    ["expected-count-mismatch", 1, 10, 5],
  ]);
  // Ten-minute target: one wide bucket is due, not two.
  assert.deepEqual(audited({ targetIntervalMs: 2 * FIVE }), [
    ["bucket-count-mismatch", null, 1, 2],
    ["bucket-bounds-mismatch", 0, T0 + ".." + (T0 + 2 * FIVE), T0 + ".." + (T0 + FIVE)],
    ["expected-count-mismatch", 0, 10, 5],
    ["expected-count-mismatch", 1, 10, 5],
  ]);
  // A base coarser than the bars is refused by the resampler's own grid check.
  refuses(() => audited({ baseIntervalMs: FIVE }), "misaligned-bar", 1, "bar 1 starts at " + (T0 + MINUTE) + ", not on a 300000 ms boundary");
});

test("a named window the resampler would refuse is refused by the audit too", () => {
  const audited = (startMs: number, endMs: number) => () =>
    summarizeOhlcvResampleAudit(SOURCE, { ...roll(SOURCE), coverage: { startMs, endMs, from: "window" } });
  const invalid = "window must be a nonempty range with both ends on base interval boundaries";
  refuses(audited(T0, T0 + 15 * MINUTE + 1), "invalid-window", null, invalid);
  refuses(audited(T0, T0), "invalid-window", null, invalid);
  refuses(audited(T0, T0 + 14 * MINUTE), "bar-outside-window", 6, "bar 6 lies outside the observed window");
  assert.equal(audited(T0, T0 + 15 * MINUTE)().exact, true);
});

test("a malformed number or price in the audited result is refused by name", () => {
  const refusesShape = (edit: (result: Resampled) => object, field: string, values: unknown[], message: string): void => {
    for (const value of values) {
      const result = structuredClone(roll(SOURCE));
      Object.assign(edit(result), { [field]: value });
      assert.throws(() => summarizeOhlcvResampleAudit(SOURCE, result), { name: "TypeError", message }, field + " " + String(value));
    }
  };
  const integers: unknown[] = [Number.NaN, Number.POSITIVE_INFINITY, 1.5, "5", 5n, null, undefined];
  const prices: unknown[] = [Number.NaN, Number.POSITIVE_INFINITY, 188, "188", null, undefined];
  for (const field of ["startMs", "endMs"]) {
    refusesShape((result) => result.coverage, field, integers, "coverage " + field + " must be a safe integer");
    // Position 1 is a gap: bounds are checked on gaps too.
    refusesShape((result) => result.buckets[1]!, field, integers, "bucket 1 " + field + " must be a safe integer");
  }
  for (const field of ["sourceBars", "expectedSourceBars"]) {
    refusesShape((result) => barAt(result, 2), field, integers, "bucket 2 " + field + " must be a safe integer");
  }
  for (const field of ["open", "high", "low", "close", "volume"]) {
    refusesShape((result) => barAt(result, 2), field, prices, "bucket 2 " + field + " must be a bigint in minor units");
  }
});
