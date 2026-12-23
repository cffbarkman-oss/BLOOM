// Synthetic contract tests for the RPC fetcher. Every transport is an injected stub.
// PINNED marks current behaviour that a later fix may change.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ReadTransportError } from "@bark/solana";
import {
  createRpcFetcher, getSignaturesForAddress, getTransaction, readRpc, RpcError,
  type FetchLike, type RpcFetcherOptions,
} from "../src/fetcher.js";

const url = "https://rpc.example.invalid/synthetic-path";
const host = "rpc.example.invalid";

type Reply = Awaited<ReturnType<FetchLike>>;
type Sent = { endpoint: string; method: string; params: unknown[]; init: Parameters<FetchLike>[1] };

const raw = (body: string, status = 200): Reply =>
  ({ ok: status >= 200 && status < 300, status, text: async () => body });
const json = (payload: unknown, status = 200): Reply => raw(JSON.stringify(payload), status);
const ok = (result: unknown): Reply => json({ jsonrpc: "2.0", id: 1, result });

const listed = (signature: string, slot: number) => ({ signature, slot, blockTime: 100, err: null });
const found = (extra: Record<string, unknown> = {}) => ({
  slot: 1, blockTime: 100, transaction: { message: { accountKeys: ["STATIC"] } }, meta: { err: null }, ...extra,
});

/** A transport stub that keeps every request it receives. */
function stub(respond: (sent: Sent) => Reply | Promise<Reply>) {
  const calls: Sent[] = [];
  const fetchImpl: FetchLike = async (endpoint, init) => {
    const { method, params } = JSON.parse(init.body) as { method: string; params: unknown[] };
    const sent = { endpoint, method, params, init };
    calls.push(sent);
    return respond(sent);
  };
  return { calls, fetchImpl };
}

/** A scripted node: signature window, transaction reads, empty blocks. */
function chain(window: () => unknown[], read: (signature: string, sent: Sent) => Reply = () => ok(found())) {
  return stub((sent) => {
    if (sent.method === "getSignaturesForAddress") return ok(window());
    if (sent.method === "getBlock") return ok(null);
    return read(String(sent.params[0]), sent);
  });
}

/** The three one-shot read entry points, sharing one URL. */
const entryPoints: ReadonlyArray<readonly [string, (fetchImpl: FetchLike) => Promise<unknown>]> = [
  ["readRpc", (fetchImpl) => readRpc({ url, fetchImpl }, "getSlot", [])],
  ["getSignaturesForAddress", (fetchImpl) => getSignaturesForAddress({ url, address: "ADDR", fetchImpl })],
  ["getTransaction", (fetchImpl) => getTransaction({ url, signature: "sig-1", fetchImpl })],
];

async function failureOf(operation: Promise<unknown>): Promise<RpcError> {
  let failure: unknown;
  await assert.rejects(operation, (error: unknown) => {
    failure = error;
    return true;
  });
  assert.ok(failure instanceof RpcError, "rejection is an RpcError");
  return failure;
}

function assertClassified(
  error: RpcError, kind: string, code: number, status: number | null, expectedHost: string | null = host,
): void {
  assert.equal(error.name, "RpcError");
  assert.ok(error instanceof ReadTransportError);
  assert.equal(error.message,
    kind + " (code=" + code + ", status=" + (status ?? "unknown") + ", host=" + (expectedHost ?? "unknown") + ")");
  assert.deepEqual(error.toJSON(), { code, status, host: expectedHost });
}

test("readRpc rejects look-alike and coercible method names before transport", async () => {
  const transport = stub(() => ok(null));
  const methods: unknown[] = [
    "getBalance", "getProgramAccounts", "getSignatureStatuses", "getLatestBlockhash", "sendRawTransaction",
    "constructor", "toString", "hasOwnProperty", "GetSlot", "getSlot\n", "getSlot\u0000", "",
    ["getSlot"], new String("getSlot"), { toString: () => "getSlot" },
  ];
  for (const method of methods) {
    await assert.rejects(readRpc({ url, fetchImpl: transport.fetchImpl }, method as string, []),
      (error: unknown) => error instanceof Error && !(error instanceof RpcError) &&
        error.message === "RPC method not allowed");
  }
  assert.equal(transport.calls.length, 0);
});

