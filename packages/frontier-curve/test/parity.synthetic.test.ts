import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { paths } from "../src/model.synthetic.js";
import { assessRecorded, runSynthetic } from "../src/corpus.js";
import { generate } from "./fixtures/corpus.synthetic.js";

test("both candidate paths exercise complete synthetic cohorts, three finishing modes and reverse trades", async () => {
  for (const path of paths) {
    const rows = await generate(path);
    const report = runSynthetic(path, rows);
    assert.deepEqual(report.failures, []);
    assert.deepEqual(report.count, { finalFills: 120, migrations: 40, negatives: 400 });
    const first = report.trades[0];
    // For S=2n, B=n, R=3n the ideal opening is (4n,3n). A debit
    // of 3n therefore receives exactly 2n on both models.
    assert.equal(first.idealNumerator, first.nativeReceipt * first.denominator);
    assert.equal(report.sells, 40);
    assert.deepEqual(Object.values(report.perMode), [40, 40, 40]);
    assert.equal(report.verdict, "synthetic-pass");
    if (path === "dbc-damm") assert(report.trades.some(row => row.nativeMinusIdealNumerator < 0n));
    assert.equal(report.trades.length, path === "dbc-damm" ? 165 : 160);
  }
});

test("one-unit observation and post-state mutations produce exact field witnesses", async () => {
  const [row] = await generate("dbc-damm");
  const corrupted = structuredClone(row);
  corrupted.observed.receipt++;
  assert.deepEqual(runSynthetic(row.path, [corrupted]).failures, [{ id: row.id, field: "receipt",
    expected: String(row.observed.receipt), observed: String(corrupted.observed.receipt) }]);
  const post = structuredClone(row);
  post.observed.post.raised--;
  assert.equal(runSynthetic(row.path, [post]).failures[0].field, "post.raised");
  assert.throws(() => runSynthetic(row.path, [row, corrupted]), /Conflicting replay/);
});

test("replays cannot fill a deficit and recorded or localnet labels cannot enter synthetic comparison", async () => {
  const [row] = await generate("launchlab-cpmm");
  const report = runSynthetic(row.path, [row, { ...row, id: "copy" }]);
  assert.equal(report.verdict, "synthetic-incomplete");
  assert.equal(report.deficit.finalFills, 99);
  assert.deepEqual(assessRecorded(row.path, []).deficit, { finalFills: 100, migrations: 20, negatives: 30 });
  // @ts-expect-error a synthetic entry cannot contribute to recorded progress
  assert.throws(() => assessRecorded(row.path, [row]), /Unsupported recorded/);
  const missingPermission = (await generate(row.path)).filter(entry => entry.observed.status !== "permission");
  assert.equal(runSynthetic(row.path, missingPermission).verdict, "synthetic-incomplete");
  // @ts-expect-error recorded entries are outside this runner's input type
  assert.throws(() => runSynthetic(row.path, [{ ...row, lane: "recorded" }]), /Invalid/);
  // @ts-expect-error only test profile observations may enter
  assert.throws(() => runSynthetic(row.path, [{ ...row, profile: "localnet" }]), /Invalid/);
  const verdict: "synthetic-pass" | "synthetic-fail" | "synthetic-incomplete" = report.verdict;
  assert.equal(verdict, "synthetic-incomplete");
});

test("public entry stays behind the owner decision", async () => {
  assert.deepEqual(Object.keys(await import("@bark/frontier-curve")), []);
  for (const profile of ["test", "devnet", "localnet"]) {
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", 'await import("@bark/frontier-curve")'], {
      env: { BARK_FRONTIER_PROFILE: profile, BARK_FRONTIER_F02: profile === "test" ? "test" : "off" }, encoding: "utf8" });
    assert.equal(child.status, 1);
    assert.match(child.stderr, /OwnerDecisionPending/);
  }
});
