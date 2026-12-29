/**
 * summarizeResampleCoverage refuses a result that contradicts itself, and says why.
 *
 * Under test: an `empty` result that carries buckets, a bucket count the reported range does not
 * give, and bucket times that repeat, go back or leave the grid. Every honest resampler output
 * must still be accepted, so the seeded sweeps check both sides on the same results.
 *
 * Expected values are written out, come from slot arithmetic, or come from the audit, which
 * rebuilds the result from its source bars. Every bar is synthetic. No network, no clock, no
 * environment, no files.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  resampleCoverageRefusal,
  summarizeResampleCoverage,
  type ResampleCoverageRefusalReason,
  type ResampleCoverageSummary,
} from "../src/coverage-summary.js";
import * as series from "../src/index.js";
import { summarizeOhlcvResampleAudit } from "../src/resample-audit.js";
import { RESAMPLE_MAX_BUCKETS, ResampleError, resampleOhlcv, type OhlcvBar, type ResampleResult, type ResampledBucket } from "../src/resample.js";

type Resampled = Extract<ResampleResult, { status: "resampled" }>;

const MINUTE = 60_000;
const FIVE = 5 * MINUTE;
const T0 = Date.UTC(2026, 11, 29, 6, 0, 0);

const NOTHING: ResampleCoverageSummary = {
  barCount: 0, gapCount: 0, partialCount: 0, totalBuckets: 0, totalVolume: 0n, gapRatioBps: null,
};

function bar(minute: number, volume = 1n): OhlcvBar {
  return { startMs: T0 + minute * MINUTE, open: 7n, high: 9n, low: 5n, close: 6n, volume };
}

/** Bars at the given minutes, watched from minute `from` to `to`, in buckets of `factor` minutes. */
function roll(minutes: readonly number[], from: number, to: number, factor = 5): Resampled {
  const result = resampleOhlcv(minutes.map((minute) => bar(minute, BigInt(minute + 1))), {
    baseIntervalMs: MINUTE, targetIntervalMs: factor * MINUTE,
    window: { startMs: T0 + from * MINUTE, endMs: T0 + to * MINUTE },
  });
  assert.equal(result.status, "resampled");
  return result as Resampled;
}

/** Four full five-minute buckets: a bar, a gap, a bar, a gap. */
function honest(): Resampled {
  return roll([0, 4, 12], 0, 20);
}

function edited(edit: (result: Resampled) => void, from = honest()): Resampled {
  const result = structuredClone(from);
  edit(result);
  return result;
}

interface Expected {
  kind?: typeof TypeError | typeof RangeError;
  reason: ResampleCoverageRefusalReason;
  position?: number | null;
  message?: string;
}

