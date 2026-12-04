import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createRpcFetcher,
  getSignaturesForAddress,
  getTransaction,
  RpcError,
  type FetchLike,
} from "../src/fetcher.js";


/** A method-aware mock: signatures, transaction and optional block data are independent. */
function mockRpc(state: {
  signatures: Array<{ signature: string; slot: number; blockTime: number | null; err: unknown }>;
  transaction: (signature: string) => unknown;
  block?: (slot: number, init: Parameters<FetchLike>[1]) => unknown;
}): FetchLike {
  return async (_url, init) => {
    const body = JSON.parse(init.body) as { method: string; params: unknown[] };
    if (body.method === "getSignaturesForAddress") {
      return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: 1, result: state.signatures }) };
    }
    if (body.method === "getBlock") {
      const block = state.block?.(Number(body.params[0]), init) ?? null;
      return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: 1, result: block }) };
    }
    const signature = String(body.params[0]);
    return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: 1, result: state.transaction(signature) }) };
  };
}

/** A recorded-response fetch: every test runs offline. */
function fetchReturning(bodies: string[], capture?: Array<{ url: string; body: unknown }>): FetchLike {
  let index = 0;
  return async (url, init) => {
    capture?.push({ url, body: JSON.parse(init.body) });
    const body = bodies[Math.min(index, bodies.length - 1)];
    index += 1;
    return { ok: true, status: 200, text: async () => body as string };
  };
}

const SIGNATURES = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  result: [
    { signature: "sig-b", slot: 12, blockTime: 1_700_000_120, err: null },
    { signature: "sig-a", slot: 11, blockTime: 1_700_000_060, err: { InstructionError: [0, "x"] } },
  ],
});

const TRANSACTION = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  result: {
    slot: 12,
    blockTime: 1_700_000_120,
    transaction: { message: { accountKeys: ["A", { pubkey: "MINT" }] } },
    meta: { err: null, logMessages: ["Program data: abc"], innerInstructions: [] },
  },
});

test("the signatures request has the documented shape", async () => {
  const capture: Array<{ url: string; body: unknown }> = [];
  await getSignaturesForAddress({
    url: "https://rpc.test",
    address: "ADDR",
    limit: 20,
    before: "sig-z",
    fetchImpl: fetchReturning([SIGNATURES], capture),
  });
  const body = capture[0]?.body as { method: string; params: unknown[] };
  assert.equal(capture[0]?.url, "https://rpc.test");
  assert.equal(body.method, "getSignaturesForAddress");
  assert.deepEqual(body.params, ["ADDR", { limit: 20, before: "sig-z", commitment: "finalized" }]);
});

test("signatures map to the indexer's shape, with null blockTime made explicit", async () => {
  const entries = await getSignaturesForAddress({
    url: "https://rpc.test",
    address: "ADDR",
    fetchImpl: fetchReturning([SIGNATURES]),
  });
  assert.equal(entries.length, 2);
  assert.equal(entries[0]?.signature, "sig-b");
  assert.equal(entries[0]?.blockTime, 1_700_000_120);
  assert.equal(entries[1]?.err !== null, true);
});

test("the transaction request asks for json encoding and a supported version", async () => {
  const capture: Array<{ url: string; body: unknown }> = [];
  await getTransaction({ url: "https://rpc.test", signature: "sig-b", fetchImpl: fetchReturning([TRANSACTION], capture) });
  const body = capture[0]?.body as { method: string; params: unknown[] };
  assert.equal(body.method, "getTransaction");
  assert.deepEqual(body.params, ["sig-b", { encoding: "json", maxSupportedTransactionVersion: 1, commitment: "finalized" }]);
});

test("account keys arrive as strings or objects and are normalised", async () => {
  const transaction = await getTransaction({
    url: "https://rpc.test",
    signature: "sig-b",
    fetchImpl: fetchReturning([TRANSACTION]),
  });
  assert.deepEqual(transaction?.transaction.message.accountKeys, ["A", "MINT"]);
  assert.deepEqual(transaction?.meta?.logMessages, ["Program data: abc"]);
});

