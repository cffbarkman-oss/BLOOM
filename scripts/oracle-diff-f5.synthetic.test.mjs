// Synthetic tests for the F5 oracle report runner: profile guard, report shape and command line.
// Every command line run uses a scratch copy, so the committed report is only ever read here.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { runF5Diff } from "./oracle-diff-f5.mjs";
import { f5PeriodVectors } from "../docs/oracles/staged/dist/src/f5-vectors.synthetic.js";
import { f5HistoryVectors } from "../docs/oracles/staged/dist/src/f5-history.synthetic.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const COMMITTED = readFileSync(join(ROOT, "docs/oracles/f5-diffs.synthetic.json"), "utf8");
const REFUSAL = "F5 oracle comparisons require the synthetic test profile";
const USAGE = "usage: node scripts/oracle-diff-f5.mjs [--check]\n";
const OTHER_PROFILES = [
  "devnet", "localnet", "mainnet", "mainnet-beta", "production", "", " ", "test ", " test", "test\n",
  "Test", "TEST", "tests", "test,devnet", "undefined", "null", "0",
];
const vectors = [...f5PeriodVectors, ...f5HistoryVectors];
const render = rows => JSON.stringify(rows, null, 2) + "\n";

function setProfile(value) {
  if (value === undefined) delete process.env.BARK_FRONTIER_PROFILE;
  else process.env.BARK_FRONTIER_PROFILE = value;
}

/** Runs with the profile set (or unset for undefined) and puts the caller's value back, also after a throw. */
async function withProfile(value, run) {
  const before = process.env.BARK_FRONTIER_PROFILE;
  setProfile(value);
  try {
    return await run();
  } finally {
    setProfile(before);
  }
}

/** A runnable copy of the scripts whose report path lies in the scratch folder. */
function scratchTree(t, { report, implementation = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "oracle-diff-f5-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "scripts"));
  mkdirSync(join(dir, "docs/oracles"), { recursive: true });
  for (const name of ["oracle-diff.mjs", "oracle-diff-f5.mjs", "oracle-diff-f5-period.mjs", "oracle-diff-f5-history.mjs"]) {
    copyFileSync(join(ROOT, "scripts", name), join(dir, "scripts", name));
  }
  symlinkSync(join(ROOT, "docs/oracles/staged"), join(dir, "docs/oracles/staged"));
  if (implementation) symlinkSync(join(ROOT, "packages"), join(dir, "packages"));
  const path = join(dir, "docs/oracles/f5-diffs.synthetic.json");
  if (report !== undefined) writeFileSync(path, report);
  return { dir, script: join(dir, "scripts/oracle-diff-f5.mjs"), path };
}

/**
 * Exit status and output of one child. Its environment holds only the profile, or nothing for null.
 * A node:test marker would stand in for an unset profile.
 */
function node(cwd, argv, profile = "test") {
  const env = profile === null ? {} : { BARK_FRONTIER_PROFILE: profile };
  return new Promise((resolve, reject) => {
    execFile(process.execPath, argv, { cwd, env, encoding: "utf8", timeout: 60_000 }, (error, stdout, stderr) => {
      if (error && typeof error.code !== "number") reject(error); // Not started, or stopped by the time limit.
      else resolve({ status: error ? error.code : 0, stdout, stderr });
    });
  });
}

function summary() {
  const rows = JSON.parse(COMMITTED);
  const agree = rows.filter(row => row.verdict === "agree").length;
  return "F5 synthetic oracle differences: " + agree + " agree, " + (rows.length - agree) + " disagree (report only)\n";
}

/** Report value back to exact values. Refuses numbers, so no amount can have passed through a float. */
function exact(value) {
  if (Array.isArray(value)) return value.map(exact);
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  assert.equal(typeof value, "object", "unexpected report leaf: " + String(value));
  assert.ok(!Object.hasOwn(value, "$evaluation"), "an evaluator threw");
  if (Object.hasOwn(value, "$bigint")) {
    assert.deepEqual(Object.keys(value), ["$bigint"]);
    assert.match(value.$bigint, /^(?:0|-?[1-9]\d*)$/);
    return BigInt(value.$bigint);
  }
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, exact(item)]));
}

