import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  deriveAuditStatus, frozenFixTable, ownerFor, pullRequestChecker, renderOpen, updateAuditStatus, validateAuditCommit,
} from "./audit-status.mjs";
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
  const unclear = "| AUD-002 / AUD-003 | Fixed | def5678 | Unclear scope. |";
  const result = run(fixTable(fixed), waveTable(unclear) + "\n" + waveTable(unclear));
  assert.deepEqual(result.findings.slice(1, 3).map(f => f.status), ["conflict", "conflict"]);
  assert.equal(result.findings[1].statusSource, "docs/audit/WAVE2-STATUS.md:5; docs/audit/WAVE2-STATUS.md:11");
  assert.ok(result.findings.slice(1, 3).every(f => f.commit === null));
  assert.match(renderOpen(result), /AUD-002 \| conflict/);
  // Contradictory or unknown rows once passed as conflicts. Now they fail.
  assert.throws(() => run(fixTable(fixed), waveTable(
    "| AUD-001 | Fixed | def5678 | Local test. |",
    "| AUD-001 | Open | — | Contradictory row. |")), /WAVE2-STATUS\.md:6: duplicate finding ID AUD-001 in one status section/);
  assert.throws(() => run(fixTable(fixed), waveTable(
    "| AUD-004 | Maybe fixed | def5678 | Unclear disposition. |")), /unknown disposition status "Maybe fixed" \(AUD-004\)/);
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
  const check = options => updateAuditStatus({ root, validateCommit: () => {}, frozen: frozenFixTable(fixTable(fixed)), ...options });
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
  const fixText = fixTable("| AUD-001 | low | Example | open | Synthetic finding. |");
  const frozen = frozenFixTable(fixText);
  repo.write(fix, fixText);
  repo.write(wave, waveTable("| AUD-001 | Open | — | Synthetic finding. |", "| AUD-002 | Open | — | Synthetic finding. |"));
  repo.write(first, "// Synthetic original.\n");
  repo.write(second, "// Synthetic original.\n");
  repo.commit("synthetic base");
  const check = (write = false) => updateAuditStatus({ root: repo.root, write, frozen });
  assert.deepEqual(check(true).drift, []);
  repo.commit("synthetic initial generated register");
  // Regenerate the outputs for a row that would not validate, so the commit
  // under test differs from a valid one only in its provenance.
  const regenerate = () => updateAuditStatus({ root: repo.root, write: true, validateCommit: () => {}, frozen });
  const rows = (first, second) => repo.write(wave, waveTable(
    first ? "| AUD-001 | Fixed | self | Synthetic first repair. |" : "| AUD-001 | Open | — | Synthetic finding. |",
    second ? "| AUD-002 | Fixed | self | Synthetic second repair. |" : "| AUD-002 | Open | — | Synthetic finding. |"));
  const branchAt = (name, start) => repo.git("checkout", "--quiet", "-b", name, start);
  // Always a real two-parent merge commit; the first parent is the branch merged into.
  const merge = (branch, resolve) => {
    repo.git("merge", "--no-ff", "--no-commit", branch);
    resolve?.();
    const commit = repo.commit("synthetic merge of " + branch);
    assert.equal(repo.git("show", "-s", "--format=%P", commit).split(" ").length, 2);
    return commit;
  };
  return { ...repo, catalog, wave, first, second, check, regenerate, rows, branchAt, merge };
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

// The fork point, plus a trunk that moved on with an unrelated commit.
function forkedTrunk(repo) {
  const fork = repo.git("rev-parse", "HEAD");
  repo.write("unrelated.synthetic.md", "Synthetic unrelated trunk change.\n");
  return { fork, base: repo.commit("synthetic unrelated trunk change") };
}

