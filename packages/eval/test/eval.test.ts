import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { brierScore, calibration, confusionMatrix, evaluate, type Labeled } from "../src/metrics.js";
import { assertNoLeakage, temporalSplit, thresholdFromTraining } from "../src/split.js";
import { activityMatchedPlacebo, matchRate } from "../src/placebo.js";

function sample(id: string, label: 0 | 1, score: number, at?: number): Labeled {
  return at === undefined ? { id, label, score } : { id, label, score, at };
}

const DATA: Labeled[] = [
  sample("a", 1, 0.95),
  sample("b", 1, 0.85),
  sample("c", 1, 0.35),
  sample("d", 0, 0.9),
  sample("e", 0, 0.2),
  sample("f", 0, 0.1),
];

test("confusion matrix counts every cell at the threshold", () => {
  const m = confusionMatrix(DATA, 0.5);
  assert.equal(m.truePositives, 2);
  assert.equal(m.falseNegatives, 1);
  assert.equal(m.falsePositives, 1);
  assert.equal(m.trueNegatives, 2);
  assert.equal(m.precision, 2 / 3);
  assert.equal(m.recall, 2 / 3);
  assert.equal(m.falsePositiveRate, 1 / 3);
  assert.equal(m.threshold, 0.5);
});

test("a detector that flags everything has perfect recall and useless precision", () => {
  const m = confusionMatrix(DATA, 0);
  assert.equal(m.recall, 1);
  assert.equal(m.precision, 0.5);
  assert.equal(m.falsePositiveRate, 1);
});

test("a detector that flags nothing has zero recall and zero false positives", () => {
  const m = confusionMatrix(DATA, 1.01);
  assert.equal(m.recall, 0);
  assert.equal(m.precision, 0);
  assert.equal(m.falsePositiveRate, 0);
});

test("support and f1 are consistent with the cells", () => {
  const m = confusionMatrix(DATA, 0.5);
  assert.deepEqual(m.support, { positives: 3, negatives: 3 });
  assert.ok(Math.abs(m.f1 - 2 / 3) < 1e-12);
});

test("brier score punishes confident mistakes hardest", () => {
  const good = brierScore([sample("a", 1, 0.9), sample("b", 0, 0.1)]);
  const bad = brierScore([sample("a", 1, 0.1), sample("b", 0, 0.9)]);
  assert.ok(good !== null);
  assert.ok(bad !== null);
  assert.ok(bad > good);
  assert.equal(brierScore([sample("a", 1, 1), sample("b", 0, 0)]), 0);
  assert.equal(brierScore([]), null, "no samples is no evidence, not a perfect score");
});

test("calibration compares predicted probability with observed rate", () => {
  const rows = calibration(DATA, 5);
  assert.ok(rows.length > 0);
  for (const row of rows) {
    assert.ok(row.observed >= 0 && row.observed <= 1);
    assert.ok(row.predicted >= row.low && row.predicted <= row.high);
  }
});

test("evaluate warns before anyone quotes a precision figure", () => {
  const tiny = [sample("a", 1, 0.9), sample("b", 0, 0.1)];
  const { warnings } = evaluate(tiny, 0.5);
  assert.ok(warnings.some((w) => w.includes("only 1 positives")));
  assert.ok(warnings.some((w) => w.includes("only 1 negatives")));
});

test("a temporal split keeps the future out of training", () => {
  const series = [
    sample("a", 0, 0.1, 100),
    sample("b", 1, 0.9, 200),
    sample("c", 0, 0.2, 300),
    sample("d", 1, 0.8, 400),
  ];
  const split = temporalSplit(series, 300);
  assert.deepEqual(split.train.map((s) => s.id), ["a", "b"]);
  assert.deepEqual(split.test.map((s) => s.id), ["c", "d"]);
  assert.doesNotThrow(() => assertNoLeakage(split));
  const leaky = { train: series.slice(2), test: series.slice(0, 2), splitAt: 300 };
  assert.throws(() => assertNoLeakage(leaky), /leakage/);
});

test("splitting untimestamped data is refused rather than approximated", () => {
  assert.throws(() => temporalSplit([sample("a", 1, 0.9)], 100), /timestamp/);
});

test("invalid timestamps are refused even with valid samples on both sides", () => {
  for (const at of [NaN, Infinity, -Infinity, null as unknown as number, "2" as unknown as number]) {
    const series = [sample("a", 0, 0.2, 1), sample("b", 1, 0.8, 2), sample("c", 1, 0.5, at)];
    assert.throws(() => temporalSplit(series, 2), /timestamp/);
  }
});

