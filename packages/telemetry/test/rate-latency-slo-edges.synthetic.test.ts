import assert from "node:assert/strict";
import { test } from "node:test";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import {
  LATENCY_OPERATIONS,
  LATENCY_OUTCOMES,
  SLIDING_RATE_MAX_BUCKETS,
  SLIDING_RATE_MAX_EVENTS,
  computeSloHealthSnapshot,
  createOperationLatency,
  createSlidingRateCounter,
  errorRatioBps,
  eventsPerMinute,
  type Budget,
  type SloHealthInput,
  type SlidingRateReading,
} from "../src/index.js";

// Synthetic, offline and deterministic: every event, clock reading and limit here is invented.
// These cases cover the outer limits. The everyday behaviour is in sliding-rate.test.ts,
// operation-latency.synthetic.test.ts, operation-in-flight.synthetic.test.ts and slo-snapshot.synthetic.test.ts.

const LAST_MS = Number.MAX_SAFE_INTEGER;

/** Exact ceil(a * m / d) in bigint, worked out apart from the source. */
function ceilOracle(a: number, m: number, d: number): number {
  const product = BigInt(a) * BigInt(m);
  return Number((product + BigInt(d) - 1n) / BigInt(d));
}

/** Kind, events, errors, rate and ratio of a reading. */
function figures(reading: SlidingRateReading) {
  return [reading.kind, reading.events, reading.errors, reading.eventsPerMinute, reading.errorRatioBps];
}

const SILENT = ["no-events", 0, 0, 0, null];

/** The reading of one fully observed minute, built from the oracle and not from the source. */
function minute(events: number, errors: number): SlidingRateReading {
  const span = { fromMs: 0, toMs: 59_999, coveredMs: 60_000, partial: false };
  return events === 0
    ? { kind: "no-events", ...span, events: 0, errors: 0, eventsPerMinute: 0, errorRatioBps: null }
    : {
      kind: "measured", ...span, events, errors,
      eventsPerMinute: ceilOracle(events, 60_000, 60_000), errorRatioBps: ceilOracle(errors, 10_000, events),
    };
}

/** The next double above a finite, nonnegative one. */
function nextUp(value: number): number {
  const bits = new BigInt64Array(new Float64Array([value]).buffer);
  bits[0]! += 1n;
  return new Float64Array(bits.buffer)[0]!;
}

/** A registry on a clock that only the test moves, in binary fractions of 1 ms that doubles hold exactly. */
function fake(startMs: number) {
  const clock = { ms: startMs };
  return { clock, latency: createOperationLatency(() => clock.ms) };
}

/** All 24 label pairs, in the order the exposition prints them. */
const SERIES = LATENCY_OPERATIONS.flatMap(operation => LATENCY_OUTCOMES.map(outcome => ({
  operation, outcome, labels: `{operation="${operation}",outcome="${outcome}"}`,
})));

/** The exposition lines of one metric name, without the name. */
function valuesOf(exposition: string, name: string): string[] {
  return exposition.split("\n").filter(line => line.startsWith(name)).map(line => line.slice(name.length));
}

const sameDuration = (count: number, us: number) =>
  ({ count, minUs: us, p50Us: us, p95Us: us, p99Us: us, maxUs: us });

test("silence is a plain zero rate, and one event never rounds down to silence", () => {
  for (const coveredMs of [1, 59_999, 60_000, 60_001, LAST_MS]) {
    // Object.is tells 0 from -0 and from NaN. A caller's -0 must not come back as a negative rate.
    for (const none of [0, -0]) {
      assert.ok(Object.is(eventsPerMinute(none, coveredMs), 0), `${coveredMs} ms`);
    }
    assert.equal(eventsPerMinute(1, coveredMs), ceilOracle(1, 60_000, coveredMs));
    assert.ok(eventsPerMinute(1, coveredMs) >= 1, `${coveredMs} ms`);
  }
  // The most events a window may hold, spread over the longest span there is, still rate 1.
  assert.equal(eventsPerMinute(SLIDING_RATE_MAX_EVENTS, LAST_MS), 1);
  for (const events of [1, SLIDING_RATE_MAX_EVENTS]) {
    assert.ok(Object.is(errorRatioBps(-0, events), 0), `${events} events`);
  }
  // Without events the ratio is unavailable, whichever zero the caller holds.
  for (const none of [0, -0]) assert.equal(errorRatioBps(none, none), null);
});

