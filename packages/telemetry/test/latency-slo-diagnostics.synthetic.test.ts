import assert from "node:assert/strict";
import { test } from "node:test";
import { ROUTES } from "@bark/api";
import { createLatencyHistogram, mergeLatencyHistograms, type LatencyHistogram } from "../src/histogram.js";
import {
  summarizeTelemetryLatencySlo,
  type LatencySloBudget,
  type LatencySloMetric,
  type LatencySloPart,
  type LatencySloVerdict,
} from "../src/latency-slo-diagnostics.js";
import { breaches, percentile, summarize } from "../src/percentiles.js";

// Synthetic, offline and deterministic: every route sample and threshold in this file is invented.

const METRICS: readonly { metric: LatencySloMetric; p: number }[] = [
  { metric: "p50", p: 50 },
  { metric: "p90", p: 90 },
  { metric: "p95", p: 95 },
  { metric: "p99", p: 99 },
];

function histogramOf(values: readonly number[]): LatencyHistogram {
  const histogram = createLatencyHistogram();
  for (const value of values) histogram.record(value);
  return histogram;
}

const part = (route: unknown, values: readonly number[]): LatencySloPart => ({
  route: route as string,
  histogram: histogramOf(values),
});

/** 1, 2, ..., n microseconds. */
const ascending = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

/** A fixed linear congruential sequence: the same numbers on every run and every machine. */
function lcgFrom(start: number): () => number {
  let x = start >>> 0;
  return () => {
    x = (Math.imul(x, 1_664_525) + 1_013_904_223) >>> 0;
    return x;
  };
}

/** Heavy-tailed microseconds: mostly under a second, every 25th sample up to 16 s. */
function tailedLatencies(count: number, start: number): number[] {
  const next = lcgFrom(start);
  return Array.from({ length: count }, (_, i) => (i % 25 === 0 ? next() % 16_000_000 : next() % 900_000));
}

test("an empty audit, or one of empty histograms, is never met", () => {
  const budget = { p99Us: 250_000 };
  assert.deepEqual(summarizeTelemetryLatencySlo({ parts: [], budget }), {
    status: "no-samples",
    budget: { p99Us: 250_000 },
    routes: [],
  });
  const idle = summarizeTelemetryLatencySlo({ parts: [part("/market/search", []), part("/market/search", [])], budget });
  assert.deepEqual(idle, {
    status: "no-samples",
    budget: { p99Us: 250_000 },
    routes: [{
      route: "/market/search", parts: 2, count: 0, minUs: null, maxUs: null,
      percentiles: [], checks: [], status: "no-samples",
    }],
  });
});

test("exact percentiles below 256 us: equal holds, one above breaches", () => {
  const parts = [part("/market/discovery", ascending(30)), part("/market/discovery", ascending(70).slice(30)),
    part("/market/discovery", ascending(100).slice(70))];
  const budget = { p50Us: 50, p90Us: 89, p95Us: 95, p99Us: 99 };
  assert.deepEqual(summarizeTelemetryLatencySlo({ parts, budget }), {
    status: "breached",
    budget: { p50Us: 50, p90Us: 89, p95Us: 95, p99Us: 99 },
    routes: [{
      route: "/market/discovery", parts: 3, count: 100, minUs: 1, maxUs: 100,
      percentiles: [
        { metric: "p50", rank: 50, lowUs: 50, highUs: 50 },
        { metric: "p90", rank: 90, lowUs: 90, highUs: 90 },
        { metric: "p95", rank: 95, lowUs: 95, highUs: 95 },
        { metric: "p99", rank: 99, lowUs: 99, highUs: 99 },
      ],
      checks: [
        { metric: "p50", thresholdUs: 50, verdict: "within", lowUs: 50, highUs: 50 },
        { metric: "p90", thresholdUs: 89, verdict: "breached", lowUs: 90, highUs: 90 },
        { metric: "p95", thresholdUs: 95, verdict: "within", lowUs: 95, highUs: 95 },
        { metric: "p99", thresholdUs: 99, verdict: "within", lowUs: 99, highUs: 99 },
      ],
      status: "breached",
    }],
  });
  // The raw-sample rule of percentiles.ts agrees: only p90 exceeds its bound.
  assert.deepEqual(breaches(summarize(ascending(100)), { p50Ms: 50, p90Ms: 89, p99Ms: 99 }), [
    { metric: "p90", budgetMs: 89, actualMs: 90 },
  ]);
});

