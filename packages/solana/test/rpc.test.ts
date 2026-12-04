import assert from "node:assert/strict";
import { test } from "node:test";
import { RpcError, RpcTransportError, SolanaRpc } from "../src/rpc.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function rpcReturningRaw(result: string): SolanaRpc {
  return new SolanaRpc({
    endpoint: "https://example.invalid",
    maxRetries: 0,
    fetch: async () => new Response(`{"jsonrpc":"2.0","id":1,"result":${result}}`),
  });
}

function transactionResult(meta: string): string {
  return `{"slot":1,"meta":${meta},"transaction":{"message":{"accountKeys":[{"pubkey":"abc"}],"instructions":[]},"signatures":["sig"]}}`;
}

test("returns the JSON-RPC result", async () => {
  const requests: string[] = [];
  const rpc = new SolanaRpc({
    endpoint: "https://example.invalid",
    fetch: async (_input, init) => {
      requests.push(String(init?.body));
      return jsonResponse({ jsonrpc: "2.0", id: 1, result: 42 });
    },
  });

  assert.equal(await rpc.getSlot(), 42);
  assert.equal(requests.length, 1);
  assert.match(requests[0] as string, /getSlot/);
});

test("retries rate limits and eventually succeeds", async () => {
  let attempt = 0;
  const rpc = new SolanaRpc({
    endpoint: "https://example.invalid",
    retryBaseMs: 1,
    retryMaxMs: 2,
    fetch: async () => {
      attempt += 1;
      if (attempt < 3) {
        return jsonResponse({ error: "slow down" }, 429);
      }
      return jsonResponse({ jsonrpc: "2.0", id: 1, result: "ok" });
    },
  });

  assert.equal(await rpc.call<string>("getSlot"), "ok");
  assert.equal(attempt, 3);
});

test("surfaces JSON-RPC errors without retrying", async () => {
  let attempt = 0;
  const rpc = new SolanaRpc({
    endpoint: "https://example.invalid",
    retryBaseMs: 1,
    fetch: async () => {
      attempt += 1;
      return jsonResponse({
        jsonrpc: "2.0",
        id: 1,
        error: { code: -32602, message: "Invalid params" },
      });
    },
  });

  await assert.rejects(() => rpc.call("badMethod"), (error: unknown) => {
    assert.ok(error instanceof RpcError);
    assert.equal(error.code, -32602);
    return true;
  });
  assert.equal(attempt, 1);
});

test("RPC surface diagnostics retain typed status and origin only", async () => {
  const endpoint = "https://example.invalid/synthetic-observation?project=sample";
  const rpc = new SolanaRpc({
    endpoint,
    maxRetries: 0,
    fetch: async () => jsonResponse({ synthetic: true, message: "provider detail" }, 503),
  });
  await assert.rejects(() => rpc.getSlot(), (error: unknown) => {
    assert.ok(error instanceof RpcTransportError);
    assert.equal(error.status, 503);
    assert.equal(error.message, "HTTP failure (code=503, status=503, host=example.invalid)");
    assert.deepEqual(error.toJSON(), { code: 503, status: 503, host: "example.invalid" });
    assert.equal(error.debugDetail(), undefined);
    return true;
  });
  const unavailable = new SolanaRpc({
    endpoint,
    maxRetries: 0,
    fetch: async () => jsonResponse({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "provider detail" } }),
  });
  await assert.rejects(() => unavailable.getSlot(), (error: unknown) => {
    assert.ok(error instanceof RpcError);
    assert.equal(error.code, -32602);
    assert.equal(error.message, "RPC error (code=-32602, status=200, host=example.invalid)");
    assert.deepEqual(error.toJSON(), { code: -32602, status: 200, host: "example.invalid" });
    assert.equal(error.debugDetail(), undefined);
    assert.equal(error.data, undefined);
    return true;
  });
});