test("a bucket count outside 2 to 65,536 is refused by name, ahead of the window size", () => {
  const refused: unknown[] = [
    -60, -0, 1.999, SLIDING_RATE_MAX_BUCKETS + 1, 2 ** 31, 2 ** 32, LAST_MS, 2 ** 53,
    Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, "60", 60n, [60], null, undefined,
  ];
  for (const bucketCount of refused) {
    // This width overflows the window for every count of two or more, so only the order picks the message.
    assert.throws(
      () => createSlidingRateCounter({ bucketMs: LAST_MS, bucketCount: bucketCount as number, startMs: 0 }),
      { name: "RangeError", message: "bucketCount must be a whole number from 2 to 65536" },
      String(bucketCount),
    );
  }
});

test("the largest ring fills, turns over and empties one bucket at a time", () => {
  // One event a millisecond in buckets of 1 ms, starting off slot 0. Every third millisecond fails.
  const size = SLIDING_RATE_MAX_BUCKETS;
  const startMs = 5;
  const counter = createSlidingRateCounter({ bucketMs: 1, bucketCount: size, startMs });
  const errorsIn = (from: number, to: number) => Math.floor(to / 3) - Math.floor((from - 1) / 3);
  const expected = (from: number, last: number, to: number, partial: boolean): SlidingRateReading => {
    const events = last - from + 1;
    const errors = errorsIn(from, last);
    return {
      kind: "measured", fromMs: from, toMs: to, coveredMs: to - from + 1, partial, events, errors,
      eventsPerMinute: ceilOracle(events, 60_000, to - from + 1), errorRatioBps: ceilOracle(errors, 10_000, events),
    };
  };
  const lastEvent = startMs + size + 9;
  for (let at = startMs; at <= lastEvent; at += 1) {
    counter.record(at, at % 3 === 0 ? "error" : "ok");
    // The window is whole from size - 1 past the start. After that it turns over.
    if (at === startMs + size - 2) assert.deepEqual(counter.read(at), expected(startMs, at, at, true));
    if (at === startMs + size - 1) assert.deepEqual(counter.read(at), expected(startMs, at, at, false));
    if (at === startMs + size) assert.deepEqual(counter.read(at), expected(startMs + 1, at, at, false));
  }
  // Traffic stops. Each further millisecond drops one event. The last one takes the ratio with it.
  for (const quietMs of [0, 1, 2, 40_000, size - 2, size - 1]) {
    const at = lastEvent + quietMs;
    assert.deepEqual(counter.read(at), expected(at - size + 1, lastEvent, at, false), `${quietMs} ms quiet`);
  }
  assert.deepEqual(figures(counter.read(lastEvent + size)), SILENT);
});

