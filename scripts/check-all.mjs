#!/usr/bin/env node
/**
 * Every offline gate CI runs after install, build and typecheck, in GATES order. CI invokes this runner
 * rather than copying the list into YAML; the verification index checks the entry point and expands it.
 *
 * Usage: node scripts/check-all.mjs [--from <gate> | --tier light]      Environment: BARK_GATE_JOBS, BARK_GATE_PART, CI
 * `--tier light` (ci-07, T3 t296) runs only the gates named in LIGHT_GATES, in GATES order, with the same
 * commands and keep-going summary; the `light` CI job runs it for all-light-eligible Markdown (ci-tier.mjs).
 * BARK_GATE_JOBS (ci-13b): how many gates may run at once. Unset: 2 when CI is exactly "true" (GitHub
 * Actions sets it), else 1. An explicit integer from 1 to 16 wins; any other value exits 2 before any gate
 * runs. A gate outside POOL_SAFE_GATES always runs alone. Results print in GATES order, so the output
 * (plus one stderr line naming the start order, ci-21), summary and exit code match a 1-job run apart from timings.
 * BARK_GATE_PART (test-purge): CI splits this list over two jobs. `unit` runs UNIT_GATES and `gates` runs every
 * other gate, so the two parts together are always GATES. Unset, as in every local run: all gates. Any other
 * value, or a part together with an argument, exits 2 before any gate runs.
 */
import { spawnSync } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";

