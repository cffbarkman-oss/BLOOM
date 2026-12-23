import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_CALIBRATION_BINS, type CalibrationSample } from "../src/calibration-bins.js";
import {
  summarizeEvalCalibrationAudit,
  type EvalAuditPairs,
  type EvalCalibrationAuditInput,
} from "../src/calibration-audit-summary.js";

const TOLERANCE = 1e-12;

function near(actual: number | null, expected: number, message = ""): void {
  assert.ok(actual !== null, message + " expected a number, got null");
  assert.ok(Math.abs(actual - expected) <= TOLERANCE, message + " got " + actual + ", expected " + expected);
}

function repeat(count: number, label: 0 | 1, score: number): CalibrationSample[] {
  return Array.from({ length: count }, () => ({ label, score }));
}

// 20 rows at 0.25 with 5 positives and 20 rows at 0.75 with 15 positives: every bin's rate equals its score.
const CALIBRATED: readonly CalibrationSample[] = [
  ...repeat(5, 1, 0.25), ...repeat(15, 0, 0.25),
  ...repeat(15, 1, 0.75), ...repeat(5, 0, 0.75),
];

// Every score is 0.9 but only half the rows are positive.
const OVERCONFIDENT: readonly CalibrationSample[] = [...repeat(20, 1, 0.9), ...repeat(20, 0, 0.9)];

/*
 * Independent oracle for the seeded percentile bootstrap: mulberry32 (raw 32-bit output), rejection
 * sampling of row indices, then Hyndman-Fan type-7 percentiles. It shares no code with src/.
 */
function oracleStream(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
}

function oracleIndex(next: () => number, bound: number): number {
  const range = 4294967296;
  const limit = range - (range % bound);
  for (;;) {
    const value = next();
    if (value < limit) return value % bound;
  }
}

function oraclePercentile(sorted: number[], q: number): number {
  const h = (sorted.length - 1) * q;
  const lower = Math.floor(h);
  if (lower === sorted.length - 1) return sorted[lower] as number;
  return (sorted[lower] as number) + (h - lower) * ((sorted[lower + 1] as number) - (sorted[lower] as number));
}

/** Binned ECE, valid for scores on a bin boundary or well inside one. */
function oracleEce(picked: readonly CalibrationSample[], bins: number): number {
  const gap = Array.from({ length: bins }, () => 0);
  for (const one of picked) {
    const b = Math.min(bins - 1, Math.floor(one.score * bins));
    gap[b] = (gap[b] as number) + one.score - one.label;
  }
  let total = 0;
  for (const g of gap) total += Math.abs(g);
  return total / picked.length;
}

function oracleBrier(picked: readonly CalibrationSample[]): number {
  let total = 0;
  for (const one of picked) total += (one.score - one.label) ** 2;
  return total / picked.length;
}

function oracleBounds(
  data: readonly CalibrationSample[],
  metric: (picked: readonly CalibrationSample[]) => number,
  seed: number,
  resamples: number,
  confidence: number,
): { low: number; high: number } {
  const next = oracleStream(seed);
  const values: number[] = [];
  for (let round = 0; round < resamples; round += 1) {
    const picked: CalibrationSample[] = [];
    for (let slot = 0; slot < data.length; slot += 1) picked.push(data[oracleIndex(next, data.length)] as CalibrationSample);
    values.push(metric(picked));
  }
  values.sort((x, y) => x - y);
  const tail = (1 - confidence) / 2;
  return { low: oraclePercentile(values, tail), high: oraclePercentile(values, 1 - tail) };
}

function boundsOf(result: ReturnType<typeof summarizeEvalCalibrationAudit>["eceBootstrap"]): { low: number; high: number } {
  assert.equal(result.status, "measured");
  if (result.status !== "measured" || result.interval === null) throw new Error("expected a measured interval");
  return result.interval;
}

