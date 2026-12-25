import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs, { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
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

// ci-13b (T3 16 Dec 2026): the bounded gate pool. Synthetic manifests and controlled spawners only;
// the worker and command-line checks below start small offline Node processes, never a gate.

// Drives a pooled run: every spawn returns a pending promise and, once the pool has started all it can,
// the gate chosen by pick(inflight) ends. Records starts, ends, the running set and pool violations.
// prepare(root) runs first in the fresh root, for example to plant a previous summary there (ci-21).
async function poolRun(t, { manifest, jobs, poolSafe = manifest.map(([name]) => name), outcomes = {}, pick = list => list.length - 1, args = [], env, light, prepare }) {
  const root = mkdtempSync(join(tmpdir(), "bark-ci-pool-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  prepare?.(root);
  const inflight = [], log = [], violations = [], active = [];
  let peak = 0;
  const output = { stdout: "", stderr: "" };
  // The 1-job driver calls its spawner synchronously, as it calls spawnSync; the pool awaits a promise.
  const synchronous = (env === undefined ? jobs : runner.gateJobs(env).jobs) === 1;
  const spawn = (_command, [name]) => {
    const alone = !poolSafe.includes(name);
    if (active.some(other => !poolSafe.includes(other)) || (alone && active.length > 0)) violations.push(name + " overlapped " + active.join("+"));
    active.push(name);
    peak = Math.max(peak, active.length);
    log.push("start " + name);
    const end = () => {
      active.splice(active.indexOf(name), 1);
      log.push("end " + name);
      return outcomes[name] ?? { status: 0, stdout: "", stderr: "" };
    };
    return synchronous ? end() : new Promise(resolve => inflight.push({ name, end: () => resolve(end()) }));
  };
  const options = {
    root, gates: manifest, args, synthetic: true, clock: () => 0, spawn, poolSafe,
    ...(light === undefined ? {} : { light }),
    stdout: { write(text) { output.stdout += text; } }, stderr: { write(text) { output.stderr += text; } },
  };
  const result = env === undefined ? runner.runChecks({ ...options, jobs }) : runner.checkAll({ ...options, env });
  let settled = false;
  Promise.resolve(result).then(() => { settled = true; }, () => { settled = true; });
  // One event-loop turn lets every pending start and print run; it is not a timed wait.
  const turn = () => new Promise(resolve => setImmediate(resolve));
  for (await turn(); !settled; await turn()) {
    if (inflight.length > 0) inflight.splice(pick(inflight), 1)[0].end();
  }
  const summary = JSON.parse(readFileSync(join(root, "dist", "gate-summary.synthetic.json"), "utf8"));
  return { result, code: await result, log, violations, peak, summary, ...output };
}

// ci-21: a pooled run writes one stderr line about its start order before it starts any gate. A fresh root
// has no previous summary, so the pooled runs below keep manifest order and print this line.
const NO_SUMMARY = "start order: manifest order (no previous dist/gate-summary.synthetic.json)\n";
const startedNames = run => run.log.filter(entry => entry.startsWith("start ")).map(entry => entry.slice(6));
const endedNames = run => run.log.filter(entry => entry.startsWith("end ")).map(entry => entry.slice(4));

const poolManifest = ["a", "b", "c", "d", "e", "f"].map(name => [name, ["fixture", name]]);
const poolTail = Array.from({ length: 30 }, (_, line) => "pool diagnostic " + line).join("\n");
const poolOutcomes = {
  c: { status: 1, stdout: "not ok 1 - pool failing test\n  ---\n  error: 'synthetic'\n  ...\n" + poolTail, stderr: "" },
  e: { status: null, error: new Error("synthetic spawn failure"), stdout: "", stderr: "" },
};

test("pooled runs print, summarise and exit exactly like the 1-job run when gates finish out of order", async t => {
  const sequential = await poolRun(t, { manifest: poolManifest, jobs: 1, outcomes: poolOutcomes });
  assert.equal(typeof sequential.result, "number", "one job keeps the synchronous exit code");
  assert.equal(sequential.code, 1);
  assert.equal(sequential.stderr, "gate process error: synthetic spawn failure\nfailed: c, e\n");
  assert.deepEqual(sequential.summary.gates.map(row => row.status), ["pass", "pass", "fail", "pass", "fail", "pass"]);
  for (const jobs of [2, 3, 6]) {
    // pick: the newest running gate ends first, so completion order is not manifest order.
    const pooled = await poolRun(t, { manifest: poolManifest, jobs, outcomes: poolOutcomes });
    assert.ok(pooled.result instanceof Promise);
    const ends = pooled.log.filter(entry => entry.startsWith("end ")).map(entry => entry.slice(4));
    assert.notDeepEqual(ends, ["a", "b", "c", "d", "e", "f"], "gates really finished out of order with " + jobs + " jobs");
    assert.deepEqual(pooled.log.filter(entry => entry.startsWith("start ")).map(entry => entry.slice(6)), ["a", "b", "c", "d", "e", "f"]);
    assert.equal(pooled.peak, jobs);
    assert.equal(pooled.code, sequential.code);
    assert.equal(pooled.stdout, sequential.stdout);
    assert.equal(pooled.stderr, NO_SUMMARY + sequential.stderr);
    assert.deepEqual(pooled.summary, sequential.summary);
  }
});

test("an exclusive gate never overlaps any other gate, and every gate still starts in manifest order", async t => {
  const manifest = ["a", "b", "X", "c", "d", "e", "Y", "Z", "f", "g"].map(name => [name, ["fixture", name]]);
  const poolSafe = ["a", "b", "c", "d", "e", "f", "g"];
  for (const pick of [list => 0, list => list.length - 1]) {
    const run = await poolRun(t, { manifest, jobs: 3, poolSafe, pick });
    assert.equal(run.code, 0);
    assert.deepEqual(run.violations, []);
    assert.equal(run.peak, 3);
    assert.deepEqual(run.log.filter(entry => entry.startsWith("start ")).map(entry => entry.slice(6)), manifest.map(([name]) => name));
    // X starts only after a and b ended, and c only after X ended.
    for (const [before, after] of [["end a", "start X"], ["end b", "start X"], ["end X", "start c"], ["end e", "start Y"], ["end Y", "start Z"], ["end Z", "start f"]]) {
      assert.ok(run.log.indexOf(before) < run.log.indexOf(after), before + " before " + after);
    }
    assert.equal(run.stdout, manifest.map(([name]) => "ok   " + name + " (0ms)\n").join("") + "all 10 gates ok\n");
  }
  // An empty pool-safe list makes every gate exclusive, so a pooled run then runs strictly one gate at a time.
  const serial = await poolRun(t, { manifest, jobs: 4, poolSafe: [] });
  assert.equal(serial.peak, 1);
  assert.deepEqual(serial.violations, []);
});

test("one failing gate in the middle of a pooled run is reported in its place and fails the run", async t => {
  const manifest = ["a", "b", "c", "d", "e"].map(name => [name, ["fixture", name]]);
  const outcomes = { c: { status: 1, stdout: poolTail, stderr: "" } };
  for (const jobs of [1, 2]) {
    const run = await poolRun(t, { manifest, jobs, outcomes });
    assert.equal(run.code, 1);
    assert.equal(run.stderr, (jobs === 1 ? "" : NO_SUMMARY) + "failed: c\n");
    assert.equal(run.summary.status, "failed");
    assert.deepEqual(run.summary.gates.map(row => row.status), ["pass", "pass", "fail", "pass", "pass"]);
    assert.ok(run.stdout.startsWith("ok   a (0ms)\nok   b (0ms)\nFAIL c (0ms)\n" + poolTail.split("\n").slice(-25).join("\n") + "\nok   d (0ms)\n"));
    assert.doesNotMatch(run.stdout, /gates ok/);
  }
});

test("--from and --tier light select the same gates and print the same lines with 2 jobs", async t => {
  const outcomes = { d: { status: 1, stdout: "boom", stderr: "" } };
  for (const [args, light] of [[["--from", "c"], undefined], [["--tier", "light"], ["b", "d", "f"]]]) {
    const one = await poolRun(t, { manifest: poolManifest, jobs: 1, args, light, outcomes });
    const two = await poolRun(t, { manifest: poolManifest, jobs: 2, args, light, outcomes });
    assert.equal(one.code, 1);
    for (const key of ["code", "stdout"]) assert.equal(two[key], one[key], key);
    assert.equal(two.stderr, NO_SUMMARY + one.stderr);
    assert.deepEqual(two.summary, one.summary);
    assert.deepEqual(two.log.filter(entry => entry.startsWith("start ")), one.log.filter(entry => entry.startsWith("start ")));
  }
});

test("BARK_GATE_JOBS: CI defaults to 2, elsewhere 1, and an explicit whole number wins", () => {
  assert.deepEqual(runner.gateJobs({}), { jobs: 1 });
  assert.deepEqual(runner.gateJobs({ CI: "true" }), { jobs: 2 });
  for (const ci of ["1", "TRUE", "false", ""]) assert.deepEqual(runner.gateJobs({ CI: ci }), { jobs: 1 }, ci);
  assert.deepEqual(runner.gateJobs({ CI: "true", BARK_GATE_JOBS: "1" }), { jobs: 1 });
  assert.deepEqual(runner.gateJobs({ BARK_GATE_JOBS: "3" }), { jobs: 3 });
  assert.deepEqual(runner.gateJobs({ BARK_GATE_JOBS: "16" }), { jobs: 16 });
  // Decimal digits only: leading zeros do not change the value.
  assert.deepEqual(runner.gateJobs({ BARK_GATE_JOBS: "02" }), { jobs: 2 });
  assert.deepEqual(runner.gateJobs({ BARK_GATE_JOBS: "0016" }), { jobs: 16 });
});

test("an invalid BARK_GATE_JOBS is refused with a message and never falls back to any default value", () => {
  for (const value of ["", "0", "000", "17", "100", "99999999999999999999", "-1", "+2", "2.0", "1e1", "0x2", " 2", "2 ", "two", "٢", "∞"]) {
    const pool = runner.gateJobs({ CI: "true", BARK_GATE_JOBS: value });
    assert.equal(pool.jobs, undefined, JSON.stringify(value));
    assert.match(pool.error, /^invalid BARK_GATE_JOBS: expected a whole number from 1 to 16/);
  }
  for (const jobs of [0, 17, 1.5, Number.NaN, "2"]) {
    assert.throws(() => runner.runChecks({ root: tmpdir(), gates: [], synthetic: true, jobs }), RangeError);
  }
});

test("checkAll refuses an invalid pool size like an invalid request: exit 2, old summary gone, nothing runs", async t => {
  const f = fixture(t);
  assert.equal(f.run(), 0);
  for (const value of ["0", "abc"]) {
    f.output.stderr = "";
    const code = runner.checkAll({ env: { CI: "true", BARK_GATE_JOBS: value }, root: join(f.directory, ".."), gates, synthetic: true,
      stderr: { write(text) { f.output.stderr += text; } }, spawn: () => assert.fail("no gate may run") });
    assert.equal(code, 2);
    assert.equal(f.read().status, "invalid");
    assert.equal(f.read().mode, "invalid");
    assert.ok(f.read().gates.every(row => row.status === "not-run"));
    assert.equal(f.output.stderr, "invalid BARK_GATE_JOBS: expected a whole number from 1 to 16 (unset: 2 when CI=true, else 1)\n");
  }
  // The pool size reaches runChecks: CI=true gives a pooled run of 2, no CI a synchronous run of 1.
  const ci = await poolRun(t, { manifest: poolManifest, env: { CI: "true" } });
  assert.ok(ci.result instanceof Promise);
  assert.equal(ci.peak, 2);
  const local = await poolRun(t, { manifest: poolManifest, env: {} });
  assert.equal(typeof local.result, "number");
  assert.equal(local.peak, 1);
  const explicit = await poolRun(t, { manifest: poolManifest, env: { CI: "true", BARK_GATE_JOBS: "4" } });
  assert.equal(explicit.peak, 4);
});

test("BARK_GATE_PART: the two CI parts cover every gate exactly once, and neither reads as a full pass", t => {
  const manifest = [["alpha", ["fixture", "first"]], ["unit tests", ["fixture", "suite"]], ["gamma", ["fixture", "third"]]];
  const root = mkdtempSync(join(tmpdir(), "bark-ci-part-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const run = (env, options = {}) => {
    const calls = [];
    let stdout = "", stderr = "";
    const code = runner.checkAll({ root, gates: manifest, synthetic: true, clock: () => 0, env,
      stdout: { write(text) { stdout += text; } }, stderr: { write(text) { stderr += text; } },
      spawn: (_command, [name]) => { calls.push(name); return { status: 0, stdout: "", stderr: "" }; }, ...options });
    return { code, calls, stdout, stderr, report: JSON.parse(readFileSync(join(root, "dist", "gate-summary.synthetic.json"), "utf8")) };
  };
  const unit = run({ BARK_GATE_PART: "unit" }), rest = run({ BARK_GATE_PART: "gates" });
  assert.deepEqual([unit.code, unit.calls, rest.code, rest.calls], [0, ["suite"], 0, ["first", "third"]]);
  for (const { report } of [unit, rest]) assert.deepEqual([report.mode, report.status], ["part", "partial"]);
  assert.equal(rest.report.gates[1].status, "not-run");
  assert.deepEqual(run({}).calls, ["first", "suite", "third"]);
  // The real manifest: UNIT_GATES exists in it, and the gates part is everything else, in order.
  const names = runner.GATES.map(([name]) => name);
  const started = part => {
    const calls = [];
    runner.runChecks({ root, part, synthetic: true, clock: () => 0, stdout: { write() {} }, stderr: { write() {} },
      spawn: (command, args) => { calls.push([command, ...args].join(" ")); return { status: 0 }; } });
    return calls;
  };
  assert.deepEqual([...started("unit"), ...started("gates")].sort(), runner.GATES.map(([, command]) => command.join(" ")).sort());
  assert.deepEqual(runner.UNIT_GATES, ["unit tests"]);
  assert.ok(runner.UNIT_GATES.every(name => names.includes(name)));
  // Anything else is refused before a gate runs: an unknown part, a part with an argument, a unit gate that is gone.
  for (const [env, options, message] of [
    [{ BARK_GATE_PART: "" }, {}, "invalid BARK_GATE_PART: expected unit or gates (unset: every gate)\n"],
    [{ BARK_GATE_PART: "Unit" }, {}, "invalid BARK_GATE_PART: expected unit or gates (unset: every gate)\n"],
    [{ BARK_GATE_PART: "gates" }, { args: ["--from", "gamma"] }, "invalid gate part: gates\n"],
    [{ BARK_GATE_PART: "gates" }, { unit: ["renamed"] }, "invalid gate part: gates\n"],
    [{ BARK_GATE_PART: "unit" }, { unit: [] }, "invalid gate part: unit\n"],
  ]) {
    const refused = run(env, options);
    assert.deepEqual([refused.code, refused.calls, refused.stderr, refused.report.status], [2, [], message, "invalid"], JSON.stringify(env));
  }
});

test("the check-all command exits 2 on an invalid BARK_GATE_JOBS before any gate runs", t => {
  const root = mkdtempSync(join(tmpdir(), "bark-ci-pool-cli-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const script = fileURLToPath(new URL("./check-all.mjs", import.meta.url));
  const run = spawnSync(process.execPath, [script], { cwd: root, encoding: "utf8", env: { ...process.env, BARK_GATE_JOBS: "many" } });
  assert.equal(run.status, 2);
  assert.equal(run.stdout, "");
  assert.equal(run.stderr, "invalid BARK_GATE_JOBS: expected a whole number from 1 to 16 (unset: 2 when CI=true, else 1)\n");
  const report = JSON.parse(readFileSync(join(root, "dist", "gate-summary.json"), "utf8"));
  assert.equal(report.status, "invalid");
  assert.equal(report.synthetic, false);
});

test("a spawner that throws or rejects fails its gate, and a crash of the pool never reads as a pass", async t => {
  const manifest = ["a", "b", "c"].map(name => [name, ["fixture", name]]);
  const root = mkdtempSync(join(tmpdir(), "bark-ci-pool-crash-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  let stdout = "", stderr = "";
  const sinks = { stdout: { write(text) { stdout += text; } }, stderr: { write(text) { stderr += text; } } };
  const code = await runner.runChecks({ root, gates: manifest, synthetic: true, clock: () => 0, jobs: 2, ...sinks,
    spawn: (_command, [name]) => {
      if (name === "a") throw new Error("synthetic throw");
      return name === "b" ? Promise.reject(new Error("synthetic rejection")) : { status: 0, stdout: "", stderr: "" };
    } });
  assert.equal(code, 1);
  assert.equal(stdout, "FAIL a (0ms)\n\nFAIL b (0ms)\n\nok   c (0ms)\n");
  assert.equal(stderr, NO_SUMMARY + "gate process error: synthetic throw\ngate process error: synthetic rejection\nfailed: a, b\n");
  // A worker that cannot even start (options it cannot clone) fails its gate in the same way. The first run's
  // summary is now the previous one, but its gates are not pool-safe here, so manifest order stays.
  stdout = stderr = "";
  assert.equal(await runner.runChecks({ root, gates: manifest.slice(0, 1), synthetic: true, clock: () => 0, jobs: 2, ...sinks,
    spawn: (command, args, options) => runner.spawnInWorker(command, args, { ...options, notCloneable: () => 0 }) }), 1);
  assert.match(stderr, /^start order: manifest order \(no selected pool-safe gate has a time in dist\/gate-summary\.synthetic\.json\)\ngate process error: .*clone.*\nfailed: a\n$/s);
  // An error inside the runner itself rejects; the summary is left "running", never "passed".
  const crashed = runner.runChecks({ root, gates: manifest, synthetic: true, clock: () => 0, jobs: 2,
    stdout: { write() { throw new Error("synthetic stdout failure"); } }, stderr: sinks.stderr, spawn: () => ({ status: 0 }) });
  await assert.rejects(crashed, /synthetic stdout failure/);
  assert.equal(JSON.parse(readFileSync(join(root, "dist", "gate-summary.synthetic.json"), "utf8")).status, "running");
});

test("the worker spawner returns what spawnSync returns, with the same environment and working directory", async () => {
  const options = () => ({ stdio: "pipe", encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
  const node = process.execPath;
  const probe = "const { createHash } = require('node:crypto');" +
    "const env = Object.entries(process.env).sort(([a], [b]) => a < b ? -1 : 1);" +
    "process.stdout.write(createHash('sha256').update(JSON.stringify([process.cwd(), env])).digest('hex'))";
  const cases = [
    [node, ["-e", "process.stdout.write('out'); process.stderr.write('err')"], options()],
    [node, ["-e", "process.stderr.write('bad'); process.exit(3)"], options()],
    [node, ["-e", probe], options()],
    // The child stays alive after writing; without that it could exit 0 under load before the overflow kill arrives.
    [node, ["-e", "process.stdout.write('x'.repeat(4096)); setTimeout(() => {}, 30_000)"], { ...options(), maxBuffer: 1024 }],
    ["bark-ci13b-no-such-command", [], options()],
  ];
  for (const [command, args, spawnOptions] of cases) {
    const direct = spawnSync(command, args, spawnOptions);
    const pooled = await runner.spawnInWorker(command, args, spawnOptions);
    const label = command + " " + args.join(" ").slice(0, 40);
    for (const key of ["status", "signal", "stdout", "stderr"]) assert.deepEqual(pooled[key], direct[key], label + " " + key);
    assert.equal(pooled.error?.message, direct.error?.message, label + " error");
    if (spawnOptions.maxBuffer === 1024) {
      // Both runs take the kill path: no exit status, SIGTERM, all 4096 bytes kept, ENOBUFS error.
      assert.deepEqual([direct.status, direct.signal, direct.stdout.length], [null, "SIGTERM", 4096], label + " overflow");
      assert.match(direct.error?.message ?? "", /ENOBUFS/, label + " overflow error");
    }
  }
  assert.match(spawnSync(node, ["-e", "process.exit(0)"]).error?.message ?? "none", /^none$/);
});

test("every pool-safe gate exists, once, and the 14 gates traced as shared, serving or timed stay exclusive", () => {
  const names = runner.GATES.map(([name]) => name);
  assert.ok(Object.isFrozen(runner.POOL_SAFE_GATES));
  assert.equal(new Set(runner.POOL_SAFE_GATES).size, runner.POOL_SAFE_GATES.length);
  for (const name of runner.POOL_SAFE_GATES) assert.ok(names.includes(name), name);
  // Why each runs alone: docs/audit/protected-changes.d/ci-13b-check-all-pool-no-workflow.md.
  const exclusive = ["SBOM", "supply chain selftests", "perf-budgets selftests", "perf-budgets", "test hygiene selftests",
    "audit-status", "audit-regressions", "audit regression selftests", "selftest", "unit tests",
    "serve self test", "cli", "validator", "unverified"];
  for (const name of exclusive) {
    assert.ok(names.includes(name), name);
    assert.equal(runner.POOL_SAFE_GATES.includes(name), false, name);
  }
  // The pool-safe list keeps manifest order, so a reader can check it against GATES line by line.
  assert.deepEqual(runner.POOL_SAFE_GATES, names.filter(name => runner.POOL_SAFE_GATES.includes(name)));
  assert.equal(runner.POOL_SAFE_GATES.length + exclusive.length, names.length);
  assert.ok(runner.MAX_GATE_JOBS === 16);
});

// ci-21 (T3 17 Dec 2026): a pooled run starts its pool-safe gates longest first, by the times in the summary it
// replaces, and its exclusive gates last. Synthetic manifests, summaries and spawners only; no gate command runs.

// A previous summary exactly as runChecks writes it for a synthetic run, from [name, status, elapsedMs] rows.
function previousFixture(rows, changes = {}) {
  return { schemaVersion: 1, synthetic: true, mode: "full", status: "passed", qualification: "not-evaluated",
    gates: rows.map(([name, status, elapsedMs]) => ({ name, status, elapsedMs })), ...changes };
}

function writePrevious(root, content, file = "gate-summary.synthetic.json") {
  mkdirSync(join(root, "dist"), { recursive: true });
  writeFileSync(join(root, "dist", file), typeof content === "string" ? content : JSON.stringify(content, null, 2) + "\n");
}

// The summary as JSON text, padded with trailing spaces (still valid JSON) to exactly `bytes` bytes.
function padded(value, bytes) {
  const text = JSON.stringify(value);
  return text + " ".repeat(bytes - Buffer.byteLength(text));
}

const orderManifest = ["a", "b", "X", "c", "d", "Y", "e", "f"].map(name => [name, ["fixture", name]]);
const orderSafe = ["a", "b", "c", "d", "e", "f"];
// b and c tie at 50 ms, e did not run, f has no row, X's time moves no exclusive gate and "gone" left the manifest.
const orderPrevious = previousFixture([["a", "pass", 10], ["b", "pass", 50], ["X", "pass", 999], ["c", "fail", 50],
  ["d", "pass", 5], ["Y", "pass", 1], ["e", "not-run", null], ["gone", "pass", 500]], { status: "failed" });
const LONGEST_FIRST = "start order: pool-safe longest first by dist/gate-summary.synthetic.json (4 of 6 timed), exclusive last\n";

test("pooled runs start longest first from the previous summary and still print and exit like 1 job", async t => {
  const outcomes = {
    c: { status: 1, stdout: poolTail, stderr: "" },
    e: { status: null, error: new Error("synthetic spawn failure"), stdout: "", stderr: "" },
  };
  const prepare = root => writePrevious(root, orderPrevious);
  const one = await poolRun(t, { manifest: orderManifest, jobs: 1, poolSafe: orderSafe, outcomes, prepare });
  // One job never reads the previous summary: manifest order and no start-order line.
  assert.deepEqual(startedNames(one), orderManifest.map(([name]) => name));
  assert.equal(one.code, 1);
  assert.equal(one.stderr, "gate process error: synthetic spawn failure\nfailed: c, e\n");
  assert.deepEqual(one.summary.gates.map(row => row.status), ["pass", "pass", "pass", "fail", "pass", "pass", "fail", "pass"]);
  for (const [ending, pick] of [["newest", list => list.length - 1], ["oldest", () => 0]]) {
    for (const jobs of [2, 3]) {
      const run = await poolRun(t, { manifest: orderManifest, jobs, poolSafe: orderSafe, outcomes, pick, prepare });
      const label = jobs + " jobs, " + ending + " running gate ends first";
      // b and c take 50 ms each and keep manifest order. Then a, d, the untimed e and f, and last X and Y.
      assert.deepEqual(startedNames(run), ["b", "c", "a", "d", "e", "f", "X", "Y"], label);
      assert.notDeepEqual(endedNames(run), orderManifest.map(([name]) => name), label);
      assert.deepEqual(run.violations, [], label);
      assert.equal(run.peak, jobs, label);
      for (const name of orderSafe) assert.ok(run.log.indexOf("end " + name) < run.log.indexOf("start X"), label + ", " + name);
      assert.ok(run.log.indexOf("end X") < run.log.indexOf("start Y"), label);
      // The failing gate c and the spawn failure of e are reported in their places, and the run fails.
      assert.equal(run.code, one.code, label);
      assert.equal(run.stdout, one.stdout, label);
      assert.equal(run.stderr, LONGEST_FIRST + one.stderr, label);
      assert.deepEqual(run.summary, one.summary, label);
    }
  }
});

test("without usable times a pooled run keeps manifest order and names the reason", async t => {
  const manifest = ["a", "X", "b", "c"].map(name => [name, ["fixture", name]]);
  const poolSafe = ["a", "b", "c"];
  const good = previousFixture([["a", "pass", 1], ["X", "pass", 9], ["b", "pass", 2], ["c", "fail", 3]], { status: "failed" });
  const one = await poolRun(t, { manifest, jobs: 1, poolSafe });
  // Control: the untouched fixture does reorder, so each case below must fall back for its own reason.
  const control = await poolRun(t, { manifest, jobs: 2, poolSafe, prepare: root => writePrevious(root, good) });
  assert.deepEqual(startedNames(control), ["c", "b", "a", "X"]);
  const file = "previous dist/gate-summary.synthetic.json";
  const mismatch = file + " does not match the gate summary schema";
  const untimed = "no selected pool-safe gate has a time in dist/gate-summary.synthetic.json";
  const unreadable = file + " is oversized or not a regular file";
  const changed = change => root => {
    const value = structuredClone(good);
    change(value);
    writePrevious(root, value);
  };
  const cases = [
    ["no file", () => {}, "no previous dist/gate-summary.synthetic.json"],
    ["empty file", root => writePrevious(root, ""), file + " is not JSON"],
    ["cut short", root => writePrevious(root, JSON.stringify(good).slice(0, -1)), file + " is not JSON"],
    ["null", root => writePrevious(root, "null"), mismatch],
    ["a list", root => writePrevious(root, "[]"), mismatch],
    ["a number", root => writePrevious(root, "7"), mismatch],
    ["schema version 2", changed(value => { value.schemaVersion = 2; }), mismatch],
    ["schema version as text", changed(value => { value.schemaVersion = "1"; }), mismatch],
    ["written by a real run", changed(value => { value.synthetic = false; }), mismatch],
    ["an extra field", changed(value => { value.extra = 1; }), mismatch],
    ["no qualification", changed(value => { delete value.qualification; }), mismatch],
    ["an unknown mode", changed(value => { value.mode = "fast"; }), mismatch],
    ["an unknown status", changed(value => { value.status = "done"; }), mismatch],
    ["another qualification", changed(value => { value.qualification = "qualified"; }), mismatch],
    ["gates as an object", changed(value => { value.gates = {}; }), mismatch],
    ["a null row", changed(value => { value.gates[1] = null; }), mismatch],
    ["a row with an extra field", changed(value => { value.gates[1].note = "x"; }), mismatch],
    ["a row without a time", changed(value => { delete value.gates[1].elapsedMs; }), mismatch],
    ["an unknown row status", changed(value => { value.gates[1].status = "skipped"; }), mismatch],
    ["a time for a gate that did not run", changed(value => { value.gates[1].status = "not-run"; }), mismatch],
    ["no time for a gate that ran", changed(value => { value.gates[1].elapsedMs = null; }), mismatch],
    ["a negative time", changed(value => { value.gates[1].elapsedMs = -1; }), mismatch],
    ["a fractional time", changed(value => { value.gates[1].elapsedMs = 1.5; }), mismatch],
    ["a time as text", changed(value => { value.gates[1].elapsedMs = "9"; }), mismatch],
    ["a time past the safe integers", changed(value => { value.gates[1].elapsedMs = 2 ** 53; }), mismatch],
    ["a name that is not text", changed(value => { value.gates[1].name = 7; }), mismatch],
    ["a repeated name", changed(value => { value.gates[2].name = "a"; }), mismatch],
    ["no gate ran", root => writePrevious(root, previousFixture(manifest.map(([name]) => [name, "not-run", null]),
      { mode: "invalid", status: "invalid" })), untimed],
    ["only an exclusive gate timed", root => writePrevious(root, previousFixture([["X", "pass", 9]])), untimed],
    ["only gates that left the manifest", root => writePrevious(root, previousFixture([["old", "pass", 5]])), untimed],
    ["a link to a good summary", root => {
      writePrevious(root, good, "elsewhere.json");
      symlinkSync("elsewhere.json", join(root, "dist", "gate-summary.synthetic.json"));
    }, unreadable],
    ["one byte over 1 MiB", root => writePrevious(root, padded(good, 1024 * 1024 + 1)), unreadable],
  ];
  for (const [label, prepare, reason] of cases) {
    const run = await poolRun(t, { manifest, jobs: 2, poolSafe, prepare });
    assert.equal(run.stderr, "start order: manifest order (" + reason + ")\n" + one.stderr, label);
    assert.deepEqual(startedNames(run), ["a", "X", "b", "c"], label);
    assert.equal(run.code, one.code, label);
    assert.equal(run.stdout, one.stdout, label);
    assert.deepEqual(run.summary, one.summary, label);
  }
  // A summary of exactly 1 MiB is still read.
  const edge = await poolRun(t, { manifest, jobs: 2, poolSafe, prepare: root => writePrevious(root, padded(good, 1024 * 1024)) });
  assert.deepEqual(startedNames(edge), ["c", "b", "a", "X"]);
});

test("previousSummary reads only a regular file and names the code of a failed lookup", t => {
  const root = mkdtempSync(join(tmpdir(), "bark-ci-previous-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const synthetic = "dist/gate-summary.synthetic.json";
  // A directory where the summary belongs is never read.
  mkdirSync(join(root, synthetic), { recursive: true });
  assert.deepEqual(runner.previousSummary(root, true), { file: synthetic, reason: "previous " + synthetic + " is oversized or not a regular file" });
  // If dist is a file, the lookup fails with ENOTDIR, and that is not reported as a missing summary.
  const flat = mkdtempSync(join(tmpdir(), "bark-ci-previous-flat-"));
  t.after(() => rmSync(flat, { recursive: true, force: true }));
  writeFileSync(join(flat, "dist"), "");
  assert.deepEqual(runner.previousSummary(flat, true), { file: synthetic, reason: "previous " + synthetic + " is unreadable (ENOTDIR)" });
  // A real run reads dist/gate-summary.json and accepts only a real run's summary there.
  writePrevious(root, previousFixture([["a", "pass", 7], ["b", "not-run", null]], { synthetic: false }), "gate-summary.json");
  assert.deepEqual(runner.previousSummary(root, false), { file: "dist/gate-summary.json", times: [["a", 7]] });
  writePrevious(root, previousFixture([["a", "pass", 7]]), "gate-summary.json");
  assert.deepEqual(runner.previousSummary(root, false),
    { file: "dist/gate-summary.json", reason: "previous dist/gate-summary.json does not match the gate summary schema" });
  assert.deepEqual(runner.previousSummary(join(root, "missing"), false), { file: "dist/gate-summary.json", reason: "no previous dist/gate-summary.json" });
});

test("the next pooled run orders its gates by the summary this runner wrote, whatever shape it has", async t => {
  const durations = { a: 3, b: 40, X: 700, c: 12, d: 12 };
  const manifest = Object.keys(durations).map(name => [name, ["fixture", name]]);
  const quiet = { write() {} };
  // A 1-job run, where each gate takes durations[name] ms, writes the summary for the pooled run.
  const prepare = root => {
    let now = 0;
    assert.equal(runner.runChecks({ root, gates: manifest, synthetic: true, clock: () => now, stdout: quiet, stderr: quiet,
      spawn: (_command, [name]) => { now += durations[name]; return { status: name === "c" ? 1 : 0 }; } }), 1);
  };
  const run = await poolRun(t, { manifest, jobs: 2, poolSafe: ["a", "b", "c", "d"], prepare });
  // b (40 ms), then c and d (12 ms each, manifest order), then a (3 ms), then the exclusive X.
  assert.deepEqual(startedNames(run), ["b", "c", "d", "a", "X"]);
  assert.equal(run.stderr, "start order: pool-safe longest first by dist/gate-summary.synthetic.json (4 of 4 timed), exclusive last\n");
  // Every summary the runner leaves behind is accepted: passed, failed, partial (--from and --tier light),
  // invalid, and "running", which is what an interrupted run leaves.
  const texts = [];
  for (const synthetic of [true, false]) {
    const root = mkdtempSync(join(tmpdir(), "bark-ci-shapes-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const read = () => readFileSync(join(root, "dist", synthetic ? "gate-summary.synthetic.json" : "gate-summary.json"), "utf8");
    for (const [args, failing] of [[[], ""], [[], "b"], [["--from", "c"], ""], [["--tier", "light"], ""], [["--from", "zz"], ""]]) {
      runner.runChecks({ root, gates: manifest, args, light: ["a", "X"], synthetic, clock: () => 0, stdout: quiet, stderr: quiet,
        spawn: (_command, [name]) => { texts.push([synthetic, read()]); return { status: name === failing ? 1 : 0 }; } });
      texts.push([synthetic, read()]);
    }
  }
  const seen = new Set();
  for (const [synthetic, text] of texts) {
    const value = JSON.parse(text);
    seen.add(value.mode + " " + value.status);
    const times = value.gates.filter(row => row.status !== "not-run").map(row => [row.name, row.elapsedMs]);
    assert.deepEqual(runner.recordedGateTimes(text, synthetic), { times }, text);
    assert.deepEqual(runner.recordedGateTimes(text, !synthetic), { reason: "does not match the gate summary schema" }, text);
  }
  assert.deepEqual([...seen].sort(), ["full failed", "full passed", "full running", "invalid invalid", "light partial",
    "light running", "partial partial", "partial running"]);
});

test("startOrder orders only the selected gates and keeps manifest order wherever no time decides", () => {
  const gates = ["a", "X", "b", "c", "Y", "d"].map(name => [name, ["fixture", name]]);
  const poolSafe = ["a", "b", "c", "d"];
  const file = "dist/gate-summary.synthetic.json";
  const previous = { file, times: [["d", 30], ["c", 20], ["a", 20], ["X", 99], ["zz", 50]] };
  // d at 30 ms, then a and c at 20 ms (manifest order), then b without a time, then X and Y.
  assert.deepEqual(runner.startOrder([0, 1, 2, 3, 4, 5], gates, poolSafe, previous),
    { starts: [5, 0, 3, 2, 1, 4], note: "pool-safe longest first by " + file + " (3 of 4 timed), exclusive last" });
  // A --from c selection (c, Y, d) is ordered within itself.
  assert.deepEqual(runner.startOrder([3, 4, 5], gates, poolSafe, previous).starts, [5, 3, 4]);
  // Only untimed pool-safe gates and exclusive gates selected: manifest order, with the reason.
  assert.deepEqual(runner.startOrder([1, 2, 4], gates, poolSafe, previous),
    { starts: [1, 2, 4], note: "manifest order (no selected pool-safe gate has a time in " + file + ")" });
  // Equal times keep manifest order among the pool-safe gates.
  const even = { file, times: gates.map(([name]) => [name, 0]) };
  assert.deepEqual(runner.startOrder([0, 1, 2, 3, 4, 5], gates, poolSafe, even).starts, [0, 2, 3, 5, 1, 4]);
  // No times at all: the selection as given, and the reason passed through.
  assert.deepEqual(runner.startOrder([0, 1, 2], gates, poolSafe, { file, reason: "no previous " + file }),
    { starts: [0, 1, 2], note: "manifest order (no previous " + file + ")" });
});

test("a 1-job run never reads the previous summary, and a pooled run reads it once, before it is replaced", async t => {
  const root = mkdtempSync(join(tmpdir(), "bark-ci-previous-spy-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const summary = join(root, "dist", "gate-summary.synthetic.json");
  // A spy that calls the real readFileSync; syncing the builtin exports lets check-all's own import see it.
  const read = t.mock.method(fs, "readFileSync");
  syncBuiltinESMExports();
  try {
    for (const jobs of [1, 2]) {
      writePrevious(root, orderPrevious);
      read.mock.resetCalls();
      let stderr = "";
      const code = await runner.runChecks({ root, gates: orderManifest, synthetic: true, clock: () => 0, jobs, poolSafe: orderSafe,
        stdout: { write() {} }, stderr: { write(text) { stderr += text; } }, spawn: () => ({ status: 0, stdout: "", stderr: "" }) });
      assert.equal(code, 0);
      assert.equal(read.mock.calls.filter(call => call.arguments[0] === summary).length, jobs === 1 ? 0 : 1, jobs + " jobs");
      // The pooled run got the old times, so it read the file before summaryWriter replaced it.
      assert.equal(stderr, jobs === 1 ? "" : LONGEST_FIRST, jobs + " jobs");
    }
  } finally {
    read.mock.restore();
    syncBuiltinESMExports();
  }
});

test("an invalid pooled request writes no start-order line and still discards the previous summary", async t => {
  for (const [args, message] of [[["--from", "zz"], "unknown gate: zz\n"], [["--tier", "heavy"], "unknown tier: heavy\n"]]) {
    const run = await poolRun(t, { manifest: orderManifest, jobs: 2, poolSafe: orderSafe, args, prepare: root => writePrevious(root, orderPrevious) });
    assert.equal(run.code, 2);
    assert.deepEqual(run.log, []);
    assert.equal(run.stdout, "");
    assert.equal(run.stderr, message);
    assert.equal(run.summary.status, "invalid");
    assert.ok(run.summary.gates.every(row => row.status === "not-run" && row.elapsedMs === null));
  }
});
