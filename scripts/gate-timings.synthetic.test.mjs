// w15-17: the gate-timing summary, the untimed-command list and the failure exit code of gate-timings.mjs.
// Runners, clocks and durations are synthetic. No repository gate runs here. The command-line tests copy
// the script into a temporary tree where every gate is a one-line stub.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { GATES } from "./check-all.mjs";
import { ciCommands, findUntimedCommands, formatReport, gates, runGateTimings, summarizeTimings } from "./gate-timings.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = path => readFileSync(join(ROOT, path), "utf8");
const ok = { status: 0, signal: null };
const timed = (name, ms, result = ok) => ({ name, ms, result });

// A clock that advances by the next duration (in ms) between the two reads around each gate.
function clockOf(...durations) {
  let now = 1_000_000_000n;
  let reads = 0;
  return () => {
    if (reads++ % 2 === 1) now += BigInt(durations[(reads - 2) / 2] * 1e6);
    return now;
  };
}

test("summary: sums every duration and orders the rows slowest first", () => {
  assert.deepEqual(summarizeTimings([timed("fast", 1.25), timed("slow", 300.5), timed("middle", 20)]), {
    rows: [
      { name: "slow", ms: 300.5, exit: "0", ok: true },
      { name: "middle", ms: 20, exit: "0", ok: true },
      { name: "fast", ms: 1.25, exit: "0", ok: true },
    ],
    totalMs: 321.75,
    failed: 0,
    exitCode: 0,
  });
});

test("summary: any run order gives one report, even with ties or bad durations in it", () => {
  // the sum 0.1 + 0.2 + 0.3 depends on the order of addition, so the total must not follow the run order
  const cases = [
    [timed("b", 0.1), timed("a", 0.2), timed("d", 0.3), timed("c", 0.2)],
    [timed("b", NaN), timed("a", -1), timed("d", 5), timed("c", 5)],
  ];
  const permutations = list => list.length < 2 ? [list]
    : list.flatMap((item, at) => permutations(list.toSpliced(at, 1)).map(rest => [item, ...rest]));
  const orders = [["d", "a", "c", "b"], ["a", "b", "c", "d"]];
  for (const [index, runs] of cases.entries()) {
    const expected = summarizeTimings(runs);
    assert.deepEqual(expected.rows.map(row => row.name), orders[index]);
    const all = permutations(runs);
    assert.equal(all.length, 24);
    for (const order of all) assert.deepEqual(summarizeTimings(order), expected);
  }
});

test("summary: a zero duration is a valid measurement", () => {
  const summary = summarizeTimings([timed("instant", 0)]);
  assert.deepEqual([summary.rows[0].ms, summary.totalMs, summary.exitCode], [0, 0, 0]);
});

test("summary: an invalid duration fails its gate and leaves no total", () => {
  for (const ms of [NaN, -0.001, -5, Infinity, -Infinity, undefined, null, "12", 12n]) {
    const summary = summarizeTimings([timed("good", 7), timed("bad", ms)]);
    assert.deepEqual(summary.rows[0], { name: "bad", ms: null, exit: "0", ok: false }, String(ms));
    assert.deepEqual([summary.totalMs, summary.failed, summary.exitCode], [null, 1, 1], String(ms));
  }
});

test("summary: only a clean zero exit passes and the row names the reason why", () => {
  const cases = [
    [{ status: 1, signal: null }, "1"],
    [{ status: 137, signal: null }, "137"],
    [{ status: null, signal: "SIGKILL" }, "SIGKILL"],
    [{ status: 0, signal: "SIGTERM" }, "SIGTERM"],
    [{ status: null, signal: "SIGTERM", error: Object.assign(new Error("synthetic"), { code: "ENOBUFS" }) }, "ENOBUFS"],
    [{ status: 0, signal: null, error: new Error("synthetic") }, "error"],
    [{ status: null, signal: null }, "unknown"],
    [{ status: "0", signal: null }, "unknown"],
    [{}, "unknown"],
    [undefined, "unknown"],
    [null, "unknown"],
  ];
  for (const [result, exit] of cases) {
    // timed() would replace undefined with the clean result, so the run is written out
    const summary = summarizeTimings([timed("good", 1), { name: "bad", ms: 2, result }]);
    assert.deepEqual(summary.rows[0], { name: "bad", ms: 2, exit, ok: false });
    // the time a failed gate took still counts
    assert.deepEqual([summary.totalMs, summary.failed, summary.exitCode], [3, 1, 1], exit);
  }
});

