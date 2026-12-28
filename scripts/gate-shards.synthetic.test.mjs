// synthetic: true
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { GATES, checkAll, runChecks } from "./check-all.mjs";
import { UNIT_GATE, UNIT_SHARDS, judge, planGates, runShard, shardNames } from "./gate-shards.mjs";
import { FILE_SECONDS, applyTestShard, listDigest, partition, partitionDigest, readShardNote, testShard } from "./test-shards.mjs";

const WRAPPER = fileURLToPath(new URL("./with-tmpdir.mjs", import.meta.url));
const PERF = { false: { BARK_PERF_RUN: "0" }, true: { BARK_PERF_RUN: "1" } };
const sink = () => {
  const out = { text: "" };
  return { out, write: text => { out.text += text; } };
};
function folder(t) {
  const root = mkdtempSync(join(tmpdir(), "bark-gate-shards.synthetic."));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
const NODE_TEST = ["--test", "--test-reporter=tap"];
const FILES = Array.from({ length: 40 }, (_, at) => "t/" + String(at).padStart(2, "0") + ".test.mjs");
const nameOf = (command, args) => GATES.find(([, gate]) => JSON.stringify(gate) === JSON.stringify([command, ...args]))[0];

/** A fake gate process for the real manifest: `red` maps a gate to its output, everything else passes quietly. */
const gateProcess = (red = {}, seen = []) => (command, args, options) => {
  const name = nameOf(command, args);
  const part = options.env?.BARK_TEST_SHARD;
  seen.push([name, part]);
  if (Object.hasOwn(red, name)) return { status: 1, stdout: red[name], stderr: "" };
  if (name === UNIT_GATE) {
    const env = { BARK_TEST_SHARD: part };
    return { status: 0, stdout: "> pretest\n" + applyTestShard("node", NODE_TEST.concat(FILES), env).note + "\nTAP version 13\n", stderr: "" };
  }
  return { status: 0, stdout: name === "perf-budgets" ? "perf-budgets: synthetic report\n" : "quiet", stderr: "" };
};

/** Every shard of a run, each in its own folder, as the CI artifacts arrive. */
async function runAll(root, { perf = false, spawn = gateProcess(), skip = [] } = {}) {
  const codes = {};
  for (const shard of shardNames(perf)) {
    if (skip.includes(shard)) continue;
    const machine = join(root, "machine-" + shard);
    mkdirSync(machine);
    codes[shard] = await runShard(shard, { root: machine, env: PERF[perf], spawn, jobs: 4, node: 22, synthetic: true, stdout: sink(), stderr: sink() });
    cpSync(join(machine, "dist/gate-shard.json"), join(root, "gate-shard-node-22-" + shard, "gate-shard.json"));
  }
  return codes;
}
function verdict(root, { perf = false } = {}) {
  const stdout = sink(), stderr = sink();
  const code = judge(root, { root, env: PERF[perf], node: 22, synthetic: true, stdout, stderr });
  const summary = JSON.parse(readFileSync(join(root, "dist/gate-summary.synthetic.json"), "utf8"));
  return { code, stdout: stdout.out.text, stderr: stderr.out.text, summary, red: summary.gates.filter(gate => gate.status !== "pass").map(gate => gate.name) };
}
const withoutTimes = text => text.replace(/\(\d+ms\)/g, "(ms)");

test("the plan runs every gate once and the unit suite once per part", () => {
  for (const perf of [false, true]) {
    const plan = planGates(perf);
    assert.deepEqual(Object.keys(plan), shardNames(perf));
    const placed = Object.values(plan).flat();
    for (const [name] of GATES) assert.equal(placed.filter(value => value === name).length, name === UNIT_GATE ? UNIT_SHARDS : 1, name);
    assert.equal(placed.length, GATES.length + UNIT_SHARDS - 1);
    for (const names of Object.values(plan)) assert.ok(names.length > 0);
  }
  assert.deepEqual(planGates(true).perf, ["perf-budgets"]);
  assert.ok(planGates(false).cli.includes("perf-budgets"));
  // A gate nobody placed is not lost.
  assert.ok(planGates(false, [...GATES, ["brand new", ["node", "scripts/new.mjs"]]]).pool.includes("brand new"));
});

test("a green run merges to the output and summary of one unsharded run", async t => {
  for (const perf of [false, true]) {
    const root = folder(t), seen = [];
    const codes = await runAll(root, { perf, spawn: gateProcess({}, seen) });
    assert.deepEqual(new Set(Object.values(codes)), new Set([0]));
    assert.deepEqual(seen.filter(([, part]) => part !== undefined).sort(), Array.from({ length: UNIT_SHARDS }, (_, at) => [UNIT_GATE, at + 1 + "/" + UNIT_SHARDS]));
    const merged = verdict(root, { perf });
    const stdout = sink(), stderr = sink();
    const single = folder(t);
    const one = (command, args, options) => gateProcess()(command, args, { ...options, env: { BARK_TEST_SHARD: "1/1" } });
    assert.equal(runChecks({ root: single, synthetic: true, stdout, stderr, spawn: one }), 0);
    assert.equal(merged.code, 0);
    assert.equal(withoutTimes(merged.stdout), withoutTimes(stdout.out.text));
    assert.equal(merged.stderr, stderr.out.text);
    assert.deepEqual([merged.summary.mode, merged.summary.status, merged.summary.gates.map(gate => gate.name)], ["full", "passed", GATES.map(([name]) => name)]);
  }
});

test("a red gate fails its shard and the merged log shows it as an unsharded run does", async t => {
  const tap = ["TAP version 13", "not ok 1 - broken", "  ---", "  error: 'boom'", "  ...", ...Array.from({ length: 40 }, (_, at) => "# line " + at)].join("\n");
  const red = { index: "package index failed (main mode):\n  - README.md package table is stale\n", "cli": tap, [UNIT_GATE]: "> bark pretest\nthe same text in every part\n" };
  const root = folder(t);
  const codes = await runAll(root, { spawn: gateProcess(red) });
  assert.deepEqual(Object.entries(codes).filter(([, code]) => code !== 0).map(([shard]) => shard), ["unit-1", "unit-2", "unit-3", "unit-4", "cli", "pool"]);
  const merged = verdict(root);
  const stdout = sink(), stderr = sink();
  assert.equal(runChecks({ root: folder(t), synthetic: true, stdout, stderr, spawn: gateProcess(red) }), 1);
  assert.equal(merged.code, 1);
  assert.equal(withoutTimes(merged.stdout), withoutTimes(stdout.out.text));
  assert.equal(merged.stderr, "failed: index, unit tests, cli\n");
  assert.equal(merged.stderr, stderr.out.text);
});

test("one red unit part fails the unit gate and is named", async t => {
  const root = folder(t);
  const spawn = (command, args, options) => gateProcess(options.env.BARK_TEST_SHARD === "3/4" ? { [UNIT_GATE]: "not ok 1 - only here\n" }
    : options.env.BARK_TEST_SHARD === "4/4" ? { [UNIT_GATE]: "not ok 1 - and there\n" } : {})(command, args, options);
  await runAll(root, { spawn });
  const merged = verdict(root);
  assert.deepEqual([merged.code, merged.red, merged.stderr], [1, [UNIT_GATE], "failed: unit tests\n"]);
  assert.match(merged.stdout, /from shard unit-3 of 4:\n[\s\S]*only here[\s\S]*from shard unit-4 of 4:\n[\s\S]*and there/);
});

test("a gate whose process cannot start fails", async t => {
  const root = folder(t);
  await runAll(root, { spawn: (command, args, options) => {
    if (nameOf(command, args) === "map") throw new Error("spawn failed");
    return gateProcess()(command, args, options);
  } });
  const merged = verdict(root);
  assert.deepEqual([merged.code, merged.red], [1, ["map"]]);
  assert.match(merged.stderr, /^gate process error: spawn failed\nfailed: map\n$/);
});

test("a missing, foreign, edited or incomplete shard result fails its gates", async t => {
  const good = folder(t);
  await runAll(good);
  const plan = planGates(false);
  const cases = {
    "no result": (file) => rmSync(file),
    "not JSON": (file) => writeFileSync(file, "{"),
    "another shard": (file, value) => ({ ...value, shard: "cli" }),
    "another Node": (file, value) => ({ ...value, node: 24 }),
    "another run mode": (file, value) => ({ ...value, perf: true }),
    "another schema": (file, value) => ({ ...value, schemaVersion: 2 }),
    "an extra field": (file, value) => ({ ...value, extra: 1 }),
    "a gate missing": (file, value) => ({ ...value, gates: value.gates.slice(1) }),
    "a gate twice": (file, value) => ({ ...value, gates: [...value.gates, value.gates[0]] }),
    "an unknown status": (file, value) => ({ ...value, gates: value.gates.map(gate => ({ ...gate, status: "skipped" })) }),
    "a pass with a process error": (file, value) => ({ ...value, gates: value.gates.map(gate => ({ ...gate, processError: "x" })) }),
  };
  for (const [label, change] of Object.entries(cases)) {
    for (const shard of ["audit", "unit-2"]) {
      const root = folder(t);
      cpSync(good, root, { recursive: true });
      const file = join(root, "gate-shard-node-22-" + shard, "gate-shard.json");
      const next = change(file, JSON.parse(readFileSync(file, "utf8")));
      if (next !== undefined) writeFileSync(file, JSON.stringify(next));
      const merged = verdict(root);
      assert.equal(merged.code, 1, label);
      assert.deepEqual(merged.red.sort(), [...plan[shard]].sort(), label + " " + shard);
    }
  }
  const empty = verdict(folder(t));
  assert.deepEqual([empty.code, empty.red.length], [1, GATES.length]);
  // A full run also needs the perf shard, and heavy results do not count for it.
  assert.equal(verdict(good, { perf: true }).red.length, GATES.length);
});

test("green unit parts that are not one complete list fail", async t => {
  const good = folder(t);
  await runAll(good);
  const edit = {
    "no statement of its part": () => null,
    "another file list": unit => ({ ...unit, list: "0".repeat(64) }),
    "fewer files than listed": unit => ({ ...unit, files: unit.files - 1 }),
    "part 1 twice": unit => ({ ...unit, index: 1 }),
    "another total": unit => ({ ...unit, total: 5 }),
    "no files": unit => ({ ...unit, files: 0 }),
  };
  for (const [label, change] of Object.entries(edit)) {
    const root = folder(t);
    cpSync(good, root, { recursive: true });
    const file = join(root, "gate-shard-node-22-unit-2/gate-shard.json");
    const value = JSON.parse(readFileSync(file, "utf8"));
    value.gates[0].unit = change(value.gates[0].unit);
    writeFileSync(file, JSON.stringify(value));
    const merged = verdict(root);
    assert.deepEqual([merged.code, merged.red], [1, [UNIT_GATE]], label);
    assert.match(merged.stdout, /do not add up to one complete file list/, label);
  }
});

test("one gate job runs the gates of a shard one after another; a bad request runs none", async t => {
  const root = folder(t);
  let active = 0, most = 0;
  const spawn = async (command, args, options) => {
    active++;
    most = Math.max(most, active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    return gateProcess()(command, args, options);
  };
  const run = (shard, env) => runShard(shard, { root, env, spawn, node: 22, synthetic: true, stdout: sink(), stderr: sink() });
  assert.equal(await run("pool", { BARK_GATE_JOBS: "1" }), 0);
  assert.equal(most, 1);
  assert.equal(await run("pool", { BARK_GATE_JOBS: "4" }), 0);
  assert.ok(most > 1 && most <= 4);
  most = 0;
  for (const [shard, env] of [["perf", {}], ["unit-5", {}], ["constructor", {}], ["pool", { BARK_GATE_JOBS: "many" }]]) assert.equal(await run(shard, env), 2, shard);
  assert.equal(most, 0);
  // The old result must not stand in for the refused run.
  assert.throws(() => readFileSync(join(root, "dist/gate-shard.json")), { code: "ENOENT" });
});

test("the parts of a file list are disjoint, complete and the same for any order of the list", () => {
  const files = [...Object.keys(FILE_SECONDS), ...FILES];
  for (const total of [1, 2, 4, 7]) {
    const parts = partition(files, total);
    assert.deepEqual(parts.flat().sort(), [...files].sort());
    assert.equal(parts.length, total);
    assert.deepEqual(partition([...files].reverse(), total), parts);
    // Slowest first, so no slow file runs alone at the end of its part.
    for (const part of parts) for (let at = 1; at < part.length; at++) assert.ok((FILE_SECONDS[part[at - 1]] ?? 0) >= (FILE_SECONDS[part[at]] ?? 0));
  }
  assert.equal(listDigest(files), listDigest([...files].reverse()));
  assert.notEqual(listDigest(files), listDigest(files.slice(1)));
  assert.throws(() => partition(["a", "a"], 2), /twice/);
});

test("BARK_TEST_SHARD is exact, and only a node test command takes it", () => {
  assert.equal(testShard({}), undefined);
  assert.deepEqual(testShard({ BARK_TEST_SHARD: "2/4" }), { index: 2, total: 4 });
  for (const value of ["", "0/4", "5/4", "1", "1/0", "01/4", "1/17", "1/4 ", "a/b"]) assert.throws(() => testShard({ BARK_TEST_SHARD: value }), /BARK_TEST_SHARD/, value);
  const args = ["--test", "--test-reporter=tap", "--test-concurrency=4", ...FILES];
  assert.deepEqual(applyTestShard("node", args, {}), { args });
  const parts = [1, 2, 3].map(index => applyTestShard("node", args, { BARK_TEST_SHARD: index + "/3" }));
  assert.deepEqual(parts.flatMap(part => part.args.slice(3)).sort(), FILES);
  for (const [at, part] of parts.entries()) {
    assert.deepEqual(part.args.slice(0, 3), args.slice(0, 3));
    assert.deepEqual(readShardNote("x\n" + part.note + "\ny"), { index: at + 1, total: 3, files: part.args.length - 3, listed: FILES.length, list: partitionDigest(partition(FILES, 3)) });
  }
  assert.equal(readShardNote("TAP version 13"), null);
  const env = { BARK_TEST_SHARD: "1/2" };
  for (const [command, bad] of [["node", NODE_TEST], ["node", ["script.mjs", "a"]], ["npm", ["test"]], ["node", NODE_TEST.concat("a", "--flag")]]) {
    assert.throws(() => applyTestShard(command, bad, env), /needs a `node --test/);
  }
  assert.throws(() => applyTestShard("node", NODE_TEST.concat("only.mjs"), { BARK_TEST_SHARD: "2/2" }), /has no test file/);
});

test("the wrapper runs only its part, and a nested wrapper gets its whole list", t => {
  const root = folder(t);
  const files = [1, 2, 3, 4].map(at => join(root, at + ".test.mjs"));
  // Each test prints what a wrapper it starts itself would see.
  for (const file of files) writeFileSync(file, 'import test from "node:test";\ntest("nested " + (process.env.BARK_TEST_SHARD ?? "unset"), () => {});\n');
  // A fresh environment: this suite may itself run under the Node test runner.
  const { NODE_TEST_CONTEXT: _context, BARK_TEST_SHARD: _shard, ...clean } = process.env;
  const run = (value, allow = true) => spawnSync(process.execPath, [WRAPPER, ...(allow ? ["--allow-test-shard"] : []), "node", "--test", "--test-reporter=tap", ...files], { encoding: "utf8", env: { ...clean, ...value } });
  const ambientRefused = run({ BARK_TEST_SHARD: "1/2" }, false);
  assert.deepEqual([ambientRefused.status, ambientRefused.stdout], [2, ""]);
  assert.match(ambientRefused.stderr, /--allow-test-shard/);
  const outputs = [1, 2].map(index => run({ BARK_TEST_SHARD: index + "/2" }));
  for (const result of outputs) {
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /^# tests 2$/m);
    assert.match(result.stdout, /nested unset/);
  }
  assert.match(run({}).stdout, /^# tests 4$/m);
  const refused = run({ BARK_TEST_SHARD: "3/2" });
  assert.deepEqual([refused.status, refused.stdout], [2, ""]);
});


test("ambient BARK_TEST_SHARD is rejected by checkAll and stripped from audit shard and direct runChecks", async t => {
  const root = folder(t);
  const out = sink(), err = sink();
  const code = checkAll({ root, env: { BARK_TEST_SHARD: "1/4" }, synthetic: true, stdout: out, stderr: err, spawn: () => { throw new Error("should not spawn"); } });
  assert.equal(code, 2);
  assert.match(err.out.text, /BARK_TEST_SHARD/);
  const summary = JSON.parse(readFileSync(join(root, "dist/gate-summary.synthetic.json"), "utf8"));
  assert.equal(summary.mode, "invalid");
  assert.equal(summary.status, "invalid");
  const prev = process.env.BARK_TEST_SHARD;
  process.env.BARK_TEST_SHARD = "1/4";
  const seenDirect = [];
  try {
    const directCode = runChecks({
      root, synthetic: true, stdout: sink(), stderr: sink(),
      spawn: (_cmd, _args, options) => { seenDirect.push(options?.env?.BARK_TEST_SHARD); return { status: 0, stdout: "", stderr: "" }; },
    });
    assert.equal(directCode, 0);
  } finally {
    if (prev === undefined) delete process.env.BARK_TEST_SHARD;
    else process.env.BARK_TEST_SHARD = prev;
  }
  assert.ok(seenDirect.length > 0 && seenDirect.every(v => v === undefined), "ambient BARK_TEST_SHARD leaked to runChecks");
  const seenAudit = [];
  const auditCode = await runShard("audit", {
    root, env: { BARK_TEST_SHARD: "1/4" }, jobs: 1, node: 22, synthetic: true, stdout: sink(), stderr: sink(),
    spawn: (cmd, args, options) => { seenAudit.push([nameOf(cmd, args), options.env?.BARK_TEST_SHARD]); return { status: 0, stdout: "", stderr: "" }; },
  });
  assert.equal(auditCode, 0);
  assert.ok(seenAudit.some(([n]) => n === "system tests") && seenAudit.every(([, v]) => v === undefined), "ambient BARK_TEST_SHARD leaked to audit shard");
});

test("merger rejects synthetic evidence in real runs, foreign revisions/runIds, null digests, and mixed partition plans", async t => {
  const shaA = "a".repeat(40);
  const shaB = "b".repeat(40);
  const envA = { BARK_PERF_RUN: "0", GITHUB_ACTIONS: "true", GITHUB_SHA: shaA, GITHUB_RUN_ID: "1001" };
  const root = folder(t);
  for (const shard of shardNames(false)) {
    const machine = join(root, "machine-" + shard);
    mkdirSync(machine);
    const rc = await runShard(shard, { root: machine, env: envA, spawn: gateProcess(), jobs: 4, node: 22, synthetic: true, stdout: sink(), stderr: sink() });
    assert.equal(rc, 0, shard);
    cpSync(join(machine, "dist/gate-shard.json"), join(root, "gate-shard-node-22-" + shard, "gate-shard.json"));
  }
  assert.equal(judge(root, { root, env: envA, node: 22, synthetic: true, stdout: sink(), stderr: sink() }), 0);
  assert.equal(judge(root, { root: folder(t), env: envA, node: 22, synthetic: false, stdout: sink(), stderr: sink() }), 1);
  assert.equal(judge(root, { root, env: { ...envA, GITHUB_SHA: shaB }, node: 22, synthetic: true, stdout: sink(), stderr: sink() }), 1);
  assert.equal(judge(root, { root, env: { ...envA, GITHUB_RUN_ID: "2002" }, node: 22, synthetic: true, stdout: sink(), stderr: sink() }), 1);
  const nullRoot = folder(t);
  cpSync(root, nullRoot, { recursive: true });
  for (let i = 1; i <= UNIT_SHARDS; i++) {
    const f = join(nullRoot, "gate-shard-node-22-unit-" + i, "gate-shard.json");
    const doc = JSON.parse(readFileSync(f, "utf8"));
    doc.gates[0].unit.list = null;
    writeFileSync(f, JSON.stringify(doc, null, 2) + "\n");
  }
  assert.equal(judge(nullRoot, { root: nullRoot, env: envA, node: 22, synthetic: true, stdout: sink(), stderr: sink() }), 1);
  const plan1 = partition(FILES, UNIT_SHARDS, {});
  const plan2 = [plan1[0].slice(0, -1).concat(plan1[1][0]), plan1[1].slice(1).concat(plan1[0].at(-1)), plan1[2], plan1[3]];
  assert.deepEqual(plan1.map(x => x.length), plan2.map(x => x.length));
  assert.notEqual(partitionDigest(plan1), partitionDigest(plan2));
  const mixRoot = folder(t);
  cpSync(root, mixRoot, { recursive: true });
  const f1 = join(mixRoot, "gate-shard-node-22-unit-1", "gate-shard.json");
  const doc1 = JSON.parse(readFileSync(f1, "utf8"));
  doc1.gates[0].unit.list = partitionDigest(plan2);
  writeFileSync(f1, JSON.stringify(doc1, null, 2) + "\n");
  assert.equal(judge(mixRoot, { root: mixRoot, env: envA, node: 22, synthetic: true, stdout: sink(), stderr: sink() }), 1);
});
