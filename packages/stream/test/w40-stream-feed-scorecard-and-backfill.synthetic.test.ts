import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { auditBackfillPlan } from "../src/backfill-audit.js";
import type { BackfillSink } from "../src/backfill-run.js";
import type { EventEnvelopeLike, SlotRange } from "../src/backfill.js";
import type { FeedMeasurement, FeedScorecard, StreamBenchmark } from "../src/benchmark.js";
import type { EventSource } from "../src/events.js";
import type { GapCounts, GapDetector } from "../src/gaps.js";
import { BackfillProgress, createGapDetector, runBackfill, scoreFeeds, summarizeStream, ThroughputMeter } from "../src/index.js";

// Synthetic feeds, slots and events only: no provider, no network, no clock. Property runs use a fixed seed.
const SEED = 20261229;

// ---------------------------------------------------------------- rate

test("a rate over no elapsed time is null, in the meter and in JSON", () => {
  const instant = { eventTimeMs: 990, receivedAtMs: 1_000 };
  const meter = new ThroughputMeter();
  for (const samples of [[instant], [instant, { ...instant }, { eventTimeMs: 1_400, receivedAtMs: 1_000 }]]) {
    const summary = summarizeStream(samples);
    assert.equal(summary.durationMs, 0);
    assert.equal(summary.eventsPerSecond, null);
    assert.match(JSON.stringify(summary), /"durationMs":0,"eventsPerSecond":null,/);
  }
  meter.record(990, 1_000);
  assert.equal(meter.summary().eventsPerSecond, null);
  meter.record(1_490, 1_500);
  assert.equal(meter.summary().eventsPerSecond, 2);
});

// ---------------------------------------------------------------- scorecard

/** A summary with only the compared fields varied; the other fields stay plausible. */
function benchmark(count: number, clockSkewCount: number, lagP95Ms: number | null): StreamBenchmark {
  return { count, durationMs: 1_000, eventsPerSecond: count - 1, lagP50Ms: lagP95Ms, lagP95Ms, lagMaxMs: lagP95Ms, clockSkewCount, maxGapMs: 10 };
}

/** Hand-made gap counts without repeats or late arrivals. */
function gapCounts(observations: number, detected: number): NonNullable<FeedMeasurement["gaps"]> {
  return { observations, detected, duplicates: 0, late: 0 };
}

function feed(source: string, lagP95Ms: number | null, detected: number, clockSkewCount = 0): FeedMeasurement {
  return { source, benchmark: benchmark(100, clockSkewCount, lagP95Ms), gaps: gapCounts(101, detected) };
}

function order(card: FeedScorecard): string[] {
  return card.ranked.map(({ source }) => source);
}

test("measured synthetic feeds are ranked on lag, gaps and skew from the summary and the gap counts", () => {
  const detector = createGapDetector();
  const measure = (source: EventSource, slots: number[], lags: number[]): FeedMeasurement => {
    for (const slot of slots) detector.observe({ source, slot });
    const samples = lags.map((lag, index) => ({ eventTimeMs: 1_000 + index * 100 - lag, receivedAtMs: 1_000 + index * 100 }));
    return { source, benchmark: summarizeStream(samples), gaps: detector.counts(source) };
  };
  const card = scoreFeeds([
    measure("raydium", [1, 2, 9, 10, 20], [5, 6, 7, 8]),
    measure("pumpswap", [1, 2, 3, 4, 5], [40, 41, 42, -3]),
    measure("bags", [1, 2, 3, 4, 5], [10, 11, 12, 13]),
    measure("meteora", [1, 2, 3, 4, 5], [-1, -2, -3, 1]),
  ]);
  assert.deepEqual(card, {
    ranked: [
      { source: "bags", rank: 1, figures: { samples: 4, lagP95Ms: 13, gapRate: 0, skewShare: 0 }, places: { lag: 2, gaps: 1, skew: 1 } },
      { source: "raydium", rank: 2, figures: { samples: 4, lagP95Ms: 8, gapRate: 0.5, skewShare: 0 }, places: { lag: 1, gaps: 3, skew: 1 } },
      { source: "pumpswap", rank: 3, figures: { samples: 4, lagP95Ms: 42, gapRate: 0, skewShare: 0.25 }, places: { lag: 3, gaps: 1, skew: 3 } },
    ],
    refused: [
      { source: "meteora", refusals: ["mostly-skewed"], figures: { samples: 4, lagP95Ms: 1, gapRate: 0, skewShare: 0.75 } },
    ],
  });
});