test("readRpc rejects non-array params and checks the method first", async () => {
  const transport = stub(() => ok(null));
  const options = { url, fetchImpl: transport.fetchImpl };
  for (const params of [undefined, null, {}, "[]", 0, { length: 0 }, new Set(), new Uint8Array(2)]) {
    await assert.rejects(readRpc(options, "getSlot", params as unknown as unknown[]),
      { message: "Expected RPC parameter array" });
  }
  await assert.rejects(readRpc(options, "sendTransaction", {} as unknown as unknown[]),
    { message: "RPC method not allowed" });
  assert.equal(transport.calls.length, 0);
});

test("createRpcFetcher refuses unsafe bounds synchronously and accepts the edges", () => {
  const transport = stub(() => ok([]));
  const base: RpcFetcherOptions = { url, address: "ADDR", fetchImpl: transport.fetchImpl };
  const cases: ReadonlyArray<readonly [keyof RpcFetcherOptions, number[], string]> = [
    ["remember", [-1, 1.5, NaN, Infinity, 2 ** 53], "remember must be a nonnegative safe integer"],
    ["maxUnresolved", [0, -1, 1.5, 2 ** 53], "maxUnresolved must be a positive safe integer"],
    ["maxReadAttempts", [0, -1, 1.5, 2 ** 53], "maxReadAttempts must be a positive safe integer"],
    ["metadataTimeoutMs", [0, -1, 1.5, NaN, 2_147_483_648], "metadataTimeoutMs must be a positive integer timer delay"],
  ];
  for (const [field, values, message] of cases) {
    for (const value of values) {
      assert.throws(() => createRpcFetcher({ ...base, [field]: value }), { name: "RangeError", message }, field);
    }
  }
  // The first bad field wins, in declaration order.
  assert.throws(() => createRpcFetcher({ ...base, remember: -1, maxUnresolved: 0 }), /^RangeError: remember/);
  createRpcFetcher({ ...base, remember: 0, maxUnresolved: 1, maxReadAttempts: 1, metadataTimeoutMs: 1 });
  createRpcFetcher({ ...base, remember: Number.MAX_SAFE_INTEGER, metadataTimeoutMs: 2_147_483_647 });
  assert.equal(transport.calls.length, 0, "construction performs no reads");
});

test("PINNED: URL text is not checked and reaches the injected transport", async () => {
  // Refusing a bad URL is left to the transport.
  for (const bad of ["", "not a url", "file:///synthetic", "ftp://rpc.example.invalid"]) {
    const transport = stub(() => ok(null));
    const { fetchImpl } = transport;
    assert.equal(await readRpc({ url: bad, fetchImpl }, "getSlot", []), null);
    assert.equal(await getTransaction({ url: bad, signature: "sig-1", fetchImpl }), null);
    await failureOf(getSignaturesForAddress({ url: bad, address: "ADDR", fetchImpl }));
    await failureOf(createRpcFetcher({ url: bad, address: "ADDR", fetchImpl }).fetchBatch());
    assert.deepEqual(transport.calls.map((sent) => sent.endpoint), [bad, bad, bad, bad]);

    const down: FetchLike = async () => { throw new Error("synthetic refusal"); };
    assertClassified(await failureOf(readRpc({ url: bad, fetchImpl: down }, "getSlot", [])),
      "transport failure", 0, null, null);
  }
});

test("a missing transport fails closed without any global fetch", async (t) => {
  const globalFetch = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("synthetic global fetch");
  });
  const bare = { url } as unknown as { url: string; fetchImpl: FetchLike };
  for (const operation of [
    () => readRpc(bare, "getSlot", []),
    () => getSignaturesForAddress({ ...bare, address: "ADDR" }),
    () => getTransaction({ ...bare, signature: "sig-1" }),
    () => createRpcFetcher({ ...bare, address: "ADDR" }).fetchBatch(),
  ]) {
    assertClassified(await failureOf(operation()), "transport failure", 0, null);
  }
  assert.equal(globalFetch.mock.callCount(), 0);
});