test("audit self references validate after a squash, a rebase and two-parent merges of their row commits", t => {
  const repo = selfFixture(t);
  const { fork, base } = forkedTrunk(repo);
  repo.branchAt("rows", fork);
  repo.write(repo.first, "// Synthetic first repair.\n");
  repo.rows(true, false);
  assert.deepEqual(repo.check(true).drift, []);
  const one = repo.commit("synthetic first repair with its row");
  repo.write(repo.second, "// Synthetic second repair.\n");
  repo.rows(true, true);
  assert.deepEqual(repo.check(true).drift, []);
  const two = repo.commit("synthetic second repair with its row");
  const generated = repo.read(repo.catalog);
  const valid = () => {
    const { drift, result } = repo.check();
    assert.deepEqual(drift, []);
    assert.deepEqual(result.findings.map(f => [f.status, f.commit]), [["fixed", "self"], ["fixed", "self"]]);
    assert.equal(repo.read(repo.catalog), generated);
  };

  // The shape GitHub checks out for a pull request and leaves on the trunk
  // with "Create a merge commit": before this change every carried row failed.
  repo.branchAt("merged", base);
  repo.merge("rows");
  valid();
  repo.write("later.synthetic.md", "Synthetic later trunk change.\n");
  repo.commit("synthetic later trunk change");
  valid();

  repo.branchAt("squashed", base);
  repo.git("merge", "--squash", "rows");
  repo.commit("synthetic squash of the row branch");
  assert.equal(repo.git("show", "-s", "--format=%P", "HEAD"), base);
  valid();

  repo.branchAt("rebased", base);
  repo.git("cherry-pick", one, two);
  assert.equal(repo.git("rev-list", "--count", "--merges", base + "..HEAD"), "0");
  valid();

  // A long-lived branch: one row commit, a merge of the trunk into the
  // branch, a second row commit, then a two-parent merge into the trunk.
  repo.branchAt("long-lived", one);
  repo.merge(base);
  repo.git("cherry-pick", two);
  repo.branchAt("long-lived-trunk", base);
  repo.write("trunk.synthetic.md", "Synthetic further trunk change.\n");
  repo.commit("synthetic further trunk change");
  repo.merge("long-lived");
  valid();
});

test("audit self references carried by a merge still reject late, split, merge-written and already-present repairs", t => {
  const repo = selfFixture(t);
  const { fork, base } = forkedTrunk(repo);
  const rejected = /AUD-001 self reference has no change to a finding file/;

  // The repair first, its row in a later commit of the merged side.
  repo.branchAt("late", fork);
  repo.write(repo.first, "// Synthetic first repair.\n");
  repo.commit("synthetic repair without a row");
  repo.rows(true, false);
  repo.regenerate();
  repo.commit("synthetic row after the repair");
  repo.branchAt("late-trunk", base);
  repo.merge("late");
  assert.throws(() => repo.check(), rejected);

  // The row first, its repair in a later commit of the merged side.
  repo.branchAt("split", fork);
  repo.rows(true, false);
  repo.regenerate();
  repo.commit("synthetic row before the repair");
  repo.write(repo.first, "// Synthetic first repair.\n");
  repo.commit("synthetic repair after the row");
  repo.branchAt("split-trunk", base);
  repo.merge("split");
  assert.throws(() => repo.check(), rejected);

  // A merge commit that writes the row itself while no finding file changes.
  repo.branchAt("unrelated", fork);
  repo.write("branch.synthetic.md", "Synthetic unrelated branch change.\n");
  repo.commit("synthetic unrelated branch change");
  repo.branchAt("merge-written-trunk", base);
  repo.merge("unrelated", () => { repo.rows(true, false); repo.regenerate(); });
  assert.throws(() => repo.check(), rejected);

  // The trunk already has the repair without a row. Merging a branch that
  // makes the same repair together with a row must not cover the trunk's own.
  repo.branchAt("valid", fork);
  repo.write(repo.first, "// Synthetic first repair.\n");
  repo.rows(true, false);
  assert.deepEqual(repo.check(true).drift, []);
  repo.commit("synthetic first repair with its row");
  repo.branchAt("unrecorded-trunk", base);
  repo.write(repo.first, "// Synthetic first repair.\n");
  repo.commit("synthetic trunk repair without a row");
  repo.merge("valid");
  assert.throws(() => repo.check(), rejected);
  // The same branch merged onto a trunk without that repair is valid.
  repo.branchAt("clean-trunk", base);
  repo.merge("valid");
  assert.deepEqual(repo.check().drift, []);
});

