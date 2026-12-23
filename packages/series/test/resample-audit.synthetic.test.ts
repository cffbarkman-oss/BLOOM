/**
 * Synthetic tests for summarizeOhlcvResampleAudit.
 *
 * Every bar here is made up in the test. No network, no clock, no environment, no files.
 * Honest results come from the real resampleOhlcv; tampered results are structured clones of
 * them with one field changed, so each finding is pinned to the change that causes it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  summarizeOhlcvResampleAudit,
  type OhlcvResampleAudit,
  type ResampleAuditFinding,
} from "../src/resample-audit.js";
import { resampleOhlcv, ResampleError, type OhlcvBar, type ResampleOptions, type ResampleResult, type ResampledBar } from "../src/resample.js";

const MINUTE = 60_000;
const FIVE = 5 * MINUTE;
const T0 = Date.UTC(2026, 11, 17, 12, 0, 0);
const OPTIONS = { baseIntervalMs: MINUTE, targetIntervalMs: FIVE };

/**
 * One source bar at `minute` after T0. The low dips every few minutes, so a bucket's lowest low
 * is often not its first bar's low, and its highest high is never its first bar's high.
 */
function bar(minute: number, volume: bigint): OhlcvBar {
  const base = 1_000n + BigInt(minute) * 3n;
  return { startMs: T0 + minute * MINUTE, open: base + 1n, high: base + 2n + BigInt(minute % 4), low: base - BigInt((minute % 3) * 5), close: base, volume };
}

/** Bars at minutes 0..11 with volume 10 * (minute + 1): three five-minute buckets, the last partial. */
const TWELVE: OhlcvBar[] = Array.from({ length: 12 }, (_, minute) => bar(minute, 10n * BigInt(minute + 1)));

function honest(bars: readonly OhlcvBar[], options: ResampleOptions = OPTIONS): ResampleResult {
  return resampleOhlcv(bars, options);
}

function resampled(result: ResampleResult): Extract<ResampleResult, { status: "resampled" }> {
  assert.equal(result.status, "resampled");
  return result as Extract<ResampleResult, { status: "resampled" }>;
}

function barAt(result: ResampleResult, position: number): ResampledBar {
  const bucket = resampled(result).buckets[position]!;
  assert.equal(bucket.kind, "bar");
  return bucket as ResampledBar;
}

function codes(audit: OhlcvResampleAudit): string[] {
  return audit.findings.map((finding) => finding.code);
}

function bucketFinding(code: ResampleAuditFinding["code"], position: number, expected: ResampleAuditFinding["expected"], actual: ResampleAuditFinding["actual"]): ResampleAuditFinding {
  return { code, subject: "bucket", position, expected, actual };
}

test("empty series and empty result audit as exact, with a null gap ratio", () => {
  const audit = summarizeOhlcvResampleAudit([], honest([]));
  assert.deepEqual(audit, {
    status: "empty",
    coverage: { barCount: 0, gapCount: 0, partialCount: 0, totalBuckets: 0, totalVolume: 0n, gapRatioBps: null },
    sourceBars: 0,
    sourceVolume: 0n,
    volumeDelta: 0n,
    volumeConserved: true,
    envelopeConserved: true,
    exact: true,
    findings: [],
  });
});

test("honest multi-bucket rollup conserves volume and envelope exactly", () => {
  const result = honest(TWELVE);
  const audit = summarizeOhlcvResampleAudit(TWELVE, result);
  // Volumes 10..120 step 10 sum to 780.
  assert.deepEqual(audit, {
    status: "resampled",
    coverage: { barCount: 3, gapCount: 0, partialCount: 1, totalBuckets: 3, totalVolume: 780n, gapRatioBps: 0 },
    sourceBars: 12,
    sourceVolume: 780n,
    volumeDelta: 0n,
    volumeConserved: true,
    envelopeConserved: true,
    exact: true,
    findings: [],
  });
  // The audit's own recomputation agrees with the per-bucket values resampleOhlcv chose.
  assert.equal(barAt(result, 0).volume, 150n);
  assert.equal(barAt(result, 1).volume, 400n);
  assert.equal(barAt(result, 2).volume, 230n);
});

test("sparse gapped window keeps gaps as gaps and audits exact", () => {
  const bars = [bar(0, 4n), bar(1, 6n), bar(12, 9n)];
  const result = honest(bars, { ...OPTIONS, window: { startMs: T0, endMs: T0 + 4 * FIVE } });
  const audit = summarizeOhlcvResampleAudit(bars, result);
  assert.deepEqual(resampled(result).buckets.map((bucket) => bucket.kind), ["bar", "gap", "bar", "gap"]);
  assert.deepEqual(audit.coverage, { barCount: 2, gapCount: 2, partialCount: 0, totalBuckets: 4, totalVolume: 19n, gapRatioBps: 5000 });
  assert.equal(audit.sourceVolume, 19n);
  assert.equal(audit.exact, true);
  assert.deepEqual(audit.findings, []);
});