test("a feed without evidence is refused with every reason and null for unknown figures", () => {
  const tracked = gapCounts(101, 0);
  const allSkewed = summarizeStream([{ eventTimeMs: 1_010, receivedAtMs: 1_000 }]);
  const card = scoreFeeds([
    { source: "silent", benchmark: null, gaps: null },
    { source: "skewed", benchmark: allSkewed, gaps: tracked },
    { source: "overflowed", benchmark: benchmark(10, 0, null), gaps: tracked },
    { source: "untracked", benchmark: benchmark(10, 0, 5), gaps: null },
    { source: "one-observation", benchmark: benchmark(10, 0, 5), gaps: gapCounts(1, 0) },
    { source: "no-observation", benchmark: benchmark(10, 0, 5), gaps: gapCounts(0, 0) },
    { source: "only-repeats", benchmark: benchmark(10, 0, 5), gaps: { observations: 5, detected: 0, duplicates: 3, late: 1 } },
    { source: "worst-but-measured", benchmark: benchmark(2, 1, 9_000), gaps: gapCounts(2, 1) },
  ]);
  assert.deepEqual(card.refused, [
    { source: "no-observation", refusals: ["gaps-unknown"], figures: { samples: 10, lagP95Ms: 5, gapRate: null, skewShare: 0 } },
    { source: "one-observation", refusals: ["gaps-unknown"], figures: { samples: 10, lagP95Ms: 5, gapRate: null, skewShare: 0 } },
    { source: "only-repeats", refusals: ["gaps-unknown"], figures: { samples: 10, lagP95Ms: 5, gapRate: null, skewShare: 0 } },
    { source: "overflowed", refusals: ["lag-unknown"], figures: { samples: 10, lagP95Ms: null, gapRate: 0, skewShare: 0 } },
    { source: "silent", refusals: ["lag-unknown", "gaps-unknown"], figures: { samples: 0, lagP95Ms: null, gapRate: null, skewShare: null } },
    { source: "skewed", refusals: ["lag-unknown", "mostly-skewed"], figures: { samples: 1, lagP95Ms: null, gapRate: 0, skewShare: 1 } },
    { source: "untracked", refusals: ["gaps-unknown"], figures: { samples: 10, lagP95Ms: 5, gapRate: null, skewShare: 0 } },
  ]);
  // Refused feeds take no place, so the only measured feed is first at everything it was measured on.
  assert.deepEqual(card.ranked, [{
    source: "worst-but-measured", rank: 1, figures: { samples: 2, lagP95Ms: 9_000, gapRate: 1, skewShare: 0.5 }, places: { lag: 1, gaps: 1, skew: 1 },
  }]);
  assert.deepEqual(scoreFeeds([]), { ranked: [], refused: [] });
});

test("a feed that repeats numbered messages scores the same on gaps as one that does not", () => {
  const detector = createGapDetector();
  // Each feed sends 100 numbered messages and loses every tenth. `resent` and `recovered` say how often it resends a
  // delivered message and how often it sends the lost one afterwards.
  const measure = (source: EventSource, resent: number, recovered: number): FeedMeasurement => {
    const deliver = (sequence: number) => detector.observe({ source, slot: 1_000 + sequence, sequence });
    for (let sequence = 0; sequence < 100; sequence += 1) {
      if (sequence % 10 === 5) continue;
      for (let copy = 0; copy <= resent; copy += 1) deliver(sequence);
      if (sequence % 10 === 6) for (let copy = 0; copy < recovered; copy += 1) deliver(sequence - 1);
    }
    return { source, benchmark: benchmark(90, 0, 5), gaps: detector.counts(source) };
  };
  const feeds = [measure("bags", 0, 0), measure("meteora", 1, 0), measure("pumpfun", 0, 20), measure("raydium", 3, 2)];
  assert.deepEqual(feeds.map(({ gaps }) => [gaps?.observations, gaps?.detected, gaps?.duplicates, gaps?.late]), [
    [90, 10, 0, 0], [180, 10, 90, 0], [290, 10, 0, 200], [380, 10, 270, 20],
  ]);
  const card = scoreFeeds(feeds);
  assert.deepEqual(order(card), ["bags", "meteora", "pumpfun", "raydium"], "tied feeds are listed by name");
  for (const { source, figures, places } of card.ranked) {
    assert.equal(figures.gapRate, 10 / 89, source);
    assert.equal(places.gaps, 1, source);
  }
});

test("exactly half skewed is still ranked and one more skewed sample is refused", () => {
  assert.deepEqual(order(scoreFeeds([feed("half", 5, 0, 50)])), ["half"]);
  const over = scoreFeeds([feed("over", 5, 0, 51)]);
  assert.deepEqual(over.ranked, []);
  assert.deepEqual(over.refused[0]?.refusals, ["mostly-skewed"]);
});

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length === 0) return [[]];
  return items.flatMap((item, at) => permutations([...items.slice(0, at), ...items.slice(at + 1)]).map((rest) => [item, ...rest]));
}

