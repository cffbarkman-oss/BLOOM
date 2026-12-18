// ci-18 (T3 t342): a failed test gate names its failing tests before the 25-line tail.
// Synthetic manifest and spawn only; no gate command runs.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { before, describe } from "node:test";
import { fileURLToPath } from "node:url";
import { failingTestLines, runChecks } from "./check-all.mjs";

function harness(t, outputs) {
  const root = mkdtempSync(join(tmpdir(), "bark-check-all-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const out = { stdout: "", stderr: "" };
  const gates = outputs.map(([name]) => [name, ["synthetic", name]]);
  const code = runChecks({
    root, gates, light: [], synthetic: true, clock: () => 0,
    stdout: { write(text) { out.stdout += text; } }, stderr: { write(text) { out.stderr += text; } },
    spawn: (_, [name]) => outputs.find(([gate]) => gate === name)[1],
  });
  return { code, ...out };
}

// A TAP stream like the unit tests gate: one failure near the top, then 3,000 lines, then the summary.
function bigTap() {
  const lines = ["TAP version 13", "# Subtest: synthetic suite", "    ok 1 - first passes",
    "    not ok 2 - synthetic failing test near the top", "      ---", "      duration_ms: 1.5",
    "      failureType: 'testCodeFailure'", "      error: 'Expected values to be strictly equal'",
    "      code: 'ERR_ASSERTION'", "      location: '/synthetic/suite.test.js:12:3'", "      ...",
    "    not ok 3 - synthetic todo # TODO later", "    not ok 4 - synthetic skipped # SKIP no fixture"];
  for (let n = 5; lines.length < 3000; n++) lines.push("    ok " + n + " - filler " + n);
  lines.push("# tests 3000", "# pass 2997", "# fail 1", "# todo 1", "# skipped 1");
  return lines.join("\n") + "\n";
}

test("a failed gate with 3,000 lines of output names its failing test and diagnostic block", t => {
  const r = harness(t, [["passing", { status: 0, stdout: "ok 1 - fine\n" }], ["unit tests", { status: 1, stdout: bigTap(), stderr: "" }]]);
  assert.equal(r.code, 1);
  assert.equal(r.stderr, "failed: unit tests\n");
  const text = r.stdout;
  for (const line of ["not ok 2 - synthetic failing test near the top", "failureType: 'testCodeFailure'",
    "error: 'Expected values to be strictly equal'", "location: '/synthetic/suite.test.js:12:3'"]) {
    assert.ok(text.includes(line), line);
  }
  // TODO and SKIP lines are not failures and the diagnostic block stops at its closing "...".
  assert.ok(!text.includes("synthetic todo"));
  assert.ok(!text.includes("synthetic skipped"));
  // The failing-test lines come before the unchanged 25-line tail.
  const head = text.indexOf("failing tests in unit tests:\n");
  const tail = text.indexOf("last 25 lines of unit tests:\n");
  assert.ok(head > 0 && head < text.indexOf("not ok 2 -") && text.indexOf("not ok 2 -") < tail);
  assert.ok(text.endsWith(bigTap().split("\n").slice(-25).join("\n") + "\n"));
  assert.ok(text.startsWith("ok   passing (0ms)\nFAIL unit tests (0ms)\nfailing tests in unit tests:\n"));
});

test("a failed gate without TAP failures prints only the 25-line tail, as before", t => {
  const stdout = Array.from({ length: 40 }, (_, n) => "line " + n).join("\n");
  const r = harness(t, [["lint", { status: 2, stdout, stderr: "boom" }]]);
  assert.equal(r.code, 1);
  const expected = (stdout + "boom").split("\n").slice(-25).join("\n") + "\n";
  assert.equal(r.stdout, "FAIL lint (0ms)\n" + expected);
});

test("a passing gate never prints its failing-test section", t => {
  const r = harness(t, [["todo only", { status: 0, stdout: "not ok 1 - pending # TODO\nnot ok 2 - stray\n" }]]);
  assert.equal(r.code, 0);
  assert.equal(r.stdout, "ok   todo only (0ms)\nall 1 gates ok\n");
});

test("context stops at 30 lines without a YAML end and overlapping windows are not repeated", () => {
  const lines = ["not ok 1 - a", ...Array.from({ length: 40 }, (_, n) => "x" + n)];
  assert.deepEqual(failingTestLines(lines).picked, lines.slice(0, 31));
  const nested = ["    not ok 1 - child", "      ---", "      error: e", "      ...", "not ok 1 - parent", "  ---", "  ..."];
  assert.deepEqual(failingTestLines(nested), { picked: nested, omitted: 0 });
  assert.deepEqual(failingTestLines(["ok 1", "not ok 2 - b # skip reason", "not ok 3 - c #TODO"]).picked, []);
});

test("the extra output is capped at 400 lines and the cap is reported", t => {
  const lines = [];
  for (let n = 1; n <= 50; n++) lines.push("not ok " + n + " - f" + n, "  ---", "  error: e" + n, "  location: l" + n, "  ...");
  const { picked, omitted } = failingTestLines(lines);
  assert.equal(picked.length + omitted, 250);
  assert.equal(omitted, 0);
  const many = [];
  for (let n = 1; n <= 100; n++) many.push("not ok " + n + " - g" + n, "  ---", "  error: e", "  location: l", "  ...");
  assert.deepEqual(failingTestLines(many), { picked: many.slice(0, 400), omitted: 100 });
  const r = harness(t, [["unit tests", { status: 1, stdout: many.join("\n") }]]);
  assert.ok(r.stdout.includes("(failing-test lines capped at 400; 100 more not shown)\n"));
  assert.ok(r.stdout.includes("not ok 80 - g80\n") && !r.stdout.includes("not ok 81 - g81\n"));
});

// ci-13b: the same failing-test section under a pool of 2 jobs, with the failing gate finishing first.
test("a pooled run prints the failing-test section exactly as the 1-job run does", async t => {
  const outputs = [["passing", { status: 0, stdout: "ok 1 - fine\n" }], ["unit tests", { status: 1, stdout: bigTap(), stderr: "" }]];
  const sequential = harness(t, outputs);
  const root = mkdtempSync(join(tmpdir(), "bark-check-all-pool-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const out = { stdout: "", stderr: "" };
  let releasePassing;
  const code = await runChecks({
    root, gates: outputs.map(([name]) => [name, ["synthetic", name]]), light: [], synthetic: true, clock: () => 0, jobs: 2,
    poolSafe: outputs.map(([name]) => name),
    stdout: { write(text) { out.stdout += text; } }, stderr: { write(text) { out.stderr += text; } },
    // "unit tests" answers at once; "passing" answers only after it, so the later gate finishes first.
    spawn: (_, [name]) => name === "passing"
      ? new Promise(resolve => { releasePassing = () => resolve(outputs[0][1]); })
      : Promise.resolve(outputs[1][1]).then(result => { setImmediate(releasePassing); return result; }),
  });
  assert.equal(code, sequential.code);
  assert.equal(out.stdout, sequential.stdout);
  // ci-21: a pooled run first names its start order; the fresh root has no previous summary.
  assert.equal(out.stderr, "start order: manifest order (no previous dist/gate-summary.synthetic.json)\n" + sequential.stderr);
  assert.ok(out.stdout.startsWith("ok   passing (0ms)\nFAIL unit tests (0ms)\nfailing tests in unit tests:\n"));
});

// ci-21: "unit tests" took longest in the previous summary, so here it starts first and ends last. The output is unchanged.
test("a longest-first pooled run prints the failing-test section exactly as the 1-job run does", async t => {
  const outputs = [["passing", { status: 0, stdout: "ok 1 - fine\n" }], ["unit tests", { status: 1, stdout: bigTap(), stderr: "" }]];
  const sequential = harness(t, outputs);
  const root = mkdtempSync(join(tmpdir(), "bark-check-all-longest-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "dist"));
  writeFileSync(join(root, "dist", "gate-summary.synthetic.json"), JSON.stringify({
    schemaVersion: 1, synthetic: true, mode: "full", status: "failed", qualification: "not-evaluated",
    gates: [{ name: "passing", status: "pass", elapsedMs: 40 }, { name: "unit tests", status: "fail", elapsedMs: 281000 }],
  }));
  const out = { stdout: "", stderr: "" };
  const started = [];
  let releaseUnit;
  const code = await runChecks({
    root, gates: outputs.map(([name]) => [name, ["synthetic", name]]), light: [], synthetic: true, clock: () => 0, jobs: 2,
    poolSafe: outputs.map(([name]) => name),
    stdout: { write(text) { out.stdout += text; } }, stderr: { write(text) { out.stderr += text; } },
    // "unit tests" starts first and answers only after "passing" has answered.
    spawn: (_, [name]) => {
      started.push(name);
      return name === "unit tests"
        ? new Promise(resolve => { releaseUnit = () => resolve(outputs[1][1]); })
        : Promise.resolve(outputs[0][1]).then(result => { setImmediate(releaseUnit); return result; });
    },
  });
  assert.deepEqual(started, ["unit tests", "passing"]);
  assert.equal(code, 1);
  assert.equal(out.stdout, sequential.stdout);
  assert.equal(out.stderr, "start order: pool-safe longest first by dist/gate-summary.synthetic.json (2 of 2 timed), exclusive last\n" +
    sequential.stderr);
});

// ci-24: selftest.mjs runs its clean CLI check on a worker thread.
// It starts after the last mutation. These tests run the real selftest.mjs in synthetic trees.
// No real gate command runs here either.
// A tree holds copies of the tracked files that selftest.mjs names.
// Each checker it names is a fake.
// A fake exits 1 when a tree file no longer matches. Otherwise it exits 0.
// That is how a real checker fails a mutation.
// Each fake logs its start and its end, so the log orders the runs.
// The fake frontier-todos.mjs renders no rows in the fixture.
// So the frontier registry records fail there.
const SELFTEST = fileURLToPath(new URL("./selftest.mjs", import.meta.url));
const REPO = fileURLToPath(new URL("..", import.meta.url));
const CLEAN_LINE = "  ok   the real tree still passes all eleven checks\n";

/**
 * The body of every fake checker. It is written into a tree as source, so it uses only its arguments.
 * Its state is "clean" when every tree file matches the manifest, and "mutated" when one does not.
 * frontier-todos.mjs also runs in selftest's fixture directory. Its state there is "fixture".
 * clean says what cli-check.mjs does on a clean tree. fixture says what frontier-todos.mjs does there.
 */
async function fakeChecker(config, fs, crypto) {
  const { name, tree, log, manifest, clean, fixture } = config;
  const note = line => fs.appendFileSync(log, line + "\n");
  const matches = line => {
    const [digest, file] = line.split("  ");
    try {
      return crypto.createHash("sha256").update(fs.readFileSync(tree + "/" + file)).digest("hex") === digest;
    } catch {
      return false;
    }
  };
  const inTree = fs.realpathSync(process.cwd()) === fs.realpathSync(tree);
  const state = !inTree ? "fixture" : fs.readFileSync(manifest, "utf8").split("\n").filter(Boolean).every(matches) ? "clean" : "mutated";
  const finish = code => {
    note("end " + name + " " + state + " " + code);
    process.exit(code);
  };
  // Waits until the log holds the text. A handshake that never comes ends the checker with 7 after 60 s.
  const logged = text => new Promise(resolve => {
    const guard = setTimeout(() => finish(7), 60_000);
    const watcher = fs.watch(log);
    const look = () => {
      if (!fs.readFileSync(log, "utf8").includes(text)) return;
      clearTimeout(guard);
      watcher.close();
      resolve();
    };
    watcher.on("change", look);
    look();
  });
  note("start " + name + " " + state);
  if (state === "mutated") finish(1);
  if (state === "fixture") {
    if (fixture.after) await logged(fixture.after);
    const writing = process.argv.includes("--write");
    if (writing && fixture.writeFails) finish(1);
    if (writing) fs.writeFileSync("docs/frontier-todos.md", "synthetic\n");
    finish(0);
  }
  if (name !== "cli-check.mjs") finish(0);
  if (clean.after) await logged(clean.after);
  if (clean.signal) process.kill(process.pid, clean.signal);
  finish(clean.code);
}

/** A fake's source: fakeChecker, then the real checker as comments. So mutations of the real checker still apply. */
function fakeSource(config, real) {
  return ['import * as fs from "node:fs";', 'import * as crypto from "node:crypto";',
    "await (" + fakeChecker + ")(" + JSON.stringify(config) + ", fs, crypto);",
    ...real.split(/\r\n|[\n\r]/u).map(line => "// " + line), ""].join("\n");
}

/** A tree for selftest.mjs: copies of the files it names, a fake for each checker it names, and a manifest. */
function selftestTree(clean, fixture) {
  const dir = mkdtempSync(join(tmpdir(), "bark-check-all-selftest-"));
  const tree = join(dir, "tree");
  const log = join(dir, "runs.log");
  const manifest = join(dir, "manifest.txt");
  writeFileSync(log, "");
  const literals = [...readFileSync(SELFTEST, "utf8").matchAll(/"([^"\n]+)"/gu)].map(match => match[1]);
  const files = new Map();
  for (const path of literals.filter(text => /^[\w.-]+(?:\/[\w.-]+)*$/u.test(text) && !text.split("/").includes(".."))) {
    if (existsSync(join(REPO, path)) && statSync(join(REPO, path)).isFile()) files.set(path, readFileSync(join(REPO, path)));
  }
  for (const text of literals) {
    const name = /^([a-z0-9-]+\.mjs)(?: |$)/u.exec(text)?.[1];
    if (name === undefined) continue;
    const real = join(REPO, "scripts", name);
    files.set("scripts/" + name, fakeSource({ name, tree, log, manifest, clean, fixture }, existsSync(real) ? readFileSync(real, "utf8") : ""));
  }
  for (const [path, bytes] of files) {
    mkdirSync(dirname(join(tree, path)), { recursive: true });
    writeFileSync(join(tree, path), bytes);
  }
  writeFileSync(manifest, [...files].map(([path, bytes]) => createHash("sha256").update(bytes).digest("hex") + "  " + path + "\n").join(""));
  return { dir, tree, log };
}

/** Runs the real selftest.mjs in a new tree and returns its exit code, output and log lines. */
async function selftestRun(clean, fixture = {}) {
  const { dir, tree, log } = selftestTree(clean, fixture);
  try {
    const result = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [SELFTEST], { cwd: tree, stdio: ["ignore", "pipe", "pipe"] });
      const out = { stdout: "", stderr: "" };
      child.stdout.setEncoding("utf8").on("data", text => { out.stdout += text; });
      child.stderr.setEncoding("utf8").on("data", text => { out.stderr += text; });
      child.once("error", reject);
      child.once("close", code => resolve({ code, ...out }));
    });
    return { ...result, log: readFileSync(log, "utf8").split("\n").filter(Boolean) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Where a line is in the log. It must be there. */
function position(log, line) {
  const index = log.indexOf(line);
  assert.ok(index >= 0, "missing log line: " + line);
  return index;
}

describe("ci-24 selftest with its clean CLI check on a worker thread", { concurrency: true }, () => {
  // The reference run. Its clean CLI check exits 0 at once.
  let reference;
  before(async () => { reference = await selftestRun({ code: 0 }); });

  test("the clean CLI check overlaps the fixture and the clean runs, and the output is unchanged", async () => {
    // Two handshakes in the log. The first fixture run waits until the clean CLI check starts.
    // That check waits until the last clean run, migrations-check.mjs, has ended. Both need an overlap.
    const overlap = await selftestRun({ after: "end migrations-check.mjs clean 0", code: 0 }, { after: "start cli-check.mjs clean" });
    for (const run of [reference, overlap]) {
      assert.equal(run.code, 1);
      assert.equal(run.stderr, "");
      assert.ok(run.stdout.includes(CLEAN_LINE));
      const failed = run.stdout.split("\n").filter(line => line.startsWith("  FAIL "));
      assert.ok(failed.length > 0 && failed.every(line => line.startsWith("  FAIL frontier registry ")), failed.join("\n"));
      // No checker runs beside a mutation. The clean CLI check starts after the last mutated run.
      const lastMutated = run.log.findLastIndex(line => line.includes(" mutated"));
      assert.ok(lastMutated >= 0 && lastMutated < position(run.log, "start cli-check.mjs clean"));
    }
    assert.equal(overlap.stdout, reference.stdout);
    assert.ok(position(overlap.log, "start cli-check.mjs clean") < position(overlap.log, "end frontier-todos.mjs fixture 0"));
    assert.ok(position(overlap.log, "end migrations-check.mjs clean 0") < position(overlap.log, "end cli-check.mjs clean 0"));
  });

  test("a failing clean CLI check changes only the real tree line and failure count", async () => {
    const run = await selftestRun({ code: 3 });
    const codes = ["index", "claims", "map", "cli", "verify", "counts", "routes", "sources", "urls", "frontier", "migrations"]
      .map(name => name + "=" + (name === "cli" ? 3 : 0)).join(" ");
    const expected = reference.stdout.replace(CLEAN_LINE, "  FAIL the real tree does not pass: " + codes + "\n")
      .replace(/^selftest failed: (\d+) /mu, (_, failed) => "selftest failed: " + (Number(failed) + 1) + " ");
    assert.notEqual(expected, reference.stdout);
    assert.equal(run.stdout, expected);
    assert.equal(run.code, 1);
    assert.equal(run.stderr, "");
  });

  test("a clean CLI check killed by a signal still stops selftest with its name and signal", async () => {
    const run = await selftestRun({ signal: "SIGKILL" });
    assert.equal(run.code, 1);
    assert.equal(run.stdout, "");
    assert.match(run.stderr, /cli-check\.mjs/u);
    assert.match(run.stderr, /SIGKILL/u);
    assert.ok(run.log.includes("start cli-check.mjs clean"));
    assert.ok(!run.log.some(line => line.startsWith("end cli-check.mjs clean")));
  });

  test("after an error in the fixture, selftest still waits for the background CLI check", async () => {
    const run = await selftestRun({ after: "end frontier-todos.mjs fixture 1", code: 0 },
      { after: "start cli-check.mjs clean", writeFails: true });
    assert.equal(run.code, 1);
    assert.equal(run.stdout, "");
    assert.match(run.stderr, /frontier registry could not generate a valid fixture/u);
    assert.ok(position(run.log, "start cli-check.mjs clean") < position(run.log, "end frontier-todos.mjs fixture 1"));
    assert.ok(position(run.log, "end frontier-todos.mjs fixture 1") < position(run.log, "end cli-check.mjs clean 0"));
    // As before ci-24, the error ends selftest before any of the other clean runs.
    assert.ok(!run.log.some(line => line.startsWith("start index.mjs clean")));
  });
});
