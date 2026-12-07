#!/usr/bin/env node
/**
 * Every offline gate CI runs after install, build and typecheck, in the same order.
 *
 * CI invokes this same runner rather than copying the list into YAML. The verification index
 * checks the workflow entry point and describes the expanded list of commands.
 *
 * Usage: node scripts/check-all.mjs [--from <gate>]
 */

import { spawnSync } from "node:child_process";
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
  ["frontier boundary selftests", ["node", "--test", "--test-reporter=tap", "scripts/check-frontier-boundary.synthetic.test.mjs", "scripts/check-commit-scope.synthetic.test.mjs", "scripts/frontier-source-policy.test.mjs"]],
  ["runtime dependencies", ["node", "scripts/dependency-check.mjs", "--check"]],
  ["licences and notices", ["node", "scripts/licence-check.mjs", "--check"]],
  ["SBOM", ["node", "scripts/sbom.mjs"]],
  ["secret scan", ["node", "scripts/secret-scan.mjs", "--check"]],
  ["forbidden sources", ["node", "scripts/forbidden-source-check.mjs", "--check"]],
  ["supply chain selftests", ["node", "--test", "--test-reporter=tap", "scripts/supply-chain.test.mjs", "scripts/sbom.test.mjs", "scripts/security-scan.synthetic.test.mjs"]],
  ["recorded fixtures", ["node", "scripts/check-recorded-fixtures.mjs"]],
  ["recorded fixture selftests", ["node", "--test", "--test-reporter=tap", "scripts/capture-tx.synthetic.test.mjs", "scripts/discover-tx.synthetic.test.mjs", "scripts/devnet-programs.synthetic.test.mjs", "scripts/recorded-corpus.synthetic.test.mjs"]],
  ["observability SLO selftests", ["node", "--test", "--test-reporter=tap", "scripts/slo.synthetic.test.mjs"]],
  ["program drift selftests", ["node", "--test", "--test-reporter=tap", "scripts/program-drift.synthetic.test.mjs"]],
  ["perf-budgets selftests", ["node", "--test", "--test-reporter=tap", "scripts/perf-budgets.synthetic.test.mjs", "scripts/bench-api.synthetic.test.mjs"]],
  ["perf-budgets", ["node", "scripts/perf-budgets.mjs", "--check"]],
  ["claims", ["node", "scripts/claims.mjs", "--check"]],
  ["index", ["node", "scripts/index.mjs", "--check"]],
  ["package READMEs", ["node", "scripts/package-readmes.mjs"]],
  ["i18n catalogues", ["node", "scripts/i18n-check.mjs", "--check"]],
  ["i18n catalogue selftests", ["node", "--test", "--test-reporter=tap", "scripts/i18n-check.synthetic.test.mjs"]],
  ["counts", ["node", "scripts/counts.mjs", "--check"]],
  ["frontier TODO registry", ["node", "scripts/frontier-todos.mjs", "--check"]],
  ["test TODO registry", ["node", "scripts/test-todos.mjs", "--check"]],
  ["test hygiene selftests", ["node", "--test", "--test-reporter=tap", "scripts/test-todos.synthetic.test.mjs", "scripts/flaky.synthetic.test.mjs"]],
  ["handoff index", ["node", "scripts/handoff-index.mjs", "--check"]],
  ["frontier-status", ["node", "scripts/frontier-status.mjs", "--check"]],
  ["skip record selftests", ["node", "--test", "--test-reporter=tap", "scripts/skip-record.synthetic.test.mjs"]],
  ["frontier status selftests", ["node", "--test", "--test-reporter=tap", "scripts/frontier-status.synthetic.test.mjs"]],
  ["workspace graph", ["node", "scripts/arch-graph.mjs", "--check"]],
  ["protected-regions", ["node", "scripts/check-protected.mjs"]],
  ["audit-status", ["node", "scripts/audit-status.mjs", "--check"]],
  ["R3 audit status", ["node", "scripts/r3-audit-status.mjs", "--check"]],
  ["audit-regressions", ["node", "scripts/audit-regressions.mjs"]],
  ["audit regression selftests", ["node", "--test", "--test-reporter=tap", "scripts/audit-regressions.synthetic.test.mjs"]],
  ["project docs", ["node", "scripts/project-docs.mjs", "--check"]],
  ["documentation selftests", ["node", "--test", "--test-reporter=tap", "scripts/handoff-index.test.mjs", "scripts/package-sections.test.mjs", "scripts/arch-graph.test.mjs", "scripts/project-docs.test.mjs", "scripts/audit-status.test.mjs", "scripts/check-protected.synthetic.test.mjs", "scripts/review-surface.synthetic.test.mjs", "scripts/package-readmes.synthetic.test.mjs"]],
  ["SQL migrations", ["node", "scripts/migrations-check.mjs"]],
  ["sql-lint selftests", ["node", "--test", "--test-reporter=tap", "scripts/sql-migrations-inventory.synthetic.test.mjs", "scripts/sql-lint.synthetic.test.mjs"]],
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

function main() {
  const fromIndex = process.argv.indexOf("--from");
  const start = fromIndex >= 0 ? process.argv[fromIndex + 1] : undefined;
  let begin = 0;
  if (start !== undefined) {
    begin = GATES.findIndex(([name]) => name === start);
    if (begin < 0) {
      process.stderr.write("unknown gate: " + start + String.fromCharCode(10));
      process.exit(2);
    }
  }

  const results = [];
  for (const [name, command] of GATES.slice(begin)) {
    const started = Date.now();
    // The full workspace's TAP output now exceeds spawnSync's default 1 MiB
    // buffer. Keep a bounded capture for failure diagnostics without truncating
    // or terminating a passing test run before its summary.
    const run = spawnSync(command[0], command.slice(1), {
      stdio: "pipe", encoding: "utf8", maxBuffer: 8 * 1024 * 1024,
    });
    const ms = Date.now() - started;
    if (run.status === 0) {
      results.push({ name, ok: true, ms });
      process.stdout.write("ok   " + name + " (" + ms + "ms)" + String.fromCharCode(10));
      // Advisory measurements must remain visible on a successful gate exit.
      if (name === "perf-budgets") process.stdout.write(run.stdout ?? "");
      continue;
    }
    results.push({ name, ok: false, ms });
    process.stdout.write("FAIL " + name + " (" + ms + "ms)" + String.fromCharCode(10));
    const output = (run.stdout ?? "") + (run.stderr ?? "");
    process.stdout.write(output.split(String.fromCharCode(10)).slice(-25).join(String.fromCharCode(10)) + String.fromCharCode(10));
    if (run.error) process.stderr.write("gate process error: " + run.error.message + String.fromCharCode(10));
    const failed = results.filter((result) => !result.ok).map((result) => result.name);
    process.stderr.write("failed: " + failed.join(", ") + String.fromCharCode(10));
    process.exit(1);
  }

  process.stdout.write("all " + results.length + " gates ok" + String.fromCharCode(10));
}

// Importing the gate manifest for documentation must not execute any commands.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
