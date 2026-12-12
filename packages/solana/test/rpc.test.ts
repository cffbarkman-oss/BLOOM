import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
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

function requestId(init: RequestInit | undefined): unknown {
  return (JSON.parse(String(init?.body)) as { id: unknown }).id;
}

/** The typed error for a malformed reply. Result-shape checks run after the HTTP exchange, so they report no status. */
function invalidResponse(status: 200 | "unknown"): (error: unknown) => boolean {
  return (error: unknown) => {
    assert.ok(error instanceof RpcError);
    assert.equal(error.code, 0);
    assert.equal(error.message, "invalid response (code=0, status=" + status + ", host=example.invalid)");
    return true;
  };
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
    fetch: async (_input, init) => {
      attempt += 1;
      if (attempt < 3) {
        return jsonResponse({ error: "slow down" }, 429);
      }
      // Each attempt is a new request with its own id; echo it, as a node does.
      return jsonResponse({ jsonrpc: "2.0", id: requestId(init), result: "ok" });
    },
  });

  assert.equal(await rpc.call<string>("getSlot"), "ok");
  assert.equal(attempt, 3);

  // An admitted read is still retried after a transport failure.
  let reads = 0;
  const flaky = new SolanaRpc({
    endpoint: "https://example.invalid",
    retryBaseMs: 1,
    retryMaxMs: 2,
    fetch: async (_input, init) => {
      reads += 1;
      if (reads === 1) {
        throw new Error("socket hang up");
      }
      return jsonResponse({ jsonrpc: "2.0", id: requestId(init), result: { context: { slot: 1 }, value: [] } });
    },
  });
  assert.deepEqual(await flaky.getTokenLargestAccounts("mint"), []);
  assert.equal(reads, 2);
});

test("surfaces JSON-RPC errors without retrying", async (t) => {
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

  await assert.rejects(() => rpc.call("getSlot"), (error: unknown) => {
    assert.ok(error instanceof RpcError);
    assert.equal(error.code, -32602);
    return true;
  });
  assert.equal(attempt, 1);

  await t.test("CLAUDE-decoders-014: refuses every non-read method before any fetch", async () => {
    let fetches = 0;
    const readOnly = new SolanaRpc({
      endpoint: "https://example.invalid",
      retryBaseMs: 1,
      requestsPerSecond: 1,
      fetch: async () => {
        fetches += 1;
        throw new Error("unexpected synthetic fetch");
      },
    });
    for (const method of [
      "sendTransaction", "sendRawTransaction", "requestAirdrop", "simulateTransaction", "sendBundle",
      "badMethod", "getslot", "getSlot ", "", "constructor", "toString", "__proto__",
    ]) {
      await assert.rejects(() => readOnly.call(method, ["synthetic"]), (error: unknown) => {
        assert.ok(error instanceof Error, method);
        assert.ok(!(error instanceof RpcError) && !(error instanceof RpcTransportError), method);
        assert.match(error.message, /^SolanaRpc is read-only: JSON-RPC method \S+ is not an admitted read and was not sent$/, method);
        return true;
      });
    }
    await assert.rejects(() => readOnly.call("sendTransaction"), /method sendTransaction is not an admitted read/);
    await assert.rejects(() => readOnly.call("not a method\n"), /method \(unprintable\) is not an admitted read/);
    assert.equal(fetches, 0);
  });

  await t.test("CLAUDE-decoders-017: a malformed envelope is an error and is not retried", async () => {
    const error = { code: -32602, message: "Invalid params" };
    for (const envelope of [
      { jsonrpc: "2.0", id: null, result: 42 },
      { jsonrpc: "2.0", id: [1], result: 42 },
      { jsonrpc: "1.0", id: 1, result: 42 },
      { jsonrpc: "2.0", id: 1 },
      { jsonrpc: "2.0", id: 1, result: 42, error },
      { jsonrpc: "2.0", id: 1, error: "Invalid params" },
      { jsonrpc: "2.0", id: 1, error: { code: "-32602", message: "Invalid params" } },
      [{ jsonrpc: "2.0", id: 1, result: 42 }],
      null,
    ]) {
      let replies = 0;
      const malformed = new SolanaRpc({
        endpoint: "https://example.invalid",
        retryBaseMs: 1,
        fetch: async () => {
          replies += 1;
          return jsonResponse(envelope);
        },
      });
      await assert.rejects(() => malformed.getSlot(), invalidResponse(200), JSON.stringify(envelope));
      assert.equal(replies, 1, JSON.stringify(envelope));
    }
  });

  await t.test("a reply whose id is not the request id is refused, never decoded, and not retried", async () => {
    for (const replyId of [2, "1"]) {
      let replies = 0;
      const mismatched = new SolanaRpc({
        endpoint: "https://example.invalid",
        retryBaseMs: 1,
        fetch: async (_input, init) => {
          replies += 1;
          // The first request carries id 1; the reply answers some other request.
          assert.equal(requestId(init), 1);
          return jsonResponse({ jsonrpc: "2.0", id: replyId, result: 42 });
        },
      });
      await assert.rejects(() => mismatched.getSlot(), invalidResponse(200), JSON.stringify(replyId));
      assert.equal(replies, 1, JSON.stringify(replyId));
    }

    // A client whose second request is answered with the first request's id is refused too.
    const stale = new SolanaRpc({
      endpoint: "https://example.invalid",
      retryBaseMs: 1,
      fetch: async () => jsonResponse({ jsonrpc: "2.0", id: 1, result: 42 }),
    });
    assert.equal(await stale.getSlot(), 42);
    await assert.rejects(() => stale.getSlot(), invalidResponse(200));
  });

  await t.test("the private callOnce refuses a non-read method before any fetch", async () => {
    let fetches = 0;
    const readOnly = new SolanaRpc({
      endpoint: "https://example.invalid",
      fetch: async () => {
        fetches += 1;
        throw new Error("unexpected synthetic fetch");
      },
    });
    await assert.rejects(() => readOnly["callOnce"]("sendTransaction", []), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.ok(!(error instanceof RpcError) && !(error instanceof RpcTransportError));
      assert.equal(error.message, "SolanaRpc is read-only: JSON-RPC method sendTransaction is not an admitted read and was not sent");
      return true;
    });
    assert.equal(fetches, 0);
  });
});

