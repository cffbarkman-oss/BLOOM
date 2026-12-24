import assert from "node:assert/strict";
import { test } from "node:test";
import {
  LATENCY_OPERATIONS,
  LATENCY_OUTCOMES,
  createOperationLatency,
  type LatencyOperation,
  type LatencyOutcome,
  type OperationLatency,
} from "../src/index.js";

// Synthetic, offline and deterministic: every duration here is invented and every clock is fake.
// Clock readings are multiples of 1/8 ms, which doubles hold exactly.

const TRACKED = 1_024;
const REFUSED_LINE = "bark_operation_duration_refused_total";

/** A registry on a millisecond clock that only the test moves. */
function fake(startMs = 1_024.5) {
  const clock = { ms: startMs, reads: 0 };
  const latency = createOperationLatency(() => {
    clock.reads += 1;
    return clock.ms;
  });
  const time = (operation: LatencyOperation, outcome: LatencyOutcome, elapsedMs: number) => {
    const stop = latency.start(operation);
    clock.ms += elapsedMs;
    stop(outcome);
  };
  return { clock, latency, time };
}

/** Every sample line of the exposition, without the comment lines. */
function sampleLines(latency: OperationLatency): string[] {
  return latency.exposition().split("\n").filter(line => line !== "" && !line.startsWith("#"));
}

/** Deterministic 32-bit generator (mulberry32), so every run opens and stops the same timers. */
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

test("an unknown outcome appears only in its own series, never as an error", () => {
  for (const operation of LATENCY_OPERATIONS) {
    const { latency, time } = fake();
    time(operation, "unknown", 45_000);
    assert.equal(latency.summary(operation, "ok"), null);
    assert.equal(latency.summary(operation, "error"), null);
    assert.equal(latency.summary(operation, "unknown")?.count, 1);
    assert.equal(latency.summary(operation, "unknown")?.maxUs, 45_000_000);
    const lines = sampleLines(latency);
    assert.equal(lines.pop(), `${REFUSED_LINE} 0`);
    assert.equal(lines.length, 21);
    for (const line of lines) assert.ok(line.includes(`{operation="${operation}",outcome="unknown"`), line);
  }
});

test("ok, error and unknown samples of one operation never mix", () => {
  const { latency, time } = fake();
  time("confirm", "ok", 1);
  time("confirm", "error", 2);
  time("confirm", "unknown", 90_000);
  const only = (us: number) => ({ count: 1, minUs: us, p50Us: us, p95Us: us, p99Us: us, maxUs: us });
  assert.deepEqual(latency.summary("confirm", "ok"), only(1_000));
  assert.deepEqual(latency.summary("confirm", "error"), only(2_000));
  assert.deepEqual(latency.summary("confirm", "unknown"), only(90_000_000));
});

test("60 s and 120 s fill their own buckets and anything slower only the open one", () => {
  // The last four cumulative counts: up to 30 s, 60 s, 120 s, and everything.
  const cases: Array<[number, number[]]> = [
    [30_000, [1, 1, 1, 1]],
    [30_000.125, [0, 1, 1, 1]],
    [60_000, [0, 1, 1, 1]],
    [60_000.125, [0, 0, 1, 1]],
    [120_000, [0, 0, 1, 1]],
    [120_001, [0, 0, 0, 1]],
  ];
  for (const [elapsedMs, counts] of cases) {
    const { latency, time } = fake();
    time("confirm", "unknown", elapsedMs);
    const buckets = sampleLines(latency).filter(line => line.includes("_bucket{"));
    assert.equal(buckets.length, 19);
    assert.deepEqual(buckets.slice(-4), ["30", "60", "120", "+Inf"].map((le, i) =>
      `bark_operation_duration_seconds_bucket{operation="confirm",outcome="unknown",le="${le}"} ${counts[i]}`), `${elapsedMs} ms`);
    for (const line of buckets.slice(0, -4)) assert.ok(line.endsWith(" 0"), line);
  }
});

