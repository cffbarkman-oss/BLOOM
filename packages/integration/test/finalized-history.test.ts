import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createRpcFetcher, getTransaction, type FetchLike } from "@bark/rpc";
import { indexTransactions } from "@bark/indexer";
import { FileEventStore, runOnce } from "@bark/runner";

test("only finalized history reaches persistent storage, including after a restart", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-finalized-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "events.jsonl");
  const signature = (name: string, slot: number) => ({ signature: name, slot, blockTime: 1_700_000_000 + slot, err: null });
  const provisional = [signature("moving", 100), signature("vanishing", 99)];
  const canonical = [signature("moving", 101)];
  let finalized = false;
  const requests: Array<{ method: string; commitment?: string; encoding?: string }> = [];
  const fetchImpl: FetchLike = async (_url, init) => {
    const { method, params: [target, config] } = JSON.parse(init.body) as {
      method: string;
      params: [string | number, { commitment?: string; encoding?: string }];
    };
    requests.push({ method, commitment: config.commitment, encoding: config.encoding });
    // Model a lagging confirmed RPC backend that still serves the old fork while the
    // finalized history has advanced. An omitted commitment uses the finalized default.
    const history = config.commitment === "confirmed" ? provisional : finalized ? canonical : [];
    let result: unknown;
    if (method === "getSignaturesForAddress") {
      result = history;
    } else if (method === "getTransaction") {
      const entry = history.find((entry) => entry.signature === target);
      result = entry === undefined ? null : config.encoding === "base64"
        ? { transaction: [Buffer.from([0x81, 1, 0, 16]).toString("base64"), "base64"] }
        : {
            slot: entry.slot,
            blockTime: entry.blockTime,
            transaction: { message: { accountKeys: ["MINT"] } },
            meta: { err: null, logMessages: [] },
          };
    } else if (method === "getBlock") {
      result = { signatures: ["unrelated", ...history.filter((entry) => entry.slot === target).map((entry) => entry.signature)] };
    } else {
      throw new Error("unexpected RPC method " + method);
    }
    return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: 1, result }) };
  };
  const makeFetcher = () => createRpcFetcher({ url: "https://rpc.test", address: "ADDR", fetchImpl, versionSampleEvery: 1 });
  const decode = () => [{ mint: "MINT", pool: "POOL", price: 2, baseSize: 10n, quoteSize: 20n }];
  const store = new FileEventStore(file);
  const fetcher = makeFetcher();

  const before = runOnce(store, await fetcher.fetchBatch(), "pumpfun", decode);
  assert.equal(before.stats.stored, 0, "provisional trades must not be persisted");
  assert.equal(fetcher.seen(), 0);

  finalized = true;
  const after = runOnce(store, await fetcher.fetchBatch(), "pumpfun", decode);
  assert.equal(after.stats.stored, 1);
  assert.deepEqual(store.all().map(({ signature, slot, transactionIndex }) => ({ signature, slot, transactionIndex })), [
    { signature: "moving", slot: 101, transactionIndex: 1 },
  ], "the disappeared trade is absent and the moved trade has its canonical position");
  assert.deepEqual(await fetcher.fetchBatch(), []);

  const reopened = new FileEventStore(file);
  const replay = runOnce(reopened, await makeFetcher().fetchBatch(), "pumpfun", decode);
  assert.equal(replay.stats.stored, 0);
  assert.equal(replay.stats.duplicates, 1);
  assert.deepEqual(reopened.all(), store.all());
  assert.deepEqual(new Set(requests.map(({ method, encoding }) => encoding === undefined ? method : `${method}:${encoding}`)),
    new Set(["getSignaturesForAddress", "getTransaction:json", "getTransaction:base64", "getBlock"]));
  assert.ok(requests.every(({ commitment }) => commitment === "finalized"), "all history and metadata reads explicitly request finality");
});

test("AUD-076: a mint loaded from a lookup table is present in indexer diagnostics", async () => {
  const result = {
    slot: 12,
    blockTime: 1_700_000_120,
    transaction: { message: { accountKeys: ["STATIC"] } },
    meta: { err: null, loadedAddresses: { writable: ["POOL"], readonly: ["MINT"] }, logMessages: [] },
  };
  const fetchImpl: FetchLike = async () => ({
    ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: 1, result }),
  });
  const tx = await getTransaction({ url: "https://rpc.test", signature: "synthetic-signature", fetchImpl });
  assert.ok(tx);
  const indexed = indexTransactions([tx], {
    source: "pumpfun",
    decode: () => [{ mint: "MINT", price: 2, baseSize: 10n, quoteSize: 20n }],
  });
  assert.equal(indexed.stats.indexed, 1);
  assert.equal(indexed.stats.unverifiedMint, 0);
});