test("one microsecond decides at the threshold, zero included", () => {
  const verdictAt = (values: number[], thresholdUs: number) =>
    summarizeTelemetryLatencySlo({ parts: [part("/market/search", values)], budget: { p99Us: thresholdUs } })
      .routes[0]!.checks[0]!.verdict;
  assert.equal(verdictAt([0, 0, 7], 7), "within");
  assert.equal(verdictAt([0, 0, 7], 6), "breached");
  assert.equal(verdictAt([0, 0, 0], 0), "within");
  assert.equal(verdictAt([0, 0, 1], 0), "breached");
  // -0 is recorded as 0, so a zero threshold holds for it too.
  assert.equal(verdictAt([-0, -0], 0), "within");
});

test("a bucket straddling the threshold is indeterminate, never within", () => {
  // 1,000..1,003 share one 4 us bucket; exact p50 (rank 3 of 6) is 1,001.
  const values = [10, 1_000, 1_001, 1_002, 1_003, 5_000];
  assert.equal(percentile(values, 50), 1_001);
  const p50At = (thresholdUs: number) =>
    summarizeTelemetryLatencySlo({ parts: [part("/market/search", values)], budget: { p50Us: thresholdUs } }).routes[0]!;
  const seen = [999, 1_000, 1_001, 1_002, 1_003].map(thresholdUs => {
    const route = p50At(thresholdUs);
    assert.deepEqual(route.percentiles[0], { metric: "p50", rank: 3, lowUs: 1_000, highUs: 1_003 });
    return [route.checks[0]!.verdict, route.status];
  });
  assert.deepEqual(seen, [
    ["breached", "breached"],
    ["indeterminate", "indeterminate"],
    // True p50 equals this threshold, yet the histogram cannot prove that.
    ["indeterminate", "indeterminate"],
    ["indeterminate", "indeterminate"],
    ["within", "met"],
  ]);
});

test("rank 1 and the last rank are exact inside wide buckets", () => {
  // 300 lies in bucket 300..301 and 70,000 in bucket 69,632..70,143.
  const route = summarizeTelemetryLatencySlo({
    parts: [part("/market/search", [70_000, 300])],
    budget: { p50Us: 300, p99Us: 69_999 },
  }).routes[0]!;
  assert.deepEqual(route.percentiles, [
    { metric: "p50", rank: 1, lowUs: 300, highUs: 300 },
    { metric: "p90", rank: 2, lowUs: 70_000, highUs: 70_000 },
    { metric: "p95", rank: 2, lowUs: 70_000, highUs: 70_000 },
    { metric: "p99", rank: 2, lowUs: 70_000, highUs: 70_000 },
  ]);
  assert.deepEqual(route.checks.map(check => check.verdict), ["within", "breached"]);
  // With 99 samples p99 is still the maximum, with 100 it is not.
  const p99 = (n: number) => summarizeTelemetryLatencySlo({
    parts: [part("/market/search", [...Array.from({ length: n - 1 }, () => 1_000), 777_777])],
    budget: { p99Us: 1 },
  }).routes[0]!.percentiles[3]!;
  assert.deepEqual(p99(99), { metric: "p99", rank: 99, lowUs: 777_777, highUs: 777_777 });
  assert.deepEqual(p99(100), { metric: "p99", rank: 99, lowUs: 1_000, highUs: 1_003 });
});

