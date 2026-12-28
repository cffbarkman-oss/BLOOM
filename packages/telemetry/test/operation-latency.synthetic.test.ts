import assert from "node:assert/strict";
import { test } from "node:test";
import {
  LATENCY_HISTOGRAM_EXACT_BELOW_US,
  LATENCY_HISTOGRAM_RELATIVE_ERROR,
  LATENCY_OPERATIONS,
  LATENCY_OUTCOMES,
  createOperationLatency,
  percentile,
  type LatencyOperation,
  type LatencyOutcome,
  type OperationLatency,
} from "../src/index.js";

// Synthetic, offline and deterministic: every duration here is invented and every clock is fake.
// Clock readings are multiples of 1/8 ms, which doubles hold exactly, unless a test says otherwise.

const BOUNDS_US = [250, 500, 1_000, 2_500, 5_000, 10_000, 25_000, 50_000, 100_000, 250_000,
  500_000, 1_000_000, 2_500_000, 5_000_000, 10_000_000, 30_000_000, 60_000_000, 120_000_000];
const REFUSED_LINE = "bark_operation_duration_refused_total";

/** What a registry without any sample prints, for a given number of refusals. */
function onlyRefused(count: number): string {
  return [
    "# HELP bark_operation_duration_seconds Duration of a named operation in seconds.",
    "# TYPE bark_operation_duration_seconds histogram",
    `# HELP ${REFUSED_LINE} Samples refused for an invalid clock or label.`,
    `# TYPE ${REFUSED_LINE} counter`,
    `${REFUSED_LINE} ${count}`,
    "",
  ].join("\n");
}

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

/** Every sample line of the exposition, as metric{labels} and value. */
function sampleLines(latency: OperationLatency): Array<[string, string]> {
  return latency.exposition().split("\n").filter(line => line !== "" && !line.startsWith("#"))
    .map(line => [line.slice(0, line.lastIndexOf(" ")), line.slice(line.lastIndexOf(" ") + 1)]);
}

/** Deterministic 32-bit generator (mulberry32), so every run times the same work. */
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

test("the label vocabulary is fixed and frozen", () => {
  assert.deepEqual([...LATENCY_OPERATIONS],
    ["source-fetch", "decode", "store-append", "rpc-read", "quote", "simulate", "submit", "confirm"]);
  assert.deepEqual([...LATENCY_OUTCOMES], ["ok", "error", "unknown"]);
  assert.throws(() => (LATENCY_OPERATIONS as unknown as string[]).push("mint"), TypeError);
  assert.throws(() => (LATENCY_OUTCOMES as unknown as string[]).push("timeout"), TypeError);
});

test("p50, p95 and p99 stay within the histogram's stated bound of the raw samples", () => {
  const next = generator(87);
  for (const size of [1, 2, 19, 100, 101, 1_000]) {
    const { latency, time } = fake();
    const raw: number[] = [];
    for (let i = 0; i < size; i += 1) {
      // Steps of 1/8 ms, from 0 us up to about 65 s, spread evenly by magnitude.
      const eighths = next() % 2 ** (1 + (next() % 19));
      raw.push(eighths * 125);
      time("rpc-read", "ok", eighths / 8);
    }
    const summary = latency.summary("rpc-read", "ok");
    assert.ok(summary !== null);
    assert.equal(summary.count, size);
    assert.equal(summary.minUs, Math.min(...raw));
    assert.equal(summary.maxUs, Math.max(...raw));
    for (const [p, reported] of [[50, summary.p50Us], [95, summary.p95Us], [99, summary.p99Us]] as const) {
      const exact = percentile(raw, p);
      assert.ok(reported >= exact, `p${p} of ${size} understates ${exact} as ${reported}`);
      assert.ok(reported - exact <= exact * LATENCY_HISTOGRAM_RELATIVE_ERROR, `p${p} of ${size}: ${reported} for ${exact}`);
      if (exact < LATENCY_HISTOGRAM_EXACT_BELOW_US) assert.equal(reported, exact);
    }
  }
});