test("AUD-076: raw lookup-table account keys are appended writable then readonly", async () => {
  const result = {
    slot: 12,
    blockTime: 1_700_000_120,
    transaction: { message: { accountKeys: ["STATIC"] } },
    meta: { err: null, loadedAddresses: { writable: ["POOL", "TRADER"], readonly: ["MINT"] } },
  };
  const transaction = await getTransaction({
    url: "https://rpc.test",
    signature: "synthetic-signature",
    fetchImpl: fetchReturning([JSON.stringify({ jsonrpc: "2.0", id: 1, result })]),
  });
  assert.deepEqual(transaction?.transaction.message.accountKeys, ["STATIC", "POOL", "TRADER", "MINT"]);
});

test("AUD-076: parsed account keys that are already expanded are not appended again", async () => {
  const result = {
    slot: 12,
    blockTime: 1_700_000_120,
    transaction: { message: { accountKeys: [
      { pubkey: "STATIC", source: "transaction" },
      { pubkey: "POOL", source: "lookupTable" },
      { pubkey: "MINT", source: "lookupTable" },
    ] } },
    meta: { err: null, loadedAddresses: { writable: ["POOL"], readonly: ["MINT"] } },
  };
  const transaction = await getTransaction({
    url: "https://rpc.test",
    signature: "synthetic-signature",
    fetchImpl: fetchReturning([JSON.stringify({ jsonrpc: "2.0", id: 1, result })]),
  });
  assert.deepEqual(transaction?.transaction.message.accountKeys, ["STATIC", "POOL", "MINT"]);
});

test("AUD-076: incomplete loaded-address metadata is a typed error, not a successful partial account list", async () => {
  const transaction = { message: { accountKeys: ["STATIC"], addressTableLookups: [
    { accountKey: "TABLE", writableIndexes: [0], readonlyIndexes: [1] },
  ] } };
  for (const meta of [{ err: null, loadedAddresses: { writable: ["POOL"], readonly: null } }, { err: null }]) {
    const result = { slot: 12, blockTime: 1_700_000_120, transaction, meta };
    await assert.rejects(getTransaction({
      url: "https://rpc.test",
      signature: "synthetic-signature",
      fetchImpl: fetchReturning([JSON.stringify({ jsonrpc: "2.0", id: 1, result })]),
    }), RpcError);
  }
});

test("a node with no record returns null rather than throwing", async () => {
  const transaction = await getTransaction({
    url: "https://rpc.test",
    signature: "missing",
    fetchImpl: fetchReturning([JSON.stringify({ jsonrpc: "2.0", id: 1, result: null })]),
  });
  assert.equal(transaction, null);
});

test("a json-rpc error becomes an RpcError with its code", async () => {
  await assert.rejects(
    getTransaction({
      url: "https://rpc.test",
      signature: "bad",
      fetchImpl: fetchReturning([JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "invalid params" } })]),
    }),
    (error: unknown) => error instanceof RpcError && error.code === -32602,
  );
});

test("a non-JSON body is refused rather than parsed loosely", async () => {
  await assert.rejects(
    getTransaction({ url: "https://rpc.test", signature: "x", fetchImpl: fetchReturning(["<html>blocked</html>"]) }),
    /non-JSON/,
  );
});

test("the fetcher returns each signature once, oldest first, and remembers it", async () => {
  const fetcher = createRpcFetcher({
    url: "https://rpc.test",
    address: "ADDR",
    fetchImpl: mockRpc({
      signatures: [
        { signature: "sig-b", slot: 12, blockTime: 1_700_000_120, err: null },
        { signature: "sig-a", slot: 11, blockTime: 1_700_000_060, err: null },
      ],
      transaction: (signature) => ({
        slot: signature === "sig-b" ? 12 : 11,
        blockTime: 1_700_000_120,
        transaction: { message: { accountKeys: ["A", "MINT"] } },
        meta: { err: null, logMessages: [], innerInstructions: [] },
      }),
    }),
  });

  const first = await fetcher.fetchBatch();
  assert.deepEqual(first.map((t) => t.signature), ["sig-a", "sig-b"], "oldest first");
  assert.equal(fetcher.seen(), 2);

  const second = await fetcher.fetchBatch();
  assert.deepEqual(second, [], "the same signatures are not fetched twice");
});