test("parts merge per normalized route into one sorted, pinned summary", () => {
  const parts = [
    part("/not-a-route", [5_000]),
    part("/market/search", [100, 200]),
    part("/market/search?q=x", [7]),
    part("/launchpad/discovery", [40]),
    part("/MARKET/SEARCH", []),
    part(42, [9]),
    part("/market/search", [300]),
    part("/launchpad/projects/abc", [11]),
    part(undefined, []),
  ];
  const summary = summarizeTelemetryLatencySlo({ parts, budget: { p50Us: 150, p99Us: 1_000 } });
  assert.deepEqual(summary, {
    status: "breached",
    budget: { p50Us: 150, p99Us: 1_000 },
    routes: [
      {
        route: "/launchpad/discovery", parts: 1, count: 1, minUs: 40, maxUs: 40,
        percentiles: [
          { metric: "p50", rank: 1, lowUs: 40, highUs: 40 },
          { metric: "p90", rank: 1, lowUs: 40, highUs: 40 },
          { metric: "p95", rank: 1, lowUs: 40, highUs: 40 },
          { metric: "p99", rank: 1, lowUs: 40, highUs: 40 },
        ],
        checks: [
          { metric: "p50", thresholdUs: 150, verdict: "within", lowUs: 40, highUs: 40 },
          { metric: "p99", thresholdUs: 1_000, verdict: "within", lowUs: 40, highUs: 40 },
        ],
        status: "met",
      },
      {
        route: "/market/search", parts: 2, count: 3, minUs: 100, maxUs: 300,
        percentiles: [
          { metric: "p50", rank: 2, lowUs: 200, highUs: 200 },
          { metric: "p90", rank: 3, lowUs: 300, highUs: 300 },
          { metric: "p95", rank: 3, lowUs: 300, highUs: 300 },
          { metric: "p99", rank: 3, lowUs: 300, highUs: 300 },
        ],
        checks: [
          { metric: "p50", thresholdUs: 150, verdict: "breached", lowUs: 200, highUs: 200 },
          { metric: "p99", thresholdUs: 1_000, verdict: "within", lowUs: 300, highUs: 300 },
        ],
        status: "breached",
      },
      {
        route: "<unmatched>", parts: 6, count: 4, minUs: 7, maxUs: 5_000,
        percentiles: [
          { metric: "p50", rank: 2, lowUs: 9, highUs: 9 },
          { metric: "p90", rank: 4, lowUs: 5_000, highUs: 5_000 },
          { metric: "p95", rank: 4, lowUs: 5_000, highUs: 5_000 },
          { metric: "p99", rank: 4, lowUs: 5_000, highUs: 5_000 },
        ],
        checks: [
          { metric: "p50", thresholdUs: 150, verdict: "within", lowUs: 9, highUs: 9 },
          { metric: "p99", thresholdUs: 1_000, verdict: "breached", lowUs: 5_000, highUs: 5_000 },
        ],
        status: "breached",
      },
    ],
  });
  // Merging the shards gives what one histogram of every sample gives.
  const single = summarizeTelemetryLatencySlo({
    parts: [part("/market/search", [300, 100, 200])],
    budget: { p50Us: 150, p99Us: 1_000 },
  });
  assert.deepEqual(summary.routes[1], { ...single.routes[0]!, parts: 2 });
});

test("the order of the parts never changes the summary", () => {
  const values = tailedLatencies(600, 7);
  const parts = [0, 1, 2, 3, 4, 5].map(shard =>
    part(shard % 2 === 0 ? "/market/search" : "/v1/paper/leaderboard", values.slice(shard * 100, shard * 100 + 100)));
  const budget = { p50Us: 400_000, p95Us: 900_000, p99Us: 2_000_000 };
  const forward = summarizeTelemetryLatencySlo({ parts, budget });
  const rotated = [...parts.slice(3), ...parts.slice(0, 3)];
  assert.deepEqual(summarizeTelemetryLatencySlo({ parts: [...parts].reverse(), budget }), forward);
  assert.deepEqual(summarizeTelemetryLatencySlo({ parts: rotated, budget }), forward);
  assert.deepEqual(summarizeTelemetryLatencySlo({ parts, budget }), forward);
  assert.deepEqual(forward.routes.map(route => [route.route, route.parts, route.count]), [
    ["/market/search", 3, 300],
    ["/v1/paper/leaderboard", 3, 300],
  ]);
});

