#!/usr/bin/env node
/**
 * Every offline gate CI runs after install, build and typecheck, in the same order.
 *
 * CI invokes this same runner rather than copying the list into YAML. The verification index
 * checks the workflow entry point and describes the expanded list of commands.
 *
 * Usage: node scripts/check-all.mjs [--from <gate> | --tier light]
 *
 * `--tier light` (ci-07, T3 t296) runs only the gates named in LIGHT_GATES, in GATES order, with the
 * same commands and the same keep-going summary. The `light` CI job runs it for a pull request whose
 * changes are all light-eligible Markdown (scripts/ci-tier.mjs); every other run uses the full list.
 */

import { spawnSync } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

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
  ["system tests", ["npm", "run", "test:system"]],
  ["e2e dry run", ["node", "scripts/e2e.mjs", "--dry-run", "--check"]],
  ["unit tests", ["npm", "test"]],
  ["serve doc", ["node", "scripts/serve-doc.mjs", "--check"]],
  ["serve self test", ["node", "scripts/serve.mjs", "--self-test"]],
  ["cli", ["node", "scripts/cli-check.mjs"]],
  ["commands doc", ["node", "scripts/commands-doc.mjs", "--check"]],
  ["review attack surface", ["node", "scripts/review-surface.mjs", "--check"]],
  ["routes doc", ["node", "scripts/routes-doc.mjs", "--check"]],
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

// Publish complete snapshots with an atomic rename. Neither the child command
// nor its output, environment or error text belongs in a downloadable report.
function summaryWriter(root, synthetic) {
  const directory = join(root, "dist");
  mkdirSync(directory, { recursive: true });
  if (!lstatSync(directory).isDirectory()) throw new Error("invalid summary directory");
  const destination = join(directory, synthetic ? "gate-summary.synthetic.json" : "gate-summary.json");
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

/** The CLI uses the actual manifest and subprocesses. Local tests inject a
 * synthetic manifest and clock; their output is separately labelled.
 *
 * A failing gate does not stop the run: every selected gate runs, so one red
 * gate cannot hide the result of a later one. The status stays "running" until
 * the last gate has finished; then it is "failed" if any gate failed, and one
 * final stderr line names every failed gate in manifest order. */
export function runChecks({ root = process.cwd(), args = [], gates = GATES, light = LIGHT_GATES, synthetic = false,
  clock = () => performance.now(), stdout = process.stdout, stderr = process.stderr, spawn = spawnSync } = {}) {
  const publish = summaryWriter(root, synthetic);
  const from = args.length === 2 && args[0] === "--from" ? args[1] : undefined;
  const tier = args.length === 2 && args[0] === "--tier" ? args[1] : undefined;
  // The light tier runs a subset by name; an unknown or missing name makes the request invalid.
  const lightValid = tier === "light" && light.length > 0 &&
    light.every((name, at) => light.indexOf(name) === at && gates.some(([gate]) => gate === name));
  const begin = args.length === 0 || lightValid ? 0 : from === undefined ? -1 : gates.findIndex(([name]) => name === from);
  const mode = begin < 0 ? "invalid" : args.length === 0 ? "full" : lightValid ? "light" : "partial";
  const selected = index => index >= begin && (mode !== "light" || light.includes(gates[index][0]));
  const report = {
    schemaVersion: 1, synthetic, mode, status: begin < 0 ? "invalid" : "running",
    qualification: "not-evaluated",
    gates: gates.map(([name]) => ({ name, status: "not-run", elapsedMs: null })),
  };
  publish(report);
  if (begin < 0) {
    stderr.write(tier !== undefined ? "unknown tier: " + tier + "\n" : from === undefined ? "Usage: node scripts/check-all.mjs [--from <gate>]\n" : "unknown gate: " + from + "\n");
    return 2;
  }

  const failed = [];
  let count = 0;
  for (let index = begin; index < gates.length; index++) {
    if (!selected(index)) continue;
    count++;
    const [name, command] = gates[index];
    const started = clock();
    // The full workspace's TAP output now exceeds spawnSync's default 1 MiB
    // buffer. Keep a bounded capture for failure diagnostics without truncating
    // or terminating a passing test run before its summary.
    const run = spawn(command[0], command.slice(1), {
      stdio: "pipe", encoding: "utf8", maxBuffer: 8 * 1024 * 1024,
    });
    const ms = Math.max(0, Math.round(clock() - started));
    const ok = run.status === 0 && !run.error;
    report.gates[index] = { name, status: ok ? "pass" : "fail", elapsedMs: ms };
    publish(report);
    if (ok) {
      stdout.write("ok   " + name + " (" + ms + "ms)" + String.fromCharCode(10));
      // Advisory measurements must remain visible on a successful gate exit.
      if (name === "perf-budgets") stdout.write(run.stdout ?? "");
      continue;
    }
    stdout.write("FAIL " + name + " (" + ms + "ms)" + String.fromCharCode(10));
    const output = (run.stdout ?? "") + (run.stderr ?? "");
    const failing = failingTestLines(output.split(String.fromCharCode(10)));
    if (failing.picked.length > 0) {
      stdout.write("failing tests in " + name + ":" + String.fromCharCode(10) + failing.picked.join(String.fromCharCode(10)) + String.fromCharCode(10));
      if (failing.omitted > 0) {
        stdout.write("(failing-test lines capped at " + FAIL_LINE_CAP + "; " + failing.omitted + " more not shown)" + String.fromCharCode(10));
      }
      stdout.write("last 25 lines of " + name + ":" + String.fromCharCode(10));
    }
    stdout.write(output.split(String.fromCharCode(10)).slice(-25).join(String.fromCharCode(10)) + String.fromCharCode(10));
    if (run.error) stderr.write("gate process error: " + run.error.message + String.fromCharCode(10));
    failed.push(name);
  }

  if (failed.length > 0) {
    report.status = "failed";
    publish(report);
    // One line naming all failed gates; the queue runner parses this line.
    stderr.write("failed: " + failed.join(", ") + String.fromCharCode(10));
    return 1;
  }
  report.status = mode === "full" ? "passed" : "partial";
  publish(report);
  stdout.write("all " + count + " gates ok" + String.fromCharCode(10));
  return 0;
}

// Importing the gate manifest for documentation must not execute any commands.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = runChecks({ args: process.argv.slice(2) });
  } catch {
    // An absent or incomplete report is not evidence of successful checks.
    console.error("gate summary or runner unavailable");
    process.exitCode = 1;
  }
}
