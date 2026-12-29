import assert from "node:assert/strict";
import { test } from "node:test";
import { ThroughputMeter, summarizeStream, type ArrivalSample, type StreamBenchmark } from "../src/benchmark.js";

// Synthetic arrival samples only: fixed millisecond stamps, no feed data and no clock reads.
// A lag that was never measured must read as null. A 0 there would make a broken clock look like a perfect feed.

/** Every sample is stamped ahead of its receipt, by 10, 250 and 1 ms. */
const ALL_SKEWED: readonly ArrivalSample[] = [
  { eventTimeMs: 2_000, receivedAtMs: 1_990 },
  { eventTimeMs: 2_340, receivedAtMs: 2_090 },
  { eventTimeMs: 2_491, receivedAtMs: 2_490 },
];

const ALL_SKEWED_SUMMARY: StreamBenchmark = {
  count: 3, durationMs: 500, eventsPerSecond: 4, lagP50Ms: null, lagP95Ms: null, lagMaxMs: null, clockSkewCount: 3, maxGapMs: 400,
};

/** Two skewed samples around three measured lags of 5, 40 and 15 ms, handed over out of receipt order. */
const MIXED: readonly ArrivalSample[] = [
  { eventTimeMs: 1_360, receivedAtMs: 1_400 },
  { eventTimeMs: 1_007, receivedAtMs: 1_000 },
  { eventTimeMs: 1_095, receivedAtMs: 1_100 },
  { eventTimeMs: 9_999, receivedAtMs: 1_200 },
  { eventTimeMs: 1_485, receivedAtMs: 1_500 },
];

const MIXED_SUMMARY: StreamBenchmark = {
  count: 5, durationMs: 500, eventsPerSecond: 8, lagP50Ms: 15, lagP95Ms: 40, lagMaxMs: 40, clockSkewCount: 2, maxGapMs: 200,
};

function meterSummary(samples: readonly ArrivalSample[]): StreamBenchmark {
  const meter = new ThroughputMeter();
  for (const sample of samples) meter.record(sample.eventTimeMs, sample.receivedAtMs);
  return meter.summary();
}

test("when every sample is skewed the lag figures are null and the other figures are still reported", () => {
  assert.deepEqual(summarizeStream([...ALL_SKEWED]), ALL_SKEWED_SUMMARY);
});

test("one skewed sample alone has no measured lag", () => {
  assert.deepEqual(summarizeStream([{ eventTimeMs: 1_001, receivedAtMs: 1_000 }]), {
    count: 1, durationMs: 0, eventsPerSecond: null, lagP50Ms: null, lagP95Ms: null, lagMaxMs: null, clockSkewCount: 1, maxGapMs: 0,
  });
});

test("a skew of a fraction of a millisecond is still skew", () => {
  const summary = summarizeStream([{ eventTimeMs: 1_000.25, receivedAtMs: 1_000 }]);
  assert.equal(summary.lagP50Ms, null);
  assert.equal(summary.lagP95Ms, null);
  assert.equal(summary.lagMaxMs, null);
  assert.equal(summary.clockSkewCount, 1);
});

test("mixed samples take their lag from the non-negative ones and count the rest as skew", () => {
  assert.deepEqual(summarizeStream([...MIXED]), MIXED_SUMMARY);
});

test("a single measured sample among skewed ones is enough to report every lag figure", () => {
  assert.deepEqual(summarizeStream([...ALL_SKEWED, { eventTimeMs: 2_483, receivedAtMs: 2_490 }]), {
    count: 4, durationMs: 500, eventsPerSecond: 6, lagP50Ms: 7, lagP95Ms: 7, lagMaxMs: 7, clockSkewCount: 3, maxGapMs: 400,
  });
});

test("a genuine zero lag stays 0, alone and beside skewed samples", () => {
  const zero: ArrivalSample = { eventTimeMs: 2_590, receivedAtMs: 2_590 };
  assert.deepEqual(summarizeStream([zero]), {
    count: 1, durationMs: 0, eventsPerSecond: null, lagP50Ms: 0, lagP95Ms: 0, lagMaxMs: 0, clockSkewCount: 0, maxGapMs: 0,
  });
  assert.deepEqual(summarizeStream([...ALL_SKEWED, zero]), {
    count: 4, durationMs: 600, eventsPerSecond: 5, lagP50Ms: 0, lagP95Ms: 0, lagMaxMs: 0, clockSkewCount: 3, maxGapMs: 400,
  });
});

test("equal receipt stamps give no rate, while their lag is null only when every one is skewed", () => {
  const skewed: ArrivalSample = { eventTimeMs: 1_030, receivedAtMs: 1_000 };
  assert.deepEqual(summarizeStream([skewed, { ...skewed }, { ...skewed }]), {
    count: 3, durationMs: 0, eventsPerSecond: null, lagP50Ms: null, lagP95Ms: null, lagMaxMs: null, clockSkewCount: 3, maxGapMs: 0,
  });
  assert.deepEqual(summarizeStream([skewed, { eventTimeMs: 1_000, receivedAtMs: 1_000 }, { eventTimeMs: 988, receivedAtMs: 1_000 }]), {
    count: 3, durationMs: 0, eventsPerSecond: null, lagP50Ms: 0, lagP95Ms: 12, lagMaxMs: 12, clockSkewCount: 1, maxGapMs: 0,
  });
});

test("the meter and summarizeStream agree on the same samples", () => {
  assert.deepEqual(meterSummary(ALL_SKEWED), ALL_SKEWED_SUMMARY);
  assert.deepEqual(meterSummary(MIXED), MIXED_SUMMARY);
});

test("a meter moves from null to a figure once a lag is measured", () => {
  const meter = new ThroughputMeter();
  meter.record(1_050, 1_000);
  assert.equal(meter.summary().lagMaxMs, null);
  meter.record(1_097, 1_100);
  const summary = meter.summary();
  assert.equal(summary.lagP50Ms, 3);
  assert.equal(summary.lagP95Ms, 3);
  assert.equal(summary.lagMaxMs, 3);
  assert.equal(summary.clockSkewCount, 1);
});

test("JSON output shows null for an unmeasured lag and 0 for a measured zero", () => {
  const skewedJson = '{"count":3,"durationMs":500,"eventsPerSecond":4,"lagP50Ms":null,"lagP95Ms":null,"lagMaxMs":null,"clockSkewCount":3,"maxGapMs":400}';
  assert.equal(JSON.stringify(summarizeStream([...ALL_SKEWED])), skewedJson);
  assert.equal(JSON.stringify(meterSummary(ALL_SKEWED)), skewedJson);
  assert.equal(JSON.stringify(summarizeStream([{ eventTimeMs: 0, receivedAtMs: 0 }])),
    '{"count":1,"durationMs":0,"eventsPerSecond":null,"lagP50Ms":0,"lagP95Ms":0,"lagMaxMs":0,"clockSkewCount":0,"maxGapMs":0}');
});