test("bounds hold the exact percentile and verdicts never contradict it", () => {
  const cases = [
    { route: "/market/search", values: tailedLatencies(997, 11), shards: 7 },
    { route: "/v1/creators/rankings", values: tailedLatencies(1_000, 23), shards: 4 },
    { route: "/market/discovery", values: tailedLatencies(250, 5).map(value => value % 300), shards: 3 },
  ];
  const tally: Record<LatencySloVerdict, number> = { within: 0, breached: 0, indeterminate: 0 };
  for (const { route, values, shards } of cases) {
    const size = Math.ceil(values.length / shards);
    const parts = Array.from({ length: shards }, (_, s) => part(route, values.slice(s * size, (s + 1) * size)));
    const whole = histogramOf(values);
    const exact = METRICS.map(({ p }) => percentile(values, p));
    const probe = summarizeTelemetryLatencySlo({ parts, budget: { p99Us: 0 } }).routes[0]!;
    assert.equal(probe.count, values.length);
    for (const [at, { metric, p }] of METRICS.entries()) {
      const { lowUs, highUs } = probe.percentiles[at]!;
      assert.equal(probe.percentiles[at]!.metric, metric);
      assert.ok(lowUs <= exact[at]! && exact[at]! <= highUs, `${route} ${metric}: ${exact[at]} not in ${lowUs}..${highUs}`);
      // Never looser than the histogram's rounded-up report, and narrower than 1/128 of the value.
      assert.ok(highUs <= whole.percentile(p), `${route} ${metric}: high ${highUs} above the report`);
      assert.ok(highUs - lowUs < Math.max(1, lowUs / 128), `${route} ${metric}: ${lowUs}..${highUs} too wide`);
    }
    // Thresholds near each exact percentile and each bound, with one budget per offset.
    const offsets = [(t: number) => t - 1, (t: number) => t, (t: number) => t + 1];
    const bounds = [(at: number) => probe.percentiles[at]!.lowUs - 1, (at: number) => probe.percentiles[at]!.lowUs,
      (at: number) => probe.percentiles[at]!.highUs, (at: number) => probe.percentiles[at]!.highUs + 1];
    const pick = [...offsets.map(f => (at: number) => f(exact[at]!)), ...bounds];
    for (const threshold of pick) {
      const budget = Object.fromEntries(
        METRICS.map(({ metric }, at) => [`${metric}Us`, Math.max(0, threshold(at))]),
      ) as LatencySloBudget;
      const route = summarizeTelemetryLatencySlo({ parts, budget }).routes[0]!;
      for (const [at, check] of route.checks.entries()) {
        const truth = exact[at]! > check.thresholdUs ? "breached" : "within";
        tally[check.verdict] += 1;
        if (check.verdict !== "indeterminate") assert.equal(check.verdict, truth, `${route.route} ${check.metric}`);
        if (check.lowUs === check.highUs) assert.equal(check.verdict, truth);
      }
      // percentiles.ts judges p50, p90 and p99 of the raw samples the same way.
      const raw = breaches(summarize(values), {
        p50Ms: budget.p50Us!, p90Ms: budget.p90Us!, p99Ms: budget.p99Us!,
      }).map(found => found.metric);
      for (const check of route.checks) {
        if (check.metric === "p95" || check.verdict === "indeterminate") continue;
        assert.equal(raw.includes(check.metric), check.verdict === "breached");
      }
    }
  }
  // Every verdict occurred, so the checks above were not vacuous.
  assert.ok(tally.within > 0 && tally.breached > 0 && tally.indeterminate > 0, JSON.stringify(tally));
});