test("a failed poll does not lose transactions fetched before the failure", async () => {
  let fail = true;
  const fetcher = createRpcFetcher({
    url: "https://rpc.test",
    address: "ADDR",
    fetchImpl: mockRpc({
      signatures: [
        { signature: "sig-b", slot: 12, blockTime: 1_700_000_120, err: null },
        { signature: "sig-a", slot: 11, blockTime: 1_700_000_060, err: null },
      ],
      transaction: (signature) => {
        if (signature === "sig-b" && fail) throw new Error("temporary connection error");
        return {
          slot: signature === "sig-b" ? 12 : 11,
          blockTime: 1_700_000_120,
          transaction: { message: { accountKeys: ["A", "MINT"] } },
          meta: { err: null, logMessages: [], innerInstructions: [] },
        };
      },
    }),
  });

  await assert.rejects(fetcher.fetchBatch(), (error: unknown) => {
    assert.ok(error instanceof RpcError);
    assert.deepEqual(error.toJSON(), { code: 0, status: 200, host: "rpc.test" });
    assert.equal(error.message, "transport failure (code=0, status=200, host=rpc.test)");
    assert.equal(error.debugDetail(), undefined);
    return true;
  });
  const seenAfterFailure = fetcher.seen();

  fail = false;
  const retry = await fetcher.fetchBatch();
  assert.deepEqual(retry.map((t) => t.signature), ["sig-a", "sig-b"], "both transactions are delivered on retry");
  assert.equal(seenAfterFailure, 0, "a rejected poll remembers no new signatures");
  assert.equal(fetcher.seen(), 2);
  assert.deepEqual(await fetcher.fetchBatch(), [], "transactions are not delivered again");
});

test("the fetcher retries a transaction that was temporarily unavailable", async () => {
  let available = false;
  const fetcher = createRpcFetcher({
    url: "https://rpc.test",
    address: "ADDR",
    fetchImpl: mockRpc({
      signatures: [
        { signature: "sig-b", slot: 12, blockTime: 1_700_000_120, err: null },
        { signature: "sig-a", slot: 11, blockTime: 1_700_000_060, err: null },
      ],
      transaction: (signature) => {
        if (signature === "sig-a" && !available) return null;
        return {
          slot: signature === "sig-b" ? 12 : 11,
          blockTime: 1_700_000_120,
          transaction: { message: { accountKeys: ["A", "MINT"] } },
          meta: { err: null, logMessages: [], innerInstructions: [] },
        };
      },
    }),
  });

  const first = await fetcher.fetchBatch();
  assert.deepEqual(first.map((t) => t.signature), ["sig-b"]);
  const seenAfterFirst = fetcher.seen();

  available = true;
  const retry = await fetcher.fetchBatch();
  assert.deepEqual(retry.map((t) => t.signature), ["sig-a"], "the unavailable transaction is delivered on retry");
  assert.equal(seenAfterFirst, 1, "a null result is not remembered");
  assert.equal(fetcher.seen(), 2);
  assert.deepEqual(await fetcher.fetchBatch(), [], "transactions are not delivered again");
});

test("the limiter clamps limits instead of trusting them", async () => {
  const capture: Array<{ url: string; body: unknown }> = [];
  await getSignaturesForAddress({
    url: "https://rpc.test",
    address: "ADDR",
    limit: 99_999,
    fetchImpl: fetchReturning([SIGNATURES], capture),
  });
  const body = capture[0]?.body as { params: unknown[] };
  assert.deepEqual(body.params, ["ADDR", { limit: 1000, commitment: "finalized" }]);
});

function blockFixtureTransaction(slot: number) {
  return {
    slot,
    blockTime: 1_700_000_120,
    transaction: { message: { accountKeys: ["A", "MINT"] } },
    meta: { err: null, logMessages: [], innerInstructions: [] },
  };
}

