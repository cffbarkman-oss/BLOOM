import assert from "node:assert/strict";
import test from "node:test";
import { calibrate } from "../src/calibration.synthetic.js";
import type { Sample } from "../src/calibration.synthetic.js";

function sample(at: number, receipt: bigint | null): Sample {
  return { synthetic: true, profile: "test", lane: "synthetic", path: "dbc-damm",
    side: "buy", outputMint: "base", outputDecimals: 0, id: String(at), at, target: 9n, receipt };
}
test("training excludes boundary and future rows; held-out bound uses floored base units", () => {
  const rows = [sample(0, 9n), sample(1, 0n), sample(2, 8n), sample(3, 1n)];
  const run = (data: Sample[]) => calibrate("dbc-damm", "buy", data, 2);
  const report = run(rows);
  assert.deepEqual(run([...rows].reverse()), report);
  assert.deepEqual(report.fit, { numerator: 9n, denominator: 18n });
  assert.equal(report.heldOutMaxAbsoluteErrorUnits, 4n);
  assert.equal(report.label, "synthetic-calibration-report");
  assert.deepEqual(run([...rows, sample(4, 99n)]).fit, report.fit);
  for (const missing of [sample(4, null), { ...sample(4, 2n), target: null }]) {
    const sparse = run([...rows, missing]);
    assert.deepEqual(sparse.validation, { assigned: 3, usable: 2 });
    assert.equal(sparse.heldOutMaxAbsoluteErrorUnits, null);
  }
  assert.equal(run(rows.slice(1)).fit, null);
  assert.throws(() => run([...rows, rows[0]]));
  assert.throws(() => run([{ ...rows[0], synthetic: false } as unknown as Sample]));
});

test("the three internal F15 modules deny non-test profiles at import", async () => {
  const { spawnSync } = await import("node:child_process");
  for (const profile of ["devnet", "localnet"]) {
    for (const module of ["frontier-curve/dist/src/calibration.synthetic.js",
      "frontier-solana/dist/src/pause.synthetic.js", "frontier-ledger/dist/src/payment-review.synthetic.js"]) {
      const file = new URL("../../../" + module, import.meta.url);
      const child = spawnSync(process.execPath, ["--input-type=module", "-e",
        'try { await import(process.argv[1]); process.exitCode = 1 } catch (e) { if (e.name !== "OwnerDecisionPending") throw e }',
        file.href], { env: { BARK_FRONTIER_PROFILE: profile }, encoding: "utf8" });
      assert.equal(child.status, 0, child.stderr);
    }
  }
});

test("calibration refuses mixed output denomination and precision", () => {
  const row = { ...sample(0, 3n), outputMint: "base", outputDecimals: 0 };
  for (const mismatch of [{ outputMint: "quote" }, { outputDecimals: 1 }]) {
    assert.throws(() => calibrate("dbc-damm", "buy", [row, { ...row, id: "other", ...mismatch }], 2));
  }
});