test("ties break on lag, then gaps, then name, for every input order given", () => {
  // Every pair below has the same sum of places inside its own set.
  const cases: Array<[label: string, feeds: FeedMeasurement[], expected: string[]]> = [
    ["lag before gaps", [feed("a-gappy", 5, 2), feed("z-slow", 6, 1)], ["a-gappy", "z-slow"]],
    ["lag before gaps, names swapped", [feed("z-gappy", 5, 2), feed("a-slow", 6, 1)], ["z-gappy", "a-slow"]],
    ["gaps before skew", [feed("z-skewed", 5, 1, 9), feed("a-gappy", 5, 2, 8)], ["z-skewed", "a-gappy"]],
    ["name in code unit order", [feed("b", 5, 1), feed("a", 5, 1), feed("B", 5, 1), feed("a2", 5, 1)], ["B", "a", "a2", "b"]],
  ];
  for (const [label, feeds, expected] of cases) {
    const reference = scoreFeeds(feeds);
    assert.deepEqual(order(reference), expected, label);
    assert.deepEqual(reference.ranked.map(({ rank }) => rank), expected.map((_, at) => at + 1), label);
    for (const shuffled of permutations(feeds)) assert.deepEqual(scoreFeeds(shuffled), reference, label);
  }
  const tied = scoreFeeds([feed("b", 5, 1), feed("a", 5, 1), feed("c", 7, 1)]);
  assert.deepEqual(tied.ranked.map(({ places }) => places.lag), [1, 1, 3], "equal figures share a place");
});

test("random scorecards ignore input order and never rank a dominated feed higher up", () => {
  const measurement = fc.record({ lag: fc.option(fc.nat(4), { freq: 5 }), detected: fc.nat(4), skew: fc.nat(70), tracked: fc.boolean() });
  let dominated = 0;
  let refused = 0;
  fc.assert(fc.property(fc.array(measurement, { maxLength: 7 }), fc.nat(), (rows, turn) => {
    const feeds = rows.map(({ lag, detected, skew, tracked }, at): FeedMeasurement => {
      const made = feed("synthetic-" + at, lag, detected, skew);
      return tracked || detected > 1 ? made : { ...made, gaps: null };
    });
    const card = scoreFeeds(feeds);
    const cut = feeds.length === 0 ? 0 : turn % feeds.length;
    assert.deepEqual(scoreFeeds([...feeds.slice(cut), ...feeds.slice(0, cut)].reverse()), card);
    assert.equal(card.ranked.length + card.refused.length, feeds.length);
    for (const { refusals, figures } of card.refused) {
      refused += 1;
      assert.deepEqual(refusals, [
        ...(figures.lagP95Ms === null ? ["lag-unknown"] : []),
        ...((figures.skewShare ?? 0) > 0.5 ? ["mostly-skewed"] : []),
        ...(figures.gapRate === null ? ["gaps-unknown"] : []),
      ]);
      assert.ok(refusals.length > 0);
    }
    for (const [at, better] of card.ranked.entries()) {
      for (const worse of card.ranked.slice(0, at)) {
        const pairs = [
          [better.figures.lagP95Ms, worse.figures.lagP95Ms],
          [better.figures.gapRate, worse.figures.gapRate],
          [better.figures.skewShare, worse.figures.skewShare],
        ] as const;
        const noWorse = pairs.every(([left, right]) => left <= right);
        if (noWorse && pairs.some(([left, right]) => left < right)) assert.fail(`${worse.source} is ahead of ${better.source}`);
        if (pairs.every(([left, right]) => left >= right)) dominated += 1;
      }
    }
  }), { seed: SEED, numRuns: 500 });
  assert.ok(dominated > 100 && refused > 100, `${dominated} dominated pairs and ${refused} refusals`);
});

