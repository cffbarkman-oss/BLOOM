import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { BoundedSeenSet, createEngine, fileChannel, LiquidityWatch, withLockedLiquidityState, type SavedWatchEntry } from "../src/index.js";
import { liquidityCheckpointRepositoryContract, seenSetRepositoryContract, alertEngineRepositoryContract, deliveryRepositoryContract } from "../test-kit/repository.js";

function pathFor(t: TestContext, name: string): string {
  const dir = mkdtempSync(join(tmpdir(), "bark-alert-contract-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, name);
}

test("liquidity checkpoint contract: memory snapshot representation", async () => {
  let saved: Record<string, SavedWatchEntry> = {};
  await liquidityCheckpointRepositoryContract({
    async use(run) {
      const restored = LiquidityWatch.fromJSON(saved);
      assert.equal(restored.status, "valid");
      await run(restored.watch, () => { saved = restored.watch.toJSON(); });
    },
  });
});

test("liquidity checkpoint contract: file", async t => {
  const path = pathFor(t, "liquidity.synthetic.json");
  await liquidityCheckpointRepositoryContract({
    async use(run) {
      await withLockedLiquidityState(path, async (_path, save, watch) => run(watch, () => save(watch)));
    },
  });
});

test("bounded seen set contract: memory", () => seenSetRepositoryContract(new BoundedSeenSet(2)));
test("alert engine state contract: memory", () => alertEngineRepositoryContract(createEngine));
test("delivery log contract: local buffer", async () => {
  const lines: string[] = [];
  await deliveryRepositoryContract({
    channel: () => fileChannel("app", "buffer.synthetic.jsonl", (_path, text) => lines.push(text)),
    rows: () => lines.map(line => JSON.parse(line)),
  });
});
test("delivery log contract: file", async t => {
  const path = pathFor(t, "delivery.synthetic.jsonl");
  await deliveryRepositoryContract({
    channel: () => fileChannel("app", path, (filePath, text) => appendFileSync(filePath, text)),
    rows: () => existsSync(path) ? readFileSync(path, "utf8").trimEnd().split("\n").map(line => JSON.parse(line)) : [],
  });
});

test.todo("Q08: alert engine and seen set have no file implementation or durable delivery idempotency contract");