test("three overlapping timers stopped in every order match a simple list", () => {
  const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  for (const order of orders) {
    const { clock, latency } = fake();
    const model: Array<{ id: number; at: number }> = [];
    const check = () => assert.deepEqual(latency.inFlight("rpc-read"),
      { open: model.length, oldestMs: model.length === 0 ? null : clock.ms - model[0]!.at }, `order ${order.join()}`);
    check();
    const stops = [0, 1, 2].map(id => {
      model.push({ id, at: clock.ms });
      const stop = latency.start("rpc-read");
      check();
      clock.ms += 10 ** id;
      check();
      return stop;
    });
    for (const id of order) {
      stops[id]!("ok");
      model.splice(model.findIndex(timer => timer.id === id), 1);
      check();
      clock.ms += 0.125;
      check();
    }
    // The emptied list works again, from the new timer's own start.
    model.push({ id: 3, at: clock.ms });
    latency.start("rpc-read");
    clock.ms += 7;
    check();
    assert.equal(latency.summary("rpc-read", "ok")?.count, 3);
  }
});

test("a long random run of starts and stops matches a simple list per operation", () => {
  const next = generator(53);
  const { clock, latency } = fake();
  const model: Array<{ operation: LatencyOperation; at: number; stop: (outcome: LatencyOutcome) => void }> = [];
  let mostOpen = 0;
  for (let step = 0; step < 4_000; step += 1) {
    clock.ms += (next() % 64) / 8;
    // Starts lead for the first half and stops for the second, so lists both grow and drain.
    if (next() % 5 < (step < 2_000 ? 3 : 2)) {
      const operation = LATENCY_OPERATIONS[next() % 3]!;
      model.push({ operation, at: clock.ms, stop: latency.start(operation) });
    } else if (model.length > 0) {
      model.splice(next() % model.length, 1)[0]!.stop(LATENCY_OUTCOMES[next() % 3]!);
    }
    mostOpen = Math.max(mostOpen, model.length);
    for (const operation of LATENCY_OPERATIONS) {
      const own = model.filter(timer => timer.operation === operation);
      assert.deepEqual(latency.inFlight(operation),
        { open: own.length, oldestMs: own.length === 0 ? null : clock.ms - own[0]!.at }, `step ${step} ${operation}`);
    }
  }
  assert.ok(mostOpen > 100, `only ${mostOpen} timers were ever open together`);
});

test("a second stop closes no other timer", () => {
  const { clock, latency } = fake();
  const first = latency.start("submit");
  clock.ms += 1;
  latency.start("submit");
  clock.ms += 1;
  first("unknown");
  const before = latency.exposition();
  assert.deepEqual(latency.inFlight("submit"), { open: 1, oldestMs: 1 });
  first("unknown");
  first("ok");
  first("mint" as LatencyOutcome);
  assert.deepEqual(latency.inFlight("submit"), { open: 1, oldestMs: 1 });
  assert.equal(latency.exposition(), before);
});

test("a stop whose sample is refused still closes the timer", () => {
  const refusals: Array<[string, number, string]> = [
    ["backwards clock", 5, "ok"],
    ["NaN clock", Number.NaN, "ok"],
    ["infinite clock", Number.POSITIVE_INFINITY, "ok"],
    ["unlisted outcome", 20, "timeout"],
  ];
  for (const [name, stopMs, outcome] of refusals) {
    const { clock, latency } = fake(10);
    const stop = latency.start("submit");
    assert.deepEqual(latency.inFlight("submit"), { open: 1, oldestMs: 0 }, name);
    clock.ms = stopMs;
    stop(outcome as LatencyOutcome);
    assert.deepEqual(latency.inFlight("submit"), { open: 0, oldestMs: null }, name);
    assert.deepEqual(sampleLines(latency), [`${REFUSED_LINE} 1`], name);
    // The next timer is unaffected.
    clock.ms = 30;
    latency.start("submit");
    clock.ms = 34;
    assert.deepEqual(latency.inFlight("submit"), { open: 1, oldestMs: 4 }, name);
  }
});