test("the longest exact window is accepted, and one millisecond more per bucket is not", () => {
  // 2^53 - 1 = 6,361 * 1,416,003,655,831, so this window spans every millisecond the counter can name.
  const bucketCount = 6_361;
  const bucketMs = 1_416_003_655_831;
  assert.equal(BigInt(bucketMs) * BigInt(bucketCount), BigInt(LAST_MS));
  const counter = createSlidingRateCounter({ bucketMs, bucketCount, startMs: 0 });
  counter.record(0, "error");
  assert.deepEqual(counter.read(LAST_MS - 1), {
    kind: "measured", fromMs: 0, toMs: LAST_MS - 1, coveredMs: LAST_MS, partial: false,
    events: 1, errors: 1, eventsPerMinute: 1, errorRatioBps: 10_000,
  });
  // The last millisecond opens bucket 6,361, which takes the slot of bucket 0.
  assert.deepEqual(counter.read(LAST_MS), {
    kind: "no-events", fromMs: bucketMs, toMs: LAST_MS, coveredMs: LAST_MS - bucketMs + 1, partial: false,
    events: 0, errors: 0, eventsPerMinute: 0, errorRatioBps: null,
  });
  assert.throws(() => createSlidingRateCounter({ bucketMs: bucketMs + 1, bucketCount, startMs: 0 }),
    { name: "RangeError", message: /^the window \(bucketMs \* bucketCount\) must be a safe integer/ });
});

test("a jump over the whole clock range clears the window in one step", () => {
  // Walking 2^53 buckets would never end. The vm timeout makes that a failure, not a hung run.
  const within = <T>(work: () => T): T => runInNewContext("work()", { work }, { timeout: 5_000 }) as T;
  const options = { bucketMs: 1, bucketCount: 2, startMs: 0 };
  const read = createSlidingRateCounter(options);
  read.record(0, "error");
  assert.deepEqual(figures(within(() => read.read(LAST_MS))), SILENT);
  const written = createSlidingRateCounter(options);
  written.record(0, "error");
  within(() => written.record(LAST_MS, "ok"));
  assert.deepEqual(written.read(LAST_MS), {
    kind: "measured", fromMs: LAST_MS - 1, toMs: LAST_MS, coveredMs: 2, partial: false,
    events: 1, errors: 0, eventsPerMinute: 30_000, errorRatioBps: 0,
  });
});

test("an event lives from (N - 1) * bucketMs + 1 to N * bucketMs milliseconds, to the millisecond", () => {
  let checked = 0;
  for (const [bucketMs, bucketCount] of [[1, 2], [1, 3], [7, 2], [1_000, 3], [60_000, 5]] as const) {
    // The first buckets of the clock and the last whole ones it can name.
    const highest = Math.floor(LAST_MS / bucketMs) - bucketCount - 1;
    for (const bucket of [0, 1, bucketCount, highest]) {
      const opens = bucket * bucketMs;
      const gone = (bucket + bucketCount) * bucketMs;
      for (const at of new Set([opens, opens + bucketMs - 1])) {
        const name = `${bucketCount} buckets of ${bucketMs} ms, event at ${at}`;
        const fresh = () => {
          const counter = createSlidingRateCounter({ bucketMs, bucketCount, startMs: opens });
          counter.record(at, "error");
          return counter;
        };
        assert.equal(gone - at, at === opens ? bucketCount * bucketMs : (bucketCount - 1) * bucketMs + 1, name);
        const read = fresh();
        const rate = ceilOracle(1, 60_000, gone - opens);
        assert.deepEqual(figures(read.read(gone - 1)), ["measured", 1, 1, rate, 10_000], name);
        assert.deepEqual(figures(read.read(gone)), SILENT, name);
        // A write at the same millisecond expires it too. The new success stands alone.
        const written = fresh();
        written.record(gone, "ok");
        assert.deepEqual(figures(written.read(gone)).slice(0, 3), ["measured", 1, 0], name);
        assert.equal(written.read(gone).errorRatioBps, 0, name);
        checked += 1;
      }
    }
  }
  // Two events a bucket, or one in buckets of 1 ms.
  assert.equal(checked, 2 * 4 + 3 * 8);
});