test("summary: no timed gate at all is a failure", () => {
  const summary = summarizeTimings([]);
  assert.deepEqual(summary, { rows: [], totalMs: 0, failed: 0, exitCode: 1 });
  assert.match(formatReport(summary, []), /\nno gates timed$/u);
});

test("runner: gets each gate's arguments in order and is timed by the injected clock", () => {
  const calls = [];
  const summary = runGateTimings({
    timed: [["one", ["a.mjs", "--check"]], ["two", ["b.mjs"]]],
    run: args => { calls.push(args); return ok; },
    clock: clockOf(2.5, 40),
  });
  assert.deepEqual(calls, [["a.mjs", "--check"], ["b.mjs"]]);
  assert.deepEqual(summary.rows.map(row => [row.name, row.ms]), [["two", 40], ["one", 2.5]]);
  assert.deepEqual([summary.totalMs, summary.exitCode], [42.5, 0]);
});

test("runner: a gate that throws, dies or fails neither passes nor stops the others", () => {
  const outcomes = {
    "throws.mjs": () => { throw Object.assign(new Error("synthetic"), { code: "ENOENT" }); },
    "throws-nothing.mjs": () => { throw undefined; },
    "killed.mjs": () => ({ status: null, signal: "SIGSEGV" }),
    "fails.mjs": () => ({ status: 3, signal: null }),
    "passes.mjs": () => ok,
  };
  const summary = runGateTimings({
    timed: Object.keys(outcomes).map(script => [script, [script]]),
    run: ([script]) => outcomes[script](),
    clock: clockOf(5, 4, 3, 2, 1),
  });
  assert.deepEqual(summary.rows.map(row => [row.name, row.exit, row.ok]), [
    ["throws.mjs", "ENOENT", false],
    ["throws-nothing.mjs", "unknown", false],
    ["killed.mjs", "SIGSEGV", false],
    ["fails.mjs", "3", false],
    ["passes.mjs", "0", true],
  ]);
  assert.deepEqual([summary.totalMs, summary.failed, summary.exitCode], [15, 4, 1]);
});

test("runner: a clock that runs backwards fails the gate", () => {
  const summary = runGateTimings({ timed: [["back", ["a.mjs"]]], run: () => ok, clock: clockOf(-1) });
  assert.deepEqual([summary.rows[0].ms, summary.totalMs, summary.exitCode], [null, null, 1]);
});

test("untimed commands: whole commands are compared and each is listed once", () => {
  const commands = ["npm ci", "node a.mjs", "npm test", "node a.mjs --check", "node b.mjs", "npm test"];
  assert.deepEqual(findUntimedCommands(commands, [["a", ["a.mjs", "--check"]], ["b", ["b.mjs"]]]),
    ["npm ci", "node a.mjs", "npm test"]);
  assert.deepEqual(findUntimedCommands([], [["a", ["a.mjs"]]]), []);
  assert.deepEqual(findUntimedCommands(["npm ci"], []), ["npm ci"]);
});

test("untimed commands: the real CI list matches the described one", () => {
  const commands = ciCommands(read(".github/workflows/ci.yml"));
  // docs/verification.json is written by hand, so it checks the derived list on its own
  const described = JSON.parse(read("docs/verification.json")).entries.map(entry => entry.command);
  assert.deepEqual([...new Set(commands)].sort(), [...new Set(described)].sort());
  const untimed = findUntimedCommands(commands);
  assert.equal(untimed.length, new Set(commands).size - gates.length);
  // the direct job steps count too, even where a gate runs the same script
  for (const command of ["npm ci", "npm run build", "npm test", "node scripts/e2e.mjs"]) assert.ok(untimed.includes(command), command);
  assert.ok(!untimed.includes("node scripts/e2e.mjs --dry-run --check"));
});

test("untimed commands: a new gate shows up, and an invalid workflow is refused", () => {
  const workflow = read(".github/workflows/ci.yml");
  const added = ciCommands(workflow, [...GATES, ["synthetic", ["node", "scripts/synthetic.mjs"]]]);
  assert.equal(findUntimedCommands(added).at(-1), "node scripts/synthetic.mjs");
  for (const source of ["", "jobs: {}\n", workflow.replace("run: npm test", "run: npm test || true")]) {
    assert.throws(() => ciCommands(source));
  }
});

