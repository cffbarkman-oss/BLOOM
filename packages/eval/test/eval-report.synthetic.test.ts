import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { calibrationSummary, MAX_CALIBRATION_BINS, type CalibrationSample } from "../src/calibration-bins.js";
import { buildDetectorEvalReport, MAX_DETECTOR_ID_LENGTH, type DetectorEvalInput } from "../src/eval-report.js";
import * as index from "../src/index.js";
import type { Labeled } from "../src/metrics.js";

const TOLERANCE = 1e-12;

function near(actual: number | null, expected: number, message = ""): void {
  assert.ok(actual !== null, message + " expected a number, got null");
  assert.ok(Math.abs(actual - expected) <= TOLERANCE, message + " got " + actual + ", expected " + expected);
}

function row(label: 0 | 1, score: number): CalibrationSample {
  return { label, score };
}

function labeled(id: string, label: 0 | 1, score: number): Labeled {
  return { id, label, score };
}

/** mulberry32 with a fixed seed: the differential vector stays fixed. */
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

function report(samples: readonly CalibrationSample[], binCount: number, extra: Partial<DetectorEvalInput> = {}) {
  return buildDetectorEvalReport({ detectorId: "holder-share", samples, binCount, ...extra });
}

// Threshold 0.8 is the only training cut with precision 1 and recall 1.
const TRAIN: readonly Labeled[] = [
  labeled("t1", 1, 0.9), labeled("t2", 1, 0.8), labeled("t3", 0, 0.2), labeled("t4", 0, 0.1),
];
// At 0.8: s1 true positive, s2 false negative, s3 false positive, s4 and s5 true negatives.
const HELD_OUT: readonly Labeled[] = [
  labeled("s1", 1, 0.85), labeled("s2", 1, 0.5), labeled("s3", 0, 0.81), labeled("s4", 0, 0.3), labeled("s5", 0, 0.1),
];

describe("detector evaluation report: calibration", () => {
  test("a perfectly calibrated sample has zero ECE and MCE and positive Brier skill", () => {
    const samples = [
      row(1, 0.25), row(0, 0.25), row(0, 0.25), row(0, 0.25),
      row(1, 0.75), row(1, 0.75), row(1, 0.75), row(0, 0.75),
    ];
    const result = report(samples, 4);
    assert.equal(result.detectorId, "holder-share");
    assert.equal(result.sampleCount, 8);
    assert.equal(result.positives, 4);
    assert.equal(result.baseRate, 0.5);
    assert.equal(result.binCount, 4);
    assert.equal(result.emptyBinCount, 2);
    assert.equal(result.expectedCalibrationError, 0);
    assert.equal(result.maxCalibrationError, 0);
    // each half: 3 * 0.0625 + 0.5625 = 0.75, so (0.75 + 0.75) / 8
    near(result.brierScore, 0.1875);
    near(result.referenceBrierScore, 0.25);
    near(result.brierSkill, 0.25);
    assert.deepEqual(result.reliability.map((bin) => bin.count), [0, 4, 0, 4]);
    assert.deepEqual(result.reliability.map((bin) => bin.observedRate), [null, 0.25, null, 0.75]);
    assert.equal(result.holdoutStatus, "not-requested");
    assert.equal(result.holdout, null);
  });

  test("a miscalibrated hand vector gives the hand-computed ECE, MCE and skill", () => {
    const samples = [row(0, 0.1), row(0, 0.2), row(1, 0.3), row(1, 0.6), row(0, 0.8), row(1, 0.9)];
    const result = report(samples, 2);
    // (|0.6 - 1| + |2.3 - 2|) / 6
    near(result.expectedCalibrationError, 7 / 60);
    // low bin: |0.2 - 1/3|
    near(result.maxCalibrationError, 2 / 15);
    // (0.01 + 0.04 + 0.49 + 0.16 + 0.64 + 0.01) / 6
    near(result.brierScore, 0.225);
    near(result.referenceBrierScore, 0.25);
    near(result.brierSkill, 0.1);
    assert.equal(result.emptyBinCount, 0);
  });

  test("an overconfident detector reports negative Brier skill, not zero", () => {
    // a constant 0.9 on a balanced sample: (0.01 + 0.81) / 2 = 0.41 against 0.25
    const result = report([row(1, 0.9), row(0, 0.9)], 10);
    near(result.brierScore, 0.41);
    near(result.brierSkill, 1 - 0.41 / 0.25);
    assert.ok(result.brierSkill !== null && result.brierSkill < 0);
    near(result.expectedCalibrationError, 0.4);
    assert.equal(result.emptyBinCount, 9);
  });

  test("a single-class sample gives reference Brier 0 and a null skill (never NaN)", () => {
    for (const label of [0, 1] as const) {
      const result = report([row(label, 0.2), row(label, 0.4), row(label, 0.9)], 5);
      assert.equal(result.referenceBrierScore, 0, "label " + label);
      assert.equal(result.brierSkill, null, "label " + label);
      assert.ok(result.brierScore !== null && result.brierScore > 0, "label " + label);
      assert.ok(result.warnings.some((w) => w.startsWith("only one class present")), "label " + label);
    }
  });

  test("score 0.29 lands in bin 29 of 100 although 0.29 * 100 is below 29", () => {
    assert.ok(0.29 * 100 < 29);
    const result = report([row(1, 0.29)], 100);
    assert.equal(result.reliability.length, 100);
    assert.equal(result.reliability[29].count, 1);
    assert.equal(result.reliability[28].count, 0);
    assert.equal(result.emptyBinCount, 99);
    near(result.reliability[29].gap, 0.71);
  });

  test("scores 0 and 1 land in the first and last bins", () => {
    const result = report([row(0, 0), row(1, 1)], 3);
    assert.deepEqual(result.reliability.map((bin) => bin.count), [1, 0, 1]);
    assert.equal(result.expectedCalibrationError, 0);
    assert.equal(result.brierScore, 0);
    assert.equal(result.brierSkill, 1);
  });

  test("no samples is unmeasured: every metric null and every bin empty", () => {
    const result = report([], 7);
    assert.equal(result.sampleCount, 0);
    assert.equal(result.positives, 0);
    assert.equal(result.emptyBinCount, 7);
    for (const key of ["baseRate", "expectedCalibrationError", "maxCalibrationError", "brierScore", "referenceBrierScore", "brierSkill"] as const) {
      assert.equal(result[key], null, key);
    }
    assert.deepEqual(result.warnings, ["no samples: calibration is unmeasured, not perfect"]);
  });

  test("seeded sample agrees field by field with calibrationSummary", () => {
    const next = seeded(20261221);
    const samples: CalibrationSample[] = [];
    for (let i = 0; i < 500; i += 1) {
      const score = next();
      samples.push(row(next() < score * score ? 1 : 0, score));
    }
    const summary = calibrationSummary(samples, { bins: 15 });
    const result = report(samples, 15);
    assert.deepEqual(result.reliability, summary.reliability);
    assert.equal(result.sampleCount, 500);
    assert.equal(result.positives, summary.positives);
    assert.equal(result.expectedCalibrationError, summary.expectedCalibrationError);
    assert.equal(result.maxCalibrationError, summary.maxCalibrationError);
    assert.equal(result.brierScore, summary.brierScore);
    assert.equal(result.referenceBrierScore, summary.referenceBrierScore);
    assert.ok(summary.brierScore !== null && summary.referenceBrierScore !== null);
    near(result.brierSkill, 1 - summary.brierScore / summary.referenceBrierScore);
    assert.equal(result.emptyBinCount, summary.reliability.filter((bin) => bin.count === 0).length);
    assert.deepEqual(result.warnings, summary.warnings);
  });
});