export const GATES = [
  ["test-reporter-pinned", ["node", "scripts/test-reporter-pinned.mjs", "--check"]],
  ["test-reporter-pinned selftests", ["node", "--test", "--test-reporter=tap", "scripts/test-reporter-pinned.test.mjs"]],
  ["lockfile integrity", ["node", "scripts/lockfile-check.mjs", "--check"]],
  ["frontier-boundary", ["node", "scripts/check-frontier-boundary.mjs"]],
  ["frontier gates", ["node", "scripts/frontier-gates.mjs"]],
  ["recon-decisions", ["node", "scripts/recon-decisions.mjs", "--check"]],
  ["recon-fence-sites", ["node", "scripts/recon-fence-sites.mjs", "--check"]],
  ["recon-fence-sites selftests", ["node", "--test", "--test-reporter=tap", "scripts/recon-fence-sites.synthetic.test.mjs"]],
  ["compliance-sites", ["node", "scripts/compliance-sites.mjs", "--check"]],
  ["compliance-sites selftests", ["node", "--test", "--test-reporter=tap", "scripts/compliance-sites.synthetic.test.mjs"]],
  ["commit scope", ["node", "scripts/check-commit-scope.mjs"]],
  ["frontier boundary selftests", ["node", "--test", "--test-reporter=tap", "--test-concurrency=4", "scripts/check-frontier-boundary.synthetic.test.mjs", "scripts/check-commit-scope.synthetic.test.mjs", "scripts/frontier-source-policy.test.mjs", "scripts/frontier-gates.synthetic.test.mjs"]],
  ["runtime dependencies", ["node", "scripts/dependency-check.mjs", "--check"]],
  ["licences and notices", ["node", "scripts/licence-check.mjs", "--check"]],
  ["SBOM", ["node", "scripts/sbom.mjs"]],
  ["secret scan", ["node", "scripts/secret-scan.mjs", "--check"]],
  ["forbidden sources", ["node", "scripts/forbidden-source-check.mjs", "--check"]],
  ["supply chain selftests", ["node", "--test", "--test-reporter=tap", "--test-concurrency=4", "scripts/supply-chain.test.mjs", "scripts/sbom.test.mjs", "scripts/security-scan.synthetic.test.mjs"]],
  ["recorded fixtures", ["node", "scripts/check-recorded-fixtures.mjs"]],
  ["recorded fixture selftests", ["node", "--test", "--test-reporter=tap", "--test-concurrency=4", "scripts/capture-tx.synthetic.test.mjs", "scripts/discover-tx.synthetic.test.mjs", "scripts/devnet-programs.synthetic.test.mjs", "scripts/recorded-corpus.synthetic.test.mjs"]],
  ["observability SLO selftests", ["node", "--test", "--test-reporter=tap", "scripts/slo.synthetic.test.mjs"]],
  ["program drift selftests", ["node", "--test", "--test-reporter=tap", "scripts/program-drift.synthetic.test.mjs"]],
  ["perf-budgets selftests", ["node", "--test", "--test-reporter=tap", "--test-concurrency=4", "scripts/perf-budgets.synthetic.test.mjs", "scripts/bench-api.synthetic.test.mjs"]],
  ["perf-budgets", ["node", "scripts/perf-budgets.mjs", "--check"]],
  ["claims", ["node", "scripts/claims.mjs", "--check"]],
  ["index", ["node", "scripts/index.mjs", "--check"]],
  ["package READMEs", ["node", "scripts/package-readmes.mjs"]],
  ["i18n catalogues", ["node", "scripts/i18n-check.mjs", "--check"]],
  ["i18n catalogue selftests", ["node", "--test", "--test-reporter=tap", "scripts/i18n-check.synthetic.test.mjs"]],
  ["counts", ["node", "scripts/counts.mjs", "--check"]],
  ["frontier TODO registry", ["node", "scripts/frontier-todos.mjs", "--check"]],
  ["test TODO registry", ["node", "scripts/test-todos.mjs", "--check"]],
  ["test hygiene selftests", ["node", "--test", "--test-reporter=tap", "--test-concurrency=4", "scripts/test-todos.synthetic.test.mjs", "scripts/flaky.synthetic.test.mjs"]],
  // Owner G6 (8 Dec 2026): the retired runner registers are pinned byte for byte instead of regenerated.
  // scripts/handoff-index.mjs and scripts/frontier-status.mjs stay in the tree as history only.
  ["history pins", ["node", "scripts/history-pins.mjs", "--check"]],
  ["history pins self test", ["node", "scripts/history-pins.mjs", "--self-test"]],
  ["skip record selftests", ["node", "--test", "--test-reporter=tap", "scripts/skip-record.synthetic.test.mjs"]],
  ["workspace graph", ["node", "scripts/arch-graph.mjs", "--check"]],
  ["protected-regions", ["node", "scripts/check-protected.mjs"]],
  ["audit-status", ["node", "scripts/audit-status.mjs", "--check"]],
  ["R3 audit status", ["node", "scripts/r3-audit-status.mjs", "--check"]],
  ["audit-regressions", ["node", "scripts/audit-regressions.mjs"]],
  ["audit regression selftests", ["node", "--test", "--test-reporter=tap", "scripts/audit-regressions.synthetic.test.mjs"]],
  ["project docs", ["node", "scripts/project-docs.mjs", "--check"]],
  ["documentation selftests", ["node", "--test", "--test-reporter=tap", "--test-concurrency=4", "scripts/package-sections.test.mjs", "scripts/arch-graph.test.mjs", "scripts/project-docs.test.mjs", "scripts/audit-status.test.mjs", "scripts/check-protected.synthetic.test.mjs", "scripts/review-surface.synthetic.test.mjs", "scripts/package-readmes.synthetic.test.mjs", "scripts/ci-workflow-schema.synthetic.test.mjs", "scripts/ci-tier.synthetic.test.mjs", "scripts/ci-gate-summary.synthetic.test.mjs", "scripts/ci-optional.synthetic.test.mjs", "scripts/urls-check.synthetic.test.mjs"]],
  ["SQL migrations", ["node", "scripts/migrations-check.mjs"]],
  ["sql-lint selftests", ["node", "--test", "--test-reporter=tap", "--test-concurrency=4", "scripts/sql-migrations-inventory.synthetic.test.mjs", "scripts/sql-lint.synthetic.test.mjs"]],
  ["privacy data map", ["node", "scripts/privacy-data-map.mjs"]],
  ["privacy map selftests", ["node", "--test", "--test-reporter=tap", "scripts/privacy-data-map.synthetic.test.mjs"]],
  ["selftest", ["node", "scripts/selftest.mjs"]],
  ["map", ["node", "scripts/map-check.mjs"]],
  ["calibration", ["node", "scripts/calibration.mjs", "--check"]],
  ["held-out evaluation", ["node", "scripts/eval-holdout.mjs", "--check"]],
  ["AstraSol model cards", ["node", "scripts/astrasol-modelcards.mjs"]],
  ["e2e dry run", ["node", "scripts/e2e.mjs", "--dry-run", "--check"]],
  ["unit tests", ["npm", "test"]],
  ["serve doc", ["node", "scripts/serve-doc.mjs", "--check"]],
  ["serve self test", ["node", "scripts/serve.mjs", "--self-test"]],
  ["cli", ["node", "scripts/cli-check.mjs"]],
  ["commands doc", ["node", "scripts/commands-doc.mjs", "--check"]],
  ["review attack surface", ["node", "scripts/review-surface.mjs", "--check"]],
  ["routes doc", ["node", "scripts/routes-doc.mjs", "--check"]],
  // docs-05e (research-05 F7): docs/lifecycle.md is rendered from the compiled @bark/lifecycle table, so it needs the build.
  // packages/lifecycle/test/doc.test.ts also runs this check inside `unit tests`; the named gate adds its own summary line and mutation case.
  ["lifecycle doc", ["node", "scripts/lifecycle-doc.mjs", "--check"]],
  ["OpenAPI contract", ["node", "scripts/openapi.mjs", "--check"]],
  ["api-client-drift", ["node", "scripts/gen-api-client.mjs", "--check"]],
  ["api-client-drift selftests", ["node", "--test", "--test-reporter=tap", "scripts/gen-api-client.synthetic.test.mjs"]],
  ["api-docs", ["node", "scripts/gen-api-docs.mjs", "--check"]],
  ["api-changelog", ["node", "scripts/gen-api-changelog.mjs", "--check"]],
  ["api-docs selftests", ["node", "--test", "--test-reporter=tap", "scripts/gen-api-docs.synthetic.test.mjs", "scripts/gen-api-changelog.synthetic.test.mjs", "scripts/api-docs-gate.synthetic.test.mjs"]],
  ["plan", ["node", "scripts/plan-check.mjs"]],
  ["blockers", ["node", "scripts/blockers-check.mjs"]],
  ["sources", ["node", "scripts/sources-check.mjs", "--offline"]],
  ["urls", ["node", "scripts/urls-check.mjs"]],
  ["findings refs", ["node", "scripts/findings-refs-check.mjs"]],
  ["ranks", ["node", "scripts/ranks-check.mjs"]],
  ["ledger refs", ["node", "scripts/ledger-refs-check.mjs"]],
  ["matrix", ["node", "scripts/matrix-check.mjs"]],
  ["verification index", ["node", "scripts/verify-index.mjs", "--check"]],
  ["validator", ["node", "scripts/validator.mjs"]],
  ["unverified", ["node", "scripts/unverified.mjs", "--check"]],
];