test("timed gates: verify-index.mjs still reads the whole list as text", () => {
  // the same split and pattern as scripts/verify-index.mjs, which derives the documented count from them
  const block = read("scripts/gate-timings.mjs").split("const gates = [")[1].split("];")[0];
  const names = [...block.matchAll(/\["([a-z0-9-]+)", \[([^\]]+)\]\]/g)].map(match => match[1]);
  assert.deepEqual(names, gates.map(([name]) => name));
  assert.ok(names.length > 0);
});

test("report: the passing layout is fixed to the byte", () => {
  const summary = summarizeTimings([timed("index", 12.4), timed("verify-index", 1234.5678)]);
  assert.equal(formatReport(summary, ["npm ci", "npm test"]), [
    "gate                 ms  exit",
    "verify-index       1235  0",
    "index                12  0",
    "                   1247  total",
    "",
    "not timed: npm ci | npm test",
  ].join("\n"));
});

test("report: a failed run shows the reason, not a made-up number", () => {
  const summary = summarizeTimings([timed("cli", 9, { status: null, signal: "SIGKILL" }), timed("map", NaN), timed("index", 4)]);
  assert.equal(formatReport(summary, ["npm ci"]), [
    "gate                 ms  exit",
    "map             invalid  0",
    "cli                   9  SIGKILL",
    "index                 4  0",
    "                invalid  total",
    "",
    "2 gate(s) failed; timings above include the failure",
  ].join("\n"));
});

// The real command line in a temporary tree. The copied scripts are real and the gate scripts are stubs.
function commandLine(t, stubs = {}, workflow = read(".github/workflows/ci.yml")) {
  const root = mkdtempSync(join(tmpdir(), "bark-gate-timings-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "scripts"));
  for (const [, [script]] of gates) writeFileSync(join(root, script), stubs[script] ?? "");
  for (const name of ["gate-timings", "check-all", "ci-workflow-schema"]) {
    copyFileSync(join(ROOT, "scripts", name + ".mjs"), join(root, "scripts", name + ".mjs"));
  }
  mkdirSync(join(root, ".github/workflows"), { recursive: true });
  writeFileSync(join(root, ".github/workflows/ci.yml"), workflow);
  return (args = ["scripts/gate-timings.mjs"]) => spawnSync(process.execPath, args, { cwd: root, encoding: "utf8" });
}
const exits = stdout => Object.fromEntries([...stdout.matchAll(/^([a-z0-9-]+) +\d+ {2}(\S+)$/gmu)].map(match => [match[1], match[2]]));

test("command line: clean stub gates exit 0 and end with the untimed commands", t => {
  const run = commandLine(t)();
  assert.equal(run.stderr, "");
  assert.equal(run.status, 0);
  assert.deepEqual(exits(run.stdout), Object.fromEntries(gates.map(([name]) => [name, "0"])));
  assert.ok(run.stdout.endsWith("\n\nnot timed: " + findUntimedCommands(ciCommands(read(".github/workflows/ci.yml"))).join(" | ") + "\n"));
});

test("command line: a failing and a killed gate exit 1 with both reasons", t => {
  const run = commandLine(t, {
    "scripts/claims.mjs": "process.exitCode = 7;",
    "scripts/cli-check.mjs": 'process.kill(process.pid, "SIGKILL"); setInterval(() => {}, 1000);',
  })();
  assert.equal(run.status, 1);
  assert.deepEqual(exits(run.stdout), { ...Object.fromEntries(gates.map(([name]) => [name, "0"])), claims: "7", cli: "SIGKILL" });
  assert.ok(run.stdout.endsWith("\n\n2 gate(s) failed; timings above include the failure\n"));
});

test("command line: an invalid workflow exits non-zero before any gate runs", t => {
  const run = commandLine(t, {}, "jobs: {}\n")();
  assert.notEqual(run.status, 0);
  assert.equal(run.stdout, "");
});

test("import: loading the module runs no gate, prints nothing and needs no script path", t => {
  const cli = commandLine(t, Object.fromEntries(gates.map(([, [script]]) => [script, 'import { writeFileSync } from "node:fs"; writeFileSync("ran", "");'])));
  const run = cli(["--input-type=module", "--eval", 'await import("./scripts/gate-timings.mjs"); const { existsSync } = await import("node:fs"); if (existsSync("ran")) process.exitCode = 1;']);
  assert.deepEqual([run.status, run.stdout, run.stderr], [0, "", ""]);
  // the same stubs do leave the marker when the script itself is run, so the check above can fail
  assert.equal(cli().status, 0);
  assert.equal(cli(["--eval", 'process.exitCode = require("node:fs").existsSync("ran") ? 0 : 1']).status, 0);
});