test("a malformed, inconsistent or repeated feed throws instead of being scored", () => {
  const good = feed("good", 5, 0);
  const bad = (change: Record<string, unknown>) => () => scoreFeeds([good, { ...feed("bad", 5, 0), ...change } as unknown as FeedMeasurement]);
  const withBenchmark = (change: Record<string, unknown>) => bad({ benchmark: { ...benchmark(10, 0, 5), ...change } });
  for (const source of [undefined, null, 7, ""]) assert.throws(bad({ source }), /^TypeError: feed 1 needs a named source$/);
  for (const value of [undefined, 7, "x"]) {
    assert.throws(bad({ benchmark: value }), /^TypeError: feed "bad": benchmark must be/);
    assert.throws(bad({ gaps: value }), /^TypeError: feed "bad": gaps must be/);
  }
  for (const count of [0, -1, 1.5, Number.NaN, "10", undefined]) assert.throws(withBenchmark({ count }), /^RangeError: feed "bad": count/);
  for (const clockSkewCount of [-1, 11, 0.5, Number.NaN, undefined]) assert.throws(withBenchmark({ clockSkewCount }), /^RangeError: feed "bad": clockSkewCount/);
  for (const lagP95Ms of [-1, Number.NaN, Number.POSITIVE_INFINITY, "5", undefined]) assert.throws(withBenchmark({ lagP95Ms }), /^RangeError: feed "bad": lagP95Ms/);
  assert.throws(withBenchmark({ clockSkewCount: 10 }), /although every sample is skewed/);
  const withGaps = (change: Record<string, unknown>) => bad({ gaps: { observations: 6, detected: 2, duplicates: 2, late: 1, ...change } });
  assert.doesNotThrow(withGaps({}), "the largest consistent counts are accepted");
  for (const key of ["observations", "detected", "duplicates", "late"]) {
    for (const value of [-1, 0.5, Number.NaN, "1", undefined]) assert.throws(withGaps({ [key]: value }), /nonnegative safe integers/);
  }
  for (const change of [{ observations: 5 }, { detected: 3 }, { duplicates: 3 }, { late: 2 }]) assert.throws(withGaps(change), /more gaps than observations/);
  const noGaps = { detected: 0, duplicates: 0, late: 0 };
  for (const change of [{ detected: 1 }, { duplicates: 1 }, { late: 1 }]) {
    for (const observations of [0, 1]) assert.throws(withGaps({ ...noGaps, observations, ...change }), /more gaps than observations/);
  }
  assert.throws(() => scoreFeeds([good, feed("x", 1, 0), { ...good }]), /^Error: feed "good" is listed more than once$/);
  const holed = [good, good];
  delete holed[0];
  assert.throws(() => scoreFeeds(holed), /^TypeError: feed 0 must be an object$/);
  for (const feeds of [undefined, null, {}, new Set([good])]) assert.throws(() => scoreFeeds(feeds as unknown as FeedMeasurement[]), /feeds must be an array/);
});

test("scoring reads each field once and leaves the frozen feeds in order, unchanged", () => {
  let reads = 0;
  const shifting = Object.defineProperty(benchmark(10, 0, 5), "lagP95Ms", { get: () => { reads += 1; return reads === 1 ? 5 : Number.NaN; } });
  const feeds = Object.freeze([
    Object.freeze({ source: "z", benchmark: Object.freeze(shifting), gaps: Object.freeze(gapCounts(2, 0)) }),
    Object.freeze(feed("a", 9, 0)),
  ]);
  const card = scoreFeeds(feeds);
  assert.equal(reads, 1);
  assert.deepEqual(card.ranked.map(({ source, figures }) => [source, figures.lagP95Ms]), [["z", 5], ["a", 9]]);
  assert.deepEqual(feeds.map(({ source }) => source), ["z", "a"]);
});

// ---------------------------------------------------------------- gap counts per source and filling

const SOURCES: readonly EventSource[] = ["pumpfun", "pumpswap", "bags"];

function withoutReasons({ detectedByReason, ...plain }: GapCounts): number[] {
  return [...Object.values(plain), ...Object.values(detectedByReason)];
}

test("counts of one source equal those of a detector that saw only it, and they add up", () => {
  const step = fc.record({
    source: fc.constantFrom(...SOURCES),
    slot: fc.nat(30),
    sequence: fc.option(fc.nat(12), { nil: undefined }),
    action: fc.constantFrom("observe", "observe", "observe", "observe", "reconnect", "fill"),
  });
  const reached = zeroTotals();
  fc.assert(fc.property(fc.array(step, { minLength: 20, maxLength: 60 }), (steps) => {
    const shared = createGapDetector();
    const alone = SOURCES.map(() => createGapDetector());
    for (const { source, slot, sequence, action } of steps) {
      for (const detector of [shared, alone[SOURCES.indexOf(source)] as GapDetector]) {
        if (action === "reconnect") detector.reconnect(source);
        else if (action === "fill") detector.markFilled(source, [{ from: slot, to: slot + 6 }]);
        else detector.observe({ source, slot, ...(sequence === undefined ? {} : { sequence }) });
      }
    }
    const perSource = SOURCES.map((source) => shared.counts(source));
    assert.deepEqual(perSource, alone.map((detector) => detector.counts()));
    const sums = perSource.map(withoutReasons).reduce((total, counts) => total.map((value, at) => value + counts[at]));
    assert.deepEqual(withoutReasons(shared.counts()), sums);
    sums.forEach((value, at) => { reached[at] += value; });
  }), { seed: SEED, numRuns: 200 });
  assert.ok(reached.every((total) => total > 0), "every count was exercised: " + reached.join(" "));
});

function zeroTotals(): number[] {
  return withoutReasons(createGapDetector().counts());
}