test("hand-worked percentiles of one hundred timings", () => {
  const { latency, time } = fake();
  // Ranks 1-94 are 125 us, ranks 95-98 are 250 us, and ranks 99-100 are 8 s and 16 s.
  for (let i = 0; i < 94; i += 1) time("submit", "ok", 0.125);
  for (let i = 0; i < 4; i += 1) time("submit", "ok", 0.25);
  time("submit", "ok", 16_000);
  time("submit", "ok", 8_000);
  // 8,000,000 us lies in [2^22, 2^23), whose buckets are 2^15 wide: 244 * 32,768 = 7,995,392 up to 8,028,159.
  assert.deepEqual(latency.summary("submit", "ok"),
    { count: 100, minUs: 125, p50Us: 125, p95Us: 250, p99Us: 8_028_159, maxUs: 16_000_000 });
});

test("exposition prints exact cumulative buckets, sum and count", () => {
  const { latency, time } = fake();
  assert.equal(latency.exposition(), onlyRefused(0));
  // 0 us, both sides of the first bound, the last bound itself, and one step past it.
  for (const elapsedMs of [0, 0.25, 0.375, 30_000, 30_000.125]) time("quote", "ok", elapsedMs);
  time("quote", "error", 1.5);
  const ok = 'operation="quote",outcome="ok"';
  const error = 'operation="quote",outcome="error"';
  const les = ["0.00025", "0.0005", "0.001", "0.0025", "0.005", "0.01", "0.025", "0.05", "0.1", "0.25", "0.5", "1", "2.5", "5", "10", "30", "60", "120"];
  const okBins = [2, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 4, 5, 5];
  const errorBins = [0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1];
  assert.equal(latency.exposition(), [
    "# HELP bark_operation_duration_seconds Duration of a named operation in seconds.",
    "# TYPE bark_operation_duration_seconds histogram",
    ...les.map((le, i) => `bark_operation_duration_seconds_bucket{${ok},le="${le}"} ${okBins[i]}`),
    `bark_operation_duration_seconds_bucket{${ok},le="+Inf"} 5`,
    `bark_operation_duration_seconds_sum{${ok}} 60.00075`,
    `bark_operation_duration_seconds_count{${ok}} 5`,
    ...les.map((le, i) => `bark_operation_duration_seconds_bucket{${error},le="${le}"} ${errorBins[i]}`),
    `bark_operation_duration_seconds_bucket{${error},le="+Inf"} 1`,
    `bark_operation_duration_seconds_sum{${error}} 0.0015`,
    `bark_operation_duration_seconds_count{${error}} 1`,
    "# HELP bark_operation_duration_refused_total Samples refused for an invalid clock or label.",
    "# TYPE bark_operation_duration_refused_total counter",
    "bark_operation_duration_refused_total 0",
    "",
  ].join("\n"));
});

test("every exposed bucket equals a direct count of the raw samples", () => {
  const next = generator(41);
  const { latency, time } = fake(0);
  const raw = BOUNDS_US.flatMap(bound => [bound - 125, bound, bound + 125]);
  for (let i = 0; i < 400; i += 1) raw.push((next() % 2 ** (1 + (next() % 19))) * 125);
  for (const us of raw) time("decode", "ok", us / 1_000);
  const labels = 'operation="decode",outcome="ok"';
  const totalUs = raw.reduce((sum, us) => sum + us, 0);
  assert.deepEqual(sampleLines(latency), [
    ...BOUNDS_US.map(bound => [
      `bark_operation_duration_seconds_bucket{${labels},le="${bound / 1_000_000}"}`,
      String(raw.filter(us => us <= bound).length),
    ]),
    [`bark_operation_duration_seconds_bucket{${labels},le="+Inf"}`, String(raw.length)],
    [`bark_operation_duration_seconds_sum{${labels}}`, String(totalUs / 1_000_000)],
    [`bark_operation_duration_seconds_count{${labels}}`, String(raw.length)],
    [REFUSED_LINE, "0"],
  ]);
});

test("an unused operation emits no series and has a null summary", () => {
  for (const operation of LATENCY_OPERATIONS) {
    for (const outcome of LATENCY_OUTCOMES) {
      const { latency, time } = fake();
      time(operation, outcome, 2);
      for (const otherOperation of LATENCY_OPERATIONS) {
        for (const otherOutcome of LATENCY_OUTCOMES) {
          const used = otherOperation === operation && otherOutcome === outcome;
          assert.deepEqual(latency.summary(otherOperation, otherOutcome), used
            ? { count: 1, minUs: 2_000, p50Us: 2_000, p95Us: 2_000, p99Us: 2_000, maxUs: 2_000 }
            : null);
        }
      }
      const names = sampleLines(latency).map(([name]) => name);
      // The used series has 18 bounds, +Inf, sum and count. The refused counter comes last.
      assert.equal(names.length, 22);
      assert.equal(names.pop(), REFUSED_LINE);
      for (const name of names) assert.ok(name.includes(`{operation="${operation}",outcome="${outcome}"`), name);
    }
  }
});