test("bars in any input order give the same audit; inputs are not mutated", () => {
  const shuffled = [TWELVE[7]!, TWELVE[0]!, TWELVE[11]!, ...TWELVE.slice(1, 7), ...TWELVE.slice(8, 11)];
  const result = honest(TWELVE);
  const barsBefore = structuredClone(shuffled);
  const resultBefore = structuredClone(result);
  const first = summarizeOhlcvResampleAudit(shuffled, result);
  const second = summarizeOhlcvResampleAudit(shuffled, result);
  assert.deepEqual(first, summarizeOhlcvResampleAudit(TWELVE, result));
  assert.deepEqual(first, second);
  assert.deepEqual(shuffled, barsBefore);
  assert.deepEqual(result, resultBefore);
});

test("one extra volume unit is a volume-mismatch with the exact sum", () => {
  const result = structuredClone(honest(TWELVE));
  barAt(result, 1).volume += 1n;
  const audit = summarizeOhlcvResampleAudit(TWELVE, result);
  assert.deepEqual(audit.findings, [bucketFinding("volume-mismatch", 1, 400n, 401n)]);
  assert.equal(audit.volumeDelta, 1n);
  assert.equal(audit.volumeConserved, false);
  assert.equal(audit.envelopeConserved, true);
  assert.equal(audit.exact, false);
});

test("volume moved between buckets is caught although totals still match", () => {
  const result = structuredClone(honest(TWELVE));
  barAt(result, 0).volume -= 5n;
  barAt(result, 2).volume += 5n;
  const audit = summarizeOhlcvResampleAudit(TWELVE, result);
  assert.equal(audit.volumeDelta, 0n);
  assert.equal(audit.coverage.totalVolume, audit.sourceVolume);
  assert.deepEqual(audit.findings, [
    bucketFinding("volume-mismatch", 0, 150n, 145n),
    bucketFinding("volume-mismatch", 2, 230n, 235n),
  ]);
  assert.equal(audit.volumeConserved, false);
});

test("a high clipped below the source high breaches the envelope", () => {
  const result = structuredClone(honest(TWELVE));
  const bucket = barAt(result, 1);
  const sourceHigh = bucket.high;
  bucket.high = sourceHigh - 1n;
  const audit = summarizeOhlcvResampleAudit(TWELVE, result);
  assert.deepEqual(audit.findings, [bucketFinding("high-below-source", 1, sourceHigh, sourceHigh - 1n)]);
  assert.equal(audit.envelopeConserved, false);
  assert.equal(audit.volumeConserved, true);
});

test("a low lifted above the source low breaches the envelope", () => {
  const result = structuredClone(honest(TWELVE));
  const bucket = barAt(result, 0);
  const sourceLow = bucket.low;
  bucket.low = sourceLow + 1n;
  const audit = summarizeOhlcvResampleAudit(TWELVE, result);
  assert.deepEqual(audit.findings, [bucketFinding("low-above-source", 0, sourceLow, sourceLow + 1n)]);
  assert.equal(audit.envelopeConserved, false);
});

test("a widened envelope keeps containment but is not exact", () => {
  const result = structuredClone(honest(TWELVE));
  const bucket = barAt(result, 2);
  const { high, low } = bucket;
  bucket.high = high + 7n;
  bucket.low = low - 7n;
  const audit = summarizeOhlcvResampleAudit(TWELVE, result);
  assert.deepEqual(audit.findings, [
    bucketFinding("high-above-source", 2, high, high + 7n),
    bucketFinding("low-below-source", 2, low, low - 7n),
  ]);
  assert.equal(audit.envelopeConserved, true);
  assert.equal(audit.volumeConserved, true);
  assert.equal(audit.exact, false);
});

test("open, close, source count and expected count are each recomputed", () => {
  const result = structuredClone(honest(TWELVE));
  const bucket = barAt(result, 2);
  const { open, close } = bucket;
  bucket.open = open + 1n;
  bucket.close = close + 2n;
  bucket.sourceBars = 5;
  bucket.expectedSourceBars = 2;
  const audit = summarizeOhlcvResampleAudit(TWELVE, result);
  assert.deepEqual(audit.findings, [
    bucketFinding("expected-count-mismatch", 2, 5, 2),
    bucketFinding("open-mismatch", 2, open, open + 1n),
    bucketFinding("close-mismatch", 2, close, close + 2n),
    bucketFinding("source-count-mismatch", 2, 2, 5),
  ]);
  assert.equal(audit.volumeConserved, true);
  assert.equal(audit.envelopeConserved, true);
});