describe("detector evaluation report: refusals", () => {
  test("NaN, infinite, out-of-range and string scores are refused with their row", () => {
    for (const score of [Number.NaN, Number.POSITIVE_INFINITY, -0.01, 1.01, "0.5" as unknown as number]) {
      assert.throws(
        () => report([row(0, 0.5), row(1, score)], 10),
        /calibration score must be a finite number within 0\.\.1 at row 1/u,
        "score " + String(score),
      );
    }
  });

  test("non-binary labels are refused, not counted as zero", () => {
    for (const label of [true, 2, 0.5, null, "1"]) {
      assert.throws(
        () => report([{ label: label as unknown as 0 | 1, score: 0.4 }], 10),
        /calibration label must be 0 or 1 at row 0/u,
        "label " + String(label),
      );
    }
  });

  test("invalid binCount is refused instead of defaulting to 10 bins", () => {
    for (const binCount of [0, -1, 1.5, Number.NaN, MAX_CALIBRATION_BINS + 1, undefined, null, "10"]) {
      assert.throws(
        () => report([row(1, 0.5)], binCount as unknown as number),
        /binCount must be an integer within 1\.\.10000/u,
        "binCount " + String(binCount),
      );
    }
    assert.equal(report([row(1, 0.5)], MAX_CALIBRATION_BINS).reliability.length, MAX_CALIBRATION_BINS);
    assert.equal(report([row(1, 0.5)], 1).reliability.length, 1);
  });

  test("malformed detector ids and inputs are refused", () => {
    const bad = ["", " share", "share ", "a\u0000b", "line\nbreak", "x".repeat(MAX_DETECTOR_ID_LENGTH + 1), 7, null];
    for (const detectorId of bad) {
      assert.throws(
        () => buildDetectorEvalReport({ detectorId: detectorId as string, samples: [], binCount: 4 }),
        /detectorId must be a trimmed string/u,
        "id " + JSON.stringify(detectorId),
      );
    }
    const longest = "x".repeat(MAX_DETECTOR_ID_LENGTH);
    assert.equal(buildDetectorEvalReport({ detectorId: longest, samples: [], binCount: 4 }).detectorId, longest);
    for (const input of [null, undefined, "report"]) {
      assert.throws(() => buildDetectorEvalReport(input as unknown as DetectorEvalInput), /input must be an object/u);
    }
    assert.throws(
      () => buildDetectorEvalReport({ detectorId: "d", samples: "rows" as unknown as CalibrationSample[], binCount: 4 }),
      /calibration samples must be an array/u,
    );
  });

  test("inputs stay unmutated and equal inputs give equal, unshared reports", () => {
    const samples = Object.freeze(HELD_OUT.map((sample) => Object.freeze({ ...sample })));
    const train = Object.freeze(TRAIN.map((sample) => Object.freeze({ ...sample })));
    const before = JSON.stringify({ samples, train });
    const input = Object.freeze({
      detectorId: "holder-share", samples, binCount: 5, holdout: Object.freeze({ train, minPrecision: 0.5 }),
    });
    const first = buildDetectorEvalReport(input);
    const second = buildDetectorEvalReport(input);
    assert.equal(JSON.stringify({ samples, train }), before);
    assert.deepEqual(first, second);
    first.reliability[0].count = 99;
    first.warnings.push("edited");
    assert.notEqual(second.reliability[0].count, 99);
    assert.ok(!second.warnings.includes("edited"));
  });
});