function input(
  samples: readonly CalibrationSample[],
  extra: Partial<EvalCalibrationAuditInput> = {},
): EvalCalibrationAuditInput {
  return { samples, binCount: 4, bootstrap: { seed: 7, resamples: 400 }, ...extra };
}

// m2, m5 and m6 disagree; m5, m6 and m7 involve an unclear verdict. The key is shuffled on purpose.
const AUDIT: EvalAuditPairs = {
  human: [
    { mint: "m1", verdict: "rug" },
    { mint: "m2", verdict: "survivor" },
    { mint: "m3", verdict: "survivor" },
    { mint: "m4", verdict: "survivor" },
    { mint: "m5", verdict: "rug" },
    { mint: "m6", verdict: "unclear" },
    { mint: "m7", verdict: "unclear" },
  ],
  key: [
    { mint: "m7", rule: "unclear" },
    { mint: "m3", rule: "survivor" },
    { mint: "m1", rule: "rug" },
    { mint: "m6", rule: "rug" },
    { mint: "m2", rule: "rug" },
    { mint: "m5", rule: "unclear" },
    { mint: "m4", rule: "survivor" },
  ],
};

test("empty dataset: every figure is unmeasured and no interval is invented", () => {
  const result = summarizeEvalCalibrationAudit(input([]));
  assert.equal(result.sampleCount, 0);
  assert.equal(result.positives, 0);
  assert.equal(result.baseRate, null);
  assert.equal(result.binCount, 4);
  assert.equal(result.emptyBinCount, 4);
  assert.deepEqual(result.reliability.map((bin) => [bin.low, bin.high, bin.count, bin.observedRate]), [
    [0, 0.25, 0, null], [0.25, 0.5, 0, null], [0.5, 0.75, 0, null], [0.75, 1, 0, null],
  ]);
  assert.equal(result.expectedCalibrationError, null);
  assert.equal(result.maxCalibrationError, null);
  assert.equal(result.brierScore, null);
  assert.equal(result.brierSkill, null);
  assert.deepEqual(result.eceBootstrap, {
    status: "insufficient-samples", sampleCount: 0, minSamples: 30, estimate: null, interval: null,
  });
  assert.deepEqual(result.brierBootstrap, result.eceBootstrap);
  assert.equal(result.auditStatus, "not-requested");
  assert.equal(result.audit, null);
  assert.deepEqual(result.warnings, [
    "no samples: calibration is unmeasured, not perfect",
    "ECE bootstrap not run (0 rows, minimum 30): no interval, which is not a narrow interval",
    "Brier score bootstrap not run (0 rows, minimum 30): no interval, which is not a narrow interval",
  ]);
});

test("perfectly calibrated sample: zero ECE, and the upward-biased bootstrap is flagged", () => {
  const result = summarizeEvalCalibrationAudit(input(CALIBRATED, { bootstrap: { seed: 11, resamples: 500 } }));
  assert.equal(result.sampleCount, 40);
  assert.equal(result.positives, 20);
  assert.equal(result.baseRate, 0.5);
  assert.equal(result.emptyBinCount, 2);
  assert.deepEqual(result.reliability.map((bin) => [bin.count, bin.positives, bin.gap]), [
    [0, 0, null], [20, 5, 0], [0, 0, null], [20, 15, 0],
  ]);
  assert.equal(result.expectedCalibrationError, 0);
  assert.equal(result.maxCalibrationError, 0);
  near(result.brierScore, 0.1875, "brier");
  near(result.brierSkill, 0.25, "skill");

  assert.equal(result.eceBootstrap.estimate, 0);
  const ece = boundsOf(result.eceBootstrap);
  const expected = oracleBounds(CALIBRATED, (picked) => oracleEce(picked, 4), 11, 500, 0.95);
  near(ece.low, expected.low, "ece low");
  near(ece.high, expected.high, "ece high");
  // A resample almost never keeps both bins exactly calibrated, so even the low bound is above zero.
  assert.ok(ece.low > 0, "ece low bound " + ece.low);
  assert.ok(result.warnings.includes(
    "ECE estimate falls outside its own bootstrap interval (small-sample bias)",
  ));
  assert.equal(result.warnings.some((line) => line.startsWith("Brier score estimate")), false);
});