test("gives up after the retry budget", async () => {
  let attempt = 0;
  const rpc = new SolanaRpc({
    endpoint: "https://example.invalid",
    maxRetries: 2,
    retryBaseMs: 1,
    retryMaxMs: 2,
    fetch: async () => {
      attempt += 1;
      throw new Error("socket hang up");
    },
  });

  await assert.rejects(() => rpc.call("getSlot"), (error: unknown) => {
    assert.ok(error instanceof RpcTransportError);
    return true;
  });
  assert.equal(attempt, 3);
});

test("requests version-1 transactions by default", async () => {
  let body = "";
  const rpc = new SolanaRpc({
    endpoint: "https://example.invalid",
    fetch: async (_input, init) => {
      body = String(init?.body);
      return jsonResponse({ jsonrpc: "2.0", id: 1, result: null });
    },
  });

  await rpc.getTransaction("sig");
  assert.match(body, /"maxSupportedTransactionVersion":1/);

  await rpc.getTransaction("sig", { version: 0 });
  assert.match(body, /"maxSupportedTransactionVersion":0/);
});

test("normalises multiple accounts responses", async () => {
  const rpc = new SolanaRpc({
    endpoint: "https://example.invalid",
    fetch: async () =>
      jsonResponse({
        jsonrpc: "2.0",
        id: 1,
        result: { context: { slot: 1 }, value: null },
      }),
  });

  assert.deepEqual(await rpc.getMultipleAccounts(["abc"]), []);
});

test("rejects unsafe native transaction amounts from raw JSON", async () => {
  for (const [fee, pre, post, field] of [
    ["0", "9007199254740992", "9007199254740993", "preBalances"],
    ["0", "1", "9007199254740993", "postBalances"],
    ["9007199254740993", "1", "2", "fee"],
  ] as const) {
    const rpc = rpcReturningRaw(transactionResult(
      `{"err":null,"fee":${fee},"preBalances":[${pre}],"postBalances":[${post}]}`,
    ));
    await assert.rejects(() => rpc.getTransaction("sig"), {
      name: "RangeError", message: new RegExp(field),
    });
  }
});

test("preserves safe native transaction amounts and null metadata", async () => {
  const rpc = rpcReturningRaw(transactionResult(
    '{"err":null,"fee":5000,"preBalances":[9007199254740990],"postBalances":[9007199254740991]}',
  ));
  const tx = await rpc.getTransaction("sig");
  assert.equal(tx?.meta?.fee, 5000);
  assert.deepEqual(tx?.meta?.preBalances, [9007199254740990]);
  assert.deepEqual(tx?.meta?.postBalances, [Number.MAX_SAFE_INTEGER]);
  assert.equal((await rpcReturningRaw(transactionResult("null")).getTransaction("sig"))?.meta, null);
});

test("rejects unsafe account lamports from raw JSON", async () => {
  const account = '{"data":["","base64"],"executable":false,"lamports":9007199254740993,"owner":"abc","rentEpoch":0}';
  const single = rpcReturningRaw(`{"context":{"slot":1},"value":${account}}`);
  const multiple = rpcReturningRaw(`{"context":{"slot":1},"value":[null,${account}]}`);
  await assert.rejects(() => single.getAccountInfo("abc"), { name: "RangeError", message: /lamports/ });
  await assert.rejects(() => multiple.getMultipleAccounts(["abc", "def"]), { name: "RangeError", message: /lamports/ });
});

test("preserves safe account lamports and null accounts", async () => {
  const account = '{"data":["","base64"],"executable":false,"lamports":9007199254740991,"owner":"abc","rentEpoch":0}';
  const single = rpcReturningRaw(`{"context":{"slot":1},"value":${account}}`);
  const multiple = rpcReturningRaw(`{"context":{"slot":1},"value":[null,${account}]}`);
  assert.deepEqual(await single.getAccountInfo("abc"), JSON.parse(account));
  assert.deepEqual(await multiple.getMultipleAccounts(["abc", "def"]), [null, JSON.parse(account)]);
  assert.equal(await rpcReturningRaw('{"context":{"slot":1},"value":null}').getAccountInfo("abc"), null);
});
