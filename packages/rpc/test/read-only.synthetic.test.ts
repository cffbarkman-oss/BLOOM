import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import { ReadTransportError } from "@bark/solana";
import { readRpc, RpcError, type FetchLike } from "../src/index.js";

const url = "https://rpc.example.invalid/synthetic-path?credential=synthetic-query";
const ok = (result: unknown) => ({
  synthetic: true, jsonrpc: "2.0", id: 1, result,
});
function response(payload: unknown, status = 200): Awaited<ReturnType<FetchLike>> {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(payload) };
}

test("projection read request port refuses methods outside the exact allow-list before I/O", async () => {
  let calls = 0;
  const fetchImpl: FetchLike = async () => {
    calls++;
    return response(ok(null));
  };
  for (const method of [
    "sendTransaction", "simulateTransaction", "requestAirdrop",
    "getHealth", "getslot", "getSlot ", "__proto__",
  ]) {
    await assert.rejects(readRpc({ url, fetchImpl }, method, []), /RPC method not allowed/);
  }
  assert.equal(calls, 0);
});

test("projection read request port sends only supported JSON-RPC requests with redirects refused", async () => {
  const requests: unknown[] = [];
  const fetchImpl: FetchLike = async (endpoint, init) => {
    assert.equal(endpoint, url);
    assert.equal(init.method, "POST");
    assert.deepEqual(init.headers, { "content-type": "application/json" });
    assert.equal(init.redirect, "error");
    requests.push(JSON.parse(init.body));
    return response(ok("synthetic-result"));
  };
  const commitment = "finalized";
  const calls: ReadonlyArray<readonly [string, unknown[]]> = [
    ["getSignaturesForAddress", ["synthetic-address", { commitment }]],
    ["getTransaction", ["synthetic-signature", { commitment }]],
    ["getBlock", [15, { commitment }]],
    ["getSlot", [{ commitment }]],
    ["getAccountInfo", ["synthetic-address", { commitment }]],
  ];
  for (const [method, params] of calls) {
    assert.equal(await readRpc({ url, fetchImpl }, method, params), "synthetic-result");
  }
  assert.deepEqual(requests, calls.map(([method, params]) => ({
    jsonrpc: "2.0", id: 1, method, params,
  })));
});

test("projection read request port requires explicit response identity and result", async () => {
  const envelopes = [
    { synthetic: true, result: [] },
    { synthetic: true, jsonrpc: "2.0", result: [] },
    { synthetic: true, id: 1, result: [] },
    { synthetic: true, jsonrpc: "1.0", id: 1, result: [] },
    { synthetic: true, jsonrpc: "2.0", id: 2, result: [] },
    { synthetic: true, jsonrpc: "2.0", id: 1 },
    { ...ok([]), error: { code: -32602, message: "synthetic RPC error" } },
  ];
  for (const envelope of envelopes) {
    await assert.rejects(
      readRpc({ url, fetchImpl: async () => response(envelope) }, "getSlot", []),
      (error: unknown) => error instanceof RpcError && error.status === 200 &&
        error.message.startsWith("invalid response"),
    );
  }
  for (const result of [null, [], 0]) {
    assert.deepEqual(await readRpc({ url, fetchImpl: async () => response(ok(result)) }, "getSlot", []), result);
  }
});

test("projection read request port exposes only the shared sanitized error diagnostics", async () => {
  const privateDetail = "synthetic-provider-detail";
  const options = { url, debug: true };
  const failures: Array<{ fetchImpl: FetchLike; code: number; status: number | null }> = [
    { fetchImpl: async () => { throw new Error(url + privateDetail); }, code: 0, status: null },
    { fetchImpl: async () => response({ synthetic: true, detail: privateDetail }, 503), code: 503, status: 503 },
    {
      fetchImpl: async () => response({ synthetic: true, jsonrpc: "2.0", id: 1,
        error: { code: -32603, message: privateDetail, data: url } }),
      code: -32603, status: 200,
    },
    {
      fetchImpl: async () => ({ ok: true, status: 200, text: async () => url + privateDetail }),
      code: 200, status: 200,
    },
  ];
  for (const { fetchImpl, code, status } of failures) {
    await assert.rejects(
      readRpc({ ...options, fetchImpl }, "getSlot", []),
      (error: unknown) => {
        assert.ok(error instanceof ReadTransportError);
        assert.deepEqual(error.toJSON(), { code, status, host: "rpc.example.invalid" });
        assert.equal(error.debugDetail(), undefined);
        assert.equal(error.cause, undefined);
        for (const serialized of [String(error), inspect(error), JSON.stringify(error)]) {
          assert.doesNotMatch(serialized, /synthetic-path|synthetic-query|synthetic-provider-detail/);
        }
        return true;
      },
    );
  }
});

test("projection read request port sanitizes arbitrary cancellation reasons", async () => {
  let calls = 0;
  const signal = AbortSignal.abort(new Error(url));
  const fetchImpl: FetchLike = async () => {
    calls++;
    return response(ok(null));
  };
  await assert.rejects(
    readRpc({ url, fetchImpl, signal }, "getSlot", []),
    (error: unknown) => error instanceof RpcError && error.code === 0 &&
      error.cause === undefined && error.debugDetail() === undefined &&
      !String(error).includes("synthetic-query"),
  );
  assert.equal(calls, 0);
});
