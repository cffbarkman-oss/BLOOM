import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  calibrationSummary,
  expectedCalibrationError,
  MAX_CALIBRATION_BINS,
  reliabilityBins,
  type CalibrationSample,
} from "../src/calibration-bins.js";
import { brierScore, calibration, type Labeled } from "../src/metrics.js";

const TOLERANCE = 1e-12;

function near(actual: number | null, expected: number, message?: string): void {
  assert.ok(actual !== null, message ?? "expected a number, got null");
  assert.ok(Math.abs(actual - expected) <= TOLERANCE, (message ?? "") + " got " + actual + ", expected " + expected);
}

function row(label: 0 | 1, score: number): CalibrationSample {
  return { label, score };
}

/** mulberry32: a fixed, seeded generator so the differential vectors never change between runs. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The bucket definition written out: filter every sample for every bucket, O(buckets * samples). */
function rowsByFilter(samples: Labeled[], buckets: number): ReturnType<typeof calibration> {
  return Array.from({ length: buckets }, (_, b) => {
    const low = b / buckets;
    const high = (b + 1) / buckets;
    const members = samples.filter((s) => s.score >= low && (b === buckets - 1 ? s.score <= 1 : s.score < high));
    const count = members.length;
    return {
      low,
      high,
      predicted: members.reduce((sum, s) => sum + s.score, 0) / count,
      observed: members.reduce((sum, s) => sum + s.label, 0) / count,
      count,
    };
  }).filter((bucket) => bucket.count > 0);
}

