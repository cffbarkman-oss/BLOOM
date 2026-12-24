import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { evaluateWaterfall } from "../docs/oracles/staged/dist/src/f3-waterfall.synthetic.js";
import { rational } from "../docs/oracles/staged/dist/src/rational.js";
import { buildReport } from "./oracle-diff.mjs";
import * as f3 from "./oracle-diff-f3.mjs";

// Every sheet and amount here is invented. Nothing is an approved fee, a capture or a provider result.
process.env.BARK_FRONTIER_PROFILE = "test";

const root = fileURLToPath(new URL("..", import.meta.url));
const script = join(root, "scripts/oracle-diff-f3.mjs");
const committed = join(root, "docs/oracles/f3-diffs.synthetic.json");
const usage = "usage: node scripts/oracle-diff-f3.mjs [--check]\n";
const summary = /^F3 synthetic oracle differences: \d+ agree, \d+ disagree \(report only\)\n$/;
const u64Max = 18446744073709551615n;
const printed = "printed-largest-remainder";

const leg = (id, numerator, denominator) => ({ id, rate: { numerator, denominator } });
const stage = (...legs) => ({ policy: printed, legs });
const sheet = (...stages) => ({ synthetic: true, stages });

/** Runs the CLI as a plain process. The test runner's own marker would stand in for a profile. */
function cli(file, args, profile) {
  const env = { ...process.env, BARK_FRONTIER_PROFILE: profile };
  if (profile === undefined) delete env.BARK_FRONTIER_PROFILE;
  delete env.NODE_TEST_CONTEXT;
  const { status, stdout, stderr } = spawnSync(process.execPath, [file, ...args], { encoding: "utf8", env });
  return { status, stdout, stderr };
}

/** The adapter reads RangeError as a DUT refusal, so a defect must be any other error. */
function defect(message) {
  return error => {
    assert.ok(error instanceof Error && !(error instanceof RangeError), "must not look like a refusal: " + error);
    assert.match(error.message, message);
    return true;
  };
}

test("fraction returns lowest terms and a positive denominator for all four sign pairings", () => {
  for (const [n, d, numerator, denominator] of [
    [6n, 4n, 3n, 2n], [-6n, 4n, -3n, 2n], [6n, -4n, -3n, 2n], [-6n, -4n, 3n, 2n],
    [4n, 6n, 2n, 3n], [-4n, 6n, -2n, 3n], [4n, -6n, -2n, 3n], [-4n, -6n, 2n, 3n],
    [7n, 7n, 1n, 1n], [7n, -7n, -1n, 1n], [1n, -1n, -1n, 1n], [-1n, -1n, 1n, 1n],
    [0n, 1n, 0n, 1n], [0n, 10000n, 0n, 1n], [0n, -10000n, 0n, 1n],
    // The u64 maximum is a multiple of five, so one factor of five leaves the denominator.
    [u64Max * 9999n, 10000n, 36889798798604361319677n, 2000n],
    [u64Max * u64Max, -u64Max, -u64Max, 1n],
  ]) {
    assert.deepEqual(f3.fraction(n, d), { numerator, denominator }, n + "/" + d);
  }
});

test("fraction is exact and canonical over a full signed grid", () => {
  const wrong = [];
  let compared = 0;
  for (let n = -48n; n <= 48n; n++) {
    for (let d = -48n; d <= 48n; d++) {
      if (d === 0n) continue;
      const { numerator, denominator } = f3.fraction(n, d);
      let lowest = true;
      for (let k = 2n; k <= 48n; k++) if (numerator % k === 0n && denominator % k === 0n) lowest = false;
      const same = numerator * d === n * denominator;
      if (!same || !lowest || denominator <= 0n) wrong.push(n + "/" + d + " -> " + numerator + "/" + denominator);
      if (n >= 0n && d > 0n) {
        // The independent reference covers only this quadrant.
        assert.deepEqual({ numerator, denominator }, rational(n, d));
        compared++;
      }
    }
  }
  assert.deepEqual(wrong.slice(0, 5), []);
  assert.equal(compared, 49 * 48);
});

test("fraction reports malformed parts as defects, never as refusals", () => {
  for (const n of [0n, 1n, -1n, u64Max]) assert.throws(() => f3.fraction(n, 0n), defect(/denominator must not be zero/));
  for (const [n, d] of [[1, 2], [4, 2n], [4n, 2], [undefined, undefined], [1n, undefined], [null, 1n], ["1", "2"]]) {
    assert.throws(() => f3.fraction(n, d), defect(/must be bigint/), String(n) + "/" + String(d));
  }
});