/** ci-07 (T3 t296, 13 Dec 2026): the light tier, by name from GATES. Fast tree-wide gates that need
 * no `npm run build` output, plus every gate that reads a light-eligible doc (scripts/ci-tier.mjs).
 * No gate is copied or changed here; scripts/ci-tier.synthetic.test.mjs pins that each name exists. */
export const LIGHT_GATES = Object.freeze([
  "test-reporter-pinned",
  "lockfile integrity",
  "compliance-sites",
  "commit scope",
  "runtime dependencies",
  "licences and notices",
  "SBOM",
  "secret scan",
  "forbidden sources",
  "claims",
  "index",
  "package READMEs",
  "counts",
  "frontier TODO registry",
  "test TODO registry",
  "history pins",
  "history pins self test",
  "workspace graph",
  "protected-regions",
  "audit-status",
  "R3 audit status",
  "project docs",
  "privacy data map",
  "map",
  "serve doc",
  "commands doc",
  "api-docs",
  "plan",
  "blockers",
  "sources",
  "urls",
  "findings refs",
  "ranks",
  "ledger refs",
  "matrix",
  "verification index",
  "unverified",
]);

/** test-purge (25 Dec 2026): the gates the `unit` CI job runs; the `gates` job runs all the others (BARK_GATE_PART).
 * `unit tests` was about 40% of a serial `npm run check`, and it has to run alone, so it gets a runner of its own.
 * The `gates` part is the complement and has no list, so a new gate always runs in one of the two jobs. */
export const UNIT_GATES = Object.freeze(["unit tests"]);

/** The part this run covers, from the environment: { part } (undefined for a full run) or { error }. */
export function gatePart(env = process.env) {
  const value = env.BARK_GATE_PART;
  if (value === undefined || value === "unit" || value === "gates") return { part: value };
  return { error: "invalid BARK_GATE_PART: expected unit or gates (unset: every gate)" };
}

