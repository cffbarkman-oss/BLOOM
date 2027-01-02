import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

type Side = { [field: string]: unknown };
type ReportRow = { id: string; verdict: string; oracle: Side; implementation: Side };
type Entry = { finding: string; fromCount: number; toCount: number; resolvedBy: string; ruleRef: string };
type Cohort = {
  area: string; cohort: string; count: number; finding?: string; idsSha256: string; ids: string[];
  resolution?: Omit<Entry, "finding"> & { resolvedIds: string[] };
};
type Finding = { id: string; disagreementRows: number; [field: string]: unknown };
type Index = { total: number; agree: number; disagree: number; areas: { area: string; report: string }[]; triage: Cohort[] };
const indexPath = "docs/oracles/round4-diff-index.synthetic.json";
const findingsPath = "docs/audit/R4-FINDINGS.json";
const resolutionsPath = "docs/audit/R4-ORACLE-RESOLUTIONS.json";
const differ = resolve("scripts/oracle-diff-round4.mjs");
const evidence = resolve("docs/audit/r4-repros/check-reported-evidence.synthetic.mjs");
const cliSuite = resolve("scripts/oracle-diff-round4.synthetic.test.mjs");
const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");
const readJson = <T>(root: string, path: string): T => JSON.parse(readFileSync(join(root, path), "utf8")) as T;
// Without inherited repository variables (a Git hook sets them), so every Git command stays in the disposable one.
const childEnv = {
  ...process.env, GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_INDEX_FILE: undefined,
  BARK_FRONTIER_PROFILE: "test", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "synthetic", GIT_AUTHOR_EMAIL: "synthetic@example.invalid", GIT_AUTHOR_DATE: "2026-12-17T12:00:00Z",
  GIT_COMMITTER_NAME: "synthetic", GIT_COMMITTER_EMAIL: "synthetic@example.invalid", GIT_COMMITTER_DATE: "2026-12-17T12:00:00Z",
};

/**
 * The frozen finding rows (G8), each with its count and the sha256 of the complete row. The evidence check has its
 * own copy of the digests, so an edited row needs a change in both places. A fix changes neither.
 */
const frozenRows: Record<string, [count: number, sha256: string]> = {
  "R4-ORACLE-001": [40, "0f33175d87c7319e558b6b0960416970c9b21f4c085de6a6fdc30fa81c94c838"],
  "R4-ORACLE-002": [100, "c450c2a56e0c06e1ff66ff91a229a44309d93ab0e2e1d6da0969a4c333cc2d8c"],
  "R4-ORACLE-003": [21, "0798a2b7f8187ed6a2458df538218df468c8af16da2dcec06e4ad00949cf39e5"],
  "R4-ORACLE-004": [3, "7dd2aeb1f4d7c0bd91da8dddda3f90142699077c184ad26a8153d05e9d6e1859"],
  "R4-ORACLE-005": [14, "1a009086be0acf82d36a14807291bfe564d4beaa046d2bfb9ba279f7ecde0c11"],
  "R4-ORACLE-006": [29, "a73f7859b629b7dd16b97e31c04c76f14457a4ca206f47aba637c783db51c9b1"],
  "R4-ORACLE-007": [7, "1020926777d3a12a96e501f1b16c80c2cae53e028f1c91761358bfb1ebceeaab"],
  "R4-ORACLE-008": [41, "c7222d4a316cdc8564866d6ea7affa15598aff476c3b9ad0a6fadbfd0163cb27"],
  "R4-ORACLE-009": [2, "f4396cbef151fb462e99819d000a610403e738193456abf2efc3bdc03c9f7a0a"],
  "R4-ORACLE-010": [2, "50b1964b628a917eac062a02fc6f5301c8bf4f96b4fe60b6de57fdbb2d7dce53"],
};

/** Refuses a finding register whose oracle rows differ from the frozen ones in any way that a reader could see. */
function assertFrozenRows(text: string): void {
  const register = JSON.parse(text) as Finding[];
  assert.equal(text, JSON.stringify(register, null, 2) + "\n", "canonical rendering");
  const rows = register.filter(row => row.id.startsWith("R4-ORACLE-"));
  assert.deepEqual(Object.fromEntries(rows.map(row => [row.id, [row.disagreementRows, sha256(JSON.stringify(row))]])), frozenRows);
  assert.equal(rows.length, Object.keys(frozenRows).length, "one row per finding");
}

/**
 * What the implementation returns for a row that disagrees again. After a real fix, both sides of the row are
 * equal. So the verdict alone is no witness: the evidence check reads the values of findings 001 and 003.
 */
function disagreeing({ id, oracle }: ReportRow): Side {
  if (/^f2\.dbc\.synthetic\.\d+\.0\./.test(id)) return { ...oracle, sqrt: { $bigint: "0" } };
  if (/^f3\.[AB]\./.test(id)) return { ...oracle, idealRate: { unavailable: "synthetic witness" } };
  return { unavailable: "synthetic witness" };
}

/**
 * A disposable Git repository with the reports, the index and the finding rows in their frozen state: rows
 * that a recorded resolution in `source` already closed disagree again, and no entry is left. So these tests
 * start from the frozen counts whatever has been resolved since.
 */
class Repo {
  readonly root = mkdtempSync(join(tmpdir(), "round4-resolution-"));
  readonly frozen: Index;

  constructor(source = ".") {
    // Empty stand-ins for the per-area freshness checks, which have their own tests: a
    // hand-edited report copy would fail them before the cohort comparison is reached.
    mkdirSync(join(this.root, "scripts"));
    for (const name of ["oracle-diff", "oracle-diff-f1", "oracle-diff-f2", "oracle-diff-f3", "oracle-diff-f4", "oracle-diff-f5"]) {
      writeFileSync(join(this.root, "scripts", name + ".mjs"), "");
    }
    const current = readJson<Index>(source, indexPath);
    for (const path of [indexPath, findingsPath, ...current.areas.map(area => area.report)]) {
      mkdirSync(dirname(join(this.root, path)), { recursive: true });
      writeFileSync(join(this.root, path), readFileSync(join(source, path)));
    }
    for (const row of current.triage) this.#setVerdicts(row.area, row.resolution?.resolvedIds ?? [], "disagree");
    this.entries([]);
    this.git("init", "--quiet", "--initial-branch=main");
    this.passes([differ], "the frozen state regenerates");
    this.commit("ci(synthetic-base): the frozen state");
    this.frozen = readJson<Index>(this.root, indexPath);
  }

  git(...args: string[]): string {
    const run = spawnSync("git", args, { cwd: this.root, encoding: "utf8", env: childEnv });
    assert.equal(run.status, 0, "git " + args.join(" ") + ": " + run.stderr);
    return run.stdout.trim();
  }