describe("calibration bins, ECE and Brier score", () => {
  test("hand-computed two-bin vector", () => {
    const samples = [row(0, 0.1), row(0, 0.2), row(1, 0.3), row(1, 0.6), row(0, 0.8), row(1, 0.9)];
    const summary = calibrationSummary(samples, { bins: 2 });
    assert.equal(summary.total, 6);
    assert.equal(summary.positives, 3);
    assert.equal(summary.baseRate, 0.5);
    assert.equal(summary.reliability.length, 2);
    const [low, high] = summary.reliability;
    assert.deepEqual([low.low, low.high, low.count, low.positives], [0, 0.5, 3, 1]);
    assert.deepEqual([high.low, high.high, high.count, high.positives], [0.5, 1, 3, 2]);
    near(low.meanScore, 0.2);
    near(low.observedRate, 1 / 3);
    near(low.gap, 2 / 15);
    near(high.meanScore, 2.3 / 3);
    near(high.observedRate, 2 / 3);
    near(high.gap, 0.1);
    // (|0.6 - 1| + |2.3 - 2|) / 6
    near(summary.expectedCalibrationError, 7 / 60);
    near(summary.maxCalibrationError, 2 / 15);
    // (0.01 + 0.04 + 0.49 + 0.16 + 0.64 + 0.01) / 6
    near(summary.brierScore, 0.225);
    near(summary.referenceBrierScore, 0.25);
    near(summary.brierSkill, 0.1);
    near(expectedCalibrationError(samples, 2), 7 / 60);
    assert.deepEqual(summary.warnings, [
      "2 of 2 nonempty bins hold fewer than 30 samples: their observed rates are noise and binned ECE is biased upward at this size",
    ]);
  });

  test("a calibrated sample has zero ECE and keeps empty bins as unmeasured", () => {
    const samples = [
      row(1, 0.25), row(0, 0.25), row(0, 0.25), row(0, 0.25),
      row(1, 0.75), row(1, 0.75), row(1, 0.75), row(0, 0.75),
    ];
    const summary = calibrationSummary(samples, { bins: 4 });
    assert.equal(summary.expectedCalibrationError, 0);
    assert.equal(summary.maxCalibrationError, 0);
    // each group: 3 * 0.0625 + 1 * 0.5625 = 0.75; (0.75 + 0.75) / 8
    near(summary.brierScore, 0.1875);
    near(summary.brierSkill, 0.25);
    assert.deepEqual(summary.reliability.map((bin) => bin.count), [0, 4, 0, 4]);
    for (const empty of [summary.reliability[0], summary.reliability[2]]) {
      assert.equal(empty.meanScore, null);
      assert.equal(empty.observedRate, null);
      assert.equal(empty.gap, null);
    }
    assert.ok(summary.warnings.includes("2 of 4 bins are empty: no evidence for those score ranges"));
  });

  test("always predicting the base rate is calibrated but has no skill", () => {
    const samples = [row(1, 0.25), row(0, 0.25), row(0, 0.25), row(0, 0.25)];
    const summary = calibrationSummary(samples);
    assert.equal(summary.expectedCalibrationError, 0);
    near(summary.brierScore, 0.1875);
    near(summary.referenceBrierScore, 0.1875);
    near(summary.brierSkill, 0);
  });

  test("a confident wrong detector has maximal error and negative skill", () => {
    const samples = [row(0, 1), row(1, 0), row(0, 1), row(1, 0)];
    const summary = calibrationSummary(samples, { bins: 5 });
    assert.equal(summary.expectedCalibrationError, 1);
    assert.equal(summary.maxCalibrationError, 1);
    assert.equal(summary.brierScore, 1);
    near(summary.brierSkill, -3);
  });

  test("bin boundaries follow metrics.calibration, including rounding at 0.29 of 100", () => {
    // 0.29 * 100 is 28.999999999999996 in doubles; the boundary comparison puts it in bin 29
    assert.equal(0.29 * 100 < 29, true);
    const fine = reliabilityBins([row(0, 0.29)], 100);
    assert.equal(fine[29].count, 1);
    assert.equal(fine[28].count, 0);
    // a boundary score opens the upper bin; 1 belongs to the last bin
    const coarse = reliabilityBins([row(0, 0), row(0, 0.5), row(1, 1)], 2);
    assert.deepEqual(coarse.map((bin) => bin.count), [1, 2]);
    // the largest double below a boundary stays in the lower bin
    const below = reliabilityBins([row(0, 0.5 - Number.EPSILON / 4)], 2);
    assert.deepEqual(below.map((bin) => bin.count), [1, 0]);
    // one bin is the whole range: ECE is then |mean score - base rate|
    near(expectedCalibrationError([row(1, 0.9), row(0, 0.5)], 1), 0.2);
  });

  test("seeded differential check against metrics.calibration and metrics.brierScore", () => {
    const next = seeded(20261214);
    for (const bins of [1, 3, 7, 10, 100]) {
      const samples: Labeled[] = [];
      for (let i = 0; i < 2000; i += 1) {
        // mix uniform scores with exact boundaries k/bins and their neighbours
        const pick = next();
        let score = next();
        if (pick < 0.2) score = Math.floor(next() * (bins + 1)) / bins;
        else if (pick < 0.3) score = Math.max(0, Math.floor(next() * (bins + 1)) / bins - Number.EPSILON);
        const label: 0 | 1 = next() < score ? 1 : 0;
        samples.push({ id: "synthetic-" + bins + "-" + i, label, score });
      }
      const ours = reliabilityBins(samples, bins);
      const theirs = calibration(samples, bins);
      assert.equal(ours.reduce((sum, bin) => sum + bin.count, 0), samples.length);
      const nonempty = ours.filter((bin) => bin.count > 0);
      assert.equal(nonempty.length, theirs.length, "bins " + bins);
      for (let i = 0; i < theirs.length; i += 1) {
        assert.equal(nonempty[i].low, theirs[i].low);
        assert.equal(nonempty[i].count, theirs[i].count, "bins " + bins + " row " + i);
        near(nonempty[i].meanScore, theirs[i].predicted);
        near(nonempty[i].observedRate, theirs[i].observed);
      }
      const summary = calibrationSummary(samples, { bins });
      assert.equal(summary.brierScore, brierScore(samples));
      // the count-weighted mean gap from metrics.calibration rows
      const weighted = theirs.reduce((sum, bucket) => sum + bucket.count * Math.abs(bucket.predicted - bucket.observed), 0) / samples.length;
      near(summary.expectedCalibrationError, weighted);
      assert.equal(summary.maxCalibrationError, Math.max(...nonempty.map((bin) => bin.gap ?? 0)));
      assert.equal(summary.expectedCalibrationError, expectedCalibrationError(samples, bins));
    }
  });

  test("edge scores 0, 0.5 and 1 land in the same bin as metrics.calibration for every bin count", () => {
    for (let bins = 1; bins <= 128; bins += 1) {
      // 0.5 is a boundary for an even count and inside the middle bin for an odd one
      for (const [score, index] of [[0, 0], [0.5, Math.floor(bins / 2)], [1, bins - 1]]) {
        const samples: Labeled[] = [{ id: "synthetic-edge", label: 1, score }];
        const message = "score " + score + " of " + bins + " bins";
        const expected = { low: index / bins, high: (index + 1) / bins, predicted: score, observed: 1, count: 1 };
        assert.deepEqual(calibration(samples, bins), [expected], message);
        assert.deepEqual(reliabilityBins(samples, bins).flatMap((bin, b) => (bin.count > 0 ? [b] : [])), [index], message);
      }
    }
  });

  test("the single pass returns exactly the rows of the per-bucket definition", () => {
    const next = seeded(20261223);
    for (const bins of [1, 2, 3, 7, 10, 49, 100, 1000]) {
      const samples: Labeled[] = [];
      const add = (score: number): void => {
        if (score >= 0 && score <= 1) samples.push({ id: "synthetic-" + samples.length, label: next() < 0.4 ? 1 : 0, score });
      };
      // every boundary with its closest neighbours, then uniform scores, in shuffled order
      for (let k = 0; k <= bins; k += 1) {
        const boundary = k / bins;
        for (const step of [0, Number.EPSILON / 4, Number.EPSILON]) {
          add(boundary - step);
          add(boundary + step);
        }
      }
      for (let i = 0; i < 500; i += 1) add(next());
      for (let i = samples.length - 1; i > 0; i -= 1) {
        const j = Math.floor(next() * (i + 1));
        [samples[i], samples[j]] = [samples[j], samples[i]];
      }
      const actual = calibration(samples, bins);
      const expected = rowsByFilter(samples, bins);
      assert.equal(actual.length, expected.length, "bins " + bins);
      // exact doubles, not a tolerance: same members in the same order give the same sums
      for (let i = 0; i < expected.length; i += 1) assert.deepEqual(actual[i], expected[i], "bins " + bins + " row " + i);
      assert.equal(actual.reduce((sum, bucket) => sum + bucket.count, 0), samples.length);
    }
  });

  test("the work per sample does not grow with the bucket count", () => {
    const readsFor = (buckets: number): number => {
      let reads = 0;
      const samples = Array.from({ length: 50 }, (_, i): Labeled => ({
        id: "synthetic-" + i,
        label: i % 2 === 0 ? 1 : 0,
        get score() {
          reads += 1;
          return i / 49;
        },
      }));
      assert.equal(calibration(samples, buckets).reduce((sum, bucket) => sum + bucket.count, 0), 50);
      return reads;
    };
    // a filter per bucket reads all 50 scores again for each bucket
    assert.deepEqual([1, 10, 1000].map(readsFor), [50, 50, 50]);
  });

  test("no samples is unmeasured, not perfect", () => {
    const summary = calibrationSummary([], { bins: 3 });
    assert.equal(summary.total, 0);
    assert.equal(summary.baseRate, null);
    assert.equal(summary.expectedCalibrationError, null);
    assert.equal(summary.maxCalibrationError, null);
    assert.equal(summary.brierScore, null);
    assert.equal(summary.referenceBrierScore, null);
    assert.equal(summary.brierSkill, null);
    assert.equal(expectedCalibrationError([]), null);
    assert.deepEqual(summary.reliability.map((bin) => bin.count), [0, 0, 0]);
    assert.ok(summary.reliability.every((bin) => bin.meanScore === null && bin.observedRate === null && bin.gap === null));
    assert.deepEqual(summary.warnings, ["no samples: calibration is unmeasured, not perfect"]);
  });

  test("one class only leaves skill undefined and says so", () => {
    const summary = calibrationSummary([row(0, 0.1), row(0, 0.3)], { bins: 2 });
    assert.equal(summary.referenceBrierScore, 0);
    assert.equal(summary.brierSkill, null);
    near(summary.brierScore, 0.05);
    assert.equal(summary.warnings[0], "only one class present: Brier skill is undefined and calibration says nothing about the other class");
  });

  test("malformed rows and bin counts are refused, not dropped", () => {
    const bad: unknown[] = [
      { label: true, score: 0.5 },
      { label: 2, score: 0.5 },
      { label: "1", score: 0.5 },
      { label: 1, score: Number.NaN },
      { label: 1, score: -0.0001 },
      { label: 1, score: 1.0001 },
      { label: 1, score: Number.POSITIVE_INFINITY },
      { label: 1, score: "0.5" },
      null,
    ];
    for (const value of bad) {
      const samples = [row(0, 0.2), value as CalibrationSample];
      assert.throws(() => calibrationSummary(samples), /calibration (label|score) .* at row 1/, JSON.stringify(value));
      assert.throws(() => reliabilityBins(samples), /at row 1/);
      assert.throws(() => expectedCalibrationError(samples), /at row 1/);
    }
    // metrics.calibration refuses the same bad scores, wherever they sit
    for (const score of [Number.NaN, -0.0001, 1.0001, 1.5, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const labeled: Labeled[] = [{ id: "synthetic-a", label: 0, score: 0.2 }, { id: "synthetic-b", label: 1, score }];
      const expected = { name: "RangeError", message: /calibration score must be a finite number within 0\.\.1/ };
      assert.throws(() => calibration(labeled), expected, String(score));
      assert.throws(() => calibration(labeled.reverse()), expected, String(score));
    }
    assert.throws(() => calibrationSummary("rows" as unknown as CalibrationSample[]), /must be an array/);
    for (const bins of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, MAX_CALIBRATION_BINS + 1]) {
      assert.throws(() => reliabilityBins([], bins), /calibration bins must be an integer within 1\.\.10000/);
      assert.throws(() => calibrationSummary([], { bins }), /calibration bins must be an integer/);
    }
    assert.equal(reliabilityBins([], MAX_CALIBRATION_BINS).length, MAX_CALIBRATION_BINS);
  });

  test("the result does not depend on the input array being reused", () => {
    const samples = [row(1, 0.7), row(0, 0.4)];
    const first = calibrationSummary(samples, { bins: 4 });
    const second = calibrationSummary(samples, { bins: 4 });
    assert.deepEqual(first, second);
    assert.deepEqual(samples, [row(1, 0.7), row(0, 0.4)]);
  });
});