// Publish complete snapshots with an atomic rename. Neither the child command
// nor its output, environment or error text belongs in a downloadable report.
function summaryWriter(root, synthetic) {
  const directory = join(root, "dist");
  mkdirSync(directory, { recursive: true });
  if (!lstatSync(directory).isDirectory()) throw new Error("invalid summary directory");
  const destination = join(root, summaryFile(synthetic));
  // Discard old evidence before executing any gate, including invalid requests.
  rmSync(destination, { force: true });
  return report => {
    const temporary = mkdtempSync(join(directory, ".gate-summary-"));
    try {
      const file = join(temporary, "report.json");
      writeFileSync(file, JSON.stringify(report, null, 2) + "\n", { mode: 0o600, flag: "wx" });
      renameSync(file, destination);
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  };
}

/** ci-18 (T3 t342, 15 Dec 2026): the 25-line tail of a failed test gate is only the TAP summary,
 * so the failing test's name was lost. Collect every TAP "not ok" line (indented subtests included)
 * that is not a TODO or SKIP directive, with up to FAIL_CONTEXT following lines (its YAML diagnostic
 * block: error, failureType, location; it stops after the block's closing "..."), at most
 * FAIL_LINE_CAP lines in total. Lines are only ever copied from the gate's own output. */
const FAIL_CONTEXT = 30;
const FAIL_LINE_CAP = 400;

export function failingTestLines(lines, context = FAIL_CONTEXT, cap = FAIL_LINE_CAP) {
  const picked = [];
  let omitted = 0;
  let next = 0;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index].trimStart();
    if (!line.startsWith("not ok") || /#\s*(TODO|SKIP)\b/iu.test(line)) continue;
    // Overlapping windows (a parent test's line inside a subtest's block) are not repeated.
    let end = Math.min(lines.length, index + 1 + context);
    for (let at = index + 1; at < end; at++) {
      if (lines[at].trim() === "...") { end = at + 1; break; }
    }
    for (let at = Math.max(index, next); at < end; at++) {
      if (picked.length < cap) picked.push(lines[at]);
      else omitted++;
    }
    next = Math.max(next, end);
  }
  return { picked, omitted };
}

/** ci-13b (T3 16 Dec 2026): the largest pool size one run may use. The pool is bounded, never a process per gate. */
export const MAX_GATE_JOBS = 16;

/** ci-13b: the gates that may overlap another gate when the pool has more than one slot. Every gate NOT named
 * here is exclusive: it starts only when nothing else runs, and nothing starts until it ends. A gate is
 * listed only after its command and scripts were read and a write/listen trace of a full run (16 Dec 2026)
 * showed that it writes nothing outside fresh mkdtemp directories, starts no server and binds no port,
 * reads no output of another gate, edits no tracked file and has no timeout or timing assertion that
 * contention could trip. A new or renamed gate is exclusive until someone reviews it, so an unreviewed
 * gate is as safe as in a 1-job run. Why each of the other 15 gates runs alone is recorded in
 * docs/audit/protected-changes.d/ci-13b-check-all-pool-no-workflow.md. `lifecycle doc` joined later under the
 * same rule, with its read and trace recorded in docs/audit/protected-changes.d/docs-05e-lifecycle-doc-gate.md. */
export const POOL_SAFE_GATES = Object.freeze([
  "test-reporter-pinned", "test-reporter-pinned selftests", "lockfile integrity", "frontier-boundary",
  "frontier gates", "recon-decisions", "recon-fence-sites", "recon-fence-sites selftests", "compliance-sites",
  "compliance-sites selftests", "commit scope", "frontier boundary selftests", "runtime dependencies",
  "licences and notices", "secret scan", "forbidden sources", "recorded fixtures", "recorded fixture selftests",
  "observability SLO selftests", "program drift selftests", "claims", "index", "package READMEs", "i18n catalogues",
  "i18n catalogue selftests", "counts", "frontier TODO registry", "test TODO registry", "history pins",
  "history pins self test", "skip record selftests", "workspace graph", "protected-regions", "R3 audit status",
  "project docs", "documentation selftests", "SQL migrations", "sql-lint selftests", "privacy data map",
  "privacy map selftests", "map", "calibration", "held-out evaluation", "AstraSol model cards", "e2e dry run",
  "serve doc", "commands doc", "review attack surface", "routes doc", "lifecycle doc", "OpenAPI contract",
  "api-client-drift", "api-client-drift selftests", "api-docs", "api-changelog", "api-docs selftests", "plan", "blockers",
  "sources", "urls", "findings refs", "ranks", "ledger refs", "matrix", "verification index",
]);