test("a started timer that never stops records nothing", () => {
  const { clock, latency } = fake();
  latency.start("confirm");
  clock.ms += 5_000;
  assert.equal(latency.summary("confirm", "ok"), null);
  assert.equal(latency.summary("confirm", "error"), null);
  assert.equal(latency.exposition(), onlyRefused(0));
});

test("a second call of the returned function records nothing", () => {
  const { clock, latency } = fake();
  const stop = latency.start("simulate");
  clock.ms += 1;
  stop("ok");
  const before = latency.exposition();
  const reads = clock.reads;
  clock.ms += 9_000;
  stop("ok");
  stop("error");
  clock.ms = Number.NaN;
  stop("ok");
  stop("mint" as LatencyOutcome);
  assert.equal(latency.exposition(), before);
  assert.equal(latency.summary("simulate", "ok")?.count, 1);
  assert.equal(latency.summary("simulate", "error"), null);
  assert.equal(clock.reads, reads);
});

test("a refused first call also closes the timer", () => {
  const { clock, latency } = fake();
  const stop = latency.start("simulate");
  clock.ms -= 1;
  stop("ok");
  clock.ms += 10;
  stop("ok");
  assert.equal(latency.exposition(), onlyRefused(1));
});

test("a backwards, non-finite or oversized clock raises only the refused counter", () => {
  const cases: Array<[string, number, number]> = [
    ["back by 1 ms", 10, 9],
    // Less than 1 us back: rounding up alone would turn this into a 0 us sample.
    ["back by half a microsecond", 10, 10 - 0.0005],
    ["back by the smallest step", 1, 1 - Number.EPSILON / 2],
    ["NaN at the stop", 10, Number.NaN],
    ["NaN at the start", Number.NaN, 10],
    ["infinite stop", 10, Number.POSITIVE_INFINITY],
    ["negative infinite stop", 10, Number.NEGATIVE_INFINITY],
    ["infinite start and stop", Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY],
    // 2^44 ms is 1.76e16 us, above Number.MAX_SAFE_INTEGER.
    ["more microseconds than a safe integer", 0, 2 ** 44],
    ["overflow to infinity", 0, Number.MAX_VALUE],
  ];
  for (const [name, startMs, stopMs] of cases) {
    const { clock, latency } = fake(startMs);
    const stop = latency.start("store-append");
    clock.ms = stopMs;
    stop("ok");
    assert.equal(latency.exposition(), onlyRefused(1), name);
    assert.equal(latency.summary("store-append", "ok"), null, name);
  }
});

test("a refusal leaves the samples already recorded unchanged", () => {
  const { clock, latency, time } = fake();
  time("store-append", "ok", 3);
  const before = latency.exposition();
  const summary = latency.summary("store-append", "ok");
  time("store-append", "ok", -3);
  time("bonding-curve" as LatencyOperation, "ok", 3);
  assert.equal(latency.exposition(), before.replace(/ 0\n$/, " 2\n"));
  assert.deepEqual(latency.summary("store-append", "ok"), summary);
  clock.ms = 0;
  time("store-append", "ok", 3);
  assert.equal(latency.summary("store-append", "ok")?.count, 2);
});

test("a clock that throws or returns no number never breaks the timed operation", () => {
  const throwing = () => { throw new Error("synthetic clock failure"); };
  const clocks: Array<[string, () => unknown]> = [
    ["throws", throwing],
    ["bigint", () => 5n],
    ["null", () => null],
    ["undefined", () => undefined],
    ["numeric string", () => "5"],
    ["Date", () => new Date(0)],
    ["symbol", () => Symbol("clock")],
  ];
  for (const [name, clock] of clocks) {
    const latency = createOperationLatency(clock as () => number);
    latency.start("submit")("ok");
    assert.equal(latency.exposition(), onlyRefused(1), name);
  }
  // Broken only at the stop, after a good start.
  let reads = 0;
  const latency = createOperationLatency(() => (reads++ === 0 ? 5 : throwing()));
  latency.start("submit")("error");
  assert.equal(latency.exposition(), onlyRefused(1));
});

