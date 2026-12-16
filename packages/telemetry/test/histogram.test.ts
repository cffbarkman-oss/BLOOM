import assert from "node:assert/strict";
import { test } from "node:test";
import { percentile } from "../src/percentiles.js";
import {
  LATENCY_HISTOGRAM_BUCKETS,
  LATENCY_HISTOGRAM_EXACT_BELOW_US,
  LATENCY_HISTOGRAM_RELATIVE_ERROR,
  createLatencyHistogram,
  mergeLatencyHistograms,
  type LatencyHistogram,
} from "../src/index.js";

/** Deterministic 32-bit generator (mulberry32), so every run sees the same samples. */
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

/** Log-uniform integers over the whole safe range, zero included: every bucket size gets used. */
function logUniform(seed: number, n: number): number[] {
  const next = generator(seed);
  const out: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const exponent = next() % 54;
    if (exponent === 53) {
      out.push(0);
      continue;
    }
    const below53 = next() * 2 ** 21 + (next() >>> 11);
    out.push(2 ** exponent + (below53 % 2 ** exponent));
  }
  return out;
}

function filled(values: readonly number[]): LatencyHistogram {
  const histogram = createLatencyHistogram();
  for (const value of values) histogram.record(value);
  return histogram;
}

function contentsOf(histogram: LatencyHistogram) {
  return { count: histogram.count, minUs: histogram.minUs, maxUs: histogram.maxUs, buckets: histogram.buckets() };
}

function assertWithinBound(reported: number, exact: number, label: string) {
  assert.ok(reported >= exact, `${label}: ${reported} understates ${exact}`);
  if (exact < LATENCY_HISTOGRAM_EXACT_BELOW_US) {
    assert.equal(reported, exact, `${label}: values below 256 are exact`);
  } else {
    assert.ok(reported - exact < exact * LATENCY_HISTOGRAM_RELATIVE_ERROR, `${label}: ${reported} is too far above ${exact}`);
  }
}

test("small latencies are exact and match nearest-rank percentile()", () => {
  const samples = Array.from({ length: 100 }, (_, i) => 100 - i);
  const histogram = filled(samples);
  for (let p = 1; p <= 100; p += 1) assert.equal(histogram.percentile(p), percentile(samples, p), `p${p}`);
  for (const p of [0.001, 0.5, 33.3, 99.9]) assert.equal(histogram.percentile(p), percentile(samples, p), `p${p}`);
  assert.deepEqual(histogram.summary(), { count: 100, minUs: 1, p50Us: 50, p95Us: 95, p99Us: 99, maxUs: 100 });
});

test("a launch-like distribution reports its tail rounded up within one bucket", () => {
  // 900 quotes at 120 ms, 85 at 900 ms and 15 at 4 s, recorded in a shuffled order.
  const samples = [
    ...Array.from({ length: 900 }, () => 120_000),
    ...Array.from({ length: 85 }, () => 900_000),
    ...Array.from({ length: 15 }, () => 4_000_000),
  ];
  const next = generator(7);
  for (let i = samples.length - 1; i > 0; i -= 1) {
    const j = next() % (i + 1);
    [samples[i], samples[j]] = [samples[j]!, samples[i]!];
  }
  const histogram = filled(samples);
  // 120,000 falls in [119,808, 120,319] and 900,000 in [897,024, 901,119]; the maximum is exact.
  assert.deepEqual(histogram.summary(), {
    count: 1_000,
    minUs: 120_000,
    p50Us: 120_319,
    p95Us: 901_119,
    p99Us: 4_000_000,
    maxUs: 4_000_000,
  });
  assert.deepEqual(histogram.buckets(), [
    { lowUs: 119_808, highUs: 120_319, count: 900 },
    { lowUs: 897_024, highUs: 901_119, count: 85 },
    { lowUs: 3_997_696, highUs: 4_014_079, count: 15 },
  ]);
  for (const p of [50, 95, 99]) assertWithinBound(histogram.percentile(p), percentile(samples, p), `p${p}`);
});

test("log-uniform samples stay within the stated error of exact percentiles", () => {
  const samples = logUniform(0x5eed, 20_000);
  const histogram = filled(samples);
  assert.equal(histogram.count, samples.length);
  assert.equal(histogram.minUs, Math.min(...samples));
  assert.equal(histogram.maxUs, Math.max(...samples));
  for (const p of [0.01, 0.1, 1, 10, 25, 50, 75, 90, 95, 99, 99.9, 99.99, 100]) {
    assertWithinBound(histogram.percentile(p), percentile(samples, p), `p${p}`);
  }
  assert.equal(histogram.percentile(100), Math.max(...samples));
  const summary = histogram.summary();
  assert.deepEqual([summary.p50Us, summary.p95Us, summary.p99Us], [50, 95, 99].map(p => histogram.percentile(p)));
  assert.equal(LATENCY_HISTOGRAM_RELATIVE_ERROR, 1 / 128);
});

