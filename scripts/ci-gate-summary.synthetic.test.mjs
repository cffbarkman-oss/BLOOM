import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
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
async function poolRun(t, { manifest, jobs, poolSafe = manifest.map(([name]) => name), outcomes = {}, pick = list => list.length - 1, args = [], env, light }) {
  const root = mkdtempSync(join(tmpdir(), "bark-ci-pool-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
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
    assert.equal(pooled.stderr, sequential.stderr);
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
    assert.equal(run.stderr, "failed: c\n");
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
    for (const key of ["code", "stdout", "stderr"]) assert.equal(two[key], one[key], key);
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
  assert.equal(stderr, "gate process error: synthetic throw\ngate process error: synthetic rejection\nfailed: a, b\n");
  // A worker that cannot even start (options it cannot clone) fails its gate in the same way.
  stdout = stderr = "";
  assert.equal(await runner.runChecks({ root, gates: manifest.slice(0, 1), synthetic: true, clock: () => 0, jobs: 2, ...sinks,
    spawn: (command, args, options) => runner.spawnInWorker(command, args, { ...options, notCloneable: () => 0 }) }), 1);
  assert.match(stderr, /^gate process error: .*clone.*\nfailed: a\n$/s);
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

test("every pool-safe gate exists, once, and the 15 gates traced as shared, serving or timed stay exclusive", () => {
  const names = runner.GATES.map(([name]) => name);
  assert.ok(Object.isFrozen(runner.POOL_SAFE_GATES));
  assert.equal(new Set(runner.POOL_SAFE_GATES).size, runner.POOL_SAFE_GATES.length);
  for (const name of runner.POOL_SAFE_GATES) assert.ok(names.includes(name), name);
  // Why each runs alone: docs/audit/protected-changes.d/ci-13b-check-all-pool-no-workflow.md.
  const exclusive = ["SBOM", "supply chain selftests", "perf-budgets selftests", "perf-budgets", "test hygiene selftests",
    "audit-status", "audit-regressions", "audit regression selftests", "selftest", "system tests", "unit tests",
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
