import assert from "node:assert/strict";
import { test } from "node:test";
import { createRpcFetcher, type FetchLike } from "../src/fetcher.js";

const url = "https://rpc.example.invalid";
const a = { synthetic: true, signature: "a", slot: 10, blockTime: 100, err: null };
const b = { synthetic: true, signature: "b", slot: 11, blockTime: 101, err: null };
const c = { synthetic: true, signature: "c", slot: 12, blockTime: 102, err: null };

function transaction(slot: number) {
  return { synthetic: true, slot, blockTime: 100,
    transaction: { message: { accountKeys: ["MINT"] } },
    meta: { err: null, logMessages: [] } };
}
function reply(result: unknown) {
  return { ok: true, status: 200, text: async () => JSON.stringify({ synthetic: true, result }) };
}

test("AUD-005: a temporarily null transaction is retried after leaving the recent window", async () => {
  let window = [b, a];
  let available = false;
  const fetcher = createRpcFetcher({ url, address: "ADDR", fetchImpl: async (_url, init) => {
    const { method, params } = JSON.parse(init.body);
    if (method === "getSignaturesForAddress") return reply(window);
    if (method === "getBlock") return reply(null);
    if (params[0] === "a" && !available) return reply(null);
    return reply(transaction(params[0] === "a" ? 10 : 11));
  } });
  const first = await fetcher.fetchBatch();
  assert.deepEqual(first.map((tx) => tx.signature), ["b"]);
  assert.deepEqual(first.historyGaps, [{ signature: "a", slot: 10, reason: "fetch-unavailable", attempts: 1 }]);
  assert.deepEqual(fetcher.status(), {
    unresolved: 1, expired: 0, unknownIntervals: [{ from: 10, to: 10, status: "unknown" }], unknownExtent: true,
  });
  window = [b]; // No longer listed, but previously observed a has not been delivered.
  available = true;
  assert.deepEqual((await fetcher.fetchBatch()).map((tx) => tx.signature), ["a"]);
  assert.equal(fetcher.seen(), 2);
  assert.equal(fetcher.status().unresolved, 0);
});

test("AUD-001: a permanent transaction read failure cannot indefinitely retain a successfully fetched prefix", async () => {
  let window = [b, a];
  const fetcher = createRpcFetcher({ url, address: "ADDR", fetchImpl: async (_url, init) => {
    const { method, params } = JSON.parse(init.body);
    if (method === "getSignaturesForAddress") return reply(window);
    if (method === "getBlock") return reply(null);
    if (params[0] === "b") throw new Error("synthetic provider read failure");
    return reply(transaction(params[0] === "a" ? 10 : 12));
  } });
  await assert.rejects(fetcher.fetchBatch(), (error: unknown) => {
    assert.ok(error instanceof Error && "historyGaps" in error);
    assert.deepEqual(error.historyGaps, [
      { signature: "a", slot: 10, reason: "fetch-unavailable", attempts: 0 },
      { signature: "b", slot: 11, reason: "fetch-unavailable", attempts: 1 },
    ]);
    return true;
  });
  assert.equal(fetcher.seen(), 0);
  window = [c, b];
  // a, although absent from the next window, was not acknowledged by the rejected poll.
  const after = await fetcher.fetchBatch();
  assert.deepEqual(after.map((tx) => tx.signature), ["a", "c"]);
  assert.deepEqual(after.historyGaps, [{ signature: "b", slot: 11, reason: "fetch-unavailable", attempts: 2 }]);
  assert.equal(fetcher.seen(), 2);
  const exhausted = await fetcher.fetchBatch();
  assert.equal(exhausted.length, 0);
  assert.deepEqual(exhausted.historyGaps, [{ signature: "b", slot: 11, reason: "fetch-expired", attempts: 3 }]);
  assert.deepEqual(fetcher.status(), {
    unresolved: 0, expired: 1, unknownIntervals: [{ from: 11, to: 11, status: "unknown" }], unknownExtent: true,
  });
  assert.equal((await fetcher.fetchBatch()).historyGaps, undefined, "expired signature stays bounded by tombstone");
});

