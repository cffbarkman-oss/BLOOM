import assert from "node:assert/strict";
import { test } from "node:test";
import { ThroughputMeter, summarizeStream, type ArrivalSample } from "../src/benchmark.js";

// Synthetic arrival samples only: made-up millisecond stamps, no feed data and no clock reads.

/** Hands a value to summarizeStream without the compiler's help, as a JavaScript caller would. */
function summarizeUnchecked(samples: unknown) {
  return summarizeStream(samples as ArrivalSample[]);
}

const NON_FINITE = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];

test("a NaN event time is refused, not read as zero lag", () => {
  assert.throws(() => summarizeStream([{ eventTimeMs: Number.NaN, receivedAtMs: 1_000 }]),
    (error: unknown) => error instanceof RangeError && /sample 0: eventTimeMs must be a finite number/.test(error.message));
});

test("a NaN receive time is refused, never giving a NaN duration", () => {
  assert.throws(() => summarizeStream([{ eventTimeMs: 1_000, receivedAtMs: Number.NaN }]),
    (error: unknown) => error instanceof RangeError && /sample 0: receivedAtMs must be a finite number/.test(error.message));
});

test("every non-finite stamp in either field is refused with its position", () => {
  for (const bad of NON_FINITE) {
    const good = { eventTimeMs: 1_000, receivedAtMs: 1_010 };
    assert.throws(() => summarizeStream([good, good, { eventTimeMs: bad, receivedAtMs: 1_020 }]),
      (error: unknown) => error instanceof RangeError && /^sample 2: eventTimeMs/.test(error.message), String(bad));
    assert.throws(() => summarizeStream([good, { eventTimeMs: 1_000, receivedAtMs: bad }, good]),
      (error: unknown) => error instanceof RangeError && /^sample 1: receivedAtMs/.test(error.message), String(bad));
  }
});

test("a stamp that is not a number is refused even when it would coerce to one", () => {
  for (const bad of ["1000", 1_000n, null, undefined, true, {}]) {
    assert.throws(() => summarizeUnchecked([{ eventTimeMs: bad, receivedAtMs: 1_000 }]), RangeError, String(bad));
    assert.throws(() => summarizeUnchecked([{ eventTimeMs: 1_000, receivedAtMs: bad }]), RangeError, String(bad));
  }
  assert.throws(() => summarizeUnchecked([{ receivedAtMs: 1_000 }]), /eventTimeMs must be a finite number/);
  assert.throws(() => summarizeUnchecked([{ eventTimeMs: 1_000 }]), /receivedAtMs must be a finite number/);
});

test("anything other than an array is refused with a TypeError", () => {
  const notArrays: unknown[] = [undefined, null, 0, "samples", { length: 1, 0: { eventTimeMs: 1, receivedAtMs: 2 } },
    new Set([{ eventTimeMs: 1, receivedAtMs: 2 }])];
  for (const value of notArrays) {
    assert.throws(() => summarizeUnchecked(value),
      (error: unknown) => error instanceof TypeError && /must be an array/.test(error.message), String(value));
  }
});

test("a sparse array is refused at its first hole, even a trailing one", () => {
  const sample = { eventTimeMs: 1_000, receivedAtMs: 1_010 };
  const middleHole: ArrivalSample[] = [sample, sample, sample];
  delete middleHole[1];
  assert.throws(() => summarizeStream(middleHole),
    (error: unknown) => error instanceof TypeError && /^sample 1 is missing \(sparse array\)$/.test(error.message));
  const trailingHole: ArrivalSample[] = [sample];
  trailingHole.length = 3;
  assert.throws(() => summarizeStream(trailingHole), /sample 1 is missing \(sparse array\)/);
  assert.throws(() => summarizeStream(new Array<ArrivalSample>(2)), /sample 0 is missing \(sparse array\)/);
});

