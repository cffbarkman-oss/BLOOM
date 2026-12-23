import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ALPHA_METRICS, ALPHA_METRICS_EXCLUDED, ALPHA_METRIC_SOURCES, ALPHA_ROLES, ALPHA_WAVES, reportAlphaMetrics,
  type AlphaCellRef, type AlphaMetricsInput, type AlphaMetricsReport, type AlphaParticipantCount,
  type AlphaSourceInput,
} from "../src/alpha-metrics.js";
import {
  LATENCY_HISTOGRAM_BUCKETS, LATENCY_HISTOGRAM_EXACT_BELOW_US, LATENCY_HISTOGRAM_RELATIVE_ERROR,
  createLatencyHistogram, mergeLatencyHistograms, type LatencyHistogram,
} from "../src/histogram.js";
import {
  summarizeTelemetryLatencySlo, type LatencySloBudget, type LatencySloMetric, type LatencySloPart,
  type LatencySloRoute,
} from "../src/latency-slo-diagnostics.js";
import { breaches, nearestRank, percentile, summarize, type Budget } from "../src/percentiles.js";

// Synthetic, offline and deterministic: every sample, budget and cohort is invented.
// The neighbouring test files pin single examples. This one pins laws that must hold across modules.

const MAX = Number.MAX_SAFE_INTEGER;
const SEARCH = "/market/search";
const OBJECTIVES: readonly { metric: LatencySloMetric; key: keyof LatencySloBudget; p: number }[] = [
  { metric: "p50", key: "p50Us", p: 50 },
  { metric: "p90", key: "p90Us", p: 90 },
  { metric: "p95", key: "p95Us", p: 95 },
  { metric: "p99", key: "p99Us", p: 99 },
];

function filled(values: readonly number[]): LatencyHistogram {
  const histogram = createLatencyHistogram();
  for (const value of values) histogram.record(value);
  return histogram;
}

function contentsOf(histogram: LatencyHistogram) {
  return { count: histogram.count, minUs: histogram.minUs, maxUs: histogram.maxUs, buckets: histogram.buckets() };
}

const repeated = (value: number, times: number): number[] => Array.from({ length: times }, () => value);

/** The integers 1 to n, so the value at each rank is that rank. */
const ascending = (n: number): number[] => Array.from({ length: n }, (_, i) => i + 1);

/** A fixed linear congruential sequence: the same numbers on every run and every machine. */
function lcgFrom(start: number): () => number {
  let x = start >>> 0;
  return () => {
    x = (Math.imul(x, 1_664_525) + 1_013_904_223) >>> 0;
    return x >>> 8;
  };
}

function ordersOf<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  return items.flatMap((item, at) => ordersOf([...items.slice(0, at), ...items.slice(at + 1)]).map(rest => [item, ...rest]));
}

/** Every way to merge neighbours two at a time until one histogram is left. */
function pairwiseMerges(parts: readonly LatencyHistogram[]): LatencyHistogram[] {
  if (parts.length === 1) return [parts[0]!];
  const results: LatencyHistogram[] = [];
  for (let cut = 1; cut < parts.length; cut += 1) {
    for (const left of pairwiseMerges(parts.slice(0, cut))) {
      for (const right of pairwiseMerges(parts.slice(cut))) results.push(mergeLatencyHistograms([left, right]));
    }
  }
  return results;
}

function searchRoute(values: readonly number[], budget: LatencySloBudget): LatencySloRoute {
  const summary = summarizeTelemetryLatencySlo({ parts: [{ route: SEARCH, histogram: filled(values) }], budget });
  assert.equal(summary.routes.length, 1);
  return summary.routes[0]!;
}

// ---- Histogram: merge laws and the error bound ----

test("all 120 merge trees of four parts give one pinned histogram", () => {
  const parts = [filled([3, 3, 255]), filled([1_000, 257, 256]), createLatencyHistogram(), filled([40_000, 255, 1_003])];
  const trees = ordersOf(parts).flatMap(pairwiseMerges);
  assert.equal(trees.length, 24 * 5, "24 orders with 5 groupings each");
  // By hand: 256 opens a bucket 2 us wide. 1,000 opens one 4 us wide. 40,000 falls inside one 256 us wide.
  const expected = {
    count: 9,
    minUs: 3,
    maxUs: 40_000,
    buckets: [
      { lowUs: 3, highUs: 3, count: 2 },
      { lowUs: 255, highUs: 255, count: 2 },
      { lowUs: 256, highUs: 257, count: 2 },
      { lowUs: 1_000, highUs: 1_003, count: 2 },
      { lowUs: 39_936, highUs: 40_191, count: 1 },
    ],
  };
  // Rank 5 of 9 is the sample 256, which p50 rounds up to 257. Rank 9 is the exact maximum.
  const summary = { count: 9, minUs: 3, p50Us: 257, p95Us: 40_000, p99Us: 40_000, maxUs: 40_000 };
  for (const [at, tree] of trees.entries()) {
    assert.deepEqual(contentsOf(tree), expected, `tree ${at}`);
    assert.deepEqual(tree.summary(), summary, `tree ${at}`);
  }
});

