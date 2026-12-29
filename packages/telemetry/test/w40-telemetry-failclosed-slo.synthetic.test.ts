import assert from "node:assert/strict";
import { test } from "node:test";
import { createLatencyHistogram } from "../src/histogram.js";
import {
  computeSloHealthSnapshot,
  createOperationLatency,
  createSlidingRateCounter,
  judgeCollectedSloHealth,
  type Budget,
  type CollectedLatencyReading,
  type CollectedSloHealth,
  type CollectedSloInput,
  type CollectedSloJudgement,
  type LatencyOperation,
  type SlidingRateReading,
} from "../src/index.js";
import { summarizeTelemetryLatencySlo, type LatencySloBudget } from "../src/latency-slo-diagnostics.js";

// Synthetic, offline and deterministic: every reading, latency, limit and clock here is invented.

/** Deterministic 32-bit generator (mulberry32), so every run draws the same cases. */
function generator(seed: number): (below: number) => number {
  let a = seed >>> 0;
  return below => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) % below;
  };
}

// ---- Budgets that would lose a limit ----

class TunedBudget {
  get p99(): number { return 1; }
}

/** Budgets that keep `own` where a reader looks, and carry a stricter limit where it does not. */
function losingBudgets(own: Record<string, number>, lost: string): Array<[string, object, "TypeError" | "RangeError"]> {
  return [
    ["a Map", new Map(Object.entries({ ...own, [lost]: 1 })), "TypeError"],
    ["a Map with own limits", Object.assign(new Map([[lost, 1]]), own), "TypeError"],
    ["a Set", Object.assign(new Set([lost]), own), "TypeError"],
    ["a class instance", Object.assign(new TunedBudget(), own), "TypeError"],
    ["an inherited limit", Object.assign(Object.create({ [lost]: 1 }), own), "TypeError"],
    ["a limit two prototypes up", Object.assign(Object.create(Object.create({ [lost]: 1 })), own), "TypeError"],
    ["a symbol key", { ...own, [Symbol(lost)]: 1 }, "RangeError"],
    ["a registered symbol key", { ...own, [Symbol.for(lost)]: 1 }, "RangeError"],
    ["a non-enumerable key", Object.defineProperty({ ...own }, "p75", { value: 1 }), "RangeError"],
    ["a misspelled key without a prototype", Object.assign(Object.create(null), own, { p75: 1 }), "RangeError"],
  ];
}

/** A fully observed minute holding `events` clean events, one per millisecond from 0. */
function cleanMinute(events: number): SlidingRateReading {
  const counter = createSlidingRateCounter({ bucketMs: 1_000, bucketCount: 60, startMs: 0 });
  for (let at = 0; at < events; at += 1) counter.record(at, "ok");
  return counter.read(59_999);
}

test("a snapshot refuses every budget that holds a limit it would not apply", () => {
  // The lost limit is 1 ms and the sample 90 ms: read in full, each of these budgets breaches.
  const judge = (latencyBudget: object) => computeSloHealthSnapshot({
    rateReading: cleanMinute(1), latencySamplesMs: [90], latencyBudget: latencyBudget as Budget, maxErrorRatio: 0.01,
  });
  assert.equal(judge({ p50Ms: 100, p99Ms: 1 }).status, "degraded");
  assert.equal(judge({ p50Ms: 100 }).status, "healthy");
  for (const [name, budget, error] of losingBudgets({ p50Ms: 100 }, "p99Ms")) {
    const message = error === "TypeError" ? /^latencyBudget must be a plain object/ : /^latencyBudget\..+ is never checked here/;
    assert.throws(() => judge(budget), { name: error, message }, name);
  }
});

