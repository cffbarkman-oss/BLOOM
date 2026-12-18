// ci-18 (T3 t342): a failed test gate names its failing tests before the 25-line tail.
// Synthetic manifest and spawn only; no gate command runs.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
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
