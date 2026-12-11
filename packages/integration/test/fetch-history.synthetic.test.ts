import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createRpcFetcher, type FetchLike } from "@bark/rpc";
import { FileEventStore, runOnce, startScheduler } from "@bark/runner";

test("AUD-001/005: actual RPC rejection evidence reaches restart-safe scheduler diagnostics, including unattempted items", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-fetch-history-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "events.synthetic.jsonl");
  const signatures = [
    { synthetic: true, signature: "later-unattempted", slot: 43, blockTime: 1_700_000_000, err: null },
    { synthetic: true, signature: "earlier-unavailable", slot: 42, blockTime: 1_700_000_000, err: null },
  ];
  const calls: string[] = [];
  const fetchImpl: FetchLike = async (_url, init) => {
    const { method, params } = JSON.parse(init.body) as { method: string; params: unknown[] };
    calls.push(method);
    if (method === "getSignaturesForAddress") {
      return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: 1, result: signatures }) };
    }
    assert.equal(method, "getTransaction");
    assert.equal(params[0], "earlier-unavailable");
    return { ok: false, status: 503, text: async () => "synthetic read unavailable" };
  };
  const fetcher = createRpcFetcher({ url: "https://rpc.invalid", address: "fixture-address", fetchImpl });
  let notifyBackoff!: () => void;
  const backoff = new Promise<void>((resolve) => { notifyBackoff = resolve; });
  const events = new FileEventStore(file);
  const scheduler = startScheduler({
    store: events,
    source: "pumpfun",
    intervalMs: 10,
    fetchBatch: fetcher.fetchBatch,
    decode: () => [],
    sleep: () => { notifyBackoff(); return new Promise<void>(() => {}); },
  });
  try {
    await backoff;
    assert.equal(scheduler.status().runs, 0);
    assert.equal(scheduler.status().failures, 1);
    assert.equal(fetcher.seen(), 0);
    assert.deepEqual(calls, ["getSignaturesForAddress", "getTransaction"]);
    const history = scheduler.status().history;
    assert.deepEqual(history?.unknownIntervals, [{ from: 42, to: 43, status: "unknown" }]);
    assert.equal(history?.malformedRows, 0);
    assert.equal(history?.unknownExtent, false, "both affected slots were available as explicit evidence");
  } finally {
    await scheduler.stop();
  }
  const reopened = new FileEventStore(file);
  assert.equal(reopened.size(), 0);
  assert.deepEqual(reopened.historyStatus().unknownIntervals, [{ from: 42, to: 43, status: "unknown" }]);
  assert.equal(reopened.historyStatus().malformedRows, 0);
});

test("AUD-005: direct runOnce preserves an unavailable signature even when the fetched batch is empty", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-fetch-once-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "events.synthetic.jsonl");
  const fixture = { synthetic: true, signature: "unavailable", slot: 53, blockTime: 1_700_000_000, err: null };
  const fetchImpl: FetchLike = async (_url, init) => {
    const { method } = JSON.parse(init.body) as { method: string };
    assert.ok(method === "getSignaturesForAddress" || method === "getTransaction");
    const result = method === "getSignaturesForAddress" ? [fixture] : null;
    return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: 1, result }) };
  };
  const fetcher = createRpcFetcher({ url: "https://rpc.invalid", address: "fixture-address", fetchImpl });
  const batch = await fetcher.fetchBatch();
  assert.equal(batch.length, 0);
  const events = new FileEventStore(file);
  const result = runOnce(events, batch, "pumpfun", () => []);
  assert.equal(result.stats.stored, 0);
  assert.deepEqual(events.historyStatus().unknownIntervals, [{ from: 53, to: 53, status: "unknown" }]);
  assert.deepEqual(new FileEventStore(file).historyStatus().unknownIntervals, [{ from: 53, to: 53, status: "unknown" }]);
});