test("the per-route audit refuses the same budgets", () => {
  const histogram = createLatencyHistogram();
  histogram.record(90);
  const audit = (budget: object) => summarizeTelemetryLatencySlo({
    parts: [{ route: "/health", histogram }], budget: budget as LatencySloBudget,
  });
  assert.equal(audit({ p50Us: 100, p99Us: 1 }).status, "breached");
  assert.equal(audit({ p50Us: 100 }).status, "met");
  for (const [name, budget, error] of losingBudgets({ p50Us: 100 }, "p99Us")) {
    const message = error === "TypeError" ? /^budget must be a plain object/ : /^budget\..+ is never checked here/;
    assert.throws(() => audit(budget), { name: error, message }, name);
  }
});

test("a readable budget of any plain shape applies every limit and is not changed", () => {
  const plain: Array<[string, Budget]> = [
    ["frozen", Object.freeze({ p99Ms: 1 })],
    ["without a prototype", Object.freeze(Object.assign(Object.create(null), { p99Ms: 1 }))],
    ["non-enumerable limit", Object.freeze(Object.defineProperty({}, "p99Ms", { value: 1 }))],
    ["getter", Object.freeze({ get p99Ms() { return 1; } })],
  ];
  for (const [name, latencyBudget] of plain) {
    const before = Object.getOwnPropertyDescriptors(latencyBudget);
    const snapshot = computeSloHealthSnapshot({
      rateReading: cleanMinute(1), latencySamplesMs: [90], latencyBudget, maxErrorRatio: 0.01,
    });
    assert.deepEqual(snapshot.breaches, [{ kind: "latency", metric: "p99", budgetMs: 1, actualMs: 90 }], name);
    assert.deepEqual(snapshot.latencyBudget, { p99Ms: 1 }, name);
    assert.deepEqual(Object.getOwnPropertyDescriptors(latencyBudget), before, name);
  }
});

// ---- Timers across a clock that steps back ----

/** A registry on a millisecond clock that only the test moves. */
function fakeTimers(startMs: number) {
  const clock = { ms: startMs };
  const latency = createOperationLatency(() => clock.ms);
  const refused = () => Number(/^bark_operation_duration_refused_total (\d+)$/m.exec(latency.exposition())![1]);
  return { clock, latency, refused };
}

test("a sample is refused when another timer saw the clock step back, even after it caught up", () => {
  const { clock, latency, refused } = fakeTimers(100);
  const spanning = latency.start("simulate");
  clock.ms = 40;
  const after = latency.start("quote");
  clock.ms = 130;
  // The difference reads 30 ms, yet at least 90 ms have passed since the clock read 40.
  assert.deepEqual(latency.inFlight("simulate"), { open: 1, oldestMs: null });
  assert.equal(spanning("ok"), null);
  assert.equal(latency.summary("simulate", "ok"), null);
  assert.equal(refused(), 1);
  // The timer started after the step has a known length.
  assert.deepEqual(latency.inFlight("quote"), { open: 1, oldestMs: 90 });
  assert.equal(after("ok"), 90);
  assert.equal(latency.summary("quote", "ok")?.maxUs, 90_000);
  assert.equal(refused(), 1);
});

test("a step back that only the stop itself sees is refused while the difference is still positive", () => {
  const { clock, latency, refused } = fakeTimers(10);
  const stop = latency.start("submit");
  clock.ms = 100;
  assert.deepEqual(latency.inFlight("submit"), { open: 1, oldestMs: 90 });
  clock.ms = 50;
  assert.equal(stop("ok"), null);
  assert.equal(latency.summary("submit", "ok"), null);
  assert.equal(refused(), 1);
  // One step costs only the timers that were open across it.
  const next = latency.start("submit");
  clock.ms = 50.0005;
  assert.equal(next("ok"), 0.001);
  assert.equal(refused(), 1);
});

test("a step back also refuses the timers beyond the 1,024 that are tracked", () => {
  const { clock, latency, refused } = fakeTimers(100);
  const stops = Array.from({ length: 1_026 }, () => latency.start("decode"));
  clock.ms = 99;
  latency.inFlight("decode");
  clock.ms = 200;
  for (const stop of stops) assert.equal(stop("ok"), null);
  assert.deepEqual(latency.inFlight("decode"), { open: 0, oldestMs: null });
  assert.equal(refused(), 1_026);
  assert.equal(latency.summary("decode", "ok"), null);
});