test("an unseen source has zero observations, and per-source counts are copies", () => {
  const detector = createGapDetector();
  detector.observe({ source: "pumpfun", slot: 1 });
  detector.observe({ source: "pumpfun", slot: 5 });
  assert.deepEqual(withoutReasons(detector.counts("raydium")), zeroTotals());
  assert.equal(detector.counts("__proto__" as EventSource).observations, 0);
  assert.throws(() => detector.counts("" as EventSource), TypeError);
  detector.counts("pumpfun").detectedByReason["slot-skip"] = 99;
  assert.equal(detector.counts("pumpfun").detectedByReason["slot-skip"], 1);
  assert.equal(detector.counts().detectedByReason["slot-skip"], 1);
});

test("filling keeps exactly the slots outside the checkpoint, for random gaps and checkpoints", () => {
  const range = fc.tuple(fc.nat(80), fc.nat(9)).map(([from, width]): SlotRange => ({ from, to: from + width }));
  fc.assert(fc.property(
    fc.array(fc.integer({ min: 1, max: 12 }), { maxLength: 12 }),
    fc.array(fc.array(range, { maxLength: 8 }), { maxLength: 4 }),
    (jumps, checkpoints) => {
      const detector = createGapDetector();
      const unread: boolean[] = [];
      let slot = 0;
      detector.observe({ source: "pumpfun", slot });
      for (const jump of jumps) {
        for (let skipped = slot + 1; skipped < slot + jump; skipped += 1) unread[skipped] = true;
        slot += jump;
        detector.observe({ source: "pumpfun", slot });
      }
      const gapsOpen = () => detector.openGaps().filter(({ range: { from, to } }) => unread.slice(from, to + 1).some(Boolean)).length;
      for (const covered of checkpoints) {
        detector.markFilled("pumpfun", covered);
        for (const { from, to } of covered) for (let done = from; done <= to; done += 1) delete unread[done];
        const open: boolean[] = [];
        for (const { from, to } of detector.openRanges("pumpfun")) for (let left = from; left <= to; left += 1) open[left] = true;
        assert.deepEqual(Object.keys(open), Object.keys(unread));
        assert.equal(detector.counts().open, gapsOpen());
        assert.equal(detector.openGaps().length, gapsOpen());
      }
    },
  ), { seed: SEED, numRuns: 400 });
});

/** Runs `work` and counts the sorts of `size` elements or more. Each whole-checkpoint merge needs one. */
async function largeSorts(size: number, work: () => unknown): Promise<number> {
  const original = Array.prototype.sort;
  let sorts = 0;
  // node:test cannot mock a method of Array.prototype. Tests of one file run one after another, so no other test is counted.
  Array.prototype.sort = function (this: unknown[], compare?: (a: unknown, b: unknown) => number) {
    if (this.length >= size) sorts += 1;
    return original.call(this, compare);
  } as typeof original;
  try {
    await work();
  } finally {
    Array.prototype.sort = original;
  }
  return sorts;
}

test("filling many gaps from one fragmented checkpoint merges that checkpoint once", async () => {
  const count = 500;
  const detector = createGapDetector();
  for (let slot = 0; slot <= count * 2; slot += 2) detector.observe({ source: "pumpfun", slot });
  const checkpoint = Array.from({ length: count }, (_, index) => ({ from: index * 2 + 1, to: index * 2 + 1 }));
  let filled = 0;
  const sorts = await largeSorts(count, () => { filled = detector.markFilled("pumpfun", checkpoint).length; });
  assert.equal(filled, count);
  assert.equal(sorts, 1);
});

// ---------------------------------------------------------------- checkpoint

/** Ticks every covered slot, then reads the runs back. Shares no code with the source. */
function runsOf(ranges: readonly SlotRange[], size: number): SlotRange[] {
  const ticked = new Uint8Array(size + 1);
  for (const { from, to } of ranges) ticked.fill(1, from, to + 1);
  const runs: SlotRange[] = [];
  for (let slot = 0; slot <= size; slot += 1) {
    if (ticked[slot] === 0) continue;
    if (slot > 0 && ticked[slot - 1] === 1) runs[runs.length - 1].to = slot;
    else runs.push({ from: slot, to: slot });
  }
  return runs;
}

test("marking ranges in place gives the exact sorted union at each step taken", () => {
  const range = fc.tuple(fc.nat(70), fc.oneof({ weight: 6, arbitrary: fc.nat(3) }, { weight: 1, arbitrary: fc.nat(29) }))
    .map(([from, width]): SlotRange => ({ from, to: from + width }));
  let fragmented = 0;
  fc.assert(fc.property(fc.array(range, { maxLength: 4 }), fc.array(range, { maxLength: 20 }), (restored, marks) => {
    const progress = BackfillProgress.fromJSON(restored);
    const done = [...restored];
    for (const mark of marks) {
      const before = progress.toJSON();
      done.push(mark);
      const expected = runsOf(done, 100);
      assert.deepEqual(progress.toJSONWith(Object.freeze(mark)), expected);
      assert.deepEqual(progress.toJSON(), before, "asking for the next checkpoint marks nothing");
      progress.markDone(mark);
      assert.deepEqual(progress.toJSON(), expected);
      if (expected.length > 3) fragmented += 1;
    }
  }), { seed: SEED, numRuns: 500 });
  assert.ok(fragmented > 500, `only ${fragmented} steps kept more than three ranges`);
});

