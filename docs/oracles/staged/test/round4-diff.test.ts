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
  assert.deepEqual(resolutions.map((item: { id: string }) => item.id),
    ["R3-G2-002", "R3-G3-004", "R3-G4-002", "R3-G5-002", "R3-G7a-003"]);
  assert.ok(resolutions.every((item: { status: string; synthetic: boolean }) => item.status === "open" && item.synthetic === true));
});
