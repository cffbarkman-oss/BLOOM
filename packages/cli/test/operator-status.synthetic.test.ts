import { test } from "node:test";
import assert from "node:assert/strict";
import { linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { inspectStatus } from "../src/operator-status.js";

const gates = Array.from({ length: 11 }, (_, i) => ({
  synthetic: true, id: "G" + (i + 1), status: "open", definition: "fixture",
  signers: "fixture", evidence: "fixture",
}));
const findings = [
  { synthetic: true, id: "R3-G2-001", severity: "high", status: "closed (model review)",
    title: "fixture", statusSource: "fixture", commit: "a".repeat(40), reviewStatus: "fixture" },
  { synthetic: true, id: "R3-RECON-002", severity: "low", status: "fixed (pending independent review)",
    title: "fixture", statusSource: "fixture" },
  { synthetic: true, id: "R3-G5-003", severity: "medium", status: "reopened",
    title: "fixture", statusSource: "fixture", commit: "b".repeat(40), reviewStatus: "fixture" },
];
const statusMarkdown = [
  "# Frontier status register", "", "Synthetic fixture", "", "## Latest prompt evidence", "",
  "| Prompt | Result | Gate | Commit | Handoff or skip disposition | Blockers | Decision-needed questions | Assumptions | class |",
  "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  "| [astra-A01](../handoff/astra-A01-synthetic.md) | pass-with-limitations | G1 | `" + "a".repeat(40) + "` | pass-with-limitations — test \\| fixture | fixture | none recorded | unknown | unknown |",
  "| [astra-A02](../handoff/astra-A02-synthetic.md) | unknown | unknown | pending runner commit | fixture | unknown | unknown | unknown | unknown |",
  "", "## Skip runs", "", "Historical skip", "",
  "| Prompt | Result | class | Runner commit | Cause provenance | Base commit | Failing check | Fix-attempt STOP or inference |",
  "| --- | --- | --- | --- | --- | --- | --- | --- |",
  "| [astra-A01](skips/A01.md) | skipped | process | unknown | inferred | unknown | unknown | fixture |",
  "", "## Questions → blocked items", "", "## STOP / validation notes", "", "None recorded.", "",
].join("\n");
const auditMarkdown = [
  "# Unresolved audit findings", "", "Synthetic fixture", "", "## medium (2)", "", "### F16", "",
  "| ID | Status | Commit | Source row | Disposition |", "| --- | --- | --- | --- | --- |",
  "| AUD-001 | partial | self | fixture | fixture |",
  "| AUD-002 | frontier | — | fixture | fixture |", "",
].join("\n");
const handoffMarkdown = [
  "# Handoff index", "", "Synthetic fixture", "",
  "| Prompt (handoff) | Date | Commit(s) | Workspace tests (after) | STOP notes |",
  "| --- | --- | --- | --- | --- |",
  "| [astra-A01](astra-A01-synthetic.md) | 2026-12-06 | `abcdef1`, `abcdef2` | 1,001 / 1,000 / 1 / 0 | pass-with-limitations — fixture |",
  "| [astra-A02](astra-A02-synthetic.md) | unknown | pending runner commit | unknown / unknown / unknown / unknown | stop — fixture |",
  "", "## Skip records", "", "Synthetic records", "",
  "| Prompt (skip record) | Date | Commit | Result | Class | Cause |",
  "| --- | --- | --- | --- | --- | --- |",
  "| [astra-A01](../frontier/skips/A01.md) | unknown | unknown | skipped | process | inferred, not verified |", "",
].join("\n");

function tree(t: { after(fn: () => void): void }): string {
  const root = mkdtempSync(join(tmpdir(), "bark-status.synthetic."));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path: string, data: string) => {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), data);
  };
  write("docs/frontier/gates.json", JSON.stringify(gates));
  write("docs/frontier/STATUS.md", statusMarkdown);
  write("docs/audit/OPEN.md", auditMarkdown);
  write("docs/audit/R3-FINDINGS.json", JSON.stringify(findings));
  write("docs/handoff/INDEX.md", handoffMarkdown);
  write("docs/frontier/skips/A01.md", "# Synthetic fixture\n");
  write("docs/handoff/astra-A01-synthetic.md", "# Synthetic fixture\n");
  write("docs/handoff/astra-A02-synthetic.md", "# Synthetic fixture\n");
  return root;
}
const inspect = (root: string) => inspectStatus(root, { synthetic: true });

