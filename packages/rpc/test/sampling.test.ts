import assert from "node:assert/strict";
import { test } from "node:test";
import { createRpcFetcher, type FetchLike } from "../src/fetcher.js";

/** A mock that answers the json and base64 transaction calls differently. */
function mock(): FetchLike {
  return async (_url, init) => {
    const body = JSON.parse(init.body) as { method: string; params: unknown[] };
    if (body.method === "getSignaturesForAddress") {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: [
              { signature: "sig-b", slot: 2, blockTime: 200, err: null },
              { signature: "sig-a", slot: 1, blockTime: 100, err: null },
            ],
          }),
      };
    }
    const options = body.params[1] as { encoding?: string };
    if (options.encoding === "base64") {
      // a one-signature v1 transaction: version byte first
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({ jsonrpc: "2.0", id: 1, result: { transaction: [Buffer.from([0x81, 1, 0, 16]).toString("base64"), "base64"] } }),
      };
    }
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: { slot: 1, blockTime: 100, transaction: { message: { accountKeys: ["A"] } }, meta: { err: null, logMessages: [] } },
        }),
    };
  };
}

test("sampling labels one transaction in N with its wire format", async () => {
  const fetcher = createRpcFetcher({ url: "https://rpc.test", address: "ADDR", fetchImpl: mock(), versionSampleEvery: 2 });
  const transactions = await fetcher.fetchBatch();
  assert.equal(transactions.length, 2);
  const sampled = transactions.filter((t) => t.version !== undefined);
  assert.equal(sampled.length, 1, "one of two is sampled when every = 2");
  assert.equal(sampled[0]?.version, 1);
  assert.equal(transactions.filter((t) => t.version === undefined).length, 1, "the other is unchecked, not assumed");
});

test("sampling off means no versions are claimed", async () => {
  const fetcher = createRpcFetcher({ url: "https://rpc.test", address: "ADDR", fetchImpl: mock() });
  const transactions = await fetcher.fetchBatch();
  assert.equal(transactions.every((t) => t.version === undefined), true);
});

test("stopping a sampled poll cancels the provider without committing an incomplete batch", async () => {
  const controller = new AbortController();
  const signals: Array<AbortSignal | undefined> = [];
  const respond = mock();
  let cancelSample = true;
  const fetcher = createRpcFetcher({
    url: "https://rpc.test",
    address: "ADDR",
    versionSampleEvery: 1,
    fetchImpl: async (url, init) => {
      signals.push(init.signal);
      const body = JSON.parse(init.body);
      if (cancelSample && body.params[1]?.encoding === "base64") {
        controller.abort();
        throw controller.signal.reason;
      }
      return respond(url, init);
    },
  });

  await assert.rejects(fetcher.fetchBatch(controller.signal), { name: "AbortError" });
  assert.equal(signals.length, 3, "only the signature list, transaction and sample were requested");
  assert.deepEqual(signals.slice(0, 2), [controller.signal, controller.signal]);
  // Optional work has its own bounded deadline in addition to caller cancellation.
  assert.notEqual(signals[2], controller.signal);
  assert.equal(signals[2]?.aborted, true);
  assert.equal(signals[2]?.reason, controller.signal.reason);
  assert.equal(fetcher.seen(), 0, "the cancelled poll commits no signatures");

  signals.length = 0;
  await assert.rejects(fetcher.fetchBatch(controller.signal), { name: "AbortError" });
  assert.equal(signals.length, 0, "an already cancelled poll makes no requests");

  cancelSample = false;
  const retry = await fetcher.fetchBatch();
  assert.deepEqual(retry.map((transaction) => transaction.signature), ["sig-a", "sig-b"]);
  assert.equal(fetcher.seen(), 2);
});