/** True when the fractions sum to exactly `total`, by integer cross-multiplication. */
function sumsTo(total, parts) {
  let n = 0n, d = 1n;
  for (const part of parts) {
    n = n * part.denominator + part.numerator * d;
    d *= part.denominator;
  }
  return n * total.denominator === total.numerator * d;
}

test("runF5Diff refuses every other profile and leaves the variable alone", async () => {
  for (const outer of [undefined, "test", "localnet"]) {
    await withProfile(outer, async () => {
      for (const profile of OTHER_PROFILES) {
        await withProfile(profile, async () => {
          await assert.rejects(runF5Diff(), { name: "Error", message: REFUSAL }, JSON.stringify(profile));
          assert.equal(process.env.BARK_FRONTIER_PROFILE, profile);
        });
        assert.equal(process.env.BARK_FRONTIER_PROFILE, outer, "profile restored after a refusal");
        assert.equal(Object.hasOwn(process.env, "BARK_FRONTIER_PROFILE"), outer !== undefined);
      }
    });
  }
});

test("runF5Diff gives the committed report bytes on every run", async () => {
  const before = structuredClone(vectors);
  const first = await withProfile("test", runF5Diff);
  assert.equal(render(first), COMMITTED);
  // Editing returned rows must not reach the vectors or later runs.
  for (const row of first) for (const key of Object.keys(row)) row[key] = null;
  first.length = 0;
  assert.equal(render(await withProfile(undefined, runF5Diff)), COMMITTED);
  assert.deepEqual(vectors, before);
});

test("runF5Diff returns one exact, synthetic row per vector in order", async () => {
  const rows = await withProfile("test", runF5Diff);
  assert.deepEqual(rows.map(row => row.id), vectors.map(vector => vector.id));
  assert.equal(new Set(rows.map(row => row.id)).size, rows.length);
  assert.ok(f5PeriodVectors.length > 0 && f5HistoryVectors.length > 0);
  for (const [i, row] of rows.entries()) {
    assert.deepEqual(Object.keys(row), ["id", "synthetic", "oracle", "implementation", "verdict"], row.id);
    assert.equal(row.synthetic, true, row.id);
    // The hand-written expectation, so a swapped or dropped column cannot pass.
    assert.deepEqual(exact(row.oracle), vectors[i].expected, row.id);
    const same = isDeepStrictEqual(exact(row.implementation), vectors[i].expected);
    assert.equal(row.verdict, same ? "agree" : "disagree", row.id);
  }
  assert.deepEqual([...new Set(rows.map(row => row.verdict))].sort(), ["agree", "disagree"]);
});

test("both columns conserve every reported amount to the last unit", async () => {
  const rows = await withProfile("test", runF5Diff);
  const checked = { oracle: 0, implementation: 0 };
  for (const row of rows) for (const column of ["oracle", "implementation"]) {
    const value = exact(row[column]);
    for (const entry of Array.isArray(value) ? value : [value]) {
      if (entry.accrued === undefined) {
        // Only an explicitly unavailable implementation may omit its amounts.
        assert.equal(column, "implementation", row.id);
        assert.equal(typeof entry.unavailable, "string", row.id);
        continue;
      }
      const parts = [...(entry.allocations ?? entry.outstanding), ...entry.pending].map(part => part.amount);
      if (entry.claimed !== undefined) parts.push({ numerator: entry.claimed, denominator: 1n });
      assert.ok(sumsTo(entry.accrued, parts), row.id + " " + column);
      checked[column]++;
    }
  }
  assert.ok(checked.oracle >= rows.length && checked.implementation > 0);
});

// The children of one test are independent, so they run side by side.
test("the command line refuses anything but one --check, before it writes a report", async t => {
  const tree = scratchTree(t);
  await Promise.all([
    ["--bogus"], ["-c"], ["--write"], ["--help"], ["check"], ["extra"], [""], [" --check"], ["--CHECK"],
    ["--check=true"], ["--check", "--check"], ["--check", "extra"], ["extra", "--check"], ["--check", ""], ["--", "--check"],
  ].map(async args => {
    assert.deepEqual(await node(tree.dir, [tree.script, ...args]), { status: 1, stdout: "", stderr: USAGE }, JSON.stringify(args));
  }));
  assert.equal(existsSync(tree.path), false);
});

