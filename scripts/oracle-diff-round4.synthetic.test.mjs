import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const script = join(root, "scripts/oracle-diff-round4.mjs");
const index = "docs/oracles/round4-diff-index.synthetic.json";
const rational = "docs/audit/R4-ORACLE-DIFFS.json";
const summary = "round-four synthetic report rows: 1394, 1126 agree, 268 disagree\n";

function run(cwd, args = ["--check"], env = { BARK_FRONTIER_PROFILE: "test" }) {
  const { error, signal, status, stdout, stderr } = spawnSync(process.execPath, [script, ...args], {
    cwd, env, encoding: "utf8",
  });
  assert.ifError(error);
  assert.equal(signal, null);
  return { status, stdout, stderr };
}

function rejected(result, message, label) {
  assert.deepEqual(result, { status: 1, stdout: "", stderr: message + "\n" }, label);
}

function workspace(t) {
  const cwd = mkdtempSync(join(tmpdir(), "oracle-diff-round4-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  return cwd;
}

// Stub child checks so malformed copies reach the indexer.
function copiedReports(t) {
  const cwd = workspace(t);
  for (const dir of ["scripts", "docs/audit", "docs/oracles"]) mkdirSync(join(cwd, dir), { recursive: true });
  copyFileSync(join(root, index), join(cwd, index));
  for (const area of ["rational", "f1", "f2", "f3", "f4", "f5"]) {
    const report = area === "rational" ? rational : `docs/oracles/${area}-diffs.synthetic.json`;
    const child = area === "rational" ? "oracle-diff" : `oracle-diff-${area}`;
    copyFileSync(join(root, report), join(cwd, report));
    writeFileSync(join(cwd, "scripts", child + ".mjs"), `
      import assert from "node:assert/strict";
      assert.deepEqual(process.argv.slice(2), ["--check"]);
      assert.equal(process.env.BARK_FRONTIER_PROFILE, "test");
    `);
  }
  return cwd;
}

test("round four rejects unknown, positional and repeated CLI arguments", t => {
  const cwd = workspace(t);
  for (const args of [["--write"], ["check"], ["--check=true"], ["--check", "--write"], ["--check", "--check"]]) {
    rejected(run(cwd, args), "usage: node scripts/oracle-diff-round4.mjs [--check]", JSON.stringify(args));
  }
});

test("round four rejects explicit non-test profiles before checking or writing", t => {
  const cwd = workspace(t);
  for (const profile of ["mainnet", "devnet", "localnet", "", "TEST", " test", "test ", "test\n", "unknown"]) {
    for (const args of [[], ["--check"]]) {
      rejected(run(cwd, args, { BARK_FRONTIER_PROFILE: profile }),
        "round-four oracle comparisons require the synthetic test profile", JSON.stringify({ profile, args }));
    }
  }
});

test("round-four --check repeats the real summary without changing index bytes", () => {
  const before = readFileSync(join(root, index));
  for (let pass = 0; pass < 2; pass++) {
    assert.deepEqual(run(root), { status: 0, stdout: summary, stderr: "" });
    assert.deepEqual(readFileSync(join(root, index)), before);
  }
});

test("round four defaults to synthetic checks and refuses stale index bytes", t => {
  const cwd = copiedReports(t);
  assert.deepEqual(run(cwd, ["--check"], {}), { status: 0, stdout: summary, stderr: "" });
  const stale = readFileSync(join(cwd, index), "utf8").trimEnd();
  writeFileSync(join(cwd, index), stale);
  rejected(run(cwd), "round-four index stale; regenerate after review");
  assert.equal(readFileSync(join(cwd, index), "utf8"), stale);
  assert.deepEqual(run(cwd, []), { status: 0, stdout: summary, stderr: "" });
  assert.deepEqual(readFileSync(join(cwd, index)), readFileSync(join(root, index)));
});

test("round four stops at a failed area freshness check", t => {
  const cwd = copiedReports(t);
  writeFileSync(join(cwd, "scripts/oracle-diff-f1.mjs"), `
    process.stderr.write("synthetic stale report");
    process.exitCode = 1;
  `);
  rejected(run(cwd), "F1 report check failed: synthetic stale report");
});

test("round four requires nonempty report arrays", t => {
  const cwd = copiedReports(t);
  for (const value of [[], null, { length: 1 }]) {
    writeFileSync(join(cwd, rational), JSON.stringify(value));
    rejected(run(cwd), "rational report is empty", JSON.stringify(value));
  }
});

test("round four rejects malformed rows and duplicate IDs at constant totals", t => {
  const cwd = copiedReports(t);
  const rows = JSON.parse(readFileSync(join(cwd, rational), "utf8"));
  const last = rows.pop();
  for (const [label, replacement] of [
    ["empty ID", { ...last, id: "" }],
    ["whitespace in ID", { ...last, id: "bad id" }],
    ["non-string ID", { ...last, id: 1 }],
    ["duplicate ID", { ...last, id: rows[0].id }],
    ["null row", null],
    ["non-synthetic", { ...last, synthetic: false }],
    ["truthy synthetic tag", { ...last, synthetic: "true" }],
    ["unknown verdict", { ...last, verdict: "unknown" }],
    ["missing verdict", { ...last, verdict: undefined }],
  ]) {
    writeFileSync(join(cwd, rational), JSON.stringify([...rows, replacement]));
    rejected(run(cwd), "rational invalid or duplicate report row", label);
  }
  assert.deepEqual(readFileSync(join(cwd, index)), readFileSync(join(root, index)));
});

test("round four refuses a disagreement without a reviewed disposition", t => {
  const cwd = copiedReports(t);
  const rows = JSON.parse(readFileSync(join(cwd, rational), "utf8"));
  rows[0].verdict = "disagree";
  writeFileSync(join(cwd, rational), JSON.stringify(rows));
  rejected(run(cwd), "rational disagreement has no unique review disposition");
});