test("operator status separates recorded gates, latest attempt results, unresolved findings, historical skips and last handoffs", t => {
  const report = inspect(tree(t));
  assert.equal(report.synthetic, true);
  assert.equal(report.evidence, "repository-registers-only");
  assert.deepEqual(report.unavailable, []);
  assert.equal(report.gates?.total, 11);
  assert.equal(report.gates?.byStatus.open, 11);
  assert.equal(report.frontier?.total, 2);
  assert.equal(report.frontier?.byResult["pass-with-limitations"], 1);
  assert.equal(report.frontier?.byResult.unknown, 1);
  assert.equal(report.audit?.unresolved, 2);
  assert.equal(report.audit?.bySeverity.medium, 2);
  assert.equal(report.audit?.byStatus.frontier, 1);
  assert.equal(report.r3?.unresolved, 2);
  assert.equal(report.r3?.total, 3);
  assert.equal(report.skips?.total, 1); // Historical skip remains distinct from latest prompt disposition.
  assert.equal(report.skips?.entries[0].provenance, "inferred");
  assert.equal(report.handoffs?.total, 2);
  assert.equal(report.handoffs?.entries[0].commit, "abcdef2");
  assert.deepEqual(report.handoffs?.entries[0].workspaceTests, { registered: 1001, pass: 1000, todo: 1, fail: 0 });
  assert.equal(report.handoffs?.entries[1].commit, null);
  assert.equal(report.handoffs?.entries[1].pending, true);
  assert.deepEqual(report.handoffs?.entries[1].workspaceTests, { registered: null, pass: null, todo: null, fail: null });
});

test("operator status missing records are unknown, not fabricated empty inventories", t => {
  const root = tree(t);
  rmSync(join(root, "docs"), { recursive: true });
  const report = inspect(root);
  for (const field of ["gates", "frontier", "audit", "r3", "skips", "handoffs"] as const) assert.equal(report[field], null);
  assert.ok(report.unavailable.length >= 5);
});

test("operator status refuses malformed or duplicate inventory rows and inconsistent counts", t => {
  const root = tree(t);
  writeFileSync(join(root, "docs/frontier/gates.json"), JSON.stringify(gates.slice(1)));
  writeFileSync(join(root, "docs/frontier/STATUS.md"), statusMarkdown.replace("pass-with-limitations | G1", "approved | G1"));
  writeFileSync(join(root, "docs/audit/OPEN.md"), auditMarkdown.replace("medium (2)", "medium (1)"));
  writeFileSync(join(root, "docs/audit/R3-FINDINGS.json"), JSON.stringify([...findings, findings[1]]));
  writeFileSync(join(root, "docs/handoff/INDEX.md"), handoffMarkdown.replace("1,001 / 1,000 / 1 / 0", "1,001 / 1,000 / 0 / 0"));
  const report = inspect(root);
  for (const field of ["gates", "frontier", "audit", "r3", "handoffs"] as const) assert.equal(report[field], null);
});

test("operator status never follows symlinked sources or source directories", t => {
  const root = tree(t);
  const outside = tree(t);
  rmSync(join(root, "docs/audit/OPEN.md"));
  symlinkSync(join(outside, "docs/audit/OPEN.md"), join(root, "docs/audit/OPEN.md"));
  rmSync(join(root, "docs/frontier"), { recursive: true });
  symlinkSync(join(outside, "docs/frontier"), join(root, "docs/frontier"));
  const report = inspect(root);
  for (const field of ["gates", "frontier", "audit", "skips"] as const) assert.equal(report[field], null);
  assert.equal(report.r3?.total, 3);
});

