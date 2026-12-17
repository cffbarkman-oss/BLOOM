import assert from "node:assert/strict";
import { test } from "node:test";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import {
  SLIDING_RATE_MAX_BUCKETS,
  SLIDING_RATE_MAX_EVENTS,
  createSlidingRateCounter,
  errorRatioBps,
  eventsPerMinute,
  type SlidingRateOutcome,
  type SlidingRateReading,
} from "../src/sliding-rate.js";

/** Deterministic 32-bit generator (mulberry32), so every run sees the same traffic. */
function generator(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
}

/** Exact ceil(a * m / d) in bigint: the reference the counter's rounding is checked against. */
function ceilOracle(a: number, m: number, d: number): number {
  const product = BigInt(a) * BigInt(m);
  const quotient = product / BigInt(d);
  return Number(quotient * BigInt(d) === product ? quotient : quotient + 1n);
}

/** Events, errors, first observed millisecond and observed span of a reading. */
function tally(reading: SlidingRateReading): [number, number, number, number] {
  return [reading.events, reading.errors, reading.fromMs, reading.coveredMs];
}

test("an empty window reports no events, a zero rate and an unavailable error ratio", () => {
  const counter = createSlidingRateCounter({ bucketMs: 1_000, bucketCount: 60, startMs: 5_000 });
  assert.deepEqual(counter.read(5_000), {
    kind: "no-events", fromMs: 5_000, toMs: 5_000, coveredMs: 1, partial: true,
    events: 0, errors: 0, eventsPerMinute: 0, errorRatioBps: null,
  });
  // A whole window observed with nothing in it is still "no-events", and its ratio stays null.
  assert.deepEqual(counter.read(70_000), {
    kind: "no-events", fromMs: 11_000, toMs: 70_000, coveredMs: 59_001, partial: false,
    events: 0, errors: 0, eventsPerMinute: 0, errorRatioBps: null,
  });
  // Successes alone measure 0 bps, a different answer from "unavailable".
  counter.record(70_000, "ok");
  assert.deepEqual(counter.read(70_000), {
    kind: "measured", fromMs: 11_000, toMs: 70_000, coveredMs: 59_001, partial: false,
    events: 1, errors: 0, eventsPerMinute: 2, errorRatioBps: 0,
  });
  // Bucket 70 leaves the window once the latest time reaches 130,000 = (70 + 60) * 1,000.
  assert.equal(counter.read(129_999).kind, "measured");
  const expired = counter.read(130_000);
  assert.equal(expired.kind, "no-events");
  assert.equal(expired.errorRatioBps, null);
  assert.equal(errorRatioBps(0, 0), null);
  assert.equal(eventsPerMinute(0, 1), 0);
});

test("steady traffic reads its exact rate in every bucket and while the window fills", () => {
  // One event every millisecond is 60,000 a minute at every read, partial windows included.
  const perMs = createSlidingRateCounter({ bucketMs: 100, bucketCount: 10, startMs: 0 });
  for (let t = 0; t < 3_000; t += 1) {
    perMs.record(t, t % 4 === 0 ? "error" : "ok");
    const reading = perMs.read(t);
    assert.equal(reading.kind, "measured", `t=${t}`);
    assert.equal(reading.events, reading.coveredMs, `t=${t}`);
    assert.equal(reading.eventsPerMinute, 60_000, `t=${t}`);
    assert.equal(reading.partial, t < 900, `t=${t}`);
    // Every fourth millisecond failed: count the multiples of 4 in fromMs..t.
    const errors = Math.floor(t / 4) - Math.ceil(reading.fromMs / 4) + 1;
    assert.equal(reading.errors, errors, `t=${t}`);
    assert.equal(reading.errorRatioBps, ceilOracle(errors, 10_000, reading.events), `t=${t}`);
  }
  // Ten requests a second, the first in each second failing, read at each bucket's last millisecond.
  const perSecond = createSlidingRateCounter({ bucketMs: 1_000, bucketCount: 60, startMs: 0 });
  let checked = 0;
  for (let t = 0; t < 180_000; t += 100) {
    perSecond.record(t, t % 1_000 === 0 ? "error" : "ok");
    if (t % 1_000 !== 900 || t < 59_900) continue;
    assert.deepEqual(perSecond.read(t + 99), {
      kind: "measured", fromMs: t + 100 - 60_000, toMs: t + 99, coveredMs: 60_000, partial: false,
      events: 600, errors: 60, eventsPerMinute: 600, errorRatioBps: 1_000,
    });
    checked += 1;
  }
  assert.equal(checked, 121);
});

