import assert from "node:assert/strict";
import { test } from "node:test";
import {
  computeSloHealthSnapshot,
  createSlidingRateCounter,
  type Budget,
  type SloHealthInput,
  type SlidingRateReading,
} from "../src/index.js";

// Synthetic, offline and deterministic: every reading, latency and limit in this file is invented.

/** A whole minute observed (60 buckets of 1 s from startMs 0), read at 59,999 ms; errors come first. */
function fullWindow(events: number, errors: number): SlidingRateReading {
  const counter = createSlidingRateCounter({ bucketMs: 1_000, bucketCount: 60, startMs: 0 });
  for (let i = 0; i < events; i += 1) {
    counter.record(Math.floor((i * 60_000) / events), i < errors ? "error" : "ok");
  }
  return counter.read(59_999);
}

/** 1, 2, ..., n: nearest-rank p50, p90 and p99 of 1..100 are 50, 90 and 99. */
const ascending = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

/** A snapshot that judges the error ratio, with latency comfortably inside its budget. */
const errorRatioOnly = (rateReading: SlidingRateReading, maxErrorRatio: number) =>
  computeSloHealthSnapshot({ rateReading, latencySamplesMs: [5], latencyBudget: { p99Ms: 1_000 }, maxErrorRatio });

test("a fully observed window at every budget exactly is healthy, with each detail reported", () => {
  const snapshot = computeSloHealthSnapshot({
    rateReading: fullWindow(200, 1),
    latencySamplesMs: ascending(100),
    latencyBudget: { p50Ms: 50, p90Ms: 90, p99Ms: 99 },
    maxErrorRatio: 0.005,
  });
  // Every percentile equals its budget and 1 error in 200 is exactly 50 bps: equal holds, so nothing breaches.
  assert.deepEqual(snapshot, {
    status: "healthy",
    breaches: [],
    evidenceGaps: [],
    rate: {
      kind: "measured", fromMs: 0, toMs: 59_999, coveredMs: 60_000, partial: false,
      events: 200, errors: 1, eventsPerMinute: 200, errorRatioBps: 50,
    },
    latency: { count: 100, min: 1, p50: 50, p90: 90, p99: 99, max: 100 },
    latencyBudget: { p50Ms: 50, p90Ms: 90, p99Ms: 99 },
    maxErrorRatioBps: 50,
  });
});

test("a p99 one millisecond over budget degrades the snapshot, and the tail decides by nearest rank", () => {
  const over = computeSloHealthSnapshot({
    rateReading: fullWindow(100, 0),
    latencySamplesMs: ascending(100),
    latencyBudget: { p50Ms: 50, p90Ms: 90, p99Ms: 98 },
  });
  assert.equal(over.status, "degraded");
  assert.deepEqual(over.breaches, [{ kind: "latency", metric: "p99", budgetMs: 98, actualMs: 99 }]);
  assert.deepEqual(over.evidenceGaps, []);

  // p99 of 100 samples is rank 99: one slow request among 100 stays below it, and two reach it.
  const budget = { p99Ms: 250 };
  const oneSlow = [...Array<number>(99).fill(40), 4_000];
  const twoSlow = [...Array<number>(98).fill(40), 4_000, 4_100];
  assert.equal(computeSloHealthSnapshot({ rateReading: fullWindow(100, 0), latencySamplesMs: oneSlow, latencyBudget: budget }).status, "healthy");
  const tail = computeSloHealthSnapshot({ rateReading: fullWindow(100, 0), latencySamplesMs: twoSlow, latencyBudget: budget });
  assert.deepEqual(tail.breaches, [{ kind: "latency", metric: "p99", budgetMs: 250, actualMs: 4_000 }]);
  assert.equal(tail.latency?.max, 4_100);
});

