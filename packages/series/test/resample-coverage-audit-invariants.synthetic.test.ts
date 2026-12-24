/**
 * Invariants that tie resampleOhlcv, summarizeResampleCoverage and summarizeOhlcvResampleAudit together.
 *
 * The sibling files pin single examples and one seeded comparison. This file walks small grids
 * exhaustively: occupancy patterns, arrival orders, window offsets and one-unit tampers.
 * Expected values come from slot arithmetic in the test.
 *
 * Every bar is synthetic. No network, no clock, no environment, no files.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { summarizeResampleCoverage } from "../src/coverage-summary.js";
import { summarizeOhlcvResampleAudit, type ResampleAuditFindingCode } from "../src/resample-audit.js";
import {
  RESAMPLE_MAX_BUCKETS,
  ResampleError,
  resampleOhlcv,
  type OhlcvBar,
  type ResampleErrorCode,
  type ResampleOptions,
  type ResampleResult,
  type ResampledBar,
} from "../src/resample.js";

type Resampled = Extract<ResampleResult, { status: "resampled" }>;

const MINUTE = 60_000;
const FACTOR = 3;
const TARGET = FACTOR * MINUTE;
const SLOTS = 9;
const T0 = Date.UTC(2026, 11, 22, 12, 0, 0);
const OPTIONS: ResampleOptions = { baseIntervalMs: MINUTE, targetIntervalMs: TARGET };

/** [open, high, low, close, volume] per slot. Volumes exceed 2^53 and differ in their last digits. */
const BIG = 2n ** 60n;
const SHAPES: readonly (readonly [bigint, bigint, bigint, bigint, bigint])[] = [
  [500n, 540n, 480n, 510n, BIG + 1n],
  [505n, 590n, 470n, 530n, BIG + 20n],
  [535n, 560n, 410n, 420n, BIG + 300n],
  [425n, 700n, 415n, 650n, BIG + 4_000n],
  [655n, 660n, 300n, 310n, BIG + 50_000n],
  [315n, 390n, 305n, 380n, BIG + 600_000n],
  [385n, 395n, 200n, 210n, BIG + 7_000_000n],
  [215n, 450n, 205n, 440n, BIG + 80_000_000n],
  [445n, 800n, 430n, 790n, BIG + 900_000_000n],
];

function slotBar(slot: number, origin = T0): OhlcvBar {
  const [open, high, low, close, volume] = SHAPES[slot]!;
  return { startMs: origin + slot * MINUTE, open, high, low, close, volume };
}

const NINE: readonly OhlcvBar[] = SHAPES.map((_, slot) => slotBar(slot));

function flat(startMs: number, volume = 1n): OhlcvBar {
  return { startMs, open: 7n, high: 7n, low: 7n, close: 7n, volume };
}

function slotWindow(from: number, to: number): { startMs: number; endMs: number } {
  return { startMs: T0 + from * MINUTE, endMs: T0 + to * MINUTE };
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

function total(volumes: readonly bigint[]): bigint {
  return volumes.reduce((sum, volume) => sum + volume, 0n);
}

function extreme(prices: readonly bigint[], side: "max" | "min"): bigint {
  return prices.reduce((best, price) => ((side === "max" ? price > best : price < best) ? price : best));
}

function refuses(run: () => unknown, code: ResampleErrorCode, position: number | null, message?: RegExp): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof ResampleError, "expected a ResampleError, got " + String(error));
    assert.equal(error.name, "ResampleError");
    assert.equal(error.code, code);
    assert.equal(error.position, position);
    if (message !== undefined) assert.match(error.message, message);
    return true;
  });
}

/** Every ordering of `items`. */
function orderings<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  return items.flatMap((item, at) => orderings([...items.slice(0, at), ...items.slice(at + 1)]).map((rest) => [item, ...rest]));
}