test("merging a part n times weighs it n times, and no sample is lost", () => {
  const next = lcgFrom(0x11_20);
  const parts = [40, 0, 75, 1].map(size => filled(Array.from({ length: size }, () => next() % 5_000_000)));
  const weights = [3, 2, 1, 5];
  const listed = parts.flatMap((part, at) => Array.from({ length: weights[at]! }, () => part));
  const merged = mergeLatencyHistograms(listed);
  assert.equal(merged.count, 3 * 40 + 2 * 0 + 1 * 75 + 5 * 1);
  // Every bucket on its own holds the weighted sum of the counts its parts hold there.
  const countAt = (part: LatencyHistogram, lowUs: number) =>
    part.buckets().find(bucket => bucket.lowUs === lowUs)?.count ?? 0;
  for (const { lowUs, count } of merged.buckets()) {
    assert.equal(count, parts.reduce((sum, part, at) => sum + weights[at]! * countAt(part, lowUs), 0), `bucket ${lowUs}`);
  }
  // Each step of a running merge gains exactly the count of its new part.
  let running = createLatencyHistogram();
  for (const part of listed) {
    const grown = mergeLatencyHistograms([running, part]);
    assert.equal(grown.count, running.count + part.count);
    assert.equal(grown.buckets().reduce((sum, bucket) => sum + bucket.count, 0), grown.count);
    running = grown;
  }
  assert.deepEqual(contentsOf(running), contentsOf(merged));
});

test("the exact range ends at 256 us, and above it the stated error bound is tight", () => {
  // The slow second sample keeps the cap at the maximum out of play, so p50 shows its bucket's top.
  const reported = (us: number) => filled([us, MAX]).percentile(50);
  assert.equal(LATENCY_HISTOGRAM_EXACT_BELOW_US, 256);
  for (let us = 0; us < LATENCY_HISTOGRAM_EXACT_BELOW_US; us += 1) assert.equal(reported(us), us);
  assert.equal(reported(LATENCY_HISTOGRAM_EXACT_BELOW_US), 257, "256 is the first rounded value");

  let ranges = 0;
  for (let low = LATENCY_HISTOGRAM_EXACT_BELOW_US; low < 2 ** 53; low *= 2) {
    // The worst case is the first value of each power-of-two range: one step short of the bound.
    const allowed = low * LATENCY_HISTOGRAM_RELATIVE_ERROR;
    assert.equal(reported(low), low + allowed - 1, `worst case at ${low}`);
    assert.equal(reported(low + allowed - 1), low + allowed - 1, `best case at ${low}`);
    assert.equal(reported(low + allowed), low + 2 * allowed - 1, `second bucket at ${low}`);
    ranges += 1;
  }
  assert.equal(ranges, 45);
  assert.equal(LATENCY_HISTOGRAM_EXACT_BELOW_US + ranges / LATENCY_HISTOGRAM_RELATIVE_ERROR, LATENCY_HISTOGRAM_BUCKETS);
});

test("a merged percentile lies between its parts' percentiles and is not their average", () => {
  // 900 fast and 100 slow samples: the slow worker first shows up at p91 of the merge.
  const fast = filled(repeated(10, 900));
  const slow = filled(repeated(200, 100));
  const both = mergeLatencyHistograms([fast, slow]);
  assert.deepEqual([50, 90, 90.1, 91, 99].map(p => both.percentile(p)), [10, 10, 200, 200, 200]);

  const next = lcgFrom(7);
  let strictlyBetween = 0;
  for (let round = 0; round < 40; round += 1) {
    // Values stay below 256, where the histogram is exact. The two workers differ in size and speed.
    const a = Array.from({ length: 1 + (next() % 60) }, () => next() % 200);
    const b = Array.from({ length: 1 + (next() % 60) }, () => 50 + (next() % 200));
    const merged = mergeLatencyHistograms([filled(a), filled(b)]);
    for (let p = 5; p <= 100; p += 5) {
      const [low, high] = [percentile(a, p), percentile(b, p)].sort((x, y) => x - y) as [number, number];
      const whole = merged.percentile(p);
      assert.equal(whole, percentile([...a, ...b], p), `round ${round} p${p}`);
      assert.ok(low <= whole && whole <= high, `round ${round} p${p}: ${whole} outside ${low}..${high}`);
      if (low < whole && whole < high) strictlyBetween += 1;
    }
  }
  assert.ok(strictlyBetween > 100, `only ${strictlyBetween} strict cases`);
});