test("times that step back within one bucket width count the same in every order", () => {
  // The spread is one bucket width, so every order is allowed. Two of the times are equal.
  const events = [[1_000, "error"], [1_999, "ok"], [2_000, "ok"], [2_000, "error"], [1_500, "error"]] as const;
  const orders = (left: readonly number[]): number[][] => left.length === 0 ? [[]]
    : left.flatMap(first => orders(left.filter(i => i !== first)).map(rest => [first, ...rest]));
  const all = orders([0, 1, 2, 3, 4]);
  assert.equal(all.length, 120);
  for (const order of all) {
    const counter = createSlidingRateCounter({ bucketMs: 1_000, bucketCount: 3, startMs: 500 });
    for (const i of order) counter.record(events[i]![0], events[i]![1]);
    const both: SlidingRateReading = {
      kind: "measured", fromMs: 500, toMs: 2_000, coveredMs: 1_501, partial: true,
      events: 5, errors: 3, eventsPerMinute: 200, errorRatioBps: 6_000,
    };
    assert.deepEqual(counter.read(1_000), both, order.join());
    // One millisecond further back is refused, and neither the counts nor the time move.
    assert.throws(() => counter.record(999, "error"), /atMs 999 is more than one bucket \(1000 ms\)/);
    assert.deepEqual(counter.read(2_000), both, order.join());
    // Bucket 1 leaves with its three events. Bucket 2 keeps its two.
    assert.deepEqual(figures(counter.read(4_000)), ["measured", 2, 1, ceilOracle(2, 60_000, 2_001), 5_000], order.join());
  }
});

test("a burst inside one millisecond expires without a remainder", () => {
  // 70,000 does not fit in 16 bits, and the rate it gives does not fit in 32.
  const counter = createSlidingRateCounter({ bucketMs: 10, bucketCount: 2, startMs: 0 });
  for (let i = 0; i < 70_000; i += 1) counter.record(0, i % 3 === 0 ? "error" : "ok");
  assert.deepEqual(figures(counter.read(0)), ["measured", 70_000, 23_334, 4_200_000_000, 3_334]);
  counter.record(10, "ok");
  assert.deepEqual(figures(counter.read(19)), ["measured", 70_001, 23_334, 210_003_000, 3_334]);
  assert.deepEqual(figures(counter.read(20)), ["measured", 1, 0, 5_455, 0]);
  assert.deepEqual(figures(counter.read(30)), SILENT);
});

test("one registry keeps all 24 series apart, printed in label order", () => {
  assert.equal(SERIES.length, 24);
  const { clock, latency } = fake(0);
  // Series i takes i + 1 samples of (i + 1) * 125 us. Rounds interleave, and later series start first.
  for (let round = 0; round < SERIES.length; round += 1) {
    for (let i = SERIES.length - 1; i >= round; i -= 1) {
      const stop = latency.start(SERIES[i]!.operation);
      clock.ms += (i + 1) / 8;
      stop(SERIES[i]!.outcome);
    }
  }
  for (const [i, { operation, outcome, labels }] of SERIES.entries()) {
    assert.deepEqual(latency.summary(operation, outcome), sameDuration(i + 1, (i + 1) * 125), labels);
  }
  const text = latency.exposition();
  assert.deepEqual(valuesOf(text, "bark_operation_duration_seconds_count"), SERIES.map(({ labels }, i) => `${labels} ${i + 1}`));
  assert.deepEqual(valuesOf(text, "bark_operation_duration_seconds_sum"),
    SERIES.map(({ labels }, i) => `${labels} ${((i + 1) ** 2 * 125) / 1_000_000}`));
  assert.deepEqual(valuesOf(text, "bark_operation_duration_refused_total"), [" 0"]);
});

test("a clock that stands still records observed zeros in every series, not refusals", () => {
  // A monotonic clock may start anywhere, below zero included.
  for (const at of [0, -3.125, 2 ** 40]) {
    const { latency } = fake(at);
    for (const { operation, outcome, labels } of SERIES) {
      const stop = latency.start(operation);
      // An age of 0 is known. Null is kept for an age that cannot be known.
      assert.deepEqual(latency.inFlight(operation), { open: 1, oldestMs: 0 }, labels);
      stop(outcome);
      assert.deepEqual(latency.inFlight(operation), { open: 0, oldestMs: null }, labels);
      assert.deepEqual(latency.summary(operation, outcome), sameDuration(1, 0), labels);
    }
    const text = latency.exposition();
    assert.deepEqual(valuesOf(text, "bark_operation_duration_seconds_sum"), SERIES.map(({ labels }) => `${labels} 0`));
    assert.equal(text.split("\n").filter(line => line.includes('le="0.00025"') && line.endsWith(" 1")).length, 24);
    assert.deepEqual(valuesOf(text, "bark_operation_duration_refused_total"), [" 0"]);
  }
});

