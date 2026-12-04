import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, cpSync, readFileSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { portableFrontierText, frontierReferenceProblems, renderAuditSummary, updateProjectDocs } from "./project-docs.mjs";

const state = "# State\n<!-- audit-status:start -->\nold\n<!-- audit-status:end -->\nTail\n";
const findings = [
  { id: "AUD-001", moneyMoving: false },
  { id: "AUD-002", moneyMoving: false },
  { id: "AUD-003", moneyMoving: true },
  { id: "AUD-004", moneyMoving: false },
  { id: "AUD-005", moneyMoving: false },
  { id: "AUD-006", moneyMoving: false },
];
const fixes = "| AUD-003 | medium | item | documented only | boundary |\n";
const wave = [
  "| AUD-001 | Partial — STOP F16 | residual |",
  "| AUD-002 | Fixed | local |",
  "| AUD-001 | Residual addressed | separate scope |",
  "| AUD-006 | Residual addressed | Legacy contract remains open. |",
  "AUD-004 remains out of scope (F16).",
].join("\n");

test("inventory preserves open residuals", () => {
  const rendered = renderAuditSummary(state, wave, fixes, findings);
  assert.match(rendered, /Open or partial[^\n]*`AUD-001`, `AUD-004`, `AUD-006`/);
  assert.match(rendered, /Explicit F16[^\n]*`AUD-001`, `AUD-004`/);
  assert.match(rendered, /remaining money-moving[^\n]*`AUD-003`/);
  assert.match(rendered, /disposition unavailable[^\n]*`AUD-005`/);
  assert.doesNotMatch(rendered, /AUD-002/);
  assert.ok(rendered.endsWith("\nTail\n"));
  assert.equal(renderAuditSummary(rendered, wave, fixes, findings), rendered);
});

test("inventory rejects invalid source data", () => {
  assert.throws(() => renderAuditSummary(state, wave + "\n| AUD-999 | Open | item |", fixes, findings), /unknown audit ID/);
  assert.throws(() => renderAuditSummary(state, wave, fixes, [...findings, findings[0]]), /unique IDs/);
  assert.throws(() => renderAuditSummary("# No block", wave, fixes, findings), /exactly one/);
  assert.throws(() => renderAuditSummary(state, "", fixes, findings), /missing/);
});

test("portable paths preserve surrounding text", () => {
  const input = "See `/home/bark/code/recon-prompts/FRONTIER-WORK.md` (F3) and `/home/bark/code/recon-prompts/README.md`.\nNo other changes.";
  const portable = portableFrontierText(input);
  assert.equal(portable, "See `bark-research:recon-prompts/FRONTIER-WORK.md` (F3) and `bark-research:recon-prompts/README.md`.\nNo other changes.");
  assert.deepEqual(frontierReferenceProblems(portable), []);
  assert.equal(frontierReferenceProblems(input).length, 1);
  assert.equal(frontierReferenceProblems("See /Users/local/private.md").length, 1);
  assert.deepEqual(frontierReferenceProblems("Output: /tmp/fixture.local.json; see ../README.md"), []);
});

test("check mode rejects drift without writes", () => {
  const root = mkdtempSync(join(tmpdir(), "project-docs.synthetic."));
  try {
    for (const path of ["docs/audit", "docs/recon", "docs/frontier"]) {
      mkdirSync(join(root, path), { recursive: true });
    }
    for (const path of ["docs/state-of-the-project.md", "docs/audit/WAVE2-STATUS.md", "docs/audit/FIX-STATUS.md",
      "docs/audit/findings.json", "docs/recon/final-report.md", "docs/recon/resume-checkpoint.md"]) {
      cpSync(path, join(root, path));
    }
    const frontier = join(root, "docs/frontier/input.synthetic.md");
    const invalid = "`/home/bark/code/recon-prompts/README.md`\n";
    writeFileSync(frontier, invalid);
    const target = join(root, "docs/state-of-the-project.md");
    const original = readFileSync(target, "utf8");
    const stale = original.replace("`AUD-006`", "`AUD-999`");
    assert.notEqual(stale, original);
    writeFileSync(target, stale);
    assert.equal(updateProjectDocs({ root }).length, 2);
    assert.equal(readFileSync(frontier, "utf8"), invalid);
    assert.equal(readFileSync(target, "utf8"), stale);
    assert.deepEqual(updateProjectDocs({ root, write: true }), []);
    assert.equal(readFileSync(target, "utf8"), original);
    assert.deepEqual(updateProjectDocs({ root }), []);

    const obsolete = join(root, "docs/recon/final-report.md");
    writeFileSync(obsolete, "# Missing header\n");
    assert.match(updateProjectDocs({ root })[0], /historical snapshot header/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