// ---- Percentiles: the textbook definition, rank laws and strict budgets ----

test("percentile() is the least sample covering p percent, for every list of up to five samples", () => {
  const alphabet = [2.25, -3.5, 2, 0];
  /** The textbook definition, with no rank in it: 100 * #{v <= x} >= p * n, all in small integers. */
  const byDefinition = (values: readonly number[], p: number): number => {
    const covering = values.filter(x => 100 * values.filter(v => v <= x).length >= p * values.length);
    return Math.min(...covering);
  };
  let lists: number[][] = [[]];
  let checked = 0;
  for (let length = 1; length <= 5; length += 1) {
    lists = lists.flatMap(list => alphabet.map(value => [...list, value]));
    for (const values of lists) {
      for (const p of [1, 20, 21, 25, 33, 34, 40, 50, 51, 60, 66, 67, 75, 80, 81, 90, 99, 100]) {
        assert.equal(percentile(values, p), byDefinition(values, p), `p${p} of [${values}]`);
      }
      assert.deepEqual(summarize(values), {
        count: length,
        min: Math.min(...values),
        p50: byDefinition(values, 50),
        p90: byDefinition(values, 90),
        p99: byDefinition(values, 99),
        max: Math.max(...values),
      });
      checked += 1;
    }
  }
  assert.equal(checked, 4 + 16 + 64 + 256 + 1_024);
});

test("ranks add up exactly, from one sample to 2^53 - 1", () => {
  const sizes = [...ascending(120), 2 ** 52 - 1, 2 ** 52, MAX - 291, MAX - 191, MAX - 100];
  for (const n of sizes) {
    for (let p = 1; p <= 100; p += 1) {
      // A hundred more samples move the p-th percentile up by exactly p ranks.
      assert.equal(nearestRank(p, n + 100) - nearestRank(p, n), p, `p${p} of ${n} + 100`);
      // One more sample moves it by one rank at most, and never back.
      const step = nearestRank(p, n + 1) - nearestRank(p, n);
      assert.ok(step === 0 || step === 1, `p${p} of ${n} + 1 moved ${step}`);
    }
  }
  // Split between two workers, the two ranks sum to the whole rank or to exactly one more.
  const seen = [0, 0];
  for (const [a, b] of [[1, 1], [7, 13], [50, 50], [99, 1], [2 ** 52 - 1, 2 ** 52], [MAX - 33, 33]] as const) {
    for (let p = 1; p <= 100; p += 1) {
      const extra = nearestRank(p, a) + nearestRank(p, b) - nearestRank(p, a + b);
      assert.ok(extra === 0 || extra === 1, `p${p} of ${a} + ${b}: ${extra}`);
      seen[extra]! += 1;
    }
  }
  assert.ok(seen.every(times => times > 0), "both outcomes occur");
});

test("summarize, the histogram and the audit use one rank, and p99 is the maximum below 100 samples", () => {
  // From 100 / (100 - p) samples on, the percentile is no longer the maximum.
  const leavesMaximumAt: Record<LatencySloMetric, number> = { p50: 2, p90: 10, p95: 20, p99: 100 };
  for (let n = 1; n <= 130; n += 1) {
    // Every value equals its rank and is below 256, so all three must report the rank itself.
    const values = ascending(n).reverse();
    const raw = summarize(values);
    const bounded = filled(values).summary();
    const audited = searchRoute(values, { p50Us: 0 }).percentiles;
    assert.deepEqual(audited.map(({ metric }) => metric), ["p50", "p90", "p95", "p99"]);
    for (const { metric, rank, lowUs, highUs } of audited) {
      const p = Number(metric.slice(1));
      assert.equal(rank, nearestRank(p, n), `${metric} of ${n}`);
      assert.deepEqual([lowUs, highUs], [rank, rank], `${metric} of ${n}`);
      assert.equal(rank === n, n < leavesMaximumAt[metric], `${metric} of ${n} against the maximum`);
    }
    const [p50, p90, p95, p99] = audited.map(({ rank }) => rank);
    assert.deepEqual([raw.p50, raw.p90, raw.p99], [p50, p90, p99]);
    assert.deepEqual([bounded.p50Us, bounded.p95Us, bounded.p99Us], [p50, p95, p99]);
    // A millisecond apart, no two samples share a bucket. Only the two extremes are then known exactly.
    for (const { metric, rank, lowUs, highUs } of searchRoute(values.map(us => us * 1_000 + 1), { p50Us: 0 }).percentiles) {
      assert.ok(lowUs <= rank * 1_000 + 1 && rank * 1_000 + 1 <= highUs, `${metric} of ${n} spread out`);
      assert.equal(lowUs === highUs, rank === 1 || rank === n, `${metric} of ${n} spread out: ${lowUs}..${highUs}`);
    }
  }
});