test("a clock stepping back costs each series one refusal, never the next sample", () => {
  const { clock, latency } = fake(1_000);
  for (const [i, { operation, outcome, labels }] of SERIES.entries()) {
    const spanning = latency.start(operation);
    clock.ms -= 0.125;
    assert.deepEqual(latency.inFlight(operation), { open: 1, oldestMs: null }, labels);
    spanning(outcome);
    // Refused and closed: no sample, no open timer, and no zero in place of the unknown duration.
    assert.equal(latency.summary(operation, outcome), null, labels);
    assert.deepEqual(latency.inFlight(operation), { open: 0, oldestMs: null }, labels);
    assert.deepEqual(valuesOf(latency.exposition(), "bark_operation_duration_refused_total"), [` ${i + 1}`]);
    // The clock is still below its earlier high. A new timer measures from where it now stands.
    const next = latency.start(operation);
    clock.ms += 0.0625;
    assert.deepEqual(latency.inFlight(operation), { open: 1, oldestMs: 0.0625 }, labels);
    next(outcome);
    // 62.5 us rounds up to 63.
    assert.deepEqual(latency.summary(operation, outcome), sameDuration(1, 63), labels);
  }
  const text = latency.exposition();
  assert.deepEqual(valuesOf(text, "bark_operation_duration_seconds_count"), SERIES.map(({ labels }) => `${labels} 1`));
  assert.deepEqual(valuesOf(text, "bark_operation_duration_refused_total"), [" 24"]);
});

test("holding a stopped timer keeps no other timer in memory", () => {
  setFlagsFromString("--expose-gc");
  const collect = runInNewContext("gc") as () => void;
  const heap = (): number => {
    collect();
    collect();
    return process.memoryUsage().heapUsed;
  };
  const { latency } = fake(0);
  // Links to newer timers: each timer stops just after the next one starts, and the first is held.
  const chain = (length: number) => {
    const first = latency.start("submit");
    let stop = first;
    for (let i = 0; i < length; i += 1) {
      const next = latency.start("submit");
      stop("ok");
      stop = next;
    }
    stop("ok");
    return first;
  };
  // Links to older timers: a burst stops newest first, and the newest is held.
  const burst = () => {
    const stops = Array.from({ length: 1_000 }, () => latency.start("confirm"));
    for (let i = stops.length - 1; i >= 0; i -= 1) stops[i]!("ok");
    return stops.pop()!;
  };
  chain(1_000);
  burst();
  const before = heap();
  const held = [chain(100_000), ...Array.from({ length: 100 }, burst)];
  const grown = heap() - before;
  // Kept, either set of 100,000 timers would take several megabytes.
  assert.ok(grown < 1024 * 1024, `the heap grew by ${grown} bytes`);
  assert.equal(held.length, 101);
  for (const operation of ["submit", "confirm"] as const) {
    assert.deepEqual(latency.inFlight(operation), { open: 0, oldestMs: null });
  }
});

