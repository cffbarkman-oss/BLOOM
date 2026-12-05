import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deriveAuditStatus, ownerFor, renderOpen, updateAuditStatus, validateAuditCommit } from "./audit-status.mjs";
import { createSyntheticRepo } from "./register-git.synthetic.mjs";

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

test("wave-3 runner rows retain an exact stable commit reference", () => {
  const commits = [];
  const result = deriveAuditStatus(findings, fixTable(fixed), waveTable(
    "| AUD-002 | Fixed | Prompt: wave3-42 | Local test. |",
    "| AUD-003 | Partial | Prompt: wave3-42 | Scoped observation. |",
  ), c => commits.push(c));
  assert.equal(result.findings[1].commit, "Prompt: wave3-42");
  assert.equal(result.findings[1].status, "fixed");
  assert.equal(result.findings[2].commit, "Prompt: wave3-42");
  assert.deepEqual(commits, ["abc1234", "Prompt: wave3-42"]);
  assert.match(renderOpen(result), /AUD-003 \| partial \| Prompt: wave3-42 \|/);
  for (const reference of ["Prompt: wave3-42 extra", "Prompt: wave3-4", "Prompt: wave2-42", "wave3-42"]) {
    assert.throws(() => run(fixTable(fixed), waveTable(
      "| AUD-002 | Partial | " + reference + " | Local test. |")), /invalid commit reference/);
  }
});

test("runner commit validation accepts only an exact unique trailer or the pending next handoff", () => {
  const root = mkdtempSync(join(tmpdir(), "audit-status.synthetic."));
  const handoff = name => join(root, "docs/handoff", name);
  const previous = "wave3-41-boundary.md";
  const current = "wave3-42-health.md";
  const future = "wave3-43-surface.md";
  const record = id => "abc1234\x1fwave3-" + id;
  const records = new Map([["41", record("41")]]);
  let committed = [previous];
  const git = args => {
    if (args[0] === "cat-file") return args[2] === "abc1234" ? "commit" : "blob";
    if (args[0] === "ls-tree") {
      assert.deepEqual(args, ["ls-tree", "--name-only", "HEAD:docs/handoff"]);
      return committed.join("\n");
    }
    assert.equal(args[0], "log");
    assert.equal(args.at(-1), "HEAD");
    const reference = /^--grep=\^Prompt: wave3-(\d{2})\$$/.exec(args[2]);
    assert.ok(reference);
    return records.get(reference[1]) ?? "";
  };
  const validate = reference => validateAuditCommit(root, reference, git);
  try {
    mkdirSync(handoff(""), { recursive: true });
    writeFileSync(handoff(previous), "# Previous synthetic handoff\n");
    assert.doesNotThrow(() => validate("abc1234"));
    assert.throws(() => validate("abc5678"), /not available/);
    assert.doesNotThrow(() => validate("Prompt: wave3-41"));
    assert.throws(() => validate("Prompt: wave3-42"), /not the next uncommitted handoff/);
    writeFileSync(handoff(current), "# Current synthetic handoff\n");
    assert.doesNotThrow(() => validate("Prompt: wave3-42"));
    writeFileSync(handoff(future), "# Future synthetic handoff\n");
    assert.throws(() => validate("Prompt: wave3-42"), /not the next uncommitted handoff/);
    assert.throws(() => validate("Prompt: wave3-43"), /not the next uncommitted handoff/);
    rmSync(handoff(future));

    records.set("42", record("42"));
    committed = [previous, current];
    assert.doesNotThrow(() => validate("Prompt: wave3-42"));
    writeFileSync(handoff(future), "# Future synthetic handoff\n");
    assert.doesNotThrow(() => validate("Prompt: wave3-42"));
    assert.doesNotThrow(() => validate("Prompt: wave3-43"));
    records.delete("42"); // A committed handoff must have a real trailer.
    assert.throws(() => validate("Prompt: wave3-42"), /not the next uncommitted handoff/);
    assert.throws(() => validate("Prompt: wave3-43"), /not the next uncommitted handoff/);

    records.set("42", record("42") + "\n" + record("42"));
    assert.throws(() => validate("Prompt: wave3-42"), /ambiguous or invalid/);
    records.set("42", "abc1234\x1f"); // A matching body line is not a trailer.
    assert.throws(() => validate("Prompt: wave3-42"), /ambiguous or invalid/);
    records.set("42", record("42") + "\x1fwave3-43");
    assert.throws(() => validate("Prompt: wave3-42"), /ambiguous or invalid/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function selfFixture(t) {
  const repo = createSyntheticRepo(t);
  assert.equal(repo.synthetic, true);
  const catalog = "docs/audit/findings.json";
  const wave = "docs/audit/WAVE2-STATUS.md";
  const fix = "docs/audit/FIX-STATUS.md";
  const first = "packages/example/src/first.synthetic.ts";
  const second = "packages/example/src/second.synthetic.ts";
  repo.write(catalog, JSON.stringify([
    finding("AUD-001", { files: [first + ":1"] }),
    finding("AUD-002", { files: [second + ":1"] }),
  ]));
  repo.write(fix, fixTable("| AUD-001 | low | Example | open | Synthetic finding. |"));
  repo.write(wave, waveTable("| AUD-001 | Open | — | Synthetic finding. |", "| AUD-002 | Open | — | Synthetic finding. |"));
  repo.write(first, "// Synthetic original.\n");
  repo.write(second, "// Synthetic original.\n");
  repo.commit("synthetic base");
  const check = (write = false) => updateAuditStatus({ root: repo.root, write });
  assert.deepEqual(check(true).drift, []);
  repo.commit("synthetic initial generated register");
  return { ...repo, catalog, wave, first, second, check };
}

test("audit self references validate worktree and runner commit without regeneration", t => {
  const repo = selfFixture(t);
  repo.write(repo.first, "// Synthetic repair.\n");
  repo.write(repo.wave, waveTable("| AUD-001 | Fixed | self | Synthetic repair. |",
    "| AUD-002 | Open | — | Synthetic finding. |"));
  assert.deepEqual(repo.check(true).drift, []);
  const before = repo.read(repo.catalog);
  assert.deepEqual(repo.check().drift, []);
  repo.commit("synthetic runner", { Prompt: "wave4-83", Result: "pass" });
  assert.deepEqual(repo.check().drift, []);
  assert.equal(repo.check().result.findings[0].commit, "self");
  repo.write("unrelated.synthetic.md", "Synthetic later change.\n");
  repo.commit("synthetic later change");
  assert.deepEqual(repo.check().drift, []);
  assert.equal(repo.read(repo.catalog), before);
});

test("audit self references reject each row if its own referenced finding did not change", t => {
  const repo = selfFixture(t);
  repo.write(repo.first, "// Synthetic repair for AUD-001 only.\n");
  repo.write(repo.wave, waveTable("| AUD-001 | Fixed | self | Synthetic first repair. |",
    "| AUD-002 | Fixed | self | Synthetic claimed second repair. |"));
  assert.throws(() => repo.check(true), /AUD-002.*no change to a finding file/);
  repo.commit("synthetic unrelated runner");
  assert.throws(() => repo.check(true), /AUD-002.*no change to a finding file/);
  // A later source edit cannot cure provenance of the earlier row-only commit.
  repo.write(repo.second, "// Synthetic late repair.\n");
  repo.commit("synthetic later source change");
  assert.throws(() => repo.check(true), /AUD-002.*no change to a finding file/);
});