test("each failure stage has its own code, status and redacted body", async () => {
  const marker = "synthetic-provider-detail";
  const rpcError = { jsonrpc: "2.0", id: 1, error: { code: -32005, message: marker } };
  const redacted = "[redacted provider body]";
  const cases: ReadonlyArray<readonly [FetchLike, string, number, number | null, string | null]> = [
    [async () => { throw new Error(marker); }, "transport failure", 0, null, null],
    // A failed body read outranks the HTTP status.
    [async () => ({ ok: false, status: 502, text: async () => { throw new Error(marker); } }),
      "transport failure", 0, 502, null],
    // HTTP failure wins over a JSON-RPC error inside the body.
    [async () => json(rpcError, 429), "HTTP failure", 429, 429, redacted],
    [async () => raw(marker.repeat(20), 503), "HTTP failure", 503, 503, "[redacted provider body; truncated]"],
    [async () => raw("<html>" + marker), "non-JSON response", 200, 200, redacted],
    [async () => json(rpcError), "RPC error", -32005, 200, redacted],
    [async () => json({ ...rpcError, error: { code: -32005.5, message: marker } }), "invalid response", 0, 200, redacted],
    [async () => json({ ...rpcError, error: { code: "-32005", message: marker } }), "invalid response", 0, 200, redacted],
    [async () => json({ ...rpcError, result: null }), "invalid response", 0, 200, redacted],
  ];
  for (const [fetchImpl, kind, code, status, body] of cases) {
    for (const [name, read] of entryPoints) {
      const error = await failureOf(read(fetchImpl));
      assertClassified(error, kind, code, status);
      assert.equal(error.providerBody, body, name + " " + kind);
      assert.equal(error.debugDetail(), undefined);
      assert.doesNotMatch(String(error) + JSON.stringify(error), /synthetic-path|synthetic-provider-detail/);
    }
  }
});

test("history reads keep provider detail only when debug is set", async () => {
  const thrown = new Error("synthetic socket failure");
  const rpcError = { jsonrpc: "2.0", id: 1, error: { code: -32005, message: "synthetic limit" } };
  const badEntry = { signature: "sig-1", slot: -1, err: null };
  const reads: ReadonlyArray<readonly [FetchLike, unknown]> = [
    [async () => { throw thrown; }, thrown],
    [async () => raw("synthetic body", 500), "synthetic body"],
    [async () => json(rpcError), rpcError],
    [async () => ok([badEntry]), badEntry],
  ];
  for (const [fetchImpl, detail] of reads) {
    const options = { url, address: "ADDR", fetchImpl };
    assert.deepEqual((await failureOf(getSignaturesForAddress({ ...options, debug: true }))).debugDetail(), detail);
    assert.equal((await failureOf(getSignaturesForAddress(options))).debugDetail(), undefined);
  }
  const error = await failureOf(getTransaction({
    url, signature: "sig-1", debug: true, fetchImpl: async () => raw("synthetic body", 500),
  }));
  assert.equal(error.debugDetail(), "synthetic body");
  assert.doesNotMatch(String(error) + JSON.stringify(error), /synthetic body/);
});

test("malformed or result-less replies never resolve on any entry point", async () => {
  const nonJson = ["", "{", "<html></html>", "{\"jsonrpc\":\"2.0\",}"];
  const invalid = [
    "null", "[]", "1", "\"ok\"", "{}",
    JSON.stringify({ jsonrpc: "2.0", id: 1 }),
    JSON.stringify({ jsonrpc: "2.0", id: 2, result: [] }),
    JSON.stringify({ jsonrpc: "2.0", id: "1", result: [] }),
    JSON.stringify({ jsonrpc: "1.0", id: 1, result: [] }),
  ];
  for (const [, read] of entryPoints) {
    for (const body of nonJson) {
      assertClassified(await failureOf(read(async () => raw(body))), "non-JSON response", 200, 200);
    }
    for (const body of invalid) {
      assertClassified(await failureOf(read(async () => raw(body))), "invalid response", 0, 200);
    }
  }
});

