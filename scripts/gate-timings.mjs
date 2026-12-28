#!/usr/bin/env node
/**
 * How long each cheap gate takes, measured rather than claimed.
 *
 * The verification index asserts that early steps are cheap. That claim was prose until this
 * script existed. It times the fast gates only, because timing npm ci or a full build on one
 * machine says nothing about another, and a committed table of machine-dependent numbers is a
 * fabricated precision.
 *
 * Nothing here is committed. Run it when a gate feels slow or before adding one.
 *
 * It exits 1 when a gate exits non-zero, is killed by a signal, cannot start or has no valid duration.
 * Importing it runs nothing.
 *
 * Usage: node scripts/gate-timings.mjs
 */

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { GATES } from "./check-all.mjs";
import { validateWorkflowSchema } from "./ci-workflow-schema.mjs";

// scripts/verify-index.mjs reads this list as text: keep one ["name", ["script", "argument"]] entry per line
export const gates = [
  ["claims", ["scripts/claims.mjs", "--check"]],
  ["index", ["scripts/index.mjs", "--check"]],
  ["map", ["scripts/map-check.mjs"]],
  ["calibration", ["scripts/calibration.mjs", "--check"]],
  ["e2e", ["scripts/e2e.mjs", "--dry-run", "--check"]],
  ["unverified", ["scripts/unverified.mjs", "--check"]],
  ["serve", ["scripts/serve.mjs", "--self-test"]],
  ["verify-index", ["scripts/verify-index.mjs", "--check"]],
  ["cli", ["scripts/cli-check.mjs"]],
];

// why a gate stopped: its exit code, its signal or the spawn error. "unknown" when it reported none of them
function exitLabel(result) {
  if (result?.error) return typeof result.error.code === "string" ? result.error.code : "error";
  if (result?.signal) return String(result.signal);
  return Number.isInteger(result?.status) ? String(result.status) : "unknown";
}

/** Rows (slowest first), total and exit code for `runs`, a list of { name, ms, result } where result has the
 * status, signal and error of spawnSync. A run passes only with status 0, no signal, no error and a finite
 * duration of at least 0 ms. An invalid duration becomes null, sorts first and makes the total null: a sum
 * that silently leaves a gate out would read as a measurement. No runs at all is a failure, not an empty success. */
export function summarizeTimings(runs) {
  const rows = runs.map(({ name, ms, result }) => {
    const measured = Number.isFinite(ms) && ms >= 0;
    const clean = result?.status === 0 && !result.signal && !result.error;
    return { name, ms: measured ? ms : null, exit: exitLabel(result), ok: measured && clean };
  });
  // equal durations fall back to the name, never to run order. So do two invalid ones, as Infinity - Infinity is NaN
  rows.sort((a, b) => (b.ms ?? Infinity) - (a.ms ?? Infinity) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const failed = rows.filter((row) => !row.ok).length;
  return {
    rows,
    totalMs: rows.some((row) => row.ms === null) ? null : rows.reduce((sum, row) => sum + row.ms, 0),
    failed,
    exitCode: failed > 0 || rows.length === 0 ? 1 : 0,
  };
}

/** Runs the gates in order, one at a time, then summarizes them all. A failed gate does not stop the rest,
 * and a runner that throws fails its own gate. Tests inject `run`, which maps script arguments to a spawnSync
 * result, and `clock`, which returns nanoseconds as a bigint. */
export function runGateTimings({
  timed = gates,
  run = (args) => spawnSync(process.execPath, args, { encoding: "utf8" }),
  clock = process.hrtime.bigint,
} = {}) {
  return summarizeTimings(timed.map(([name, args]) => {
    const started = clock();
    let result;
    try {
      result = run(args);
    } catch (error) {
      result = { status: null, error };
    }
    return { name, ms: Number(clock() - started) / 1e6, result };
  }));
}

/** Every command CI runs, from the validated workflow text and the shared CI/local gate manifest, as
 * scripts/verify-index.mjs expands it. Throws when the workflow does not match its schema. */
export function ciCommands(workflow, manifest = GATES) {
  const { jobs } = validateWorkflowSchema("automatic", workflow);
  const direct = ["build", "unit", "system", "gates"]
    .flatMap((name) => jobs[name].steps.flatMap((step) => (step.run ? [step.run] : [])))
    .filter((command) => command !== "npm run check");
  return [...direct, ...manifest.map(([, args]) => args.join(" "))];
}

/** The commands that no timed gate covers, each listed once, in their first order. The whole
 * command must match, because the same script with other arguments is a different check altogether. */
export function findUntimedCommands(commands, timed = gates) {
  const timedCommands = new Set(timed.map(([, args]) => "node " + args.join(" ")));
  return [...new Set(commands)].filter((command) => !timedCommands.has(command));
}

/** The console report. A failed run ends at its failure and does not list the untimed commands. */
export function formatReport({ rows, totalMs, failed }, untimed) {
  const line = (name, ms, last) => name.padEnd(14) + (ms === null ? "invalid" : ms.toFixed(0)).padStart(9) + "  " + last;
  const lines = [
    "gate".padEnd(14) + "ms".padStart(9) + "  exit",
    ...rows.map((row) => line(row.name, row.ms, row.exit)),
    line("", totalMs, "total"),
    "",
  ];
  if (rows.length === 0) lines.push("no gates timed");
  else if (failed > 0) lines.push(failed + " gate(s) failed; timings above include the failure");
  else lines.push("not timed: " + untimed.join(" | "));
  return lines.join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // the not-timed list is derived from the workflow and the gate manifest, because a hand-written list stops being
  // true the moment a gate is added. It is read first, so a workflow that cannot be read fails before any gate runs
  const untimed = findUntimedCommands(ciCommands(readFileSync(".github/workflows/ci.yml", "utf8")));
  const summary = runGateTimings();
  console.log(formatReport(summary, untimed));
  process.exitCode = summary.exitCode;
}