test("breaches() is strict to the last bit in every one of 64 budget mixes", () => {
  // Doubles in (1, 2) are spaced by exactly Number.EPSILON. No smaller change to a budget exists there.
  const summary = summarize([1.02, 1.04, 1.06, 1.08, 1.1, 1.2, 1.3, 1.4, 1.5, 1.9]);
  assert.deepEqual([summary.p50, summary.p90, summary.p99], [1.1, 1.5, 1.9]);
  const steps = [undefined, -1, 0, 1];
  let found = 0;
  for (const p50 of steps) {
    for (const p90 of steps) {
      for (const p99 of steps) {
        const budget: Budget = {};
        const expected: { metric: string; budgetMs: number; actualMs: number }[] = [];
        // Keys go in from p99 to p50, yet breaches always come out from p50 to p99.
        for (const [metric, step] of [["p99", p99], ["p90", p90], ["p50", p50]] as const) {
          if (step === undefined) continue;
          const actualMs = summary[metric];
          const budgetMs = actualMs + step * Number.EPSILON;
          assert.equal(Math.sign(budgetMs - actualMs), step, "the step is not lost to rounding");
          budget[`${metric}Ms`] = budgetMs;
          if (step === -1) expected.unshift({ metric, budgetMs, actualMs });
        }
        const actual = breaches(summary, budget);
        assert.deepEqual(actual, expected, JSON.stringify(budget));
        found += actual.length;
      }
    }
  }
  assert.equal(found, 3 * 16, "each metric breaches in a quarter of the mixes");
});

test("breaches() and the audit both refuse a budget key they never check", () => {
  // `Budget` has no p95Ms. Ignoring one would return an empty list, "within budget", with nothing checked.
  const summary = summarize(ascending(100));
  const refusal = { name: "Error", message: /^budget\.p95Ms is never checked here/ };
  assert.throws(() => breaches(summary, { p95Ms: 1 } as Budget), refusal);
  // A real breach next to the unknown key is not reported on its own: the whole budget is refused.
  assert.throws(() => breaches(summary, { p95Ms: 1, p99Ms: 98 } as Budget), refusal);
  assert.deepEqual(breaches(summary, { p99Ms: 98 }), [{ metric: "p99", budgetMs: 98, actualMs: 99 }]);
  assert.throws(() => searchRoute(ascending(100), { p95Ms: 1 } as LatencySloBudget), /budget\.p95Ms is never checked here/);
  // An empty budget still differs: breaches() bounds nothing, while the audit wants an objective.
  assert.deepEqual(breaches(summary, {}), []);
  assert.throws(() => searchRoute(ascending(100), {}), /at least one budgeted percentile/);
});

// ---- Latency SLO audit: verdict bands, budgets and workers ----

/** Bucket bounds that hold p50, p90, p95 and p99 of BANDED, each bucket wider than the last. */
const BANDS = [
  { low: 256, high: 257 }, { low: 1_000, high: 1_003 },
  { low: 2 ** 20, high: 2 ** 20 + 2 ** 13 - 1 }, { low: 2 ** 40, high: 2 ** 40 + 2 ** 33 - 1 },
] as const;
/** 200 samples that put ranks 100, 180, 190 and 198 at the lowest value of those four buckets. */
const BANDED: readonly number[] = [
  ...repeated(BANDS[0].low, 100), ...repeated(BANDS[1].low, 80), ...repeated(BANDS[2].low, 10),
  ...repeated(BANDS[3].low, 8), ...repeated(2 ** 50, 2),
];

test("verdicts flip exactly at the bucket bounds for p50, p90, p95 and p99", () => {
  for (const [at, { metric, key, p }] of OBJECTIVES.entries()) {
    const { low, high } = BANDS[at]!;
    assert.equal(percentile([...BANDED], p), low);
    const verdictAt = (thresholdUs: number) => {
      const { checks, status } = searchRoute(BANDED, { [key]: thresholdUs });
      const verdict = checks[0]!.verdict;
      assert.deepEqual(checks, [{ metric, thresholdUs, verdict, lowUs: low, highUs: high }]);
      assert.equal(status, verdict === "within" ? "met" : verdict);
      return verdict;
    };
    // The raw value meets a threshold of `low`, but the histogram cannot prove it until `high`.
    assert.deepEqual([0, low - 1, low, high - 1, high, MAX].map(verdictAt),
      ["breached", "breached", "indeterminate", "indeterminate", "within", "within"], metric);
  }
});

