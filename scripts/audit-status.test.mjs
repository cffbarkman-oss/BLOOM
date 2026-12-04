import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deriveAuditStatus, ownerFor, renderOpen, updateAuditStatus } from "./audit-status.mjs";

const finding = (id, extra = {}) => ({
  id, severity: "low", moneyMoving: false, title: "Synthetic finding", status: "open", synthetic: true, ...extra,
});
const findings = Array.from({ length: 8 }, (_, i) => finding("AUD-00" + (i + 1)));
const fixTable = (...rows) => [
  "# Fix status", "", "| ID | Severity | Title | Status | Note |",
  "| --- | --- | --- | --- | --- |", ...rows,
].join("\n") + "\n";
const waveTable = (...rows) => [
  "## Prompt", "", "| ID | Status | Commit | Regression / remaining work |",
  "| --- | --- | --- | --- |", ...rows,
].join("\n") + "\n";
const fixed = "| AUD-001 | low | Example | fixed | pushed abc1234 |";
const waveFixed = "| AUD-002 | Fixed | def5678 | Local test. |";
const run = (fixes = fixTable(fixed), wave = waveTable(waveFixed)) =>
  deriveAuditStatus(findings, fixes, wave);

test("derive audit dispositions and provenance", () => {
  const fixes = fixTable(fixed,
    "| AUD-003 | low | Example | documented only (money-moving) | boundary |",
    "| AUD-004 | low | Example | fixed; frontier review required | pushed abc1234; review |");
  const wave = waveTable(waveFixed,
    "| AUD-005 | Partial — STOP F16 | def5678 | Local fix only. |",
    "| AUD-006 | Open — STOP F16 | — | Deferred. |",
    "| AUD-007 | Open — document only, F16 | — | Deferred. |");
  const commits = [];
  const { findings: actual } = deriveAuditStatus(findings, fixes, wave, c => commits.push(c));
  assert.deepEqual(actual.map(f => f.status),
    ["fixed", "fixed", "document-only", "frontier", "partial", "open", "document-only", "open"]);
  assert.deepEqual(commits, ["abc1234", "def5678"]);
  assert.equal(actual[0].statusSource, "docs/audit/FIX-STATUS.md:5");
  assert.equal(actual[1].statusSource, "docs/audit/WAVE2-STATUS.md:5");
  assert.equal(actual[1].commit, "def5678");
  assert.equal(actual[7].statusSource, null);
  assert.equal(actual[7].commit, null);
  assert.equal(actual[0].title, findings[0].title);
  assert.equal(findings[0].status, "open");
});

test("scoped follow-ups preserve residuals", () => {
  const fixes = fixTable(fixed, "| AUD-003 | low | Example | fixed | pushed abc1234 |");
  const wave = waveTable("| AUD-001 | Partial — STOP F16 | def5678 | Remaining work. |",
    "| AUD-002 | Residual addressed | def5678 | Legacy adapter remains open. |",
    "| AUD-003 | Residual addressed | def5678 | Successful stop. |",
    "| AUD-004 | Residual addressed | def5678 | No prior disposition. |") +
    "\n" + waveTable("| AUD-001 | Residual addressed | abc5678 | Separate scope. |");
  const result = run(fixes, wave);
  assert.equal(result.findings[0].status, "partial");
  assert.equal(result.findings[0].commit, "def5678");
  assert.equal(result.findings[1].status, "partial");
  assert.match(result.details.get("AUD-002").reason, /Legacy adapter remains open/);
  assert.equal(result.findings[2].status, "fixed");
  assert.equal(result.findings[3].status, "partial");
  assert.equal(result.findings[3].commit, "def5678");
  const closure = run(fixes, wave + "\n" + waveTable("| AUD-001 | Fixed | abc5678 | Full fix. |"));
  assert.equal(closure.findings[0].status, "fixed");
  assert.equal(closure.findings[0].commit, "abc5678");
});