test("a bar bucket rewritten as a gap hides its source volume", () => {
  const result = structuredClone(honest(TWELVE));
  const original = barAt(result, 1);
  resampled(result).buckets[1] = { kind: "gap", startMs: original.startMs, endMs: original.endMs, partial: false };
  const audit = summarizeOhlcvResampleAudit(TWELVE, result);
  assert.deepEqual(audit.findings, [bucketFinding("gap-holds-source", 1, 0, 5)]);
  assert.equal(audit.coverage.gapCount, 1);
  assert.equal(audit.volumeDelta, -400n);
  assert.equal(audit.volumeConserved, false);
  assert.equal(audit.envelopeConserved, false);
  // One lone source bar is enough: the sparse bucket at minute 12 rewritten as a gap.
  const sparse = [bar(0, 4n), bar(12, 9n)];
  const lone = structuredClone(honest(sparse));
  const tail = barAt(lone, 2);
  resampled(lone).buckets[2] = { kind: "gap", startMs: tail.startMs, endMs: tail.endMs, partial: tail.partial };
  assert.deepEqual(summarizeOhlcvResampleAudit(sparse, lone).findings, [bucketFinding("gap-holds-source", 2, 0, 1)]);
});

test("a gap filled with an invented bar is flagged", () => {
  const bars = [bar(0, 4n), bar(12, 9n)];
  const result = structuredClone(honest(bars));
  const gap = resampled(result).buckets[1]!;
  assert.equal(gap.kind, "gap");
  resampled(result).buckets[1] = {
    kind: "bar", startMs: gap.startMs, endMs: gap.endMs, open: 1_010n, high: 1_010n, low: 1_010n, close: 1_010n,
    volume: 7n, sourceBars: 1, expectedSourceBars: 5, partial: false,
  };
  const audit = summarizeOhlcvResampleAudit(bars, result);
  assert.deepEqual(audit.findings, [
    bucketFinding("bar-without-source", 1, 0, 1),
    bucketFinding("volume-mismatch", 1, 0n, 7n),
  ]);
  assert.equal(audit.volumeDelta, 7n);
  assert.equal(audit.volumeConserved, false);
  assert.equal(audit.envelopeConserved, false);
});

test("a dropped final bucket leaves its source bars unbucketed", () => {
  // Input order puts minute 11 first, so its input position (0) differs from its time order.
  const bars = [TWELVE[11]!, ...TWELVE.slice(0, 11)];
  const result = structuredClone(honest(bars));
  resampled(result).buckets.pop();
  const audit = summarizeOhlcvResampleAudit(bars, result);
  assert.deepEqual(audit.findings, [
    { code: "bucket-count-mismatch", subject: "result", position: null, expected: 3, actual: 2 },
    { code: "source-unbucketed", subject: "source", position: 11, expected: T0 + 10 * MINUTE, actual: null },
    { code: "source-unbucketed", subject: "source", position: 0, expected: T0 + 11 * MINUTE, actual: null },
  ]);
  assert.equal(audit.volumeDelta, -230n);
  assert.equal(audit.volumeConserved, false);
  assert.equal(audit.envelopeConserved, false);
});

test("an overlapping bucket counts a source bar twice", () => {
  const result = structuredClone(honest(TWELVE));
  // Stretch bucket 0 one minute into bucket 1, so minute 5 falls in both.
  const stretched = barAt(result, 0);
  stretched.endMs += MINUTE;
  const audit = summarizeOhlcvResampleAudit(TWELVE, result);
  // Minute 5 has volume 60, high 1018 and close 1015; bucket 0 still carries minutes 0..4 only.
  assert.deepEqual(audit.findings, [
    bucketFinding("bucket-bounds-mismatch", 0, T0 + ".." + (T0 + FIVE), T0 + ".." + (T0 + FIVE + MINUTE)),
    bucketFinding("volume-mismatch", 0, 210n, 150n),
    bucketFinding("high-below-source", 0, 1_018n, 1_014n),
    bucketFinding("close-mismatch", 0, 1_015n, 1_012n),
    bucketFinding("source-count-mismatch", 0, 6, 5),
    { code: "source-double-counted", subject: "source", position: 5, expected: 1, actual: 2 },
  ]);
  assert.equal(audit.volumeDelta, 0n);
  assert.equal(audit.volumeConserved, false);
});

test("a flipped partial flag is a grid finding only", () => {
  const result = structuredClone(honest(TWELVE));
  barAt(result, 2).partial = false;
  const audit = summarizeOhlcvResampleAudit(TWELVE, result);
  assert.deepEqual(audit.findings, [bucketFinding("partial-mismatch", 2, true, false)]);
  assert.equal(audit.coverage.partialCount, 0);
  assert.equal(audit.volumeConserved, true);
  assert.equal(audit.envelopeConserved, true);
  assert.equal(audit.exact, false);
});