test("the exact minimum and maximum narrow a middle rank inside every wide bucket", () => {
  let ranges = 0;
  for (let low = 512; low < 2 ** 53; low *= 2) {
    // All samples share the first bucket of the range, and none sits on either of its bounds.
    const [minUs, maxUs] = [low + 1, low + low * LATENCY_HISTOGRAM_RELATIVE_ERROR - 2];
    const values = [...repeated(minUs, 50), ...repeated(maxUs, 50)];
    const histogram = filled(values);
    assert.deepEqual(histogram.buckets(), [{ lowUs: minUs - 1, highUs: maxUs + 1, count: 100 }]);
    const parts = [{ route: SEARCH, histogram }];
    for (const [thresholdUs, verdict] of [
      // The bare bucket could settle neither the first threshold nor the last one.
      [minUs - 1, "breached"], [minUs, "indeterminate"], [maxUs - 1, "indeterminate"], [maxUs, "within"],
    ] as const) {
      const budget = { p50Us: thresholdUs, p90Us: thresholdUs, p95Us: thresholdUs, p99Us: thresholdUs };
      // At 512 us the two samples are neighbours, so `minUs` and `maxUs - 1` are the same threshold.
      assert.deepEqual(summarizeTelemetryLatencySlo({ parts, budget }).routes[0]!.checks,
        OBJECTIVES.map(({ metric }) => ({ metric, thresholdUs, verdict, lowUs: minUs, highUs: maxUs })), `range ${low}`);
    }
    ranges += 1;
  }
  assert.equal(ranges, 44);
});

test("a status is the worst of its members, over 81 verdict mixes and 15 route mixes", () => {
  // Inside one route: every way to give p50, p90, p95 and p99 one of three verdicts each.
  const verdicts = ["breached", "indeterminate", "within"] as const;
  const tally = { breached: 0, indeterminate: 0, met: 0 };
  for (let mix = 0; mix < 3 ** OBJECTIVES.length; mix += 1) {
    const levels = OBJECTIVES.map((_, at) => Math.floor(mix / 3 ** at) % 3);
    const budget: LatencySloBudget = Object.fromEntries(OBJECTIVES.map(({ key }, at) => {
      const { low, high } = BANDS[at]!;
      return [key, [low - 1, low, high][levels[at]!]!];
    }));
    const { checks, status } = searchRoute(BANDED, budget);
    assert.deepEqual(checks.map(({ verdict }) => verdict), levels.map(level => verdicts[level]!), `mix ${mix}`);
    const worst = (["breached", "indeterminate", "met"] as const)[Math.min(...levels)]!;
    assert.equal(status, worst, `mix ${mix}`);
    tally[worst] += 1;
  }
  assert.deepEqual(tally, { breached: 81 - 16, indeterminate: 16 - 1, met: 1 });

  // Across routes, listed from worst to best. The labels sort the other way round, so order cannot decide.
  const members = [
    { status: "breached", route: "/v1/paper/leaderboard", values: [900] },
    { status: "indeterminate", route: "/market/search", values: [256, 256, 256, 257] },
    { status: "no-samples", route: "/market/discovery", values: [] },
    { status: "met", route: "/launchpad/discovery", values: [3] },
  ] as const;
  const auditOf = (chosen: readonly (typeof members)[number][]) => summarizeTelemetryLatencySlo({
    parts: chosen.map(({ route, values }) => ({ route, histogram: filled(values) })), budget: { p50Us: 256 },
  });
  for (let mask = 1; mask < 16; mask += 1) {
    const chosen = members.filter((_, bit) => (mask & (1 << bit)) !== 0);
    for (const listed of [chosen, [...chosen].reverse()]) {
      const summary = auditOf(listed);
      assert.equal(summary.status, chosen[0]!.status, `mask ${mask}`);
      assert.deepEqual(summary.routes.map(({ route, status }) => ({ route, status })),
        [...chosen].reverse().map(({ route, status }) => ({ route, status })), `mask ${mask}`);
    }
  }
  assert.equal(auditOf([]).status, "no-samples");
});

test("below 256 us the audit and breaches() judge every threshold alike", () => {
  const next = lcgFrom(2_024);
  const values = [0, ...Array.from({ length: 198 }, () => next() % LATENCY_HISTOGRAM_EXACT_BELOW_US), 255];
  const raw = summarize(values);
  assert.ok(raw.p50 < raw.p90 && raw.p90 < raw.p99, "three different percentiles");
  for (let threshold = 0; threshold <= LATENCY_HISTOGRAM_EXACT_BELOW_US; threshold += 1) {
    const { checks } = searchRoute(values, { p50Us: threshold, p90Us: threshold, p99Us: threshold });
    const found = breaches(raw, { p50Ms: threshold, p90Ms: threshold, p99Ms: threshold });
    assert.ok(checks.every(({ verdict }) => verdict !== "indeterminate"), `threshold ${threshold}`);
    assert.deepEqual(
      checks.filter(({ verdict }) => verdict === "breached")
        .map(({ metric, lowUs }) => ({ metric, budgetMs: threshold, actualMs: lowUs })),
      found,
      `threshold ${threshold}`,
    );
  }
  // One microsecond further the two part ways: the raw p50 of 256 holds, the audit cannot tell.
  const edge = [0, 256, 256, 999];
  assert.deepEqual(breaches(summarize(edge), { p50Ms: 256 }), []);
  assert.equal(searchRoute(edge, { p50Us: 256 }).status, "indeterminate");
});