test("a stop returns what it recorded, and null when nothing was recorded at all", () => {
  const { clock, latency, refused } = fakeTimers(0);
  const stop = latency.start("confirm");
  clock.ms = 1.0001;
  assert.equal(stop("unknown"), 1.001);
  assert.equal(latency.summary("confirm", "unknown")?.maxUs, 1_001);
  assert.equal(stop("unknown"), null, "a second call records nothing");
  assert.equal(latency.start("confirm")("ok"), 0, "an observed zero is not null");
  assert.equal(refused(), 0);
  assert.equal(latency.start("confirm")("done" as "ok"), null);
  assert.equal(latency.start("mint" as LatencyOperation)("ok"), null);
  const broken = latency.start("confirm");
  clock.ms = Number.NaN;
  assert.equal(broken("ok"), null);
  assert.equal(refused(), 3);
});

test("stop and inFlight agree on every timer while the clock steps at random", () => {
  let recorded = 0;
  let refusedTotal = 0;
  for (let seed = 1; seed <= 40; seed += 1) {
    const below = generator(seed);
    const { clock, latency, refused } = fakeTimers(1_000);
    // The oracle keeps every reading. A length is known only while no reading since the start has dropped.
    const seen: number[] = [];
    const read = () => { seen.push(clock.ms); };
    const open: Array<{ from: number; stop: (outcome: "ok") => number | null }> = [];
    let dropped = 0;
    for (let step = 0; step < 120; step += 1) {
      clock.ms += below(6) === 0 ? -below(40) : below(20);
      if (open.length === 0 || below(2) === 0) {
        read();
        open.push({ from: seen.length - 1, stop: latency.start("rpc-read") });
        continue;
      }
      const lengthOf = (from: number): number | null => {
        const since = seen.slice(from);
        return since.some((ms, i) => i > 0 && ms < since[i - 1]!) ? null : since.at(-1)! - since[0]!;
      };
      read();
      assert.equal(latency.inFlight("rpc-read")!.oldestMs, lengthOf(open[0]!.from), `seed ${seed}, step ${step}`);
      const [timer] = open.splice(below(open.length), 1);
      read();
      const expected = lengthOf(timer!.from);
      assert.equal(timer!.stop("ok"), expected, `seed ${seed}, step ${step}`);
      if (expected === null) dropped += 1; else recorded += 1;
    }
    assert.equal(refused(), dropped, `seed ${seed}`);
    refusedTotal += dropped;
  }
  // Both outcomes are common, so neither branch passes unseen.
  assert.ok(recorded > 200 && refusedTotal > 200, `${recorded} recorded, ${refusedTotal} refused`);
});

// ---- One status from collected readings ----

const WINDOW_START = 60_000;
const WINDOW_END = 119_999;

/** A counter and the latency readings collected beside it: 10 clean events of 10 to 19 ms. */
function collected(errors = 0): { rateReading: SlidingRateReading; latencyReadings: CollectedLatencyReading[] } {
  const counter = createSlidingRateCounter({ bucketMs: 1_000, bucketCount: 60, startMs: 0 });
  const latencyReadings = Array.from({ length: 10 }, (_, i) => {
    const atMs = WINDOW_START + i * 6_000;
    counter.record(atMs, i < errors ? "error" : "ok");
    return { atMs, latencyMs: 10 + i };
  });
  return { rateReading: counter.read(WINDOW_END), latencyReadings };
}

const LIMITS = { latencyBudget: { p99Ms: 100 }, maxErrorRatio: 0.01 };

function judged(result: CollectedSloHealth): CollectedSloJudgement {
  assert.notEqual(result.status, "unknown", JSON.stringify(result));
  return result as CollectedSloJudgement;
}

