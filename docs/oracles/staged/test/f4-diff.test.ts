import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { f4ScalarVectors } from "../src/f4-scalar.synthetic.js";
import { f4TraceVectors } from "../src/f4-traces.synthetic.js";
import { f4LifecycleVectors } from "../src/f4-lifecycle.synthetic.js";
import { lifecycleStates, stepKinds } from "../src/f4-lifecycle.js";

test("F4 differential extension report is current and retains each independent vector", () => {
  const run = spawnSync(process.execPath, ["scripts/oracle-diff-f4.mjs", "--check"], {
    encoding: "utf8", env: { ...process.env, BARK_FRONTIER_PROFILE: "test" },
  });
  assert.equal(run.status, 0, run.stderr);
  const rows: { id: string; synthetic: boolean; oracle: unknown; implementation: unknown; verdict: string }[] =
    JSON.parse(readFileSync("docs/oracles/f4-diffs.synthetic.json", "utf8"));
  const admissionIds = lifecycleStates.flatMap(state =>
    ["curve", "direct"].flatMap(path => stepKinds.map(step => `f4.admission.${path}.${state}.${step}`)));
  const ids = [...f4ScalarVectors.map(vector => vector.id), ...f4TraceVectors.map(vector => vector.id),
    ...f4TraceVectors.map(vector => vector.id + ".classification"),
    ...f4LifecycleVectors.map(vector => vector.id), ...admissionIds];
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(rows.map(row => row.id), ids);
  for (const vector of f4TraceVectors) {
    const row = rows.find(row => row.id === vector.id)!;
    assert.equal(Array.isArray(row.oracle) && row.oracle.length, vector.input.length, vector.id);
    assert.equal(Array.isArray(row.implementation) && row.implementation.length, vector.input.length, vector.id);
    const classifications = rows.find(row => row.id === vector.id + ".classification")!;
    assert.equal(Array.isArray(classifications.oracle) && classifications.oracle.length, vector.input.length, vector.id);
    assert.equal(Array.isArray(classifications.implementation) && classifications.implementation.length, vector.input.length, vector.id);
  }
  assert.ok(rows.every(row => row.synthetic === true && (row.verdict === "agree" || row.verdict === "disagree") &&
    Object.hasOwn(row, "oracle") && Object.hasOwn(row, "implementation")));
});
