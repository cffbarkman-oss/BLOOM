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

function fixture(t, manifest = gates) {
  const root = mkdtempSync(join(tmpdir(), "bark-ci-summary-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, "dist");
  const path = join(directory, "gate-summary.synthetic.json");
  const read = () => JSON.parse(readFileSync(path, "utf8"));
  const calls = [];
  const output = { stdout: "", stderr: "" };
  let time = 0;
  const run = (args = [], behavior = () => ({ status: 0 })) => runner.runChecks({
    root, gates: manifest, args, synthetic: true, clock: () => time += 5,
    stdout: { write(text) { output.stdout += text; } }, stderr: { write(text) { output.stderr += text; } },
    spawn: (command, commandArgs) => {
      calls.push([command, ...commandArgs]);
      // Capture on disk before returning each subprocess result.
      return behavior(calls.length, read());
    },
  });
  return { directory, path, read, calls, output, run };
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
  assert.equal(f.output.stdout, "ok   alpha (5ms)\nok   beta (5ms)\nok   gamma (5ms)\nall 3 gates ok\n");
  assert.equal(f.output.stderr, "");
});

test("gate summary replaces old success before executing and keeps a failed run running until its last gate", t => {
  const f = fixture(t);
  mkdirSync(f.directory);
  writeFileSync(f.path, JSON.stringify({ synthetic: true, status: "passed", gates: [] }));
  assert.equal(f.run([], (index, report) => {
    // A failure already recorded never makes an unfinished run look finished.
    assert.equal(report.status, "running");
    if (index === 1) {
      assert.ok(report.gates.every(row => row.status === "not-run" && row.elapsedMs === null));
      return { status: 0 };
    }
    if (index === 2) {
      assert.deepEqual(report.gates[0], { name: "alpha", status: "pass", elapsedMs: 5 });
      return { status: null, error: new Error("synthetic process failure") };
    }
    assert.deepEqual(report.gates, [
      { name: "alpha", status: "pass", elapsedMs: 5 },
      { name: "beta", status: "fail", elapsedMs: 5 },
      { name: "gamma", status: "not-run", elapsedMs: null },
    ]);
    return { status: 0 };
  }), 1);
  assert.deepEqual(f.read().gates, [
    { name: "alpha", status: "pass", elapsedMs: 5 },
    { name: "beta", status: "fail", elapsedMs: 5 },
    { name: "gamma", status: "pass", elapsedMs: 5 },
  ]);
  assert.equal(f.read().status, "failed");
  assert.equal(f.calls.length, 3);
  assert.doesNotMatch(readFileSync(f.path, "utf8"), /synthetic process failure/);
  assert.equal(f.output.stderr, "gate process error: synthetic process failure\nfailed: beta\n");
});

test("a run with two failing gates runs every gate and names both failures in one final line", t => {
  const manifest = [...gates, ["delta", ["fixture", "fourth"]]];
  const f = fixture(t, manifest);
  const tail = Array.from({ length: 30 }, (_, line) => "synthetic diagnostic " + line).join("\n");
  assert.equal(f.run([], index => index === 1 || index === 3
    ? { status: 1, stdout: tail, stderr: "" }
    : { status: 0, stdout: "", stderr: "" }), 1);
  assert.deepEqual(f.calls, manifest.map(([, command]) => command));
  const report = f.read();
  assert.equal(report.mode, "full");
  assert.equal(report.status, "failed");
  assert.deepEqual(report.gates, [
    { name: "alpha", status: "fail", elapsedMs: 5 },
    { name: "beta", status: "pass", elapsedMs: 5 },
    { name: "gamma", status: "fail", elapsedMs: 5 },
    { name: "delta", status: "pass", elapsedMs: 5 },
  ]);
  assert.ok(report.gates.every(row => row.status !== "not-run"));
  assert.doesNotMatch(readFileSync(f.path, "utf8"), /synthetic diagnostic/);
  // The final line is the only "failed:" line; it lists the failures in manifest order.
  assert.equal(f.output.stderr, "failed: alpha, gamma\n");
  assert.match(f.output.stderr, /^failed: alpha, gamma$/m);
  // Each gate keeps its own output: ok/FAIL line, and the last 25 output lines of a failure.
  const lines = f.output.stdout.split("\n");
  assert.deepEqual(lines.filter(line => /^(ok  |FAIL) /.test(line)),
    ["FAIL alpha (5ms)", "ok   beta (5ms)", "FAIL gamma (5ms)", "ok   delta (5ms)"]);
  assert.equal(lines.filter(line => line === "synthetic diagnostic 4").length, 0);
  assert.equal(lines.filter(line => line === "synthetic diagnostic 5").length, 2);
  assert.equal(lines.filter(line => line === "synthetic diagnostic 29").length, 2);
  assert.doesNotMatch(f.output.stdout, /gates ok/);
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
  assert.equal(f.output.stdout, "ok   beta (5ms)\nok   gamma (5ms)\nall 2 gates ok\n");
});

test("a --from run keeps going after a failure and records every selected gate", t => {
  const f = fixture(t);
  assert.equal(f.run(["--from", "beta"], index => ({ status: index === 1 ? 1 : 0 })), 1);
  assert.deepEqual(f.calls, gates.slice(1).map(([, command]) => command));
  assert.equal(f.read().mode, "partial");
  assert.equal(f.read().status, "failed");
  assert.deepEqual(f.read().gates, [
    { name: "alpha", status: "not-run", elapsedMs: null },
    { name: "beta", status: "fail", elapsedMs: 5 },
    { name: "gamma", status: "pass", elapsedMs: 5 },
  ]);
  assert.equal(f.output.stderr, "failed: beta\n");
});

test("gate summary invalidates prior success even for malformed or unknown arguments", t => {
  const f = fixture(t);
  assert.equal(f.run(), 0);
  for (const args of [["--from", "unknown synthetic gate"], ["--from"], ["--unrecognized"]]) {
    f.output.stderr = "";
    assert.equal(f.run(args), 2);
    const report = f.read();
    assert.equal(report.status, "invalid");
    assert.equal(report.mode, "invalid");
    assert.ok(report.gates.every(row => row.status === "not-run" && row.elapsedMs === null));
    assert.doesNotMatch(readFileSync(f.path, "utf8"), /unknown synthetic gate|--unrecognized/);
    assert.doesNotMatch(f.output.stderr, /^failed:/m);
  }
  assert.equal(f.output.stderr, "Usage: node scripts/check-all.mjs [--from <gate>]\n");
  assert.equal(f.calls.length, 3);
});

test("an unknown --from gate exits 2 without running any gate", t => {
  const f = fixture(t);
  assert.equal(f.run(["--from", "unknown synthetic gate"]), 2);
  assert.equal(f.calls.length, 0);
  assert.equal(f.output.stdout, "");
  assert.equal(f.output.stderr, "unknown gate: unknown synthetic gate\n");
});