/** ci-13b: the pool size from the environment. An explicit BARK_GATE_JOBS (decimal digits only, value 1 to
 * MAX_GATE_JOBS) wins. Unset means 2 when CI is exactly "true" (GitHub Actions sets it on every job) and
 * 1 everywhere else, so agents on a shared box keep one gate at a time. Any other value, the empty string
 * included, is refused with a message, never replaced by a default. */
export function gateJobs(env = process.env) {
  const value = env.BARK_GATE_JOBS;
  if (value === undefined) return { jobs: env.CI === "true" ? 2 : 1 };
  const jobs = /^[0-9]+$/u.test(value) ? Number(value) : 0;
  if (jobs >= 1 && jobs <= MAX_GATE_JOBS) return { jobs };
  return { error: "invalid BARK_GATE_JOBS: expected a whole number from 1 to " + MAX_GATE_JOBS + " (unset: 2 when CI=true, else 1)" };
}

// Both drivers pass a fresh copy of the same options, so a pooled gate's process captures output exactly as a
// 1-job run does. The TAP output of the full workspace now exceeds spawnSync's default 1 MiB buffer. Keep a
// bounded capture for failure diagnostics without truncating a passing test run or ending it before its summary.
const gateSpawnOptions = () => ({ stdio: "pipe", encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });

// The pooled spawner runs the very same spawnSync call (command, arguments, options) on a worker thread. The
// worker inherits this process's environment and working directory, so each gate starts exactly as in a
// 1-job run, with the same capture and maxBuffer limit; only the main thread stays free to start the next gate.
const WORKER_SOURCE = [
  "\"use strict\";",
  "const { parentPort, workerData } = require(\"node:worker_threads\");",
  "const { spawnSync } = require(\"node:child_process\");",
  "const run = spawnSync(workerData.command, workerData.args, workerData.options);",
  "parentPort.postMessage({ status: run.status, signal: run.signal, stdout: run.stdout, stderr: run.stderr,",
  "  error: run.error === undefined ? null : String(run.error.message) });",
].join(String.fromCharCode(10));

/** spawnSync's result fields check-all reads, from a worker thread. A worker that dies before it answers
 * rejects, and the pool reports that gate as failed. */
export function spawnInWorker(command, args, options) {
  return new Promise((resolve, reject) => {
    let answered = false;
    const worker = new Worker(WORKER_SOURCE, { eval: true, workerData: { command, args, options } });
    worker.once("message", message => {
      answered = true;
      resolve({ status: message.status, signal: message.signal, stdout: message.stdout, stderr: message.stderr,
        ...(message.error === null ? {} : { error: new Error(message.error) }) });
    });
    worker.once("error", error => {
      if (!answered) reject(error);
      answered = true;
    });
    worker.once("exit", code => {
      if (!answered) reject(new Error("gate worker exited with code " + code + " before reporting a result"));
      answered = true;
    });
  });
}

/** One finished gate's console output, exactly as the 1-job run has always written it: [stdout, stderr]. */
function gateOutput(name, run, ms) {
  const lf = String.fromCharCode(10);
  if (run.status === 0 && !run.error) {
    // Advisory measurements must remain visible on a successful gate exit.
    return ["ok   " + name + " (" + ms + "ms)" + lf + (name === "perf-budgets" ? run.stdout ?? "" : ""), ""];
  }
  let text = "FAIL " + name + " (" + ms + "ms)" + lf;
  const output = (run.stdout ?? "") + (run.stderr ?? "");
  const failing = failingTestLines(output.split(lf));
  if (failing.picked.length > 0) {
    text += "failing tests in " + name + ":" + lf + failing.picked.join(lf) + lf;
    if (failing.omitted > 0) {
      text += "(failing-test lines capped at " + FAIL_LINE_CAP + "; " + failing.omitted + " more not shown)" + lf;
    }
    text += "last 25 lines of " + name + ":" + lf;
  }
  text += output.split(lf).slice(-25).join(lf) + lf;
  return [text, run.error ? "gate process error: " + run.error.message + lf : ""];
}

/** ci-13b: starts order[0], order[1], ... strictly in that order, at most `jobs` at a time. A gate for which
 * alone(index) is true starts only when nothing runs and holds every later start until it ends. launch(index)
 * returns a promise that settles once that gate is recorded. Resolves after the last gate. The first internal
 * error rejects it, and the caller reports that as a failed run, never as a pass. */