test("every mix of evidence and objectives gives the one documented status", () => {
  type Row = [partial: boolean, traffic: "none" | "clean" | "failing", latency: "none" | "fast" | "slow",
    status: string, gaps: string[], breaches: string[]];
  const rows: Row[] = [
    [false, "clean", "fast", "healthy", [], []],
    [false, "clean", "slow", "degraded", [], ["latency"]],
    [false, "clean", "none", "insufficient-window", ["no-latency-samples"], []],
    [false, "failing", "fast", "degraded", [], ["error-ratio"]],
    [false, "failing", "slow", "degraded", [], ["latency", "error-ratio"]],
    [false, "failing", "none", "degraded", ["no-latency-samples"], ["error-ratio"]],
    [false, "none", "fast", "insufficient-window", ["no-events"], []],
    [false, "none", "slow", "degraded", ["no-events"], ["latency"]],
    [false, "none", "none", "insufficient-window", ["no-events", "no-latency-samples"], []],
    [true, "clean", "fast", "insufficient-window", ["partial-window"], []],
    [true, "clean", "slow", "degraded", ["partial-window"], ["latency"]],
    [true, "clean", "none", "insufficient-window", ["partial-window", "no-latency-samples"], []],
    [true, "failing", "fast", "degraded", ["partial-window"], ["error-ratio"]],
    [true, "failing", "slow", "degraded", ["partial-window"], ["latency", "error-ratio"]],
    [true, "failing", "none", "degraded", ["partial-window", "no-latency-samples"], ["error-ratio"]],
    [true, "none", "fast", "insufficient-window", ["partial-window", "no-events"], []],
    [true, "none", "slow", "degraded", ["partial-window", "no-events"], ["latency"]],
    [true, "none", "none", "insufficient-window", ["partial-window", "no-events", "no-latency-samples"], []],
  ];
  assert.equal(new Set(rows.map(row => row.slice(0, 3).join())).size, 2 * 3 * 3);
  for (const [partial, traffic, speed, status, gaps, kinds] of rows) {
    const name = `${partial ? "partial" : "whole"} window, ${traffic} traffic, ${speed} latency`;
    // One millisecond never observed is enough to make the window partial.
    const counter = createSlidingRateCounter({ bucketMs: 1_000, bucketCount: 2, startMs: partial ? 1 : 0 });
    if (traffic !== "none") {
      counter.record(1, traffic === "failing" ? "error" : "ok");
      counter.record(1_999, "ok");
    }
    const samples = { none: [], fast: [100, 20], slow: [101, 20] }[speed];
    const input: SloHealthInput = {
      rateReading: counter.read(1_999), latencySamplesMs: samples, latencyBudget: { p99Ms: 100 }, maxErrorRatio: 0.4999,
    };
    const copy = structuredClone(input);
    for (const part of [input, input.rateReading, input.latencySamplesMs, input.latencyBudget]) Object.freeze(part);
    const snapshot = computeSloHealthSnapshot(input);
    assert.equal(snapshot.status, status, name);
    assert.deepEqual(snapshot.evidenceGaps, gaps, name);
    assert.deepEqual(snapshot.breaches.map(breach => breach.kind), kinds, name);
    // What was observed is carried over unchanged. What was not stays null.
    assert.deepEqual(snapshot.rate, copy.rateReading, name);
    assert.equal(snapshot.rate.errorRatioBps, { none: null, clean: 0, failing: 5_000 }[traffic], name);
    assert.equal(snapshot.latency?.count ?? null, speed === "none" ? null : 2, name);
    assert.deepEqual(input, copy, name);
  }
});

test("missing evidence is listed even when no objective depends on it", () => {
  // The limit alone needs no latency, and the budget alone needs no events. Neither window is healthy.
  const ratioOnly = computeSloHealthSnapshot({
    rateReading: minute(10, 0), latencySamplesMs: [], latencyBudget: {}, maxErrorRatio: 0.01,
  });
  assert.deepEqual([ratioOnly.status, ratioOnly.evidenceGaps], ["insufficient-window", ["no-latency-samples"]]);
  const latencyOnly = computeSloHealthSnapshot({
    rateReading: minute(0, 0), latencySamplesMs: [1], latencyBudget: { p99Ms: 5 },
  });
  assert.deepEqual([latencyOnly.status, latencyOnly.evidenceGaps], ["insufficient-window", ["no-events"]]);
  assert.equal(latencyOnly.rate.errorRatioBps, null);
});

