import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { f1Vectors } from "../src/f1-vectors.synthetic.js";

test("F1 report is current and retains the entire synthetic fixed-vector cohort", () => {
  const run = spawnSync(process.execPath, ["scripts/oracle-diff-f1.mjs", "--check"], {
    encoding: "utf8", env: { ...process.env, BARK_FRONTIER_PROFILE: "test" },
  });
  assert.equal(run.status, 0, run.stderr);
  const rows: { id: string; synthetic: boolean; oracle: unknown; implementation: unknown; verdict: string }[] =
    JSON.parse(readFileSync("docs/oracles/f1-diffs.synthetic.json", "utf8"));
  assert.deepEqual(rows.map(row => row.id), f1Vectors.map(vector => vector.id));
  assert.ok(rows.every(row => row.synthetic === true && ["agree", "disagree"].includes(row.verdict)
    && Object.hasOwn(row, "oracle") && Object.hasOwn(row, "implementation")));
  assert.ok(rows.every(row => !(row.oracle && typeof row.oracle === "object" && "$evaluation" in row.oracle)
    && !(row.implementation && typeof row.implementation === "object" && "$evaluation" in row.implementation)));
});

test("F1 report refuses non-test profiles before importing implementation", () => {
  for (const profile of ["devnet", "localnet", "mainnet", "production", "unknown"]) {
    const run = spawnSync(process.execPath, ["scripts/oracle-diff-f1.mjs", "--check"], {
      encoding: "utf8", env: { ...process.env, BARK_FRONTIER_PROFILE: profile },
    });
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /require the synthetic test profile/);
  }
});