// A wave table under any header, so that the column shape itself can vary.
const shaped = (header, ...rows) => ["## Prompt", "", header, header.replace(/[^|]+/g, " --- "), ...rows, ""].join("\n");

test("duplicate finding IDs are rejected wherever they appear", () => {
  const open = "| AUD-003 | Open | — | Local test. |";
  // A row naming one ID twice was once silently deduplicated.
  assert.throws(() => run(fixTable(fixed), waveTable("| AUD-003 / AUD-003 | Open | — | Local test. |")),
    /WAVE2-STATUS\.md:5: duplicate finding ID in one row \(AUD-003\)/);
  assert.throws(() => run(fixTable(fixed), waveTable(open, open)),
    /WAVE2-STATUS\.md:6: duplicate finding ID AUD-003 in one status section/);
  // A second table under one heading stays inside that section.
  const second = waveTable(open).split("\n").slice(2).join("\n");
  assert.throws(() => run(fixTable(fixed), waveTable(open) + "\n" + second),
    /WAVE2-STATUS\.md:9: duplicate finding ID AUD-003 in one status section/);
  // A row in a later section is history, which supersedes the earlier one.
  const later = run(fixTable(fixed), waveTable(open) + "\n" + waveTable("| AUD-003 | Fixed | def5678 | Local test. |"));
  assert.equal(later.findings[2].status, "fixed");

  const twice = fixTable(fixed, "| AUD-003 | low | Example | open | pending |", fixed);
  assert.throws(() => frozenFixTable(twice), /duplicate finding ID AUD-001 in the frozen status table/);
  assert.throws(() => run(twice), /FIX-STATUS\.md:7: duplicate finding ID AUD-001 in one status section/);
});

test("unknown disposition statuses are rejected, never recorded", () => {
  for (const status of ["", "—", "Done", "wontfix", "Fixed (mostly)", "Openly fixed", "Open — STOP F17"]) {
    const wave = waveTable("| AUD-003 | " + status + " | def5678 | Local test. |");
    assert.throws(() => run(fixTable(fixed), wave), /WAVE2-STATUS\.md:5: unknown disposition status/, status);
    const fix = fixTable(fixed, "| AUD-003 | low | Example | " + status + " | pushed abc1234 |");
    assert.throws(() => run(fix), /FIX-STATUS\.md:6: unknown disposition status/, status);
    assert.throws(() => frozenFixTable(fix), /unknown disposition status/, status);
  }
});

test("reordered or reshaped columns are rejected, never misread", () => {
  // Reading the last cell as the note missed this open residual.
  const moved = shaped("| ID | Status | Regression / remaining work | Commit |",
    "| AUD-003 | Fixed | The F16 boundary remains open. | def5678 |");
  assert.throws(() => run(fixTable(fixed), moved), /WAVE2-STATUS\.md:3: malformed or reordered status table columns/);
  for (const header of ["| ID | Commit | Status | Note |", "| ID | Status | Commit | Note | Status |",
    "| ID | Status | Commit |", "| ID | Status | Commit | Owner |"]) {
    assert.throws(() => run(fixTable(fixed), shaped(header)), /malformed or reordered status table columns/, header);
  }
  for (const header of ["| ID | Severity | Title | Note | Status |", "| ID | Status | Note |",
    "| ID | Severity | Title | Status | Note | Status |"]) {
    assert.throws(() => run(shaped(header)), /FIX-STATUS\.md:3: malformed or reordered status table columns/, header);
    assert.throws(() => frozenFixTable(shaped(header)), /malformed or reordered status table columns/, header);
  }
  for (const header of ["| ID | Status | Commit | Note |",
    "| ID | Status | Commit | Regression / remaining work (package test file) |"]) {
    const row = "| AUD-003 | Fixed | def5678 | Local test. |";
    assert.equal(run(fixTable(fixed), shaped(header, row)).findings[2].status, "fixed", header);
  }
});