test("operator status cross-checks skip records and omits arbitrary disposition and finding prose", t => {
  const root = tree(t);
  const privateProse = "sensitive fixture text not for the summary";
  writeFileSync(join(root, "docs/frontier/STATUS.md"), statusMarkdown.replace("test \\| fixture", privateProse));
  writeFileSync(join(root, "docs/audit/R3-FINDINGS.json"), JSON.stringify(findings.map(f => ({ ...f, title: privateProse }))));
  writeFileSync(join(root, "docs/handoff/INDEX.md"), handoffMarkdown.replace(" — fixture", " — " + privateProse));
  assert.ok(!JSON.stringify(inspect(root)).includes(privateProse));
  rmSync(join(root, "docs/frontier/skips/A01.md"));
  assert.equal(inspect(root).skips, null);
});

test("operator status preserves explicit zero skip rows but not silent truncation", t => {
  const root = tree(t);
  rmSync(join(root, "docs/frontier/skips/A01.md"));
  writeFileSync(join(root, "docs/frontier/STATUS.md"), statusMarkdown.replace(/^\| \[astra-A01\]\(skips\/A01.md\).*$/m, "No skip records; absence of a record does not prove that all runs executed."));
  writeFileSync(join(root, "docs/handoff/INDEX.md"), handoffMarkdown.replace(/^\| \[astra-A01\]\(\.\.\/frontier\/skips\/A01.md\).*$/m, ""));
  assert.equal(inspect(root).skips?.total, 0);
  writeFileSync(join(root, "docs/frontier/STATUS.md"), statusMarkdown.replace(/^\| \[astra-A01\]\(skips\/A01.md\).*$/m, ""));
  assert.equal(inspect(root).skips, null);
});

test("operator status --json reports complete synthetic tree through the bark entrypoint", t => {
  const root = tree(t);
  const entrypoint = fileURLToPath(new URL("../src/entry.js", import.meta.url));
  const result = spawnSync(process.execPath, [entrypoint, "status", "--json", "--synthetic"], {
    cwd: root, env: {}, encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  assert.deepEqual(JSON.parse(result.stdout), inspect(root));
});

test("operator status does not read hardlink aliases of allowed register paths", t => {
  const root = tree(t);
  const outside = tree(t);
  rmSync(join(root, "docs/audit/R3-FINDINGS.json"));
  linkSync(join(outside, "docs/audit/R3-FINDINGS.json"), join(root, "docs/audit/R3-FINDINGS.json"));
  assert.equal(inspect(root).r3, null);
});

test("operator status does not count an index with missing handoff rows as complete", t => {
  const root = tree(t);
  writeFileSync(join(root, "docs/handoff/astra-A03-synthetic.md"), "# Synthetic fixture\n");
  assert.equal(inspect(root).handoffs, null);
  // The real repository tree must resolve too: its index names neither its own
  // document nor the companion reports that indexed handoffs link to.
  const repository = fileURLToPath(new URL("../../../../", import.meta.url));
  const entrypoint = fileURLToPath(new URL("../src/entry.js", import.meta.url));
  const result = spawnSync(process.execPath, [entrypoint, "status"], { cwd: repository, env: {}, encoding: "utf8" });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.ok(!result.stdout.includes("Unavailable records"), result.stdout);
});

test("operator status propagates synthetic source markers without a caller flag", t => {
  assert.equal(inspectStatus(tree(t)).synthetic, true);
});

test("operator status rejects ambiguous duplicate JSON members even with escaped names", t => {
  const root = tree(t);
  writeFileSync(join(root, "docs/audit/R3-FINDINGS.json"), JSON.stringify(findings).replace('"status":', '"stat\\u0075s":"open","status":'));
  assert.equal(inspect(root).r3, null);
});
