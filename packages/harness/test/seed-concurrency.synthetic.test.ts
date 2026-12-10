import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { buildDataset, loadHarnessConfig, openSeedReadModel, SEED_FILENAME, serializeDataset } from "../src/index.js";

const script = fileURLToPath(new URL("../../../../scripts/seed.mjs", import.meta.url));
const alternate = fileURLToPath(new URL("../../config/alternate.synthetic.json", import.meta.url));

function temporary(t: TestContext): string {
  const path = mkdtempSync(join(realpathSync(tmpdir()), "bark-seed-concurrency-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

function writer(directory: string, config?: string): Promise<{ status: number; stdout: string; stderr: string }> {
  const env = { ...process.env, BARK_ENV: "synthetic", BARK_DATA_DIR: directory };
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [script, ...(config === undefined ? [] : ["--config", config])],
      { env, encoding: "utf8", timeout: 15_000 }, (error, stdout, stderr) => {
        if (error && (typeof error.code !== "number" || error.signal !== null || error.killed)) {
          reject(error);
        } else {
          resolve({ status: error?.code as number | undefined ?? 0, stdout, stderr });
        }
      });
  });
}

async function sameIntent(directory: string, config?: string): Promise<void> {
  // The exporter is a single-writer reference tool; competing callers may
  // refuse rather than wait. They all request exactly the same synthetic bytes.
  const results = await Promise.all(Array.from({ length: 4 }, () => writer(directory, config)));
  assert.ok(results.some(result => result.status === 0), "at least one complete export");
  for (const result of results) {
    if (result.status === 0) {
      assert.match(result.stdout, /synthetic harness result, not provider qualification/);
      assert.equal(result.stderr, "");
    } else {
      assert.equal(result.status, 1);
      assert.equal(result.stdout, "");
      assert.match(result.stderr, /Synthetic seed refused:/);
    }
  }
  const expected = serializeDataset(buildDataset(loadHarnessConfig(config)));
  assert.deepEqual(readdirSync(directory), [SEED_FILENAME]);
  assert.equal(readFileSync(join(directory, SEED_FILENAME), "utf8"), expected);
  assert.equal(serializeDataset(openSeedReadModel(directory).dataset), expected);
}

test("competing identical seed requests leave a complete canonical snapshot", async t => {
  await sameIntent(temporary(t));
});

test("competing identical seed updates leave a complete replacement snapshot", async t => {
  const directory = temporary(t);
  const original = serializeDataset(buildDataset(loadHarnessConfig()));
  writeFileSync(join(directory, SEED_FILENAME), original);
  await sameIntent(directory, alternate);
  assert.notEqual(readFileSync(join(directory, SEED_FILENAME), "utf8"), original);
});

test("retained incomplete export artifact is refused without modifying either file", async t => {
  const directory = temporary(t);
  const original = serializeDataset(buildDataset(loadHarnessConfig()));
  const target = join(directory, SEED_FILENAME);
  const partial = join(directory, ".dataset.synthetic.tmp");
  writeFileSync(target, original);
  // Simulate an interrupted earlier run; do not repair or consume its bytes.
  const retained = '{"synthetic":true,';
  writeFileSync(partial, retained);
  const report = await writer(directory, alternate);
  assert.equal(report.status, 1);
  assert.equal(report.stdout, "");
  assert.match(report.stderr, /refus/i);
  assert.equal(readFileSync(target, "utf8"), original);
  assert.equal(readFileSync(partial, "utf8"), retained);
});