test("miscalibrated sample: ECE and MCE of 0.4, negative skill, interval away from zero", () => {
  const result = summarizeEvalCalibrationAudit(input(OVERCONFIDENT, { bootstrap: { seed: 3, resamples: 600 } }));
  near(result.expectedCalibrationError, 0.4, "ece");
  near(result.maxCalibrationError, 0.4, "mce");
  near(result.brierScore, 0.41, "brier");
  near(result.brierSkill, -0.64, "skill");
  assert.equal(result.emptyBinCount, 3);

  const ece = boundsOf(result.eceBootstrap);
  const eceOracle = oracleBounds(OVERCONFIDENT, (picked) => oracleEce(picked, 4), 3, 600, 0.95);
  near(ece.low, eceOracle.low, "ece low");
  near(ece.high, eceOracle.high, "ece high");
  assert.ok(ece.low > 0.2 && ece.low <= 0.4 && ece.high >= 0.4 && ece.high < 0.6, "ece interval " + ece.low + ".." + ece.high);

  const brier = boundsOf(result.brierBootstrap);
  const brierOracle = oracleBounds(OVERCONFIDENT, oracleBrier, 3, 600, 0.95);
  near(brier.low, brierOracle.low, "brier low");
  near(brier.high, brierOracle.high, "brier high");
  assert.ok(brier.low <= 0.41 && brier.high >= 0.41);
  assert.equal(result.warnings.some((line) => line.includes("outside its own bootstrap interval")), false);
});

test("fixed seed reproduces the summary and leaves the inputs untouched", () => {
  const samples = Object.freeze(OVERCONFIDENT.map((one) => Object.freeze({ ...one })));
  const human = Object.freeze(AUDIT.human.map((one) => Object.freeze({ ...one })));
  const key = Object.freeze(AUDIT.key.map((one) => Object.freeze({ ...one })));
  const settings = Object.freeze({ seed: 99, resamples: 300, confidence: 0.9 });
  const before = JSON.stringify([samples, human, key, settings]);
  const first = summarizeEvalCalibrationAudit({ samples, binCount: 5, bootstrap: settings, audit: { human, key } });
  const second = summarizeEvalCalibrationAudit({ samples, binCount: 5, bootstrap: settings, audit: { human, key } });
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify([samples, human, key, settings]), before);

  const other = summarizeEvalCalibrationAudit({ samples, binCount: 5, bootstrap: { ...settings, seed: 100 } });
  assert.notDeepEqual(boundsOf(other.brierBootstrap), boundsOf(first.brierBootstrap));
  assert.equal(other.brierBootstrap.estimate, first.brierBootstrap.estimate);
});

test("ECE and Brier bootstraps share seed, resamples and confidence", () => {
  const result = summarizeEvalCalibrationAudit(input(CALIBRATED, { bootstrap: { seed: 5, resamples: 250, confidence: 0.8 } }));
  for (const run of [result.eceBootstrap, result.brierBootstrap]) {
    assert.equal(run.status, "measured");
    if (run.status !== "measured") continue;
    assert.equal(run.seed, 5);
    assert.equal(run.resamples, 250);
    assert.equal(run.confidence, 0.8);
    assert.equal(run.measuredResamples, 250);
    assert.equal(run.unmeasuredResamples, 0);
    assert.equal(run.sampleCount, 40);
  }
  const brier = boundsOf(result.brierBootstrap);
  const oracle = oracleBounds(CALIBRATED, oracleBrier, 5, 250, 0.8);
  near(brier.low, oracle.low, "brier low");
  near(brier.high, oracle.high, "brier high");
  const wide = boundsOf(summarizeEvalCalibrationAudit(input(CALIBRATED, { bootstrap: { seed: 5, resamples: 250 } })).brierBootstrap);
  assert.ok(wide.low <= brier.low && wide.high >= brier.high, "a 95% interval contains the 80% one here");
});