test("bucket starts are included, bucket ends are not, and whole buckets expire on read and write", () => {
  const counter = createSlidingRateCounter({ bucketMs: 1_000, bucketCount: 3, startMs: 0 });
  counter.record(999, "error"); // last millisecond of bucket 0
  counter.record(1_000, "ok"); // first millisecond of bucket 1
  assert.deepEqual(tally(counter.read(2_999)), [2, 1, 0, 3_000]); // window [0, 3000)
  assert.deepEqual(tally(counter.read(3_000)), [1, 0, 1_000, 2_001]); // bucket 0 is out, 999 with it
  assert.deepEqual(tally(counter.read(3_999)), [1, 0, 1_000, 3_000]);
  const empty = counter.read(4_000);
  assert.deepEqual([empty.kind, ...tally(empty)], ["no-events", 0, 0, 2_000, 2_001]);

  // Writes expire too. Slot k % 3 holds bucket k; each write clears the slots it moves past.
  const writes = createSlidingRateCounter({ bucketMs: 1_000, bucketCount: 3, startMs: 0 });
  writes.record(3_500, "error"); // bucket 3, slot 0
  writes.record(5_000, "ok"); // bucket 5: two steps, clears slots 1 and 2 and keeps bucket 3
  assert.deepEqual(tally(writes.read(5_000)), [2, 1, 3_000, 2_001]);
  writes.record(6_000, "ok"); // bucket 6 reuses slot 0 and clears bucket 3 first
  assert.deepEqual(tally(writes.read(6_000)), [2, 0, 4_000, 2_001]);
  writes.record(9_000, "error"); // exactly one window ahead: every bucket goes
  assert.deepEqual(tally(writes.read(9_000)), [1, 1, 7_000, 2_001]);
  writes.record(15_500, "ok"); // two windows ahead
  assert.deepEqual(tally(writes.read(15_500)), [1, 0, 13_000, 2_501]);

  // A start inside a bucket: only the observed part of that bucket counts towards the span.
  const offset = createSlidingRateCounter({ bucketMs: 1_000, bucketCount: 2, startMs: 1_500 });
  offset.record(1_500, "ok");
  const first = offset.read(2_999);
  assert.deepEqual([first.partial, ...tally(first)], [true, 1, 0, 1_500, 1_500]);
  const full = offset.read(3_000);
  assert.deepEqual([full.partial, ...tally(full)], [false, 0, 0, 2_000, 1_001]);
});

test("error ratio in basis points is exact, rounds up and never hides an error", () => {
  const expected: Array<[errors: number, events: number, bps: number]> = [
    [0, 5, 0], [1, 8, 1_250], [1, 3, 3_334], [2, 3, 6_667], [3, 7, 4_286], [5, 5, 10_000],
    [1, 10_000, 1], [1, 10_001, 1], [7, 70_000, 1], [1, 1_000_000, 1], [999_999, 1_000_000, 10_000],
  ];
  for (const [errors, events, bps] of expected) {
    assert.equal(errorRatioBps(errors, events), bps, `${errors}/${events}`);
  }
  const counter = createSlidingRateCounter({ bucketMs: 10, bucketCount: 6, startMs: 0 });
  const outcomes: SlidingRateOutcome[] = ["ok", "error", "ok", "ok", "error", "ok", "error"];
  outcomes.forEach((outcome, i) => counter.record(i * 7, outcome));
  assert.deepEqual(counter.read(42), {
    kind: "measured", fromMs: 0, toMs: 42, coveredMs: 43, partial: true,
    events: 7, errors: 3, eventsPerMinute: 9_768, errorRatioBps: 4_286,
  });
  assert.equal(9_768, ceilOracle(7, 60_000, 43));
});

