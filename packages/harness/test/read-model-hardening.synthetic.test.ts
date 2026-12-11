import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import fc from "fast-check";
import { FileLedgerStore } from "@bark/ledger";
import {
  buildDataset, loadHarnessConfig, openSeedReadModel, parseHarnessConfig, ReadDataError,
  SEED_FILENAME, serializeDataset,
} from "../src/index.js";

const config = loadHarnessConfig();
const seed = fc.integer({ min: 0, max: 1_000_000_000 });
function temporary(t: TestContext): string {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), "bark-harness-read-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function denied(dir: string, code: 3 | 4, allowRealData = false) {
  assert.throws(() => openSeedReadModel(dir, allowRealData),
    (error: unknown) => error instanceof ReadDataError && error.exitCode === code);
}

test("seed datasets are deterministic across generated clocks and both retained versions", t => {
  const dir = temporary(t);
  const path = join(dir, SEED_FILENAME);
  fc.assert(fc.property(seed, fc.constantFrom(1, 2), (n, version) => {
    const cfg = parseHarnessConfig({ ...config, seed: n });
    const dataset = buildDataset(cfg, version);
    const bytes = serializeDataset(dataset);
    assert.equal(serializeDataset(buildDataset(cfg, version)), bytes);
    assert.equal(dataset.synthetic, true);
    assert.equal(dataset.schemaVersion, version);
    assert.equal(dataset.asOf, new Date((1_700_000_000 + n) * 1000).toISOString());
    assert.equal(new Set(dataset.projects.map(project => project.id)).size, dataset.projects.length);
    assert.ok(dataset.projects.every(project => project.synthetic && project.id.startsWith("SYNTHETIC-seed-" + n + "-")));
    for (const trade of dataset.trades) {
      assert.equal(trade.quoteAmount.status, "unknown");
      assert.equal(trade.price.status, "unknown");
      assert.equal(trade.finality.status, "unknown");
    }
    const decoded = JSON.parse(bytes);
    assert.equal(decoded.projects[0].supply.fixedSupply.units, String(cfg.planning.maxSupply));
    assert.equal(typeof decoded.holders[0].amount.value.units, "string");
    writeFileSync(path, bytes);
    const model = openSeedReadModel(dir);
    assert.deepEqual(model.dataset, dataset);
    assert.equal(serializeDataset(openSeedReadModel(dir).dataset), bytes);
    if (version === 1) {
      assert.equal(model.dataset.ledgerRecords, undefined);
      assert.equal(model.claimStatus("SYNTHETIC-missing-project", "SYNTHETIC-missing-beneficiary").status, "unavailable");
    } else {
      const record = dataset.ledgerRecords![0]!;
      const result = model.claimStatus(record.projectId, record.beneficiaryId);
      assert.equal(result.status, "observed");
      if (result.status !== "observed") assert.fail("missing supplied receipt");
      assert.deepEqual(result.facts, [record]);
      assert.equal(result.facts[0]!.evidence.status, "unknown");
      assert.equal(model.claimStatus(record.projectId, "SYNTHETIC-missing-beneficiary").status, "unknown");
    }
    assert.equal(readFileSync(path, "utf8"), bytes);
  }), { seed: 52121, numRuns: 200 });
});

test("separate seed builds do not share mutable synthetic observation objects", () => {
  const original = buildDataset(config);
  const bytes = serializeDataset(original);
  const returned = original.projects[0]!.actualStage;
  try {
    Reflect.set(returned, "status", "edited");
    assert.equal(serializeDataset(buildDataset(config)), bytes);
  } finally {
    // Keep the previous implementation's shared fixture isolated even if the test fails.
    Reflect.set(returned, "status", "unknown");
  }
});

test("a read-model dataset is detached from future record-only queries", t => {
  const dir = temporary(t);
  const expected = buildDataset(config);
  const bytes = serializeDataset(expected);
  writeFileSync(join(dir, SEED_FILENAME), bytes);
  const model = openSeedReadModel(dir);
  const original = expected.ledgerRecords![0]!;
  const actual = model.dataset.ledgerRecords![0]!;
  Reflect.set(actual, "name", "SYNTHETIC edited title");
  const result = model.claimStatus(original.projectId, original.beneficiaryId);
  assert.deepEqual(result, { status: "observed", facts: [original] });
  assert.equal(readFileSync(join(dir, SEED_FILENAME), "utf8"), bytes);
});

test("generated truncated seed prefixes are refused without altering the persisted bytes", t => {
  const dir = temporary(t);
  const path = join(dir, SEED_FILENAME);
  const bytes = Buffer.from(serializeDataset(buildDataset(config)));
  fc.assert(fc.property(fc.integer({ min: 0, max: bytes.length - 1 }), length => {
    const truncated = bytes.subarray(0, length);
    writeFileSync(path, truncated);
    denied(dir, 4);
    assert.deepEqual(readFileSync(path), truncated);
  }), { seed: 52122, numRuns: 200 });
});

