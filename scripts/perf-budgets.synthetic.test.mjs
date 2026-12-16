import assert from "node:assert/strict";
import { test } from "node:test";
import { BENCH_ROUTES, BENCH_SIZES, BENCH_SAMPLES, BENCH_WARMUPS } from "./bench-api.mjs";
import { compareReport, createBudgets, evaluateGate, runBenchmark, validateBudgets, validateReport } from "./perf-budgets.mjs";

const machine = { node: "v22.synthetic", platform: "linux", arch: "x64", cpu: "synthetic CPU", logicalCpus: 4, totalMemoryBytes: 1024 };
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