test("a sheet translates to exact bps in leg order, zero included", () => {
  const input = sheet(
    stage(leg("bark", 3n, 500n), leg("creator", 3n, 10000n), leg("free", 0n, 1n)),
    stage(leg("pool", 9999n, 10000n), leg("whole", 7n, 7n), leg("scaled", 24n, 20000n)),
  );
  const before = structuredClone(input);
  assert.deepEqual(f3.sheetForImplementation(input), {
    synthetic: true, provisional: true, profile: "test", version: "f3.synthetic",
    stages: [
      [{ category: "bark", bps: 60n }, { category: "creator", bps: 3n }, { category: "free", bps: 0n }],
      [{ category: "pool", bps: 9999n }, { category: "whole", bps: 10000n }, { category: "scaled", bps: 12n }],
    ],
  });
  assert.deepEqual(input, before);
});

test("a rate denominator that is not a positive bigint is rejected by leg name", () => {
  for (const denominator of [0n, -1n, -10000n, 10000, "10000", null, undefined]) {
    for (const numerator of [0n, 1n, -1n]) {
      const bad = leg("late-leg", numerator, denominator);
      // The bad leg comes last, so every leg of every stage must be checked.
      const input = sheet(stage(leg("first", 1n, 10000n)), stage(leg("second", 1n, 10000n), bad));
      assert.throws(() => f3.sheetForImplementation(input), defect(/positive bigint: late-leg$/), String(denominator));
    }
  }
  for (const numerator of [1, "1", null, undefined]) {
    assert.throws(() => f3.sheetForImplementation(sheet(stage(leg("bark", numerator, 10000n)))), TypeError);
  }
});

test("a rate finer than one basis point is rejected, not rounded", () => {
  for (const [n, d] of [[1n, 3n], [1n, 10001n], [1n, 20000n], [-1n, 20000n], [9999999n, 1000000000n], [1n, u64Max]]) {
    const input = sheet(stage(leg("fine", 1n, 10000n), leg("too-fine", n, d)));
    assert.throws(() => f3.sheetForImplementation(input), defect(/^unsupported non-bps rate: too-fine$/), n + "/" + d);
  }
});

test("a policy the DUT sheet cannot express returns null", () => {
  const legs = [leg("bark", 1n, 10000n)];
  for (const unsupported of [
    { policy: "bark-residual", legs, barkId: "bark", barkMaximum: 1n },
    { policy: "Printed-largest-remainder", legs }, { policy: "", legs }, { policy: null, legs }, { legs },
    // Dropping these terms would silently compare a sheet without its ceiling.
    { policy: printed, legs, barkId: "bark" }, { policy: printed, legs, barkMaximum: 0n },
    // The policy decides before any rate is read.
    { policy: "bark-residual", legs: [leg("bark", 1n, 0n)] },
  ]) {
    assert.equal(f3.sheetForImplementation(sheet(unsupported)), null);
    assert.equal(f3.sheetForImplementation(sheet(stage(...legs), unsupported)), null);
    assert.equal(f3.sheetForImplementation(sheet(unsupported, stage(...legs))), null);
  }
});

test("an unsupported policy stays unavailable for both sheet operations", async () => {
  const residual = sheet({ policy: "bark-residual", legs: [leg("bark", 1n, 10000n)], barkId: "bark", barkMaximum: 1n });
  for (const input of [{ op: "waterfall", sheet: residual, gross: 5n }, { op: "inverse", sheet: residual, target: 5n }]) {
    const result = await f3.implementationWaterfall(input);
    assert.deepEqual(Object.keys(result), ["unavailable"]);
    assert.match(result.unavailable, /^Bark-only residual/);
  }
});

test("a zero-fee sheet charges nothing at the largest amount", async () => {
  const zero = { numerator: 0n, denominator: 1n };
  const free = sheet(stage(leg("bark", 0n, 1n), leg("creator", 0n, 10000n)));
  assert.deepEqual(await f3.implementationWaterfall({ op: "waterfall", sheet: free, gross: u64Max }), {
    gross: u64Max, fee: 0n, net: u64Max,
    idealRate: { unavailable: "DUT does not expose ideal unrounded composition" },
    stages: [{ base: u64Max, rawTotal: zero, fee: 0n, net: u64Max, allocations: [0n, 0n], exact: [zero, zero] }],
  });
});

test("refusals made by the DUT itself are still recorded as refusals", async () => {
  const valid = sheet(stage(leg("bark", 1n, 10000n)));
  for (const input of [
    { op: "waterfall", sheet: valid, gross: -1n }, { op: "waterfall", sheet: valid, gross: u64Max + 1n },
    { op: "waterfall", sheet: sheet(stage(leg("bark", -1n, 10000n))), gross: 1n },
    { op: "waterfall", sheet: sheet(stage(leg("bark", 1n, 1n))), gross: 1n },
    { op: "waterfall", sheet: sheet(), gross: 1n },
    { op: "inverse", sheet: valid, target: u64Max },
    { op: "bounded", base: 1n, numerator: 1n, denominator: 0n, minimum: 0n, maximum: 1n },
    { op: "impact", reference: 0n, execution: 1n },
  ]) {
    assert.deepEqual(await f3.implementationWaterfall(input), { refused: true }, input.op);
  }
});

