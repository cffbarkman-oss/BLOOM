import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const loadOracle = () => import("../docs/oracles/staged/dist/src/rational.js");
const loadRunner = () => import("./oracle-diff.mjs");

test("oracle reduces exact fractions", async () => {
  const { rational } = await loadOracle();
  assert.deepEqual(rational(4n, 6n), { numerator: 2n, denominator: 3n });
  assert.deepEqual(rational(0n, 19n), { numerator: 0n, denominator: 1n });
  assert.deepEqual(rational(3200000000000000n, 3n), { numerator: 3200000000000000n, denominator: 3n });
});

test("oracle exact arithmetic above safe integer range", async () => {
  const { rational, add, subtract, multiply, divide, compare } = await loadOracle();
  const x = rational(18446744073709551615n, 3n);
  const y = rational(7n, 11n);
  assert.deepEqual(subtract(add(x, y), y), x);
  assert.deepEqual(divide(multiply(x, y), y), x);
  assert.deepEqual(multiply(rational(2n, 3n), rational(9n, 4n)), rational(3n, 2n));
  assert.equal(compare(x, rational(18446744073709551614n, 3n)), 1);
  assert.equal(compare(y, x), -1);
  assert.equal(compare(rational(2n, 3n), rational(10n, 15n)), 0);
});

test("oracle exact rounding with nonzero remainders", async () => {
  const { rational, floor, ceil } = await loadOracle();
  for (const [n, d, down, up] of [
    [0n, 3n, 0n, 0n], [3n, 3n, 1n, 1n],
    [800000000n, 3n, 266666666n, 266666667n],
    [18446744073709551615n, 2n, 9223372036854775807n, 9223372036854775808n],
  ]) {
    assert.equal(floor(rational(n, d)), down);
    assert.equal(ceil(rational(n, d)), up);
  }
});

test("oracle rejects invalid rational domains", async () => {
  const { rational, floor, ceil, subtract, divide } = await loadOracle();
  assert.throws(() => rational(-1n, 3n), RangeError);
  assert.throws(() => rational(1n, -3n), RangeError);
  assert.throws(() => rational(0n, 0n), RangeError);
  assert.throws(() => rational(1, 3n), TypeError);
  assert.throws(() => floor({ numerator: 1n, denominator: 0n }), RangeError);
  assert.throws(() => ceil({ numerator: -1n, denominator: 1n }), RangeError);
  assert.throws(() => divide(rational(1n), rational(0n)), RangeError);
  assert.throws(() => subtract(rational(1n), rational(2n)), RangeError);
});

test("planted disagreement remains a report row", async () => {
  const { buildReport, updateReport } = await loadRunner();
  const dir = mkdtempSync(join(tmpdir(), "oracle-diff-"));
  try {
    const output = join(dir, "diffs.json");
    const vectors = [
      { id: "synthetic.same", synthetic: true, input: 9n },
      { id: "synthetic.planted", synthetic: true, input: 7n },
    ];
    const report = await buildReport(vectors, n => ({ amount: n }), n => ({ amount: n === 7n ? 8n : n }));
    assert.deepEqual(report.map(row => row.verdict), ["agree", "disagree"]);
    assert.deepEqual(report[1], {
      id: "synthetic.planted", synthetic: true, oracle: { amount: { $bigint: "7" } },
      implementation: { amount: { $bigint: "8" } }, verdict: "disagree",
    });
    updateReport(output, report);
    assert.doesNotThrow(() => updateReport(output, report, { check: true }));
    assert.deepEqual(JSON.parse(readFileSync(output, "utf8")), report);
    writeFileSync(output, "{}\n");
    assert.throws(() => updateReport(output, report, { check: true }), /stale|malformed/);
    assert.equal(readFileSync(output, "utf8"), "{}\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("diff refuses malformed or missing comparison values", async () => {
  const { buildReport } = await loadRunner();
  const vectors = [{ id: "synthetic.value", synthetic: true, input: 0n }];
  await assert.rejects(() => buildReport(vectors, () => undefined, () => 0n), /unsupported/);
  await assert.rejects(() => buildReport(vectors, () => 0n, () => NaN), /unsupported/);
  await assert.rejects(() => buildReport(vectors, () => 0n, () => 0), /unsupported/);
  await assert.rejects(() => buildReport([...vectors, ...vectors], () => 0n, () => 0n), /duplicate/);
  await assert.rejects(() => buildReport([{ ...vectors[0], synthetic: false }], () => 0n, () => 0n), /synthetic/);
});

test("committed oracle-diff report is current", () => {
  const run = spawnSync(process.execPath, ["scripts/oracle-diff.mjs", "--check"], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
});

test("diff isolates inputs and canonicalizes object order", async () => {
  const { buildReport } = await loadRunner();
  const vectors = [{ id: "synthetic.isolation", synthetic: true, input: { amount: 9n } }];
  const rows = await buildReport(vectors, input => {
    input.amount = 0n;
    return { z: true, a: 9n };
  }, input => ({ a: input.amount, z: true }));
  assert.equal(vectors[0].input.amount, 9n);
  assert.deepEqual(rows[0].oracle, { a: { $bigint: "9" }, z: true });
  assert.equal(rows[0].verdict, "agree");
});

test("diff records unexpected evaluator throws as disagreements", async () => {
  const { buildReport } = await loadRunner();
  const vectors = [{ id: "synthetic.throw", synthetic: true, input: 0n }];
  const refuse = () => { throw new Error("synthetic fault"); };
  const rows = await buildReport(vectors, refuse, refuse);
  assert.equal(rows[0].verdict, "disagree");
  assert.deepEqual(rows[0].oracle, { $evaluation: "threw" });
  assert.deepEqual(rows[0].implementation, { $evaluation: "threw" });
});

test("diff distinguishes bigint from textual values", async () => {
  const { buildReport } = await loadRunner();
  const vectors = [{ id: "synthetic.type", synthetic: true, input: 7n }];
  const [row] = await buildReport(vectors, () => 7n, () => "7");
  assert.equal(row.verdict, "disagree");
  assert.deepEqual(row.oracle, { $bigint: "7" });
  assert.equal(row.implementation, "7");
  await assert.rejects(() => buildReport(vectors, () => ({ $bigint: "7" }), () => 7n), /reserved tag/);
});