test("the fetcher attaches full-block transaction positions, not address-window ordinals", async () => {
  const signatures = [
    { signature: "sig-b", slot: 12, blockTime: 1_700_000_120, err: null },
    { signature: "sig-a", slot: 12, blockTime: 1_700_000_120, err: null },
    { signature: "sig-c", slot: 11, blockTime: 1_700_000_120, err: null },
  ];
  const requested: number[] = [];
  const fetcher = createRpcFetcher({
    url: "https://rpc.test",
    address: "ADDR",
    fetchImpl: mockRpc({
      signatures,
      transaction: (signature) => blockFixtureTransaction(signature === "sig-c" ? 11 : 12),
      block: (slot, init) => {
        requested.push(slot);
        const body = JSON.parse(init.body) as { method: string; params: unknown[] };
        assert.equal(body.method, "getBlock");
        assert.deepEqual(body.params, [slot, { commitment: "finalized", transactionDetails: "signatures", rewards: false }]);
        const blockSignatures = slot === 11 ? ["other", "sig-c"] : ["sig-b", "other", "sig-a", "sig-d"];
        return { signatures: blockSignatures };
      },
    }),
  });

  const first = await fetcher.fetchBatch();
  assert.deepEqual(Object.fromEntries(first.map((tx) => [
    tx.signature, "transactionIndex" in tx ? tx.transactionIndex : undefined,
  ])), { "sig-a": 2, "sig-b": 0, "sig-c": 1 });
  assert.deepEqual([...requested].sort(), [11, 12], "one lookup per distinct slot");

  // A transaction discovered in a later poll still has its original full-block position.
  signatures.unshift({ signature: "sig-d", slot: 12, blockTime: 1_700_000_120, err: null });
  const next = await fetcher.fetchBatch();
  assert.equal(next.length, 1);
  assert.equal(next[0]?.signature, "sig-d");
  assert.equal(next[0] && "transactionIndex" in next[0] ? next[0].transactionIndex : undefined, 3);
  assert.equal(requested.filter((slot) => slot === 12).length, 2, "do not reuse an earlier poll's block");
});

test("an unavailable or inconsistent block leaves position unknown without losing fetched transactions", async () => {
  const signatures = [1, 2, 3, 4, 5].map((slot) => ({
    signature: "sig-" + slot, slot, blockTime: 1_700_000_120, err: null,
  }));
  const requested: number[] = [];
  const fetcher = createRpcFetcher({
    url: "https://rpc.test",
    address: "ADDR",
    fetchImpl: mockRpc({
      signatures,
      transaction: (signature) => blockFixtureTransaction(Number(signature.slice(4))),
      block: (slot) => {
        requested.push(slot);
        if (slot === 1) return null;
        if (slot === 2) throw new Error("block temporarily unavailable");
        if (slot === 3) return { signatures: ["unrelated"] };
        if (slot === 4) return { signatures: [null, "sig-4"] };
        return { signatures: ["sig-5", "sig-5"] };
      },
    }),
  });
  const transactions = await fetcher.fetchBatch();
  assert.equal(transactions.length, signatures.length);
  assert.ok(transactions.every((tx) => !("transactionIndex" in tx)));
  assert.deepEqual([...requested].sort(), [1, 2, 3, 4, 5]);
  assert.equal(fetcher.seen(), signatures.length);
});

test("abort during block position lookup rejects the poll without remembering its transactions", async () => {
  const controller = new AbortController();
  let abort = true;
  const fetcher = createRpcFetcher({
    url: "https://rpc.test",
    address: "ADDR",
    fetchImpl: mockRpc({
      signatures: [{ signature: "sig-a", slot: 12, blockTime: 1_700_000_120, err: null }],
      transaction: () => blockFixtureTransaction(12),
      block: () => {
        if (abort) controller.abort(new Error("lookup cancelled"));
        return { signatures: ["sig-a"] };
      },
    }),
  });

  await assert.rejects(fetcher.fetchBatch(controller.signal), /lookup cancelled/);
  assert.equal(fetcher.seen(), 0);
  abort = false;
  const retry = await fetcher.fetchBatch();
  assert.equal(retry.length, 1);
  assert.equal(retry[0] && "transactionIndex" in retry[0] ? retry[0].transactionIndex : undefined, 0);
  assert.equal(fetcher.seen(), 1);
});
