import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { CASES, DEFAULT_GATES, assessMutation, renderGateGuide, runMutation, validateCases } from "./gate-mutations.mjs";

test("gate mutation manifest and guide cover the aggregate in order", () => {
  validateCases();
  assert.throws(() => validateCases(CASES.slice(1)), /must match/);
  assert.throws(() => validateCases([...CASES, CASES[0]]), /must match/);
  assert.equal(readFileSync("docs/gates.md", "utf8"), renderGateGuide());
});

test("gate mutation verdict requires a passing control, targeted diagnostic and exit", () => {
  const item = { expect: /synthetic expected violation/ };
  const clean = { status: 0, output: "clean" };
  const rejected = { status: 1, output: "synthetic expected violation" };
  assert.equal(assessMutation(clean, rejected, item).result, "caught");
  assert.equal(assessMutation(rejected, rejected, item).result, "error");
  assert.equal(assessMutation(clean, { ...rejected, error: "ETIMEDOUT" }, item).result, "error");
  assert.equal(assessMutation(clean, { status: 1, output: "unrelated failure" }, item).result, "missed");
  assert.equal(assessMutation(clean, { ...rejected, status: 0 }, item).result, "missed");
  assert.equal(assessMutation(clean, { ...rejected, status: 0 }, { ...item, expectedStatus: 0 }).result, "advisory");
  assert.equal(assessMutation(clean, rejected, { ...item, expectedStatus: 0 }).result, "missed");
});

test("gate mutation full run refuses without exact opt-in", () => {
  for (const value of ["", "true"]) {
    const run = spawnSync(process.execPath, ["scripts/gate-mutations.mjs"], {
      cwd: process.cwd(), env: { BARK_GATE_MUTATIONS: value }, encoding: "utf8",
    });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /require BARK_GATE_MUTATIONS=1/);
    assert.equal(run.stdout, "");
  }
});

for (const gate of DEFAULT_GATES) {
  test("gate mutation catches " + gate, () => {
    const item = CASES.find(candidate => candidate.gate === gate);
    assert.ok(item, "default case must exist in the manifest");
    const paths = ["package-lock.json", "README.md"];
    const before = paths.map(path => readFileSync(path, "utf8"));
    const verdict = runMutation(item);
    assert.equal(verdict.result, "caught", JSON.stringify(verdict));
    assert.deepEqual(paths.map(path => readFileSync(path, "utf8")), before);
    assert.equal(existsSync("packages/solana/src/s127.synthetic.ts"), false);
  });
}
