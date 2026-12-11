import assert from "node:assert/strict";
import { test } from "node:test";
import { createRpcFetcher, getTransaction, type FetchLike } from "../src/fetcher.js";

const signature = "synthetic-position";
const slot = 42;
function transaction(position?: number) {
  return {
    synthetic: true,
    slot, blockTime: 1_700_000_000,
    transaction: { message: { accountKeys: ["synthetic-account"] } },
    meta: { err: null, logMessages: [] },
    ...(position === undefined ? {} : { transactionIndex: position }),
  };
}

function reads(position?: number, blockSignatures?: string[]): FetchLike {
  return async (_url, init) => {
    const { method } = JSON.parse(init.body) as { method: string };
    const result = method === "getSignaturesForAddress"
      ? [{ synthetic: true, signature, slot, blockTime: 1_700_000_000, err: null }]
      : method === "getBlock"
        ? (blockSignatures === undefined ? null : { synthetic: true, signatures: blockSignatures })
        : transaction(position);
    return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: 1, result }) };
  };
}

test("AUD-016: explicit transaction metadata preserves a zero-based block position", async () => {
  const result = await getTransaction({ url: "https://rpc.test", signature, fetchImpl: reads(0) });
  assert.equal(result?.transactionIndex, 0);
  const absent = await getTransaction({ url: "https://rpc.test", signature, fetchImpl: reads() });
  assert.equal(absent?.transactionIndex, undefined);
  const batch = await createRpcFetcher({ url: "https://rpc.test", address: "synthetic-account",
    fetchImpl: reads(5) }).fetchBatch();
  assert.equal(batch[0]?.transactionIndex, 5, "unavailable block read retains explicit metadata");
});

test("AUD-016: matching independent block and transaction metadata retains chain position", async () => {
  const fetcher = createRpcFetcher({ url: "https://rpc.test", address: "synthetic-account",
    fetchImpl: reads(1, ["synthetic-previous", signature]) });
  assert.equal((await fetcher.fetchBatch())[0]?.transactionIndex, 1);
});

test("AUD-016: unavailable or inconsistent transaction position evidence remains unknown", async () => {
  const request = (position: number | undefined, block?: string[]) =>
    createRpcFetcher({ url: "https://rpc.test", address: "synthetic-account",
      fetchImpl: reads(position, block) }).fetchBatch();
  assert.equal((await request(-1))[0]?.transactionIndex, undefined);
  assert.equal((await request(1.5))[0]?.transactionIndex, undefined);
  assert.equal((await request(5, [signature]))[0]?.transactionIndex, undefined);
  assert.equal((await request(0, ["synthetic-unrelated"]))[0]?.transactionIndex, undefined);
});