test("only history reads accept an envelope without protocol and id", async () => {
  assert.deepEqual(await getSignaturesForAddress({ url, address: "ADDR", fetchImpl: async () => json({ result: [] }) }), []);
  assert.equal(await getTransaction({ url, signature: "sig-1", fetchImpl: async () => json({ result: null }) }), null);
  assertClassified(await failureOf(readRpc({ url, fetchImpl: async () => json({ result: null }) }, "getSlot", [])),
    "invalid response", 0, 200);
});

test("the signature limit is clamped, with separate reader and fetcher defaults", async () => {
  const transport = stub(() => ok([]));
  const { fetchImpl } = transport;
  const sentLimit = () => (transport.calls.at(-1)?.params[1] as { limit: unknown }).limit;
  for (const [limit, sent] of [
    [undefined, 50], [0, 1], [-7, 1], [-Infinity, 1], [1, 1], [1000, 1000], [1001, 1000], [Infinity, 1000],
  ] as const) {
    await getSignaturesForAddress({ url, address: "ADDR", limit, fetchImpl });
    assert.equal(sentLimit(), sent, "reader limit " + limit);
  }
  for (const [limit, sent] of [[undefined, 25], [0, 1], [40, 40], [5000, 1000]] as const) {
    await createRpcFetcher({ url, address: "ADDR", limit, fetchImpl }).fetchBatch();
    assert.equal(sentLimit(), sent, "fetcher limit " + limit);
  }
});

test("PINNED: fractional and NaN limits are sent without repair", async () => {
  const transport = stub(() => ok([]));
  for (const limit of [2.5, NaN]) {
    await getSignaturesForAddress({ url, address: "ADDR", limit, fetchImpl: transport.fetchImpl });
  }
  // JSON turns NaN into null on the wire.
  assert.deepEqual(transport.calls.map((sent) => (sent.params[1] as { limit: unknown }).limit), [2.5, null]);
});

test("PINNED: history inputs are forwarded verbatim without local checks", async () => {
  const transport = stub((sent) => ok(sent.method === "getTransaction" ? null : []));
  const { fetchImpl } = transport;
  for (const address of ["", "   ", "0OIl not base58"]) {
    await getSignaturesForAddress({ url, address, fetchImpl });
    assert.equal(transport.calls.at(-1)?.params[0], address);
    assert.equal(Object.hasOwn(transport.calls.at(-1)?.params[1] as object, "before"), false);
  }
  await getSignaturesForAddress({ url, address: "ADDR", before: "", fetchImpl });
  assert.equal((transport.calls.at(-1)?.params[1] as { before: unknown }).before, "");
  await getTransaction({ url, signature: "", fetchImpl });
  assert.equal(transport.calls.at(-1)?.params[0], "");
});

test("PINNED: history reads follow the transport redirect default", async () => {
  const transport = stub((sent) => ok(sent.method === "getTransaction" ? null : []));
  const { fetchImpl } = transport;
  const signal = new AbortController().signal;
  await getSignaturesForAddress({ url, address: "ADDR", fetchImpl });
  await getTransaction({ url, signature: "sig-1", fetchImpl });
  await getSignaturesForAddress({ url, address: "ADDR", fetchImpl, signal });
  await getTransaction({ url, signature: "sig-1", fetchImpl, signal });
  for (const [index, { init }] of transport.calls.entries()) {
    assert.equal(init.method, "POST");
    assert.deepEqual(init.headers, { "content-type": "application/json" });
    // Only readRpc asks the transport to refuse redirects.
    assert.equal(Object.hasOwn(init, "redirect"), false);
    assert.equal(Object.hasOwn(init, "signal"), index >= 2);
    if (index >= 2) assert.equal(init.signal, signal);
  }
  assert.equal(transport.calls.length, 4);
});