test("breaches list p50, p90 and p99 in a fixed order, then the error ratio, whatever the budget's key order", () => {
  const snapshot = computeSloHealthSnapshot({
    rateReading: fullWindow(100, 2),
    latencySamplesMs: ascending(100),
    latencyBudget: { p99Ms: 10, p50Ms: 1, p90Ms: 5 },
    maxErrorRatio: 0.01,
  });
  assert.equal(snapshot.status, "degraded");
  assert.deepEqual(snapshot.breaches, [
    { kind: "latency", metric: "p50", budgetMs: 1, actualMs: 50 },
    { kind: "latency", metric: "p90", budgetMs: 5, actualMs: 90 },
    { kind: "latency", metric: "p99", budgetMs: 10, actualMs: 99 },
    { kind: "error-ratio", maxErrorRatioBps: 100, errorRatioBps: 200, errors: 2, events: 100 },
  ]);
  assert.deepEqual(snapshot.latencyBudget, { p50Ms: 1, p90Ms: 5, p99Ms: 10 });
});

test("an error ratio equal to maxErrorRatio holds and one error more breaches, decided exactly", () => {
  // The float shortcut gets this wrong: 0.29 * 100 is 28.999999999999996, so 29 errors would look over.
  assert.equal(29 > 0.29 * 100, true);
  const atLimit = errorRatioOnly(fullWindow(100, 29), 0.29);
  assert.equal(atLimit.status, "healthy");
  assert.equal(atLimit.maxErrorRatioBps, 2_900);
  assert.equal(atLimit.rate.errorRatioBps, 2_900);

  const over = errorRatioOnly(fullWindow(100, 30), 0.29);
  assert.equal(over.status, "degraded");
  assert.deepEqual(over.breaches, [
    { kind: "error-ratio", maxErrorRatioBps: 2_900, errorRatioBps: 3_000, errors: 30, events: 100 },
  ]);
});

test("ratios a fraction of a basis point either side of the limit land on the right side", () => {
  // 1 / 10,001 is 0.99990 bps, at most the 1 bp limit; 1 / 9,999 is 1.0001 bps, above it.
  const under = errorRatioOnly(fullWindow(10_001, 1), 0.0001);
  assert.equal(under.rate.errorRatioBps, 1);
  assert.equal(under.status, "healthy");
  const over = errorRatioOnly(fullWindow(9_999, 1), 0.0001);
  assert.equal(over.rate.errorRatioBps, 2);
  assert.equal(over.status, "degraded");
  assert.deepEqual(over.breaches, [{ kind: "error-ratio", maxErrorRatioBps: 1, errorRatioBps: 2, errors: 1, events: 9_999 }]);

  // The extreme limits: 0 tolerates no error at all, 1 tolerates every request failing.
  assert.equal(errorRatioOnly(fullWindow(100, 0), 0).status, "healthy");
  assert.equal(errorRatioOnly(fullWindow(100, 1), 0).status, "degraded");
  assert.equal(errorRatioOnly(fullWindow(100, 100), 1).status, "healthy");
});

test("a partial window with zero events is insufficient-window, never healthy zero-error quiet traffic", () => {
  const counter = createSlidingRateCounter({ bucketMs: 1_000, bucketCount: 60, startMs: 30_000 });
  const reading = counter.read(30_000);
  assert.equal(reading.partial, true);
  const snapshot = computeSloHealthSnapshot({
    rateReading: reading,
    latencySamplesMs: [10, 20, 30],
    latencyBudget: { p99Ms: 100 },
    maxErrorRatio: 0.01,
  });
  assert.equal(snapshot.status, "insufficient-window");
  assert.notEqual(snapshot.status, "healthy");
  assert.deepEqual(snapshot.evidenceGaps, ["partial-window", "no-events"]);
  assert.deepEqual(snapshot.breaches, []);
  // The error ratio stays unavailable: null is reported, never 0.
  assert.equal(snapshot.rate.errorRatioBps, null);
  assert.equal(snapshot.rate.partial, true);
});

test("a breach seen in a partial window still degrades it, and the partial-window gap stays listed", () => {
  const counter = createSlidingRateCounter({ bucketMs: 1_000, bucketCount: 60, startMs: 30_000 });
  counter.record(30_000, "error");
  const snapshot = errorRatioOnly(counter.read(30_000), 0.01);
  assert.equal(snapshot.status, "degraded");
  assert.deepEqual(snapshot.evidenceGaps, ["partial-window"]);
  assert.deepEqual(snapshot.breaches, [
    { kind: "error-ratio", maxErrorRatioBps: 100, errorRatioBps: 10_000, errors: 1, events: 1 },
  ]);
});

