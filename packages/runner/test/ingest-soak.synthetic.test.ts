import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readCheckpoint, seededKillPoints, budgetBreaches, runSoak, SOAK_BUDGET } from "./ingest-soak-harness.synthetic.js";
import { SOAK_SEED, SOAK_BATCH_SIZE, SOAK_FULL_EVENTS, SOAK_SMOKE_EVENTS } from "./ingest-soak-generator.synthetic.js";

const full = process.env.BARK_SOAK === "1";
const enforced = process.env.BARK_SOAK_ENFORCE === "1";

test("synthetic soak checkpoint and crash schedule refuse invalid progress", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-soak-checkpoint-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "checkpoint.synthetic.json");
  assert.equal(readCheckpoint(path, SOAK_SEED, SOAK_SMOKE_EVENTS), 0);
  const checkpoint = { synthetic: true, version: 1, seed: SOAK_SEED, total: SOAK_SMOKE_EVENTS, nextOffset: SOAK_BATCH_SIZE };
  writeFileSync(path, JSON.stringify(checkpoint));
  assert.equal(readCheckpoint(path, SOAK_SEED, SOAK_SMOKE_EVENTS), SOAK_BATCH_SIZE);
  for (const invalid of [
    "{torn", JSON.stringify({ ...checkpoint, synthetic: false }), JSON.stringify({ ...checkpoint, seed: SOAK_SEED + 1 }),
    JSON.stringify({ ...checkpoint, total: SOAK_FULL_EVENTS }), JSON.stringify({ ...checkpoint, nextOffset: 1 }),
    JSON.stringify({ ...checkpoint, nextOffset: SOAK_SMOKE_EVENTS + SOAK_BATCH_SIZE }),
  ]) {
    writeFileSync(path, invalid);
    assert.throws(() => readCheckpoint(path, SOAK_SEED, SOAK_SMOKE_EVENTS));
  }
  for (const count of [SOAK_SMOKE_EVENTS, SOAK_FULL_EVENTS]) {
    const points = seededKillPoints(SOAK_SEED, count);
    assert.deepEqual(points, seededKillPoints(SOAK_SEED, count));
    assert.equal(points.length, 2);
    assert.deepEqual(points.map(p => p.phase), ["before-append", "after-append"]);
    assert.ok(points[0]!.offset > 0 && points[0]!.offset < points[1]!.offset && points[1]!.offset < count);
    assert.ok(points.every(p => p.offset % SOAK_BATCH_SIZE === 0));
  }
});

test("synthetic soak budgets retain every breach and allow equality", () => {
  assert.deepEqual(budgetBreaches({ rssBytes: SOAK_BUDGET.rssBytes, heapBytes: SOAK_BUDGET.heapBytes,
    intervalMs: SOAK_BUDGET.intervalMs, openMs: SOAK_BUDGET.openMs, hashMs: SOAK_BUDGET.hashMs }), []);
  assert.deepEqual(budgetBreaches({ rssBytes: SOAK_BUDGET.rssBytes + 1, heapBytes: SOAK_BUDGET.heapBytes + 1,
    intervalMs: SOAK_BUDGET.intervalMs + 1, openMs: SOAK_BUDGET.openMs + 1, hashMs: SOAK_BUDGET.hashMs + 1 }),
  ["rssBytes", "heapBytes", "intervalMs", "openMs", "hashMs"]);
});

test("synthetic ingest soak survives seeded crashes and matches clean replay", { timeout: full ? 900_000 : 60_000 }, async t => {
  const report = await runSoak(full ? SOAK_FULL_EVENTS : SOAK_SMOKE_EVENTS, t.signal, enforced);
  t.diagnostic(JSON.stringify(report));
  assert.equal(report.synthetic, true);
  assert.equal(report.crashes.length, 2);
  assert.deepEqual(report.restarted.state, report.clean.state);
  assert.deepEqual(report.rebuilt.state, report.clean.state);
  if (enforced) assert.deepEqual(report.breaches, [], "enforced synthetic soak budgets");
});