test("one bad signature entry rejects the whole listing", async () => {
  const good = { signature: "sig-1", slot: 0, err: { InstructionError: [0, "x"] }, memo: "extra" };
  assert.deepEqual(await getSignaturesForAddress({ url, address: "ADDR", fetchImpl: async () => ok([good]) }),
    [{ signature: "sig-1", slot: 0, blockTime: null, err: { InstructionError: [0, "x"] } }]);
  const entry = listed("sig-2", 2);
  const { err: _omitted, ...withoutErr } = entry;
  const bad: unknown[] = [
    null, [], "sig-2", withoutErr,
    { ...entry, signature: "" }, { ...entry, signature: 7 }, { ...entry, signature: undefined },
    { ...entry, slot: -1 }, { ...entry, slot: 1.5 }, { ...entry, slot: "2" }, { ...entry, slot: 2 ** 53 },
    { ...entry, blockTime: "100" }, { ...entry, blockTime: 1.5 },
  ];
  for (const candidate of bad) {
    assertClassified(await failureOf(getSignaturesForAddress({
      url, address: "ADDR", fetchImpl: async () => ok([good, candidate]),
    })), "invalid response", 0, 200);
  }
  for (const result of [null, {}, "sig-1", 0]) {
    assertClassified(await failureOf(getSignaturesForAddress({
      url, address: "ADDR", fetchImpl: async () => ok(result),
    })), "invalid response", 0, 200);
  }
});

test("a malformed transaction record is never returned in part", async () => {
  const keys = (accountKeys: unknown, more: object = {}) => ({ transaction: { message: { accountKeys, ...more } } });
  const loaded = (loadedAddresses: unknown) => ({ meta: { err: null, loadedAddresses } });
  const bad: unknown[] = [
    [], "record", 5, true,
    found({ slot: undefined }), found({ slot: -1 }), found({ slot: "1" }),
    // A listing may omit blockTime, but a record may not.
    found({ blockTime: undefined }), found({ blockTime: "100" }), found({ blockTime: 1.5 }),
    found({ transaction: undefined }), found({ transaction: [] }), found({ transaction: {} }),
    found(keys(undefined)), found(keys("A")), found(keys([""])), found(keys([1])), found(keys([null])),
    found(keys([{ pubkey: "" }])), found(keys(["A"], { addressTableLookups: "x" })),
    found({ meta: undefined }), found({ meta: "x" }), found({ meta: [] }), found({ meta: {} }),
    found({ meta: { err: null, logMessages: "line" } }), found({ meta: { err: null, logMessages: ["a", 1] } }),
    found(loaded(null)), found(loaded({ writable: [] })), found(loaded({ readonly: [] })),
    found(loaded({ writable: [""], readonly: [] })), found(loaded({ writable: [], readonly: [7] })),
  ];
  for (const [index, result] of bad.entries()) {
    const error = await failureOf(getTransaction({ url, signature: "sig-1", fetchImpl: async () => ok(result) }));
    assert.equal(error.message, "invalid response (code=0, status=200, host=" + host + ")", "record " + index);
  }
});

test("PINNED: unknown or failed meta returns only the static keys", async () => {
  const transaction = { message: { accountKeys: ["STATIC"], addressTableLookups: [{ accountKey: "TABLE" }] } };
  for (const meta of [null, { err: { InstructionError: [0, "x"] } }]) {
    const result = await getTransaction({
      url, signature: "sig-1", fetchImpl: async () => ok(found({ transaction, meta })),
    });
    // With null meta nothing flags the missing looked-up accounts.
    assert.deepEqual(result?.transaction.message.accountKeys, ["STATIC"]);
    assert.equal(result?.meta === null, meta === null);
  }
});

test("only a safe non-negative transaction index survives", async () => {
  const read = (transactionIndex: unknown) => getTransaction({
    url, signature: "sig-1", fetchImpl: async () => ok(found({ transactionIndex })),
  });
  for (const index of [0, 5]) assert.equal((await read(index))?.transactionIndex, index);
  for (const index of [-1, 1.5, "3", null, 2 ** 53]) {
    const result = await read(index);
    assert.ok(result);
    assert.equal(Object.hasOwn(result, "transactionIndex"), false, "index " + index);
  }
});

