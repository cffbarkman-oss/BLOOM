import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import * as runner from "./check-all.mjs";

const gates = [
  ["alpha", ["fixture", "first"]],
  ["beta", ["fixture", "second"]],
  ["gamma", ["fixture", "third"]],
];

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "bark-ci-summary-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, "dist");
  const path = join(directory, "gate-summary.synthetic.json");
  const read = () => JSON.parse(readFileSync(path, "utf8"));
  const calls = [];
  let time = 0;
  const run = (args = [], behavior = () => ({ status: 0 })) => runner.runChecks({
    root, gates, args, synthetic: true, clock: () => time += 5,
    stdout: { write() {} }, stderr: { write() {} },
    spawn: (command, commandArgs) => {
      calls.push([command, ...commandArgs]);
      // Capture on disk before returning each subprocess result.
      return behavior(calls.length, read());
    },
  });
  return { directory, path, read, calls, run };
}

test("gate summary records the full successful manifest and omits subprocess output", t => {
  const f = fixture(t);
  assert.equal(f.run([], (_, report) => {
    assert.equal(report.status, "running");
    assert.equal(report.qualification, "not-evaluated");
    return { status: 0, stdout: "synthetic stdout", stderr: "synthetic stderr" };
  }), 0);
  assert.deepEqual(f.read(), {
    schemaVersion: 1, synthetic: true, mode: "full", status: "passed", qualification: "not-evaluated",
    gates: gates.map(([name]) => ({ name, status: "pass", elapsedMs: 5 })),
  });
  assert.deepEqual(f.calls, gates.map(([, command]) => command));
  assert.deepEqual(readdirSync(f.directory), ["gate-summary.synthetic.json"]);
  assert.doesNotMatch(readFileSync(f.path, "utf8"), /synthetic (stdout|stderr)|fixture/);
});

test("gate summary replaces old success before executing and marks later gates not run", t => {
  const f = fixture(t);
  mkdirSync(f.directory);
  writeFileSync(f.path, JSON.stringify({ synthetic: true, status: "passed", gates: [] }));
  assert.equal(f.run([], (index, report) => {
    assert.equal(report.status, "running");
    if (index === 1) {
      assert.ok(report.gates.every(row => row.status === "not-run" && row.elapsedMs === null));
      return { status: 0 };
    }
    assert.deepEqual(report.gates[0], { name: "alpha", status: "pass", elapsedMs: 5 });
    return { status: null, error: new Error("synthetic process failure") };
  }), 1);
  assert.deepEqual(f.read().gates, [
    { name: "alpha", status: "pass", elapsedMs: 5 },
    { name: "beta", status: "fail", elapsedMs: 5 },
    { name: "gamma", status: "not-run", elapsedMs: null },
  ]);
  assert.equal(f.read().status, "failed");
  assert.equal(f.calls.length, 2);
  assert.doesNotMatch(readFileSync(f.path, "utf8"), /synthetic process failure/);
});

test("gate summary distinguishes partial success from a full pass", t => {
  const f = fixture(t);
  assert.equal(f.run(["--from", "beta"]), 0);
  assert.equal(f.read().mode, "partial");
  assert.equal(f.read().status, "partial");
  assert.deepEqual(f.read().gates, [
    { name: "alpha", status: "not-run", elapsedMs: null },
    { name: "beta", status: "pass", elapsedMs: 5 },
    { name: "gamma", status: "pass", elapsedMs: 5 },
  ]);
  assert.equal(f.calls.length, 2);
});

test("gate summary invalidates prior success even for malformed or unknown arguments", t => {
  const f = fixture(t);
  assert.equal(f.run(), 0);
  for (const args of [["--from", "unknown synthetic gate"], ["--from"], ["--unrecognized"]]) {
    assert.equal(f.run(args), 2);
    const report = f.read();
    assert.equal(report.status, "invalid");
    assert.equal(report.mode, "invalid");
    assert.ok(report.gates.every(row => row.status === "not-run" && row.elapsedMs === null));
    assert.doesNotMatch(readFileSync(f.path, "utf8"), /unknown synthetic gate|--unrecognized/);
  }
  assert.equal(f.calls.length, 3);
});
