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