test("synthetic read model distinguishes absent data from invalid schema and integrity", t => {
  const dir = temporary(t);
  const path = join(dir, SEED_FILENAME);
  denied(join(dir, "missing"), 3);
  denied(dir, 3);
  const original = serializeDataset(buildDataset(config));
  for (const malformed of [
    "null", "[]", "{}", "{", Buffer.of(0xc3),
    JSON.stringify({ ...JSON.parse(original), schemaVersion: 3 }),
    JSON.stringify({ ...JSON.parse(original), name: "SYNTHETIC changed title" }, null, 2) + "\n",
    original.trimEnd(),
  ]) {
    writeFileSync(path, malformed);
    denied(dir, 4);
    assert.deepEqual(readFileSync(path), Buffer.from(malformed));
  }
  rmSync(path);
  mkdirSync(path);
  denied(dir, 4);
  denied(path, 3);
});

test("real data opt-in still denies an unqualified read model under F14", t => {
  const dir = temporary(t);
  const path = join(dir, SEED_FILENAME);
  // A wholly fictional record-labelled shape with no affirmative synthetic marker.
  const unqualified = JSON.stringify({ synthetic: false, name: "SYNTHETIC pretend unqualified input" });
  writeFileSync(path, unqualified);
  denied(dir, 4);
  assert.throws(() => openSeedReadModel(dir, true),
    (error: unknown) => error instanceof ReadDataError && error.exitCode === 3 && /F14/.test(error.message));
  assert.equal(readFileSync(path, "utf8"), unqualified);
});

test("record-only read model follows a local journal in append order with detached facts", t => {
  const dir = temporary(t);
  const dataset = buildDataset(config, 1);
  writeFileSync(join(dir, SEED_FILENAME), serializeDataset(dataset));
  const journalPath = join(dir, "ledger.synthetic.jsonl");
  const receipt = buildDataset(config, 2).ledgerRecords![0]!;
  const model = openSeedReadModel(dir);
  fc.assert(fc.property(fc.uniqueArray(fc.nat({ max: 1000 }), { maxLength: 10 }), ids => {
    writeFileSync(journalPath, "");
    const journal = new FileLedgerStore(journalPath);
    // Record-only fixture observations with supplied chronological labels;
    // no balance/entitlement/settlement calculation.
    const { name: _displayName, ...record } = receipt;
    const rows = ids.map(n => ({
      ...record, id: "SYNTHETIC-row-" + n, idempotencyKey: "SYNTHETIC-record-key-" + n,
      recordedAt: new Date((1_700_000_000 + n) * 1000).toISOString(),
    }));
    for (const row of rows) {
      assert.equal(journal.append(row), "appended");
      assert.equal(journal.append(row), "duplicate");
    }
    const bytes = readFileSync(journalPath);
    const result = model.claimStatus(record.projectId, record.beneficiaryId);
    if (rows.length === 0) {
      assert.equal(result.status, "unknown");
    } else {
      assert.equal(result.status, "observed");
      if (result.status !== "observed") assert.fail("missing record-only observation");
      assert.deepEqual(result.facts, rows);
      Reflect.set(result.facts[0]!, "id", "SYNTHETIC-edited-row");
      assert.deepEqual(model.claimStatus(record.projectId, record.beneficiaryId), { status: "observed", facts: rows });
    }
    assert.deepEqual(model.claimStatus(record.projectId, "SYNTHETIC-unmatched"), { status: "unknown" });
    assert.deepEqual(readFileSync(journalPath), bytes);
  }), { seed: 52123, numRuns: 200 });
});

test("malformed, truncated and duplicate local journal records remain unavailable", t => {
  const dir = temporary(t);
  writeFileSync(join(dir, SEED_FILENAME), serializeDataset(buildDataset(config, 1)));
  const journalPath = join(dir, "ledger.synthetic.jsonl");
  const { name: _displayName, ...record } = buildDataset(config, 2).ledgerRecords![0]!;
  const journal = new FileLedgerStore(journalPath);
  assert.equal(journal.append(record), "appended");
  const complete = readFileSync(journalPath, "utf8");
  for (const text of ["{", complete.trimEnd(), complete + complete, complete + "{\n"]) {
    writeFileSync(journalPath, text);
    const model = openSeedReadModel(dir);
    assert.throws(() => model.claimStatus(record.projectId, record.beneficiaryId),
      (error: unknown) => error instanceof ReadDataError && error.exitCode === 4);
    assert.equal(readFileSync(journalPath, "utf8"), text);
  }
  rmSync(journalPath);
  mkdirSync(journalPath);
  const model = openSeedReadModel(dir);
  assert.throws(() => model.claimStatus(record.projectId, record.beneficiaryId),
    (error: unknown) => error instanceof ReadDataError && error.exitCode === 4);
});