function refuses(result: unknown, { kind = RangeError, reason, position = null, message }: Expected, label: string = reason): void {
  assert.throws(() => summarizeResampleCoverage(result as ResampleResult), (error: unknown) => {
    assert.deepEqual(resampleCoverageRefusal(error), { reason, position }, label + ": " + String(error));
    assert.equal((error as Error).constructor, kind, label);
    if (message !== undefined) assert.equal((error as Error).message, message, label);
    return true;
  }, label);
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function lcg(seed: number): (below: number) => number {
  let x = seed >>> 0;
  return (below) => {
    x = (Math.imul(x, 1_664_525) + 1_013_904_223) >>> 0;
    return Math.floor((x / 2 ** 32) * below);
  };
}

test("an empty result that still carries buckets is refused, by the audit too", () => {
  const empty = { status: "empty", baseIntervalMs: MINUTE, targetIntervalMs: FIVE } as const;
  const lists: [label: string, buckets: unknown[]][] = [
    ["one gap", honest().buckets.slice(1, 2)],
    ["one bar", honest().buckets.slice(0, 1)],
    ["a whole result", honest().buckets],
    ["a hole", new Array(1)],
    ["not even a bucket", [null]],
  ];
  for (const [label, buckets] of lists) {
    const message = "empty result still carries buckets: " + buckets.length;
    refuses({ ...empty, buckets }, { reason: "empty-with-buckets", message }, label);
    // Without source bars, the audit used to call this result exact.
    assert.throws(() => summarizeOhlcvResampleAudit([], { ...empty, buckets } as ResampleResult), { name: "RangeError", message }, label);
  }
  for (const buckets of [null, 0, "", {}, { length: 0 }]) {
    refuses({ ...empty, buckets }, { kind: TypeError, reason: "malformed-result" }, "not a list: " + String(buckets));
  }
  // No list and an empty list both agree with the status.
  for (const agreeing of [empty, { ...empty, buckets: undefined }, { ...empty, buckets: [] }]) {
    assert.deepEqual(summarizeResampleCoverage(agreeing), NOTHING);
    assert.equal(summarizeOhlcvResampleAudit([], agreeing).exact, true);
  }
});

test("the bucket count must be the one the reported range touches", () => {
  // [from, to, factor, buckets]: a cut bucket counts, and a range that ends on a boundary opens none.
  const ranges = [
    [0, 1, 1, 1], [0, 7, 1, 7], [0, 5, 5, 1], [0, 6, 5, 2], [4, 5, 5, 1], [4, 6, 5, 2],
    [3, 13, 5, 3], [5, 10, 5, 1], [0, 1, 60, 1], [59, 61, 60, 2], [0, 1_440, 60, 24],
  ] as const;
  for (const [from, to, factor, count] of ranges) {
    const label = from + ".." + to + " by " + factor;
    const good = roll([from], from, to, factor);
    assert.equal(summarizeResampleCoverage(good).totalBuckets, count, label);

    const mismatch = (carried: number): Expected =>
      ({ reason: "bucket-count-mismatch", message: "bucket count must be " + count + " for the coverage range, got " + carried });
    const step = factor * MINUTE;
    const beyond = (at: number): ResampledBucket => ({ kind: "gap", startMs: at, endMs: at + step, partial: false });
    refuses(edited((result) => { result.buckets.pop(); }, good), mismatch(count - 1), label + " last one dropped");
    refuses(edited((result) => { result.buckets.shift(); }, good), mismatch(count - 1), label + " first one dropped");
    refuses(edited((result) => { result.buckets.push(beyond(result.buckets.at(-1)!.endMs)); }, good), mismatch(count + 1), label + " one more after");
    refuses(edited((result) => { result.buckets.unshift(beyond(result.buckets[0]!.startMs - step)); }, good), mismatch(count + 1), label + " one more before");
    refuses(edited((result) => { result.buckets = []; }, good), mismatch(0), label + " none left");
  }
});

test("a relabelled range or interval no longer fits its buckets", () => {
  const count = (expected: number, carried = 4): Expected =>
    ({ reason: "bucket-count-mismatch", message: "bucket count must be " + expected + " for the coverage range, got " + carried });
  refuses(edited((result) => { result.coverage.endMs += MINUTE; }), count(5));
  refuses(edited((result) => { result.coverage.endMs -= FIVE; }), count(3));
  refuses(edited((result) => { result.coverage.startMs -= MINUTE; }), count(5));
  refuses(edited((result) => { result.targetIntervalMs = 2 * FIVE; }), count(2));
  refuses(edited((result) => { result.targetIntervalMs = MINUTE; }), count(20));
  // The same length on another day keeps the count, so only the bucket times can tell.
  refuses(edited((result) => { result.coverage.startMs += FIVE; result.coverage.endMs += FIVE; }), { reason: "misplaced-bucket", position: 0 });
});

test("a repeated bucket is named at its second place, whatever the count says", () => {
  for (let at = 0; at < 4; at += 1) {
    const repeat = (position: number): Expected =>
      ({ reason: "repeated-bucket", position, message: "bucket " + position + " repeats the start time " + (T0 + at * FIVE) });
    // One too many: the same bucket was sent twice.
    refuses(edited((result) => { result.buckets.splice(at, 0, structuredClone(result.buckets[at]!)); }), repeat(at + 1));
    // The count still fits: the copy took the place of the next bucket.
    if (at < 3) refuses(edited((result) => { result.buckets[at + 1] = structuredClone(result.buckets[at]!); }), repeat(at + 1));
  }
  // The start time decides, so a gap that repeats a bar is a repeat as well.
  refuses(edited((result) => { result.buckets[1] = { kind: "gap", startMs: T0, endMs: T0 + FIVE, partial: false }; }), { reason: "repeated-bucket", position: 1 });
});

test("buckets that go back in time are refused at the first step back", () => {
  const back = (position: number, fromMinute: number, toMinute: number): Expected => ({
    reason: "out-of-order-bucket", position,
    message: "bucket " + position + " starts at " + (T0 + toMinute * MINUTE) + ", before the previous bucket at " + (T0 + fromMinute * MINUTE),
  });
  const swap = (first: number, second: number): Resampled => edited(({ buckets }) => {
    [buckets[first], buckets[second]] = [buckets[second]!, buckets[first]!];
  });
  refuses(swap(0, 1), back(1, 5, 0), "first two");
  refuses(swap(2, 3), back(3, 15, 10), "last two");
  refuses(swap(0, 3), back(1, 15, 5), "ends");
  refuses(edited((result) => { result.buckets.reverse(); }), back(1, 15, 10), "reversed");
  // A copy further down goes back in time too, and is named before the extra count.
  refuses(edited((result) => { result.buckets.push(structuredClone(result.buckets[0]!)); }), back(4, 15, 0), "first one again at the end");
});

test("a bucket off the reported grid is refused even when count and order fit", () => {
  const off = (position: number): Expected =>
    ({ reason: "misplaced-bucket", position, message: "bucket " + position + " does not sit where the coverage range puts it" });
  for (let at = 0; at < 4; at += 1) {
    refuses(edited((result) => { result.buckets[at]!.endMs += MINUTE; }), off(at), "stretched " + at);
    refuses(edited((result) => { result.buckets[at]!.endMs = result.buckets[at]!.startMs; }), off(at), "no width " + at);
    refuses(edited((result) => { result.buckets[at]!.startMs += 1; }), off(at), "one millisecond late " + at);
  }
  // The last bucket was swapped for a later one: the third quarter of the range has no bucket.
  refuses(edited((result) => { result.buckets[3]!.startMs += FIVE; result.buckets[3]!.endMs += FIVE; }), off(3), "past the range");
  refuses(edited((result) => { for (const bucket of result.buckets) { bucket.startMs -= FIVE; bucket.endMs -= FIVE; } }), off(0), "one step early");
  // Two are off, and the first one is named.
  refuses(edited((result) => { result.buckets[2]!.endMs -= 1; result.buckets[1]!.endMs -= 1; }), off(1), "two");
});

test("intervals and ranges the resampler refuses give no summary", () => {
  const range: Expected = { reason: "invalid-coverage-range", message: "coverage must be a nonempty range with both ends on base interval boundaries" };
  const interval: Expected = { reason: "invalid-coverage-range", message: "target interval must be a whole multiple of the base interval, and both positive safe integers" };
  const held: Expected = { reason: "invalid-coverage-range", message: "coverage touches more buckets than a resample result can hold" };
  const minutes = (from: unknown, to: unknown): object => ({ coverage: { startMs: from, endMs: to, from: "window" } });
  const cases: [change: object, expected: Expected][] = [
    [minutes(T0, T0), range],
    [minutes(T0 + FIVE, T0), range],
    [minutes(T0 + 1, T0 + 4 * FIVE), range],
    [minutes(T0, T0 + 4 * FIVE - 1), range],
    [minutes(-FIVE, 3 * FIVE), range],
    [minutes(String(T0), T0 + 4 * FIVE), range],
    [minutes(T0, undefined), range],
    [minutes(T0, Number.NaN), range],
    [minutes(T0, Number.POSITIVE_INFINITY), range],
    [{ targetIntervalMs: 0 }, interval],
    [{ targetIntervalMs: -FIVE }, interval],
    [{ targetIntervalMs: FIVE + 1 }, interval],
    [{ targetIntervalMs: undefined }, interval],
    [{ targetIntervalMs: String(FIVE) }, interval],
    [{ baseIntervalMs: 0 }, interval],
    [{ baseIntervalMs: Number.NaN }, interval],
    [{ baseIntervalMs: 2 * FIVE }, interval],
    // One bucket past the cap, then a last bucket whose end no double can hold exactly.
    [minutes(0, (RESAMPLE_MAX_BUCKETS + 1) * FIVE), held],
    [{ baseIntervalMs: 1, targetIntervalMs: 2, ...minutes(Number.MAX_SAFE_INTEGER - 1, Number.MAX_SAFE_INTEGER) }, held],
  ];
  for (const [index, [change, expected]] of cases.entries()) refuses({ ...honest(), ...change }, expected, "case " + index);
  for (const coverage of [undefined, null, "20 minutes", 5]) {
    refuses({ ...honest(), coverage }, { kind: TypeError, reason: "malformed-result", message: "resampled result must carry a coverage object" }, String(coverage));
  }
});

test("a bucket time that is not a safe integer is refused by position", () => {
  for (const field of ["startMs", "endMs"]) {
    for (const value of [undefined, null, "0", 0n, 0.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) {
      refuses(edited((result) => { Object.assign(result.buckets[2]!, { [field]: value }); }),
        { kind: TypeError, reason: "malformed-bucket", position: 2, message: "bucket 2 startMs and endMs must be safe integers" }, field + " " + String(value));
    }
  }
});

/** One result per reason. A reason added to the source without a row here fails to compile. */
const EVERY_REASON: Record<ResampleCoverageRefusalReason, [result: () => unknown, kind: typeof TypeError | typeof RangeError, position: number | null]> = {
  "malformed-result": [() => null, TypeError, null],
  "malformed-bucket": [() => edited((result) => { Object.assign(result.buckets[3]!, { kind: "flat" }); }), TypeError, 3],
  "empty-with-buckets": [() => ({ ...honest(), status: "empty" }), RangeError, null],
  "invalid-coverage-range": [() => edited((result) => { result.coverage.endMs = T0; }), RangeError, null],
  "repeated-bucket": [() => edited((result) => { result.buckets[1] = result.buckets[0]!; }), RangeError, 1],
  "out-of-order-bucket": [() => edited((result) => { result.buckets.reverse(); }), RangeError, 1],
  "bucket-count-mismatch": [() => edited((result) => { result.buckets.pop(); }), RangeError, null],
  "misplaced-bucket": [() => edited((result) => { result.buckets[3]!.endMs += 1; }), RangeError, 3],
};

test("every refusal names its reason, and nothing else reads as one", () => {
  const rows = Object.entries(EVERY_REASON) as [ResampleCoverageRefusalReason, (typeof EVERY_REASON)[ResampleCoverageRefusalReason]][];
  assert.equal(rows.length, 8);
  for (const [reason, [result, kind, position]] of rows) refuses(result(), { kind, reason, position });
  // Refusals that existed before carry a reason as well.
  const kept: [damage: object, kind: typeof TypeError | typeof RangeError][] = [
    [{ partial: 1 }, TypeError], [{ volume: 5 }, TypeError], [{ volume: -1n }, RangeError],
  ];
  for (const [damage, kind] of kept) {
    refuses(edited((result) => { Object.assign(result.buckets[0]!, damage); }), { kind, reason: "malformed-bucket", position: 0 });
  }

  const strangers: unknown[] = [
    undefined, null, "repeated-bucket", { reason: "repeated-bucket", position: 1 }, new Error("repeated-bucket"), new TypeError("no reason"),
    Object.assign(new RangeError("other"), { reason: "toString", position: 1 }), Object.assign(new TypeError("other"), { reason: "", position: 1 }),
    Object.assign(new RangeError("other"), { reason: ["repeated-bucket"] }), Object.assign(new Error("other"), { reason: "repeated-bucket", position: 1 }), new ResampleError("duplicate-bar", "bars 0 and 1", 1),
  ];
  for (const [index, stranger] of strangers.entries()) assert.equal(resampleCoverageRefusal(stranger), null, "stranger " + index);
});

test("the package index offers the refusal reader and keeps the unchecked tally inside", () => {
  assert.equal(series.resampleCoverageRefusal, resampleCoverageRefusal);
  assert.equal(series.summarizeResampleCoverage, summarizeResampleCoverage);
  assert.equal("tallyResampleBuckets" in series, false);
});

test("a refused result is left untouched, and a frozen one gives the same answer", () => {
  for (const [reason, [result]] of Object.entries(EVERY_REASON)) {
    const frozen = deepFreeze(result());
    const before = structuredClone(frozen);
    for (let call = 0; call < 2; call += 1) {
      assert.throws(() => summarizeResampleCoverage(frozen as ResampleResult), (error: unknown) => resampleCoverageRefusal(error)?.reason === reason, reason);
    }
    assert.deepEqual(frozen, before, reason);
  }
});

test("every honest result is accepted, at each offset, interval and end of time", () => {
  let accepted = 0;
  for (const factor of [1, 2, 3, 5, 7]) {
    // T0 starts a bucket at every factor, so minutes after T0 map to buckets by plain division.
    assert.equal(T0 % (factor * MINUTE), 0);
    for (let from = 0; from < 2 * factor + 1; from += 1) {
      for (let to = from + 1; to <= from + 3 * factor + 1; to += 1) {
        const span = Array.from({ length: to - from }, (_, at) => from + at);
        for (const minutes of [[], [from], [to - 1], span.filter((minute) => minute % 3 === 0), span]) {
          const total = Math.ceil(to / factor) - Math.floor(from / factor);
          const bars = new Set(minutes.map((minute) => Math.floor(minute / factor))).size;
          const summary = summarizeResampleCoverage(roll(minutes, from, to, factor));
          assert.deepEqual([summary.barCount, summary.gapCount, summary.totalBuckets], [bars, total - bars, total], factor + ": " + from + ".." + to);
          accepted += 1;
        }
      }
    }
  }
  // Per factor f there are 2f + 1 starts, 3f + 1 ends and 5 bar patterns.
  // That is 5 * (12 + 35 + 70 + 176 + 330).
  assert.equal(accepted, 3_115);

  // Without a window the range comes from the bars, here with the first and last usable times.
  const flat = (startMs: number): OhlcvBar => ({ ...bar(0), startMs });
  const top = Number.MAX_SAFE_INTEGER;
  for (const [bars, targetIntervalMs, expected] of [
    [[flat(0)], 1, [1, 0, 0]], [[flat(0)], 1_000, [1, 0, 1]], [[flat(top - 1)], 1, [1, 0, 0]],
    [[flat(top - 4), flat(top - 2)], 1, [2, 1, 0]],
  ] as [OhlcvBar[], number, number[]][]) {
    const summary = summarizeResampleCoverage(resampleOhlcv(bars, { baseIntervalMs: 1, targetIntervalMs }));
    assert.deepEqual([summary.barCount, summary.gapCount, summary.partialCount], expected);
  }
  // The largest result there can be.
  const cap = resampleOhlcv([], { baseIntervalMs: 1, targetIntervalMs: 1, window: { startMs: 3, endMs: 3 + RESAMPLE_MAX_BUCKETS } });
  assert.equal(summarizeResampleCoverage(cap).totalBuckets, 1_000_000);
});

test("seeded damage: refused exactly when the audit finds a wrong count or bounds", () => {
  const below = lcg(40_018);
  const seen = { accepted: 0, refused: 0 };
  const reasons = new Set<string>();
  for (let round = 0; round < 4_000; round += 1) {
    const from = below(7);
    const to = from + 1 + below(25);
    const minutes = Array.from({ length: to - from }, (_, at) => from + at).filter(() => below(3) > 0);
    const source = minutes.map((minute) => bar(minute, BigInt(minute + 1)));
    const result = structuredClone(roll(minutes, from, to));
    const { buckets } = result;
    for (let edits = below(3); edits > 0 && buckets.length > 0; edits -= 1) {
      const at = below(buckets.length);
      const bucket = buckets[at]!;
      const edit = below(8);
      if (edit === 0) buckets.splice(below(buckets.length + 1), 0, structuredClone(bucket));
      else if (edit === 1) buckets.splice(at, 1);
      else if (edit === 2) buckets.reverse();
      else if (edit === 3) bucket.endMs += (below(3) - 1) * MINUTE;
      else if (edit === 4) bucket.startMs += (below(3) - 1) * MINUTE;
      else if (edit === 5) bucket.partial = !bucket.partial;
      else if (bucket.kind === "bar") bucket.volume += 1n;
    }
    // The audit resamples the source bars over the same window, then compares each bucket.
    const audit = summarizeOhlcvResampleAudit(source, result);
    const contradicts = audit.findings.some(({ code }) => code === "bucket-count-mismatch" || code === "bucket-bounds-mismatch");
    let summary: ResampleCoverageSummary | null = null;
    try {
      summary = summarizeResampleCoverage(result);
    } catch (error) {
      const refused = resampleCoverageRefusal(error);
      assert.ok(refused !== null, "round " + round + ": " + String(error));
      reasons.add(refused.reason);
    }
    assert.deepEqual(summary, contradicts ? null : audit.coverage, "round " + round);
    seen[contradicts ? "refused" : "accepted"] += 1;
  }
  assert.ok(seen.accepted > 1_000 && seen.refused > 1_000, JSON.stringify(seen));
  assert.deepEqual([...reasons].sort(), ["bucket-count-mismatch", "misplaced-bucket", "out-of-order-bucket", "repeated-bucket"]);
});