test("at most 1,024 timers are tracked per operation and the rest are only counted", () => {
  const { clock, latency } = fake(0);
  const stops: Array<(outcome: LatencyOutcome) => void> = [];
  for (let i = 0; i < 1_500; i += 1) {
    clock.ms = i;
    stops.push(latency.start("source-fetch"));
  }
  clock.ms = 2_000;
  assert.deepEqual(latency.inFlight("source-fetch"), { open: 1_500, oldestMs: 2_000 });
  // The limit is per operation: a full list elsewhere does not keep this timer from being tracked too.
  latency.start("decode");
  clock.ms = 2_001;
  assert.deepEqual(latency.inFlight("decode"), { open: 1, oldestMs: 1 });

  // Stopping an untracked timer lowers only the count.
  stops[1_499]!("ok");
  assert.deepEqual(latency.inFlight("source-fetch"), { open: 1_499, oldestMs: 2_001 });
  for (let i = 0; i < TRACKED - 1; i += 1) stops[i]!("ok");
  assert.deepEqual(latency.inFlight("source-fetch"), { open: 476, oldestMs: 2_001 - 1_023 });
  stops[TRACKED - 1]!("ok");
  assert.deepEqual(latency.inFlight("source-fetch"), { open: 475, oldestMs: null });
  assert.equal(latency.summary("source-fetch", "ok")?.count, 1_025);
});

test("1,500 open timers leave 476 of unknown age once the tracked ones stop", () => {
  const { clock, latency } = fake();
  const stops = Array.from({ length: 1_500 }, () => latency.start("confirm"));
  clock.ms += 3;
  assert.deepEqual(latency.inFlight("confirm"), { open: 1_500, oldestMs: 3 });
  for (const stop of stops.slice(0, TRACKED)) stop("unknown");
  assert.deepEqual(latency.inFlight("confirm"), { open: 476, oldestMs: null });
});

test("a new timer never passes for the oldest while an older one is open but untracked", () => {
  const { clock, latency } = fake();
  const stops = Array.from({ length: TRACKED + 1 }, () => latency.start("confirm"));
  const untracked = stops.pop()!;
  for (const stop of stops) stop("ok");
  assert.deepEqual(latency.inFlight("confirm"), { open: 1, oldestMs: null });
  clock.ms += 60_000;
  const late = latency.start("confirm");
  // The oldest timer has been open for a minute. Its start was not kept, so its age is unknown.
  assert.deepEqual(latency.inFlight("confirm"), { open: 2, oldestMs: null });
  untracked("ok");
  assert.deepEqual(latency.inFlight("confirm"), { open: 1, oldestMs: null });
  late("ok");
  assert.deepEqual(latency.inFlight("confirm"), { open: 0, oldestMs: null });
  // Nothing untracked is left, so ages are known again.
  latency.start("confirm");
  clock.ms += 2;
  assert.deepEqual(latency.inFlight("confirm"), { open: 1, oldestMs: 2 });
});

test("a broken clock gives an unknown age and never throws", () => {
  const throwing = () => { throw new Error("synthetic clock failure"); };
  const broken: Array<[string, () => unknown]> = [
    ["throws", throwing],
    ["NaN", () => Number.NaN],
    ["positive infinity", () => Number.POSITIVE_INFINITY],
    ["negative infinity", () => Number.NEGATIVE_INFINITY],
    ["bigint", () => 5n],
    ["undefined", () => undefined],
    ["numeric string", () => "5"],
  ];
  const unknownAge = { open: 1, oldestMs: null };
  for (const [name, clock] of broken) {
    const always = createOperationLatency(clock as () => number);
    always.start("quote");
    assert.deepEqual(always.inFlight("quote"), unknownAge, name);

    // Broken only while the age is read: it is known again afterwards.
    let read: () => unknown = () => 8;
    const reading = createOperationLatency(() => read() as number);
    reading.start("quote");
    read = clock;
    assert.deepEqual(reading.inFlight("quote"), unknownAge, name);
    read = () => 11;
    assert.deepEqual(reading.inFlight("quote"), { open: 1, oldestMs: 3 }, name);

    // Broken only at the start: a good clock later cannot recover that age.
    read = clock;
    const starting = createOperationLatency(() => read() as number);
    starting.start("quote");
    read = () => 11;
    assert.deepEqual(starting.inFlight("quote"), unknownAge, name);
  }
  // Two finite readings whose difference overflows.
  const { clock, latency } = fake(-Number.MAX_VALUE);
  latency.start("quote");
  clock.ms = Number.MAX_VALUE;
  assert.deepEqual(latency.inFlight("quote"), unknownAge);
});