test("each of the 15 budget subsets is judged on its own percentiles only", () => {
  // Over 1..100 us, p50 and p99 are each budgeted 1 us too low. The p90 and p95 budgets hold exactly.
  const thresholds: Required<LatencySloBudget> = { p50Us: 49, p90Us: 90, p95Us: 95, p99Us: 98 };
  const statuses = { met: 0, breached: 0 };
  for (let mask = 1; mask < 16; mask += 1) {
    const chosen = OBJECTIVES.filter((_, bit) => (mask & (1 << bit)) !== 0);
    // The keys are written in reverse, so the order of the checks cannot come from the budget.
    const budget: LatencySloBudget = Object.fromEntries([...chosen].reverse().map(({ key }) => [key, thresholds[key]]));
    const route = searchRoute(ascending(100), budget);
    assert.deepEqual(route.percentiles, OBJECTIVES.map(({ metric, p }) => ({ metric, rank: p, lowUs: p, highUs: p })));
    assert.deepEqual(route.checks.map(({ metric, thresholdUs, verdict }) => [metric, thresholdUs, verdict]),
      chosen.map(({ metric, key }) => [metric, thresholds[key], key === "p50Us" || key === "p99Us" ? "breached" : "within"]));
    const status = chosen.some(({ key }) => key === "p50Us" || key === "p99Us") ? "breached" : "met";
    assert.equal(route.status, status, `mask ${mask}`);
    statuses[status] += 1;
  }
  assert.deepEqual(statuses, { met: 3, breached: 12 });
});

test("the number of workers changes nothing but the parts field", () => {
  const next = lcgFrom(99);
  const values = Array.from({ length: 90 }, () => next() % 3_000_000);
  const budget = { p50Us: 1_500_000, p90Us: 2_000_000, p95Us: 2_999_999, p99Us: 3_100_000 };
  const single = searchRoute(values, budget);
  assert.deepEqual([single.parts, single.count], [1, 90]);
  // Ninety workers time one request each. A hundred leave ten idle, and idle workers add no samples.
  for (const workers of [2, 7, 90, 100]) {
    const parts: LatencySloPart[] = Array.from({ length: workers }, (_, worker) => ({
      route: SEARCH,
      histogram: filled(values.filter((_value, at) => at % workers === worker)),
    }));
    const { routes } = summarizeTelemetryLatencySlo({ parts, budget });
    assert.deepEqual(routes, [{ ...single, parts: workers }], `${workers} workers`);
  }
});

// ---- Alpha metrics: the reported grid and what stays out of it ----

const CELLS: readonly AlphaCellRef[] = ALPHA_WAVES.flatMap(({ wave }) => ALPHA_ROLES.map(({ role }) => ({ wave, role })));

function alphaInput(sources: readonly AlphaSourceInput[], cells?: readonly AlphaParticipantCount[]): AlphaMetricsInput {
  return { synthetic: true, participants: cells ? { state: "observed", cells } : null, sources };
}

function accepted(value: AlphaMetricsInput): AlphaMetricsReport {
  const report = reportAlphaMetrics(value);
  assert.ok(report !== null, "the input is well formed");
  return report;
}

/** One row per wave, role, measure and source of a report, in report order. */
function evidenceRows(report: AlphaMetricsReport) {
  return report.waves.flatMap(({ wave, roles }) => roles.flatMap(({ role, metrics }) =>
    metrics.flatMap(({ id, sources }) => sources.map(({ source, state }) => ({ wave, role, id, source, state })))));
}

test("an attested cell of a source is observed there and in no other cell", () => {
  const grid = CELLS.flatMap(({ wave, role }) => ALPHA_METRICS.flatMap(({ id, sources }) =>
    sources.map(source => ({ wave, role, id, source }))));
  for (const source of ALPHA_METRIC_SOURCES) {
    for (const cell of CELLS) {
      const report = accepted(alphaInput([{ source, state: "observed", cells: [cell] }]));
      // The report always covers the full grid, in the order of the constants, beside the plan.
      assert.deepEqual(report.waves.map(({ wave, planned }) => ({ wave, participants: planned })), ALPHA_WAVES);
      assert.deepEqual(evidenceRows(report), grid.map(row => ({
        ...row,
        state: row.source !== source ? "unavailable"
          : row.wave === cell.wave && row.role === cell.role ? "observed" : "unknown",
      })));
      // A measure is observed only when this is its one source and no term is undefined.
      const observed = report.waves.flatMap(({ wave, roles }) => roles.flatMap(({ role, metrics }) =>
        metrics.filter(({ state }) => state === "observed").map(({ id }) => ({ wave, role, id }))));
      const complete = ALPHA_METRICS.filter(({ sources, undefinedTerm }) =>
        sources.every(needed => needed === source) && undefinedTerm === null);
      assert.deepEqual(observed, complete.map(({ id }) => ({ ...cell, id })));
    }
  }
});