test("marking works at both ends of the slot domain and refuses a bad range without a trace", () => {
  const top = Number.MAX_SAFE_INTEGER;
  const progress = BackfillProgress.fromJSON([{ from: 1, to: 1 }, { from: top - 2, to: top - 1 }]);
  progress.markDone({ from: top, to: top });
  progress.markDone({ from: 0, to: 0 });
  assert.deepEqual(progress.toJSON(), [{ from: 0, to: 1 }, { from: top - 2, to: top }]);
  for (const bad of [{ from: 3, to: 2 }, { from: -1, to: 2 }, { from: 0.5, to: 2 }, { from: top + 1, to: top + 1 }, null]) {
    assert.throws(() => progress.markDone(bad as SlotRange), /slot range must/);
    assert.throws(() => progress.toJSONWith(bad as SlotRange), /slot range must/);
  }
  progress.toJSONWith({ from: 5, to: 5 })[0].to = 50;
  assert.deepEqual(progress.toJSON(), [{ from: 0, to: 1 }, { from: top - 2, to: top }]);
  progress.markDone({ from: 0, to: top });
  assert.deepEqual(progress.toJSON(), [{ from: 0, to: top }]);
});

type SyntheticEvent = EventEnvelopeLike<{ synthetic: true }>;

function eventsOf({ from, to }: SlotRange): SyntheticEvent[] {
  return Array.from({ length: to - from + 1 }, (_, index) => ({ id: "synthetic-" + (from + index), slot: from + index, payload: { synthetic: true } }));
}

/** `count` gaps of two slots that never touch. Each finished batch then adds one range to the checkpoint. */
function fragmentedGaps(count: number, start = 0): SlotRange[] {
  return Array.from({ length: count }, (_, index) => ({ from: start + index * 5, to: start + index * 5 + 1 }));
}

test("a sink that only saves still gets each whole checkpoint, merged once and not per batch", async () => {
  const count = 300;
  const gaps = fragmentedGaps(count);
  const progress = BackfillProgress.fromJSON(gaps.map(({ from }) => ({ from: from + 10_000, to: from + 10_000 })));
  const saved: SlotRange[][] = [];
  let completed = 0;
  const sorts = await largeSorts(count, async () => {
    completed = (await runBackfill(gaps, progress, async () => [], { commitEvents: () => {}, saveProgress: (state) => { saved.push(state); } })).completed;
  });
  assert.equal(completed, count);
  assert.deepEqual(saved.map((state) => state.length), gaps.map((_, index) => count + index + 1));
  assert.deepEqual(saved[0]?.slice(0, 2), [{ from: 0, to: 1 }, { from: 10_000, to: 10_000 }]);
  assert.deepEqual(saved[count - 1], progress.toJSON());
  // Planning sorts the gaps three times at most. Merging per batch would sort several times for each batch.
  assert.ok(sorts <= 4, `${sorts} sorts of a whole checkpoint`);
});

test("an appending sink writes linearly many checkpoint entries and keeps few to restore", async () => {
  const count = 2_000;
  const progress = new BackfillProgress();
  let saved: SlotRange[] = [];
  let appended: SlotRange[] = [];
  let written = 0;
  let saves = 0;
  let longest = 0;
  const result = await runBackfill(fragmentedGaps(count), progress, async () => [], {
    commitEvents: () => {},
    saveProgress: (state) => { saved = state; appended = []; saves += 1; written += state.length; },
    appendProgress: (done) => {
      appended.push(done);
      written += 1;
      longest = Math.max(longest, appended.length - Math.max(64, saved.length));
    },
  });
  assert.equal(result.completed, count);
  assert.deepEqual(BackfillProgress.fromJSON([...saved, ...appended]).toJSON(), progress.toJSON());
  assert.equal(progress.toJSON().length, count);
  // Saving every batch would write 2,001,000 entries.
  assert.ok(written <= 3 * count, `${written} entries written`);
  assert.ok(saves <= 8, `${saves} whole saves`);
  assert.ok(longest <= 0, "never more appended ranges than the saved checkpoint holds, or 64");
});

