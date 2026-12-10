import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { f2FinalFillVectors } from "../src/f2-final-fill.synthetic.js";
import { dbcBoundaryVectors } from "../src/f2-dbc-vectors.synthetic.js";

test("F2 report-only differential is current and retains every synthetic comparison ID", () => {
  const run = spawnSync(process.execPath, ["scripts/oracle-diff-f2.mjs", "--check"], {
    encoding: "utf8", env: { ...process.env, BARK_FRONTIER_PROFILE: "test" },
  });
  assert.equal(run.status, 0, run.stderr);
  const rows: { id: string; synthetic: boolean; oracle: unknown; implementation: unknown; verdict: string }[] =
    JSON.parse(readFileSync("docs/oracles/f2-diffs.synthetic.json", "utf8"));
  assert.deepEqual(rows.map(r => r.id), [...f2FinalFillVectors, ...dbcBoundaryVectors].map(v => v.id));
  assert.ok(rows.every(r => r.synthetic === true && ["agree", "disagree"].includes(r.verdict)
    && Object.hasOwn(r, "oracle") && Object.hasOwn(r, "implementation")));
  assert.ok(rows.every(r => !(r.oracle && typeof r.oracle === "object" && "$evaluation" in r.oracle)
    && !(r.implementation && typeof r.implementation === "object" && "$evaluation" in r.implementation)));
});

test("F2 report refuses every explicit non-test profile before loading the parity modules", () => {
  for (const profile of ["devnet", "localnet", "mainnet", "production", "unknown"]) {
    const run = spawnSync(process.execPath, ["scripts/oracle-diff-f2.mjs", "--check"], {
      encoding: "utf8", env: { ...process.env, BARK_FRONTIER_PROFILE: profile },
    });
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /require the synthetic test profile/);
  }
});