test("broken table structure is rejected, never skipped", () => {
  const header = "| ID | Status | Commit | Note |";
  const separator = "| --- | --- | --- | --- |";
  const row = "| AUD-003 | Open | — | Local test. |";
  const wave = (...lines) => () => run(fixTable(fixed), ["## Prompt", "", ...lines, ""].join("\n"));
  assert.throws(wave(header, row), /without a matching separator row/);
  assert.throws(wave(header), /without a matching separator row/);
  assert.throws(wave(header, "| --- | --- | --- |", row), /without a matching separator row/);
  assert.throws(wave(header, separator, row, separator), /WAVE2-STATUS\.md:6: cannot map row/);
  assert.throws(wave(header, separator, "| AUD-003 | Open | — | Keeps a | b. |"), /expected 4 cells, found 5/);
  assert.throws(wave(header, separator, "| AUD-003 | Open | Local test. |"), /expected 4 cells, found 3/);

  // Each of these looks like a row, yet was once ignored.
  for (const loose of ["AUD-004 | Fixed | def5678 | No leading pipe.", "**AUD-004** | Open | — | Bold.",
    "AUD-004 / AUD-005 | Open | — | Two findings.", "> | AUD-004 | Open | — | Quoted. |"]) {
    assert.throws(wave(header, separator, row, loose), /WAVE2-STATUS\.md:6: audit row without a leading pipe/, loose);
  }
  for (const stray of ["| AUD-004 | Open |", "| aud-004 | Open |", "| AUD-0004 | Open |", "| AUD_4 | Open |"]) {
    assert.throws(wave(header, separator, row, "", stray), /WAVE2-STATUS\.md:7: audit row outside a status table/, stray);
  }
  assert.doesNotThrow(wave(header, separator, row, "", "AUD-003 stays open in prose.", "| Count |", "| --- |", "| 1 |"));
});

test("the frozen table holds only rows for single findings", () => {
  const head = "| ID | Severity | Title | Status | Note |\n| --- | --- | --- | --- | --- |\n";
  const row = "| AUD-003 | low | Example | open | pending |";
  const message = /each frozen table line needs exactly one finding ID/;
  assert.throws(() => frozenFixTable(fixTable(fixed) + head + row + "\n"), message);
  assert.throws(() => frozenFixTable(fixTable("| AUD-001 / AUD-002 | low | Example | open | pending |")), message);
  // A blank line cannot quietly drop rows from the pin.
  assert.throws(() => frozenFixTable(fixTable(fixed) + "\n" + row + "\n"), /audit row outside a status table/);
  assert.throws(() => frozenFixTable(fixTable("| AUD-001 | low | Example | fixed | — |")), /fixed row without a commit/);
  assert.equal(frozenFixTable(fixTable(fixed, row)).rows, 2);
});

test("commit references must be explicit and well formed", () => {
  for (const note of ["pushed ABC1234", "pushed abc123", "pushed abc1234x", "Pushed abc1234", "pushed -p",
    "pushed self", "pushed abc1234 remark"]) {
    const fix = fixTable(fixed, "| AUD-003 | low | Example | open | " + note + " |");
    assert.throws(() => run(fix), /FIX-STATUS\.md:6: invalid commit reference \(AUD-003\)/, note);
    assert.throws(() => frozenFixTable(fix), /invalid commit reference/, note);
  }
  for (const cell of ["", "-", "N/A", "HEAD", "--all", "-abc1234", "ABC1234", "abc123", "abc1234^", "Self"]) {
    const wave = waveTable("| AUD-003 | Open | " + cell + " | Local test. |");
    assert.throws(() => run(fixTable(fixed), wave), /WAVE2-STATUS\.md:5: invalid commit reference/, cell);
  }
  assert.equal(run(fixTable(fixed), waveTable("| AUD-003 | Open | — | Local test. |")).findings[2].commit, null);
});