test("an unknown label raises only the refused counter and stays out of the exposition", () => {
  const unknown: unknown[] = [
    "", "OK", "Submit", "submit ", "https://provider.invalid/v1", "__proto__", "constructor", "toString",
    'ok"} 1\ninjected_total{x="', undefined, null, 0, ["submit"], { toString: () => "submit" }, Symbol("submit"),
  ];
  const { latency, time } = fake();
  let refused = 0;
  for (const value of unknown) {
    time(value as LatencyOperation, "ok", 1);
    time("submit", value as LatencyOutcome, 1);
    refused += 2;
    assert.equal(latency.exposition(), onlyRefused(refused), String(value));
    assert.equal(latency.summary(value as LatencyOperation, "ok"), null);
    assert.equal(latency.summary("submit", value as LatencyOutcome), null);
  }
  // An operation is not an outcome, nor the other way round.
  time("ok" as LatencyOperation, "submit" as LatencyOutcome, 1);
  assert.equal(latency.exposition(), onlyRefused(refused + 1));
});

test("fast errors do not change the percentiles of successful work", () => {
  const { latency, time } = fake();
  for (let i = 0; i < 10; i += 1) time("source-fetch", "ok", 0.25);
  const ok = latency.summary("source-fetch", "ok");
  for (let i = 0; i < 1_000; i += 1) time("source-fetch", "error", 0.125);
  assert.deepEqual(latency.summary("source-fetch", "ok"), ok);
  assert.deepEqual(latency.summary("source-fetch", "error"),
    { count: 1_000, minUs: 125, p50Us: 125, p95Us: 125, p99Us: 125, maxUs: 125 });
});

test("overlapping timers of one operation each keep their own start", () => {
  const { clock, latency } = fake(0);
  const first = latency.start("rpc-read");
  clock.ms = 1;
  const second = latency.start("rpc-read");
  clock.ms = 4;
  first("ok");
  clock.ms = 6;
  second("error");
  assert.equal(latency.summary("rpc-read", "ok")?.maxUs, 4_000);
  assert.equal(latency.summary("rpc-read", "error")?.maxUs, 5_000);
});

test("a duration rounds up to the next whole microsecond", () => {
  // 2^-20 ms is about 0.95 ns, far below one microsecond.
  const cases: Array<[number, number]> = [
    [0, 0], [2 ** -20, 1], [0.0009765625, 1], [0.125, 125], [0.125 + 2 ** -20, 126], [0.25 + 2 ** -20, 251],
  ];
  for (const [elapsedMs, us] of cases) {
    const { latency, time } = fake(0);
    time("decode", "ok", elapsedMs);
    const summary = latency.summary("decode", "ok");
    // Object.is tells 0 from -0, which a summary must never report.
    assert.ok(Object.is(summary?.minUs, us) && Object.is(summary?.maxUs, us), `${elapsedMs} ms gave ${summary?.maxUs} us`);
    const first = sampleLines(latency)[0];
    assert.deepEqual(first, ['bark_operation_duration_seconds_bucket{operation="decode",outcome="ok",le="0.00025"}', us <= 250 ? "1" : "0"]);
  }
});

test("registries are independent and a returned summary is a copy", () => {
  const a = fake();
  const b = fake();
  a.time("quote", "ok", 2);
  assert.equal(b.latency.exposition(), onlyRefused(0));
  const summary = a.latency.summary("quote", "ok");
  assert.ok(summary !== null);
  summary.count = 99;
  summary.p99Us = 0;
  assert.deepEqual(a.latency.summary("quote", "ok"),
    { count: 1, minUs: 2_000, p50Us: 2_000, p95Us: 2_000, p99Us: 2_000, maxUs: 2_000 });
});

test("the default clock is the monotonic performance clock", t => {
  let ms = 700;
  const clock = t.mock.method(performance, "now", () => ms);
  const latency = createOperationLatency();
  const stop = latency.start("confirm");
  ms = 1_900;
  stop("ok");
  assert.equal(clock.mock.callCount(), 2);
  assert.equal(latency.summary("confirm", "ok")?.maxUs, 1_200_000);
});
