import assert from "node:assert/strict";
import { test } from "node:test";
import { ReadTransportError } from "@bark/solana";
import { createRpcFetcher, getSignaturesForAddress, getTransaction, RpcError, type FetchLike } from "../src/fetcher.js";

const url = "https://rpc.example.invalid";
const signature = { synthetic: true, signature: "sig-1", slot: 1, blockTime: 100, err: null };
const transaction = {
  synthetic: true, slot: 1, blockTime: 100,
  transaction: { message: { accountKeys: ["MINT"] } }, meta: null,
};

function reply(payload: unknown, status = 200): Awaited<ReturnType<FetchLike>> {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(payload) };
}

test("AUD-121: JSON-RPC success preserves explicit empty results and unavailable metadata", async () => {
  const entries = await getSignaturesForAddress({
    url, address: "ADDR", fetchImpl: async () => reply({ synthetic: true, result: [] }),
  });
  assert.deepEqual(entries, []);
  const value = await getTransaction({
    url, signature: signature.signature, fetchImpl: async () => reply({ synthetic: true, jsonrpc: "2.0", id: 1, result: transaction }),
  });
  assert.deepEqual(value, {
    signature: signature.signature, slot: 1, blockTime: 100,
    transaction: { message: { accountKeys: ["MINT"] } }, meta: null,
  });
});

test("AUD-121: incomplete and wrong-method responses have a typed protocol classification", async () => {
  const envelopes = [
    { synthetic: true, jsonrpc: "2.0", id: 1 },
    { synthetic: true, jsonrpc: "2.0", id: 1, result: {} },
    { synthetic: true, jsonrpc: "2.0", id: 2, result: [] },
    { synthetic: true, jsonrpc: "2.0", id: 1, error: null },
  ];
  for (const payload of envelopes) {
    await assert.rejects(
      getSignaturesForAddress({ url, address: "ADDR", fetchImpl: async () => reply(payload) }),
      (error: unknown) => {
        assert.ok(error instanceof RpcError);
        assert.ok(error instanceof ReadTransportError);
        assert.deepEqual(error.toJSON(), { code: 0, status: 200, host: "rpc.example.invalid" });
        return true;
      },
    );
  }
});

test("AUD-113/121: RPC HTTP errors have a shared, host-only public diagnostic", async () => {
  await assert.rejects(getTransaction({
    url, signature: signature.signature,
    fetchImpl: async () => reply({ synthetic: true, message: "service unavailable" }, 503),
  }), (error: unknown) => {
    assert.ok(error instanceof ReadTransportError);
    assert.deepEqual(error.toJSON(), { code: 503, status: 503, host: "rpc.example.invalid" });
    assert.equal(error.message, "HTTP failure (code=503, status=503, host=rpc.example.invalid)");
    assert.equal(error.debugDetail(), undefined);
    return true;
  });
});

test("AUD-155: concurrent poll callers are serialized, with distinct successful deliveries", async () => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  let entered!: () => void;
  const started = new Promise<void>((resolve) => { entered = resolve; });
  let windows = 0;
  const fetcher = createRpcFetcher({
    url, address: "ADDR", remember: 1,
    fetchImpl: async (_url, init) => {
      const { method } = JSON.parse(init.body) as { method: string };
      if (method === "getSignaturesForAddress") {
        windows += 1;
        if (windows === 1) {
          entered();
          await pending;
        }
        return reply({ synthetic: true, result: [signature] });
      }
      if (method === "getBlock") return reply({ synthetic: true, result: { signatures: [signature.signature] } });
      return reply({ synthetic: true, result: transaction });
    },
  });

  const first = fetcher.fetchBatch();
  await started;
  const second = fetcher.fetchBatch();
  await Promise.resolve();
  assert.equal(windows, 1, "the next poll waits for the active poll to commit");
  release();
  const [batch, next] = await Promise.all([first, second]);
  assert.deepEqual(batch.map((tx) => tx.signature), [signature.signature]);
  assert.deepEqual(next, []);
  assert.equal(fetcher.seen(), 1);
  assert.deepEqual(await fetcher.fetchBatch(), []);
});

test("AUD-155: failed poll does not poison a later queued poll", async () => {
  let windows = 0;
  const fetcher = createRpcFetcher({
    url, address: "ADDR",
    fetchImpl: async (_url, init) => {
      const { method } = JSON.parse(init.body) as { method: string };
      if (method === "getSignaturesForAddress") {
        windows += 1;
        return windows === 1 ? reply({ synthetic: true }, 503) : reply({ synthetic: true, result: [] });
      }
      assert.fail("empty windows do not request transactions");
    },
  });
  const first = fetcher.fetchBatch();
  const second = fetcher.fetchBatch();
  await assert.rejects(first, RpcError);
  assert.deepEqual(await second, []);
  assert.equal(fetcher.seen(), 0);
  assert.equal(windows, 2);
});