describe("detector evaluation report: holdout", () => {
  test("a train-selected threshold is measured on the held-out samples", () => {
    const result = report(HELD_OUT, 10, { holdout: { train: TRAIN, minPrecision: 0.5 } });
    assert.equal(result.holdoutStatus, "selected");
    assert.ok(result.holdout !== null && result.holdout.thresholdStatus === "selected");
    assert.equal(result.holdout.threshold, 0.8);
    assert.deepEqual(result.holdout.metrics.matrix, {
      truePositives: 1, falsePositives: 1, trueNegatives: 2, falseNegatives: 1,
    });
    assert.equal(result.holdout.metrics.precision.value, 0.5);
    assert.equal(result.holdout.metrics.recall.value, 0.5);
    near(result.holdout.metrics.specificity.value, 2 / 3);
    // calibration describes the same five held-out rows
    assert.equal(result.sampleCount, 5);
    assert.equal(result.positives, 2);
    assert.deepEqual(result.warnings, calibrationSummary(HELD_OUT, { bins: 10 }).warnings);
  });

  test("an empty training sample makes the threshold unavailable and warns", () => {
    const result = report(HELD_OUT, 10, { holdout: { train: [], minPrecision: 0.5 } });
    assert.equal(result.holdoutStatus, "unavailable");
    assert.deepEqual(result.holdout, { threshold: null, thresholdStatus: "unavailable", metrics: null });
    assert.ok(result.warnings.includes("holdout threshold unavailable: no training rows, so no threshold metrics exist"));
  });

  test("an unreachable precision floor disables the detector and flags nothing", () => {
    // the negative outscores the positive, so no cut reaches precision 1
    const train = [labeled("t1", 1, 0.2), labeled("t2", 0, 0.9)];
    const result = report(HELD_OUT, 10, { holdout: { train, minPrecision: 1 } });
    assert.equal(result.holdoutStatus, "disabled");
    assert.ok(result.holdout !== null && result.holdout.thresholdStatus === "disabled");
    assert.equal(result.holdout.threshold, null);
    assert.deepEqual(result.holdout.metrics.matrix, {
      truePositives: 0, falsePositives: 0, trueNegatives: 3, falseNegatives: 2,
    });
    assert.equal(result.holdout.metrics.precision.value, null);
    assert.ok(result.warnings.some((w) => w.startsWith("holdout threshold disabled")));
  });

  test("leakage, missing test ids and malformed holdout input are refused", () => {
    const leaked = [...TRAIN, labeled("s3", 0, 0.4)];
    assert.throws(
      () => report(HELD_OUT, 10, { holdout: { train: leaked, minPrecision: 0.5 } }),
      /duplicate evaluation id or train\/test overlap: s3/u,
    );
    assert.throws(
      () => report([row(1, 0.9), row(0, 0.1)], 10, { holdout: { train: TRAIN, minPrecision: 0.5 } }),
      /every evaluation row needs a nonempty id/u,
    );
    for (const minPrecision of [Number.NaN, -0.1, 1.1]) {
      assert.throws(
        () => report(HELD_OUT, 10, { holdout: { train: TRAIN, minPrecision } }),
        /precision floor must be within 0\.\.1/u,
      );
    }
    for (const holdout of [null, "train", { minPrecision: 0.5 }, { train: "t1", minPrecision: 0.5 }]) {
      assert.throws(
        () => report(HELD_OUT, 10, { holdout: holdout as unknown as DetectorEvalInput["holdout"] }),
        /holdout(\.train)? must be an/u,
        "holdout " + JSON.stringify(holdout),
      );
    }
  });

  test("the package index re-exports the report builder", () => {
    assert.equal(index.buildDetectorEvalReport, buildDetectorEvalReport);
    assert.equal(index.MAX_DETECTOR_ID_LENGTH, MAX_DETECTOR_ID_LENGTH);
  });
});
