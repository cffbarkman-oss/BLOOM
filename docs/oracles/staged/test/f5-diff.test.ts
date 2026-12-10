import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { f5PeriodVectors } from "../src/f5-vectors.synthetic.js";
import { f5HistoryVectors } from "../src/f5-history.synthetic.js";

test("F5 differential extension report is current and retains every independent vector and history prefix", () => {
  const run = spawnSync(process.execPath, ["scripts/oracle-diff-f5.mjs", "--check"], {
    encoding: "utf8", env: { ...process.env, BARK_FRONTIER_PROFILE: "test" },
  });
  assert.equal(run.status, 0, run.stderr);
  const rows: { id: string; synthetic: boolean; oracle: unknown; implementation: unknown; verdict: string }[] =
    JSON.parse(readFileSync("docs/oracles/f5-diffs.synthetic.json", "utf8"));
  const ids = [...f5PeriodVectors, ...f5HistoryVectors].map(vector => vector.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(rows.map(row => row.id), ids);
  for (const vector of f5HistoryVectors) {
    const row = rows.find(row => row.id === vector.id)!;
    assert.equal(Array.isArray(row.oracle) && row.oracle.length, vector.input.length, vector.id);
    assert.equal(Array.isArray(row.implementation) && row.implementation.length, vector.input.length, vector.id);
  }
  assert.ok(rows.every(row => row.synthetic === true && (row.verdict === "agree" || row.verdict === "disagree")
    && Object.hasOwn(row, "oracle") && Object.hasOwn(row, "implementation")));
  assert.ok(rows.every(row => !(row.oracle && typeof row.oracle === "object" && "$evaluation" in row.oracle)
    && !(row.implementation && typeof row.implementation === "object" && "$evaluation" in row.implementation)),
    "expected refusals must remain explicit rather than generic throws");
});
test("F5 differential refuses non-test profiles", () => {
  for (const profile of ["devnet", "localnet"]) {
    const run = spawnSync(process.execPath, ["scripts/oracle-diff-f5.mjs", "--check"], {
      encoding: "utf8", env: { ...process.env, BARK_FRONTIER_PROFILE: profile },
    });
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /require the synthetic test profile/);
  }
});