test("time more than one bucket back is refused and leaves the counter unchanged", () => {
  const counter = createSlidingRateCounter({ bucketMs: 1_000, bucketCount: 10, startMs: 2_000 });
  counter.record(5_000, "ok");
  counter.record(4_000, "error"); // exactly one bucket width back: counted, in bucket 4
  const before = counter.read(5_000);
  assert.deepEqual([before.events, before.errors, before.toMs], [2, 1, 5_000]);
  assert.throws(() => counter.record(3_999, "error"),
    /atMs 3999 is more than one bucket \(1000 ms\) before the latest time 5000/);
  assert.throws(() => counter.read(3_999), /more than one bucket/);
  assert.throws(() => counter.record(1_999, "ok"), /atMs 1999 is before the counter's startMs 2000/);
  assert.throws(() => counter.read(0), /before the counter's startMs/);
  // A read up to one bucket back reports the window up to the latest time, which it does not move.
  assert.deepEqual(counter.read(4_000), before);
  assert.deepEqual(counter.read(5_000), before);
  // A late event lands in its own, previous bucket and leaves the window along with it.
  counter.record(4_999, "error");
  assert.deepEqual(tally(counter.read(13_999)), [3, 2, 4_000, 10_000]);
  assert.deepEqual(tally(counter.read(14_000)), [1, 0, 5_000, 9_001]);
  // The allowance is measured from the latest time, which reads move forward as well.
  assert.throws(() => counter.record(12_999, "ok"), /before the latest time 14000/);
  counter.record(13_000, "ok");
  assert.deepEqual(tally(counter.read(14_000)), [2, 0, 5_000, 9_001]);
});

test("memory stays fixed over a million records", () => {
  setFlagsFromString("--expose-gc");
  const collect = runInNewContext("gc") as () => void;
  const heapAfterCollection = (): number => {
    collect();
    collect();
    return process.memoryUsage().heapUsed;
  };
  const counter = createSlidingRateCounter({ bucketMs: 1_000, bucketCount: 60, startMs: 0 });
  // Record i at 7 * i ms, every 13th failing, with a read after every thousandth record.
  const traffic = (from: number, to: number): void => {
    for (let i = from; i < to; i += 1) {
      counter.record(i * 7, i % 13 === 0 ? "error" : "ok");
      if (i % 1_000 === 999) counter.read(i * 7);
    }
  };
  traffic(0, 100_000); // warm-up, so compiled code and inline caches exist before the baseline
  const before = heapAfterCollection();
  traffic(100_000, 1_100_000);
  const grown = heapAfterCollection() - before;
  assert.ok(grown < 256 * 1024, `heap grew by ${grown} bytes over a million records`);

  // The counter still counts exactly: the last 60 one-second buckets, observed in full.
  const reading = counter.read(7_700_000);
  let events = 0;
  let errors = 0;
  for (let i = Math.ceil(7_641_000 / 7); i < 1_100_000; i += 1) {
    events += 1;
    if (i % 13 === 0) errors += 1;
  }
  assert.deepEqual(reading, {
    kind: "measured", fromMs: 7_641_000, toMs: 7_700_000, coveredMs: 59_001, partial: false,
    events, errors, eventsPerMinute: ceilOracle(events, 60_000, 59_001), errorRatioBps: ceilOracle(errors, 10_000, events),
  });
  assert.equal(events, 8_428);

  // The same measurement does see retained data: one number kept per record is megabytes.
  const base = heapAfterCollection();
  const kept: number[] = [];
  for (let i = 0; i < 1_000_000; i += 1) kept.push(i * 7);
  assert.ok(heapAfterCollection() - base > 4 * 1024 * 1024, "the heap probe detects per-record growth");
  assert.equal(kept.length, 1_000_000);
});

test("bad options, times and outcomes throw without counting anything", () => {
  const options = { bucketMs: 1_000, bucketCount: 60, startMs: 0 };
  for (const bucketMs of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) {
    assert.throws(() => createSlidingRateCounter({ ...options, bucketMs }),
      /bucketMs must be a positive safe integer/, String(bucketMs));
  }
  for (const bucketCount of [0, 1, 2.5, SLIDING_RATE_MAX_BUCKETS + 1, Number.NaN]) {
    assert.throws(() => createSlidingRateCounter({ ...options, bucketCount }),
      /bucketCount must be a whole number from 2 to 65536/, String(bucketCount));
  }
  assert.throws(() => createSlidingRateCounter({ bucketMs: 2 ** 40, bucketCount: 2 ** 14, startMs: 0 }),
    /the window \(bucketMs \* bucketCount\) must be a safe integer number of milliseconds/);
  for (const startMs of [-1, 0.5, Number.NaN, 2 ** 53, "0", null, undefined]) {
    assert.throws(() => createSlidingRateCounter({ ...options, startMs: startMs as unknown as number }),
      /startMs must be a nonnegative safe integer of milliseconds/, String(startMs));
  }
  // The extremes that are allowed.
  assert.equal(createSlidingRateCounter({ bucketMs: 1, bucketCount: 2, startMs: 0 }).read(0).coveredMs, 1);
  const last = createSlidingRateCounter({
    bucketMs: 1, bucketCount: SLIDING_RATE_MAX_BUCKETS, startMs: Number.MAX_SAFE_INTEGER,
  });
  last.record(Number.MAX_SAFE_INTEGER, "error");
  assert.deepEqual(tally(last.read(Number.MAX_SAFE_INTEGER)), [1, 1, Number.MAX_SAFE_INTEGER, 1]);
  assert.ok(Object.is(createSlidingRateCounter({ ...options, startMs: -0 }).read(-0).fromMs, 0), "-0 is reported as 0");

  const counter = createSlidingRateCounter(options);
  counter.record(10, "error");
  const before = counter.read(10);
  for (const at of [-1, 10.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, "20", null, undefined, 20n]) {
    assert.throws(() => counter.record(at as unknown as number, "ok"), /atMs must be a nonnegative safe integer/, String(at));
    assert.throws(() => counter.read(at as unknown as number), /atMs must be a nonnegative safe integer/, String(at));
  }
  for (const outcome of ["OK", "fail", "", null, undefined, 1, true]) {
    assert.throws(() => counter.record(20, outcome as unknown as SlidingRateOutcome),
      /outcome must be "ok" or "error"/, String(outcome));
  }
  // A refused outcome must not move time either: 20 would otherwise be the latest time.
  assert.deepEqual(counter.read(10), before);

  for (const [events, coveredMs] of [[-1, 1], [1.5, 1], [SLIDING_RATE_MAX_EVENTS + 1, 1], [Number.NaN, 1]]) {
    assert.throws(() => eventsPerMinute(events, coveredMs), /events must be a whole number from 0 to 150119987579/);
  }
  for (const coveredMs of [0, -1, 1.5, Number.NaN, 2 ** 53]) {
    assert.throws(() => eventsPerMinute(1, coveredMs), /coveredMs must be a positive safe integer/, String(coveredMs));
  }
  for (const [errors, events] of [[2, 1], [-1, 5], [0.5, 5], [1, 0]]) {
    assert.throws(() => errorRatioBps(errors, events), /errors must be a whole number from 0 to events/, `${errors}/${events}`);
  }
  assert.throws(() => errorRatioBps(0, SLIDING_RATE_MAX_EVENTS + 1), /events must be a whole number/);
});

test("rates and ratios match a bigint oracle up to the cap and decide whole-number limits exactly", () => {
  assert.equal(SLIDING_RATE_MAX_EVENTS, Number((2n ** 53n - 1n) / 60_000n));
  assert.equal(eventsPerMinute(SLIDING_RATE_MAX_EVENTS, 1), 9_007_199_254_740_000);
  assert.equal(eventsPerMinute(SLIDING_RATE_MAX_EVENTS, 59_999), ceilOracle(SLIDING_RATE_MAX_EVENTS, 60_000, 59_999));
  assert.equal(errorRatioBps(SLIDING_RATE_MAX_EVENTS - 1, SLIDING_RATE_MAX_EVENTS), 10_000);
  assert.equal(errorRatioBps(1, SLIDING_RATE_MAX_EVENTS), 1);
  assert.equal(errorRatioBps(SLIDING_RATE_MAX_EVENTS, SLIDING_RATE_MAX_EVENTS), 10_000);

  const next = generator(0x5eed);
  // Values spread over every magnitude up to the cap, with exact multiples mixed in.
  const spread = (limit: number): number => {
    const bits = next() % 38;
    const value = Math.floor((next() * 2 ** 21 + (next() >>> 11)) / 2 ** (53 - bits));
    return Math.min(limit, value);
  };
  for (let i = 0; i < 20_000; i += 1) {
    const coveredMs = 1 + spread(2 ** 37);
    const events = i % 5 === 0
      ? Math.min(SLIDING_RATE_MAX_EVENTS, coveredMs * (next() % 1_000))
      : spread(SLIDING_RATE_MAX_EVENTS);
    const rate = eventsPerMinute(events, coveredMs);
    assert.equal(rate, ceilOracle(events, 60_000, coveredMs), `${events} in ${coveredMs} ms`);
    const errors = i % 7 === 0 ? events : events === 0 ? 0 : next() % 3 === 0 ? Math.floor(events / 2) : spread(events);
    const ratio = errorRatioBps(errors, events);
    assert.equal(ratio, events === 0 ? null : ceilOracle(errors, 10_000, events), `${errors}/${events}`);
    // A whole-number limit compared with the rounded value decides as it would on the exact value.
    for (const limit of [rate - 1, rate]) {
      const exactAtMost = BigInt(events) * 60_000n <= BigInt(limit) * BigInt(coveredMs);
      assert.equal(rate <= limit, exactAtMost);
      assert.equal(rate > limit, !exactAtMost);
    }
    if (ratio !== null) {
      for (const limit of [ratio - 1, ratio]) {
        assert.equal(ratio <= limit, BigInt(errors) * 10_000n <= BigInt(limit) * BigInt(events));
      }
    }
  }
});

test("random traffic matches a model that keeps every event", () => {
  for (const [bucketMs, bucketCount, startMs] of [[1, 2, 0], [7, 3, 5], [250, 4, 1_000], [1_000, 60, 123_456]] as const) {
    const counter = createSlidingRateCounter({ bucketMs, bucketCount, startMs });
    const kept: Array<{ at: number; error: boolean }> = [];
    let latest: number = startMs;
    const model = (): SlidingRateReading => {
      const windowStartMs = (Math.floor(latest / bucketMs) - bucketCount + 1) * bucketMs;
      const fromMs = Math.max(startMs, windowStartMs);
      const coveredMs = latest - fromMs + 1;
      const inside = kept.filter(event => event.at >= windowStartMs);
      const events = inside.length;
      const errors = inside.filter(event => event.error).length;
      const span = { fromMs, toMs: latest, coveredMs, partial: startMs > windowStartMs };
      return events === 0
        ? { kind: "no-events", ...span, events: 0, errors: 0, eventsPerMinute: 0, errorRatioBps: null }
        : {
          kind: "measured", ...span, events, errors,
          eventsPerMinute: ceilOracle(events, 60_000, coveredMs), errorRatioBps: ceilOracle(errors, 10_000, events),
        };
    };
    const next = generator(bucketMs * 7_919 + bucketCount);
    let reads = 0;
    let refusals = 0;
    for (let step = 0; step < 6_000; step += 1) {
      const roll = next() % 100;
      const at =
        roll < 55 ? latest + (next() % (2 * bucketMs))
        : roll < 75 ? Math.max(startMs, latest - (next() % (bucketMs + 1)))
        : roll < 80 ? latest + (next() % (3 * bucketCount * bucketMs))
        : roll < 88 ? latest - bucketMs - 1 - (next() % 50)
        : latest + (next() % 3);
      const refusal = at < 0 ? /nonnegative safe integer/
        : at < startMs ? /before the counter's startMs/
        : at < latest - bucketMs ? /more than one bucket/
        : null;
      const isRead = next() % 3 === 0;
      const error = next() % 4 === 0;
      if (refusal !== null) {
        assert.throws(() => (isRead ? counter.read(at) : counter.record(at, error ? "error" : "ok")), refusal);
        refusals += 1;
        continue;
      }
      latest = Math.max(latest, at);
      if (isRead) {
        assert.deepEqual(counter.read(at), model(), `step ${step}, read at ${at}`);
        reads += 1;
      } else {
        counter.record(at, error ? "error" : "ok");
        kept.push({ at, error });
      }
    }
    assert.deepEqual(counter.read(latest), model());
    assert.ok(reads > 1_500 && refusals > 300, `${reads} reads and ${refusals} refusals`);
  }
});