test("latency budgets are strict to the last bit, down to a budget of zero", () => {
  const judge = (samples: number[], latencyBudget: Budget) =>
    computeSloHealthSnapshot({ rateReading: minute(10, 0), latencySamplesMs: samples, latencyBudget });
  for (const metric of ["p50", "p90", "p99"] as const) {
    for (const budgetMs of [0, Number.MIN_VALUE, 0.1 + 0.2, 250, 2 ** 53]) {
      const budget = { [`${metric}Ms`]: budgetMs };
      const equal = judge([budgetMs], budget);
      assert.deepEqual([equal.status, equal.breaches], ["healthy", []], `${metric} at ${budgetMs}`);
      const actualMs = nextUp(budgetMs);
      assert.ok(actualMs > budgetMs);
      const over = judge([actualMs], budget);
      assert.equal(over.status, "degraded", `${metric} above ${budgetMs}`);
      assert.deepEqual(over.breaches, [{ kind: "latency", metric, budgetMs, actualMs }]);
    }
  }
});

test("an error ratio without a limit is reported and never judged", () => {
  const input = { rateReading: minute(4, 4), latencySamplesMs: [10], latencyBudget: { p99Ms: 100 } };
  for (const unjudged of [input, { ...input, maxErrorRatio: undefined }]) {
    const snapshot = computeSloHealthSnapshot(unjudged as SloHealthInput);
    // Every request failed. The caller set no limit, so the snapshot shows that and names no breach.
    assert.equal(snapshot.rate.errorRatioBps, 10_000);
    assert.equal(snapshot.maxErrorRatioBps, null);
    assert.deepEqual([snapshot.status, snapshot.breaches], ["healthy", []]);
  }
  const slow = computeSloHealthSnapshot({ ...input, latencySamplesMs: [101] });
  assert.deepEqual(slow.breaches, [{ kind: "latency", metric: "p99", budgetMs: 100, actualMs: 101 }]);
  // The same reading does breach once a limit exists.
  assert.equal(computeSloHealthSnapshot({ ...input, maxErrorRatio: 0.9999 }).status, "degraded");
});

test("one error decides the limit exactly, up to the largest window", () => {
  let breached = 0;
  for (const events of [1, 9_999, 10_000, 10_001, 1_000_003, SLIDING_RATE_MAX_EVENTS]) {
    // As doubles, 51 / 10,000 * 10,000 is above 51: a float quotient would breach a limit that holds.
    for (const maxErrorRatioBps of [0, 1, 29, 51, 2_900, 9_999, 10_000]) {
      // The most errors the limit allows: floor(events * limit / 10,000), in bigint.
      const most = Number((BigInt(events) * BigInt(maxErrorRatioBps)) / 10_000n);
      const judge = (errors: number) => computeSloHealthSnapshot({
        rateReading: minute(events, errors), latencySamplesMs: [1], latencyBudget: {}, maxErrorRatio: maxErrorRatioBps / 10_000,
      });
      const name = `${events} events, limit ${maxErrorRatioBps} bps`;
      const held = judge(most);
      assert.deepEqual([held.status, held.breaches, held.maxErrorRatioBps], ["healthy", [], maxErrorRatioBps], name);
      if (most === events) continue;
      const over = judge(most + 1);
      assert.equal(over.status, "degraded", name);
      assert.deepEqual(over.breaches, [{
        kind: "error-ratio", maxErrorRatioBps, errorRatioBps: ceilOracle(most + 1, 10_000, events), errors: most + 1, events,
      }], name);
      breached += 1;
    }
  }
  // A limit of 10,000 bps leaves no room for another error.
  assert.equal(breached, 6 * 6);
});