test("a measure is only as good as its weakest source, over all 81 mixes of four sources", () => {
  // Listed from weakest to strongest. Only M12 to M15 read any of these.
  const states = ["unavailable", "unknown", "observed"] as const;
  const sources = ["ai_meter", "provider_prices", "provider_invoices", "data_call_counters"] as const;
  const measures = ALPHA_METRICS.filter(definition => definition.sources.some(source => sources.some(own => own === source)));
  assert.deepEqual(measures.map(({ id }) => id), ["M12", "M13", "M14", "M15"]);
  const tally = { unavailable: 0, unknown: 0, observed: 0 };
  for (let mix = 0; mix < 3 ** sources.length; mix += 1) {
    const levels = sources.map((_, at) => Math.floor(mix / 3 ** at) % 3);
    const report = accepted(alphaInput(sources.map((source, at): AlphaSourceInput => {
      const state = states[levels[at]!]!;
      return state === "observed" ? { source, state, cells: CELLS } : { source, state };
    })));
    for (const { id, sources: needed, undefinedTerm } of measures) {
      const weakest = Math.min(...needed.map(source => levels[sources.findIndex(own => own === source)]!));
      const expected = undefinedTerm === null ? states[weakest]! : "unavailable";
      for (const { roles } of report.waves) {
        for (const { metrics } of roles) {
          assert.equal(metrics.find(metric => metric.id === id)!.state, expected, `${id} in mix ${mix}`);
        }
      }
      tally[expected] += 1;
    }
  }
  // M12 and M13 split 45, 27 and 9. M14 splits evenly. M15 has an undefined term and is always unavailable.
  assert.deepEqual(tally, { unavailable: 2 * 45 + 27 + 81, unknown: 2 * 27 + 27, observed: 2 * 9 + 27 });
});

test("input order never changes the alpha report", () => {
  const sources = ALPHA_METRIC_SOURCES.map((source, at): AlphaSourceInput =>
    at % 5 === 0 ? { source, state: "unknown" }
      : at % 5 === 1 ? { source, state: "unavailable" }
        : { source, state: "observed", cells: CELLS.filter((_, cell) => (cell + at) % 3 !== 0) });
  const people = CELLS.map(({ wave, role }, at): AlphaParticipantCount => ({ wave, role, count: wave * (1 + (at % 4)) }));
  const forward = accepted(alphaInput(sources, people));
  // Observed people never replace the planned size of a wave.
  assert.deepEqual(forward.waves.map(({ wave, planned }) => ({ wave, participants: planned })), ALPHA_WAVES);
  assert.deepEqual(forward.waves.map(({ participants }) => participants.count), [10, 20, 30]);
  assert.deepEqual([...new Set(evidenceRows(forward).map(({ state }) => state))].sort(), ["observed", "unavailable", "unknown"]);
  const backward = [...sources].reverse().map((input): AlphaSourceInput =>
    input.state === "observed" ? { ...input, cells: [...input.cells].reverse() } : input);
  const rotated = [...sources.slice(5), ...sources.slice(0, 5)];
  const reorderings = [
    alphaInput(backward, [...people].reverse()),
    alphaInput(rotated, [...people.slice(7), ...people.slice(0, 7)]),
  ];
  // Comparing text pins the order of every list and field too.
  for (const reordered of reorderings) assert.equal(JSON.stringify(accepted(reordered)), JSON.stringify(forward));
});

test("a role never shrinks from one wave to a later one, for every pair of waves", () => {
  let pairs = 0;
  for (const { role } of ALPHA_ROLES) {
    const other = ALPHA_ROLES.find(plan => plan.role !== role)!.role;
    for (const [at, { wave: early }] of ALPHA_WAVES.entries()) {
      for (const { wave: late } of ALPHA_WAVES.slice(at + 1)) {
        const first = { wave: early, role, count: 5 };
        const verdictOn = (second: AlphaParticipantCount) =>
          [[first, second], [second, first]].map(cells => reportAlphaMetrics(alphaInput([], cells)) !== null);
        assert.deepEqual(verdictOn({ wave: late, role, count: 5 }), [true, true], `${role} ${early} to ${late}: equal`);
        assert.deepEqual(verdictOn({ wave: late, role, count: 4 }), [false, false], `${role} ${early} to ${late}: one fewer`);
        // The rule holds per role: a small count of another role is no fall.
        assert.deepEqual(verdictOn({ wave: late, role: other, count: 4 }), [true, true], `${other} beside ${role}`);
        pairs += 1;
      }
    }
  }
  assert.equal(pairs, 4 * 3);
});