test("an empty result for observed bars is a status mismatch", () => {
  const audit = summarizeOhlcvResampleAudit(TWELVE, { status: "empty", baseIntervalMs: MINUTE, targetIntervalMs: FIVE });
  assert.deepEqual(codes(audit).slice(0, 2), ["status-mismatch", "bucket-count-mismatch"]);
  assert.deepEqual(audit.findings[0], { code: "status-mismatch", subject: "result", position: null, expected: "resampled", actual: "empty" });
  assert.equal(codes(audit).filter((code) => code === "source-unbucketed").length, 12);
  assert.equal(audit.sourceVolume, 780n);
  assert.equal(audit.volumeDelta, -780n);
  assert.equal(audit.volumeConserved, false);
  assert.equal(audit.envelopeConserved, false);
});

test("a coverage range the bars do not give is reported", () => {
  const result = structuredClone(honest(TWELVE));
  resampled(result).coverage.endMs += MINUTE;
  const audit = summarizeOhlcvResampleAudit(TWELVE, result);
  assert.deepEqual(audit.findings, [
    { code: "coverage-end-mismatch", subject: "result", position: null, expected: T0 + 12 * MINUTE, actual: T0 + 13 * MINUTE },
  ]);
});

test("volumes beyond 2^53 are summed exactly", () => {
  const huge = 2n ** 70n;
  const bars = [bar(0, huge + 1n), bar(1, huge + 2n), bar(2, huge + 3n)];
  const result = structuredClone(honest(bars));
  assert.equal(summarizeOhlcvResampleAudit(bars, result).exact, true);
  // One unit off at this size is invisible to a double, but not to the audit.
  barAt(result, 0).volume -= 1n;
  const audit = summarizeOhlcvResampleAudit(bars, result);
  assert.deepEqual(audit.findings, [bucketFinding("volume-mismatch", 0, 3n * huge + 6n, 3n * huge + 5n)]);
  assert.equal(audit.volumeDelta, -1n);
});

test("source bars the resampler refuses throw its ResampleError", () => {
  const result = honest(TWELVE);
  const refused = (bars: OhlcvBar[], code: string): void => {
    assert.throws(() => summarizeOhlcvResampleAudit(bars, result), (error: unknown) => error instanceof ResampleError && error.code === code);
  };
  refused([...TWELVE, TWELVE[3]!], "duplicate-bar");
  refused([{ ...TWELVE[0]!, startMs: T0 + 1 }], "misaligned-bar");
  refused([{ ...TWELVE[0]!, low: TWELVE[0]!.high + 1n }], "inconsistent-bar");
  const windowed = honest([bar(0, 1n)], { ...OPTIONS, window: { startMs: T0, endMs: T0 + FIVE } });
  assert.throws(() => summarizeOhlcvResampleAudit([bar(6, 1n)], windowed), (error: unknown) => error instanceof ResampleError && error.code === "bar-outside-window");
  assert.throws(
    () => summarizeOhlcvResampleAudit(TWELVE, { ...resampled(result), targetIntervalMs: 7 * MINUTE / 2 }),
    (error: unknown) => error instanceof ResampleError && error.code === "non-multiple-target",
  );
});

test("result shapes the resampler never builds are refused, not guessed", () => {
  const typeError = (result: unknown, pattern: RegExp): void => {
    assert.throws(() => summarizeOhlcvResampleAudit(TWELVE, result as ResampleResult), (error: unknown) => error instanceof TypeError && pattern.test(error.message));
  };
  typeError(null, /must be an object/);
  typeError({ ...honest(TWELVE), status: "flat" }, /unknown resample status/);
  const holed = structuredClone(honest(TWELVE));
  delete (resampled(holed).buckets as unknown[])[1];
  typeError(holed, /hole/);
  const noOpen = structuredClone(honest(TWELVE));
  (barAt(noOpen, 0) as unknown as { open: number }).open = 1001;
  typeError(noOpen, /bucket 0 open must be a bigint/);
  const badStart = structuredClone(honest(TWELVE));
  (resampled(badStart).buckets[2] as unknown as { startMs: string }).startMs = "noon";
  typeError(badStart, /bucket 2 startMs must be a safe integer/);
  const noCoverage = structuredClone(honest(TWELVE));
  (resampled(noCoverage) as unknown as { coverage: null }).coverage = null;
  typeError(noCoverage, /coverage object/);
  const badFrom = structuredClone(honest(TWELVE));
  (resampled(badFrom).coverage as unknown as { from: string }).from = "guess";
  typeError(badFrom, /unknown coverage source/);
  const inverted = structuredClone(honest(TWELVE));
  barAt(inverted, 0).low = barAt(inverted, 0).high + 1n;
  assert.throws(() => summarizeOhlcvResampleAudit(TWELVE, inverted), (error: unknown) => error instanceof RangeError && /low must not exceed high/.test(error.message));
});