test("cancellation reaches history callers as-is but readRpc hides the reason", async () => {
  const reason = new Error("synthetic cancel reason");
  let calls = 0;
  const aborted: FetchLike = async () => {
    calls += 1;
    return ok(null);
  };
  const early = AbortSignal.abort(reason);
  const isReason = (error: unknown) => error === reason;
  await assert.rejects(getTransaction({ url, signature: "sig-1", fetchImpl: aborted, signal: early }), isReason);
  await assert.rejects(getSignaturesForAddress({ url, address: "ADDR", fetchImpl: aborted, signal: early }), isReason);
  assert.equal(calls, 0);

  // Abort while the request is in flight, or while its body is read.
  const during = (stage: "request" | "body") => {
    const controller = new AbortController();
    const fetchImpl: FetchLike = async () => {
      if (stage === "request") controller.abort(reason);
      return {
        ok: true, status: 200,
        text: async () => {
          controller.abort(reason);
          return JSON.stringify({ jsonrpc: "2.0", id: 1, result: null });
        },
      };
    };
    return { url, fetchImpl, signal: controller.signal };
  };
  for (const stage of ["request", "body"] as const) {
    await assert.rejects(getTransaction({ ...during(stage), signature: "sig-1" }), isReason);
    await assert.rejects(getSignaturesForAddress({ ...during(stage), address: "ADDR" }), isReason);
    const error = await failureOf(readRpc(during(stage), "getSlot", []));
    assertClassified(error, "transport failure", 0, null);
    assert.equal(error.cause, undefined);
    assert.equal(error.debugDetail(), undefined);
  }
});

test("a rejected poll keeps RpcError metadata and hides gaps from serialisation", async () => {
  const transport = chain(() => [listed("b", 12), listed("a", 11)],
    (signature) => signature === "a" ? json({}, 429) : ok(found()));
  const fetcher = createRpcFetcher({ url, address: "ADDR", fetchImpl: transport.fetchImpl });
  const error = await failureOf(fetcher.fetchBatch());
  assertClassified(error, "HTTP failure", 429, 429);
  assert.deepEqual(error.historyGaps, [
    { signature: "a", slot: 11, reason: "fetch-unavailable", attempts: 1 },
    { signature: "b", slot: 12, reason: "fetch-unavailable", attempts: 0 },
  ]);
  assert.equal(Object.keys(error).includes("historyGaps"), false);
  assert.equal(JSON.stringify(error), JSON.stringify({ code: 429, status: 429, host }));
  assert.equal(fetcher.seen(), 0);
});

test("a failed signature listing leaves pending reads and attempts untouched", async () => {
  let listing: () => Reply = () => ok([listed("a", 11)]);
  const transport = stub((sent) => sent.method === "getSignaturesForAddress" ? listing() : ok(null));
  const fetcher = createRpcFetcher({ url, address: "ADDR", fetchImpl: transport.fetchImpl });
  await fetcher.fetchBatch();
  const before = fetcher.status();
  assert.equal(before.unresolved, 1);

  for (const failing of [() => raw("{"), () => ok([{ signature: "a" }]), () => json({}, 503)]) {
    listing = failing;
    const sent = transport.calls.length;
    await failureOf(fetcher.fetchBatch());
    assert.equal(transport.calls.length, sent + 1, "no transaction is requested");
    assert.deepEqual(fetcher.status(), before);
  }
  listing = () => ok([]);
  assert.deepEqual((await fetcher.fetchBatch()).historyGaps,
    [{ signature: "a", slot: 11, reason: "fetch-unavailable", attempts: 2 }]);
});