test("a fully observed window with no events lacks evidence, while a latency breach still degrades it", () => {
  const quiet = createSlidingRateCounter({ bucketMs: 1_000, bucketCount: 60, startMs: 0 }).read(59_999);
  assert.equal(quiet.kind, "no-events");
  assert.equal(quiet.partial, false);
  // Even the strictest limit cannot be checked, or passed, without events.
  const snapshot = computeSloHealthSnapshot({
    rateReading: quiet, latencySamplesMs: [10], latencyBudget: { p99Ms: 100 }, maxErrorRatio: 0,
  });
  assert.equal(snapshot.status, "insufficient-window");
  assert.deepEqual(snapshot.evidenceGaps, ["no-events"]);
  assert.deepEqual(snapshot.breaches, []);
  assert.equal(snapshot.rate.errorRatioBps, null);
  assert.equal(snapshot.maxErrorRatioBps, 0);

  const slow = computeSloHealthSnapshot({ rateReading: quiet, latencySamplesMs: [500], latencyBudget: { p50Ms: 100 } });
  assert.equal(slow.status, "degraded");
  assert.deepEqual(slow.evidenceGaps, ["no-events"]);
  assert.deepEqual(slow.breaches, [{ kind: "latency", metric: "p50", budgetMs: 100, actualMs: 500 }]);
});

test("no latency samples leave latency unknown, so an otherwise clean window is insufficient rather than healthy", () => {
  const input = { rateReading: fullWindow(100, 0), latencySamplesMs: [], latencyBudget: { p99Ms: 100 }, maxErrorRatio: 0.01 };
  const snapshot = computeSloHealthSnapshot(input);
  assert.equal(snapshot.status, "insufficient-window");
  assert.deepEqual(snapshot.evidenceGaps, ["no-latency-samples"]);
  assert.equal(snapshot.latency, null);
  assert.deepEqual(snapshot.breaches, []);

  // An error-ratio breach needs no latency to be a fact.
  const failing = computeSloHealthSnapshot({ ...input, rateReading: fullWindow(100, 5) });
  assert.equal(failing.status, "degraded");
  assert.deepEqual(failing.evidenceGaps, ["no-latency-samples"]);
  assert.equal(failing.breaches.length, 1);

  // A broken budget is refused before any sample arrives, not later when traffic finally shows up.
  assert.throws(() => computeSloHealthSnapshot({ ...input, latencyBudget: { p99Ms: -1 } }), /latencyBudget\.p99Ms/);
});

test("maxErrorRatio accepts every whole basis point from 0 to 1 and refuses anything finer", () => {
  const reading = fullWindow(1, 0);
  for (let k = 0; k <= 10_000; k += 1) {
    const ratio = Number(k === 10_000 ? "1" : "0." + String(k).padStart(4, "0"));
    assert.equal(errorRatioOnly(reading, ratio).maxErrorRatioBps, k);
  }
  assert.ok(Object.is(errorRatioOnly(reading, -0).maxErrorRatioBps, 0), "-0 is reported as 0");
  for (const bad of [0.00005, 1 / 3, 0.12345, -0.0001, 1.0001, Number.NaN, Infinity, -Infinity, null, "0.01"]) {
    assert.throws(() => errorRatioOnly(reading, bad as number), (error: unknown) =>
      error instanceof RangeError && /^maxErrorRatio must be/.test(error.message), String(bad));
  }
});