test("complete readings give the snapshot's own verdict, with every count shown", () => {
  const { rateReading, latencyReadings } = collected();
  const result = judgeCollectedSloHealth({ rateReading, latencyReadings, ...LIMITS });
  assert.deepEqual(result, {
    status: "healthy",
    breaches: [],
    evidenceGaps: [],
    rate: {
      kind: "measured", fromMs: 60_000, toMs: 119_999, coveredMs: 60_000, partial: false,
      events: 10, errors: 0, eventsPerMinute: 10, errorRatioBps: 0,
    },
    latency: { count: 10, min: 10, p50: 14, p90: 18, p99: 19, max: 19 },
    latencyBudget: { p99Ms: 100 },
    maxErrorRatioBps: 100,
    latencyReadings: { measured: 10, invalid: 0, earlier: 0, later: 0 },
  });
  // Both kinds of breach come through as the snapshot reports them.
  const failing = judged(judgeCollectedSloHealth({ ...collected(1), latencyBudget: { p99Ms: 18 }, maxErrorRatio: 0.01 }));
  assert.equal(failing.status, "degraded");
  assert.deepEqual(failing.breaches, [
    { kind: "latency", metric: "p99", budgetMs: 18, actualMs: 19 },
    { kind: "error-ratio", maxErrorRatioBps: 100, errorRatioBps: 1_000, errors: 1, events: 10 },
  ]);
});

test("one unusable latency among ten keeps the window from reading healthy", () => {
  const unusable: Array<[string, unknown]> = [
    ["a refused timing", { atMs: WINDOW_START, latencyMs: null }],
    ["no latency field", { atMs: WINDOW_START }],
    ["NaN", { atMs: WINDOW_START, latencyMs: Number.NaN }],
    ["infinite", { atMs: WINDOW_START, latencyMs: Infinity }],
    ["negative", { atMs: WINDOW_START, latencyMs: -0.001 }],
    ["a numeric string", { atMs: WINDOW_START, latencyMs: "10" }],
    ["a bigint", { atMs: WINDOW_START, latencyMs: 10n }],
    // A reading with no usable time may belong to this window, however good its latency is.
    ["no time", { latencyMs: 10 }],
    ["a fractional time", { atMs: WINDOW_START + 0.5, latencyMs: 10 }],
    ["a negative time", { atMs: -1, latencyMs: 10 }],
    ["a NaN time", { atMs: Number.NaN, latencyMs: 10 }],
    ["a bare number", 10],
    ["null", null],
    ["undefined", undefined],
  ];
  for (const [name, reading] of unusable) {
    const { rateReading, latencyReadings } = collected();
    latencyReadings[0] = reading as CollectedLatencyReading;
    const result = judged(judgeCollectedSloHealth({ rateReading, latencyReadings, ...LIMITS }));
    assert.equal(result.status, "insufficient-window", name);
    assert.deepEqual(result.evidenceGaps, ["invalid-latency"], name);
    assert.deepEqual(result.latencyReadings, { measured: 9, invalid: 1, earlier: 0, later: 0 }, name);
    // It is not counted as 0 ms. The fastest usable latency is still 11 ms.
    assert.equal(result.latency?.min, 11, name);
  }
  // A hole in the list is a lost measurement too.
  const { rateReading, latencyReadings } = collected();
  delete latencyReadings[4];
  assert.deepEqual(judged(judgeCollectedSloHealth({ rateReading, latencyReadings, ...LIMITS })).evidenceGaps, ["invalid-latency"]);
});

test("latency readings must match the counted events one for one", () => {
  const { rateReading, latencyReadings } = collected();
  const judge = (readings: CollectedLatencyReading[]) =>
    judged(judgeCollectedSloHealth({ rateReading, latencyReadings: readings, ...LIMITS }));
  // One event was never timed, or one timing was never counted.
  for (const readings of [latencyReadings.slice(1), [...latencyReadings, latencyReadings[9]!]]) {
    const result = judge(readings);
    assert.deepEqual([result.status, result.evidenceGaps], ["insufficient-window", ["unmatched-latency"]], `${readings.length} readings`);
  }
  // An invalid reading still stands for its event, so only that gap is listed.
  assert.deepEqual(judge([...latencyReadings.slice(1), { atMs: WINDOW_START, latencyMs: null }]).evidenceGaps, ["invalid-latency"]);
  // All events untimed: nothing is known about latency.
  const untimed = judge([]);
  assert.deepEqual([untimed.status, untimed.latency], ["insufficient-window", null]);
  assert.deepEqual(untimed.evidenceGaps, ["no-latency-samples", "unmatched-latency"]);
});