test("nonfinite split points are refused", () => {
  const series = [sample("a", 0, 0.2, 1), sample("b", 1, 0.8, 2)];
  for (const splitAt of [NaN, Infinity, -Infinity]) {
    assert.throws(() => temporalSplit(series, splitAt), /split point must be finite/);
    assert.throws(() => assertNoLeakage({ train: series.slice(0, 1), test: series.slice(1), splitAt }), /split point must be finite/);
  }
});

test("a temporal split preserves every sample and assigns boundary equality to test", () => {
  const series = [
    sample("a", 1, 0.8, 2),
    sample("b", 0, 0.2, 0),
    sample("c", 1, 0.5, 2),
    sample("d", 0, 0.1, 1.5),
    sample("e", 1, 0.9, 3),
  ];
  const split = temporalSplit(series, 2);
  assert.deepEqual(split.train, [series[1], series[3]]);
  assert.deepEqual(split.test, [series[0], series[2], series[4]]);
  assert.equal(split.train.length + split.test.length, series.length);
  assert.doesNotThrow(() => assertNoLeakage(split));
  assert.throws(() => assertNoLeakage({ train: [series[0]], test: [series[2]], splitAt: 2 }), /leakage/);
});

test("the leakage check refuses missing or invalid timestamps on either side", () => {
  const earlier = sample("a", 0, 0.2, 1);
  const later = sample("b", 1, 0.8, 2);
  for (const at of [undefined, NaN, Infinity, -Infinity, null as unknown as number, "2" as unknown as number]) {
    const invalid = sample("c", 1, 0.5, at);
    assert.throws(() => assertNoLeakage({ train: [earlier, invalid], test: [later], splitAt: 2 }), /timestamp/);
    assert.throws(() => assertNoLeakage({ train: [earlier], test: [later, invalid], splitAt: 2 }), /timestamp/);
  }
});

test("the leakage check refuses an empty training or test set", () => {
  const earlier = sample("a", 0, 0.2, 1);
  const later = sample("b", 1, 0.8, 2);
  assert.throws(() => assertNoLeakage({ train: [], test: [later], splitAt: 2 }), /empty/);
  assert.throws(() => assertNoLeakage({ train: [earlier], test: [], splitAt: 2 }), /empty/);
});

test("AUD-123: temporal splitting and checking scale to offline history", () => {
  const samples = Array.from({ length: 240_000 }, (_, i) => sample("observation-" + i, 0, 0.1, i));
  const split = temporalSplit(samples, 120_000);
  assert.equal(split.train.length, 120_000);
  assert.equal(split.test.length, 120_000);
  assert.doesNotThrow(() => assertNoLeakage(split));
});

test("the threshold is chosen on training data only", () => {
  const train = [
    sample("a", 1, 0.9), sample("b", 1, 0.8),
    sample("c", 0, 0.3), sample("d", 0, 0.2),
  ];
  // the lowest threshold that still meets the precision target, so recall is as high as allowed
  const threshold = thresholdFromTraining(train, 1);
  assert.equal(threshold, 0.31);
});

test("placebos come from the same activity bucket and are never reused", () => {
  const positives = [sample("p1", 1, 0.9), sample("p2", 1, 0.8)];
  const negatives = [
    sample("n1", 0, 0.1), sample("n2", 0, 0.1), sample("n3", 0, 0.1),
  ];
  const bucketOf = (s: Labeled) => (s.id.startsWith("p") || s.id === "n3" ? "high" : "low");
  const result = activityMatchedPlacebo(positives, negatives, bucketOf);
  assert.equal(result.pairs.length, 1);
  assert.equal(result.pairs[0]?.placebo.id, "n3");
  assert.equal(result.unmatched.length, 1);
  assert.equal(matchRate(result), 0.5);
});

test("a bucket that runs dry is reported, not silently re-matched", () => {
  const positives = [sample("p1", 1, 0.9), sample("p2", 1, 0.8)];
  const negatives = [sample("n1", 0, 0.1)];
  const bucketOf = () => "same";
  const result = activityMatchedPlacebo(positives, negatives, bucketOf);
  assert.equal(result.pairs.length, 1);
  assert.equal(result.unmatched.length, 1);
});

test("a boolean label is refused instead of silently scoring as a negative", () => {
  const samples = [{ id: "x", at: 1, score: 0.9, label: true }] as unknown as never;
  assert.throws(() => confusionMatrix(samples, 0.5), /label must be 0 or 1/);
});

