// Synthetic and offline: more new rows than the fetcher can list or read must reach the health history.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createRpcFetcher, type FetchLike } from "@bark/rpc";
import { FileEventStore, startScheduler } from "@bark/runner";

test("a stretch that was never listed is recorded as unknown history, and survives a restart", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-fetch-burst-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "events.jsonl");
  let newest = 10;
  const fetchImpl: FetchLike = async (_url, init) => {
    const { method, params } = JSON.parse(init.body) as { method: string; params: [string, { before?: string; limit: number }] };
    if (method === "getSignaturesForAddress" && params[1].before !== undefined) {
      return { ok: false, status: 400, text: async () => "synthetic: no older pages" };
    }
    const result = method === "getSignaturesForAddress"
      ? Array.from({ length: Math.min(newest, params[1].limit) }, (_, at) => ({ signature: "s" + (newest - at), slot: newest - at, blockTime: 1, err: null }))
      : method === "getTransaction"
        ? { slot: Number(params[0].slice(1)), blockTime: 1, transaction: { message: { accountKeys: ["A"] } }, meta: { err: null } }
        : null;
    return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: 1, result }) };
  };
  const fetcher = createRpcFetcher({ url: "https://rpc.invalid", address: "fixture-address", fetchImpl, limit: 10 });
  let polls = 0;
  let afterFullPage: boolean | undefined;
  let done!: () => void;
  const thrice = new Promise<void>((resolve) => { done = resolve; });
  const scheduler = startScheduler({
    store: new FileEventStore(file), source: "pumpfun", intervalMs: 10, fetchBatch: fetcher.fetchBatch, decode: () => [],
    sleep: () => {
      polls += 1;
      if (polls === 2) afterFullPage = scheduler.status().history?.unknownExtent;
      newest = polls === 1 ? 20 : 100;
      if (polls < 3) return Promise.resolve();
      done();
      return new Promise<void>(() => {});
    },
  });
  await thrice;
  const { runs, history } = scheduler.status();
  await scheduler.stop();
  assert.equal(runs, 3, "the poll itself succeeds");
  assert.equal(afterFullPage, false, "ten new rows fit in a page");
  assert.equal(history?.unknownExtent, true);
  assert.deepEqual(history?.unknownIntervals, [{ from: 20, to: 20, status: "unknown" }, { from: 91, to: 91, status: "unknown" }]);
  assert.deepEqual(new FileEventStore(file).historyStatus().unknownIntervals, history?.unknownIntervals);
});
