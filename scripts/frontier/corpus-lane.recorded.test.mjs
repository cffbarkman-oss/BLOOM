import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { calibrate } from "../../packages/frontier-curve/dist/src/calibration.synthetic.js";
import { generate } from "../../packages/frontier-curve/dist/test/fixtures/corpus.synthetic.js";
import { runSynthetic } from "../../packages/frontier-curve/dist/src/corpus.js";
import { scanNativeFixtures } from "./f2-inventory.recorded.mjs";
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

test("F2 inventories every recorded projection independently of the trade-example fallback", () => {
  const inventory = scanNativeFixtures("launchlab-cpmm");
  const root = new URL("../../packages/frontier-solana/test/fixtures/recorded/devnet/", import.meta.url);
  const files = readdirSync(root, { recursive: true }).filter(file => file.endsWith(".json")).sort();
  assert.deepEqual(inventory.rows.filter(row => row.file.startsWith("projections/"))
    .map(row => row.file.slice("projections/".length)).sort(), files);
  assert(inventory.rows.some(row => row.file.endsWith("/raydium-swap-base-input.json") && row.classification === "unreconstructable"));
  assert(inventory.rows.some(row => row.file.endsWith("/meteora-probe.2026-12-05.json") && row.classification === "wrong program"));
  assert.equal(inventory.counts.admitted, 0);
  assert.equal(Object.values(inventory.counts).reduce((a, b) => a + b), inventory.rows.length);
});

test("F2 distinguishes measured empty roots, lane exclusions and self-declared native evidence", t => {
  const temp = mkdtempSync(join(tmpdir(), "bark-f2-"));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const root = pathToFileURL(join(temp, "devnet") + "/");
  const projections = pathToFileURL(join(temp, "projections") + "/");
  mkdirSync(root);
  const scan = () => scanNativeFixtures("launchlab-cpmm", root, projections);
  assert.deepEqual(scan().sources.map(s => s.status), ["scanned", "unavailable"]);
  assert.deepEqual(scan().counts, { admitted: 0, unreconstructable: 0, "wrong program": 0, "wrong lane": 0 });
  const doc = { recorded: true, synthetic: false, cluster: "devnet", profile: "devnet",
    programId: "DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6", commitment: "finalized",
    signature: "1".repeat(64), slot: "1", rawAccountDataHashes: {}, providerIntegers: {}, admitted: true };
  for (const [file, value] of Object.entries({
    "self-declared.json": doc, "conflict.synthetic.json": doc,
    "synthetic.json": { ...doc, synthetic: true }, "local.json": { ...doc, cluster: "localnet" },
    "wrapper.json": { ...doc, captureProfile: "devnet-read-only", fixture: { ...doc, synthetic: true } },
  })) writeFileSync(new URL(file, root), JSON.stringify(value));
  const inventory = scan();
  assert.match(inventory.rows.find(row => row.file.endsWith("/self-declared.json")).reason, /reviewed native/);
  assert.deepEqual(inventory.counts, { admitted: 0, unreconstructable: 1, "wrong program": 0, "wrong lane": 4 });
});

test("F2 requires a last-unit graduation alongside exact-cap and one-unit unused budget", async () => {
  for (const path of ["dbc-damm", "launchlab-cpmm"]) {
    const rows = await generate(path);
    const last = rows.filter(r => r.pre.inventory === 1n && r.observed.status === "fill" &&
      r.observed.receipt === 1n && r.observed.post.inventory === 0n && r.observed.post.raised === r.pre.threshold);
    assert.ok(last.length > 0);
    assert.equal(runSynthetic(path, rows.filter(r => !last.includes(r))).verdict, "synthetic-incomplete");
    const report = runSynthetic(path, rows);
    for (const bucket of ["exactCap", "lastUnit", "dustRemainder", "unusedUnit"]) assert.equal(report.boundaries[bucket], true);
  }
});
