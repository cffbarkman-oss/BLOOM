import assert from "node:assert/strict";
import test from "node:test";
import { inspect } from "node:util";
import { calibrate, type Sample } from "../src/calibration.synthetic.js";

const cohorts = [
  { path: "dbc-damm", side: "buy", outputMint: "base" },
  { path: "dbc-damm", side: "sell", outputMint: "quote" },
  { path: "launchlab-cpmm", side: "buy", outputMint: "base" },
  { path: "launchlab-cpmm", side: "sell", outputMint: "quote" },
] as const;

function sample(at: number, overrides: Partial<Sample> = {}): Sample {
  return { synthetic: true, profile: "test", lane: "synthetic", ...cohorts[0], outputDecimals: 0,
    id: String(at), at, target: 4n, receipt: 2n, ...overrides };
}

const invalidSample = { message: "Invalid synthetic sample" };
const invalidTimes = [NaN, Infinity, -Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1, Number.MIN_SAFE_INTEGER - 1];

test("cutoffs and sample times must be safe integers", () => {
  for (const at of invalidTimes) {
    assert.throws(() => calibrate("dbc-damm", "buy", [sample(0)], at),
      { message: "Invalid time window" }, `cutoff ${at}`);
    assert.throws(() => calibrate("dbc-damm", "buy", [sample(at)], 0), invalidSample, `at ${at}`);
  }
  for (const cutoff of [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER]) {
    const report = calibrate("dbc-damm", "buy", [sample(cutoff)], cutoff);
    assert.deepEqual(report.training, { assigned: 0, usable: 0 });
    assert.deepEqual(report.validation, { assigned: 1, usable: 1 });
  }
});

test("each cohort enforces its path, side, mint and zero decimals", () => {
  for (const cohort of cohorts) {
    const { path, side, outputMint } = cohort;
    const valid = sample(9, cohort);
    const mismatches: Partial<Sample>[] = [
      { path: path === "dbc-damm" ? "launchlab-cpmm" : "dbc-damm" },
      { side: side === "buy" ? "sell" : "buy" },
      { outputMint: outputMint === "base" ? "quote" : "base" },
      { outputDecimals: 1 }, { outputDecimals: -1 },
    ];
    for (const mismatch of mismatches) {
      const wrong = sample(10, { ...cohort, ...mismatch });
      const label = `${path} ${side} ${inspect(mismatch)}`;
      assert.throws(() => calibrate(path, side, [wrong], 10), invalidSample, label);
      assert.throws(() => calibrate(path, side, [valid, wrong], 10), invalidSample, label);
    }
  }
});

test("invalid provenance, empty ids and malformed amounts fail closed", () => {
  const corruptions = [
    { synthetic: false }, { profile: "devnet" }, { lane: "recorded" }, { id: "" },
    { target: 0n }, { target: -1n }, { receipt: -1n }, { target: 1 }, { receipt: 0 },
  ] satisfies Partial<Record<keyof Sample, unknown>>[];
  for (const change of corruptions) {
    const row = { ...sample(1), ...change } as Sample;
    assert.throws(() => calibrate("dbc-damm", "buy", [sample(0), row], 2),
      invalidSample, inspect(change));
  }
});

test("ids stay unique across windows even for unpaired samples", () => {
  const held = sample(10);
  const run = (rows: Sample[]) => calibrate("dbc-damm", "buy", rows, 10);
  for (const first of [sample(9), sample(9, { target: null })]) {
    assert.deepEqual(run([first, held]).validation, { assigned: 1, usable: 1 });
    assert.throws(() => run([first, { ...held, id: first.id }]), invalidSample);
    assert.throws(() => run([held, { ...first, id: held.id }]), invalidSample);
  }
});

test("the cutoff stays held out and both windows count zero receipts", () => {
  const units = 9_007_199_254_740_993n;
  for (const cohort of cohorts) {
    const { path, side, outputMint } = cohort;
    const rows = [
      sample(10, { ...cohort, target: 11n, receipt: 0n }),
      sample(8, { ...cohort, target: units, receipt: units }),
      sample(11, { ...cohort, target: 6n, receipt: 2n }),
      sample(9, { ...cohort, target: 2n * units, receipt: 0n }),
    ];
    const report = calibrate(path, side, rows, 10);
    assert.equal(report.path, path);
    assert.equal(report.side, side);
    assert.equal(report.outputMint, outputMint);
    assert.equal(report.outputDecimals, 0);
    assert.deepEqual(report.training, { assigned: 2, usable: 2 });
    assert.deepEqual(report.validation, { assigned: 2, usable: 2 });
    assert.equal(report.sufficient, true);
    assert.deepEqual(report.fit, { numerator: units, denominator: 3n * units });
    // The rejection at the cutoff misses by floor(11 / 3). The later receipt matches exactly.
    assert.equal(report.heldOutMaxAbsoluteErrorUnits, 3n);
  }
});

test("null fields reduce coverage independently in each window", () => {
  const pairs = Array.from({ length: 9 }, (_, i) => [sample(i + 1), sample(i + 11)]).flat();
  const windows = [[0, "training", "validation"], [10, "validation", "training"]] as const;
  for (const [at, affected, other] of windows) {
    for (const missing of [{ target: null, receipt: 100n }, { target: 100n, receipt: null }]) {
      const rows = [...pairs, sample(at, missing)];
      const exact = calibrate("dbc-damm", "buy", rows, 10);
      assert.deepEqual(exact[affected], { assigned: 10, usable: 9 });
      assert.deepEqual(exact[other], { assigned: 9, usable: 9 });
      assert.equal(exact.sufficient, true);
      assert.deepEqual(exact.fit, { numerator: 18n, denominator: 36n });
      assert.equal(exact.heldOutMaxAbsoluteErrorUnits, 0n);

      // Removing one pair leaves 8/9 locally despite 17/18 overall.
      const sparse = calibrate("dbc-damm", "buy", rows.filter(row => row.at !== at + 1), 10);
      assert.deepEqual(sparse[affected], { assigned: 9, usable: 8 });
      assert.deepEqual(sparse[other], { assigned: 9, usable: 9 });
      assert.equal(sparse.sufficient, false);
      assert.equal(sparse.fit, null);
      assert.equal(sparse.heldOutMaxAbsoluteErrorUnits, null);
    }
  }
});