  commit(subject: string): string {
    this.git("add", "--all");
    this.git("commit", "--quiet", "--allow-empty", "-m", subject);
    return this.git("rev-parse", "HEAD");
  }

  /** Checks out the tree of `commit` as a new commit on the frozen one, under another subject. */
  recommit(commit: string, subject: string): string {
    const copy = this.git("commit-tree", commit + "^{tree}", "-p", "main", "-m", subject);
    this.git("checkout", "--quiet", "--force", "--detach", copy);
    return copy;
  }

  /** Back to the frozen commit with a clean tree, on a new branch. */
  reset(branch: string): void {
    this.git("checkout", "--quiet", "--force", "-B", branch, "main");
  }

  row(finding: string, index: Index = this.frozen): Cohort {
    const row = index.triage.find(item => item.finding === finding);
    assert.ok(row, finding);
    return row;
  }

  /** Changes the named rows of one area report. */
  edit(area: string, ids: string[], change: (row: ReportRow) => void): void {
    const report = readJson<Index>(this.root, indexPath).areas.find(item => item.area === area)!.report;
    const rows = readJson<ReportRow[]>(this.root, report);
    for (const id of ids) {
      const row = rows.find(item => item.id === id);
      assert.ok(row, id);
      change(row);
    }
    writeFileSync(join(this.root, report), JSON.stringify(rows, null, 2) + "\n");
  }

  #setVerdicts(area: string, ids: string[], verdict: "agree" | "disagree"): void {
    this.edit(area, ids, row => {
      assert.notEqual(row.verdict, verdict, row.id);
      row.verdict = verdict;
      row.implementation = verdict === "agree" ? row.oracle : disagreeing(row);
    });
  }

  agree(area: string, ids: string[]): void { this.#setVerdicts(area, ids, "agree"); }
  disagree(area: string, ids: string[]): void { this.#setVerdicts(area, ids, "disagree"); }

  entries(entries: unknown[]): void {
    writeFileSync(join(this.root, resolutionsPath), JSON.stringify(entries, null, 2) + "\n");
  }

  run([script, ...args]: string[]) {
    return spawnSync(process.execPath, [script!, ...args], { cwd: this.root, encoding: "utf8", env: childEnv });
  }

  passes(command: string[], label: string): void {
    const run = this.run(command);
    assert.equal(run.status, 0, label + ": " + run.stderr);
  }

  refuses(command: string[], reason: RegExp, label: string): void {
    const run = this.run(command);
    assert.equal(run.status, 1, label);
    assert.match(run.stderr, reason, label);
  }
}

const entry = (finding: string, fromCount: number, toCount: number, resolvedBy = "synthetic-fix"): Entry =>
  ({ finding, fromCount, toCount, resolvedBy, ruleRef: "owner 2026-12-17 B4 A" });

test("round-four differential index is current and covers triage of every disagreement", () => {
  const run = spawnSync(process.execPath, ["scripts/oracle-diff-round4.mjs", "--check"], {
    encoding: "utf8", env: { ...process.env, BARK_FRONTIER_PROFILE: "test" },
  });
  assert.equal(run.status, 0, run.stderr);
  const index = JSON.parse(readFileSync("docs/oracles/round4-diff-index.synthetic.json", "utf8"));
  assert.deepEqual(index.areas.map((area: { area: string }) => area.area), ["rational", "F1", "F2", "F3", "F4", "F5"]);
  assert.equal(index.synthetic, true);
  assert.equal(index.qualification, false);
  assert.equal(index.disagree, index.triage.reduce((n: number, item: { count: number }) => n + item.count, 0));
  assert.equal(index.total, index.agree + index.disagree);
  // rev11-005: every cohort lists its sorted disagreeing ids, hashed as the script pins them,
  // and together the lists are exactly the disagreeing rows of the area reports.
  const disagreeing: string[] = [];
  for (const area of index.areas as { report: string }[]) {
    for (const row of JSON.parse(readFileSync(area.report, "utf8")) as ReportRow[]) {
      if (row.verdict === "disagree") disagreeing.push(row.id);
    }
  }
  const pinned: string[] = [];
  for (const item of index.triage as Cohort[]) {
    assert.equal(item.ids.length, item.count, item.cohort);
    assert.deepEqual(item.ids, [...item.ids].sort(), item.cohort);
    assert.equal(item.idsSha256, sha256(JSON.stringify(item.ids)), item.cohort);
    assert.ok(item.ids.every(id => id.startsWith(item.area.toLowerCase() + ".")), item.cohort);
    pinned.push(...item.ids);
  }
  assert.deepEqual(pinned.sort(), disagreeing.sort());
});

test("round-four differential index refuses a same-count change to a cohort's disagreeing ids", t => {
  const repo = new Repo();
  t.after(() => rmSync(repo.root, { recursive: true, force: true }));
  const cohort = repo.row("R4-ORACLE-001");
  assert.equal(cohort.count, 40);
  const report = "docs/oracles/f2-diffs.synthetic.json";
  const inCohort = (id: string): boolean => /^f2\.dbc\.synthetic\.\d+\.0\./.test(id);
  const setRefusal = /DBC synthetic terminal price boundary disagreeing id set differs from the reviewed set/;
  const mutations: [string, number, (copy: ReportRow[]) => void, RegExp][] = [
    ["swap one disagreeing id for an agreeing one in the cohort", cohort.count, copy => {
      const out = copy.find(row => row.id === cohort.ids[0])!;
      const into = copy.find(row => row.verdict === "agree" && inCohort(row.id))!;
      out.verdict = "agree";
      into.verdict = "disagree";
    }, setRefusal],
    ["rename one disagreeing id inside the cohort pattern", cohort.count, copy => {
      copy.find(row => row.id === cohort.ids[0])!.id += "-renamed";
    }, setRefusal],
    ["drop one disagreement: the count check still refuses first", cohort.count - 1, copy => {
      copy.find(row => row.id === cohort.ids[0])!.verdict = "agree";
    }, /DBC synthetic terminal price boundary count changed; review before recording a new disposition/],
  ];
  repo.passes([differ, "--check"], "control");
  const before = readFileSync(join(repo.root, indexPath), "utf8");
  const frozenReport = readFileSync(join(repo.root, report), "utf8");
  for (const [label, expectedCount, mutate, refusal] of mutations) {
    const copy = JSON.parse(frozenReport) as ReportRow[];
    mutate(copy);
    const changed = copy.filter(row => row.verdict === "disagree" && inCohort(row.id)).map(row => row.id).sort();
    assert.notDeepEqual(changed, cohort.ids, label);
    assert.equal(changed.length, expectedCount, label);
    writeFileSync(join(repo.root, report), JSON.stringify(copy));
    for (const args of [["--check"], []]) {
      repo.refuses([differ, ...args], refusal, label);
      assert.equal(readFileSync(join(repo.root, indexPath), "utf8"), before, label);
    }
  }
});

test("round-four differential index refuses explicit non-test profiles", () => {
  for (const profile of ["devnet", "localnet", "mainnet", "production", "unknown"]) {
    const run = spawnSync(process.execPath, ["scripts/oracle-diff-round4.mjs", "--check"], {
      encoding: "utf8", env: { ...process.env, BARK_FRONTIER_PROFILE: profile },
    });
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /require the synthetic test profile/);
  }
});