test("fixed layout: 6,016 contiguous buckets cover every safe microsecond value", () => {
  const widths: Array<{ lowUs: number; highUs: number }> = [];
  for (let value = 0; ; ) {
    const histogram = createLatencyHistogram();
    histogram.record(value);
    const [bucket] = histogram.buckets();
    assert.equal(bucket!.lowUs, value, "each bucket starts right after the previous one ends");
    histogram.record(bucket!.highUs);
    assert.equal(histogram.buckets().length, 1, "a bucket holds its own high end");
    widths.push({ lowUs: bucket!.lowUs, highUs: bucket!.highUs });
    if (bucket!.highUs === Number.MAX_SAFE_INTEGER) break;
    value = bucket!.highUs + 1;
  }
  assert.equal(widths.length, LATENCY_HISTOGRAM_BUCKETS);
  assert.equal(LATENCY_HISTOGRAM_BUCKETS, 6_016);
  for (const { lowUs, highUs } of widths) {
    if (lowUs < LATENCY_HISTOGRAM_EXACT_BELOW_US) assert.equal(highUs, lowUs);
    else assert.ok((highUs - lowUs + 1) * 128 <= lowUs, `bucket at ${lowUs} is too wide`);
  }
  assert.deepEqual(widths.slice(254, 258), [
    { lowUs: 254, highUs: 254 },
    { lowUs: 255, highUs: 255 },
    { lowUs: 256, highUs: 257 },
    { lowUs: 258, highUs: 259 },
  ]);
  assert.deepEqual(widths.at(-1), { lowUs: 255 * 2 ** 45, highUs: Number.MAX_SAFE_INTEGER });
});

test("merging is associative, commutative and equal to recording once", () => {
  const a = logUniform(1, 3_000);
  const b = Array.from({ length: 2_000 }, (_, i) => 50_000 + i * 37);
  const c = [0, 7, 255, 256, Number.MAX_SAFE_INTEGER, ...logUniform(3, 500)];
  const [ha, hb, hc] = [filled(a), filled(b), filled(c)];
  const before = [ha, hb, hc].map(contentsOf);
  const left = mergeLatencyHistograms([mergeLatencyHistograms([ha, hb]), hc]);
  const right = mergeLatencyHistograms([ha, mergeLatencyHistograms([hb, hc])]);
  const direct = filled([...a, ...b, ...c]);
  assert.deepEqual(contentsOf(left), contentsOf(direct));
  assert.deepEqual(contentsOf(right), contentsOf(direct));
  assert.deepEqual(contentsOf(mergeLatencyHistograms([hc, ha, hb])), contentsOf(direct));
  assert.deepEqual([ha, hb, hc].map(contentsOf), before, "parts are not changed");
  const all = [...a, ...b, ...c];
  for (const p of [50, 95, 99, 99.9]) {
    assert.equal(left.percentile(p), direct.percentile(p));
    assertWithinBound(left.percentile(p), percentile(all, p), `merged p${p}`);
  }
  // Merging into a histogram copies the samples; recording afterwards touches only that copy.
  left.record(1);
  assert.equal(left.count, direct.count + 1);
  assert.deepEqual([ha, hb, hc].map(contentsOf), before);
});

test("empty histograms report no values rather than zero latency", () => {
  for (const empty of [createLatencyHistogram(), mergeLatencyHistograms([])]) {
    assert.deepEqual(contentsOf(empty), { count: 0, minUs: null, maxUs: null, buckets: [] });
    assert.throws(() => empty.percentile(50), /no values/);
    assert.throws(() => empty.summary(), /no values/);
  }
  const one = filled([42, 900_000]);
  assert.deepEqual(contentsOf(mergeLatencyHistograms([createLatencyHistogram(), one])), contentsOf(one));
  assert.deepEqual(contentsOf(mergeLatencyHistograms([one])), contentsOf(one));
});

test("invalid samples, percentiles and merge parts throw without recording", () => {
  const histogram = filled([10]);
  for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, -(2 ** 53)]) {
    assert.throws(() => histogram.record(bad), /nonnegative safe integer/, String(bad));
  }
  assert.throws(() => histogram.record("5" as unknown as number), /nonnegative safe integer/);
  assert.deepEqual(contentsOf(histogram), { count: 1, minUs: 10, maxUs: 10, buckets: [{ lowUs: 10, highUs: 10, count: 1 }] });
  for (const bad of [0, -5, 100.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => histogram.percentile(bad), /within 0\.\.100/, String(bad));
  }
  histogram.record(-0);
  assert.ok(Object.is(histogram.minUs, 0), "negative zero is recorded as zero");
  const lookalike = { ...contentsOf(histogram), record() {}, percentile: () => 0, summary: () => ({}) } as unknown as LatencyHistogram;
  assert.throws(() => mergeLatencyHistograms([histogram, lookalike]), /createLatencyHistogram/);
  assert.throws(() => mergeLatencyHistograms([null as unknown as LatencyHistogram]), /createLatencyHistogram/);
});