test("only readings from the window are judged, to the millisecond at both ends", () => {
  const counter = createSlidingRateCounter({ bucketMs: 1_000, bucketCount: 60, startMs: 0 });
  counter.record(WINDOW_START, "ok");
  counter.record(WINDOW_END, "ok");
  const rateReading = counter.read(WINDOW_END);
  const edges = [{ atMs: WINDOW_START, latencyMs: 5 }, { atMs: WINDOW_END, latencyMs: 7 }];
  const judge = (extra: CollectedLatencyReading[]) =>
    judged(judgeCollectedSloHealth({ rateReading, latencyReadings: [...extra, ...edges], ...LIMITS }));

  // Slow or failed readings from before the window are counted but not judged.
  const stale = judge([{ atMs: WINDOW_START - 1, latencyMs: 9_000 }, { atMs: 0, latencyMs: null }]);
  assert.deepEqual([stale.status, stale.latency?.max], ["healthy", 7]);
  assert.deepEqual(stale.latencyReadings, { measured: 2, invalid: 0, earlier: 2, later: 0 });

  // A reading past the window's end means the rate reading is the older of the two.
  const ahead = judge([{ atMs: WINDOW_END + 1, latencyMs: 9_000 }]);
  assert.deepEqual([ahead.status, ahead.evidenceGaps, ahead.latency?.max], ["insufficient-window", ["later-latency"], 7]);

  // Old fast readings prove nothing about a quiet window.
  const quiet = judged(judgeCollectedSloHealth({ rateReading: counter.read(500_000), latencyReadings: edges, ...LIMITS }));
  assert.deepEqual([quiet.status, quiet.evidenceGaps], ["insufficient-window", ["no-events", "no-latency-samples"]]);
  assert.equal(quiet.latencyReadings.earlier, 2);
});

test("a breach stays degraded next to every collection gap, and all gaps are listed in order", () => {
  const counter = createSlidingRateCounter({ bucketMs: 1_000, bucketCount: 60, startMs: 1_000 });
  for (const at of [1_000, 1_001, 1_002]) counter.record(at, "ok");
  const result = judged(judgeCollectedSloHealth({
    rateReading: counter.read(2_000),
    latencyReadings: [
      { atMs: 1_000, latencyMs: 101 }, { atMs: 1_001, latencyMs: null }, { atMs: 2_001, latencyMs: 1 }, { atMs: 999, latencyMs: 1 },
    ],
    ...LIMITS,
  }));
  assert.equal(result.status, "degraded");
  assert.deepEqual(result.breaches, [{ kind: "latency", metric: "p99", budgetMs: 100, actualMs: 101 }]);
  assert.deepEqual(result.evidenceGaps, ["partial-window", "invalid-latency", "unmatched-latency", "later-latency"]);
  assert.deepEqual(result.latencyReadings, { measured: 1, invalid: 1, earlier: 1, later: 1 });
});