test("commit validation never hands a flag, ref or revision to git", () => {
  const calls = [];
  const git = args => { calls.push(args); return "commit"; };
  for (const reference of ["-abc1234", "-p", "--batch-all-objects", "HEAD", "main", "abc1234^", "abc1234~1",
    "abc1234:path", "abc1234 --", " abc1234", "abc1234\n", "ABC1234", "abc123", "a".repeat(65),
    "Prompt: wave3-4", "self", "", undefined, null, 1234567, ["abc1234"]]) {
    assert.throws(() => validateAuditCommit("/synthetic", reference, git),
      /invalid audit commit reference/, String(reference));
  }
  assert.deepEqual(calls, []);
  for (const reference of ["abc1234", "a".repeat(64)]) validateAuditCommit("/synthetic", reference, git);
  assert.deepEqual(calls, [["cat-file", "-t", "abc1234"], ["cat-file", "-t", "a".repeat(64)]]);
});

test("commit validation fails closed when git exits non-zero", t => {
  const failing = () => { throw Object.assign(new Error("Command failed: git"), { status: 128 }); };
  assert.throws(() => validateAuditCommit("/synthetic", "abc1234", failing), /not available/);
  assert.throws(() => validateAuditCommit("/synthetic", "Prompt: wave3-42", failing), /Command failed/);
  // The same through the real default git, against a throwaway repository.
  const repo = createSyntheticRepo(t);
  const head = repo.commit("synthetic base");
  assert.doesNotThrow(() => validateAuditCommit(repo.root, head));
  assert.throws(() => validateAuditCommit(repo.root, "0".repeat(40)), /not available/);
  assert.throws(() => validateAuditCommit(repo.root, repo.git("rev-parse", "HEAD^{tree}")), /not available/);
});

const permutations = list => list.length < 2 ? [list]
  : list.flatMap((head, i) => permutations(list.toSpliced(i, 1)).map(tail => [head, ...tail]));

test("the open register is identical for every input order", () => {
  const catalog = [
    finding("AUD-001", { severity: "critical", moneyMoving: true }), finding("AUD-016", { severity: "high" }),
    finding("AUD-003", { severity: "high" }), finding("AUD-010"), finding("AUD-002"), finding("AUD-169"),
  ];
  const details = new Map(catalog.map(f => [f.id, { reason: "Synthetic reason." }]));
  const rendered = renderOpen({ findings: catalog, details });
  // Severity first, then owner, then ID.
  assert.deepEqual(rendered.match(/^\| AUD-\d{3}/gm).map(cell => cell.slice(2)),
    ["AUD-001", "AUD-003", "AUD-016", "AUD-169", "AUD-002", "AUD-010"]);
  const orders = permutations(catalog);
  assert.equal(orders.length, 720);
  for (const order of orders) assert.equal(renderOpen({ findings: order, details }), rendered);

  const wave = waveTable(waveFixed, "| AUD-003 | Partial | def5678 | Local fix only. |");
  assert.equal(renderOpen(deriveAuditStatus(findings.toReversed(), fixTable(fixed), wave)),
    renderOpen(run(fixTable(fixed), wave)));
});

test("rendering rejects what it cannot place in one order", () => {
  const details = new Map([["AUD-001", { reason: "Synthetic reason." }]]);
  assert.throws(() => renderOpen({ findings: [finding("AUD-001"), finding("AUD-001", { severity: "high" })], details }),
    /cannot render duplicate finding ID AUD-001/);
  // An unlisted severity once dropped its finding from the register.
  assert.throws(() => renderOpen({ findings: [finding("AUD-001", { severity: "urgent" })], details }),
    /cannot render unknown severity of AUD-001/);
});

test("a pipe inside a note stays in its own table cell", () => {
  const open = renderOpen(run(fixTable(fixed), waveTable("| AUD-003 | Open | — | Keeps a \\| b. |")));
  assert.ok(open.includes("\n| AUD-003 | open | — | [WAVE2-STATUS.md:5](WAVE2-STATUS.md#L5) | Open — Keeps a \\| b. |\n"));
  for (const [reason, escaped] of [["a | b", "a \\| b"], ["a \\\\| b", "a \\\\\\| b"], ["||", "\\|\\|"]]) {
    const text = renderOpen({ findings: [finding("AUD-001")], details: new Map([["AUD-001", { reason }]]) });
    assert.ok(text.includes("| — | " + escaped + " |\n"), reason);
  }
});