function schedule(order, jobs, alone, launch) {
  return new Promise((resolve, reject) => {
    let next = 0;
    let active = 0;
    let solo = false;
    let broken = false;
    const pump = () => {
      while (!broken && !solo && next < order.length && active < jobs && !(active > 0 && alone(order[next]))) {
        const index = order[next++];
        active++;
        solo = alone(index);
        launch(index).then(() => {
          active--;
          solo = false;
          pump();
        }).catch(error => {
          broken = true;
          reject(error);
        });
      }
      if (!broken && next === order.length && active === 0) resolve();
    };
    pump();
  });
}

/** ci-21 (T3 17 Dec 2026): the gate summary's path, relative to the root. summaryWriter publishes it there, and a
 * pooled run reads the old copy first (previousSummary). */
function summaryFile(synthetic) {
  return "dist/" + (synthetic ? "gate-summary.synthetic.json" : "gate-summary.json");
}

/** ci-21: the largest previous summary a pooled run reads. The real one is about 6 KiB for 80 gates. */
const PREVIOUS_SUMMARY_BYTES = 1024 * 1024;

/** ci-21: the gate times in a previous summary's text, as [name, elapsedMs] pairs in row order, or the reason
 * they cannot be used. The text must hold exactly what runChecks writes: schema version 1, the same
 * synthetic flag as this run, a known mode and status, and rows with a unique name, a known status and a time.
 * A row's time is a whole number of ms, or null when its gate did not run. Any other text is a schema mismatch. */
export function recordedGateTimes(text, synthetic) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return { reason: "is not JSON" };
  }
  const plain = item => item !== null && typeof item === "object" && !Array.isArray(item);
  const fields = item => Object.keys(item).sort().join(",");
  const mismatch = { reason: "does not match the gate summary schema" };
  if (!plain(value) || fields(value) !== "gates,mode,qualification,schemaVersion,status,synthetic" ||
    value.schemaVersion !== 1 || value.synthetic !== synthetic || !["full", "partial", "light", "part", "invalid"].includes(value.mode) ||
    !["running", "passed", "partial", "failed", "invalid"].includes(value.status) || value.qualification !== "not-evaluated" ||
    !Array.isArray(value.gates)) return mismatch;
  const names = value.gates.map(row => plain(row) ? row.name : undefined);
  const valid = (row, at) => plain(row) && fields(row) === "elapsedMs,name,status" && typeof row.name === "string" &&
    names.indexOf(row.name) === at && (row.status === "not-run" ? row.elapsedMs === null
      : (row.status === "pass" || row.status === "fail") && Number.isSafeInteger(row.elapsedMs) && row.elapsedMs >= 0);
  if (!value.gates.every(valid)) return mismatch;
  return { times: value.gates.filter(row => row.elapsedMs !== null).map(row => [row.name, row.elapsedMs]) };
}

/** ci-21: reads the summary that a pooled run will replace, before summaryWriter discards it. It returns
 * { file, times } with the usable times, or { file, reason } without them. Only a regular file of at most
 * PREVIOUS_SUMMARY_BYTES is read: summaryWriter never leaves a link or a directory there, and a FIFO in its
 * place would block the run. */