test("all 512 occupancy patterns conserve OHLCV, coverage and audit", () => {
  let checked = 0;
  for (let mask = 0; mask < 2 ** SLOTS; mask += 1) {
    const slots = Array.from({ length: SLOTS }, (_, slot) => slot).filter((slot) => (mask >> slot) % 2 === 1);
    const bars = slots.map((slot) => NINE[slot]!);
    const result = roll(bars, { ...OPTIONS, window: slotWindow(0, SLOTS) });
    assert.equal(result.buckets.length, SLOTS / FACTOR);

    let filled = 0;
    for (const [position, bucket] of result.buckets.entries()) {
      const startMs = T0 + position * TARGET;
      const held = slots.filter((slot) => Math.floor(slot / FACTOR) === position).map((slot) => NINE[slot]!);
      if (held.length === 0) {
        assert.deepEqual(bucket, { kind: "gap", startMs, endMs: startMs + TARGET, partial: false }, "mask " + mask);
        continue;
      }
      filled += 1;
      assert.deepEqual(bucket, {
        kind: "bar",
        startMs,
        endMs: startMs + TARGET,
        open: held[0]!.open,
        high: extreme(held.map((bar) => bar.high), "max"),
        low: extreme(held.map((bar) => bar.low), "min"),
        close: held[held.length - 1]!.close,
        volume: total(held.map((bar) => bar.volume)),
        sourceBars: held.length,
        expectedSourceBars: FACTOR,
        partial: false,
      }, "mask " + mask);
    }

    const volume = total(bars.map((bar) => bar.volume));
    const coverage = {
      barCount: filled,
      gapCount: 3 - filled,
      partialCount: 0,
      totalBuckets: 3,
      totalVolume: volume,
      gapRatioBps: [10_000, 6_666, 3_333, 0][filled]!,
    };
    assert.deepEqual(summarizeResampleCoverage(result), coverage, "mask " + mask);
    assert.deepEqual(summarizeOhlcvResampleAudit(bars, result), {
      status: "resampled",
      coverage,
      sourceBars: slots.length,
      sourceVolume: volume,
      volumeDelta: 0n,
      volumeConserved: true,
      envelopeConserved: true,
      exact: true,
      findings: [],
    }, "mask " + mask);
    checked += 1;
  }
  assert.equal(checked, 512);
});

test("an extreme price is kept from any slot and never reaches open or close", () => {
  for (let slot = 0; slot < SLOTS; slot += 1) {
    const bars = NINE.map((bar, at) => (at === slot ? { ...bar, high: 9_999n, low: 1n } : bar));
    const plain = roll(NINE);
    const spiked = roll(bars);
    const home = Math.floor(slot / FACTOR);
    for (let position = 0; position < 3; position += 1) {
      const expected = position === home ? { ...barAt(plain, position), high: 9_999n, low: 1n } : barAt(plain, position);
      assert.deepEqual(barAt(spiked, position), expected, "slot " + slot + " bucket " + position);
    }
  }
});

// The resampler documents that bars may arrive in any order. Unsorted input is therefore sorted,
// not refused; only the faults that sorting cannot settle (duplicates) are refused.
test("unsorted input is ordered, not refused: all 120 arrival orders agree", () => {
  const five = NINE.slice(1, 6);
  const expected = roll(five);
  assert.equal(barAt(expected, 0).open, 505n);
  assert.equal(barAt(expected, 1).close, 380n);
  const orders = orderings(five);
  assert.equal(orders.length, 120);
  for (const order of orders) {
    const arrival = order.map((bar) => bar.startMs);
    assert.deepEqual(resampleOhlcv(order, OPTIONS), expected);
    assert.equal(summarizeOhlcvResampleAudit(order, expected).exact, true);
    assert.deepEqual(order.map((bar) => bar.startMs), arrival, "the caller's order must survive");
  }
});

test("a duplicate is refused at its later input position for every pair of positions", () => {
  for (let first = 0; first < 5; first += 1) {
    for (let second = first + 1; second < 5; second += 1) {
      // Descending input, so sorting changes every position but the middle one.
      const bars = [8, 6, 4, 2, 0].map((slot) => NINE[slot]!);
      bars[second] = { ...bars[first]!, volume: 0n };
      refuses(() => resampleOhlcv(bars, OPTIONS), "duplicate-bar", second, new RegExp("^bars " + first + " and " + second + " "));
    }
  }
});

test("invalid intervals are refused on either side before bars are read at all", () => {
  const unusable: unknown[] = [0, -0, -MINUTE, 0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, "60000", 60_000n, null, undefined];
  const malformed = [null] as unknown as OhlcvBar[];
  for (const value of unusable) {
    refuses(() => resampleOhlcv(malformed, { ...OPTIONS, baseIntervalMs: value as number }), "invalid-interval", null);
    refuses(() => resampleOhlcv(malformed, { ...OPTIONS, targetIntervalMs: value as number }), "invalid-interval", null);
  }
  // Usable numbers in an impossible ratio carry their own code: finer than base, or not a multiple.
  for (const targetIntervalMs of [1, MINUTE - 1, MINUTE + 1, 2.5 * MINUTE]) {
    refuses(() => resampleOhlcv(malformed, { ...OPTIONS, targetIntervalMs }), "non-multiple-target", null);
  }
  // With valid intervals the same malformed bar is reached, which proves the order of the checks.
  refuses(() => resampleOhlcv(malformed, OPTIONS), "invalid-bar", 0);
});