// Every path with its bytes and write time, so that any write shows.
const snapshot = root => readdirSync(root, { recursive: true }).sort().map(name => {
  const info = statSync(join(root, name));
  return [name, info.isFile() ? readFileSync(join(root, name), "hex") : "directory", info.mtimeMs];
});
// Old write times expose a rewrite without waiting for the clock.
const age = root => {
  for (const name of readdirSync(root, { recursive: true })) utimesSync(join(root, name), 0, 0);
};

test("check mode and rejected registers leave every file untouched", t => {
  const repo = selfFixture(t);
  repo.write(repo.first, "// Synthetic repair.\n");
  repo.rows(true, false);
  const unchanged = action => {
    age(repo.root);
    const before = snapshot(repo.root);
    action();
    assert.deepEqual(snapshot(repo.root), before);
  };
  // Both outputs are stale here, and check mode only reports that.
  unchanged(() => assert.equal(repo.check().drift.length, 2));
  rmSync(join(repo.root, "docs/audit/OPEN.md"));
  unchanged(() => assert.equal(repo.check().drift.length, 2));
  // Write mode derives everything before its first write.
  repo.write(repo.wave, waveTable("| AUD-001 | Maybe fixed | self | Synthetic repair. |"));
  unchanged(() => assert.throws(() => repo.check(true), /unknown disposition status/));
  unchanged(() => assert.throws(() => repo.check(), /unknown disposition status/));
});

// Owner decision G8 (8 Dec 2026): rows after the frozen first table may cite a merged PR.
const laterTable = (...rows) => "\n## Later\n\n" + fixTable(...rows).split("\n").slice(2).join("\n");

test("rows after the frozen table may cite a merged pull request", () => {
  const commits = [];
  const fixes = fixTable(fixed, "| AUD-003 | low | Example | documented only | boundary |") + laterTable(
    "| AUD-003 | low | Example | fixed | PR #12 |",
    "| AUD-004 | low | Example | fixed | PR #13; synthetic remark |",
    "| AUD-005 | low | Example | fixed | pushed abc5678 |",
    "| AUD-006 | low | Example | fixed | PR BLOOM#14 |",
    "| AUD-007 | low | Example | fixed | PR bark-recon#15 |");
  const wave = waveTable(waveFixed, "| AUD-004 | Partial | def5678 | Local fix only. |");
  const result = deriveAuditStatus(findings, fixes, wave, c => commits.push(c));
  assert.deepEqual(result.findings.slice(0, 7).map(f => [f.status, f.commit]), [
    ["fixed", "abc1234"], ["fixed", "def5678"], ["fixed", "PR #12"], ["fixed", "PR #13"], ["fixed", "abc5678"],
    ["fixed", "PR BLOOM#14"], ["fixed", "PR bark-recon#15"]]);
  // A later row supersedes both the frozen FIX table and WAVE2-STATUS.
  assert.equal(result.findings[3].statusSource, "docs/audit/FIX-STATUS.md:13");
  assert.deepEqual(commits, ["abc1234", "def5678", "PR #12", "PR #13", "abc5678", "PR BLOOM#14", "PR bark-recon#15"]);
  assert.doesNotMatch(renderOpen(result), /AUD-00[34567] \|/);
});