test("RPC surface diagnostics retain typed status and origin only", async (t) => {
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

  await t.test("CLAUDE-decoders-016: a keyed endpoint and headers never leave the client", async () => {
    const marker = "synthetic-rpc-marker";
    const keyed = new SolanaRpc({
      endpoint: "https://synthetic-user:" + marker + "@example.invalid/path?api-key=" + marker,
      headers: { authorization: "Bearer " + marker },
      maxRetries: 0,
      fetch: async () => jsonResponse({ synthetic: true }, 401),
    });
    assert.equal(keyed.host, "example.invalid");
    assert.equal(Object.hasOwn(keyed, "endpoint"), false);
    assert.equal((keyed as unknown as { endpoint?: unknown }).endpoint, undefined);
    assert.ok(!Object.keys(keyed).some((key) => key === "endpoint" || key === "headers"));
    assert.ok(!JSON.stringify(keyed).includes(marker));
    assert.ok(!inspect(keyed, { depth: Infinity, showHidden: true }).includes(marker));
    await assert.rejects(() => keyed.getSlot(), (error: unknown) => {
      assert.ok(error instanceof RpcTransportError);
      assert.equal(error.message, "HTTP failure (code=401, status=401, host=example.invalid)");
      assert.ok(!String(error).includes(marker));
      assert.ok(!JSON.stringify(error).includes(marker));
      assert.ok(!error.stack?.includes(marker));
      return true;
    });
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
      return jsonResponse({ jsonrpc: "2.0", id: requestId(init), result: null });
    },
  });

  await rpc.getTransaction("sig");
  assert.match(body, /"maxSupportedTransactionVersion":1/);

  await rpc.getTransaction("sig", { version: 0 });
  assert.match(body, /"maxSupportedTransactionVersion":0/);
});