test("an untranslatable rate never agrees with an oracle refusal", async () => {
  const inputs = [
    { op: "waterfall", sheet: sheet(stage(leg("bark", 1n, 0n))), gross: 1n },
    { op: "inverse", sheet: sheet(stage(leg("bark", 1n, 0n))), target: 1n },
    { op: "waterfall", sheet: sheet(stage(leg("bark", -60n, -10000n))), gross: 1n },
  ];
  for (const input of inputs) await assert.rejects(f3.implementationWaterfall(input), defect(/rate denominator/));

  const vectors = inputs.map((input, i) => ({ id: "f3.untranslatable-" + i, synthetic: true, input }));
  for (const row of await buildReport(vectors, evaluateWaterfall, f3.implementationWaterfall)) {
    assert.deepEqual(row.oracle, { refused: true });
    assert.deepEqual(row.implementation, { $evaluation: "threw" });
    assert.equal(row.verdict, "disagree");
  }
});

test("two runs give identical rows that match the committed report", async () => {
  const first = await f3.runF3Diff();
  assert.deepEqual(await f3.runF3Diff(), first);
  assert.ok(JSON.stringify(first, null, 2) + "\n" === readFileSync(committed, "utf8"), "committed F3 report differs");
  assert.deepEqual(first.filter(row => JSON.stringify(row).includes("$evaluation")).map(row => row.id), []);
});

test("a run refuses every explicit profile except test", async t => {
  t.after(() => { process.env.BARK_FRONTIER_PROFILE = "test"; });
  for (const profile of ["devnet", "localnet", "mainnet", "TEST", ""]) {
    process.env.BARK_FRONTIER_PROFILE = profile;
    await assert.rejects(f3.runF3Diff(), defect(/synthetic test profile/), profile);
  }
});

test("bad arguments print only the usage line, whatever the profile", () => {
  const bytes = readFileSync(committed);
  for (const profile of [undefined, "test", "devnet"]) {
    for (const args of [["--write"], ["--CHECK"], ["--check=true"], [""], ["--check", "--check"], ["--check", "extra"]]) {
      assert.deepEqual(cli(script, args, profile), { status: 1, stdout: "", stderr: usage }, args.join(" ") + " " + profile);
    }
  }
  assert.ok(readFileSync(committed).equals(bytes));
});

test("the check flag passes and leaves the committed report untouched", () => {
  const bytes = readFileSync(committed);
  const { mtimeMs, ino } = statSync(committed);
  const passed = cli(script, ["--check"], "test");
  assert.equal(passed.status, 0, passed.stderr);
  assert.match(passed.stdout, summary);
  assert.equal(passed.stderr, "");

  // Without the test profile nothing is evaluated, and the reason is one line instead of a stack.
  for (const [profile, reason] of [[undefined, /^Frontier profile unset[^\n]*\n$/], ["devnet", /^F3 oracle [^\n]*\n$/]]) {
    const refused = cli(script, ["--check"], profile);
    assert.equal(refused.status, 1);
    assert.equal(refused.stdout, "");
    assert.match(refused.stderr, reason);
  }
  assert.ok(readFileSync(committed).equals(bytes));
  assert.deepEqual([statSync(committed).mtimeMs, statSync(committed).ino], [mtimeMs, ino]);
});

test("write mode reproduces the report and check mode never repairs one", t => {
  // A scratch tree, because the script resolves its report path from its own location.
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), "bark-oracle-diff-f3-")));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  mkdirSync(join(scratch, "scripts"));
  mkdirSync(join(scratch, "docs/oracles"), { recursive: true });
  for (const name of ["oracle-diff.mjs", "oracle-diff-f3.mjs", "oracle-diff-f3-outcomes.mjs", "oracle-diff-f3-retry.mjs"]) {
    copyFileSync(join(root, "scripts", name), join(scratch, "scripts", name));
  }
  for (const name of ["packages", "docs/oracles/staged"]) symlinkSync(join(root, name), join(scratch, name));
  const copy = join(scratch, "scripts/oracle-diff-f3.mjs");
  const report = join(scratch, "docs/oracles/f3-diffs.synthetic.json");

  const missing = cli(copy, ["--check"], "test");
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /report missing/);
  assert.equal(existsSync(report), false);

  // An unset profile must stop the run before it can write a report full of failed rows.
  assert.equal(cli(copy, [], undefined).status, 1);
  assert.equal(existsSync(report), false);

  const written = cli(copy, [], "test");
  assert.equal(written.status, 0, written.stderr);
  assert.match(written.stdout, summary);
  assert.ok(readFileSync(report).equals(readFileSync(committed)), "written report differs from the committed one");

  const stale = readFileSync(committed, "utf8").replace('"verdict": "disagree"', '"verdict": "agree"');
  writeFileSync(report, stale);
  const refused = cli(copy, ["--check"], "test");
  assert.equal(refused.status, 1);
  assert.equal(refused.stdout, "");
  assert.match(refused.stderr, /report stale/);
  assert.equal(readFileSync(report, "utf8"), stale);
});