test("a run saves the whole checkpoint first, then appends plain ranges, and saves again when due", async () => {
  const calls: string[] = [];
  const appended: SlotRange[] = [];
  class Host implements BackfillSink<unknown> {
    private readonly calls = calls;
    commitEvents(): void {}
    saveProgress(state: SlotRange[]): void { this.calls.push("save " + JSON.stringify(state)); state.length = 0; }
    appendProgress(done: SlotRange): void { this.calls.push("append"); appended.push({ ...done }); done.to = 999_999; }
  }
  const progress = new BackfillProgress();
  // Touching batches merge into one range, so only the fixed minimum of 64 appends spaces the saves.
  await runBackfill([{ from: 0, to: 131 }], progress, async () => [], new Host(), { maxSlotsPerBatch: 1 });
  const appends = Array.from({ length: 64 }, () => "append");
  assert.deepEqual(calls, [
    'save [{"from":0,"to":0}]', ...appends, 'save [{"from":0,"to":65}]', ...appends, 'save [{"from":0,"to":130}]', "append",
  ]);
  assert.deepEqual(appended[0], { from: 1, to: 1 });
  assert.deepEqual(progress.toJSON(), [{ from: 0, to: 131 }], "the host owns what it is given");
  // A new run cannot know what is stored, so it starts with a whole save again.
  calls.length = 0;
  await runBackfill([{ from: 200, to: 201 }], progress, async () => [], new Host(), { maxSlotsPerBatch: 1 });
  assert.deepEqual(calls, ['save [{"from":0,"to":131},{"from":200,"to":200}]', "append"]);
});

test("a failed append leaves its batch pending and the next run rewrites the checkpoint", async () => {
  const progress = new BackfillProgress();
  const gaps = fragmentedGaps(4);
  const calls: string[] = [];
  const sink = (failAt: number): BackfillSink<{ synthetic: true }> => ({
    commitEvents: () => {},
    saveProgress: (state) => { calls.push("save " + state.length); },
    appendProgress: async ({ from }) => {
      if (from === failAt) throw new Error("synthetic append failure");
      calls.push("append " + from);
    },
  });
  const failed = await runBackfill(gaps, progress, async (batch) => eventsOf(batch), sink(10));
  assert.deepEqual(failed.failed, { range: { from: 10, to: 11, slots: 2 }, error: "synthetic append failure" });
  assert.equal(failed.completed, 2);
  assert.equal(failed.events.length, 6, "the events of the failed batch were committed and are reported");
  assert.deepEqual(progress.toJSON(), [{ from: 0, to: 1 }, { from: 5, to: 6 }]);
  const retry = await runBackfill(gaps, progress, async (batch) => eventsOf(batch), sink(-1));
  assert.deepEqual([retry.planned, retry.completed, retry.failed], [2, 2, undefined]);
  assert.deepEqual(calls, ["save 1", "append 5", "save 3", "append 15"]);
});

test("an append callback that is not a function is refused before anything is fetched", async () => {
  for (const appendProgress of [null, "append", {}]) {
    const sink = { commitEvents: () => {}, saveProgress: () => {}, appendProgress } as unknown as BackfillSink<unknown>;
    await assert.rejects(runBackfill([{ from: 0, to: 1 }], new BackfillProgress(), async () => assert.fail("fetched"), sink), /^TypeError: backfill appendProgress/);
  }
});

/** A synthetic disk that loses power at write number `limit`. The write under way may leave half a line behind. */
class SyntheticDisk {
  readonly events: Record<string, SyntheticEvent> = {};
  /** The format every existing checkpoint has: one JSON array of ranges. */
  saved: string;
  /** One JSON range per line. */
  appended = "";
  writes = 0;
  limit = Number.POSITIVE_INFINITY;

  constructor(saved: string) { this.saved = saved; }

  write(apply: () => void, torn: () => void = () => {}): void {
    if (this.writes >= this.limit) {
      if (this.writes === this.limit) torn();
      this.writes += 1;
      throw new Error("synthetic power loss");
    }
    this.writes += 1;
    apply();
  }

  sink(): BackfillSink<{ synthetic: true }> {
    return {
      commitEvents: (events) => this.write(() => { for (const event of events) this.events[event.id] = event; }),
      // Two separate writes: the new checkpoint, then the end of the appended lines it already holds.
      saveProgress: (state) => {
        this.write(() => { this.saved = JSON.stringify(state); });
        this.write(() => { this.appended = ""; });
      },
      appendProgress: (done) => {
        const line = JSON.stringify(done) + "\n";
        this.write(() => { this.appended += line; }, () => { this.appended += line.slice(0, line.length / 2); });
      },
    };
  }

  restore(): BackfillProgress {
    const lines = this.appended.split("\n").map((line): unknown => {
      try { return JSON.parse(line); } catch { return undefined; }
    });
    return BackfillProgress.fromJSON([...JSON.parse(this.saved) as unknown[], ...lines]);
  }
}