test("route status and audit status follow the worst verdict", () => {
  // 99 samples of 1,001 us and one of 1,002 us: the p99 rank 99 bucket spans 1,001..1,002.
  const straddle = [...Array.from({ length: 99 }, () => 1_001), 1_002];
  const breachedPart = part("/market/search", [5_000]);
  const undecidedPart = part("/market/discovery", straddle);
  const idlePart = part("/v1/paper/leaderboard", []);
  const metPart = part("/launchpad/discovery", [10]);
  const audit = (parts: LatencySloPart[]) => {
    const summary = summarizeTelemetryLatencySlo({ parts, budget: { p99Us: 1_001 } });
    return [summary.status, ...summary.routes.map(route => `${route.route}=${route.status}`)];
  };
  assert.deepEqual(audit([metPart, idlePart, undecidedPart, breachedPart]), [
    "breached",
    "/launchpad/discovery=met",
    "/market/discovery=indeterminate",
    "/market/search=breached",
    "/v1/paper/leaderboard=no-samples",
  ]);
  assert.equal(audit([metPart, idlePart, undecidedPart])[0], "indeterminate");
  assert.equal(audit([metPart, idlePart])[0], "no-samples");
  assert.equal(audit([idlePart])[0], "no-samples");
  assert.equal(audit([metPart])[0], "met");
  assert.deepEqual(
    summarizeTelemetryLatencySlo({ parts: [undecidedPart], budget: { p99Us: 1_001 } }).routes[0]!.checks,
    [{ metric: "p99", thresholdUs: 1_001, verdict: "indeterminate", lowUs: 1_001, highUs: 1_002 }],
  );
});

test("every API route path keeps its own label", () => {
  const paths = [...new Set(ROUTES.map(route => route.path))];
  const summary = summarizeTelemetryLatencySlo({
    parts: paths.map((path, i) => part(path, [i])),
    budget: { p99Us: 1_000_000 },
  });
  const sorted = [...paths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  assert.deepEqual(summary.routes.map(route => route.route), sorted);
  assert.ok(summary.routes.every(route => route.parts === 1 && route.count === 1 && route.status === "met"));
  assert.equal(summary.status, "met");
});

test("a malformed budget is refused, even with no traffic", () => {
  const parts: LatencySloPart[] = [];
  const run = (budget: unknown) => () => summarizeTelemetryLatencySlo({ parts, budget: budget as LatencySloBudget });
  for (const budget of [null, undefined, [], "p99Us", 5]) {
    assert.throws(run(budget), { name: "TypeError", message: "budget must be an object" });
  }
  assert.throws(run({ p99Ms: 5 }), { name: "RangeError", message: /^budget\.p99Ms is never checked here/ });
  assert.throws(run({ p99Us: 5, p999Us: 6 }), { name: "RangeError", message: /^budget\.p999Us is never checked here/ });
  for (const value of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, "5", null, true]) {
    assert.throws(run({ p90Us: value }), {
      name: "RangeError",
      message: "budget.p90Us must be a nonnegative safe integer of microseconds",
    });
  }
  for (const budget of [{}, { p99Us: undefined }, Object.create(null)]) {
    assert.throws(run(budget), { name: "RangeError", message: "a latency SLO needs at least one budgeted percentile" });
  }
  // The budget is checked first, so a bad budget wins over bad parts.
  assert.throws(() => summarizeTelemetryLatencySlo({ parts: "x" as never, budget: {} }), {
    name: "RangeError", message: "a latency SLO needs at least one budgeted percentile",
  });
  // An inherited threshold would never be judged, so it is refused even next to own ones.
  for (const budget of [Object.create({ p99Us: 1 }), Object.assign(Object.create({ p90Us: 1 }), { p50Us: 7 })]) {
    assert.throws(run(budget), { name: "TypeError", message: /^budget must be a plain object/ });
  }
  // -0 is stored as 0.
  const checked = summarizeTelemetryLatencySlo({ parts, budget: { p50Us: 7, p99Us: -0 } }).budget;
  assert.deepEqual(checked, { p50Us: 7, p99Us: 0 });
  assert.ok(Object.is(checked.p99Us, 0));
});

