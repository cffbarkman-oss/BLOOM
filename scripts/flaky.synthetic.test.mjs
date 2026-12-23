import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { collectOutcomes, compareRuns, parseArgs, shuffledOrders, unitFiles } from "./flaky.mjs";

const detector = fileURLToPath(new URL("./flaky.mjs", import.meta.url));
const synthetic = true;

function workspace(t, paths) {
  const root = mkdtempSync(join(tmpdir(), "bark-flaky-synthetic-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "scripts"), { recursive: true });
  writeFileSync(join(root, "package.json"), JSON.stringify({
    synthetic, type: "module", scripts: { test: "node --test --test-reporter=tap " + paths },
  }));
  return root;
}

function invoke(root, { optedIn = true, args = ["--runs", "2", "--seed", "17"], extraEnv = {} } = {}) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("BARK_")) delete env[key];
  Object.assign(env, extraEnv);
  delete env.NODE_TEST_CONTEXT;
  delete env.NODE_OPTIONS;
  if (optedIn) env.BARK_FLAKY = "1";
  else delete env.BARK_FLAKY;
  const result = spawnSync(process.execPath, [detector, ...args], {
    cwd: root, env, encoding: "utf8", timeout: 30_000,
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  return result;
}

test("flaky opt-in is explicit and argument failures do not run tests", t => {
  const root = workspace(t, "scripts/probe.synthetic.test.mjs");
  const denied = invoke(root, { optedIn: false });
  assert.notEqual(denied.status, 0);
  assert.match(denied.stderr, /opt-in/);
  for (const extraEnv of [{ BARK_LOCALNET: "1" }, { BARK_LOCALNET: "" }, { BARK_DEVNET_KEYPAIR: "not-a-key" },
    { BARK_LONG_PROPERTIES: "1" }, { BARK_FRONTIER_PROFILE: "devnet" }]) {
    const denied = invoke(root, { extraEnv });
    assert.notEqual(denied.status, 0);
    assert.match(denied.stderr, /Unset other live\/localnet/);
  }
  assert.deepEqual(parseArgs([]), { runs: 3, seed: undefined });
  assert.deepEqual(parseArgs(["--seed", "0", "--runs", "4"]), { runs: 4, seed: 0 });
  for (const args of [["--runs", "1"], ["--runs", "3.5"], ["--seed", "-1"], ["--seed", "4294967296"],
    ["--runs", "2", "--runs", "3"], ["--seed"], ["--unknown", "1"]]) {
    assert.throws(() => parseArgs(args));
  }
});

test("flaky selection expands exactly npm test arguments and refuses ambiguous commands", t => {
  const root = workspace(t, "scripts/probe.synthetic.test.mjs packages/sample/dist/test/*.test.js");
  writeFileSync(join(root, "scripts/probe.synthetic.test.mjs"), "");
  mkdirSync(join(root, "packages/sample/dist/test"), { recursive: true });
  writeFileSync(join(root, "packages/sample/dist/test/z.test.js"), "");
  writeFileSync(join(root, "packages/sample/dist/test/a.test.js"), "");
  writeFileSync(join(root, "packages/sample/dist/test/ignored.js"), "");
  assert.deepEqual(unitFiles(root), [
    "packages/sample/dist/test/a.test.js", "packages/sample/dist/test/z.test.js", "scripts/probe.synthetic.test.mjs",
  ]);
  for (const suffix of [" --test-only", " scripts/probe.synthetic.test.mjs", " packages/missing/dist/test/*.test.js",
    " && echo no", " ../outside.test.mjs"]) {
    const manifest = { synthetic, scripts: { test: "node --test --test-reporter=tap scripts/probe.synthetic.test.mjs" + suffix } };
    writeFileSync(join(root, "package.json"), JSON.stringify(manifest));
    assert.throws(() => unitFiles(root));
  }
});

test("flaky shuffle is reproducible, preserves file membership and changes scheduling order", () => {
  const files = ["a", "b", "c", "d", "e", "f"];
  const first = shuffledOrders(files, 3, 17);
  assert.deepEqual(first, shuffledOrders(files, 3, 17));
  assert.notDeepEqual(first, shuffledOrders(files, 3, 18));
  for (const order of first) assert.deepEqual([...order].sort(), files);
  assert.equal(new Set(first.map(order => JSON.stringify(order))).size, 3);
  const two = shuffledOrders(["a", "b"], 5, 17);
  for (let i = 1; i < two.length; i++) assert.notDeepEqual(two[i], two[i - 1]);
});

test("flaky comparison preserves duplicate names, ancestry, todo directives and missing results", t => {
  const root = workspace(t, "scripts/probe.synthetic.test.mjs");
  const file = "scripts/probe.synthetic.test.mjs";
  const event = (type, name, nesting, overrides = {}) => ({
    type, data: { name, nesting, file: join(root, file), line: 2, column: 1, ...overrides },
  });
  const result = (name, nesting, outcome, overrides = {}) => [
    event("test:start", name, nesting),
    event("test:" + outcome, name, nesting, overrides),
  ];
  function report({ changed = false } = {}) {
    const events = [
      event("test:dequeue", join(root, file), 0, { line: 1 }),
      ...result("duplicate", 0, "pass"),
      ...result("duplicate", 0, changed ? "fail" : "pass"),
      event("test:start", "parent", 0),
      ...result("duplicate", 1, changed ? "fail" : "pass", { todo: true }),
      event("test:pass", "parent", 0),
      ...(changed ? [] : result("disappears", 0, "pass")),
      { type: "test:summary", data: { file: join(root, file), success: !changed }},
      { type: "test:summary", data: { success: !changed, counts: { tests: changed ? 4 : 5, suites: 0 }}},
    ];
    return collectOutcomes(events, [file], root);
  }
  return Promise.all([report(), report({ changed: true })]).then(reports => {
    assert.deepEqual(reports.map(report => report.problems), [[], []]);
    const differences = compareRuns(reports);
    assert.equal(differences.length, 3);
    assert.deepEqual(differences.find(row => row.path.at(-1).name === "disappears").outcomes, ["pass", "missing"]);
    const top = differences.find(row => row.path.length === 1 && row.path[0].name === "duplicate");
    assert.equal(top.path[0].ordinal, 2);
    assert.deepEqual(top.outcomes, ["pass", "fail"]);
    const nested = differences.find(row => row.path.length === 2);
    assert.deepEqual(nested.path.map(site => site.name), ["parent", "duplicate"]);
    assert.deepEqual(nested.outcomes, ["todo-pass", "todo-fail"]);
  });
});

test("flaky arguments name the problem and accept only canonical decimal bounds", () => {
  assert.deepEqual(parseArgs(["--runs", "2", "--seed", "4294967295"]), { runs: 2, seed: 4294967295 });
  assert.deepEqual(parseArgs(["--runs", "100"]), { runs: 100, seed: undefined });
  for (const value of ["-1", "0", "1", "101", "3.5", "1e1", "0x10", "03", "+3", " 3", "3 ", "three", "NaN", "Infinity",
    "9007199254740993", "9".repeat(400)]) {
    assert.throws(() => parseArgs(["--runs", value]), { message: "--runs must be an integer between 2 and 100" }, value);
  }
  for (const value of ["-1", "4294967296", "1.5", "0x1", "00", "1e3", "9".repeat(400)]) {
    assert.throws(() => parseArgs(["--seed", value]),
      { message: "--seed must be an integer between 0 and 4294967295" }, value);
  }
  for (const option of ["--runs", "--seed"]) {
    const missing = { message: "Missing value for " + option };
    assert.throws(() => parseArgs([option]), missing);
    assert.throws(() => parseArgs([option, ""]), missing);
    assert.throws(() => parseArgs([option, option === "--runs" ? "--seed" : "--runs", "5"]), missing);
    assert.throws(() => parseArgs([option, "5", option, "5"]), { message: "Duplicate option " + option });
  }
  for (const option of ["--unknown", "--runs=5", "--Runs", "-r", "5", "", "--worker", "__proto__"]) {
    const unknown = { message: "Unknown option " + JSON.stringify(option) + "; expected --runs N or --seed UINT32" };
    assert.throws(() => parseArgs([option]), unknown);
    assert.throws(() => parseArgs(["--runs", "5", option, "5"]), unknown);
  }
});

test("flaky shuffle replays recorded orders and leaves the caller's file list alone", () => {
  // Recorded literals: a changed generator would make every reported seed useless.
  const files = Object.freeze(["a", "b", "c", "d", "e", "f"]);
  for (const [seed, expected] of [
    [0, ["fcdeab", "aebcfd", "ecfdab"]], [17, ["bdfcae", "dfacbe", "cfdabe"]],
    [126, ["fcabed", "bcafde", "cfbdae"]], [4294967295, ["ebdcaf", "ceabfd", "decbaf"]],
  ]) {
    assert.deepEqual(shuffledOrders(files, 3, seed).map(order => order.join("")), expected, "seed " + seed);
  }
  // More repetitions extend a replay; they never change its earlier orders.
  assert.deepEqual(shuffledOrders(files, 100, 17).slice(0, 3), shuffledOrders(files, 3, 17));
  for (let size = 0; size <= 12; ++size) {
    const input = Array.from({ length: size }, (_, i) => "f" + String(i).padStart(2, "0"));
    const before = [...input];
    const orders = shuffledOrders(input, 7, size * 1_000_003);
    assert.equal(orders.length, 7);
    for (const order of orders) {
      assert.notEqual(order, input);
      assert.deepEqual([...order].sort(), before);
    }
    if (size) orders[0][0] = "changed by caller";
    assert.deepEqual(input, before);
    for (const order of orders.slice(1)) assert.deepEqual([...order].sort(), before);
  }
});

test("flaky shuffle refuses seeds, run counts and file lists it could not replay", () => {
  for (const seed of [undefined, null, NaN, -1, 17.5, 4294967296, Infinity, "17", 17n]) {
    assert.throws(() => shuffledOrders(["a", "b"], 2, seed),
      { message: "seed must be an integer between 0 and 4294967295" }, String(seed));
  }
  for (const runs of [undefined, 0, -1, 1.5, 101, NaN, Infinity, "2"]) {
    assert.throws(() => shuffledOrders(["a", "b"], runs, 17),
      { message: "runs must be an integer between 1 and 100" }, String(runs));
  }
  for (const files of [undefined, "ab", [""], ["a", 1], ["a", , "b"]]) {
    assert.throws(() => shuffledOrders(files, 2, 17), { message: "Files must be an array of non-empty paths" });
  }
  assert.throws(() => shuffledOrders(["b", "a", "b"], 2, 17), { message: "Duplicate file in shuffle input" });
});

// One file whose single top-level test ends with the given event and directive.
function single(type, details = {}) {
  const file = "scripts/probe.synthetic.test.mjs";
  const at = { file: "/synthetic/" + file, nesting: 0, column: 1 };
  return collectOutcomes([
    { type: "test:dequeue", data: { ...at, name: at.file, line: 1 } },
    { type: "test:start", data: { ...at, name: "subject", line: 2 } },
    { type, data: { ...at, name: "subject", line: 2, ...details } },
    { type: "test:summary", data: { file: at.file, success: true } },
    { type: "test:summary", data: { success: true, counts: { tests: 1, suites: 0 } } },
  ], [file], "/synthetic");
}

test("flaky outcomes keep empty skip reasons and failed skips distinct", async () => {
  const failed = failureType => ({ details: { error: { failureType } } });
  const cases = [
    ["test:pass", {}, "pass"], ["test:pass", { skip: false, todo: false }, "pass"],
    ["test:pass", { skip: true }, "skip"], ["test:pass", { skip: "" }, "skip"], ["test:pass", { skip: "why" }, "skip"],
    ["test:pass", { skip: "", todo: "" }, "skip"],
    ["test:fail", { skip: "", ...failed("testCodeFailure") }, "skip-fail"],
    ["test:fail", { skip: true, ...failed("testTimeoutFailure") }, "skip-fail"],
    ["test:pass", { todo: "" }, "todo-pass"], ["test:fail", { todo: "" }, "todo-fail"],
    ["test:fail", {}, "fail"], ["test:fail", failed("testCodeFailure"), "fail"],
    ...["cancelledByParent", "testTimeoutFailure", "aborted"].map(type => ["test:fail", failed(type), "cancelled"]),
  ];
  const reports = await Promise.all(cases.map(([type, details]) => single(type, details)));
  assert.deepEqual(reports.map(report => report.problems), cases.map(() => []));
  assert.deepEqual(reports.map(report => report.records.map(record => record.outcome)), cases.map(([, , want]) => [want]));
  // Every pair of runs differs exactly when the two outcomes differ.
  for (const [i, a] of reports.entries()) for (const [j, b] of reports.entries()) {
    const want = cases[i][2] === cases[j][2] ? [] : [[cases[i][2], cases[j][2]]];
    assert.deepEqual(compareRuns([a, b]).map(row => row.outcomes), want);
  }
});

const record = (name, outcome, file = "scripts/a.test.mjs") => ({
  file, outcome, path: [{ name, source: file, line: 1, column: 1, ordinal: 1 }],
});

test("flaky comparison lists every changed or missing test in fixed order", () => {
  // Names on which locale collation and code-unit order disagree, plus one
  // composed and decomposed pair that collation treats as the same text.
  const names = ["B", "Z", "_", "a", "b", "e\u0301", "z", "\u00e9"];
  const rows = names.map(name => record(name, "pass"));
  const reversed = [...rows].reverse();
  const other = record("Z", "fail", "scripts/B.test.mjs");
  const none = { records: [] };
  for (const records of [rows, reversed]) {
    const found = compareRuns([{ records: [...records, other] }, none]);
    assert.deepEqual(found.map(row => row.file + " " + row.path[0].name),
      ["scripts/B.test.mjs Z", ...names.map(name => "scripts/a.test.mjs " + name)]);
    assert.deepEqual(found.map(row => row.outcomes), [["fail", "missing"], ...names.map(() => ["pass", "missing"])]);
  }
  assert.deepEqual(compareRuns([{ records: rows }, { records: reversed }]), []);
  // A change in any single position is found, and outcomes stay in run order.
  for (let changed = 0; changed < 4; ++changed) {
    for (const outcome of ["fail", undefined]) {
      const runs = Array.from({ length: 4 }, (_, i) => ({
        records: i !== changed ? [record("x", "pass")] : outcome ? [record("x", outcome)] : [],
      }));
      const expected = Array.from({ length: 4 }, (_, i) => i === changed ? outcome ?? "missing" : "pass");
      assert.deepEqual(compareRuns(runs).map(row => row.outcomes), [expected]);
    }
  }
});

test("flaky comparison refuses input that would hide a changed outcome", () => {
  const good = { records: [record("x", "pass")] };
  for (const runs of [undefined, [], [good]]) {
    assert.throws(() => compareRuns(runs), { message: "Comparison needs at least two runs" });
  }
  for (const outcome of [undefined, null, "", "missing", "passed"]) {
    const bad = { records: [record("x", outcome)] };
    assert.throws(() => compareRuns([bad, bad]), /^Error: Unknown test outcome for /);
  }
  assert.throws(() => compareRuns([good, { records: [record("x", "pass"), record("x", "fail")] }]),
    /^Error: Duplicate test identity: /);
});

test("flaky stream without a file completion counts the outcomes it could not attribute", async () => {
  const file = "scripts/probe.synthetic.test.mjs";
  const at = { file: "/synthetic/" + file, nesting: 0, line: 2, column: 1 };
  const report = await collectOutcomes([
    { type: "test:start", data: { ...at, name: "done" } },
    { type: "test:fail", data: { ...at, name: "done" } },
    { type: "test:start", data: { ...at, name: "cut off" } },
  ], [file], "/synthetic");
  assert.deepEqual(report.records, []);
  assert.ok(report.problems.includes(
    "Incomplete test event stream: 1 outcomes without a file completion, 1 unfinished tests"));
  assert.ok(report.problems.includes("Missing file completion: " + file));
});

test("flaky worker fails closed when tests disappear or the structured stream is incomplete", async () => {
  const report = await collectOutcomes([], ["scripts/absent.synthetic.test.mjs"]);
  assert.ok(report.problems.some(problem => problem.includes("Missing file completion")));
  assert.ok(report.problems.some(problem => problem.includes("Missing or malformed global summary")));
  assert.deepEqual(report.records, []);
  await assert.rejects(collectOutcomes([{
    type: "test:pass", data: { name: "orphan", nesting: 0, file: "scripts/absent.synthetic.test.mjs" },
  }], []), /Unmatched test outcome/);
});

test("flaky repeat detector reports a synthetic pass-to-fail test by name and source file", t => {
  const file = "scripts/probe.synthetic.test.mjs";
  const root = workspace(t, file + " scripts/control.synthetic.test.mjs");
  writeFileSync(join(root, file), [
    'import { test } from "node:test";',
    'import assert from "node:assert/strict";',
    'import { existsSync, writeFileSync } from "node:fs";',
    'test("synthetic changing outcome", () => {',
    '  const seen = existsSync("seen.synthetic.json");',
    '  writeFileSync("seen.synthetic.json", JSON.stringify({ synthetic: true }));',
    '  assert.equal(seen, false);',
    '});',
  ].join("\n"));
  writeFileSync(join(root, "scripts/control.synthetic.test.mjs"), [
    'import { test } from "node:test";',
    'test("stable control", () => {});',
  ].join("\n"));
  const run = invoke(root);
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stdout, /flaky: 2 files; 2 repetitions; seed 17/);
  assert.match(run.stdout, /1 differing test identities/);
  assert.match(run.stdout, /scripts\/probe\.synthetic\.test\.mjs :: "synthetic changing outcome".*pass -> fail/);
  assert.doesNotMatch(run.stdout, /stable control/);
  const orders = [...run.stdout.matchAll(/\(order ([\da-f]+)\)/g)].map(match => match[1]);
  assert.equal(new Set(orders).size, 2);
  assert.equal((run.stdout.match(/scheduled 2\/2/g) ?? []).length, 2);
});

test("flaky stable TODO is not an ordinary failure; isolated import failure is never a pass", t => {
  const first = "scripts/control.synthetic.test.mjs";
  const root = workspace(t, first);
  writeFileSync(join(root, first), [
    'import { test } from "node:test";',
    'test("stable control", () => {});',
    // Fixture declaration only: this is synthetic detector input, not a repo TODO.
    'test' + '.todo("synthetic pending", () => { throw new Error("expected synthetic todo"); });',
    'test.skip("synthetic skip", () => {});',
  ].join("\n"));
  const stable = invoke(root);
  assert.equal(stable.status, 0, stable.stdout + stable.stderr);
  assert.match(stable.stdout, /0 differing test identities/);
  assert.match(stable.stdout, /"todo":1/);
  assert.match(stable.stdout, /"skipped":1/);
  writeFileSync(join(root, first), 'throw new Error("synthetic import failure");\n');
  const failed = invoke(root);
  assert.equal(failed.status, 1, failed.stdout + failed.stderr);
  assert.match(failed.stderr, /File-level fail.*scripts\/control\.synthetic\.test\.mjs/);
});

test("flaky detector sees a skip that turns into a pass or a failed skip", t => {
  const file = "scripts/probe.synthetic.test.mjs";
  const root = workspace(t, file);
  writeFileSync(join(root, file), [
    'import { test } from "node:test";',
    'import { existsSync, writeFileSync } from "node:fs";',
    'const seen = existsSync("seen.synthetic.json");',
    'writeFileSync("seen.synthetic.json", JSON.stringify({ synthetic: true }));',
    'test("empty reason", t => { if (!seen) t.skip(""); });',
    'test("skip then throw", t => { t.skip(); if (seen) throw new Error("synthetic"); });',
    'test("stable skip", t => { t.skip(""); });',
  ].join("\n"));
  const run = invoke(root);
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stdout, /2 differing test identities/);
  assert.match(run.stdout, /"empty reason".* :: skip -> pass/);
  assert.match(run.stdout, /"skip then throw".* :: skip -> skip-fail/);
  assert.doesNotMatch(run.stdout, /stable skip/);
});