export function previousSummary(root, synthetic) {
  const file = summaryFile(synthetic);
  let text;
  try {
    const found = lstatSync(join(root, file));
    if (!found.isFile() || found.size > PREVIOUS_SUMMARY_BYTES) {
      return { file, reason: "previous " + file + " is oversized or not a regular file" };
    }
    text = readFileSync(join(root, file), "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return { file, reason: "no previous " + file };
    return { file, reason: "previous " + file + " is unreadable (" + (typeof error?.code === "string" ? error.code : "error") + ")" };
  }
  const recorded = recordedGateTimes(text, synthetic);
  return recorded.times === undefined ? { file, reason: "previous " + file + " " + recorded.reason } : { file, times: recorded.times };
}

/** ci-21: the order in which a pooled run starts the selected gates (`order`, manifest indices), with the note it
 * prints. With times from previousSummary, the pool-safe gates start longest first (equal times keep manifest
 * order), then the pool-safe gates without a time in manifest order, then the exclusive gates in manifest order.
 *
 * Why the exclusive gates go last, in one block: they never overlap anything, so together they take the same time
 * in any order. An exclusive gate between pool-safe gates makes the pool drain first, and a drain can leave a slot
 * idle. Manifest order has many such places, while one block has a single drain. The block would take as long at
 * the start as at the end. At the end, every pool-safe gate (none reads another gate's output) runs before the
 * exclusive gates of this run, so it sees none of their files. Every exclusive gate keeps the exclusive gates it
 * had before it in manifest order. The numbers behind this choice are in
 * docs/audit/protected-changes.d/ci-21-pool-longest-first.md.
 *
 * Without times (no file, an unreadable file, a schema mismatch, or no time for any selected pool-safe gate)
 * the start order is the manifest order, exactly as before ci-21. */
export function startOrder(order, gates, poolSafe, previous) {
  if (previous.times === undefined) return { starts: order, note: "manifest order (" + previous.reason + ")" };
  const timeOf = index => previous.times.find(([name]) => name === gates[index][0])?.[1];
  const safe = order.filter(index => poolSafe.includes(gates[index][0]));
  const timed = safe.filter(index => timeOf(index) !== undefined).sort((a, b) => timeOf(b) - timeOf(a) || a - b);
  if (timed.length === 0) {
    return { starts: order, note: "manifest order (no selected pool-safe gate has a time in " + previous.file + ")" };
  }
  return {
    starts: [...timed, ...safe.filter(index => timeOf(index) === undefined), ...order.filter(index => !poolSafe.includes(gates[index][0]))],
    note: "pool-safe longest first by " + previous.file + " (" + timed.length + " of " + safe.length + " timed), exclusive last",
  };
}

/** The CLI uses the actual manifest and subprocesses. Local tests inject a
 * synthetic manifest and clock; their output is separately labelled.
 *
 * A failing gate does not stop the run: every selected gate runs, so one red
 * gate cannot hide the result of a later one. The status stays "running" until
 * the last gate has finished; then it is "failed" if any gate failed, and one
 * final stderr line names every failed gate in manifest order.
 *
 * ci-13b: `jobs` (default 1) is the pool size. With 1 the gates run one after another on this thread and the
 * exit code is returned, exactly as before. With more, gates start through the pool (see schedule above, where a
 * gate outside `poolSafe` runs alone) and a promise of the exit code is returned. ci-21: a pooled run starts them
 * in startOrder's order, after one stderr line that names that order.
 * Each gate's lines are held until every earlier gate has printed, so stdout, stderr after that line, the final
 * "failed:" line, the summary and the exit code are those of the 1-job run apart from timings. `refusal` (a
 * refused BARK_GATE_JOBS or BARK_GATE_PART, see checkAll) makes the request invalid: exit 2, nothing runs.
 * test-purge: `part` ("unit" or "gates") selects `unit` or its complement; it never passes as a full run. */
export function runChecks({ root = process.cwd(), args = [], gates = GATES, light = LIGHT_GATES, synthetic = false,
  clock = () => performance.now(), stdout = process.stdout, stderr = process.stderr, spawn, jobs = 1,
  poolSafe = POOL_SAFE_GATES, part, unit = UNIT_GATES, refusal } = {}) {
  // ci-21: only a pooled run reads the old summary, and it does so before summaryWriter discards it.
  const pooled = Number.isSafeInteger(jobs) && jobs > 1 && jobs <= MAX_GATE_JOBS;
  const previous = pooled ? previousSummary(root, synthetic) : undefined;
  const publish = summaryWriter(root, synthetic);
  if (!Number.isSafeInteger(jobs) || jobs < 1 || jobs > MAX_GATE_JOBS) {
    throw new RangeError("jobs must be a whole number from 1 to " + MAX_GATE_JOBS);
  }
  const answer = code => jobs === 1 ? code : Promise.resolve(code);
  const from = args.length === 2 && args[0] === "--from" ? args[1] : undefined;
  const tier = args.length === 2 && args[0] === "--tier" ? args[1] : undefined;
  // The light tier runs a subset by name; an unknown or missing name makes the request invalid.
  const lightValid = tier === "light" && light.length > 0 &&
    light.every((name, at) => light.indexOf(name) === at && gates.some(([gate]) => gate === name));
  const begin = args.length === 0 || lightValid ? 0 : from === undefined ? -1 : gates.findIndex(([name]) => name === from);
  // A part is a request of its own. A unit gate that is not in the manifest would make the `unit` job run too little.
  const partValid = part === undefined || (args.length === 0 && ["unit", "gates"].includes(part) &&
    unit.length > 0 && unit.every(name => gates.some(([gate]) => gate === name)));
  const mode = begin < 0 || refusal !== undefined || !partValid ? "invalid" : part !== undefined ? "part"
    : args.length === 0 ? "full" : lightValid ? "light" : "partial";
  const selected = index => index >= begin && (mode !== "light" || light.includes(gates[index][0])) &&
    (mode !== "part" || unit.includes(gates[index][0]) === (part === "unit"));
  const report = {
    schemaVersion: 1, synthetic, mode, status: mode === "invalid" ? "invalid" : "running",
    qualification: "not-evaluated",
    gates: gates.map(([name]) => ({ name, status: "not-run", elapsedMs: null })),
  };
  publish(report);
  if (mode === "invalid") {
    stderr.write(refusal !== undefined ? refusal + "\n" : !partValid ? "invalid gate part: " + part + "\n" : tier !== undefined ? "unknown tier: " + tier + "\n" : from === undefined ? "Usage: node scripts/check-all.mjs [--from <gate>]\n" : "unknown gate: " + from + "\n");
    return answer(2);
  }

  const order = gates.map((_, index) => index).filter(selected);
  const failed = [];
  // A finished gate goes into the summary at once; its console lines wait for the gates before it.
  const record = (index, run, ms) => {
    const ok = run.status === 0 && !run.error;
    report.gates[index] = { name: gates[index][0], status: ok ? "pass" : "fail", elapsedMs: ms };
    publish(report);
  };
  const print = (index, run, ms) => {
    const [name] = gates[index];
    const [out, err] = gateOutput(name, run, ms);
    stdout.write(out);
    if (err) stderr.write(err);
    if (run.status !== 0 || run.error) failed.push(name);
  };
  const conclude = () => {
    if (failed.length > 0) {
      report.status = "failed";
      publish(report);
      // One line naming all failed gates; the queue runner parses this line.
      stderr.write("failed: " + failed.join(", ") + String.fromCharCode(10));
      return 1;
    }
    report.status = mode === "full" ? "passed" : "partial";
    publish(report);
    stdout.write("all " + order.length + " gates ok" + String.fromCharCode(10));
    return 0;
  };

  if (jobs === 1) {
    const start = spawn ?? spawnSync;
    for (const index of order) {
      const [, command] = gates[index];
      const started = clock();
      const run = start(command[0], command.slice(1), gateSpawnOptions());
      const ms = Math.max(0, Math.round(clock() - started));
      record(index, run, ms);
      print(index, run, ms);
    }
    return conclude();
  }

  const start = spawn ?? spawnInWorker;
  const finished = [];
  let printed = 0;
  const launch = index => {
    const [, command] = gates[index];
    const started = clock();
    // A spawner that throws or rejects fails its gate, with the reason on stderr, as a spawnSync error does.
    return new Promise(resolve => resolve(start(command[0], command.slice(1), gateSpawnOptions())))
      .then(run => run, error => ({ status: null, error: error instanceof Error ? error : new Error(String(error)) }))
      .then(run => {
        const ms = Math.max(0, Math.round(clock() - started));
        record(index, run, ms);
        finished[index] = [run, ms];
        while (printed < order.length && finished[order[printed]] !== undefined) {
          const at = order[printed++];
          print(at, ...finished[at]);
          finished[at] = null;
        }
      });
  };
  // ci-21: only the start order changes; `order` (manifest order) still decides what prints when.
  const plan = startOrder(order, gates, poolSafe, previous);
  stderr.write("start order: " + plan.note + "\n");
  return schedule(plan.starts, jobs, index => !poolSafe.includes(gates[index][0]), launch).then(conclude);
}

/** The command line. The pool size (gateJobs) and the part (gatePart) come from the environment. A refused value is an
 * invalid request, like an unknown gate: the old summary is discarded, no gate runs and the exit code is 2. */
export function checkAll({ env = process.env, ...options } = {}) {
  const pool = gateJobs(env), { part, error } = gatePart(env);
  const refusal = pool.error ?? error;
  return refusal !== undefined ? runChecks({ ...options, refusal }) : runChecks({ ...options, jobs: pool.jobs, part });
}

// Importing the gate manifest for documentation must not execute any commands.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // An absent or incomplete report is not evidence of successful checks.
  const unavailable = () => {
    console.error("gate summary or runner unavailable");
    process.exitCode = 1;
  };
  // Until the run settles, the exit code stays 1: a run that never finishes is never counted as a pass.
  process.exitCode = 1;
  try {
    Promise.resolve(checkAll({ args: process.argv.slice(2) })).then(code => { process.exitCode = code; }, unavailable);
  } catch {
    unavailable();
  }
}
