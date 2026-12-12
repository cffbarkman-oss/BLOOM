/** S127 synthetic negative controls. All writes are to the runner's disposable copy. */
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const alter = (root, path, change) => {
  const full = join(root, path);
  const original = readFileSync(full, "utf8");
  const changed = change(original);
  if (original === changed) throw new Error(`synthetic mutation did not change ${path}`);
  writeFileSync(full, changed);
};
const replace = (path, from, to) => root => alter(root, path, value => value.replace(from, to));
const stale = path => root => appendFileSync(join(root, path), "\n<!-- synthetic mutation: stale generated artifact -->\n");
const fixture = (path, value) => root => writeFileSync(join(root, path), value);
// A selftest group is itself an exit-status gate, not a separate policy predicate.
// Plant a failing node:test assertion without changing the gate's implementation.
const failureName = "synthetic mutation: planted failing test assertion";
const failingAssertion = path => root => appendFileSync(join(root, path), `\nimport { test as mutationTest } from "node:test";\nimport { strictEqual as mutationEqual } from "node:assert/strict";\nmutationTest(${JSON.stringify(failureName)}, () => mutationEqual(true, false));\n`);
const assertionDiagnostic = /not ok \d+ - synthetic mutation: planted failing test assertion/;
const wrongTranslation = fixture("packages/i18n/src/s127.synthetic.ts", "// synthetic: true\nimport { translate } from '@bark/i18n';\ntranslate('s127.synthetic.missing');\n");
const wrongCount = replace("README.md", /All \d+ tests run offline/, "All 0 tests run offline");

export const CASES = [
  { gate: "index", description: "Stale generated package index", mutate: stale("docs/package-index.md"), expect: /docs\/package-index\.md is stale/ },
  { gate: "package READMEs", description: "Remove a workspace's required Public API heading", mutate: replace("packages/solana/README.md", "## Public API", "## Synthetic mutation"), expect: /packages\/solana\/README\.md: missing or empty Public API section/ },
  { gate: "i18n catalogues", description: "Source uses a synthetic missing message ID", mutate: wrongTranslation, expect: /missing message s127\.synthetic\.missing/ },
  { gate: "i18n catalogue selftests", description: "Source uses a synthetic missing message ID; actual-inventory selftest fails", mutate: wrongTranslation, expect: /not ok \d+ - i18n inventory: the actual source and both catalogues agree/ },
  { gate: "counts", description: "Wrong README test count", mutate: wrongCount, expect: /README\.md has stale counts/ },
  { gate: "frontier TODO registry", description: "Unregistered canonical frontier marker in synthetic source", mutate: fixture("packages/solana/src/s127.synthetic.ts", "// synthetic: true\n// TODO" + "(frontier: F16) synthetic unregistered marker\n"), expect: /docs\/frontier-todos\.md is missing or stale/ },
  { gate: "test TODO registry", description: "Synthetic TODO declaration lacks registered reference", mutate: fixture("packages/solana/test/s127.synthetic.test.ts", 'import { test } from "node:test";\n// synthetic: true\ntest.todo("synthetic unreferenced test");\n'), expect: /TODO lacks a registered reference: synthetic unreferenced test/ },
  { gate: "test hygiene selftests", description: "Planted failing test assertion in the hygiene selftest group", mutate: failingAssertion("scripts/test-todos.synthetic.test.mjs"), expect: assertionDiagnostic },
  { gate: "history pins", description: "Synthetic file added under the frozen handoff tree", mutate: fixture("docs/handoff/s127.synthetic.md", "synthetic\n"), expect: /docs\/handoff\/s127\.synthetic\.md: file added to a frozen tree/ },
  { gate: "history pins self test", description: "Disable the added-file rejection so the self-test reports a miss", mutate: replace("scripts/history-pins.mjs", "if (!pinned.includes(path)) problems.push", "if (false) problems.push"), expect: /FAIL file added at docs\/handoff\/zz-synthetic-new-handoff\.md: not rejected/ },
  { gate: "skip record selftests", description: "Planted failing test assertion in the skip-record selftest group", mutate: failingAssertion("scripts/skip-record.synthetic.test.mjs"), expect: assertionDiagnostic },
  { gate: "workspace graph", description: "Stale generated workspace graph block", mutate: replace("docs/architecture.md", "<!-- workspace-graph:start -->", "<!-- workspace-graph:start -->\n<!-- synthetic drift -->"), expect: /stale workspace graph/ },
  { gate: "protected-regions", description: "Unapproved whitespace edit in protected whole-package path", mutate: root => appendFileSync(join(root, "packages/auth/package.json"), "\n "), expect: /whole:packages\/auth\/: protected digest changed/ },
  { gate: "audit-status", description: "Stale generated open audit register", mutate: stale("docs/audit/OPEN.md"), expect: /docs\/audit\/OPEN\.md is stale/ },
  { gate: "R3 audit status", description: "Stale generated round-three audit register", mutate: stale("docs/audit/R3-OPEN.md"), expect: /docs\/audit\/R3-OPEN\.md is missing or stale/ },
  { gate: "audit-regressions", description: "Remove existing mapped regression evidence for a fixed/partial finding", mutate: root => alter(root, "docs/audit/regressions.json", original => {
    const records = JSON.parse(original);
    records.regressions[0].tests = [];
    return JSON.stringify(records, null, 2) + "\n";
  }), expect: /AUD-001: (?:fixed|partial) ID has no regression test/ },
  { gate: "audit regression selftests", description: "Planted failing test assertion in the audit regression selftest group", mutate: failingAssertion("scripts/audit-regressions.synthetic.test.mjs"), expect: assertionDiagnostic },
  { gate: "project docs", description: "Stale generated audit inventory inside current project state", mutate: replace("docs/state-of-the-project.md", "<!-- audit-status:start -->", "<!-- audit-status:start -->\n<!-- synthetic drift -->"), expect: /state-of-the-project\.md is stale or nonportable/ },
  { gate: "documentation selftests", description: "Planted failing test assertion in the documentation selftest group", mutate: failingAssertion("scripts/project-docs.test.mjs"), expect: assertionDiagnostic },
  { gate: "SQL migrations", description: "Missing required table policy on synthetic-copy alert delivery SQL", mutate: replace("packages/alerts/sql/0003_delivery_log.sql", "-- append-only: alert_delivery_rows", "-- synthetic removed table policy"), expect: /missing table policy for alert_delivery_rows/ },
  { gate: "sql-lint selftests", description: "Planted failing test assertion in the SQL lint selftest group", mutate: failingAssertion("scripts/sql-lint.synthetic.test.mjs"), expect: assertionDiagnostic },
  { gate: "privacy data map", description: "Unregistered synthetic in-memory storage evidence", mutate: fixture("packages/solana/src/s127.synthetic.ts", "// synthetic: true\nconst rows = new Map<string, number>();\n"), expect: /unregistered storage evidence: packages\/solana\/src\/s127\.synthetic\.ts/ },
  { gate: "privacy map selftests", description: "Planted failing test assertion in the privacy selftest group", mutate: failingAssertion("scripts/privacy-data-map.synthetic.test.mjs"), expect: assertionDiagnostic },
  { gate: "selftest", description: "Wrong README count so selftest's clean-tree prerequisite fails", mutate: wrongCount, expect: /FAIL the real tree does not pass: .*counts=1/ },
];
