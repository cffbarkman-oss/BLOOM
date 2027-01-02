/*
 * Cross-module invariants of the seeded bootstrap, calibration bins, dataset join and dataset audit.
 * Every row, mint and score here is synthetic. Tests that note "current behaviour" pin what the source
 * does today, so a deliberate change has to update them.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bootstrapInterval,
  DEFAULT_CONFIDENCE,
  DEFAULT_MIN_SAMPLES,
  MAX_RESAMPLES,
  mulberry32Uint32,
  uniformBelow,
} from "../src/bootstrap.js";
import { summarizeEvalCalibrationAudit, type EvalAuditPairs } from "../src/calibration-audit-summary.js";
import {
  calibrationSummary,
  expectedCalibrationError,
  MAX_CALIBRATION_BINS,
  reliabilityBins,
  type CalibrationSample,
} from "../src/calibration-bins.js";
import {
  auditDataset,
  auditJoinedDataset,
  joinDataset,
  type DatasetJoin,
  type StoredMint,
  type StoredMints,
} from "../src/dataset.js";
import type { LabelRecord } from "../src/labelling.js";

const UINT32 = 2 ** 32;

/** A seeded integer picker for fixtures, built on the tested generator. */
function picker(seed: number): (bound: number) => number {
  const next = mulberry32Uint32(seed);
  return (bound) => uniformBelow(next, bound);
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function mean(sample: readonly number[]): number {
  return sample.reduce((sum, value) => sum + value, 0) / sample.length;
}

/** Scores mix random thousandths with exact bin boundaries, labels are random. */
function randomSamples(seed: number, count: number): CalibrationSample[] {
  const pick = picker(seed);
  return Array.from({ length: count }, () => ({
    label: pick(2) === 0 ? 0 as const : 1 as const,
    score: pick(4) === 0 ? pick(11) / 10 : pick(1001) / 1000,
  }));
}

/** The next double below a positive finite value. */
function nextDown(value: number): number {
  const float = new Float64Array([value]);
  const bits = new BigUint64Array(float.buffer);
  bits[0] = (bits[0] as bigint) - 1n;
  return float[0] as number;
}

function label(mint: string, verdict: string): LabelRecord {
  return {
    mint,
    verdict: verdict as LabelRecord["verdict"],
    verifier: "synthetic",
    labelledAt: "2026-12-22T00:00:00Z",
    notes: "synthetic",
    evidence: [],
  };
}

function seen(mint: string, trades = 1, lastTradeAt: number | null = 1): StoredMint {
  return { mint, trades, lastTradeAt };
}

/** Ten rug and thirty survivor rows: the smallest file that the default audit calls ready. */
function readyRows(rug = 10, survivor = 30): Array<{ mint: string; label: string; trades: number; lastTradeAt: number }> {
  return Array.from({ length: rug + survivor }, (_, index) => ({
    mint: "ready" + index,
    label: index < rug ? "rug" : "survivor",
    trades: 1,
    lastTradeAt: 1,
  }));
}

test("mulberry32 outputs are pinned, independent per generator and seeded modulo 2^32", () => {
  // Literals computed outside this repository with arbitrary-precision integers.
  const golden: Array<[number, number[]]> = [
    [0, [1144304738, 1416247, 958946056, 627933444, 2007157716]],
    [1, [2693262067, 11749833, 2265367787, 4213581821, 4159151403]],
    [20261222, [2465602942, 3081242462, 3942356852, 4249080180, 3045456662]],
    [0xffffffff, [3850105811, 813802916, 3073704848, 4054706436, 3630262831]],
  ];
  // Interleaved draws: a generator with shared state would break these sequences.
  const streams = golden.map(([seed]) => mulberry32Uint32(seed));
  const drawn: number[][] = golden.map(() => []);
  for (let step = 0; step < 5; step += 1) {
    streams.forEach((next, index) => drawn[index]?.push(next()));
  }
  assert.deepEqual(drawn, golden.map(([, values]) => values));

  // The raw generator coerces its seed with >>> 0; only bootstrapInterval refuses such seeds.
  for (const [given, same] of [[-1, 0xffffffff], [UINT32 + 1, 1], [1.9, 1], [Number.NaN, 0]] as const) {
    assert.equal(mulberry32Uint32(given)(), mulberry32Uint32(same)(), "seed " + given);
  }
});

test("uniformBelow rejects exactly from the last whole multiple of the bound", () => {
  for (const bound of [1, 3, 7, 10, 1000, 2 ** 31, 2 ** 31 + 1, UINT32 - 1, UINT32]) {
    const limit = UINT32 - (UINT32 % bound);
    assert.equal(uniformBelow(() => limit - 1, bound), bound - 1, "last accepted, bound " + bound);
    if (limit === UINT32) continue;
    const outputs = [limit, UINT32 - 1, 0];
    let calls = 0;
    assert.equal(uniformBelow(() => outputs[calls++] as number, bound), 0, "bound " + bound);
    assert.equal(calls, 3, "both rejected values are redrawn, bound " + bound);
  }
});

test("seeded index draws repeat per seed, stay inside [0, n) and reach every index", () => {
  for (const bound of [1, 2, 3, 17, 30, 101]) {
    const draw = (seed: number): number[] => {
      const pick = picker(seed);
      return Array.from({ length: 4_000 }, () => pick(bound));
    };
    const first = draw(99);
    assert.deepEqual(draw(99), first);
    assert.ok(first.every((index) => Number.isInteger(index) && index >= 0 && index < bound), "bound " + bound);
    assert.equal(new Set(first).size, bound, "every index below " + bound);
    if (bound > 1) assert.notDeepEqual(draw(100), first);
  }
});

test("default minimum, confidence and resample ceiling hold at their exact values", () => {
  assert.equal(DEFAULT_MIN_SAMPLES, 30);
  assert.equal(DEFAULT_CONFIDENCE, 0.95);
  assert.equal(MAX_RESAMPLES, 1_000_000);

  const rows = Array.from({ length: 30 }, (_, index) => index);
  const short = bootstrapInterval(rows.slice(1), mean, { seed: 1, resamples: 10 });
  assert.equal(short.status, "insufficient-samples");
  assert.equal(short.interval, null);
  const enough = bootstrapInterval(rows, mean, { seed: 1, resamples: 10 });
  assert.ok(enough.status === "measured");
  assert.equal(enough.confidence, 0.95);

  let calls = 0;
  const count = (): number => { calls += 1; return 0; };
  const most = bootstrapInterval([0, 1], count, { seed: 1, resamples: MAX_RESAMPLES, minSamples: 2 });
  assert.ok(most.status === "measured");
  assert.equal(most.measuredResamples, MAX_RESAMPLES);
  assert.equal(calls, MAX_RESAMPLES + 1);
  calls = 0;
  assert.throws(
    () => bootstrapInterval([0, 1], count, { seed: 1, resamples: MAX_RESAMPLES + 1, minSamples: 2 }),
    /resamples/,
  );
  assert.equal(calls, 0);
});

test("interval bounds are ordered and never clamped onto the estimate", () => {
  const rows = Array.from({ length: 40 }, (_, index) => (index * 13) % 40);
  for (let seed = 0; seed < 25; seed += 1) {
    const result = bootstrapInterval(rows, mean, { seed, resamples: 400 });
    assert.ok(result.status === "measured" && result.interval !== null);
    assert.ok(result.interval.low < result.interval.high, "seed " + seed);
    assert.ok(result.interval.low <= result.estimate && result.estimate <= result.interval.high, "seed " + seed);
  }
  // The ordering low <= estimate <= high is not guaranteed for a biased statistic: resampling with replacement
  // loses distinct values, so the whole interval sits below the full-sample count of 40.
  const distinct = bootstrapInterval(rows, (sample) => new Set(sample).size, { seed: 4, resamples: 500 });
  assert.ok(distinct.status === "measured" && distinct.interval !== null);
  assert.equal(distinct.estimate, 40);
  assert.ok(distinct.interval.low <= distinct.interval.high);
  assert.ok(distinct.interval.high < distinct.estimate, "high " + distinct.interval.high);
});

test("reliability bins tile 0..1 and conserve rows and positives at every size they accept", () => {
  const samples = deepFreeze(randomSamples(5, 700));
  const positives = samples.filter((sample) => sample.label === 1).length;
  for (const bins of [1, 2, 3, 7, 10, 29, 64, 1000, MAX_CALIBRATION_BINS]) {
    const table = reliabilityBins(samples, bins);
    assert.equal(table.length, bins);
    assert.equal(table.reduce((sum, bin) => sum + bin.count, 0), samples.length, "count, bins " + bins);
    assert.equal(table.reduce((sum, bin) => sum + bin.positives, 0), positives, "positives, bins " + bins);
    assert.equal(table[0]?.low, 0);
    assert.equal(table[bins - 1]?.high, 1);
    assert.ok(table.every((bin, index) => index === 0 || bin.low === table[index - 1]?.high), "gapless, bins " + bins);
    assert.ok(table.every((bin) => bin.positives <= bin.count && (bin.count === 0) === (bin.gap === null)));
    assert.ok(table.every((bin) => bin.meanScore === null
      || (bin.meanScore >= bin.low - 1e-12 && bin.meanScore <= bin.high + 1e-12)), "mean inside bin, bins " + bins);
  }
  assert.equal(MAX_CALIBRATION_BINS, 10_000);
  assert.throws(() => reliabilityBins(samples, MAX_CALIBRATION_BINS + 1), /1\.\.10000/);
  assert.throws(() => expectedCalibrationError(samples, MAX_CALIBRATION_BINS + 1), /1\.\.10000/);
});

test("every boundary k/n opens bin k and the double below it stays under", () => {
  const counts = (scores: number[], bins: number): number[] =>
    reliabilityBins(scores.map((score) => ({ label: 0 as const, score })), bins).map((bin) => bin.count);
  for (let bins = 1; bins <= 200; bins += 1) {
    const at = Array.from({ length: bins + 1 }, (_, k) => k / bins);
    // the last bin holds two rows because it takes the score 1 as well
    const expectedAt = Array.from({ length: bins }, (_, b) => (b === bins - 1 ? 2 : 1));
    assert.deepEqual(counts(at, bins), expectedAt, "boundaries, bins " + bins);
    const under = at.slice(1).map(nextDown);
    assert.ok(under.every((score, k) => score < (at[k + 1] as number)));
    assert.deepEqual(counts(under, bins), Array.from({ length: bins }, () => 1), "below, bins " + bins);
  }
});

test("ECE stays inside 0..1 and is exactly zero for dyadic scores that are calibrated", () => {
  for (let seed = 0; seed < 40; seed += 1) {
    const samples = randomSamples(seed, 1 + seed * 3);
    for (const bins of [1, 4, 10, 33]) {
      const ece = expectedCalibrationError(samples, bins);
      assert.ok(ece !== null && ece >= 0 && ece <= 1, "seed " + seed + " bins " + bins + " ece " + ece);
      assert.equal(calibrationSummary(samples, { bins }).expectedCalibrationError, ece);
    }
  }
  // Each score k/8 has exactly k of its 8 rows positive, for every k including both extremes.
  const calibrated = Array.from({ length: 9 }, (_, k) =>
    Array.from({ length: 8 }, (_, row) => ({ label: row < k ? 1 as const : 0 as const, score: k / 8 }))).flat();
  for (const bins of [1, 2, 4, 8, 16, 100]) {
    assert.equal(expectedCalibrationError(calibrated, bins), 0, "bins " + bins);
  }
  // Current behaviour: non-dyadic calibrated scores leave a rounding residue, not an exact zero.
  const tenth = Array.from({ length: 10 }, (_, row) => ({ label: row === 0 ? 1 as const : 0 as const, score: 0.1 }));
  assert.equal(expectedCalibrationError(tenth, 10), 1.1102230246251566e-17);
  assert.equal(expectedCalibrationError([{ label: 0, score: 1 }, { label: 1, score: 0 }], 2), 1);
});

test("splitting bins never lowers ECE and reordering rows keeps it", () => {
  for (const seed of [2, 8, 21]) {
    const samples = randomSamples(seed, 300);
    for (const chain of [[1, 2, 4, 8, 16, 32, 64], [1, 5, 10, 50, 100, 1000]]) {
      let coarser = 0;
      for (const bins of chain) {
        const ece = expectedCalibrationError(samples, bins) as number;
        assert.ok(ece >= coarser - 1e-12, "seed " + seed + " bins " + bins);
        coarser = ece;
        const reversed = expectedCalibrationError([...samples].reverse(), bins) as number;
        assert.ok(Math.abs(reversed - ece) <= 1e-12);
      }
      assert.ok(coarser > (expectedCalibrationError(samples, 1) as number), "refinement exposes hidden error");
    }
  }
});

test("seeded joins account for every label and stored mint exactly once", () => {
  const pool = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l"];
  const totals = { rows: 0, unclear: 0, unmatched: 0, refused: 0, rejected: 0, badStored: 0, backlog: 0 };
  for (let seed = 0; seed < 400; seed += 1) {
    const pick = picker(seed);
    const mint = (): string => pool[pick(pool.length)] as string;

    const goodLabels: LabelRecord[] = [];
    const labels = Array.from({ length: pick(12) }, () => {
      const flaw = pick(10);
      if (flaw === 0) return label("has space", "rug");
      if (flaw === 1) return label(mint(), "maybe");
      const record = label(mint(), ["rug", "survivor", "unclear"][pick(3)] as string);
      goodLabels.push(record);
      return record;
    });
    const goodStored: StoredMint[] = [];
    const mints = Array.from({ length: pick(12) }, () => {
      const flaw = pick(12);
      if (flaw === 0) return seen(mint(), 0);
      if (flaw === 1) return seen(mint(), 1, -1);
      const entry = seen(mint(), 1 + pick(5), pick(3) === 0 ? null : 1 + pick(1000));
      goodStored.push(entry);
      return entry;
    });
    const stored: StoredMints = deepFreeze({ mints, malformed: pick(3), conflictingTrades: 0 });
    const problems = Array.from({ length: pick(3) }, (_, index) => "problem " + index);
    const input = deepFreeze(pick(2) === 0 ? labels : { records: labels, problems });
    const imported = Array.isArray(input) ? 0 : problems.length;
    const before = JSON.stringify([stored, input]);

    const join = joinDataset(stored, input);

    const once = <T extends { mint: string }>(all: T[]): T[] =>
      all.filter((one) => all.filter((other) => other.mint === one.mint).length === 1);
    const units = once(goodLabels);
    const observed = once(goodStored);
    const unmatched = units.filter((unit) => unit.verdict !== "unclear" && !observed.some((one) => one.mint === unit.mint));
    const supplied = (unit: LabelRecord): boolean => mints.some((one) => one.mint === unit.mint);
    assert.deepEqual(join.labelsWithoutTrades, unmatched.filter((unit) => !supplied(unit)).map((unit) => unit.mint).sort(), "seed " + seed);
    assert.deepEqual(join.labelsWithRejectedTrades, unmatched.filter(supplied).map((unit) => unit.mint).sort(), "seed " + seed);
    assert.equal(join.unclear, units.filter((unit) => unit.verdict === "unclear").length, "seed " + seed);
    assert.equal(join.rejectedLabelRows, labels.length - units.length + imported, "seed " + seed);
    assert.equal(join.malformedStoreLines, stored.malformed + mints.length - observed.length, "seed " + seed);
    assert.equal(join.labelImportDiagnostics, Array.isArray(input) ? "not-provided" : "provided");
    assert.equal(
      join.rows.length + join.unclear + join.labelsWithoutTrades.length + join.labelsWithRejectedTrades.length
        + join.rejectedLabelRows - imported,
      labels.length,
      "label conservation, seed " + seed,
    );
    assert.deepEqual(
      join.unlabelledMints,
      observed.map((one) => one.mint).filter((one) => !goodLabels.some((good) => good.mint === one)).sort(),
      "seed " + seed,
    );
    for (const row of join.rows) {
      const source = observed.find((one) => one.mint === row.mint);
      assert.equal(row.label, units.find((unit) => unit.mint === row.mint)?.verdict);
      assert.deepEqual([row.trades, row.lastTradeAt], [source?.trades, source?.lastTradeAt]);
    }
    // The join output is always a clean dataset: audit finds nothing to drop from it.
    const audit = auditDataset(deepFreeze(join.rows), 0);
    assert.equal(audit.rows, join.rows.length);
    assert.equal(audit.rug + audit.survivor, join.rows.length);
    assert.ok(audit.blockers.every((blocker) => !/malformed|duplicate/.test(blocker)), "seed " + seed);
    assert.equal(JSON.stringify([stored, input]), before);

    totals.rows += join.rows.length;
    totals.unclear += join.unclear;
    totals.unmatched += join.labelsWithoutTrades.length;
    totals.refused += join.labelsWithRejectedTrades.length;
    totals.rejected += join.rejectedLabelRows;
    totals.badStored += join.malformedStoreLines - stored.malformed;
    totals.backlog += join.unlabelledMints.length;
  }
  for (const [name, total] of Object.entries(totals)) assert.ok(total > 50, name + " exercised only " + total);
});

test("a joined audit keeps every rejected or unmatched source visible", () => {
  const stored: StoredMints = deepFreeze({
    mints: [seen("kept"), seen("backlog"), seen("zero", 0)],
    malformed: 2,
    conflictingTrades: 1,
  });
  const labels = deepFreeze({
    records: [label("kept", "rug"), label("absent", "survivor"), label("twice", "rug"), label("twice", "rug")],
    problems: ["synthetic problem"],
  });
  const join: DatasetJoin = deepFreeze(joinDataset(stored, labels));
  const before = JSON.stringify(join);
  assert.deepEqual(
    [join.rows.map((row) => row.mint), join.labelsWithoutTrades, join.unlabelledMints],
    [["kept"], ["absent"], ["backlog"]],
  );
  assert.deepEqual([join.malformedStoreLines, join.rejectedLabelRows, join.conflictingTrades], [3, 3, 1]);

  const bare = auditDataset(join.rows);
  const joined = auditJoinedDataset(join);
  assert.deepEqual(joined.blockers, [
    "3 rejected store row(s)",
    "3 rejected label row(s)",
    "1 labels without observations",
    ...bare.blockers,
  ]);
  assert.deepEqual({ ...joined, blockers: bare.blockers }, bare);
  assert.equal(JSON.stringify(join), before);
});

test("the calibration audit refuses the label defects that a join counts", () => {
  const stored: StoredMints = { mints: [seen("m1"), seen("m2"), seen("m3")], malformed: 0, conflictingTrades: 0 };
  const clean = [label("m1", "rug"), label("m2", "survivor"), label("m3", "rug")];
  const join = joinDataset(stored, clean);
  const samples = deepFreeze(join.rows.map((row) => ({ label: row.label === "rug" ? 1 as const : 0 as const, score: 0.5 })));
  const human = join.rows.map((row) => ({ mint: row.mint, verdict: row.label }));
  const key = join.rows.map((row) => ({ mint: row.mint, rule: row.label }));
  const run = (audit: EvalAuditPairs) => summarizeEvalCalibrationAudit({
    samples, binCount: 2, bootstrap: { seed: 1, resamples: 5 }, audit: deepFreeze(audit),
  });

  const agreed = run({ human, key });
  assert.equal(agreed.audit?.total, join.rows.length);
  assert.equal(agreed.audit?.agree, join.rows.length);
  assert.equal(agreed.sampleCount, join.rows.length);

  const [first, second, third] = clean as [LabelRecord, LabelRecord, LabelRecord];
  // Missing: the join reports the mint as backlog; the audit refuses the short key.
  assert.deepEqual(joinDataset(stored, [first, second]).unlabelledMints, ["m3"]);
  assert.throws(() => run({ human, key: key.slice(0, 2) }), /same number of rows/);
  // Duplicate: both rows are rejected by the join; the audit refuses on either side.
  assert.equal(joinDataset(stored, [first, first, third]).rejectedLabelRows, 2);
  assert.throws(() => run({ human, key: [key[0]!, key[0]!, key[2]!] }), /duplicate key mint m1/);
  assert.throws(() => run({ human: [human[0]!, human[0]!, human[2]!], key }), /no unused key row for mint m1/);
  // Mismatched: an unknown mint is unmatched in the join and refused by the audit.
  assert.deepEqual(joinDataset(stored, [first, second, label("m9", "rug")]).labelsWithoutTrades, ["m9"]);
  assert.throws(() => run({ human, key: [key[0]!, key[1]!, { mint: "m9", rule: "rug" }] }), /no unused key row for mint m3/);
});

test("dataset audit and join count the same duplicate and malformed units", () => {
  const records = [label("x", "rug"), label("x", "survivor"), label("y", "rug"), label("y", "rug"), label("z", "rug")];
  const rows = deepFreeze([
    ...records.map((record) => ({ mint: record.mint, label: record.verdict, trades: 1, lastTradeAt: 1 })),
    { mint: "w", label: "rug", trades: 0, lastTradeAt: 1 },
  ]);
  const audit = auditDataset(rows, 1);
  assert.equal(audit.rows, 1);
  assert.match(audit.blockers.join("; "), /^1 malformed row\(s\).*; 4 duplicate unit row\(s\)/);
  const stored: StoredMints = { mints: ["x", "y", "z"].map((mint) => seen(mint)), malformed: 0, conflictingTrades: 0 };
  const join = joinDataset(stored, records);
  assert.equal(join.rejectedLabelRows, 4);
  assert.deepEqual(join.rows.map((row) => row.mint), ["z"]);
});

test("readiness turns at forty rows and ten rows of each class", () => {
  assert.deepEqual(auditDataset(deepFreeze(readyRows())).blockers, []);
  assert.deepEqual(auditDataset(readyRows(30, 10)).blockers, []);
  assert.deepEqual(auditDataset(readyRows(10, 29)).blockers, ["only 39 of 40 rows: label 1 more"]);
  assert.deepEqual(auditDataset(readyRows(9, 31)).blockers, ["only 9 rug rows: a precision estimate needs at least 10"]);
  assert.deepEqual(auditDataset(readyRows(31, 9)).blockers, ["only 9 survivor rows: a recall estimate needs at least 10"]);
});

test("a twice-stored mint is dropped and its label is listed as rejected data", () => {
  const stored: StoredMints = deepFreeze({ mints: [seen("dup"), seen("dup", 5)], malformed: 0, conflictingTrades: 0 });
  const join = joinDataset(stored, [label("dup", "rug"), label("absent", "rug")]);
  assert.deepEqual(join.rows, []);
  assert.deepEqual(join.labelsWithRejectedTrades, ["dup"]);
  assert.deepEqual(join.labelsWithoutTrades, ["absent"]);
  assert.deepEqual(join.unlabelledMints, []);
  assert.equal(join.malformedStoreLines, 2);
});

test("joined rows and the backlog share one code unit order", () => {
  const stored: StoredMints = {
    mints: ["a", "c", "B", "D"].map((mint) => seen(mint)),
    malformed: 0,
    conflictingTrades: 0,
  };
  const join = joinDataset(stored, deepFreeze([label("a", "rug"), label("B", "rug")]));
  assert.deepEqual(join.rows.map((row) => row.mint), ["B", "a"]);
  assert.deepEqual(join.unlabelledMints, ["D", "c"]);
});