test("malformed pull request references fail closed", () => {
  const later = note => fixTable(fixed) + laterTable("| AUD-002 | low | Example | fixed | " + note + " |");
  for (const note of ["PR 12", "PR #0", "PR #012", "PR #12x", "pr #12", "#12", "PR#12", "PR #12, PR #13",
    "PR #12 synthetic", "pushed abc1234; PR #12", "merged in pull request 12", "PR #12345678", "PR BLOOM #12",
    "PR BLOOM#0", "BLOOM#12", "PR cffbarkman-oss/BLOOM#12"]) {
    assert.throws(() => run(later(note)), /malformed PR reference \(AUD-002\)/, note);
  }
  // Each reference names one known repository; an unknown one is rejected before any gh call.
  for (const note of ["PR AstraSol#12", "PR bloom#12", "PR Bark-recon#12; remark", "PR constructor#12", "PR toString#12"]) {
    assert.throws(() => run(later(note)), /unknown PR repository in PR \w[\w-]*#12 \(AUD-002\)/, note);
  }
  // An open row cannot carry a malformed reference either, and the frozen table takes none.
  assert.throws(() => run(fixTable(fixed) + laterTable("| AUD-002 | low | Example | open | see #12 |")), /malformed PR reference/);
  assert.throws(() => run(fixTable(fixed, "| AUD-002 | low | Example | fixed | PR #12 |")), /malformed PR reference/);
  assert.throws(() => run(later("synthetic merge")), /fixed row without a commit/);
  assert.throws(() => run(fixTable(fixed), waveTable("| AUD-002 | Partial | PR #12 | Local test. |")), /invalid commit reference/);
  // A row with a missing cell is rejected outright.
  assert.throws(() => run(fixTable(fixed) + laterTable("| AUD-002 | low | fixed | PR #12 |")),
    /FIX-STATUS\.md:11: malformed row \(AUD-002\); expected 5 cells, found 4/);
});

test("pull request references are checked with gh or reported as not verified offline", () => {
  const oid = "a".repeat(39) + "0";
  const calls = [];
  const checker = ({ pr = { number: 12, state: "MERGED", mergeCommit: { oid } }, offline = false, ancestor = true } = {}) => {
    const notices = [];
    const check = pullRequestChecker("/synthetic", {
      notices,
      gh: args => {
        calls.push(args.join(" "));
        if (offline) throw new Error("synthetic: gh auth login");
        if (args[0] === "repo") {
          assert.deepEqual(args, ["repo", "view", "cffbarkman-oss/bark-recon", "--json", "nameWithOwner"]);
          return "{}";
        }
        assert.deepEqual(args, ["pr", "view", "12", "--repo", "cffbarkman-oss/bark-recon", "--json", "number,state,mergeCommit"]);
        if (!pr) throw new Error("synthetic: no pull request");
        return JSON.stringify(pr);
      },
      git: args => {
        assert.deepEqual(args, ["merge-base", "--is-ancestor", oid, "HEAD"]);
        if (!ancestor) throw new Error("synthetic: not an ancestor");
        return "";
      },
    });
    return { check, notices };
  };
  const online = checker();
  online.check("PR #12");
  online.check("PR #12");
  assert.deepEqual(calls.filter(call => call.startsWith("repo")).length, 1);
  assert.deepEqual(online.notices, []);
  assert.throws(() => checker({ pr: { number: 12, state: "OPEN", mergeCommit: null } }).check("PR #12"), /not a merged pull request/);
  assert.throws(() => checker({ pr: { number: 12, state: "CLOSED", mergeCommit: { oid } } }).check("PR #12"), /not a merged pull request/);
  assert.throws(() => checker({ pr: { number: 13, state: "MERGED", mergeCommit: { oid } } }).check("PR #12"), /not a merged pull request/);
  assert.throws(() => checker({ pr: null }).check("PR #12"), /not a pull request of cffbarkman-oss\/bark-recon/);
  assert.throws(() => checker({ ancestor: false }).check("PR #12"), /not in this branch's history/);
  const offline = checker({ offline: true });
  offline.check("PR #12");
  assert.deepEqual(offline.notices, ["PR #12: PR reference not verified (offline)"]);
  assert.throws(() => offline.check("PR #12x"), /malformed PR reference/);
  assert.throws(() => offline.check("12"), /malformed PR reference/);
  assert.throws(() => offline.check("PR AstraSol#12"), /malformed PR reference/);

  // The repository comes from the reference, never from the checkout: after the
  // import a bare `PR #46` still means bark-recon's #46, and BLOOM's needs `PR BLOOM#46`.
  const pinned = [];
  const both = pullRequestChecker("/synthetic", {
    gh: args => {
      pinned.push(args.join(" "));
      if (args[0] === "repo") return "{}";
      return JSON.stringify({ number: 46, state: "MERGED", mergeCommit: { oid } });
    },
    git: () => "",
  });
  for (const reference of ["PR #46", "PR bark-recon#46", "PR BLOOM#46"]) both(reference);
  assert.deepEqual(pinned, [
    "repo view cffbarkman-oss/bark-recon --json nameWithOwner",
    "pr view 46 --repo cffbarkman-oss/bark-recon --json number,state,mergeCommit",
    "pr view 46 --repo cffbarkman-oss/bark-recon --json number,state,mergeCommit",
    "repo view cffbarkman-oss/BLOOM --json nameWithOwner",
    "pr view 46 --repo cffbarkman-oss/BLOOM --json number,state,mergeCommit",
  ]);
});

test("the frozen table rejects edits while later rows pass", () => {
  const root = mkdtempSync(join(tmpdir(), "audit-status.synthetic."));
  const path = name => join(root, "docs/audit", name);
  // No commit rows here, so the only reference reaches the default PR check (offline gh).
  const original = fixTable("| AUD-001 | low | Example | open | pending |", "| AUD-003 | low | Example | documented only | boundary |");
  const notices = [];
  const check = text => {
    writeFileSync(path("FIX-STATUS.md"), text);
    return updateAuditStatus({ root, write: true, frozen: frozenFixTable(original), notices, gh: () => { throw new Error("synthetic offline"); } });
  };
  try {
    mkdirSync(path(""), { recursive: true });
    writeFileSync(path("findings.json"), JSON.stringify(findings));
    writeFileSync(path("WAVE2-STATUS.md"), waveTable("| AUD-002 | Open | — | Local test. |"));
    assert.equal(frozenFixTable(original).rows, 2);
    assert.deepEqual(check(original).drift, []);
    const later = check(original + laterTable("| AUD-003 | low | Example | fixed | PR #12 |"));
    assert.equal(later.result.findings[2].commit, "PR #12");
    assert.deepEqual(notices, ["PR #12: PR reference not verified (offline)"]);
    for (const edited of [
      original.replace("| pending |", "| pending. |"),
      original.replace("documented only", "fixed"),
      original.replace("| AUD-003 | low | Example | documented only | boundary |\n", ""),
      original + "| AUD-004 | low | Example | open | appended |\n",
      original.replace("| AUD-001 | low | Example | open | pending |\n", "") + "| AUD-001 | low | Example | open | pending |\n",
      original.replace("| ID |", "|  ID |"),
    ]) assert.throws(() => check(edited), /frozen status table changed/);
    assert.throws(() => check("# Fix status\n"), /frozen status table is missing/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the repository's frozen commit rows stay unchanged", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const text = readFileSync(join(root, "docs/audit/FIX-STATUS.md"), "utf8");
  assert.equal(frozenFixTable(text).rows, 78);
  const commits = [];
  // The pinned default digest: no frozen option is passed here.
  const { drift, result } = updateAuditStatus({ root, validateCommit: commit => commits.push(commit) });
  assert.deepEqual(drift, []);
  // Later tables may add merged `PR #<n>` references; the frozen rows keep their commits.
  assert.ok(commits.length >= 59 && commits.every(commit => /^[0-9a-f]{7}$/.test(commit) || commit === "self" ||
    /^Prompt: /.test(commit) || /^PR (?:bark-recon|BLOOM)?#[1-9][0-9]{0,6}$/.test(commit)));
  assert.ok(["b5578b9", "6dcc2fe", "772e090"].every(commit => commits.includes(commit)));
  assert.ok(result.findings.length > 0);
  // Pin a frozen-table row directly: a later row may supersede AUD-128's derived status.
  const frozenLines = text.split(/\r?\n/);
  const frozenStart = frozenLines.findIndex(line => /^\|\s*ID\s*\|/.test(line.trim()));
  const frozenEnd = frozenLines.findIndex((line, index) => index > frozenStart && !line.trim().startsWith("|"));
  assert.ok(frozenLines.slice(frozenStart, frozenEnd).includes(
    "| AUD-128 | medium | Legacy Pump.fun TradeEvent layout is unreachable | fixed | pushed 2036cd0 |"));
  assert.throws(() => updateAuditStatus({ root, validateCommit: () => {}, frozen: { ...frozenFixTable(text), rows: 77 } }),
    /frozen status table changed/);
});