test("a clock that ran backwards gives an unknown age, never 0 or less", () => {
  const { clock, latency } = fake(100);
  const spanning = latency.start("simulate");
  clock.ms = 99.875;
  assert.deepEqual(latency.inFlight("simulate"), { open: 1, oldestMs: null });
  // Level with the start again: the difference is 0, but the time that passed is unknown.
  clock.ms = 100;
  assert.deepEqual(latency.inFlight("simulate"), { open: 1, oldestMs: null });
  // A timer started after the step has a known age, once the older one has stopped.
  const later = latency.start("simulate");
  clock.ms = 105;
  assert.deepEqual(latency.inFlight("simulate"), { open: 2, oldestMs: null });
  spanning("unknown");
  assert.deepEqual(latency.inFlight("simulate"), { open: 1, oldestMs: 5 });
  later("ok");
  assert.deepEqual(latency.inFlight("simulate"), { open: 0, oldestMs: null });
});

test("a step back first seen by another operation also makes the age unknown", () => {
  const { clock, latency } = fake(100);
  latency.start("simulate");
  clock.ms = 40;
  latency.start("quote");
  clock.ms = 100;
  assert.deepEqual(latency.inFlight("simulate"), { open: 1, oldestMs: null });
  assert.deepEqual(latency.inFlight("quote"), { open: 1, oldestMs: 60 });
});

test("start, stop and an age each read the clock once", () => {
  const { clock, latency } = fake();
  assert.deepEqual(latency.inFlight("decode"), { open: 0, oldestMs: null });
  assert.equal(clock.reads, 0);
  const stop = latency.start("decode");
  assert.equal(clock.reads, 1);
  latency.inFlight("decode");
  assert.equal(clock.reads, 2);
  stop("ok");
  assert.equal(clock.reads, 3);
  stop("ok");
  assert.equal(clock.reads, 3);
  // Beyond the limit too, where a start is only counted.
  const stops = Array.from({ length: TRACKED + 1 }, () => latency.start("decode"));
  assert.equal(clock.reads, 3 + TRACKED + 1);
  stops[TRACKED]!("ok");
  assert.equal(clock.reads, 3 + TRACKED + 2);
});

test("timers that never stop leave the exposition unchanged", () => {
  const { clock, latency, time } = fake();
  time("confirm", "ok", 2);
  time("submit", "unknown", 70_000);
  const before = latency.exposition();
  for (const operation of LATENCY_OPERATIONS) {
    for (let i = 0; i <= TRACKED; i += 1) latency.start(operation);
  }
  clock.ms += 600_000;
  for (const operation of LATENCY_OPERATIONS) {
    assert.deepEqual(latency.inFlight(operation), { open: TRACKED + 1, oldestMs: 600_000 });
  }
  assert.equal(latency.exposition(), before);
});

test("an unlisted operation has no in-flight view and is not tracked", () => {
  const unlisted: unknown[] = ["", "Submit", "submit ", "ok", "__proto__", "constructor", undefined, null, 0, ["submit"],
    { toString: () => "submit" }, Symbol("submit")];
  const { latency } = fake();
  for (const value of unlisted) {
    const stop = latency.start(value as LatencyOperation);
    assert.equal(latency.inFlight(value as LatencyOperation), null, String(value));
    for (const operation of LATENCY_OPERATIONS) {
      assert.deepEqual(latency.inFlight(operation), { open: 0, oldestMs: null }, String(value));
    }
    stop("ok");
    assert.deepEqual(latency.inFlight("submit"), { open: 0, oldestMs: null }, String(value));
  }
  assert.deepEqual(sampleLines(latency), [`${REFUSED_LINE} ${unlisted.length}`]);
});

test("registries are independent and an in-flight view is a copy", () => {
  const a = fake();
  const b = fake();
  a.latency.start("quote");
  a.clock.ms += 6;
  assert.deepEqual(b.latency.inFlight("quote"), { open: 0, oldestMs: null });
  const view = a.latency.inFlight("quote");
  assert.ok(view !== null);
  view.open = 99;
  view.oldestMs = 0;
  assert.deepEqual(a.latency.inFlight("quote"), { open: 1, oldestMs: 6 });
});