test("latency samples must be a real array of finite, nonnegative milliseconds", () => {
  const base = { rateReading: fullWindow(10, 0), latencyBudget: { p99Ms: 100 } };
  for (const notArray of ["1,2,3", new Set([1]), new Float64Array([1]), { length: 1, 0: 5 }, null]) {
    assert.throws(() => computeSloHealthSnapshot({ ...base, latencySamplesMs: notArray as unknown as number[] }),
      TypeError, String(notArray));
  }
  // A hole in a sparse array is no sample, so it is refused by its index.
  const sparse = [1, , 3] as unknown as number[];
  for (const [samples, at] of [[[1, Number.NaN], 1], [[Infinity], 0], [[3, 2, -1], 2], [[1, "2"], 1], [sparse, 1]] as const) {
    const message = new RegExp("^latencySamplesMs\\[" + at + "\\] must be a finite, nonnegative number");
    assert.throws(() => computeSloHealthSnapshot({ ...base, latencySamplesMs: samples as unknown as number[] }),
      (error: unknown) => error instanceof RangeError && message.test(error.message), String(samples));
  }
  // Zero is a valid latency, and -0 is reported as 0.
  const snapshot = computeSloHealthSnapshot({ ...base, latencySamplesMs: [-0, 7] });
  assert.ok(Object.is(snapshot.latency?.min, 0), "-0 is reported as 0");
});

test("frozen inputs in any order give the same snapshot and are left unchanged", () => {
  const descending = Object.freeze(ascending(100).reverse());
  const shuffled = Object.freeze(ascending(100).map((v) => (v * 37) % 101));
  const budget: Budget = Object.freeze({ p90Ms: 95 });
  const reading = Object.freeze(fullWindow(50, 1));
  const results = [descending, shuffled, ascending(100)].map((samples) =>
    computeSloHealthSnapshot(Object.freeze({ rateReading: reading, latencySamplesMs: samples, latencyBudget: budget, maxErrorRatio: 0.02 })));
  for (const snapshot of results) assert.deepEqual(snapshot, results[0]);
  assert.deepEqual(results[0]!.latency, { count: 100, min: 1, p50: 50, p90: 90, p99: 99, max: 100 });
  assert.equal(results[0]!.status, "healthy");
  assert.equal(descending[0], 100, "the caller's array was not sorted in place");
  assert.notEqual(results[0]!.rate, reading, "the snapshot holds a copy of the reading");
});

test("a budget may bound only p50, p90 and p99, each a finite nonnegative number", () => {
  const base = { rateReading: fullWindow(10, 0), latencySamplesMs: [10] };
  // Summary has no p95, so a p95 budget would silently check nothing; it is refused instead.
  assert.throws(() => computeSloHealthSnapshot({ ...base, latencyBudget: { p95Ms: 100 } as unknown as Budget }), /latencyBudget\.p95Ms is never checked/);
  for (const p99Ms of [-1, Number.NaN, Infinity, "100"]) {
    assert.throws(() => computeSloHealthSnapshot({ ...base, latencyBudget: { p99Ms: p99Ms as number } }),
      RangeError, String(p99Ms));
  }
  for (const notObject of [null, [], 100]) {
    assert.throws(() => computeSloHealthSnapshot({ ...base, latencyBudget: notObject as unknown as Budget }), TypeError);
  }
  // An absent key and an undefined one both mean that percentile is not bounded.
  const partialBudget = computeSloHealthSnapshot({ ...base, latencyBudget: { p50Ms: undefined, p99Ms: 5 } });
  assert.deepEqual(partialBudget.latencyBudget, { p99Ms: 5 });
  assert.equal(partialBudget.status, "degraded");

  // A snapshot needs something to judge: an empty budget alone would call every single window healthy.
  assert.throws(() => computeSloHealthSnapshot({ ...base, latencyBudget: {} }), /needs an objective/);
  const ratioJudged = computeSloHealthSnapshot({ ...base, latencySamplesMs: [90_000], latencyBudget: {}, maxErrorRatio: 0.5 });
  assert.equal(ratioJudged.status, "healthy");
  assert.equal(ratioJudged.latency?.p99, 90_000);
});

