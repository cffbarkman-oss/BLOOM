import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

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