test("an undefined, null or primitive element is refused as a non-object", () => {
  const sample = { eventTimeMs: 1_000, receivedAtMs: 1_010 };
  for (const bad of [undefined, null, 1_000, "sample", false]) {
    assert.throws(() => summarizeUnchecked([sample, bad]),
      (error: unknown) => error instanceof TypeError && /^sample 1 must be an object$/.test(error.message), String(bad));
  }
});

test("an empty array keeps its existing refusal", () => {
  assert.throws(() => summarizeStream([]), (error: unknown) =>
    error instanceof Error && !(error instanceof TypeError) && !(error instanceof RangeError) && /at least one sample/.test(error.message));
});

test("a getter cannot pass the check with one value and feed the metrics another", () => {
  let reads = 0;
  const shifty = {
    get eventTimeMs() {
      reads += 1;
      return reads === 1 ? 1_000 : Number.NaN;
    },
    receivedAtMs: 1_050,
  };
  const summary = summarizeStream([shifty, { eventTimeMs: 1_100, receivedAtMs: 1_120 }]);
  assert.equal(reads, 1);
  assert.equal(summary.lagP50Ms, 20);
  assert.equal(summary.lagMaxMs, 50);
  assert.equal(summary.clockSkewCount, 0);
});

test("the caller's array and samples are left untouched", () => {
  const late = { eventTimeMs: 2_000, receivedAtMs: 2_100 };
  const early = { eventTimeMs: 1_000, receivedAtMs: 1_010 };
  const samples = Object.freeze([Object.freeze(late), Object.freeze(early)]) as unknown as ArrivalSample[];
  const summary = summarizeStream(samples);
  assert.deepEqual(samples, [{ eventTimeMs: 2_000, receivedAtMs: 2_100 }, { eventTimeMs: 1_000, receivedAtMs: 1_010 }]);
  assert.equal(summary.durationMs, 1_090);
  assert.equal(summary.maxGapMs, 1_090);
});

test("valid edge stamps still summarise: single sample, zero, negatives, fractions, skew", () => {
  assert.deepEqual(summarizeStream([{ eventTimeMs: 0, receivedAtMs: 0 }]), {
    count: 1, durationMs: 0, eventsPerSecond: 0, lagP50Ms: 0, lagP95Ms: 0, lagMaxMs: 0, clockSkewCount: 0, maxGapMs: 0,
  });
  const summary = summarizeStream([
    { eventTimeMs: -5, receivedAtMs: -2 },
    { eventTimeMs: 10.5, receivedAtMs: 10.25 },
    { eventTimeMs: 0, receivedAtMs: 998 },
  ]);
  assert.equal(summary.count, 3);
  assert.equal(summary.durationMs, 1_000);
  assert.equal(summary.eventsPerSecond, 2);
  assert.equal(summary.clockSkewCount, 1);
  assert.equal(summary.lagP50Ms, 3);
  assert.equal(summary.lagMaxMs, 998);
  assert.equal(summary.maxGapMs, 987.75);
});

test("the meter and summarizeStream now refuse the same non-finite stamps", () => {
  for (const bad of NON_FINITE) {
    const meter = new ThroughputMeter();
    assert.throws(() => meter.record(bad, 1_000), /finite/);
    assert.throws(() => meter.record(1_000, bad), /finite/);
    assert.equal(meter.size, 0);
    assert.throws(() => summarizeStream([{ eventTimeMs: bad, receivedAtMs: 1_000 }]), /finite/);
    assert.throws(() => summarizeStream([{ eventTimeMs: 1_000, receivedAtMs: bad }]), /finite/);
  }
  const meter = new ThroughputMeter();
  meter.record(1_000, 1_010);
  meter.record(1_100, 1_130);
  assert.deepEqual(meter.summary(), summarizeStream([
    { eventTimeMs: 1_000, receivedAtMs: 1_010 },
    { eventTimeMs: 1_100, receivedAtMs: 1_130 },
  ]));
});