test("power loss at any write keeps every finished batch and never covers a slot that lacks events", async () => {
  // A checkpoint in the existing format. One range is inside the gaps and two are outside.
  const existing = [{ from: 10, to: 11 }, { from: 2_000, to: 2_010 }, { from: 2_020, to: 2_020 }];
  const gaps = fragmentedGaps(80);
  const provider = async (batch: SlotRange) => eventsOf(batch);
  const whole = new SyntheticDisk(JSON.stringify(existing));
  const clean = await runBackfill(gaps, whole.restore(), provider, whole.sink());
  assert.deepEqual([clean.planned, clean.completed], [79, 79]);
  assert.equal(whole.writes, 79 + 79 + 2, "one event write and one checkpoint write per batch, with two saves in two parts each");
  const expected = BackfillProgress.fromJSON([...existing, ...gaps]).toJSON();
  assert.deepEqual(whole.restore().toJSON(), expected);

  let torn = 0;
  let overlapping = 0;
  for (let limit = 0; limit < whole.writes; limit += 1) {
    const disk = new SyntheticDisk(JSON.stringify(existing));
    disk.limit = limit;
    const crashed = await runBackfill(gaps, disk.restore(), provider, disk.sink());
    assert.equal(crashed.failed?.error, "synthetic power loss", "write " + limit);

    // Only the disk survives. Memory, including the report of the crashed run, is gone.
    const restored = disk.restore();
    if (disk.appended !== "" && !disk.appended.endsWith("\n")) torn += 1;
    if (disk.appended !== "" && JSON.parse(disk.saved).length > 60) overlapping += 1;
    const covered = clean.events.length / 2 - restored.remaining(gaps).length;
    assert.ok(covered === crashed.completed || covered === crashed.completed + 1, `write ${limit}: ${covered} covered, ${crashed.completed} completed`);
    for (const event of clean.events) {
      if (restored.isCovered({ from: event.slot, to: event.slot })) assert.ok(event.id in disk.events, `write ${limit}: ${event.id} is covered but lost`);
    }

    // A second loss at the first checkpoint write of the retry, then a run to the end.
    disk.limit = disk.writes = 0;
    disk.limit = 1;
    await runBackfill(gaps, disk.restore(), provider, disk.sink());
    assert.deepEqual(disk.restore().toJSON(), restored.toJSON(), "write " + limit);
    disk.limit = Number.POSITIVE_INFINITY;
    const retried = await runBackfill(gaps, disk.restore(), provider, disk.sink());
    assert.equal(retried.failed, undefined);
    assert.equal(retried.planned, 79 - covered);
    assert.deepEqual(disk.restore().toJSON(), expected, "write " + limit);
    assert.deepEqual(Object.keys(disk.events).sort(), Object.keys(whole.events).sort());
  }
  assert.ok(torn > 50, `${torn} crashes cut a line short`);
  assert.ok(overlapping > 0, "one crash fell between the new checkpoint and the end of its appended lines");
});

// ---------------------------------------------------------------- audit

test("the audit reads a reply too large to spread and still names its one stray event", () => {
  // A call that spreads 150,000 items already overflows the default stack of Node 22.
  const size = 200_000;
  const events = Array.from({ length: size }, (_, index) => ({ id: "synthetic-" + index, slot: index % 10, payload: { synthetic: true } }));
  const range = { from: 0, to: 9 };
  events.push({ id: "synthetic-stray", slot: 10, payload: { synthetic: true } });
  assert.deepEqual(auditBackfillPlan({ gaps: [range], chunks: [{ range, events }] }), {
    verdict: "fail",
    checks: { "slot-count": "pass", plan: "pass", chunks: "fail", merge: "pass", run: "not-checked" },
    findings: [{
      check: "chunks",
      code: "event-outside-chunk",
      message: "chunk 0 returned an event outside its requested slots",
      range,
      id: "synthetic-stray",
    }],
    missingSlots: 10,
    plannedBatches: 1,
    unfetchedBatches: 1,
    duplicateChunks: 0,
    mergedEvents: size + 1,
  });
});

test("the audit passes a run whose checkpoint is a saved part plus appended ranges", async () => {
  const gaps = fragmentedGaps(5);
  const checkpointBefore = [{ from: 5, to: 6 }];
  const stored: SlotRange[] = [];
  const result = await runBackfill(gaps, BackfillProgress.fromJSON(checkpointBefore), async (batch) => eventsOf(batch), {
    commitEvents: () => {},
    saveProgress: (state) => { stored.splice(0, stored.length, ...state); },
    appendProgress: (done) => { stored.push(done); },
  });
  assert.equal(stored.length, 5);
  const report = auditBackfillPlan({ gaps, run: { checkpointBefore, checkpointAfter: stored, result } });
  assert.deepEqual([report.checks.run, report.findings], ["pass", []]);
});
