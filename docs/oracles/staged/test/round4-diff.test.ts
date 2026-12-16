import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";

type ReportRow = { id: string; verdict: string };
type Cohort = { area: string; cohort: string; count: number; finding?: string; idsSha256: string; ids: string[] };
const indexPath = "docs/oracles/round4-diff-index.synthetic.json";
const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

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

test("round-four differential index refuses a same-count change to a cohort's disagreeing ids", () => {
  const index = JSON.parse(readFileSync(indexPath, "utf8"));
  const cohort = (index.triage as Cohort[]).find(item => item.finding === "R4-ORACLE-001");
  assert.ok(cohort && cohort.count === 40);
  const report = "docs/oracles/f2-diffs.synthetic.json";
  const inCohort = (id: string): boolean => /^f2\.dbc\.synthetic\.\d+\.0\./.test(id);
  const root = mkdtempSync(join(tmpdir(), "round4-id-set-"));
  try {
    // Empty stand-ins for the per-area freshness checks, which have their own tests: a
    // hand-edited report copy would fail them before the cohort comparison is reached.
    mkdirSync(join(root, "scripts"));
    for (const name of ["oracle-diff", "oracle-diff-f1", "oracle-diff-f2", "oracle-diff-f3", "oracle-diff-f4", "oracle-diff-f5"]) {
      writeFileSync(join(root, "scripts", name + ".mjs"), "");
    }
    for (const path of [indexPath, ...(index.areas as { report: string }[]).map(area => area.report)]) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), readFileSync(path));
    }
    const run = (args: string[]) => spawnSync(process.execPath, [resolve("scripts/oracle-diff-round4.mjs"), ...args], {
      cwd: root, encoding: "utf8", env: { ...process.env, BARK_FRONTIER_PROFILE: "test" },
    });
    const control = run(["--check"]);
    assert.equal(control.status, 0, control.stderr);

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
      }, /DBC synthetic terminal price boundary count changed/],
    ];
    for (const [label, expectedCount, mutate, refusal] of mutations) {
      const copy = JSON.parse(readFileSync(report, "utf8")) as ReportRow[];
      mutate(copy);
      const changed = copy.filter(row => row.verdict === "disagree" && inCohort(row.id)).map(row => row.id).sort();
      assert.notDeepEqual(changed, cohort.ids, label);
      assert.equal(changed.length, expectedCount, label);
      writeFileSync(join(root, report), JSON.stringify(copy));
      for (const args of [["--check"], []]) {
        const result = run(args);
        assert.notEqual(result.status, 0, label);
        assert.match(result.stderr, refusal, label);
        assert.equal(readFileSync(join(root, indexPath), "utf8"), readFileSync(indexPath, "utf8"), label);
      }
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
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