test("minSamples above the row count refuses the bootstrap only", () => {
  const result = summarizeEvalCalibrationAudit(input(CALIBRATED, { bootstrap: { seed: 1, resamples: 50, minSamples: 41 } }));
  assert.equal(result.expectedCalibrationError, 0);
  assert.deepEqual(result.eceBootstrap, {
    status: "insufficient-samples", sampleCount: 40, minSamples: 41, estimate: null, interval: null,
  });
  assert.ok(result.warnings.includes(
    "ECE bootstrap not run (40 rows, minimum 41): no interval, which is not a narrow interval",
  ));
  const exact = summarizeEvalCalibrationAudit(input(CALIBRATED, { bootstrap: { seed: 1, resamples: 50, minSamples: 40 } }));
  assert.equal(exact.eceBootstrap.status, "measured");
});

test("audit diagnostics: agreement, unclear pairs, kappa and every disagreement", () => {
  const result = summarizeEvalCalibrationAudit(input(CALIBRATED, { audit: AUDIT }));
  assert.equal(result.auditStatus, "measured");
  assert.ok(result.audit !== null);
  assert.equal(result.audit.status, "measured");
  assert.equal(result.audit.total, 7);
  assert.equal(result.audit.agree, 4);
  near(result.audit.rate, 4 / 7, "rate");
  assert.equal(result.audit.decidablePairs, 4);
  assert.equal(result.audit.unclearPairs, 3);
  // Decidable pairs m1..m4: observed 3/4, chance (2/4)(1/4) + (2/4)(3/4) = 1/2, kappa (3/4 - 1/2) / (1/2).
  near(result.audit.kappa, 0.5, "kappa");
  assert.deepEqual(result.audit.disagreements, [
    { mint: "m2", rule: "rug", human: "survivor" },
    { mint: "m5", rule: "unclear", human: "rug" },
    { mint: "m6", rule: "rug", human: "unclear" },
  ]);
  assert.ok(result.warnings.includes("3 of 7 audit pairs hold an unclear verdict, so kappa leaves them out"));
  assert.equal(result.warnings.some((line) => line.startsWith("audit kappa")), false);
});

test("empty audit reports a null rate, never the zero of auditAgreement", () => {
  const result = summarizeEvalCalibrationAudit(input(CALIBRATED, { audit: { human: [], key: [] } }));
  assert.equal(result.auditStatus, "empty");
  assert.deepEqual(result.audit, {
    status: "empty", total: 0, agree: 0, rate: null, decidablePairs: 0, unclearPairs: 0, kappa: null, disagreements: [],
  });
  assert.ok(result.warnings.includes("audit has no rows: agreement is unmeasured, not perfect"));
  assert.equal(result.warnings.some((line) => line.startsWith("audit kappa")), false);
});

test("one-class decidable audit leaves kappa unmeasured and says so", () => {
  const result = summarizeEvalCalibrationAudit(input(CALIBRATED, {
    audit: {
      human: [{ mint: "a", verdict: "rug" }, { mint: "b", verdict: "rug" }, { mint: "c", verdict: "unclear" }],
      key: [{ mint: "c", rule: "unclear" }, { mint: "b", rule: "rug" }, { mint: "a", rule: "rug" }],
    },
  }));
  assert.ok(result.audit !== null);
  assert.equal(result.audit.agree, 3);
  assert.equal(result.audit.rate, 1);
  assert.equal(result.audit.decidablePairs, 2);
  assert.equal(result.audit.unclearPairs, 1);
  assert.equal(result.audit.kappa, null);
  assert.ok(result.warnings.includes("audit kappa is unmeasured: the decidable pairs are empty or use one class only"));
});