test("AUD-005: queue overflow and attempt exhaustion remain explicit unknown history", async () => {
  let attempts = 0;
  let window = [c, b, a];
  const fetcher = createRpcFetcher({
    url, address: "ADDR", maxUnresolved: 1, maxReadAttempts: 2,
    fetchImpl: async (_url, init) => {
      const { method } = JSON.parse(init.body);
      if (method === "getSignaturesForAddress") return reply(window);
      attempts += 1;
      return reply(null);
    },
  });
  const first = await fetcher.fetchBatch();
  assert.equal(first.length, 0);
  assert.deepEqual(first.historyGaps, [
    { signature: "a", slot: 10, reason: "fetch-unavailable", attempts: 1 },
    { signature: "b", slot: 11, reason: "fetch-expired", attempts: 1 },
    { signature: "c", slot: 12, reason: "fetch-expired", attempts: 1 },
  ]);
  assert.equal(fetcher.status().unresolved, 1);
  assert.equal(fetcher.status().expired, 2);
  window = [];
  const second = await fetcher.fetchBatch();
  assert.deepEqual(second.historyGaps, [{ signature: "a", slot: 10, reason: "fetch-expired", attempts: 2 }]);
  assert.equal(fetcher.seen(), 0, "expiry must never count as a delivered signature");
  assert.deepEqual(fetcher.status(), {
    unresolved: 0, expired: 3, unknownIntervals: [{ from: 10, to: 12, status: "unknown" }], unknownExtent: true,
  });
  await fetcher.fetchBatch();
  assert.equal(attempts, 4);
});

test("AUD-016: stalled optional block bodies time out even if the provider ignores cancellation", { timeout: 5000 }, async () => {
  const blockSignals: AbortSignal[] = [];
  const fetcher = createRpcFetcher({
    url, address: "ADDR", metadataTimeoutMs: 10,
    fetchImpl: async (_url, init) => {
      const { method, params } = JSON.parse(init.body);
      if (method === "getSignaturesForAddress") return reply([b, a]);
      if (method === "getBlock") {
        blockSignals.push(init.signal!);
        return { ok: true, status: 200, text: () => new Promise<string>(() => {}) };
      }
      return reply(transaction(params[0] === "a" ? 10 : 11));
    },
  });
  const batch = await fetcher.fetchBatch();
  assert.deepEqual(batch.map((tx) => tx.signature), ["a", "b"]);
  assert.ok(batch.every((tx) => tx.transactionIndex === undefined));
  assert.equal(blockSignals.length, 1, "one shared poll budget, not a timeout per stalled slot");
  assert.equal(blockSignals[0]?.aborted, true);
});

test("AUD-016: a stalled version sample does not stall delivered data or exhaust later budgets", { timeout: 5000 }, async () => {
  let window = [a];
  const sampleSignals: AbortSignal[] = [];
  const provider: FetchLike = async (_url, init) => {
    const { method, params } = JSON.parse(init.body);
    if (method === "getSignaturesForAddress") return reply(window);
    if (params[1]?.encoding === "base64" && window === firstWindow) {
      sampleSignals.push(init.signal!);
      return new Promise(() => {});
    }
    if (params[1]?.encoding === "base64") return reply({ transaction: ["gQEA", "base64"], synthetic: true });
    if (method === "getBlock") return reply({ signatures: ["b"] });
    return reply(transaction(params[0] === "a" ? 10 : 11));
  };
  const firstWindow = window;
  const fetcher = createRpcFetcher({ url, address: "ADDR", metadataTimeoutMs: 10, versionSampleEvery: 1, fetchImpl: provider });
  const first = await fetcher.fetchBatch();
  assert.equal(first.length, 1);
  assert.equal(first[0]?.version, undefined);
  assert.equal(first[0]?.transactionIndex, undefined);
  assert.equal(sampleSignals[0]?.aborted, true);
  window = [b];
  const second = await fetcher.fetchBatch();
  assert.equal(second.length, 1);
  assert.equal(second[0]?.version, 1);
  assert.equal(second[0]?.transactionIndex, 0);
});

test("retry and metadata bounds reject unsafe configuration instead of looping or timing out immediately", () => {
  const base = { url, address: "ADDR", fetchImpl: async () => reply([]) };
  for (const invalid of [-1, 0, 1.5, Infinity, NaN]) {
    assert.throws(() => createRpcFetcher({ ...base, maxUnresolved: invalid }));
    assert.throws(() => createRpcFetcher({ ...base, maxReadAttempts: invalid }));
    assert.throws(() => createRpcFetcher({ ...base, metadataTimeoutMs: invalid }));
  }
});
