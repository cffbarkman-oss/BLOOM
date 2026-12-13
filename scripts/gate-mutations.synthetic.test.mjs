import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { CASES, COMMAND_TIMEOUT_MS, DEFAULT_GATES, assessMutation, gateNumber, renderGateGuide, runMutation, validateCases } from "./gate-mutations.mjs";

test("gate mutation manifest and guide cover the aggregate in order", () => {
  validateCases();
  assert.throws(() => validateCases(CASES.slice(1)), /must match/);
  assert.throws(() => validateCases([...CASES, CASES[0]]), /must match/);
  assert.equal(readFileSync("docs/gates.md", "utf8"), renderGateGuide());
});

test("gate guide refuses an unknown gate name and numbers gates by aggregate position", () => {
  assert.throws(() => gateNumber("no such gate"), /gate guide names an unknown gate: no such gate/);
  // validateCases pins CASES to the aggregate's order, so case positions are gate numbers.
  assert.equal(gateNumber(CASES[0].gate), 1);
  assert.equal(gateNumber(CASES.at(-1).gate), CASES.length);
});

test("gate mutation commands get one time limit that fits a full npm test on a loaded host", () => {
  // 11 Dec 2026 weekly host run: the former 240 s limit killed the clean `unit tests` control.
  assert.equal(COMMAND_TIMEOUT_MS, 900_000);
  assert.match(renderGateGuide(), /Each clean and mutated command of every case gets 900 seconds/);
});

test("gate mutation copy holds every package build output, and npm in it makes no update check", () => {
  // Copy rule: node_modules plus the dist beside every package manifest below the root.
  const listed = spawnSync("git", ["ls-files", "-z", "--", "*/package.json"], { encoding: "utf8" });
  assert.equal(listed.status, 0);
  const outputs = listed.stdout.split("\0").filter(path => /\/package\.json$/.test(path))
    .map(path => path.replace(/package\.json$/, "dist")).filter(path => existsSync(path));
  assert.ok(outputs.length > 0, "build the packages before the mutation tests");
  const probe = [
    "const { existsSync } = require('node:fs'), { spawnSync } = require('node:child_process');",
    "const missing = ['node_modules', ...process.argv.slice(1)].filter(path => !existsSync(path));",
    "if (missing.length) { console.error('synthetic copy lacks ' + missing.join(', ')); process.exit(1); }",
    "const notifier = spawnSync('npm', ['config', 'get', 'update-notifier'], { encoding: 'utf8' });",
    "if (notifier.status !== 0 || notifier.stdout.trim() !== 'false') { console.error('npm update probe enabled'); process.exit(1); }",
  ].join("\n");
  const item = {
    gate: "synthetic copy probe",
    command: ["node", "-e", probe, ...outputs],
    mutate: root => rmSync(root + "/" + outputs[0], { recursive: true, force: true }),
    expect: new RegExp("synthetic copy lacks " + outputs[0].replaceAll(".", "\\.")),
  };
  const verdict = runMutation(item);
  assert.equal(verdict.result, "caught", JSON.stringify(verdict));
  assert.ok(existsSync(outputs[0]), "the checkout's own build output is untouched");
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
