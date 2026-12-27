import assert from "node:assert/strict";
import { test } from "node:test";
import { createLatencyHistogram, mergeLatencyHistograms, type LatencyHistogram } from "../src/index.js";

// Synthetic, offline and deterministic: every sample here is invented.

const MAX = Number.MAX_SAFE_INTEGER;
const HALF = 2 ** 52;
const FULL_ERROR = { name: "RangeError", message: /cannot hold more than Number\.MAX_SAFE_INTEGER samples/ };

function filled(values: readonly number[]): LatencyHistogram {
  const histogram = createLatencyHistogram();
  for (const value of values) histogram.record(value);
  return histogram;
}

function contentsOf(histogram: LatencyHistogram) {
  return { count: histogram.count, minUs: histogram.minUs, maxUs: histogram.maxUs, buckets: histogram.buckets() };
}

/** Returns h0 to h52: hj holds 2^j copies of one sample. Each is the previous one merged with itself. */
function doublings(us: number): LatencyHistogram[] {
  const chain = [filled([us])];
  for (let j = 1; j <= 52; j += 1) chain.push(mergeLatencyHistograms([chain[j - 1]!, chain[j - 1]!]));
  return chain;
}

const fives = doublings(5);
const millions = doublings(1_000_000);

/** Exactly Number.MAX_SAFE_INTEGER samples: 2^52 - 1 of 5 us and 2^52 of 1,000,000 us. */
function fullHistogram(): LatencyHistogram {
  return mergeLatencyHistograms([...fives.slice(0, 52), millions[52]!]);
}

test("merge rejects anything but a real array with a TypeError", () => {
  const h = filled([7]);
  const before = contentsOf(h);
  const notArrays: unknown[] = [
    null,
    undefined,
    h,
    new Set([h]),
    { 0: h, length: 1 },
    (function* () {
      yield h;
    })(),
    "histograms",
    42,
  ];
  for (const parts of notArrays) {
    assert.throws(
      () => mergeLatencyHistograms(parts as readonly LatencyHistogram[]),
      { name: "TypeError", message: /can only merge an array of histograms/ },
      Object.prototype.toString.call(parts),
    );
  }
  assert.deepEqual(contentsOf(h), before);
});

test("merge rejects a sparse array and names the first hole", () => {
  const a = filled([3]);
  const b = filled([900_000]);
  const before = [a, b].map(contentsOf);
  const trailing: LatencyHistogram[] = [a];
  trailing.length = 2;
  const deleted: LatencyHistogram[] = [a, b, a];
  delete deleted[0];
  const cases: Array<[LatencyHistogram[], number]> = [
    [[a, , b] as LatencyHistogram[], 1],
    [[, a] as LatencyHistogram[], 0],
    [[a, , , b] as LatencyHistogram[], 1],
    [trailing, 1],
    [deleted, 0],
  ];
  for (const [parts, hole] of cases) {
    assert.throws(() => mergeLatencyHistograms(parts), {
      name: "RangeError",
      message: new RegExp(`^cannot merge a sparse array: parts\\[${hole}\\] is a hole$`),
    });
  }
  // An explicit undefined is an element, not a hole: it is reported as a bad part.
  const withUndefined = [a, undefined, b] as unknown as LatencyHistogram[];
  assert.throws(() => mergeLatencyHistograms(withUndefined), { name: "Error", message: /createLatencyHistogram/ });
  // Problems are reported in index order.
  const lookalike = { ...contentsOf(a) } as unknown as LatencyHistogram;
  assert.throws(() => mergeLatencyHistograms([lookalike, , a] as LatencyHistogram[]), /createLatencyHistogram/);
  assert.throws(() => mergeLatencyHistograms([a, , lookalike] as LatencyHistogram[]), {
    name: "RangeError",
    message: /parts\[1\] is a hole/,
  });
  assert.deepEqual([a, b].map(contentsOf), before);
});

test("merge reads the array's own elements, not an overridden iterator", () => {
  const a = filled([3]);
  const b = filled([900_000]);
  const parts = [a, b];
  Object.defineProperty(parts, Symbol.iterator, {
    value: function* () {
      yield a;
      yield a;
      yield a;
    },
  });
  assert.deepEqual(contentsOf(mergeLatencyHistograms(parts)), contentsOf(filled([900_000, 3])));
});