test("the ALPHA_ROLES cohorts fill the last wave exactly, and one person more is refused", () => {
  const last = ALPHA_WAVES.at(-1)!;
  const cohort = ALPHA_ROLES.map((plan): AlphaParticipantCount => ({ wave: last.wave, role: plan.role, count: plan.cohort }));
  assert.deepEqual(accepted(alphaInput([], cohort)).waves.at(-1)!.participants, { state: "observed", count: last.participants });
  for (const extra of ALPHA_ROLES) {
    const over = cohort.map(cell => (cell.role === extra.role ? { ...cell, count: cell.count + 1 } : cell));
    assert.equal(reportAlphaMetrics(alphaInput([], over)), null, `one more ${extra.role}`);
  }
  // Current behaviour, pinned on purpose: only the size of a wave is a limit. All 60 people may share one
  // role, far past its planned cohort of 5 to 30, and the report does not flag it.
  assert.ok(ALPHA_ROLES.every(plan => plan.cohort < last.participants));
  for (const { wave, participants } of ALPHA_WAVES) {
    for (const { role } of ALPHA_ROLES) {
      const alone = accepted(alphaInput([], [{ wave, role, count: participants }]));
      const row = alone.waves.find(found => found.wave === wave)!.roles.find(found => found.role === role)!;
      assert.deepEqual(row.participants, { state: "observed", count: participants });
      const over = alphaInput([], [{ wave, role, count: participants + 1 }]);
      assert.equal(reportAlphaMetrics(over), null, `${role} in wave ${wave}`);
    }
  }
});

test("every excluded measure is refused as input and absent from definitions and reports", () => {
  const everything = ALPHA_METRIC_SOURCES.map((source): AlphaSourceInput => ({ source, state: "observed", cells: CELLS }));
  const { excluded, ...rest } = accepted(alphaInput(everything));
  assert.deepEqual(excluded, ALPHA_METRICS_EXCLUDED);
  const reported = JSON.stringify([rest, ALPHA_METRICS, ALPHA_METRIC_SOURCES]).toLowerCase();
  // Driven by the list itself, so a measure excluded later is covered without an edit here.
  assert.ok(ALPHA_METRICS_EXCLUDED.length >= 5);
  const asSource = (name: string) => [
    alphaInput([{ source: name, state: "unknown" } as AlphaSourceInput]),
    alphaInput([{ source: name, state: "observed", cells: CELLS } as AlphaSourceInput]),
  ];
  const asRole = (name: string) => [
    alphaInput([], [{ wave: 1, role: name, count: 0 } as AlphaParticipantCount]),
    alphaInput([{ source: "survey_answers", state: "observed", cells: [{ wave: 1, role: name } as AlphaCellRef] }]),
  ];
  // The same shapes pass with real names, so only the name can cause a refusal below.
  for (const shape of [...asSource("survey_answers"), ...asRole("creator")]) accepted(shape);
  for (const measure of ALPHA_METRICS_EXCLUDED) {
    for (const name of [measure, measure.replaceAll(" ", "_")]) {
      assert.ok(!reported.includes(name), `${name} is reported`);
      const asField = { ...alphaInput([]), [name]: 0 };
      for (const shape of [...asSource(name), ...asRole(name), asField]) assert.equal(reportAlphaMetrics(shape), null, name);
    }
  }
});

test("alpha measures, sources, roles and excluded measures never become latency routes", () => {
  const names = [
    ...ALPHA_METRICS.flatMap(({ id, name }) => [id, name]),
    ...ALPHA_METRIC_SOURCES,
    ...ALPHA_ROLES.map(({ role }) => role),
    ...ALPHA_METRICS_EXCLUDED,
  ];
  assert.equal(new Set(names).size, names.length);
  // Half the names come as a path, since only a listed path may keep its label.
  const parts = names.map((name, at): LatencySloPart => ({ route: at % 2 === 0 ? name : `/${name}`, histogram: filled([at]) }));
  const summary = summarizeTelemetryLatencySlo({
    parts: [...parts, { route: SEARCH, histogram: filled([5]) }],
    budget: { p99Us: 250 },
  });
  assert.deepEqual(summary.routes.map(({ route, parts: merged, count }) => [route, merged, count]),
    [[SEARCH, 1, 1], ["<unmatched>", names.length, names.length]]);
  const text = JSON.stringify(summary);
  for (const name of names) assert.ok(!text.includes(name), `${name} leaked into the audit`);
  for (const { id } of ALPHA_METRICS) {
    assert.throws(() => searchRoute([1], { [id]: 1 } as LatencySloBudget), { name: "RangeError" }, id);
  }
});