test("a successful poll re-arms rejection for the next new failure", async () => {
  let window = [listed("a", 11)];
  const failing = new Set(["a"]);
  const transport = chain(() => window, (signature) => {
    if (failing.has(signature)) throw new Error("synthetic read failure");
    return ok(found());
  });
  const fetcher = createRpcFetcher({ url, address: "ADDR", fetchImpl: transport.fetchImpl });
  await failureOf(fetcher.fetchBatch());
  failing.clear();
  assert.deepEqual((await fetcher.fetchBatch()).map((tx) => tx.signature), ["a"]);
  window = [listed("b", 12), listed("a", 11)];
  failing.add("b");
  assertClassified(await failureOf(fetcher.fetchBatch()), "transport failure", 0, null);
});

test("a single read attempt expires a failure without rejecting the poll", async () => {
  const transport = chain(() => [listed("a", 11)], () => { throw new Error("synthetic read failure"); });
  const fetcher = createRpcFetcher({ url, address: "ADDR", maxReadAttempts: 1, fetchImpl: transport.fetchImpl });
  const batch = await fetcher.fetchBatch();
  assert.equal(batch.length, 0);
  assert.deepEqual(batch.historyGaps, [{ signature: "a", slot: 11, reason: "fetch-expired", attempts: 1 }]);
  assert.deepEqual(fetcher.status(), {
    unresolved: 0, expired: 1, unknownIntervals: [{ from: 11, to: 11, status: "unknown" }], unknownExtent: true,
  });
  await fetcher.fetchBatch();
  assert.equal(transport.calls.filter((sent) => sent.method === "getTransaction").length, 1);
});

test("remember bounds how many delivered signatures are suppressed", async () => {
  const delivered = async (fetcher: ReturnType<typeof createRpcFetcher>) =>
    (await fetcher.fetchBatch()).map((tx) => tx.signature);
  const options = { url, address: "ADDR" };

  const none = createRpcFetcher({ ...options, remember: 0, fetchImpl: chain(() => [listed("a", 11)]).fetchImpl });
  assert.deepEqual(await delivered(none), ["a"]);
  assert.equal(none.seen(), 0);
  assert.deepEqual(await delivered(none), ["a"]);

  const window = () => [listed("b", 12), listed("a", 11)];
  const one = createRpcFetcher({ ...options, remember: 1, fetchImpl: chain(window).fetchImpl });
  assert.deepEqual(await delivered(one), ["a", "b"]);
  assert.equal(one.seen(), 1);
  assert.deepEqual(await delivered(one), ["a"], "only the oldest was forgotten");
  assert.deepEqual(await delivered(one), ["b"]);
});

test("unknown intervals join touching slots and keep real holes apart", async () => {
  const transport = chain(() => [listed("d", 8), listed("c", 6), listed("b", 5), listed("a", 5)], () => ok(null));
  const fetcher = createRpcFetcher({ url, address: "ADDR", fetchImpl: transport.fetchImpl });
  await fetcher.fetchBatch();
  assert.deepEqual(fetcher.status(), {
    unresolved: 4, expired: 0, unknownExtent: true,
    unknownIntervals: [{ from: 5, to: 6, status: "unknown" }, { from: 8, to: 8, status: "unknown" }],
  });
});

test("PINNED: the version sampling interval is truncated, not refused", async () => {
  const sample = async (versionSampleEvery: number) => {
    let window = [listed("b", 12), listed("a", 11)];
    const transport = chain(() => window, (_signature, sent) =>
      (sent.params[1] as { encoding: string }).encoding === "base64"
        ? ok({ transaction: ["gQEA", "base64"] })
        : ok(found()));
    const fetcher = createRpcFetcher({ url, address: "ADDR", versionSampleEvery, fetchImpl: transport.fetchImpl });
    const first = await fetcher.fetchBatch();
    window = [listed("c", 13)];
    const second = await fetcher.fetchBatch();
    return [...first, ...second].map((tx) => tx.version);
  };
  for (const off of [NaN, -1, 0, 0.9]) assert.deepEqual(await sample(off), [undefined, undefined, undefined]);
  assert.deepEqual(await sample(1.9), [1, 1, 1]);
  // An infinite interval still samples the very first read.
  assert.deepEqual(await sample(Infinity), [1, undefined, undefined]);
});
