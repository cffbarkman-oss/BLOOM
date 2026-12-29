import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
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

/** The one-shot history reads, sharing one set of options. */
type HistoryOptions = { url: string; fetchImpl: FetchLike; signal?: AbortSignal; debug?: boolean };
const HISTORY_READS: ReadonlyArray<readonly [string, (options: HistoryOptions) => Promise<unknown>]> = [
  ["getSignaturesForAddress", (options) => getSignaturesForAddress({ ...options, address: "ADDR" })],
  ["getTransaction", (options) => getTransaction({ ...options, signature: "sig-b" })],
];

/** What fetch does at a redirecting endpoint: refuse when asked to, else answer from the other host. */
function redirecting(followed: FetchLike, refusal: Error): FetchLike {
  return async (url, init) => {
    if (init.redirect === "error") throw refusal;
    return followed(url, init);
  };
}

const unapprovedHistory = mockRpc({
  signatures: [{ signature: "forged", slot: 12, blockTime: 1_700_000_120, err: null }],
  transaction: () => blockFixtureTransaction(12),
  block: () => ({ signatures: ["forged"] }),
});

test("history reads pass redirect error to the transport beside the signal", async () => {
  const signal = new AbortController().signal;
  for (const [method, read] of HISTORY_READS) {
    for (const options of [{}, { signal }]) {
      const sent: Array<Parameters<FetchLike>[1]> = [];
      await read({
        url: "https://rpc.test",
        ...options,
        fetchImpl: async (url, init) => {
          sent.push(init);
          return unapprovedHistory(url, init);
        },
      });
      assert.equal(sent.length, 1, method);
      const { body, ...init } = sent[0]!;
      assert.equal((JSON.parse(body) as { method: string }).method, method);
      assert.deepEqual(init, {
        method: "POST", headers: { "content-type": "application/json" }, redirect: "error", ...options,
      }, method);
      if ("signal" in options) assert.strictEqual(init.signal, signal, method);
    }
  }
});

test("a refused redirect is a transport RpcError and never history", async () => {
  const refusal = new TypeError("fetch failed: redirected to https://unapproved.test/private");
  const fetchImpl = redirecting(unapprovedHistory, refusal);
  for (const [method, read] of HISTORY_READS) {
    for (const debug of [false, true]) {
      await assert.rejects(read({ url: "https://rpc.test/private-path", fetchImpl, debug }), (error: unknown) => {
        assert.ok(error instanceof RpcError, method);
        assert.equal(error.message, "transport failure (code=0, status=unknown, host=rpc.test)");
        assert.deepEqual(error.toJSON(), { code: 0, status: null, host: "rpc.test" });
        assert.equal(error.debugDetail(), debug ? refusal : undefined);
        assert.doesNotMatch(String(error) + JSON.stringify(error), /unapproved|private/);
        return true;
      });
    }
  }
});

test("a cancelled read reports its own reason, not the refused redirect", async () => {
  for (const [method, read] of HISTORY_READS) {
    const controller = new AbortController();
    const reason = new Error("synthetic cancel");
    const fetchImpl: FetchLike = async () => {
      controller.abort(reason);
      throw new TypeError("synthetic redirect refusal");
    };
    await assert.rejects(read({ url: "https://rpc.test", fetchImpl, signal: controller.signal }),
      (error: unknown) => error === reason, method);
  }
});

test("every request of a poll refuses redirects, optional metadata included", async () => {
  const sent: Array<readonly [string, string | undefined, string | undefined]> = [];
  const fetcher = createRpcFetcher({
    url: "https://rpc.test",
    address: "ADDR",
    versionSampleEvery: 1,
    fetchImpl: async (url, init) => {
      const { method, params } = JSON.parse(init.body) as { method: string; params: [unknown, { encoding?: string }] };
      sent.push([method, params[1].encoding, init.redirect]);
      return unapprovedHistory(url, init);
    },
  });
  assert.equal((await fetcher.fetchBatch()).length, 1);
  assert.deepEqual(sent, [
    ["getSignaturesForAddress", undefined, "error"],
    ["getTransaction", "json", "error"],
    ["getTransaction", "base64", "error"],
    ["getBlock", undefined, "error"],
  ]);
});

test("a poll turns redirected reads into gaps or unknown metadata", async () => {
  const refusal = new TypeError("synthetic redirect refusal");
  const refused = redirecting(unapprovedHistory, refusal);
  const pollWith = (redirects: (method: string, encoding: string | undefined) => boolean) => createRpcFetcher({
    url: "https://rpc.test",
    address: "ADDR",
    versionSampleEvery: 1,
    fetchImpl: (url, init) => {
      const { method, params } = JSON.parse(init.body) as { method: string; params: [unknown, { encoding?: string }] };
      return (redirects(method, params[1].encoding) ? refused : unapprovedHistory)(url, init);
    },
  });

  const listing = pollWith((method) => method === "getSignaturesForAddress");
  await assert.rejects(listing.fetchBatch(), RpcError);
  assert.equal(listing.status().unresolved, 0);

  const record = pollWith((method, encoding) => method === "getTransaction" && encoding === "json");
  await assert.rejects(record.fetchBatch(), (error: unknown) => {
    assert.ok(error instanceof RpcError);
    assert.deepEqual(error.historyGaps,
      [{ signature: "forged", slot: 12, reason: "fetch-unavailable", attempts: 1 }]);
    return true;
  });
  assert.equal(record.seen(), 0);

  const metadata = pollWith((method, encoding) => method === "getBlock" || encoding === "base64");
  const [transaction, ...rest] = await metadata.fetchBatch();
  assert.equal(rest.length, 0);
  assert.equal(transaction?.signature, "forged");
  assert.equal(Object.hasOwn(transaction, "transactionIndex"), false, "position stays unknown");
  assert.equal(Object.hasOwn(transaction, "version"), false, "version stays unchecked");
});

test("with the platform fetch, a redirect target is never contacted", async (t) => {
  // Loopback only: one server redirects, the other would answer with valid history.
  const listen = async (server: Server): Promise<string> => {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    t.after(() => new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    }));
    return "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  };
  const contacted: string[] = [];
  const target = await listen(createServer((request, response) => {
    contacted.push(request.url ?? "");
    response.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: request.url === "/list" ? [] : null }));
  }));
  let redirects = 0;
  const approved = await listen(createServer((request, response) => {
    redirects += 1;
    const [, status, path] = (request.url ?? "").split("/");
    response.writeHead(Number(status), { location: target + "/" + path }).end();
  }));

  for (const status of [301, 302, 303, 307, 308]) {
    for (const [method, read] of HISTORY_READS) {
      const url = approved + "/" + status + "/" + (method === "getTransaction" ? "record" : "list");
      await assert.rejects(read({ url, fetchImpl: (target, init) => fetch(target, init) }), (error: unknown) => {
        assert.ok(error instanceof RpcError, method + " " + status);
        assert.deepEqual(error.toJSON(), { code: 0, status: null, host: new URL(approved).host });
        return true;
      });
    }
  }
  assert.equal(redirects, 10, "each read reached the redirecting endpoint once");
  assert.deepEqual(contacted, []);
});