test("record fills a histogram to exactly Number.MAX_SAFE_INTEGER samples, then throws RangeError", () => {
  // Together fives[1..52] hold 2^53 - 2 samples, one below the cap.
  const histogram = mergeLatencyHistograms(fives.slice(1));
  assert.equal(histogram.count, MAX - 1);
  histogram.record(900_000);
  const full = contentsOf(histogram);
  assert.deepEqual(full, {
    count: MAX,
    minUs: 5,
    maxUs: 900_000,
    buckets: [
      { lowUs: 5, highUs: 5, count: MAX - 1 },
      { lowUs: 897_024, highUs: 901_119, count: 1 },
    ],
  });
  for (const us of [0, 5, 900_000, MAX]) {
    assert.throws(() => histogram.record(us), FULL_ERROR, String(us));
  }
  // A bad sample still reads as a bad sample, not as a full histogram.
  assert.throws(() => histogram.record(-1), { name: "Error", message: /nonnegative safe integer/ });
  assert.deepEqual(contentsOf(histogram), full);
});

test("merge refuses a total past Number.MAX_SAFE_INTEGER and leaves every part unchanged", () => {
  const half = fives[52]!;
  const full = fullHistogram();
  const one = filled([7]);
  const empty = createLatencyHistogram();
  assert.equal(half.count, HALF);
  assert.equal(full.count, MAX);
  const before = [half, full, one, empty].map(contentsOf);
  const overflowing: LatencyHistogram[][] = [
    [half, half],
    [full, one],
    [one, full],
    [empty, full, empty, one],
    [full, full],
    [...fives, one],
  ];
  for (const parts of overflowing) {
    assert.throws(() => mergeLatencyHistograms(parts), FULL_ERROR, `${parts.length} parts`);
  }
  assert.deepEqual([half, full, one, empty].map(contentsOf), before);
  // Reaching the cap exactly is allowed, and empty parts add nothing.
  assert.deepEqual(contentsOf(mergeLatencyHistograms([empty, full, empty])), contentsOf(full));
  assert.equal(mergeLatencyHistograms(fives).count, MAX);
});

test("a histogram holding exactly Number.MAX_SAFE_INTEGER samples still reports exact facts", () => {
  const full = fullHistogram();
  assert.deepEqual(contentsOf(full), {
    count: MAX,
    minUs: 5,
    maxUs: 1_000_000,
    buckets: [
      { lowUs: 5, highUs: 5, count: HALF - 1 },
      { lowUs: 999_424, highUs: 1_003_519, count: HALF },
    ],
  });
  // Ranks up to 2^52 - 1 fall on the fives; p50 is rank 2^52.
  assert.equal(full.percentile(49.99), 5);
  assert.equal(full.percentile(50), 1_000_000);
  assert.deepEqual(full.summary(), {
    count: MAX,
    minUs: 5,
    p50Us: 1_000_000,
    p95Us: 1_000_000,
    p99Us: 1_000_000,
    maxUs: 1_000_000,
  });
});

test("merging no parts gives a fresh, usable empty histogram", () => {
  const first = mergeLatencyHistograms([]);
  const second = mergeLatencyHistograms(Object.freeze([]));
  for (const empty of [first, second]) {
    assert.deepEqual(contentsOf(empty), { count: 0, minUs: null, maxUs: null, buckets: [] });
    assert.throws(() => empty.summary(), /no values/);
  }
  first.record(300);
  assert.deepEqual(contentsOf(first), {
    count: 1,
    minUs: 300,
    maxUs: 300,
    buckets: [{ lowUs: 300, highUs: 301, count: 1 }],
  });
  assert.equal(second.count, 0, "each merge returns its own histogram");
  assert.deepEqual(contentsOf(mergeLatencyHistograms([second, first])), contentsOf(first));
});

test("merging leaves the source histograms unchanged and unshared", () => {
  const a = filled([0, 7, 255, 256, 900_000]);
  const b = filled([3, MAX]);
  const before = [a, b].map(contentsOf);
  const merged = mergeLatencyHistograms(Object.freeze([a, b, a]));
  assert.deepEqual([a, b].map(contentsOf), before);
  assert.equal(merged.count, 12);
  assert.equal(merged.minUs, 0);
  assert.equal(merged.maxUs, MAX);
  merged.record(42);
  assert.deepEqual([a, b].map(contentsOf), before, "recording into the merge does not reach its parts");
  a.record(1);
  assert.equal(merged.count, 13, "recording into a part does not reach the merge");
});