describe("non-finite and out-of-range inputs are refused", () => {
  const NOT_FINITE = [NaN, Infinity, -Infinity, undefined, null, "0.9"] as unknown as number[];

  test("confusionMatrix refuses a non-finite score at every position, label and threshold", () => {
    for (const score of NOT_FINITE) {
      for (const label of [0, 1] as const) {
        for (let at = 0; at <= DATA.length; at += 1) {
          const samples = [...DATA.slice(0, at), sample("bad", label, score), ...DATA.slice(at)];
          // null disables flags, but an unscored sample is still not a true negative
          for (const threshold of [0.5, 0, null]) {
            const expected = { name: "RangeError", message: "score must be a finite number, got " + String(score) };
            assert.throws(() => confusionMatrix(samples, threshold), expected);
            assert.throws(() => evaluate(samples, threshold), expected);
          }
        }
      }
    }
  });

  test("confusionMatrix refuses a non-finite threshold, with or without samples", () => {
    for (const threshold of NOT_FINITE.filter((value) => value !== null)) {
      const expected = { name: "RangeError", message: "threshold must be a finite number or null (disabled), got " + String(threshold) };
      for (const samples of [DATA, []]) {
        assert.throws(() => confusionMatrix(samples, threshold), expected);
        assert.throws(() => evaluate(samples, threshold), expected);
      }
    }
  });

  test("a null threshold and finite values outside 0..1 keep their meaning", () => {
    const disabled = confusionMatrix(DATA, null);
    assert.deepEqual(
      [disabled.truePositives, disabled.falsePositives, disabled.trueNegatives, disabled.falseNegatives, disabled.threshold],
      [0, 0, 3, 3, null],
    );
    const raw = confusionMatrix([sample("a", 1, 12.5), sample("b", 0, -3)], 2);
    assert.deepEqual([raw.truePositives, raw.falsePositives, raw.trueNegatives, raw.falseNegatives], [1, 0, 1, 0]);
  });

  test("calibration refuses a bad score at every position instead of dropping it", () => {
    const outside = [-0.0001, 1.0001, -Number.MIN_VALUE, 1 + Number.EPSILON];
    for (const score of [...NOT_FINITE, ...outside]) {
      for (let at = 0; at <= DATA.length; at += 1) {
        const samples = [...DATA.slice(0, at), sample("bad", 1, score), ...DATA.slice(at)];
        for (const buckets of [1, 10]) {
          assert.throws(() => calibration(samples, buckets), {
            name: "RangeError",
            message: "calibration score must be a finite number within 0..1, got " + String(score),
          });
        }
      }
    }
  });

  test("calibration refuses a bucket count that cannot index a bucket", () => {
    for (const buckets of [0, -1, 2.5, NaN, Infinity, null, "10"] as unknown as number[]) {
      for (const samples of [DATA, []]) {
        assert.throws(() => calibration(samples, buckets), {
          name: "RangeError",
          message: "calibration buckets must be a positive integer, got " + String(buckets),
        });
      }
    }
  });

  test("calibration puts scores 0, 0.5 and 1 in their exact buckets", () => {
    const edges = [sample("one", 1, 1), sample("zero", 0, 0), sample("half", 1, 0.5)];
    assert.deepEqual(calibration(edges, 1), [{ low: 0, high: 1, predicted: 0.5, observed: 2 / 3, count: 3 }]);
    // 0.5 opens the upper half; 1 belongs to the last bucket rather than to one past the end
    assert.deepEqual(calibration(edges, 2), [
      { low: 0, high: 0.5, predicted: 0, observed: 0, count: 1 },
      { low: 0.5, high: 1, predicted: 0.75, observed: 1, count: 2 },
    ]);
    // an odd count has 0.5 inside its middle bucket
    assert.deepEqual(calibration(edges, 5), [
      { low: 0, high: 0.2, predicted: 0, observed: 0, count: 1 },
      { low: 0.4, high: 0.6, predicted: 0.5, observed: 1, count: 1 },
      { low: 0.8, high: 1, predicted: 1, observed: 1, count: 1 },
    ]);
    assert.deepEqual(calibration(edges), [
      { low: 0, high: 0.1, predicted: 0, observed: 0, count: 1 },
      { low: 0.5, high: 0.6, predicted: 0.5, observed: 1, count: 1 },
      { low: 0.9, high: 1, predicted: 1, observed: 1, count: 1 },
    ]);
    assert.deepEqual(calibration([]), []);
  });
});