test("input that cannot be judged is unknown with its reason, and never throws or shows a figure", () => {
  const good: CollectedSloInput = { ...collected(), ...LIMITS };
  assert.equal(judgeCollectedSloHealth(good).status, "healthy");
  const both = /^collected readings need both objectives/;
  const cases: Array<[string, unknown, RegExp]> = [
    ["no input", undefined, /^input must be an object$/],
    ["null input", null, /^input must be an object$/],
    ["no rate reading", { ...good, rateReading: undefined }, /^rateReading must be a sliding-rate reading$/],
    ["a forged ratio", { ...good, rateReading: { ...collected(5).rateReading, errorRatioBps: 0 } }, /errorRatioBps = ceil/],
    ["no latency readings", { ...good, latencyReadings: undefined }, /^latencyReadings must be an array/],
    ["a Set of readings", { ...good, latencyReadings: new Set(good.latencyReadings) }, /^latencyReadings must be an array/],
    ["a Map budget", { ...good, latencyBudget: new Map([["p99Ms", 1]]) }, /^latencyBudget must be a plain object/],
    ["an inherited budget", { ...good, latencyBudget: Object.create({ p99Ms: 1 }) }, /^latencyBudget must be a plain object/],
    ["a p95 limit", { ...good, latencyBudget: { p99Ms: 100, p95Ms: 1 } }, /^latencyBudget\.p95Ms is never checked here/],
    ["a negative limit", { ...good, latencyBudget: { p99Ms: -1 } }, /^latencyBudget\.p99Ms must be/],
    ["no budget", { ...good, latencyBudget: undefined }, /^latencyBudget must be an object$/],
    ["an empty budget", { ...good, latencyBudget: {} }, both],
    ["a budget of undefined", { ...good, latencyBudget: { p99Ms: undefined } }, both],
    ["no error limit", { ...good, maxErrorRatio: undefined }, both],
    ["an error limit under another name", { ...good, maxErrorRatio: undefined, maxErrorRatioBps: 100 }, both],
    ["an error limit too fine", { ...good, maxErrorRatio: 0.00005 }, /^maxErrorRatio must be a whole number of basis points/],
    ["a throwing getter", { ...good, get latencyBudget() { throw new Error("synthetic read failure"); } }, /^synthetic read failure$/],
    ["a getter throwing no error", { ...good, get rateReading() { throw null; } }, /^the input could not be read$/],
  ];
  for (const [name, input, refusal] of cases) {
    const result = judgeCollectedSloHealth(input as CollectedSloInput);
    assert.deepEqual(Object.keys(result), ["status", "refusal"], name);
    assert.equal(result.status, "unknown", name);
    assert.match((result as { refusal: string }).refusal, refusal, name);
  }
});

test("a refused timing reaches the operator status and clears once it leaves the window", () => {
  // As in a host, `atMs` stamps events and a separate synthetic clock times them.
  const { clock, latency } = fakeTimers(0);
  const counter = createSlidingRateCounter({ bucketMs: 1_000, bucketCount: 10, startMs: 0 });
  const latencyReadings: CollectedLatencyReading[] = [];
  let atMs = 0;
  const serve = (between: () => void) => {
    const stop = latency.start("source-fetch");
    between();
    clock.ms += 20;
    const latencyMs = stop("ok");
    counter.record(atMs, "ok");
    latencyReadings.push({ atMs, latencyMs });
  };
  const status = () => {
    const result = judged(judgeCollectedSloHealth({ rateReading: counter.read(atMs), latencyReadings, ...LIMITS }));
    return [result.status, ...result.evidenceGaps];
  };
  for (; atMs < 10_000; atMs += 1_000) serve(() => {});
  atMs = 9_999;
  assert.deepEqual(status(), ["healthy"]);

  // Another timer sees the clock 5 s back, and then the clock catches up. This request took an unknown time.
  atMs = 10_000;
  serve(() => {
    clock.ms -= 5_000;
    latency.start("quote")("ok");
    clock.ms += 5_000;
  });
  assert.equal(latencyReadings.at(-1)?.latencyMs, null);
  assert.deepEqual(status(), ["insufficient-window", "invalid-latency"]);
  for (atMs = 11_000; atMs < 20_000; atMs += 1_000) serve(() => {});
  atMs = 19_999;
  assert.deepEqual(status(), ["insufficient-window", "invalid-latency"]);
  atMs = 20_000;
  serve(() => {});
  assert.deepEqual(status(), ["healthy"]);
});