test("malformed parts and forged histograms are refused", () => {
  const budget = { p99Us: 1_000 };
  const good = part("/market/search", [1]);
  const run = (input: unknown) => () => summarizeTelemetryLatencySlo(input as never);
  for (const input of [null, undefined, "parts", 7]) {
    assert.throws(run(input), { name: "TypeError", message: "input must be an object with parts and a budget" });
  }
  for (const parts of ["x", { length: 1, 0: good }, new Set([good]), undefined]) {
    assert.throws(run({ parts, budget }), { name: "TypeError", message: "parts must be an array of route histograms" });
  }
  const sparse: LatencySloPart[] = [good];
  sparse.length = 2;
  assert.throws(run({ parts: sparse, budget }), {
    name: "RangeError", message: "parts[1] is a hole: a sparse array of parts is refused",
  });
  for (const bad of [null, "/market/search", 3]) {
    assert.throws(run({ parts: [good, bad], budget }), {
      name: "TypeError", message: "parts[1] must be an object with a route and a histogram",
    });
  }
  // Methods that answer like a histogram are not one: only createLatencyHistogram makes them.
  const forged = {
    count: 1, minUs: 1, maxUs: 1, record() {}, percentile: () => 1,
    summary: () => ({ count: 1, minUs: 1, p50Us: 1, p95Us: 1, p99Us: 1, maxUs: 1 }), buckets: () => [],
  };
  for (const histogram of [forged, undefined, {}]) {
    assert.throws(run({ parts: [good, { route: "/market/search", histogram }], budget }), {
      message: "can only merge histograms made by createLatencyHistogram",
    });
  }
});

test("the sample cap applies per route, not across routes", () => {
  const one = histogramOf([500]);
  let full = one;
  for (let i = 0; i < 52; i += 1) full = mergeLatencyHistograms([full, full]);
  assert.equal(full.count, 2 ** 52);
  const budget = { p99Us: 500 };
  const apart = summarizeTelemetryLatencySlo({
    parts: [{ route: "/market/search", histogram: full }, { route: "/market/discovery", histogram: full }],
    budget,
  });
  assert.equal(apart.status, "met");
  assert.deepEqual(apart.routes.map(route => [route.route, route.count]), [
    ["/market/discovery", 2 ** 52],
    ["/market/search", 2 ** 52],
  ]);
  assert.ok(apart.routes.every(route => route.percentiles.every(bound => bound.lowUs === 500 && bound.highUs === 500)));
  assert.throws(() => summarizeTelemetryLatencySlo({
    parts: [{ route: "/market/search", histogram: full }, { route: "/market/search", histogram: full }],
    budget,
  }), { name: "RangeError", message: "latency histogram cannot hold more than Number.MAX_SAFE_INTEGER samples" });
});

test("inputs are left unchanged and the budget is copied", () => {
  const histogram = histogramOf([3, 400, 90_000]);
  const before = { count: histogram.count, buckets: histogram.buckets() };
  const budget = Object.freeze({ p50Us: 1_000 });
  const parts = Object.freeze([Object.freeze({ route: "/market/search", histogram })]);
  const summary = summarizeTelemetryLatencySlo({ parts, budget });
  assert.deepEqual({ count: histogram.count, buckets: histogram.buckets() }, before);
  assert.notEqual(summary.budget, budget);
  assert.deepEqual(summary.budget, { p50Us: 1_000 });
  // The 400 us p50 sits in bucket 400..401, and so cannot pass 1,000 us.
  assert.deepEqual(summary.routes[0]!.checks, [
    { metric: "p50", thresholdUs: 1_000, verdict: "within", lowUs: 400, highUs: 401 },
  ]);
});