test("the bucket cap counts buckets touched, not the span divided by the target", () => {
  const step = 2 * MINUTE;
  const options = { baseIntervalMs: MINUTE, targetIntervalMs: step };
  const span = RESAMPLE_MAX_BUCKETS * step;
  // The same span fits when aligned, but touches one more bucket when shifted by one base slot.
  refuses(
    () => resampleOhlcv([], { ...options, window: { startMs: MINUTE, endMs: MINUTE + span } }),
    "too-many-buckets", null, /^1000001 target buckets exceed the limit of 1000000$/,
  );
  // Two lone bars at the ends of the aligned span use the cap exactly.
  const ends = [flat(0, 5n), flat(span - MINUTE, 6n)];
  const atCap = roll(ends, options);
  assert.equal(atCap.buckets.length, RESAMPLE_MAX_BUCKETS);
  assert.deepEqual(summarizeResampleCoverage(atCap), {
    barCount: 2, gapCount: 999_998, partialCount: 0, totalBuckets: 1_000_000, totalVolume: 11n, gapRatioBps: 9_999,
  });
  // One base slot later the last bar opens a new bucket and the whole request is refused.
  const beyond = [flat(0, 5n), flat(span, 6n)];
  refuses(() => resampleOhlcv(beyond, options), "too-many-buckets", null, /^1000001 /);
  // The cap limits buckets, not time: a coarser target takes the refused bars.
  assert.equal(roll(beyond, { ...options, targetIntervalMs: 1_000 * step }).buckets.length, 1_001);
});

test("every window offset gives the exact bucket, gap and partial counts", () => {
  for (let from = 0; from < SLOTS; from += 1) {
    for (let to = from + 1; to <= SLOTS; to += 1) {
      const window = slotWindow(from, to);
      const firstBucket = Math.floor(from / FACTOR);
      const buckets = Math.ceil(to / FACTOR) - firstBucket;
      const cutAtStart = from % FACTOR !== 0;
      const cutAtEnd = to % FACTOR !== 0;
      // One bucket cut on both sides is one partial bucket.
      const partialCount = buckets === 1 ? Number(cutAtStart || cutAtEnd) : Number(cutAtStart) + Number(cutAtEnd);
      const label = from + ".." + to;

      const full = NINE.slice(from, to);
      assert.deepEqual(summarizeResampleCoverage(roll(full, { ...OPTIONS, window })), {
        barCount: buckets, gapCount: 0, partialCount, totalBuckets: buckets,
        totalVolume: total(full.map((bar) => bar.volume)), gapRatioBps: 0,
      }, "full " + label);
      const none = roll([], { ...OPTIONS, window });
      assert.equal(none.buckets[0]!.startMs, T0 + firstBucket * TARGET);
      assert.deepEqual(summarizeResampleCoverage(none), {
        barCount: 0, gapCount: buckets, partialCount, totalBuckets: buckets, totalVolume: 0n, gapRatioBps: 10_000,
      }, "empty " + label);
    }
  }
});

test("coverage adds up across a split, and a cut bucket is counted twice", () => {
  const bars = [0, 1, 6, 8].map((slot) => NINE[slot]!);
  const whole = summarizeResampleCoverage(roll(bars, { ...OPTIONS, window: slotWindow(0, SLOTS) }));
  assert.deepEqual([whole.barCount, whole.gapCount, whole.gapRatioBps], [2, 1, 3_333]);
  for (let cut = 1; cut < SLOTS; cut += 1) {
    const at = T0 + cut * MINUTE;
    const left = summarizeResampleCoverage(roll(bars.filter((bar) => bar.startMs < at), { ...OPTIONS, window: slotWindow(0, cut) }));
    const right = summarizeResampleCoverage(roll(bars.filter((bar) => bar.startMs >= at), { ...OPTIONS, window: slotWindow(cut, SLOTS) }));
    const inside = cut % FACTOR !== 0;
    assert.equal(left.totalVolume + right.totalVolume, whole.totalVolume, "cut " + cut);
    assert.equal(left.totalBuckets + right.totalBuckets, whole.totalBuckets + Number(inside), "cut " + cut);
    assert.equal(left.partialCount + right.partialCount, inside ? 2 : 0, "cut " + cut);
  }
});

