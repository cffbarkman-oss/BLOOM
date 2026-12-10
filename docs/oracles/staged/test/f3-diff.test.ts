import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { waterfallVectors } from "../src/f3-waterfall.synthetic.js";
import { f3OutcomeVectors } from "../src/f3-outcomes.synthetic.js";
import { f3RetryVectors } from "../src/f3-retry.synthetic.js";
import { U64_MAX } from "../src/f3-waterfall.js";

test("F3 differential extension report is current and covers all synthetic vector IDs", () => {
  const run = spawnSync(process.execPath, ["scripts/oracle-diff-f3.mjs", "--check"], {
    encoding: "utf8", env: { ...process.env, BARK_FRONTIER_PROFILE: "test" },
  });
  assert.equal(run.status, 0, run.stderr);
  const rows: { id: string; synthetic: boolean; verdict: string }[] =
    JSON.parse(readFileSync("docs/oracles/f3-diffs.synthetic.json", "utf8"));
  const stageWitnessIds = waterfallVectors.filter(v =>
    v.input.op === "waterfall" && v.input.sheet.stages.every(s => s.policy === "printed-largest-remainder") &&
    v.input.gross >= 0n && v.input.gross <= U64_MAX).map(v => v.id + ".stage-witness");
  const ids = [...waterfallVectors.map(v => v.id), ...stageWitnessIds,
    ...f3OutcomeVectors.map(v => v.id), ...f3RetryVectors.map(v => v.id)];
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(rows.map(r => r.id), ids);
  assert.ok(rows.every(r => r.synthetic === true && (r.verdict === "agree" || r.verdict === "disagree")));
});