test("random collections match an oracle, and healthy needs every reading usable and matched", () => {
  const tally = { healthy: 0, degraded: 0, "insufficient-window": 0 };
  for (let seed = 1; seed <= 400; seed += 1) {
    const below = generator(seed);
    const counter = createSlidingRateCounter({ bucketMs: 100, bucketCount: 5, startMs: below(3) === 0 ? 700 : 0 });
    const latencyReadings: CollectedLatencyReading[] = [];
    let at = 700;
    for (let event = 0; event < 12; event += 1) {
      counter.record(at, below(40) === 0 ? "error" : "ok");
      const fault = below(60);
      const latencyMs = fault === 0 ? null : fault === 1 ? Number.NaN : below(50) === 0 ? 101 : below(100);
      if (fault !== 2) latencyReadings.push({ atMs: at, latencyMs });
      if (fault === 3) latencyReadings.push({ atMs: at, latencyMs });
      at += below(90);
    }
    // Now and then the rate reading is taken before the last reading arrives.
    const rateReading = counter.read(at);
    if (below(12) === 0) latencyReadings.push({ atMs: at + 1, latencyMs: 1 });
    for (let i = latencyReadings.length - 1; i > 0; i -= 1) {
      const j = below(i + 1);
      [latencyReadings[i], latencyReadings[j]] = [latencyReadings[j]!, latencyReadings[i]!];
    }

    const inside = latencyReadings.filter(({ atMs }) => atMs >= rateReading.fromMs && atMs <= rateReading.toMs);
    const usable = inside.flatMap(({ latencyMs }) => (latencyMs === null || Number.isNaN(latencyMs) ? [] : [latencyMs]));
    const later = latencyReadings.filter(({ atMs }) => atMs > rateReading.toMs).length;
    const direct = computeSloHealthSnapshot({ rateReading, latencySamplesMs: usable, ...LIMITS });
    const complete = usable.length === inside.length && inside.length === rateReading.events && later === 0;

    const input = Object.freeze({ rateReading: Object.freeze(rateReading), latencyReadings, ...LIMITS });
    for (const reading of latencyReadings) Object.freeze(reading);
    Object.freeze(latencyReadings);
    const result = judged(judgeCollectedSloHealth(input));
    const name = `seed ${seed}`;
    assert.equal(result.status, direct.status === "healthy" && !complete ? "insufficient-window" : direct.status, name);
    assert.deepEqual([result.breaches, result.latency, result.rate], [direct.breaches, direct.latency, direct.rate], name);
    assert.deepEqual(result.latencyReadings, {
      measured: usable.length, invalid: inside.length - usable.length, later,
      earlier: latencyReadings.length - inside.length - later,
    }, name);
    assert.equal(result.evidenceGaps.length === direct.evidenceGaps.length, complete, name);
    assert.equal(result.status === "healthy", result.breaches.length === 0 && result.evidenceGaps.length === 0, name);
    tally[result.status as keyof typeof tally] += 1;
  }
  // Every status is drawn often enough to matter.
  assert.ok(Object.values(tally).every(count => count >= 40), JSON.stringify(tally));
});

test("a judgement shares nothing with its input and reads no clock", () => {
  const input = { ...collected(), latencyBudget: { p99Ms: 100 }, maxErrorRatio: 0.01 };
  const copy = structuredClone(input);
  const realDateNow = Date.now;
  const realPerformanceNow = performance.now;
  const broken = () => { throw new Error("clock read"); };
  Date.now = broken;
  performance.now = broken;
  let result: CollectedSloHealth;
  try {
    result = judgeCollectedSloHealth(input);
  } finally {
    Date.now = realDateNow;
    performance.now = realPerformanceNow;
  }
  assert.deepEqual(input, copy);
  const before = structuredClone(result);
  assert.equal(before.status, "healthy");
  input.latencyReadings[0] = { atMs: WINDOW_START, latencyMs: 9_000 };
  input.latencyBudget.p99Ms = 1;
  assert.deepEqual(result, before);
});
