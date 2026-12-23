import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { CASES, COMMAND_TIMEOUT_MS, DEFAULT_GATES, assessMutation, copyNeedsRegistersRefresh, gateNumber, renderGateGuide, runMutation, validateCases } from "./gate-mutations.mjs";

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

test("gate mutation copy holds node_modules and the dist beside every package manifest", () => {
  // Copy rule: node_modules plus the dist beside every package manifest below the root.
  const listed = spawnSync("git", ["ls-files", "-z", "--", "*/package.json"], { encoding: "utf8" });
  assert.equal(listed.status, 0);
  const outputs = listed.stdout.split("\0").filter(path => /\/package\.json$/.test(path))
    .map(path => path.replace(/package\.json$/, "dist")).filter(path => existsSync(path));
  assert.ok(outputs.length > 0, "build the packages before the mutation tests");
  const probe = [
    "const { existsSync } = require('node:fs');",
    "const missing = ['node_modules', ...process.argv.slice(1)].filter(path => !existsSync(path));",
    "if (missing.length) { console.error('synthetic copy lacks ' + missing.join(', ')); process.exit(1); }",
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

test("npm in each gate mutation copy reads a home .npmrc that turns its update check off", () => {
  // #80 review: with an empty home and no CI variable, npm asked the registry for a newer npm on every
  // command of the unit and system test cases. The probe's own npm runs with CI=true, so reading the
  // setting never starts that check, with or without the file.
  const probe = [
    "const { spawnSync } = require('node:child_process');",
    "const npm = spawnSync('npm', ['config', 'get', 'update-notifier'], { encoding: 'utf8', env: { ...process.env, CI: 'true' } });",
    "const value = npm.status === 0 ? npm.stdout.trim() : 'unreadable (' + (npm.error ? npm.error.code : 'npm exit ' + npm.status) + ')';",
    "if (value !== 'false') { console.error('npm update check in the copy: ' + value); process.exit(1); }",
  ].join("\n");
  let home, npmrc;
  const item = {
    gate: "synthetic npm update check probe",
    command: ["node", "-e", probe],
    // Negative control: without the file, the same probe must see npm's default (true).
    mutate: (root, settings) => {
      home = settings.HOME;
      npmrc = readFileSync(home + "/.npmrc", "utf8");
      rmSync(home + "/.npmrc");
    },
    expect: /npm update check in the copy: true/,
  };
  const verdict = runMutation(item);
  assert.equal(verdict.result, "caught", JSON.stringify(verdict));
  assert.equal(npmrc, "update-notifier=false\n", "the home .npmrc holds this one setting and nothing else");
  assert.match(home, /[/\\]bark-gate-mutation\.synthetic\.[^/\\]+[/\\]home$/, "the home is inside the disposable copy");
  assert.equal(existsSync(home), false, "the home and its .npmrc are removed with the copy");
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

test("gate mutation copies render the aggregates first only where check-all reports their drift as a notice", () => {
  // diag-main-red-09fba774 (21 Dec 2026): on a push to main the real counts gate passed with a
  // registers-drift notice, while the strict copy's clean control failed on the same lag.
  const push = { GITHUB_EVENT_NAME: "push", GITHUB_REF: "refs/heads/main" };
  assert.equal(copyNeedsRegistersRefresh({ mode: "main", env: push }), true);
  assert.equal(copyNeedsRegistersRefresh({ mode: "pr", env: push }), false);
  assert.equal(copyNeedsRegistersRefresh({ mode: "main", env: {} }), false);
  assert.equal(copyNeedsRegistersRefresh({ mode: "main", env: { ...push, GITHUB_EVENT_NAME: "schedule" } }), false);
  assert.equal(copyNeedsRegistersRefresh({ mode: "main", env: { ...push, GITHUB_EVENT_NAME: "workflow_dispatch" } }), false);
  assert.equal(copyNeedsRegistersRefresh({ mode: "main", env: { ...push, GITHUB_REF: "refs/heads/other" } }), false);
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