test("a one-unit tamper of any field in any bucket gives exactly one finding", () => {
  const cases: { field: "open" | "high" | "low" | "close" | "volume" | "sourceBars" | "expectedSourceBars"; delta: 1 | -1; code: ResampleAuditFindingCode; breaks?: "volume" | "envelope" }[] = [
    { field: "open", delta: 1, code: "open-mismatch" },
    { field: "open", delta: -1, code: "open-mismatch" },
    { field: "close", delta: 1, code: "close-mismatch" },
    { field: "close", delta: -1, code: "close-mismatch" },
    { field: "high", delta: 1, code: "high-above-source" },
    { field: "high", delta: -1, code: "high-below-source", breaks: "envelope" },
    { field: "low", delta: 1, code: "low-above-source", breaks: "envelope" },
    { field: "low", delta: -1, code: "low-below-source" },
    { field: "volume", delta: 1, code: "volume-mismatch", breaks: "volume" },
    { field: "volume", delta: -1, code: "volume-mismatch", breaks: "volume" },
    { field: "sourceBars", delta: 1, code: "source-count-mismatch" },
    { field: "sourceBars", delta: -1, code: "source-count-mismatch" },
    { field: "expectedSourceBars", delta: 1, code: "expected-count-mismatch" },
    { field: "expectedSourceBars", delta: -1, code: "expected-count-mismatch" },
  ];
  for (let position = 0; position < 3; position += 1) {
    for (const { field, delta, code, breaks } of cases) {
      const result = structuredClone(roll(NINE));
      const target = barAt(result, position) as unknown as Record<string, bigint | number>;
      const expected = target[field]!;
      const actual = typeof expected === "bigint" ? expected + BigInt(delta) : expected + delta;
      target[field] = actual;
      const audit = summarizeOhlcvResampleAudit(NINE, result);
      const label = field + " " + delta + " in bucket " + position;
      assert.deepEqual(audit.findings, [{ code, subject: "bucket", position, expected, actual }], label);
      assert.equal(audit.exact, false, label);
      assert.equal(audit.volumeConserved, breaks !== "volume", label);
      assert.equal(audit.envelopeConserved, breaks !== "envelope", label);
      assert.equal(audit.volumeDelta, field === "volume" ? BigInt(delta) : 0n, label);
    }
  }
});

test("volume moved between two buckets is caught at both ends despite a zero delta", () => {
  for (let from = 0; from < 3; from += 1) {
    for (let to = 0; to < 3; to += 1) {
      if (from === to) continue;
      const result = structuredClone(roll(NINE));
      barAt(result, from).volume -= 1n;
      barAt(result, to).volume += 1n;
      const audit = summarizeOhlcvResampleAudit(NINE, result);
      assert.deepEqual(audit.findings.map((finding) => [finding.code, finding.position]), [
        ["volume-mismatch", Math.min(from, to)],
        ["volume-mismatch", Math.max(from, to)],
      ]);
      assert.equal(audit.volumeDelta, 0n);
      assert.equal(audit.volumeConserved, false);
    }
  }
});

test("a source series that diverges in one bar is traced to its bucket", () => {
  const result = roll(NINE, { ...OPTIONS, window: slotWindow(0, SLOTS) });
  for (let slot = 0; slot < SLOTS; slot += 1) {
    const position = Math.floor(slot / FACTOR);
    const honest = barAt(result, position).volume;

    const louder = NINE.map((bar, at) => (at === slot ? { ...bar, volume: bar.volume + 1n } : bar));
    const changed = summarizeOhlcvResampleAudit(louder, result);
    assert.deepEqual(changed.findings, [{ code: "volume-mismatch", subject: "bucket", position, expected: honest + 1n, actual: honest }]);
    assert.equal(changed.volumeDelta, -1n);

    const missing = summarizeOhlcvResampleAudit(NINE.filter((_, at) => at !== slot), result);
    const lost = NINE[slot]!.volume;
    assert.equal(missing.volumeDelta, lost);
    assert.equal(missing.volumeConserved, false);
    assert.deepEqual(missing.findings.filter((finding) => finding.position !== position), []);
    assert.deepEqual(missing.findings.filter((finding) => finding.code === "volume-mismatch" || finding.code === "source-count-mismatch"), [
      { code: "volume-mismatch", subject: "bucket", position, expected: honest - lost, actual: honest },
      { code: "source-count-mismatch", subject: "bucket", position, expected: 2, actual: 3 },
    ]);
  }
});