test("without arguments the command writes the committed bytes", async t => {
  await Promise.all([undefined, "[]\n"].map(async report => {
    const tree = scratchTree(t, { report });
    assert.deepEqual(await node(tree.dir, [tree.script]), { status: 0, stdout: summary(), stderr: "" });
    assert.equal(readFileSync(tree.path, "utf8"), COMMITTED);
  }));
});

test("--check accepts only the exact current report and never repairs it", async t => {
  const current = scratchTree(t, { report: COMMITTED });
  assert.deepEqual(await node(current.dir, [current.script, "--check"]), { status: 0, stdout: summary(), stderr: "" });
  const oneUnit = COMMITTED.replace('"$bigint": "86400"', '"$bigint": "86401"');
  const hidden = COMMITTED.replace('"verdict": "disagree"', '"verdict": "agree"');
  await Promise.all([oneUnit, hidden, COMMITTED.trimEnd(), COMMITTED + "\n", "[]\n", "", undefined].map(async report => {
    assert.notEqual(report, COMMITTED);
    const tree = scratchTree(t, { report });
    const run = await node(tree.dir, [tree.script, "--check"]);
    assert.equal(run.status, 1);
    assert.equal(run.stdout, "");
    assert.match(run.stderr, report === undefined ? /report missing/ : /report stale/);
    assert.equal(existsSync(tree.path) ? readFileSync(tree.path, "utf8") : undefined, report);
  }));
});

test("the command refuses other profiles before it loads the implementation", async t => {
  const tree = scratchTree(t, { implementation: false });
  await Promise.all(["devnet", "localnet", "mainnet", ""].flatMap(profile => [[], ["--check"]].map(async args => {
    assert.deepEqual(await node(tree.dir, [tree.script, ...args], profile),
      { status: 1, stdout: "", stderr: REFUSAL + "\n" }, JSON.stringify(profile));
  })));
  // Control: with the test profile this tree does reach the missing implementation.
  const control = await node(tree.dir, [tree.script]);
  assert.equal(control.status, 1);
  assert.match(control.stderr, /Cannot find module .*frontier-ledger/);
  assert.equal(existsSync(tree.path), false);
});

test("an unset profile is refused by the ledger outside a test worker, not read as test", async t => {
  const tree = scratchTree(t);
  const run = await node(tree.dir, [tree.script], null);
  assert.equal(run.status, 1);
  assert.equal(run.stdout, "");
  assert.match(run.stderr, /Frontier profile unset/);
  assert.equal(existsSync(tree.path), false);
});

test("a run through a symlink is checked like a direct run", async t => {
  const linked = report => {
    const tree = scratchTree(t, { report });
    symlinkSync(tree.script, join(tree.dir, "file-link.mjs"));
    symlinkSync(join(tree.dir, "scripts"), join(tree.dir, "folder-link"));
    return tree;
  };
  const current = linked(COMMITTED), outdated = linked("[]\n");
  await Promise.all(["file-link.mjs", "folder-link/oracle-diff-f5.mjs"].flatMap(link => [
    async () => assert.deepEqual(await node(outdated.dir, [join(outdated.dir, link), "--bogus"]),
      { status: 1, stdout: "", stderr: USAGE }, link),
    async () => assert.deepEqual(await node(outdated.dir, [join(outdated.dir, link), "--check"], "devnet"),
      { status: 1, stdout: "", stderr: REFUSAL + "\n" }, link),
    async () => {
      const run = await node(outdated.dir, [join(outdated.dir, link), "--check"]);
      assert.equal(run.status, 1, link);
      assert.match(run.stderr, /report stale/, link);
    },
    async () => assert.deepEqual(await node(current.dir, [join(current.dir, link), "--check"]),
      { status: 0, stdout: summary(), stderr: "" }, link),
  ]).map(run => run()));
});

test("importing the runner does not run its command line", async t => {
  const tree = scratchTree(t);
  const code = "await import(" + JSON.stringify(pathToFileURL(tree.script).href) + "); console.log('imported');";
  // No script argument, one that is not a file, and another real module.
  await Promise.all([[], ["no-such-file.mjs"], [join(tree.dir, "scripts/oracle-diff-f5-period.mjs")]].map(async entry => {
    assert.deepEqual(await node(tree.dir, ["--input-type=module", "-e", code, ...entry]),
      { status: 0, stdout: "imported\n", stderr: "" }, entry.join());
  }));
  assert.equal(existsSync(tree.path), false);
});