test("malformed audit input is refused, not partly summarised", () => {
  const bad: unknown[] = [
    null,
    { human: AUDIT.human },
    { human: "m1", key: [] },
    { human: AUDIT.human, key: AUDIT.key.slice(1) },
    { human: [{ mint: "m1", verdict: "rug" }], key: [{ mint: "m2", rule: "rug" }] },
    { human: [{ mint: "m1", verdict: "rug" }, { mint: "m1", verdict: "rug" }], key: [{ mint: "m1", rule: "rug" }, { mint: "m2", rule: "rug" }] },
    { human: [{ mint: "m1", verdict: "maybe" }], key: [{ mint: "m1", rule: "rug" }] },
    { human: [{ mint: "has space", verdict: "rug" }], key: [{ mint: "has space", rule: "rug" }] },
  ];
  for (const audit of bad) {
    assert.throws(
      () => summarizeEvalCalibrationAudit(input(CALIBRATED, { audit: audit as EvalAuditPairs })),
      Error,
      "audit " + JSON.stringify(audit),
    );
  }
});

test("bin count is checked here instead of defaulting to ten", () => {
  for (const binCount of [0, -1, 1.5, Number.NaN, MAX_CALIBRATION_BINS + 1, undefined, null, "10"]) {
    assert.throws(
      () => summarizeEvalCalibrationAudit(input(CALIBRATED, { binCount: binCount as number })),
      /binCount must be an integer within 1\.\.10000/u,
      "binCount " + String(binCount),
    );
  }
  const one = summarizeEvalCalibrationAudit(input(OVERCONFIDENT, { binCount: 1 }));
  assert.equal(one.reliability.length, 1);
  near(one.expectedCalibrationError, 0.4, "one bin ece");
  const most = summarizeEvalCalibrationAudit(input(OVERCONFIDENT, { binCount: MAX_CALIBRATION_BINS, bootstrap: { seed: 1, resamples: 5 } }));
  assert.equal(most.emptyBinCount, MAX_CALIBRATION_BINS - 1);
});

test("malformed rows and bootstrap settings throw before any figure is produced", () => {
  const rows: unknown[] = [
    [{ label: 2, score: 0.5 }],
    [{ label: true, score: 0.5 }],
    [{ label: 1, score: Number.NaN }],
    [{ label: 0, score: 1.0000001 }],
    [{ label: 0, score: -0.1 }],
    [null],
    "not rows",
  ];
  for (const samples of rows) {
    assert.throws(() => summarizeEvalCalibrationAudit(input(samples as CalibrationSample[])), Error, JSON.stringify(samples));
  }
  const settings: unknown[] = [
    undefined,
    null,
    { seed: -1, resamples: 10 },
    { seed: 2 ** 32, resamples: 10 },
    { seed: 1, resamples: 0 },
    { seed: 1, resamples: 10, confidence: 1 },
    { seed: 1, resamples: 10, minSamples: 1 },
  ];
  for (const bootstrap of settings) {
    assert.throws(
      () => summarizeEvalCalibrationAudit(input(CALIBRATED, { bootstrap: bootstrap as EvalCalibrationAuditInput["bootstrap"] })),
      Error,
      "settings " + JSON.stringify(bootstrap),
    );
  }
  for (const whole of [null, undefined, 7, "input"]) {
    assert.throws(() => summarizeEvalCalibrationAudit(whole as unknown as EvalCalibrationAuditInput), /input must be an object/u);
  }
});

test("score 1 and boundary scores land in the bins calibrationSummary uses", () => {
  const samples = [
    ...repeat(10, 1, 1), ...repeat(10, 0, 0), ...repeat(10, 1, 0.5), ...repeat(10, 0, 0.5),
  ];
  const result = summarizeEvalCalibrationAudit(input(samples, { bootstrap: { seed: 2, resamples: 100 } }));
  assert.deepEqual(result.reliability.map((bin) => bin.count), [10, 0, 20, 10]);
  assert.equal(result.expectedCalibrationError, 0);
  assert.equal(result.maxCalibrationError, 0);
  near(result.brierScore, 0.125, "brier");
  near(result.brierSkill, 0.5, "skill");
});
