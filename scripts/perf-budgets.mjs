#!/usr/bin/env node
/** Synthetic offline read benchmark gate. Timing comparison is advisory unless explicitly enforced. */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";
import { BENCH_ROUTES, BENCH_SIZES, BENCH_SAMPLES, BENCH_WARMUPS, describeChildFailure } from "./bench-api.mjs";

const METRICS = ["p50Ms", "p95Ms", "p99Ms"];
const HEADROOM_PERCENT = 30;
const BUDGET_URL = new URL("../docs/perf-budgets.json", import.meta.url);
const REPORT_URL = new URL("../dist/perf-budgets-report.synthetic.json", import.meta.url);
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const positive = value => typeof value === "number" && Number.isFinite(value) && value > 0;
const positiveInt = value => Number.isSafeInteger(value) && value > 0;
const text = value => typeof value === "string" && value.trim().length > 0;
const instant = value => text(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const hasKeys = (value, keys) => Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const require = (condition, detail) => { if (!condition) throw new Error(detail); };

function exactRows(rows, key, expected, context) {
  require(Array.isArray(rows) && rows.length === expected.length, `${context}: missing or extra rows`);
  const byKey = new Map();
  for (const row of rows) {
    require(record(row) && row.synthetic === true, `${context}: row must be synthetic`);
    const id = row[key];
    require(expected.includes(id) && !byKey.has(id), `${context}: unknown or duplicate ${key}`);
    byKey.set(id, row);
  }
  return byKey;
}

function validateMachine(machine) {
  require(record(machine) && ["node", "platform", "arch", "cpu"].every(key => text(machine[key])) &&
    ["logicalCpus", "totalMemoryBytes"].every(key => positiveInt(machine[key])), "report: incomplete machine metadata");
}

function indexSizes(sizes, measured, context) {
  const indexed = exactRows(sizes, "events", BENCH_SIZES, context);
  const result = new Map();
  for (const [events, size] of indexed) {
    require(hasKeys(size, ["synthetic", "events", "peakRssBytes", "routes", ...(measured ? ["warmups", "seedMs", "storeOpenMs"] : [])]),
      `${context}: unexpected or missing size fields for ${events}`);
    require(positiveInt(size.peakRssBytes), `${context}: invalid peakRssBytes for ${events}`);
    if (measured) {
      require(size.warmups === BENCH_WARMUPS, `${context}: incorrect warmup count for ${events}`);
      require(positive(size.seedMs) && positive(size.storeOpenMs), `${context}: invalid setup durations for ${events}`);
    }
    const routes = exactRows(size.routes, "route", BENCH_ROUTES, `${context}: ${events} routes`);
    for (const [route, row] of routes) {
      require(hasKeys(row, ["synthetic", "route", ...METRICS, ...(measured ? ["samples"] : [])]),
        `${context}: unexpected or missing route fields for ${events} ${route}`);
      if (measured) require(row.samples === BENCH_SAMPLES[events], `${context}: incorrect sample count for ${events} ${route}`);
      require(METRICS.every(metric => positive(row[metric])) && row.p50Ms <= row.p95Ms && row.p95Ms <= row.p99Ms,
        `${context}: invalid latency quantiles for ${events} ${route}`);
    }
    result.set(events, { size, routes });
  }
  return result;
}

/** Reject partial diagnostics and unusable measurements, including any missing labels. */
export function validateReport(report) {
  require(record(report) && report.schemaVersion === 1 && report.synthetic === true, "report: invalid schema or provenance");
  require(instant(report.startedAt), "report: missing or invalid run start time");
  validateMachine(report.machine);
  return indexSizes(report.sizes, true, "report");
}

/** Calibrate from the worst of three complete local measurements with upward-rounded headroom. */
export function createBudgets(reports) {
  require(Array.isArray(reports) && reports.length === 3, "calibration requires exactly three runs");
  const indexed = reports.map(validateReport);
  require(new Set(reports.map(run => run.startedAt)).size === 3, "calibration requires three distinct run start times");
  require(reports.every(run => isDeepStrictEqual(run.machine, reports[0].machine)), "calibration requires a consistent machine");
  const sizes = BENCH_SIZES.map(events => {
    const measured = indexed.map(run => run.get(events));
    const maxRss = Math.max(...measured.map(({ size }) => size.peakRssBytes));
    // 1.30 x max latency, round up to the next microsecond. The RSS limit is
    // integral bytes, with integer arithmetic so the headroom cannot round down.
    const peakRssBytes = Number((BigInt(maxRss) * 13n + 9n) / 10n);
    const routes = BENCH_ROUTES.map(route => ({ synthetic: true, route,
      ...Object.fromEntries(METRICS.map(metric => [metric,
        Math.ceil(Math.max(...measured.map(run => run.routes.get(route)[metric])) * 1300) / 1000])),
    }));
    return { synthetic: true, events, peakRssBytes, routes };
  });
  indexSizes(sizes, false, "budget");
  return { schemaVersion: 1, synthetic: true, headroomPercent: HEADROOM_PERCENT,
    calibration: { synthetic: true, machine: reports[0].machine, runs: reports }, sizes };
}

/** Validate both the static coverage manifest and the reproducible calibration, without timing. */
export function validateBudgets(budgets) {
  require(record(budgets) && budgets.schemaVersion === 1 && budgets.synthetic === true &&
    budgets.headroomPercent === HEADROOM_PERCENT && record(budgets.calibration) && budgets.calibration.synthetic === true,
    "budget: invalid schema, provenance or headroom");
  const expected = createBudgets(budgets.calibration.runs);
  require(isDeepStrictEqual(budgets.calibration.machine, expected.calibration.machine), "budget: calibration machine mismatch");
  const indexed = indexSizes(budgets.sizes, false, "budget");
  require(isDeepStrictEqual(budgets.sizes, expected.sizes), "budget: thresholds must equal calibration with 30% headroom");
  return indexed;
}

/** A breach requires an observed numeric value strictly above its applicable limit. */
export function compareReport(report, budgets) {
  const observed = validateReport(report);
  const limits = validateBudgets(budgets);
  const breaches = [];
  const compare = (events, route, metric, actual, budget) => {
    if (actual > budget) breaches.push({ synthetic: true, events, route, metric, actual, budget });
  };
  for (const events of BENCH_SIZES) {
    const measured = observed.get(events), expected = limits.get(events);
    compare(events, null, "peakRssBytes", measured.size.peakRssBytes, expected.size.peakRssBytes);
    for (const route of BENCH_ROUTES) {
      for (const metric of METRICS) {
        compare(events, route, metric, measured.routes.get(route)[metric], expected.routes.get(route)[metric]);
      }
    }
  }
  return breaches;
}

/** Default is deterministic, no measurement. Exact opt-ins only; enforcing implies measuring. */
export async function evaluateGate({ budgets, measure, env }) {
  validateBudgets(budgets);
  const enforce = env.BARK_PERF_ENFORCE === "1";
  const run = enforce || env.BARK_PERF_RUN === "1";
  const result = { schemaVersion: 1, synthetic: true, enforced: enforce, status: "not-run",
    measurement: null, machineMatchesCalibration: null, breaches: null,
    limits: { synthetic: true, headroomPercent: budgets.headroomPercent, machine: budgets.calibration.machine, sizes: budgets.sizes } };
  if (!run) return { exitCode: 0, result };
  result.measurement = await measure();
  result.breaches = compareReport(result.measurement, budgets);
  result.machineMatchesCalibration = isDeepStrictEqual(result.measurement.machine, budgets.calibration.machine);
  result.status = result.breaches.length ? "breach" : "within-budget";
  return { exitCode: enforce && result.breaches.length > 0 ? 1 : 0, result };
}

/** Run the full benchmark in a child. Each size child carries its own timeout in
 * bench-api.mjs; its failure line reaches the gate message through this stderr tail. */
export function runBenchmark({ spawn = spawnSync } = {}) {
  const result = spawn(process.execPath, [fileURLToPath(new URL("./bench-api.mjs", import.meta.url))], {
    encoding: "utf8", maxBuffer: 2 * 1024 * 1024, env: {},
  });
  if (result.status !== 0 || result.error) {
    // A failed request, worker or benchmark is not a timing breach.
    throw new Error(`synthetic benchmark failed (${describeChildFailure(result)})`);
  }
  return JSON.parse(result.stdout);
}

function writeReport(result) {
  mkdirSync(new URL("../dist/", import.meta.url), { recursive: true });
  writeFileSync(REPORT_URL, JSON.stringify(result, null, 2) + "\n");
}

async function main(args) {
  if (args[0] === "--calibrate" && args.length === 4) {
    console.log(JSON.stringify(createBudgets(args.slice(1).map(path => JSON.parse(readFileSync(path, "utf8")))), null, 2));
    return;
  }
  if (args.length !== 0 && !(args.length === 1 && args[0] === "--check")) throw new Error("Usage: node scripts/perf-budgets.mjs [--check | --calibrate <run1> <run2> <run3>]");
  try {
    const budgets = JSON.parse(readFileSync(BUDGET_URL, "utf8"));
    const { exitCode, result } = await evaluateGate({ budgets, measure: runBenchmark, env: process.env });
    writeReport(result);
    if (result.status === "not-run") console.log("perf-budgets: calibrated budgets valid; measurement not run (BARK_PERF_RUN=1, BARK_PERF_ENFORCE=1)");
    else console.log(`perf-budgets: ${result.breaches.length} measured breaches (${result.enforced ? "enforcing" : "report-only"}); machine matches calibration: ${result.machineMatchesCalibration}`);
    console.log("perf-budgets: report dist/perf-budgets-report.synthetic.json");
    process.exitCode = exitCode;
  } catch (error) {
    writeReport({ schemaVersion: 1, synthetic: true, status: "error", error: String(error?.message ?? error), measurement: null, breaches: null });
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await main(process.argv.slice(2)); }
  catch (error) { console.error("perf-budgets: " + error.message); process.exitCode = 1; }
}