test("a reading whose counts and rates disagree is refused, so a forged one cannot pass as healthy", () => {
  const honest = fullWindow(10, 5);
  assert.equal(errorRatioOnly(honest, 0.01).status, "degraded");
  const forged: [string, unknown, RegExp][] = [
    ["understated ratio", { ...honest, errorRatioBps: 0 }, /errorRatioBps = ceil/],
    ["wrong rate", { ...honest, eventsPerMinute: 9 }, /eventsPerMinute = ceil/],
    ["more errors than events", { ...honest, errors: 11 }, /errors must be a whole number/],
    ["fractional events", { ...honest, events: 2.5 }, /events must be a whole number/],
    ["measured but empty", { ...honest, events: 0, errors: 0 }, /at least one event/],
    ["short span", { ...honest, coveredMs: 59_999 }, /span whole milliseconds/],
    ["span backwards", { ...honest, fromMs: 60_000 }, /span whole milliseconds/],
    ["negative start", { ...honest, fromMs: -1, coveredMs: 60_001 }, /span whole milliseconds/],
    ["unknown kind", { ...honest, kind: "estimated" }, /kind must be/],
    ["quiet claiming 0 bps", { ...fullWindow(0, 0), errorRatioBps: 0 }, /null error ratio/],
    ["quiet with events", { ...fullWindow(0, 0), events: 3 }, /no-events reading must report/],
  ];
  for (const [label, rateReading, message] of forged) {
    assert.throws(() => errorRatioOnly(rateReading as SlidingRateReading, 0.01), (error: unknown) =>
      error instanceof RangeError && message.test(error.message), label);
  }
  assert.throws(() => errorRatioOnly({ ...honest, partial: "false" } as unknown as SlidingRateReading, 0.01), TypeError);
  assert.throws(() => errorRatioOnly(null as unknown as SlidingRateReading, 0.01), TypeError);
  assert.throws(() => computeSloHealthSnapshot(null as unknown as SloHealthInput), TypeError);
});

test("the snapshot reads no clock: with Date.now and performance.now broken it is unchanged", () => {
  const input: SloHealthInput = {
    rateReading: fullWindow(40, 3), latencySamplesMs: ascending(40), latencyBudget: { p90Ms: 30 }, maxErrorRatio: 0.05,
  };
  const before = computeSloHealthSnapshot(input);
  const realDateNow = Date.now;
  const realPerformanceNow = performance.now;
  const broken = () => {
    throw new Error("clock read");
  };
  Date.now = broken;
  performance.now = broken;
  try {
    assert.deepEqual(computeSloHealthSnapshot(input), before);
  } finally {
    Date.now = realDateNow;
    performance.now = realPerformanceNow;
  }
  assert.equal(before.status, "degraded");
  assert.deepEqual(before.breaches.map((breach) => breach.kind), ["latency", "error-ratio"]);
});

test("a counter's life from startup to silence moves through every status, each at the exact millisecond", () => {
  const counter = createSlidingRateCounter({ bucketMs: 1_000, bucketCount: 60, startMs: 30_000 });
  const judge = (atMs: number) => computeSloHealthSnapshot({
    rateReading: counter.read(atMs), latencySamplesMs: [20, 30, 40], latencyBudget: { p99Ms: 100 }, maxErrorRatio: 0.01,
  });
  const startup = judge(30_000);
  assert.deepEqual([startup.status, startup.evidenceGaps], ["insufficient-window", ["partial-window", "no-events"]]);

  // Clean traffic every 500 ms, but the window still reaches back before startMs until 89,000 ms.
  for (let at = 30_000; at <= 88_999; at += 500) counter.record(at, "ok");
  const warming = judge(88_999);
  assert.deepEqual([warming.status, warming.evidenceGaps, warming.rate.events], ["insufficient-window", ["partial-window"], 118]);
  const covered = judge(89_000);
  assert.deepEqual([covered.status, covered.evidenceGaps, covered.rate.fromMs], ["healthy", [], 30_000]);

  // Ten errors on top: 10 / 128 is 781.25 bps, reported as 782 and so over the 100 bps limit.
  for (let at = 89_000; at < 89_010; at += 1) counter.record(at, "error");
  assert.deepEqual(judge(89_010).breaches, [
    { kind: "error-ratio", maxErrorRatioBps: 100, errorRatioBps: 782, errors: 10, events: 128 },
  ]);

  // Bucket 89 leaves the window at 149,000; with nothing left the error ratio is unknown again.
  assert.equal(judge(148_999).status, "degraded");
  const silent = judge(149_000);
  assert.deepEqual([silent.status, silent.evidenceGaps, silent.rate.kind], ["insufficient-window", ["no-events"], "no-events"]);
});