test("a zero-volume carry-forward bar in a gap is caught", () => {
  const bars = [0, 1, 2, 6, 7, 8].map((slot) => NINE[slot]!);
  const result = structuredClone(roll(bars));
  const gap = result.buckets[1]!;
  assert.equal(gap.kind, "gap");
  const price = barAt(result, 0).close;
  result.buckets[1] = { ...gap, kind: "bar", open: price, high: price, low: price, close: price, volume: 0n, sourceBars: 0, expectedSourceBars: FACTOR };
  const audit = summarizeOhlcvResampleAudit(bars, result);
  assert.deepEqual(audit.findings, [{ code: "bar-without-source", subject: "bucket", position: 1, expected: 0, actual: 0 }]);
  assert.equal(audit.volumeDelta, 0n);
  assert.equal(audit.volumeConserved, true);
  assert.equal(audit.envelopeConserved, false);
  assert.equal(audit.exact, false);
  // The summary alone cannot tell, since it counts the forged bar as observed data.
  assert.equal(audit.coverage.gapCount, 0);
});

test("reordered buckets keep every value but are not exact", () => {
  const result = structuredClone(roll(NINE));
  result.buckets.reverse();
  const audit = summarizeOhlcvResampleAudit(NINE, result);
  assert.deepEqual(audit.findings.map((finding) => [finding.code, finding.position]), [
    ["bucket-bounds-mismatch", 0],
    ["bucket-bounds-mismatch", 2],
  ]);
  assert.equal(audit.volumeConserved, true);
  assert.equal(audit.envelopeConserved, true);
  assert.equal(audit.exact, false);
});

// A source bar claimed three times is reported once with `actual: 3`, not once per extra claim.
// Source findings follow source time, so input position 1 (the earlier bar) comes first.
test("a bucket listed three times reports each source bar once with its claim count", () => {
  const bars = [NINE[1]!, NINE[0]!];
  const result = structuredClone(roll(bars));
  const only = result.buckets[0]!;
  result.buckets.push(structuredClone(only), structuredClone(only));
  const audit = summarizeOhlcvResampleAudit(bars, result);
  const claim = (position: number) => ({ code: "source-double-counted", subject: "source", position, expected: 1, actual: 3 });
  assert.deepEqual(audit.findings, [
    { code: "bucket-count-mismatch", subject: "result", position: null, expected: 1, actual: 3 },
    claim(1), claim(0),
  ]);
  assert.equal(audit.volumeDelta, 2n * audit.sourceVolume);
  assert.equal(audit.volumeConserved, false);
});

// Current behaviour: the audit rebuilds the grid from the window the result names. It cannot know
// whether that window was really observed, and `coverage.from` alone is not a finding.
test("the audit trusts a window the result names but not a range credited to the bars", () => {
  const bars = NINE.slice(0, 3);
  const wide = roll(bars, { ...OPTIONS, window: slotWindow(0, SLOTS) });
  assert.equal(wide.buckets.length, 3);
  assert.equal(summarizeOhlcvResampleAudit(bars, wide).exact, true);

  const relabelled = structuredClone(wide);
  relabelled.coverage.from = "bars";
  assert.deepEqual(summarizeOhlcvResampleAudit(bars, relabelled).findings, [
    { code: "coverage-end-mismatch", subject: "result", position: null, expected: T0 + TARGET, actual: T0 + 3 * TARGET },
    { code: "bucket-count-mismatch", subject: "result", position: null, expected: 1, actual: 3 },
  ]);

  const sameRange = structuredClone(roll(bars));
  sameRange.coverage.from = "window";
  assert.equal(summarizeOhlcvResampleAudit(bars, sameRange).exact, true);
});

test("moving a series by whole buckets moves only the timestamps", () => {
  const near = roll(NINE);
  const atEpoch = roll(SHAPES.map((_, slot) => slotBar(slot, 0)));
  assert.equal(atEpoch.buckets[0]!.startMs, 0);
  assert.deepEqual(near.buckets, atEpoch.buckets.map((bucket) => ({ ...bucket, startMs: bucket.startMs + T0, endMs: bucket.endMs + T0 })));
  assert.deepEqual(summarizeResampleCoverage(near), summarizeResampleCoverage(atEpoch));
});
