import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { readFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";
import { mock, test } from "node:test";
import { BENCH_ROUTES, BENCH_SIZES, BENCH_SAMPLES, BENCH_WARMUPS } from "./bench-api.mjs";
import { compareReport, createBudgets, evaluateGate, runBenchmark, validateBudgets, validateReport } from "./perf-budgets.mjs";

// Every test in this file runs with these traps armed; the last test reads the record.
const attempts = [];
for (const [target, name] of [[childProcess, "spawn"], [childProcess, "spawnSync"], [net.Socket.prototype, "connect"], [globalThis, "fetch"]])
  mock.method(target, name, () => { attempts.push(name); throw new Error("blocked in unit tests: " + name); });
syncBuiltinESMExports();

const machine = { node: "v22.synthetic", platform: "linux", arch: "x64", release: "6.synthetic", cpu: "synthetic CPU",
  logicalCpus: 4, totalMemoryBytes: 1024, heapLimitBytes: 512 };
const report = (factor = 1) => ({
  schemaVersion: 1, synthetic: true, startedAt: new Date(1000 * factor).toISOString(), machine: { ...machine },
  sizes: BENCH_SIZES.map(events => ({
    synthetic: true, events, warmups: BENCH_WARMUPS, seedMs: 1, storeOpenMs: 1, peakRssBytes: 1000 * factor,
    routes: BENCH_ROUTES.map(route => ({
      synthetic: true, route, samples: BENCH_SAMPLES[events],
      p50Ms: factor, p95Ms: 2 * factor, p99Ms: 3 * factor,
    })),
  })),
});
const calibration = () => [report(1), report(2), report(3)];

test("perf budgets: exactly three consistent runs, max with 30% rounded-up headroom per metric", () => {
  const budgets = createBudgets(calibration());
  assert.equal(budgets.headroomPercent, 30);
  assert.equal(budgets.calibration.runs.length, 3);
  assert.equal(budgets.sizes[0].peakRssBytes, 3900);
  assert.equal(budgets.sizes[0].routes[0].p50Ms, 3.9);
  assert.equal(budgets.sizes[0].routes[0].p95Ms, 7.8);
  assert.equal(budgets.sizes[0].routes[0].p99Ms, 11.7);
  assert.doesNotThrow(() => validateBudgets(budgets));
  assert.throws(() => createBudgets(calibration().slice(0, 2)), /three/);
  const mixed = calibration();
  mixed[2].machine.cpu = "different synthetic CPU";
  assert.throws(() => createBudgets(mixed), /machine/);
  const duplicates = calibration();
  duplicates[2].startedAt = duplicates[1].startedAt;
  assert.throws(() => createBudgets(duplicates), /distinct run start/);
  budgets.sizes[0].routes[0].p99Ms += 100;
  assert.throws(() => validateBudgets(budgets), /calibration/);
});

test("perf budgets: unmeasured, unlabeled, partial and malformed evidence cannot pass validation", () => {
  const badEdits = [
    r => { delete r.synthetic; },
    r => { delete r.startedAt; },
    r => { r.startedAt = "unknown"; },
    r => { delete r.machine.cpu; },
    r => { r.sizes.pop(); },
    r => { r.sizes.push(r.sizes[0]); },
    r => { r.sizes[0].events = 9000; },
    r => { delete r.sizes[0].synthetic; },
    r => { delete r.sizes[0].peakRssBytes; },
    r => { r.sizes[0].peakRssBytes = Infinity; },
    r => { r.sizes[0].warmups = 0; },
    r => { delete r.sizes[0].storeOpenMs; },
    r => { r.sizes[0].routes.pop(); },
    r => { r.sizes[0].routes.push(r.sizes[0].routes[0]); },
    r => { r.sizes[0].routes[0].route = "not a route"; },
    r => { r.sizes[0].routes[0].synthetic = false; },
    r => { r.sizes[0].routes[0].samples = 1; },
    r => { delete r.sizes[0].routes[0].p50Ms; },
    r => { r.sizes[0].routes[0].p90Ms = 42; },
    r => { r.sizes[0].routes[0].p95Ms = NaN; },
    r => { r.sizes[0].routes[0].p99Ms = -1; },
    r => { r.sizes[0].routes[0].p50Ms = 10; },
  ];
  for (const edit of badEdits) {
    const r = report();
    edit(r);
    assert.throws(() => validateReport(r));
  }
  const invalid = createBudgets(calibration());
  invalid.sizes.pop();
  assert.throws(() => validateBudgets(invalid));
});

test("perf budgets: comparison reports every breach (including memory), equality passes", () => {
  const budgets = createBudgets(calibration());
  assert.deepEqual(compareReport(report(3), budgets), []);
  const r = report(4);
  const breaches = compareReport(r, budgets);
  assert.equal(breaches.length, BENCH_SIZES.length * (1 + BENCH_ROUTES.length * 3));
  assert.ok(breaches.some(x => x.metric === "peakRssBytes" && x.events === 1_000_000 && x.route === null));
  assert.ok(breaches.some(x => x.metric === "p99Ms" && x.route === BENCH_ROUTES[0]));
  assert.ok(breaches.every(x => x.synthetic === true && x.actual > x.budget));
  const equal = report();
  equal.sizes[0].peakRssBytes = budgets.sizes[0].peakRssBytes;
  equal.sizes[0].routes[0].p99Ms = budgets.sizes[0].routes[0].p99Ms;
  assert.deepEqual(compareReport(equal, budgets), []);
});

test("perf budgets: default opt-out validates without timing; explicit non-enforcing run reports only; enforce implies run", async () => {
  const budgets = createBudgets(calibration());
  let measured = 0;
  const measure = () => { measured += 1; return report(4); };
  const skipped = await evaluateGate({ budgets, measure, env: {} });
  assert.equal(measured, 0);
  assert.equal(skipped.exitCode, 0);
  assert.equal(skipped.result.status, "not-run");
  assert.equal(skipped.result.breaches, null);
  const reportOnly = await evaluateGate({ budgets, measure, env: { BARK_PERF_RUN: "1" } });
  assert.equal(measured, 1);
  assert.equal(reportOnly.exitCode, 0);
  assert.equal(reportOnly.result.status, "breach");
  const enforce = await evaluateGate({ budgets, measure, env: { BARK_PERF_ENFORCE: "1" } });
  assert.equal(measured, 2);
  assert.equal(enforce.exitCode, 1);
  assert.equal(enforce.result.status, "breach");
  const quiet = await evaluateGate({ budgets, measure: () => report(1), env: { BARK_PERF_ENFORCE: "1" } });
  assert.equal(quiet.exitCode, 0);
  assert.equal(quiet.result.status, "within-budget");
});

test("perf budgets: correctness and structural errors fail even in report-only mode", async () => {
  const budgets = createBudgets(calibration());
  await assert.rejects(evaluateGate({ budgets, measure: () => { throw new Error("bad response"); }, env: { BARK_PERF_RUN: "1" } }), /bad response/);
  await assert.rejects(evaluateGate({ budgets, measure: () => ({}), env: { BARK_PERF_RUN: "1" } }), /report/);
  await assert.rejects(evaluateGate({ budgets: {}, measure: () => report(), env: {} }), /budget/);
});

test("perf budgets: a failed benchmark child names its exit, signal, error and stderr, never passes", () => {
  const inner = "Synthetic benchmark size 1000000 failed: exit none, signal SIGTERM, error ETIMEDOUT, timed out after 900000 ms; stderr: (empty)";
  const failed = () => runBenchmark({ spawn: () => ({ status: 1, signal: null, stdout: "", stderr: inner + "\n" }) });
  assert.throws(failed, error => error.message === "synthetic benchmark failed (exit 1, signal none, error none; stderr: " + inner + ")");
  const killed = () => runBenchmark({ spawn: () => ({ status: null, signal: "SIGKILL", stdout: "", stderr: "" }) });
  assert.throws(killed, /^Error: synthetic benchmark failed \(exit none, signal SIGKILL, error none; stderr: \(empty\)\)$/);
  const buffered = () => runBenchmark({ spawn: () => ({ status: 0, signal: null, error: Object.assign(new Error("full"), { code: "ENOBUFS" }), stdout: "{}", stderr: "" }) });
  assert.throws(buffered, /error ENOBUFS/);
  assert.deepEqual(runBenchmark({ spawn: () => ({ status: 0, signal: null, stdout: JSON.stringify(report()), stderr: "" }) }), report());
});

const says = message => error => { assert.equal(error.message, message); return true; };
/** Edits of one report and the exact text that names the defect after "<context>". */
const REPORT_DEFECTS = [
  [r => { delete r.machine; }, ": missing machine"],
  [r => { delete r.sizes; delete r.schemaVersion; }, ": missing schemaVersion, sizes"],
  [r => { r.zeta = 1; r.breaches = []; }, ': unexpected ["breaches","zeta"]'],
  [r => { r.schemaVersion = "1"; }, ": invalid schema or provenance"],
  [r => { r.synthetic = 1; }, ": invalid schema or provenance"],
  [r => { r.startedAt = "2026-12-06"; }, ": missing or invalid run start time"],
  [r => { r.machine = null; }, " machine: expected an object, got null"],
  [r => { r.machine = [machine]; }, " machine: expected an object, got array"],
  [r => { delete r.machine.release; }, " machine: missing release"],
  [r => { delete r.machine.heapLimitBytes; }, " machine: missing heapLimitBytes"],
  [r => { r.machine.gpu = "synthetic"; }, ' machine: unexpected ["gpu"]'],
  [r => { r.machine.cpu = " "; }, " machine: cpu must be non-empty text, got string"],
  [r => { r.machine.heapLimitBytes = NaN; }, " machine: heapLimitBytes must be a positive safe integer, got NaN"],
  [r => { r.machine.logicalCpus = 0; }, " machine: logicalCpus must be a positive safe integer, got 0"],
  [r => { r.machine.totalMemoryBytes = 2 ** 53; }, " machine: totalMemoryBytes must be a positive safe integer, got 9007199254740992"],
  [r => { r.sizes = {}; }, ": missing or extra rows, expected 3, got object"],
  [r => { r.sizes = []; }, ": missing or extra rows, expected 3, got 0"],
  [r => { r.sizes[1] = null; }, ": row must be synthetic"],
  [r => { r.sizes[1] = r.sizes[0]; }, ": unknown or duplicate events"],
  [r => { r.sizes[0].events = "1000"; }, ": unknown or duplicate events"],
  [r => { delete r.sizes[0].seedMs; }, ": 1000 events: missing seedMs"],
  [r => { r.sizes[0].rssBytes = 1; }, ': 1000 events: unexpected ["rssBytes"]'],
  [r => { r.sizes[0].peakRssBytes = -1; }, ": 1000 events: peakRssBytes must be a positive safe integer, got -1"],
  [r => { r.sizes[0].peakRssBytes = 1.5; }, ": 1000 events: peakRssBytes must be a positive safe integer, got 1.5"],
  [r => { r.sizes[0].peakRssBytes = 1000n; }, ": 1000 events: peakRssBytes must be a positive safe integer, got bigint"],
  [r => { r.sizes[0].warmups = 4; }, ": 1000 events: warmups must be 3, got 4"],
  [r => { r.sizes[0].seedMs = 0; }, ": 1000 events: seedMs must be a positive finite number, got 0"],
  [r => { r.sizes[0].storeOpenMs = -Infinity; }, ": 1000 events: storeOpenMs must be a positive finite number, got -Infinity"],
  [r => { r.sizes[2].routes = null; }, ": 1000000 events routes: missing or extra rows, expected 11, got null"],
  [r => { r.sizes[2].routes[1] = r.sizes[2].routes[0]; }, ": 1000000 events routes: unknown or duplicate route"],
  [r => { r.sizes[2].routes[0].samples = 100; }, `: 1000000 events ${BENCH_ROUTES[0]}: samples must be 20, got 100`],
  [r => { delete r.sizes[0].routes[0].p95Ms; }, `: 1000 events ${BENCH_ROUTES[0]}: missing p95Ms`],
  [r => { r.sizes[0].routes[0].p90Ms = 1; }, `: 1000 events ${BENCH_ROUTES[0]}: unexpected ["p90Ms"]`],
  [r => { r.sizes[0].routes[0].p50Ms = NaN; }, `: 1000 events ${BENCH_ROUTES[0]}: p50Ms must be a positive finite number, got NaN`],
  [r => { r.sizes[0].routes[0].p95Ms = -2; }, `: 1000 events ${BENCH_ROUTES[0]}: p95Ms must be a positive finite number, got -2`],
  [r => { r.sizes[0].routes[0].p99Ms = Infinity; }, `: 1000 events ${BENCH_ROUTES[0]}: p99Ms must be a positive finite number, got Infinity`],
  [r => { r.sizes[0].routes[0].p50Ms = "1"; }, `: 1000 events ${BENCH_ROUTES[0]}: p50Ms must be a positive finite number, got string`],
  [r => { r.sizes[0].routes[0].p95Ms = 0.5; }, `: 1000 events ${BENCH_ROUTES[0]}: latency quantiles must not decrease`],
  [r => { r.sizes[0].routes[0].p99Ms = 3.5; }, `: 1000 events ${BENCH_ROUTES[0]}: latency quantiles must not decrease`],
];

test("perf budgets: every report defect has one exact message that names the field, value and run", () => {
  assert.equal(validateReport(report()).size, BENCH_SIZES.length);
  for (const [value, got] of [[undefined, "undefined"], [null, "null"], [[], "array"], ["report", "string"], [1, "1"]])
    assert.throws(() => validateReport(value), says("report: expected an object, got " + got));
  for (const [edit, detail] of REPORT_DEFECTS) {
    const bad = report(2);
    edit(bad);
    assert.throws(() => validateReport(bad), says("report" + detail));
    // The same defect inside the calibration blames that run, not the fresh report.
    assert.throws(() => createBudgets([report(1), bad, report(3)]), says("calibration run 2" + detail));
    const budgets = createBudgets(calibration());
    budgets.calibration.runs[1] = bad;
    assert.throws(() => validateBudgets(budgets), says("calibration run 2" + detail));
  }
});

test("perf budgets: messages do not depend on the key order of the file", () => {
  const reversed = value => Object.fromEntries(Object.entries(value).reverse());
  const bad = report();
  bad.b = 1; bad.a = 1;
  assert.throws(() => validateReport(bad), says('report: unexpected ["a","b"]'));
  assert.throws(() => validateReport(reversed(bad)), says('report: unexpected ["a","b"]'));
  const valid = report();
  valid.machine = reversed(valid.machine);
  assert.doesNotThrow(() => createBudgets([reversed(valid), report(2), report(3)]));
});

test("perf budgets: calibration refuses an empty, short, long, sparse or mismatched run list", () => {
  for (const [runs, got] of [[[], "0"], [[report(1)], "1"], [[...calibration(), report(4)], "4"], [undefined, "undefined"], [{ length: 3 }, "object"]])
    assert.throws(() => createBudgets(runs), says("calibration requires exactly three runs, got " + got));
  const sparse = calibration();
  delete sparse[1];
  assert.throws(() => createBudgets(sparse), says("calibration run 2: expected an object, got undefined"));
  // A metric missing or renamed in only one of the three runs is never averaged away.
  for (const [run, metric] of [[0, "p50Ms"], [1, "p95Ms"], [2, "p99Ms"]]) {
    const missing = calibration();
    delete missing[run].sizes[1].routes[4][metric];
    assert.throws(() => createBudgets(missing), says(`calibration run ${run + 1}: 100000 events ${BENCH_ROUTES[4]}: missing ${metric}`));
    const extra = calibration();
    extra[run].sizes[1].routes[4].p90Ms = 1;
    assert.throws(() => createBudgets(extra), says(`calibration run ${run + 1}: 100000 events ${BENCH_ROUTES[4]}: unexpected ["p90Ms"]`));
  }
  for (const key of ["release", "heapLimitBytes"]) {
    const mixed = calibration();
    mixed[2].machine[key] = key === "release" ? "7.synthetic" : 513;
    assert.throws(() => createBudgets(mixed), says("calibration requires a consistent machine"));
  }
});

test("perf budgets: a limit that overflows its number is refused, not stored as Infinity or rounded", () => {
  const slow = calibration();
  slow[0].sizes[0].routes[0].p99Ms = Number.MAX_VALUE;
  assert.throws(() => createBudgets(slow), says(`budget: 1000 events ${BENCH_ROUTES[0]}: p99Ms must be a positive finite number, got Infinity`));
  const large = calibration();
  large[0].sizes[0].peakRssBytes = Number.MAX_SAFE_INTEGER;
  assert.throws(() => createBudgets(large), /^Error: budget: 1000 events: peakRssBytes must be a positive safe integer, got \d+$/);
});

test("perf budgets: a budget with a missing, extra, unusable or edited entry is refused by name", () => {
  const route = BENCH_ROUTES[0];
  for (const [edit, message] of [
    [b => { delete b.calibration; }, "budget: missing calibration"],
    [b => { delete b.sizes; }, "budget: missing sizes"],
    [b => { b.advisory = true; }, 'budget: unexpected ["advisory"]'],
    [b => { b.calibration = null; }, "budget calibration: expected an object, got null"],
    [b => { delete b.calibration.machine; }, "budget calibration: missing machine"],
    [b => { b.calibration.note = "synthetic"; }, 'budget calibration: unexpected ["note"]'],
    [b => { b.calibration.synthetic = false; }, "budget: invalid schema, provenance or headroom"],
    [b => { b.schemaVersion = 2; }, "budget: invalid schema, provenance or headroom"],
    [b => { b.headroomPercent = 31; }, "budget: invalid schema, provenance or headroom"],
    [b => { b.calibration.runs = []; }, "calibration requires exactly three runs, got 0"],
    [b => { b.calibration.machine = { ...machine, cpu: "another synthetic CPU" }; }, "budget: calibration machine mismatch"],
    [b => { b.sizes.shift(); }, "budget: missing or extra rows, expected 3, got 2"],
    [b => { b.sizes[0].routes.pop(); }, "budget: 1000 events routes: missing or extra rows, expected 11, got 10"],
    [b => { delete b.sizes[0].routes[0].p99Ms; }, `budget: 1000 events ${route}: missing p99Ms`],
    [b => { b.sizes[0].routes[0].samples = 100; }, `budget: 1000 events ${route}: unexpected ["samples"]`],
    [b => { b.sizes[0].routes[0].p50Ms = 0; }, `budget: 1000 events ${route}: p50Ms must be a positive finite number, got 0`],
    [b => { b.sizes[0].routes[0].p95Ms = NaN; }, `budget: 1000 events ${route}: p95Ms must be a positive finite number, got NaN`],
    [b => { b.sizes[0].routes[0].p99Ms = null; }, `budget: 1000 events ${route}: p99Ms must be a positive finite number, got null`],
    [b => { b.sizes[0].peakRssBytes = 0; }, "budget: 1000 events: peakRssBytes must be a positive safe integer, got 0"],
    [b => { b.sizes[0].peakRssBytes += 1; }, "budget: thresholds must equal calibration with 30% headroom"],
  ]) {
    const budgets = createBudgets(calibration());
    edit(budgets);
    assert.throws(() => validateBudgets(budgets), says(message));
    assert.throws(() => compareReport(report(), budgets), says(message));
  }
  for (const [value, got] of [[undefined, "undefined"], [null, "null"], [[], "array"]])
    assert.throws(() => validateBudgets(value), says("budget: expected an object, got " + got));
});

test("perf budgets: the committed budget file meets the stricter contract", () => {
  const committed = JSON.parse(readFileSync(new URL("../docs/perf-budgets.json", import.meta.url), "utf8"));
  assert.deepEqual([...validateBudgets(committed).keys()], [...BENCH_SIZES]);
  for (const run of committed.calibration.runs) assert.deepEqual(compareReport(run, committed), []);
});

test("perf budgets: a zero on either side of the comparison is an error in both modes", async () => {
  const route = BENCH_ROUTES[0];
  const detail = `: 1000 events ${route}: p50Ms must be a positive finite number, got 0`;
  for (const zero of [0, -0]) {
    const measured = report();
    measured.sizes[0].routes[0].p50Ms = zero;
    const baseline = calibration();
    baseline.forEach(run => { run.sizes[0].routes[0].p50Ms = zero; });
    assert.throws(() => createBudgets(baseline), says("calibration run 1" + detail));
    const budgets = createBudgets(calibration());
    const zeroBudgets = createBudgets(calibration());
    zeroBudgets.calibration.runs = baseline;
    zeroBudgets.sizes[0].routes[0].p50Ms = zero;
    assert.throws(() => compareReport(measured, budgets), says("report" + detail));
    assert.throws(() => compareReport(report(), zeroBudgets), says("calibration run 1" + detail));
    for (const env of [{ BARK_PERF_RUN: "1" }, { BARK_PERF_ENFORCE: "1" }]) {
      await assert.rejects(evaluateGate({ budgets, measure: () => measured, env }), says("report" + detail));
      let measurements = 0;
      await assert.rejects(evaluateGate({ budgets: zeroBudgets, measure: () => { measurements += 1; return report(); }, env }), says("calibration run 1" + detail));
      assert.equal(measurements, 0, "an unusable baseline stops the gate before the slow measurement");
    }
  }
  // The smallest usable baseline still yields a finite, positive limit and a finite breach.
  const tiny = calibration();
  tiny.forEach(run => { run.sizes[0].routes[0].p50Ms = Number.MIN_VALUE; });
  const budgets = createBudgets(tiny);
  assert.equal(budgets.sizes[0].routes[0].p50Ms, 0.001);
  assert.deepEqual(compareReport(report(), budgets), [{ synthetic: true, events: 1000, route, metric: "p50Ms", actual: 1, budget: 0.001 }]);
});

/** The next larger double after a positive finite one. */
function nextUp(value) {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  view.setBigUint64(0, view.getBigUint64(0) + 1n);
  return view.getFloat64(0);
}

test("perf budgets: each limit breaches at its smallest excess, fatal when enforcing and only reported otherwise", async () => {
  const budgets = createBudgets(calibration());
  const cells = budgets.sizes.flatMap((size, s) => [[s, null, "peakRssBytes"],
    ...size.routes.flatMap((_, r) => ["p50Ms", "p95Ms", "p99Ms"].map(metric => [s, r, metric]))]);
  assert.equal(cells.length, BENCH_SIZES.length * (1 + BENCH_ROUTES.length * 3));
  const pick = (root, s, r) => r === null ? root.sizes[s] : root.sizes[s].routes[r];
  for (const [s, r, metric] of cells) {
    const limit = pick(budgets, s, r)[metric];
    const measureAt = value => () => {
      const measured = report();
      const row = pick(measured, s, r);
      // Raise the higher quantiles only as far as ordering needs; both stay within their own limits.
      if (r !== null) for (const higher of ["p95Ms", "p99Ms"]) if (higher > metric) row[higher] = Math.max(row[higher], value);
      row[metric] = value;
      return measured;
    };
    const actual = r === null ? limit + 1 : nextUp(limit);
    assert.ok(actual > limit);
    const breach = { synthetic: true, events: BENCH_SIZES[s], route: r === null ? null : BENCH_ROUTES[r], metric, actual, budget: limit };
    const enforced = await evaluateGate({ budgets, measure: measureAt(actual), env: { BARK_PERF_ENFORCE: "1" } });
    assert.deepEqual([enforced.exitCode, enforced.result.status, enforced.result.breaches], [1, "breach", [breach]]);
    const advisory = await evaluateGate({ budgets, measure: measureAt(actual), env: { BARK_PERF_RUN: "1" } });
    assert.deepEqual([advisory.exitCode, advisory.result.status, advisory.result.breaches], [0, "breach", [breach]]);
    const atLimit = await evaluateGate({ budgets, measure: measureAt(limit), env: { BARK_PERF_ENFORCE: "1" } });
    assert.deepEqual([atLimit.exitCode, atLimit.result.status, atLimit.result.breaches], [0, "within-budget", []]);
  }
});

test("perf budgets: only the exact text 1 opts in, and enforcement wins over a disabled run", async () => {
  const budgets = createBudgets(calibration());
  const evaluate = async env => {
    let measured = 0;
    const { exitCode, result } = await evaluateGate({ budgets, env, measure: async () => { measured += 1; return report(4); } });
    return [measured, exitCode, result.status, result.enforced];
  };
  for (const value of [undefined, "", "0", "true", "01", " 1", "1 ", 1, true])
    assert.deepEqual(await evaluate({ BARK_PERF_RUN: value, BARK_PERF_ENFORCE: value }), [0, 0, "not-run", false]);
  assert.deepEqual(await evaluate({ BARK_PERF_RUN: "1", BARK_PERF_ENFORCE: "true" }), [1, 0, "breach", false]);
  assert.deepEqual(await evaluate({ BARK_PERF_RUN: "0", BARK_PERF_ENFORCE: "1" }), [1, 1, "breach", true]);
  assert.deepEqual(await evaluate({ BARK_PERF_RUN: "1", BARK_PERF_ENFORCE: "1" }), [1, 1, "breach", true]);
});

test("perf budgets: another machine is reported as such and does not soften enforcement", async () => {
  const budgets = createBudgets(calibration());
  const elsewhere = factor => () => ({ ...report(factor), machine: { ...machine, heapLimitBytes: 256 } });
  const slow = await evaluateGate({ budgets, measure: elsewhere(4), env: { BARK_PERF_ENFORCE: "1" } });
  assert.deepEqual([slow.exitCode, slow.result.machineMatchesCalibration], [1, false]);
  const quick = await evaluateGate({ budgets, measure: elsewhere(1), env: { BARK_PERF_ENFORCE: "1" } });
  assert.deepEqual([quick.exitCode, quick.result.machineMatchesCalibration], [0, false]);
  const same = await evaluateGate({ budgets, measure: () => report(1), env: { BARK_PERF_RUN: "1" } });
  assert.equal(same.result.machineMatchesCalibration, true);
});

test("perf budgets: a gate called without env or measure throws instead of passing", async () => {
  const budgets = createBudgets(calibration());
  await assert.rejects(evaluateGate({ budgets, measure: () => report() }), says("gate: env must be an object, got undefined"));
  await assert.rejects(evaluateGate({ budgets, measure: () => report(), env: null }), says("gate: env must be an object, got null"));
  await assert.rejects(evaluateGate({ budgets, env: {} }), says("gate: measure must be a function, got undefined"));
  // Losing the measurement is an error in report-only mode too.
  for (const env of [{ BARK_PERF_RUN: "1" }, { BARK_PERF_ENFORCE: "1" }])
    await assert.rejects(evaluateGate({ budgets, measure: async () => undefined, env }), says("report: expected an object, got undefined"));
});

test("perf budgets: this file starts no process and opens no connection", () => {
  assert.deepEqual(attempts, []);
  // Control: with no injected spawn the benchmark hits the trap, so the empty record above is real.
  assert.throws(() => runBenchmark(), says("blocked in unit tests: spawnSync"));
  assert.deepEqual(attempts, ["spawnSync"]);
});