test("unrecognized and conflicting rows are not fixes", () => {
  const result = run(fixTable(fixed), waveTable(
    "| AUD-001 | Fixed | def5678 | Local test. |",
    "| AUD-001 | Open | — | Contradictory row. |",
    "| AUD-002 / AUD-003 | Fixed | def5678 | Unclear scope. |",
    "| AUD-004 | Maybe fixed | def5678 | Unclear disposition. |"));
  assert.deepEqual(result.findings.slice(0, 4).map(f => f.status), Array(4).fill("conflict"));
  assert.equal(result.findings[0].statusSource, "docs/audit/WAVE2-STATUS.md:5; docs/audit/WAVE2-STATUS.md:6");
  assert.ok(result.findings.slice(0, 4).every(f => f.commit === null));
  assert.match(renderOpen(result), /AUD-002 \| conflict/);
});

test("invalid status inputs fail closed", () => {
  assert.throws(() => run(fixTable(fixed), waveTable("| AUD-999 | Open | — | Unlisted. |")), /unknown audit ID AUD-999/);
  assert.throws(() => run(fixTable("| AUD-001 | low | Example | fixed | — |")), /fixed row without a commit/);
  assert.throws(() => run(fixTable(fixed), waveTable("| AUD-002 | Fixed | — | Local test. |")), /fixed row without a commit/);
  assert.throws(() => run(fixTable(fixed), waveTable("| AUD-002 | Partial | runner pending | Local test. |")), /invalid commit reference/);
  assert.throws(() => run(fixTable(fixed), waveTable("| not an ID | Open | — | No identity. |")), /cannot map row/);
  assert.throws(() => run(fixTable(fixed), ""), /table is missing/);
  assert.throws(() => deriveAuditStatus([...findings, findings[0]], fixTable(fixed), waveTable(waveFixed)), /unique IDs/);
  assert.throws(() => deriveAuditStatus(findings, fixTable(fixed), waveTable(waveFixed), () => { throw new Error("unknown commit"); }), /unknown commit/);
});

test("owners follow assigned prompt and frontier boundaries", () => {
  for (const [id, owner] of [
    ["AUD-169", "Prompt 42"], ["AUD-171", "Prompt 43"], ["AUD-172", "Prompt 44"],
    ["AUD-069", "Prompt 45"], ["AUD-070", "Prompt 46"], ["AUD-187", "Prompt 47"],
    ["AUD-002", "Prompt 47"], ["AUD-016", "F16"], ["AUD-073", "F16"], ["AUD-112", "F16"],
  ]) assert.equal(ownerFor(finding(id)), owner);
  assert.equal(ownerFor(finding("AUD-169", { moneyMoving: true })), "F16");
  const open = renderOpen(run());
  assert.match(open, /## low \(6\)/);
  assert.match(open, /### Prompt 47/);
  assert.doesNotMatch(open, /AUD-001 \| fixed/);
  assert.match(open, /AUD-008 \| open \| — \| — \| No disposition/);
});

test("check rejects drift in both generated outputs", () => {
  const root = mkdtempSync(join(tmpdir(), "audit-status.synthetic."));
  const path = name => join(root, "docs/audit", name);
  const check = options => updateAuditStatus({ root, validateCommit: () => {}, ...options });
  try {
    mkdirSync(path(""), { recursive: true });
    writeFileSync(path("findings.json"), JSON.stringify(findings));
    writeFileSync(path("FIX-STATUS.md"), fixTable(fixed));
    writeFileSync(path("WAVE2-STATUS.md"), waveTable(waveFixed));
    assert.equal(check().drift.length, 2);
    assert.deepEqual(JSON.parse(readFileSync(path("findings.json"), "utf8")), findings);
    assert.deepEqual(check({ write: true }).drift, []);
    assert.deepEqual(check().drift, []);
    const catalog = JSON.parse(readFileSync(path("findings.json"), "utf8"));
    catalog[0].commit = null;
    writeFileSync(path("findings.json"), JSON.stringify(catalog, null, 2) + "\n");
    writeFileSync(path("OPEN.md"), "# stale\n");
    assert.equal(check().drift.length, 2);
    assert.equal(readFileSync(path("OPEN.md"), "utf8"), "# stale\n");
    assert.deepEqual(check({ write: true }).drift, []);
    assert.deepEqual(check().drift, []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