test("rejects malformed result shapes instead of reading them as empty", async () => {
  const rpc = new SolanaRpc({
    endpoint: "https://example.invalid",
    fetch: async () =>
      jsonResponse({
        jsonrpc: "2.0",
        id: 1,
        result: { context: { slot: 1 }, value: null },
      }),
  });

  // This reply used to come back as [], as if the node had reported no accounts.
  await assert.rejects(() => rpc.getMultipleAccounts(["abc"]), invalidResponse("unknown"));

  const context = '"context":{"slot":1}';
  const amount = '{"amount":"7","decimals":0,"uiAmount":7,"uiAmountString":"7"}';
  const largest = `{"address":"abc","amount":"7","decimals":0,"uiAmount":7,"uiAmountString":"7"}`;
  const blockhash = '{"blockhash":"abc","lastValidBlockHeight":456}';
  const malformed: ReadonlyArray<[string, (rpc: SolanaRpc) => Promise<unknown>, string[]]> = [
    ["getSlot", (r) => r.getSlot(), ["null", '"42"', "-1", "1.5", "{}"]],
    ["getAccountInfo", (r) => r.getAccountInfo("abc"), ["null", "{}", `{${context}}`, `{${context},"value":[]}`, `{${context},"value":7}`]],
    ["getMultipleAccounts", (r) => r.getMultipleAccounts(["abc", "def"]), [
      "null", "{}", "[]", `{${context}}`, `{${context},"value":{}}`, `{${context},"value":[null,7]}`,
      `{${context},"value":[]}`, `{${context},"value":[null]}`, `{${context},"value":[null,null,null]}`,
    ]],
    ["getTransaction", (r) => r.getTransaction("sig"), ["[]", '"sig"', "7", "false"]],
    ["getSignaturesForAddress", (r) => r.getSignaturesForAddress("abc"), ["null", "{}", `{${context},"value":[]}`, '["sig"]']],
    ["getProgramAccounts", (r) => r.getProgramAccounts("abc", {}), ["null", "{}", `{${context},"value":[]}`, "[null]"]],
    // CLAUDE-decoders-017: {"result":{}} used to return [], as if the mint had no holders.
    ["getTokenLargestAccounts", (r) => r.getTokenLargestAccounts("mint"), [
      "{}", "null", "[]", `{${context}}`, `{${context},"value":null}`, `{${context},"value":{}}`, `{${context},"value":["abc"]}`,
    ]],
    ["getTokenAccountBalance", (r) => r.getTokenAccountBalance("abc"), [
      "{}", "null", `{${context}}`, `{${context},"value":[]}`, `{${context},"value":{"amount":7,"decimals":0}}`,
      `{${context},"value":{"amount":"7"}}`, `{${context},"value":{"amount":"-7","decimals":0}}`,
    ]],
    // A missing or null supply used to come back as null, as if the mint had no supply.
    ["getTokenSupply", (r) => r.getTokenSupply("mint"), [
      "{}", "null", `{${context}}`, `{${context},"value":null}`, `{${context},"value":{}}`,
      `{${context},"value":{"amount":"1e3","decimals":0}}`, `{${context},"value":{"amount":"7","decimals":0.5}}`,
    ]],
    ["getLatestBlockhash", (r) => r.getLatestBlockhash(), [
      "{}", "null", `{${context}}`, `{${context},"value":null}`, `{${context},"value":{"blockhash":"abc"}}`,
      `{${context},"value":{"blockhash":"","lastValidBlockHeight":456}}`,
    ]],
  ];
  for (const [method, read, results] of malformed) {
    for (const result of results) {
      await assert.rejects(() => read(rpcReturningRaw(result)), invalidResponse("unknown"), method + " " + result);
    }
  }

  // Well-formed replies pass through unchanged, and a genuinely empty array stays empty.
  assert.equal(await rpcReturningRaw("0").getSlot(), 0);
  assert.deepEqual(await rpcReturningRaw(`{${context},"value":[]}`).getTokenLargestAccounts("mint"), []);
  assert.deepEqual(await rpcReturningRaw(`{${context},"value":[${largest}]}`).getTokenLargestAccounts("mint"), [JSON.parse(largest)]);
  assert.deepEqual(await rpcReturningRaw("[]").getSignaturesForAddress("abc"), []);
  assert.deepEqual(await rpcReturningRaw("[]").getProgramAccounts("abc", {}), []);
  assert.deepEqual(await rpcReturningRaw(`{${context},"value":[]}`).getMultipleAccounts([]), []);
  assert.deepEqual(await rpcReturningRaw(`{${context},"value":${amount}}`).getTokenSupply("mint"), JSON.parse(amount));
  assert.deepEqual(await rpcReturningRaw(`{${context},"value":${amount}}`).getTokenAccountBalance("abc"), JSON.parse(amount));
  await assert.rejects(() => rpcReturningRaw(`{${context},"value":null}`).getTokenAccountBalance("abc"), /^Error: no token account at abc$/);
  assert.deepEqual(await rpcReturningRaw(`{${context},"value":${blockhash}}`).getLatestBlockhash(), JSON.parse(blockhash));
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