test("a reading with a forged span or silence is refused, whatever else agrees", () => {
  const judge = (rateReading: unknown) => computeSloHealthSnapshot({
    rateReading: rateReading as SlidingRateReading, latencySamplesMs: [1], latencyBudget: { p99Ms: 5 }, maxErrorRatio: 0.5,
  });
  assert.equal(judge(minute(6, 0)).status, "healthy");
  assert.equal(judge(minute(0, 0)).status, "insufficient-window");

  // Each coveredMs here is toMs - fromMs + 1. Only the check on the times themselves can refuse it.
  const spans: Array<[string, number, number]> = [
    ["both ends between milliseconds", 0.5, 59_999.5],
    ["the end between milliseconds", 0, 59_999.5],
    ["the start before zero", -1, 59_998],
    ["the end beyond exact integers", 2 ** 53 - 1, 2 ** 53],
    ["both ends beyond exact integers", 2 ** 53, 2 ** 53 + 59_998],
    ["the end just before the start", 60_000, 59_999],
  ];
  const span = { name: "RangeError", message: /^rateReading must span whole milliseconds with fromMs <= toMs/ };
  for (const [name, fromMs, toMs] of spans) {
    const coveredMs = toMs - fromMs + 1;
    for (const honest of [minute(6, 0), minute(0, 0)]) {
      const eventsPerMinute = honest.events === 0 || coveredMs < 1 ? 0 : Math.ceil((honest.events * 60_000) / coveredMs);
      assert.throws(() => judge({ ...honest, fromMs, toMs, coveredMs, eventsPerMinute }), span, `${honest.kind}, ${name}`);
    }
  }

  // Silence holds nothing, so any figure beside it is a contradiction.
  const silence = { name: "RangeError", message: /^a no-events reading must report 0 events and 0 errors/ };
  for (const forged of [
    { events: 1 }, { errors: 1 }, { eventsPerMinute: 1 }, { errorRatioBps: 0 }, { errorRatioBps: undefined },
  ]) {
    assert.throws(() => judge({ ...minute(0, 0), ...forged }), silence, JSON.stringify(forged));
  }
});

test("a missing input, reading, budget or sample list is refused by its own name", () => {
  const good: SloHealthInput = { rateReading: minute(6, 0), latencySamplesMs: [1], latencyBudget: { p99Ms: 5 } };
  for (const missing of [undefined, null, 0, "healthy", () => good]) {
    const refuse = (input: unknown, message: string) => assert.throws(
      () => computeSloHealthSnapshot(input as SloHealthInput), { name: "TypeError", message }, `${String(missing)}: ${message}`);
    refuse(missing, "input must be an object");
    refuse({ ...good, rateReading: missing }, "rateReading must be a sliding-rate reading");
    refuse({ ...good, latencyBudget: missing }, "latencyBudget must be an object");
    refuse({ ...good, latencySamplesMs: missing }, "latencySamplesMs must be an array of milliseconds");
  }
});

test("a snapshot shares nothing with its input, in either direction", () => {
  const build = () => ({
    rateReading: { ...minute(10, 5) }, latencySamplesMs: [5, 1, 3], latencyBudget: { p50Ms: 2 }, maxErrorRatio: 0.1,
  });
  const input = build();
  const snapshot = computeSloHealthSnapshot(input);
  const before = structuredClone(snapshot);
  assert.equal(before.status, "degraded");
  // The caller reuses its objects for the next window.
  Object.assign(input.rateReading, minute(7, 0));
  input.latencySamplesMs.push(9_000);
  input.latencyBudget.p50Ms = 50;
  assert.deepEqual(snapshot, before);
  // A reader edits the snapshot it was given.
  const second = build();
  const edited = computeSloHealthSnapshot(second);
  Object.assign(edited.rate, minute(0, 0));
  Object.assign(edited.latencyBudget, { p50Ms: 1_000 });
  assert.deepEqual(second, build());
  assert.deepEqual(computeSloHealthSnapshot(second), before);
});
