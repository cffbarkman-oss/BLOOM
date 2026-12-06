import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { calibrate } from "../../packages/frontier-curve/dist/src/calibration.synthetic.js";
import { runSynthetic } from "../../packages/frontier-curve/dist/src/corpus.js";
import { recordedReports } from "./corpus-lane.recorded.mjs";

test("A09b buy and sell retain provenance, unknown economic state and the full qualification deficit", t => {
  const temp = mkdtempSync(join(tmpdir(), "bark-recorded-"));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const root = pathToFileURL(join(temp, "devnet") + "/");
  assert.throws(() => recordedReports(root), /Incomplete requested corpus/);
  const [dbc, launch] = recordedReports(root, { exampleFallback: true });
  assert.equal(dbc.rows.length, 0);
  assert.equal(launch.discovery.count, null);
  assert.equal(launch.source, "A09b-examples");
  assert.equal(launch.distinctTransactions, 2);
  assert.deepEqual(launch.classes, { buy: 1, sell: 1, create: 0, failed: 0, migrate: 0, unknown: 0 });
  assert.deepEqual(launch.deficit, { finalFills: 100, migrations: 20, negatives: 30 });
  assert.deepEqual(launch.rows.map(row => [row.provenance.slot, row.provenance.transactionIndex,
    row.instruction.amountIn, row.instruction.minimumAmountOut]), [
    ["529704124", 13, 5000000n, 63448605407n], ["529703924", 6, 133699975505n, 9169407n],
  ]);
  assert.equal(launch.calibration.unknownFinishingMode, 2);
  assert.equal(launch.calibration.admitted, 0);
  for (const row of launch.rows) {
    assert.equal(row.recorded, true);
    assert.equal(row.synthetic, false);
    assert.equal(row.provenance.signature, null);
    assert.equal(row.provenance.programId, "DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6");
    assert.match(row.provenance.capturedAt, /^2026-12-05T/);
    assert.match(row.provenance.decoderVersion, /^A09b\/launchlab:/);
    assert.equal(row.replay, "unreconstructable");
    assert.deepEqual([row.quote, row.outcome, row.calibrationPair], [null, null, null]);
    assert.deepEqual([row.adapterDelta, row.engineRDelta, row.engineIDelta], [null, null, null]);
    assert.deepEqual(launch.calibration.byDirection[row.direction], { witnesses: 1, observedPairs: 0 });
    assert.throws(() => calibrate(launch.path, row.direction, [row], 1), /Invalid synthetic sample/);
    assert.throws(() => runSynthetic(launch.path, [row]), /Invalid synthetic parity entry/);
  }
  assert.deepEqual(Object.keys(launch.calibration.byFinishingMode).sort(), ["bounded-exact-in", "exact-out", "partial-fill"]);
  for (const coverage of Object.values(launch.calibration.byFinishingMode)) {
    assert.deepEqual(coverage, { observedPairs: 0, finalFills: 0, requiredFinalFillsIfSupported: 10 });
  }
});