test("round-four open finding register matches recorded synthetic report evidence", () => {
  const run = spawnSync(process.execPath, ["docs/audit/r4-repros/check-reported-evidence.synthetic.mjs", "--check"], {
    encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr);
  const findings = JSON.parse(readFileSync("docs/audit/R4-FINDINGS.json", "utf8"));
  const resolutions = JSON.parse(readFileSync("docs/audit/R4-RESOLUTIONS-SOL.json", "utf8"));
  assert.equal(new Set(findings.map((item: { id: string }) => item.id)).size, findings.length);
  const oracleIds = ["R3-G2-002", "R3-G3-004", "R3-G4-002", "R3-G5-002", "R3-G7a-003"];
  const reviewIds = ["R3-G7a-001", "R3-G7a-002", "R3-G7a-004", "R3-G11-009"];
  const g7bIds = ["R3-G7b-001", "R3-G7b-002", "R3-G7b-003", "R3-G7b-004", "R3-G7b-005", "R3-G7b-006", "R3-G8-003"];
  const g8Ids = ["R3-G3-002", "R3-G5-004", "R3-G8-001", "R3-G8-002"];
  const g9Ids = ["R3-G9-002", "R3-G9-005"];
  assert.deepEqual(resolutions.map((item: { id: string }) => item.id), [...oracleIds, ...reviewIds, ...g7bIds, ...g8Ids, ...g9Ids]);
  assert.ok(resolutions.every((item: { status: string }) => item.status === "open"));
  assert.ok(resolutions.slice(0, oracleIds.length).every((item: { synthetic: boolean }) => item.synthetic === true));
  for (const item of resolutions.slice(oracleIds.length, oracleIds.length + reviewIds.length)) {
    assert.equal(item.synthetic, false);
    assert.equal(item.verdict, "pass-with-conditions (model review)");
    assert.equal(item.commit, "self");
    assert.ok(item.evidence.startsWith("docs/audit/R4-REVIEW-G7a-r4.md#"));
  }
  const g7bVerdicts = [
    "pass-with-conditions (model review)",
    "not reviewable: native all-prefix rights and custody evidence",
    "pass-with-conditions (model review)",
    "not reviewable: durable relay, selected store and independent native recovery evidence",
    "pass-with-conditions (model review)",
    "not reviewable: abnormal-exit infrastructure retention and cleanup evidence",
    "pass-with-conditions (model review)",
  ];
  const g8Start = oracleIds.length + reviewIds.length + g7bIds.length;
  for (const [i, item] of resolutions.slice(oracleIds.length + reviewIds.length, g8Start).entries()) {
    assert.equal(item.synthetic, true);
    assert.equal(item.verdict, g7bVerdicts[i]);
    assert.equal(item.commit, "self");
    assert.ok(item.evidence.startsWith("docs/audit/R4-REVIEW-G7b-r4.md#"));
  }
  const g8Verdicts = [
    "pass-with-conditions (model review)",
    "pass-with-conditions (model review)",
    "pass-with-conditions (model review)",
    "not reviewable: shared durable wallet authorization and recovery evidence",
  ];
  const g9Start = g8Start + g8Ids.length;
  for (const [i, item] of resolutions.slice(g8Start, g9Start).entries()) {
    assert.equal(item.synthetic, true);
    assert.equal(item.verdict, g8Verdicts[i]);
    assert.equal(item.commit, "self");
    assert.ok(item.evidence.startsWith("docs/audit/R4-REVIEW-G8-r4.md#"));
  }
  for (const item of resolutions.slice(g9Start)) {
    assert.equal(item.synthetic, true);
    assert.equal(item.verdict, "fail");
    assert.equal(item.commit, "self");
    assert.ok(item.evidence.startsWith("docs/audit/R4-REVIEW-G9-r4.md#"));
  }
  const reviewFindings = findings.filter((item: { id: string }) => !item.id.startsWith("R4-ORACLE-"));
  assert.deepEqual(reviewFindings.map((item: { id: string }) => item.id), [
    "R4-G7a-r4-001", "R4-G7b-r4-001", "R4-G7b-r4-002", "R4-G7b-r4-003",
    "R4-G8-r4-001", "R4-G8-r4-002", "R4-G8-r4-003",
    "R4-G9-r4-001", "R4-G9-r4-002", "R4-G9-r4-003",
  ]);
  for (const item of reviewFindings) {
    assert.equal(item.status, "open");
    assert.equal(item.owner, "astra");
    assert.equal(item.commit, "self");
    const outputContract = ["R4-G9-r4-001", "R4-G9-r4-003"].includes(item.id);
    assert.equal(item.kind, item.id === "R4-G7b-r4-001" ? "design-gap" : outputContract ? "output-contract" : "coverage-gap");
    assert.ok(item.reproduction.endsWith(".md"));
  }
});

test("round-four checks accept a changed cohort only through its exact, self-citing resolution entry", async t => {
  const recorded = new Repo();
  t.after(() => rmSync(recorded.root, { recursive: true, force: true }));
  // The state after every finding is fixed: both sides of each row are equal and every witness is still there.
  const cohorts = recorded.frozen.triage.filter(row => row.finding !== undefined);
  assert.equal(cohorts.length, 10);
  recorded.reset("all-fixed");
  for (const row of cohorts) recorded.agree(row.area, row.ids);
  recorded.entries(cohorts.map(row => entry(row.finding!, row.count, 0)));
  recorded.passes([differ], "regenerate the index");
  recorded.commit("fix(review-synthetic-fix): resolve every finding");
  for (const command of [[differ, "--check"], [evidence, "--check"]]) recorded.passes(command, "every finding resolved");

  // These tests must hold on the pull requests that resolve the findings, so they also start from that state.
  for (const [start, source] of [["the recorded reports", "."], ["reports with every finding resolved", recorded.root]] as const) {
    await t.test("starting from " + start, t => {
      const repo = new Repo(source);
      t.after(() => rmSync(repo.root, { recursive: true, force: true }));
      assert.deepEqual(repo.frozen, recorded.frozen);
      repo.passes([evidence, "--check"], "the frozen state");
      const findings = readFileSync(join(repo.root, findingsPath), "utf8");
      // One cohort loses two rows and the others lose all or most, like the fixes behind the owner rule.
      for (const [finding, keep] of [["R4-ORACLE-006", 27], ["R4-ORACLE-001", 0], ["R4-ORACLE-003", 1]] as const) {
        const cohort = repo.row(finding);
        const resolved = cohort.ids.slice(keep);
        repo.reset("fix-" + finding);
        repo.agree(cohort.area, resolved);
        repo.entries([entry(finding, cohort.count, keep)]);
        repo.passes([differ], "regenerate the index");
        repo.commit("fix(review-synthetic-fix): resolve rows of one cohort");
        for (const args of [["--check"], [finding]]) repo.passes([evidence, ...args], finding);
        repo.passes([differ, "--check"], finding);

        const index = readJson<Index>(repo.root, indexPath);
        const live = repo.row(finding, index);
        assert.equal(live.count, keep);
        assert.deepEqual(live.ids, cohort.ids.slice(0, keep));
        assert.equal(live.idsSha256, sha256(JSON.stringify(live.ids)));
        assert.deepEqual(live.resolution, {
          fromCount: cohort.count, toCount: keep, resolvedBy: "synthetic-fix", ruleRef: "owner 2026-12-17 B4 A", resolvedIds: resolved,
        });
        assert.equal(index.disagree, repo.frozen.disagree - resolved.length);
        // Every other cohort keeps its bytes, and the frozen finding rows are untouched.
        assert.deepEqual(index.triage.filter(row => row.finding !== finding), repo.frozen.triage.filter(row => row.finding !== finding));
        assert.equal(readFileSync(join(repo.root, findingsPath), "utf8"), findings);

        // The entry still counts once the pull request is merged under a subject that names no item.
        repo.git("checkout", "--quiet", "main");
        repo.git("checkout", "--quiet", "-B", "trunk-" + finding);
        repo.git("merge", "--quiet", "--no-ff", "-m", "Merge pull request from synthetic", "fix-" + finding);
        repo.passes([differ, "--check"], finding + " after the merge");
        repo.passes([evidence, "--check"], finding + " after the merge");
        repo.git("checkout", "--quiet", "main");
      }
    });
  }
});

test("round-four resolution entry is replaced by a later fix and removed by a revert", t => {
  const repo = new Repo();
  t.after(() => rmSync(repo.root, { recursive: true, force: true }));
  const finding = "R4-ORACLE-006";
  const cohort = repo.row(finding);
  const frozenIndex = readFileSync(join(repo.root, indexPath), "utf8");
  repo.reset("fix");
  for (const [keep, item] of [[28, "synthetic-fix"], [26, "synthetic-later"]] as const) {
    repo.agree(cohort.area, cohort.ids.slice(keep, keep === 28 ? undefined : 28));
    repo.entries([entry(finding, 29, keep, item)]);
    repo.passes([differ], "regenerate the index");
    repo.commit("fix(review-" + item + "): resolve more rows");
    for (const command of [[differ, "--check"], [evidence, "--check"]]) repo.passes(command, item);
    // The resolved rows are counted from the frozen set, not from the previous fix.
    assert.deepEqual(repo.row(finding, readJson<Index>(repo.root, indexPath)).resolution?.resolvedIds, cohort.ids.slice(keep));
  }
  repo.disagree(cohort.area, cohort.ids.slice(26));
  repo.refuses([differ], /R4-ORACLE-006 has a resolution entry, but its count is still the frozen 29/, "a revert that keeps the entry");
  repo.entries([]);
  repo.passes([differ], "regenerate the index");
  assert.equal(readFileSync(join(repo.root, indexPath), "utf8"), frozenIndex);
  repo.passes([evidence, "--check"], "the frozen state again");
});

test("round-four checks refuse every other count, entry or frozen-row change", async t => {
  const repo = new Repo();
  t.after(() => rmSync(repo.root, { recursive: true, force: true }));
  const finding = "R4-ORACLE-006";
  const cohort = repo.row(finding);
  assert.equal(cohort.count, 29);
  // One row of the cohort is resolved, so 28 rows still disagree.
  repo.reset("fix");
  repo.agree(cohort.area, cohort.ids.slice(28));
  repo.entries([entry(finding, 29, 28)]);
  repo.passes([differ], "regenerate the index");
  const fix = repo.commit("fix(review-synthetic-fix): resolve one row");
  repo.passes([differ, "--check"], "control");
  repo.passes([evidence, "--check"], "control");

  const changed = /Table D complete retry comparison contract count changed; review before recording a new disposition/;
  await t.test("a changed count without exactly one matching entry", () => {
    for (const [label, entries, reason] of [
      ["no entry", [], changed],
      ["toCount one too low", [entry(finding, 29, 27)], changed],
      ["fromCount one too high", [entry(finding, 30, 28)], changed],
      ["fromCount one too low", [entry(finding, 29 - 1, 27)], changed],
      ["the right counts on another finding", [entry("R4-ORACLE-005", 29, 28)], /R4-ORACLE-005 has a resolution entry, but its count is still the frozen 14/],
      ["the same entry twice", [entry(finding, 29, 28), entry(finding, 29, 28)], /R4-ORACLE-006 has 2 resolution entries/],
      ["a second entry chained on the first", [entry(finding, 29, 28), entry(finding, 28, 27)], /R4-ORACLE-006 has 2 resolution entries/],
      ["an extra entry for an unchanged cohort", [entry(finding, 29, 28), entry("R4-ORACLE-004", 3, 2)],
        /R4-ORACLE-004 has a resolution entry, but its count is still the frozen 3/],
      ["an extra entry for an unknown finding", [entry(finding, 29, 28), entry("R4-ORACLE-011", 2, 1)], /names no round-four finding cohort: "R4-ORACLE-011"/],
    ] as [string, Entry[], RegExp][]) {
      repo.entries(entries);
      for (const command of [[differ, "--check"], [evidence, "--check"]]) repo.refuses(command, reason, label);
    }
    // Writing is no way around the rule: without the entry the index is not regenerated either.
    rmSync(join(repo.root, resolutionsPath));
    const index = readFileSync(join(repo.root, indexPath), "utf8");
    for (const command of [[differ, "--check"], [differ], [evidence, "--check"]]) repo.refuses(command, changed, "no resolutions file");
    assert.equal(readFileSync(join(repo.root, indexPath), "utf8"), index);
  });

  await t.test("a frozen row edited to fit, alone or with an entry", () => {
    repo.reset("frozen-row");
    const findings = readFileSync(join(repo.root, findingsPath), "utf8");
    const edit = (count: number): void => {
      const edited = findings.replace('"disagreementRows": 29', '"disagreementRows": ' + count);
      assert.notEqual(edited, findings);
      writeFileSync(join(repo.root, findingsPath), edited);
    };
    for (const count of [28, 30]) {
      edit(count);
      repo.refuses([evidence, "--check"], /R4-ORACLE-006 frozen row count/, "the row alone");
    }
    repo.entries([entry(finding, 30, 29)]);
    repo.refuses([evidence, "--check"], /R4-ORACLE-006 has a resolution entry, but its count is still the frozen 29/, "with an entry from the edited row");
    repo.git("checkout", "--quiet", "--force", "fix");
    for (const count of [28, 30]) {
      edit(count);
      repo.refuses([evidence, "--check"], /R4-ORACLE-006 frozen row count/, "the row of a resolved cohort");
    }
  });

  await t.test("any other edit to a frozen row", () => {
    repo.git("checkout", "--quiet", "--force", "main");
    const findings = readFileSync(join(repo.root, findingsPath), "utf8");
    assertFrozenRows(findings);
    const pinned = /R4-ORACLE-006 differs from its frozen row in docs\/audit\/R4-FINDINGS\.json/;
    const rewrite = (change: (row: Finding) => Finding): string =>
      JSON.stringify((JSON.parse(findings) as Finding[]).map(row => row.id === finding ? change(row) : row), null, 2) + "\n";
    const status = '"status": "open"';
    const own = findings.indexOf(status, findings.indexOf('"id": "' + finding + '"'));
    const edits: [string, string, RegExp][] = [
      ["status fixed", rewrite(row => ({ ...row, status: "fixed" })), pinned],
      ["a lower severity", rewrite(row => ({ ...row, severity: "low" })), pinned],
      ["another follow-up text", rewrite(row => ({ ...row, requiredFollowup: "None." })), pinned],
      ["one file less", rewrite(row => ({ ...row, files: (row["files"] as string[]).slice(1) })), pinned],
      ["a field added", rewrite(row => ({ ...row, resolvedBy: "synthetic-fix" })), pinned],
      ["a field removed", rewrite(({ design: _design, ...row }) => row), pinned],
      ["another field order", rewrite(({ id, ...row }) => ({ ...row, id })), pinned],
      // JSON.parse returns the frozen value here, but a reader sees the first one.
      ["a second status before the frozen one", findings.slice(0, own) + '"status": "fixed",\n    ' + findings.slice(own), /R4-FINDINGS\.json must stay rendered/],
    ];
    for (const [start, branch] of [["frozen", "main"], ["resolved", "fix"]] as const) {
      repo.git("checkout", "--quiet", "--force", branch);
      // The resolved cohort needs no second pass over every edit: the pin does not depend on the entry.
      for (const [label, text, reason] of start === "frozen" ? edits : edits.slice(0, 1)) {
        assert.throws(() => assertFrozenRows(text), assert.AssertionError, label);
        writeFileSync(join(repo.root, findingsPath), text);
        repo.refuses([evidence, "--check"], reason, start + ": " + label);
      }
      // A run for another finding compares all frozen rows too.
      writeFileSync(join(repo.root, findingsPath), edits[0]![1]);
      repo.refuses([evidence, "R4-ORACLE-003"], pinned, start + ": status fixed, seen from another finding");
      writeFileSync(join(repo.root, findingsPath), findings);
      repo.passes([evidence, "--check"], start + ": the row restored");
    }
    repo.git("checkout", "--quiet", "--force", "main");
  });

  await t.test("disagreeing ids other than the reviewed ones the entry accounts for", () => {
    const rows = readJson<ReportRow[]>(".", "docs/oracles/f3-diffs.synthetic.json");
    const agreeing = rows.find(row => row.id.startsWith("f3.d.") && row.verdict === "agree" && !cohort.ids.includes(row.id))!.id;
    repo.reset("outside");
    repo.agree(cohort.area, cohort.ids.slice(27));
    repo.disagree(cohort.area, [agreeing]);
    repo.entries([entry(finding, 29, 28)]);
    repo.refuses([differ], /has a disagreeing id outside the reviewed set/, "two rows resolved and a new one disagrees");
    // The index is where the reviewed ids are read from, so listing the new id there must not help.
    const index = readJson<Index>(repo.root, indexPath);
    repo.row(finding, index).ids.push(agreeing);
    writeFileSync(join(repo.root, indexPath), JSON.stringify(index, null, 2) + "\n");
    repo.refuses([differ], /reviewed id set is not in docs\/oracles\/round4-diff-index\.synthetic\.json/, "an index that lists the new id");

    // After the fix: another row is resolved and the first one disagrees again, at the same count.
    repo.git("checkout", "--quiet", "--force", "fix");
    repo.agree(cohort.area, cohort.ids.slice(0, 1));
    repo.disagree(cohort.area, cohort.ids.slice(28));
    repo.passes([differ], "regenerate the index");
    repo.commit("fix(review-synthetic-later): swap one row at the same count");
    const swapped = /R4-ORACLE-006 resolution entry was added by commit [0-9a-f]{40}, but the present disagreeing ids came from another pull request, in commit [0-9a-f]{40} that names synthetic-later;/;
    for (const command of [[differ, "--check"], [evidence, "--check"]]) repo.refuses(command, swapped, "a later same-count swap");
    repo.git("checkout", "--quiet", "main");
  });

  await t.test("a committed index that the area reports do not bear out", () => {
    const both = (reason: RegExp, label: string): void => {
      for (const command of [[differ, "--check"], [evidence, "--check"]]) repo.refuses(command, reason, label);
    };
    repo.git("checkout", "--quiet", "--force", "--detach", fix);
    // The entry and the index still say 28, but all 29 reviewed rows disagree in the report.
    repo.disagree(cohort.area, cohort.ids.slice(28));
    both(/R4-ORACLE-006 has a resolution entry, but its count is still the frozen 29/, "the resolved row disagrees again");
    // The count is right again, but the index and the reports name different rows.
    repo.agree(cohort.area, cohort.ids.slice(0, 1));
    both(/round-four index (?:is )?(?:stale|differs)/, "another row is resolved");
    // Without an entry, a frozen index does not hide a changed cohort either.
    repo.reset("stale-index");
    repo.agree(cohort.area, cohort.ids.slice(28));
    both(changed, "a frozen index");
    repo.git("checkout", "--quiet", "--force", "main");
  });

  await t.test("a reviewed row that is deleted or renamed instead of resolved", () => {
    const dbc = repo.row("R4-ORACLE-001");
    const report = join(repo.root, repo.frozen.areas.find(area => area.area === dbc.area)!.report);
    const gone = /DBC synthetic terminal price boundary reviewed row is gone from the F2 report \(f2\.dbc\.synthetic\./;
    for (const [label, keep, change] of [
      ["every row deleted", 0, rows => rows.filter(row => !dbc.ids.includes(row.id))],
      ["one row deleted", 39, rows => rows.filter(row => row.id !== dbc.ids[39])],
      ["one row renamed", 39, rows => rows.map(row => row.id === dbc.ids[39] ? { ...row, id: row.id + "-renamed", verdict: "agree" } : row)],
    ] as [string, number, (rows: ReportRow[]) => ReportRow[]][]) {
      repo.reset("gone");
      writeFileSync(report, JSON.stringify(change(JSON.parse(readFileSync(report, "utf8")) as ReportRow[]), null, 2) + "\n");
      repo.entries([entry("R4-ORACLE-001", 40, keep)]);
      for (const command of [[differ], [differ, "--check"], [evidence, "--check"]]) repo.refuses(command, gone, label);
    }
    repo.git("checkout", "--quiet", "--force", "main");
  });

  await t.test("a change to a cohort that has no finding", () => {
    repo.reset("ambiguity");
    const ambiguous = repo.frozen.triage.find(row => row.cohort === "Unavailable versus unknown scalar status")!;
    repo.agree(ambiguous.area, ambiguous.ids.slice(2));
    repo.refuses([differ], /Unavailable versus unknown scalar status count changed/, "no entry can name it");
  });
});

test("round-four evidence check requires a witness from each live row of a cohort", async t => {
  const repo = new Repo();
  t.after(() => rmSync(repo.root, { recursive: true, force: true }));
  const price = repo.row("R4-ORACLE-001");
  const parity = repo.row("R4-ORACLE-002");
  const waterfall = repo.row("R4-ORACLE-003");
  const inverse = repo.frozen.triage.find(row => row.cohort === "Pure inverse at zero")!;
  assert.deepEqual([price.count, parity.count, waterfall.count, inverse.count], [40, 100, 21, 1]);

  // Finding 002 goes from 100 rows to 99, and one of those 99 now returns a wrong sqrt, just like the rows of finding
  // 001. A row outside finding 003 also reports an unavailable ideal rate. Neither belongs to the other cohort.
  repo.reset("neighbours");
  repo.agree(parity.area, parity.ids.slice(99));
  repo.edit(parity.area, parity.ids.slice(0, 1), row => { row.implementation = { ...row.oracle, sqrt: { $bigint: "1" } }; });
  repo.edit(inverse.area, inverse.ids, row => { row.implementation = { idealRate: { unavailable: "synthetic witness" } }; });
  repo.entries([entry("R4-ORACLE-002", 100, 99)]);
  repo.passes([differ], "regenerate the index");
  repo.commit("fix(review-synthetic-fix): represent one fee-bearing row");
  repo.passes([differ, "--check"], "the index does not read the values");
  for (const selected of ["--check", "R4-ORACLE-001", "R4-ORACLE-002", "R4-ORACLE-003"]) {
    await t.test("rows outside the cohort are not counted: " + selected, () => repo.passes([evidence, selected], selected));
  }

  // So they do not make up for a row that lost its witness either. The verdicts and the index stay the same.
  const [first, last] = [price.ids[0]!, price.ids[39]!];
  const noSqrt = /R4-ORACLE-001 live row has no sqrt witness on both sides: /;
  const noRate = /R4-ORACLE-003 live row does not show the ideal rate as unavailable: /;
  for (const [label, { area }, id, change, reason] of [
    ["no implementation sqrt", price, first, row => { delete row.implementation["sqrt"]; }, noSqrt],
    ["no implementation sqrt in the last row", price, last, row => { delete row.implementation["sqrt"]; }, noSqrt],
    ["no oracle sqrt", price, first, row => { delete row.oracle["sqrt"]; }, noSqrt],
    ["a sqrt that is no whole number", price, first, row => { row.implementation["sqrt"] = { $bigint: "1.5" }; }, noSqrt],
    ["a padded copy of the oracle sqrt", price, first, row => {
      row.implementation["sqrt"] = { $bigint: "0" + (row.oracle["sqrt"] as { $bigint: string }).$bigint };
    }, noSqrt],
    ["the same sqrt on both sides", price, first, row => { row.implementation["sqrt"] = row.oracle["sqrt"]; },
      /R4-ORACLE-001 live row has equal sqrt values: /],
    ["no ideal rate", waterfall, waterfall.ids[0]!, row => { delete row.implementation["idealRate"]; }, noRate],
    ["no oracle ideal rate", waterfall, waterfall.ids[20]!, row => { delete row.oracle["idealRate"]; },
      /R4-ORACLE-003 live row has no oracle ideal rate: /],
  ] as [string, Cohort, string, (row: ReportRow) => void, RegExp][]) {
    await t.test("rows outside the cohort do not replace a witness: " + label, () => {
      repo.git("checkout", "--quiet", "--force", "neighbours");
      repo.edit(area, [id], change);
      // The message names the one row that is wrong.
      repo.refuses([evidence, "--check"], new RegExp(reason.source + id.replaceAll(".", "\\.") + "\\n"), label);
    });
  }
});

test("round-four CLI suite stays green after rows are resolved", t => {
  const repo = new Repo();
  t.after(() => rmSync(repo.root, { recursive: true, force: true }));
  // The suite finds the repository through its own path, so it must run as a copy. The script uses the current directory.
  const copy = join(repo.root, "scripts", basename(cliSuite));
  copyFileSync(cliSuite, copy);
  symlinkSync(differ, join(repo.root, "scripts", basename(differ)));
  repo.commit("ci(synthetic-base): the CLI suite");
  const suite = (...args: string[]) => spawnSync(process.execPath, ["--test", "--test-reporter=tap", ...args, copy], {
    cwd: repo.root, encoding: "utf8", env: { ...childEnv, NODE_TEST_CONTEXT: undefined },
  });
  const totals = (resolved: number): string => {
    const { total, agree, disagree } = repo.frozen;
    return "round-four synthetic report rows: " + total + ", " + (agree + resolved) + " agree, " + (disagree - resolved) + " disagree\n";
  };
  const green = (label: string): void => {
    const run = suite();
    assert.equal(run.status, 0, label + ": " + run.stdout);
    assert.match(run.stdout, /^# pass [1-9][0-9]*\n# fail 0\n# cancelled 0\n# skipped 0$/m, label);
  };
  // States that must stay red: only the test that reads the real files runs.
  const red = (reason: RegExp, label: string): void => {
    const run = suite("--test-name-pattern=repeats the real summary");
    assert.equal(run.status, 1, label);
    assert.match(run.stdout, reason, label);
  };

  // One row of finding 006 comes first. A second pull request resolves all 40 rows of finding 001.
  const [retry, price] = [repo.row("R4-ORACLE-006"), repo.row("R4-ORACLE-001")];
  const entries = [entry("R4-ORACLE-006", 29, 28), entry("R4-ORACLE-001", 40, 0, "Synthetic.later")];
  repo.reset("fix");
  repo.agree(retry.area, retry.ids.slice(28));
  repo.entries(entries.slice(0, 1));
  repo.passes([differ], "regenerate the index");
  // The suite commits its own copies, and that must not hide an entry which no real commit holds yet.
  red(/R4-ORACLE-006 resolution entry is not committed yet/, "an uncommitted entry");
  repo.commit("fix(review-synthetic-fix): resolve one row");
  assert.equal(repo.run([differ, "--check"]).stdout, totals(1));
  green("one row resolved");

  repo.agree(price.area, price.ids);
  repo.entries(entries);
  repo.passes([differ], "regenerate the index");
  repo.commit("ci(Synthetic.later): resolve a whole cohort");
  assert.equal(repo.run([differ, "--check"]).stdout, totals(41));
  green("two entries from two queue items");

  repo.entries(entries.slice(1));
  red(/Table D complete retry comparison contract count changed.*no resolution entry/, "a change without its entry");
});

test("round-four checks refuse a resolution entry that its own pull request did not add", t => {
  const repo = new Repo();
  t.after(() => rmSync(repo.root, { recursive: true, force: true }));
  const finding = "R4-ORACLE-006";
  const cohort = repo.row(finding);
  const both = (reason: RegExp | null, label: string): void => {
    for (const command of [[differ, "--check"], [evidence, "--check"]]) {
      if (reason) repo.refuses(command, reason, label); else repo.passes(command, label);
    }
  };

  repo.reset("fix");
  repo.agree(cohort.area, cohort.ids.slice(28));
  repo.entries([entry(finding, 29, 28)]);
  repo.passes([differ], "regenerate the index");
  both(/R4-ORACLE-006 resolution entry is not committed/, "no commit adds the entry yet");
  const fix = repo.commit("fix(review-synthetic-fix): resolve one row");

  // Both checks share the citation rule, so the subject forms use the faster one.
  for (const subject of ["fix(review-synthetic-fix): x", "ci(synthetic-fix): x", "review(synthetic-fix): x"]) {
    repo.recommit(fix, subject);
    repo.passes([evidence, "--check"], subject);
  }
  repo.commit("ci(synthetic-later): unrelated");
  repo.passes([evidence, "--check"], "a later commit does not take the entry over");
  for (const [subject, item] of [
    ["fix(review-synthetic-fix-2): an id that only starts with the cited one", "synthetic-fix-2"],
    ["ci(synthetic): an id that the cited one starts with", "synthetic"],
    ["ci: synthetic-fix resolves one row", "no queue item"],
    ["resolve one row, ci(synthetic-fix): quoted later in the subject", "no queue item"],
    ["fix(review-synthetic-other): resolve one row", "synthetic-other"],
  ] as const) {
    const commit = repo.recommit(fix, subject);
    const reason = new RegExp("cites synthetic-fix, but commit " + commit + " that added it names " + item + "\\n");
    repo.refuses([evidence, "--check"], reason, subject);
    if (item === "synthetic-other") repo.refuses([differ, "--check"], reason, subject);
  }

  // One pull request may add the entry first and the index that records its rows in a later commit.
  const later = /R4-ORACLE-006 resolution entry was added by commit [0-9a-f]{40}, but the present disagreeing ids came from another pull request/;
  repo.reset("entry-first");
  repo.entries([entry(finding, 29, 28)]);
  repo.commit("ci(synthetic-fix): the entry alone");
  both(/R4-ORACLE-006 has a resolution entry, but its count is still the frozen 29/, "the entry without its change");
  repo.agree(cohort.area, cohort.ids.slice(28));
  repo.passes([differ], "regenerate the index");
  both(/R4-ORACLE-006 resolution entry has its present disagreeing ids only in an uncommitted/, "no commit holds the index yet");
  const change = repo.commit("fix(review-synthetic-fix): the change it records");
  for (const command of [[differ, "--check"], [evidence, "--check"]]) repo.passes(command, "the entry before its index");
  // The commit with the index must name the cited item too.
  repo.git("checkout", "--quiet", "--detach", "entry-first~1");
  repo.git("checkout", "--quiet", change, "--", ".");
  repo.commit("ci(synthetic-other): the change it records");
  both(later, "the index from another queue item");

  // Merged, both commits still belong to one pull request.
  repo.git("checkout", "--quiet", "-B", "trunk", "main");
  repo.commit("ci(synthetic-other): the trunk moves on");
  repo.git("merge", "--quiet", "--no-ff", "-m", "Merge pull request from synthetic", "entry-first");
  for (const command of [[differ, "--check"], [evidence, "--check"]]) repo.passes(command, "both commits merged");
  // A later pull request does not, even when it reuses the queue item id.
  repo.agree(cohort.area, cohort.ids.slice(0, 1));
  repo.disagree(cohort.area, cohort.ids.slice(28));
  repo.passes([differ], "regenerate the index");
  repo.commit("fix(review-synthetic-fix): swap one row at the same count");
  both(later, "a swap under the same queue item after the merge");

  // An id set that comes back is not the one the entry stands for, even when the entry's own commit held it once.
  const swap = (resolved: string[], open: string[], subject: string): void => {
    repo.agree(cohort.area, resolved);
    repo.disagree(cohort.area, open);
    repo.passes([differ], "regenerate the index");
    repo.commit(subject);
  };
  const [first, last] = [cohort.ids.slice(0, 1), cohort.ids.slice(28)];
  repo.git("checkout", "--quiet", "--force", "-B", "switched", fix);
  swap(first, last, "fix(review-synthetic-fix): resolve another row instead");
  both(null, "a switch inside one pull request");
  repo.git("checkout", "--quiet", "-B", "trunk", "main");
  repo.git("merge", "--quiet", "--no-ff", "-m", "Merge pull request from synthetic", "switched");
  both(null, "the switch after the merge");
  for (const [start, item] of [["switched", "synthetic-later"], ["trunk", "synthetic-later"], ["trunk", "synthetic-fix"]] as const) {
    repo.git("checkout", "--quiet", "--detach", start);
    swap(last, first, "fix(review-" + item + "): restore the first choice");
    both(later, "the first choice is back on " + start + " from " + item);
  }
  // The later pull request may do so with an entry of its own.
  repo.entries([entry(finding, 29, 28, "synthetic-later")]);
  repo.passes([differ], "regenerate the index");
  repo.commit("fix(review-synthetic-later): cite this pull request");
  both(later, "the entry names another item than the index");
  repo.git("checkout", "--quiet", "--detach", "trunk");
  repo.entries([entry(finding, 29, 28, "synthetic-later")]);
  swap(last, first, "fix(review-synthetic-later): restore the first choice with its own entry");
  both(null, "a later pull request with its own entry");
});

test("round-four resolution entry survives a corrected subject or a fix merged in parallel", t => {
  const repo = new Repo();
  t.after(() => rmSync(repo.root, { recursive: true, force: true }));
  const [one, other] = [repo.row("R4-ORACLE-006"), repo.row("R4-ORACLE-001")];
  const entries = [entry("R4-ORACLE-006", 29, 28, "synthetic-one"), entry("R4-ORACLE-001", 40, 39, "synthetic-other")];
  const both = (label: string): void => {
    for (const command of [[differ, "--check"], [evidence, "--check"]]) repo.passes(command, label);
  };

  // A wrong subject: the index belongs to that commit as well, so taking back the entry alone is not enough.
  repo.reset("one");
  repo.agree(one.area, one.ids.slice(28));
  repo.entries(entries.slice(0, 1));
  repo.passes([differ], "regenerate the index");
  repo.commit("ci: resolve one row");
  repo.entries([]);
  repo.commit("ci(synthetic-one): take the entry back");
  repo.entries(entries.slice(0, 1));
  repo.commit("ci(synthetic-one): add the entry again");
  repo.refuses([evidence, "--check"], /present disagreeing ids came from another pull request, in commit [0-9a-f]{40} that names no queue item/, "the entry alone");
  repo.git("checkout", "--quiet", "main", "--", indexPath, resolutionsPath);
  repo.commit("ci(synthetic-one): take the entry and the index back");
  repo.entries(entries.slice(0, 1));
  repo.passes([differ], "regenerate the index");
  repo.commit("ci(synthetic-one): add both again");
  both("a corrected subject");

  // Two pull requests resolve different cohorts. The second to merge regenerates the index in its merge of the trunk.
  repo.reset("other");
  repo.agree(other.area, other.ids.slice(39));
  repo.entries(entries.slice(1));
  repo.passes([differ], "regenerate the index");
  repo.commit("fix(review-synthetic-other): resolve one row");
  repo.git("checkout", "--quiet", "-B", "trunk", "main");
  repo.git("merge", "--quiet", "--no-ff", "-m", "Merge pull request from synthetic one", "one");
  repo.git("checkout", "--quiet", "other");
  repo.git("merge", "--quiet", "--no-ff", "--no-commit", "-X", "ours", "trunk");
  repo.git("checkout", "--quiet", "trunk", "--", indexPath);
  repo.entries(entries);
  repo.passes([differ], "regenerate the index");
  repo.commit("Merge trunk into other");
  both("the trunk merged into the second pull request");
  repo.git("checkout", "--quiet", "trunk");
  repo.git("merge", "--quiet", "--no-ff", "-m", "Merge pull request from synthetic other", "other");
  both("both pull requests merged");
  assert.deepEqual(readJson<Index>(repo.root, indexPath).triage.flatMap(row => row.resolution?.resolvedBy ?? []), ["synthetic-other", "synthetic-one"]);
});

test("round-four resolution entries have one exact shape and the frozen counts stay as reviewed", async t => {
  const rules = await import(pathToFileURL(differ).href) as {
    matchResolutions(entries: Entry[], triage: Pick<Cohort, "cohort" | "finding" | "count">[]): Entry[];
  };
  assertFrozenRows(readFileSync(findingsPath, "utf8"));
  // Every finding cohort, not only the ones above: only the exact entry accounts for a change.
  const names = readJson<Index>(".", indexPath).triage;
  for (const [finding, [from]] of Object.entries(frozenRows)) {
    const { cohort } = names.find(row => row.finding === finding)!;
    assert.deepEqual(rules.matchResolutions([], [{ cohort, finding, count: from }]), [], finding);
    for (const live of [0, from - 1]) {
      const exact = entry(finding, from, live);
      assert.deepEqual(rules.matchResolutions([exact], [{ cohort, finding, count: live }]), [exact], finding);
      assert.throws(() => rules.matchResolutions([], [{ cohort, finding, count: live }]), /count changed.*no resolution entry/, finding);
      assert.throws(() => rules.matchResolutions([exact], [{ cohort, finding, count: live + 1 }]), /count changed|still the frozen/, finding);
    }
    assert.throws(() => rules.matchResolutions([entry(finding, from, from - 1)], [{ cohort, finding, count: from }]), /still the frozen/, finding);
  }

  const repo = new Repo();
  t.after(() => rmSync(repo.root, { recursive: true, force: true }));
  const good = entry("R4-ORACLE-006", 29, 28);
  const { ruleRef, ...missing } = good;
  const text = (value: unknown): string => JSON.stringify(value, null, 2) + "\n";
  const shape = /entry 1: needs exactly the fields finding, fromCount, toCount, resolvedBy, ruleRef, in that order/;
  const canonical = /must be a JSON array, rendered with two-space indentation and one final newline/;
  for (const [label, content, reason] of [
    ["missing field", text([missing]), shape],
    ["extra field", text([{ ...good, note: "x" }]), shape],
    ["other field order", text([{ ruleRef, ...missing }]), shape],
    ["null entry", text([null]), shape],
    ["array entry", text([Object.values(good)]), shape],
    ["count as text", text([{ ...good, toCount: "28" }]), /counts must be whole numbers/],
    ["fraction", text([{ ...good, toCount: 27.5 }]), /counts must be whole numbers/],
    ["negative count", text([{ ...good, toCount: -1 }]), /counts must be whole numbers/],
    ["no change", text([{ ...good, toCount: 29 }]), /toCount must be below fromCount/],
    ["more disagreements", text([{ ...good, toCount: 30 }]), /toCount must be below fromCount/],
    ["empty item", text([{ ...good, resolvedBy: "" }]), /resolvedBy must be a queue item id/],
    ["item with a space", text([{ ...good, resolvedBy: "synthetic fix" }]), /resolvedBy must be a queue item id/],
    ["another rule", text([{ ...good, ruleRef: "owner 2026-12-17 B4 B" }]), /ruleRef must be "owner 2026-12-17 B4 A"/],
    ["not an array", text({}), canonical],
    ["not JSON", "[", canonical],
    ["empty file", "", canonical],
    ["no final newline", "[]", canonical],
    ["repeated key", text([good]).replace('"toCount": 28', '"toCount": 28,\n    "toCount": 28'), canonical],
  ] as const) {
    writeFileSync(join(repo.root, resolutionsPath), content);
    repo.refuses([evidence, "--check"], reason, label);
  }
  repo.refuses([differ, "--check"], canonical, "the last case, through the other check");
});
