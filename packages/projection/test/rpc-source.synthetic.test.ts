import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { inspect } from "node:util";
import type { FetchLike } from "@bark/rpc";
import { projectEvents, RpcEventSource, type Commitment, type EventSource, type RpcEvent, type RpcEventSourceOptions } from "../src/index.js";

const local = { BARK_RPC_URL: "http://127.0.0.1:8899" };
const fast = { minIntervalMs: 0, backoffMs: 0, maxAttempts: 1 };
const address = "synthetic-watched-address";
const forbiddenFetch: FetchLike = async () => { throw new Error("Unexpected I/O"); };

const fixture = JSON.parse(readFileSync(new URL("../../test/fixtures/rpc-window.synthetic.json", import.meta.url), "utf8")) as {
  synthetic: true; address: string; responses: {
    method: string; params: unknown[]; status: number; body: Record<string, unknown>;
  }[];
};

function options(overrides: Partial<RpcEventSourceOptions> = {}): RpcEventSourceOptions {
  return { env: local, address, fetchImpl: forbiddenFetch, ...fast, ...overrides };
}

function envelope(result: unknown, status = 200): Awaited<ReturnType<FetchLike>> {
  return { ok: status === 200, status, text: async () => JSON.stringify({ jsonrpc: "2.0", id: 1, result }) };
}

function fake(methods: Record<string, unknown | (() => unknown)>): FetchLike {
  return async (_url, init) => {
    const { method } = JSON.parse(init.body);
    assert.ok(Object.hasOwn(methods, method), "unexpected method " + method);
    const value = methods[method];
    return envelope(typeof value === "function" ? value() : value);
  };
}

function row(signature = "synthetic-signature", slot = 5, commitment: Commitment = "finalized") {
  return { signature, slot, blockTime: 1800000000, err: null, confirmationStatus: commitment };
}

function tx(signature = "synthetic-signature", slot = 5) {
  return { slot, blockTime: 1800000000, transaction: {
    signatures: [signature], message: { accountKeys: [address] },
  }, meta: { err: null } };
}

test("RPC source package is off by default in a fresh process with no environment and a throwing fetch", () => {
  const result = spawnSync(process.execPath, ["--input-type=module", "--eval", `
    import assert from "node:assert/strict";
    let calls = 0;
    globalThis.fetch = () => { calls++; throw new Error("Unexpected network request"); };
    const { RpcEventSource } = await import(process.argv[1]);
    assert.throws(() => new RpcEventSource({ address: "synthetic-watch" }), /BARK_RPC_URL/);
    const source = new RpcEventSource({
      env: { BARK_RPC_URL: "http://127.0.0.1:8899" }, address: "synthetic-watch",
    });
    assert.deepEqual(source.read(), []);
    assert.equal(source.status().headSlot, null);
    assert.equal(source.status().refreshedAt, null);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls, 0);
  `, new URL("../src/index.js", import.meta.url).href], {
    env: {}, encoding: "utf8", timeout: 10_000,
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  assert.equal(result.status, 0, result.stderr);
});

test("RPC confirmed commitment rejects every non-exact opt-in before I/O", () => {
  let calls = 0;
  const fetchImpl: FetchLike = async () => { calls++; throw new Error("Unexpected network request"); };
  for (const value of [undefined, "", "0", "true", "false", "01", "1 ", " 1"]) {
    assert.throws(() => new RpcEventSource(options({
      env: { ...local, BARK_RPC_ALLOW_CONFIRMED: value }, commitment: "confirmed", fetchImpl,
    })), /BARK_RPC_ALLOW_CONFIRMED/);
  }
  const optedIn = { ...local, BARK_RPC_ALLOW_CONFIRMED: "1" };
  const source = new RpcEventSource(options({ env: optedIn, commitment: "confirmed", fetchImpl }));
  assert.equal(source.commitment, "confirmed");
  assert.equal(new RpcEventSource(options({ env: optedIn, fetchImpl })).commitment, "finalized");
  assert.equal(calls, 0);
});

test("RPC refresh retains its original endpoint, commitment and requested addresses after caller configuration changes", async () => {
  const env = { ...local, BARK_RPC_ALLOW_CONFIRMED: "1" };
  const accounts = ["synthetic-account"];
  const requests: unknown[] = [];
  const data = fake({
    getSlot: 5, getSignaturesForAddress: [row("synthetic-signature", 5, "confirmed")],
    getTransaction: tx(), getBlock: { signatures: ["synthetic-signature"] },
    getAccountInfo: { context: { slot: 5 }, value: null },
  });
  const config = {
    env, accounts, address, commitment: "confirmed" as Commitment, ...fast,
    fetchImpl: (async (url, init) => {
      assert.equal(url, local.BARK_RPC_URL + "/");
      const request = JSON.parse(init.body);
      requests.push([request.method, request.params]);
      return data(url, init);
    }) satisfies FetchLike,
  };
  const source = new RpcEventSource(config);
  env.BARK_RPC_URL = "http://localhost:8899";
  env.BARK_RPC_ALLOW_CONFIRMED = "0";
  config.address = "synthetic-other-address";
  config.commitment = "finalized";
  config.fetchImpl = forbiddenFetch;
  accounts.splice(0, 1, "synthetic-other-account", "synthetic-added-account");

  const commitment = { commitment: "confirmed" };
  const expected = [
    ["getSlot", [commitment]],
    ["getSignaturesForAddress", [address, { ...commitment, limit: 50 }]],
    ["getTransaction", ["synthetic-signature", { ...commitment, encoding: "json", maxSupportedTransactionVersion: 1 }]],
    ["getBlock", [5, { ...commitment, transactionDetails: "signatures", rewards: false, maxSupportedTransactionVersion: 1 }]],
    ["getAccountInfo", ["synthetic-account", { ...commitment, encoding: "base64" }]],
  ];
  for (let round = 0; round < 2; round++) {
    await source.refresh();
    assert.deepEqual(requests.splice(0), expected);
    assert.equal(source.commitment, "confirmed");
    assert.equal(source.chain, "solana-localnet");
    assert.equal(source.synthetic, false);
    assert.equal(source.read().length, 1);
    assert.equal(source.read()[0]!.commitment, "confirmed");
    const status = source.status();
    assert.equal(status.commitment, "confirmed");
    assert.equal(status.gaps.length, 1);
    assert.equal(status.gaps[0]!.commitment, "confirmed");
    assert.equal(status.gaps[0]!.chain, "solana-localnet");
  }
});

test("RPC source rejects a missing entry in the optional account address list before I/O", () => {
  let calls = 0;
  const fetchImpl: FetchLike = async () => { calls++; throw new Error("Unexpected network request"); };
  assert.throws(() => new RpcEventSource(options({ accounts: new Array<string>(1), fetchImpl })), /Invalid RPC account list/);
  assert.equal(calls, 0);
});

test("RPC adapter replay is a detached read snapshot with exact slot gaps and no fabricated observations", async () => {
  assert.equal(fixture.synthetic, true);
  let cursor = 0;
  const fetchImpl: FetchLike = async (url, init) => {
    assert.equal(url, local.BARK_RPC_URL + "/");
    assert.equal(init.redirect, "error");
    const expected = fixture.responses[cursor++]!;
    const request = JSON.parse(init.body);
    assert.deepEqual(request, { jsonrpc: "2.0", id: 1, method: expected.method, params: expected.params });
    return { ok: true, status: expected.status, text: async () => JSON.stringify(expected.body) };
  };
  const adapter = new RpcEventSource(options({ address: fixture.address,
    accounts: [fixture.address, "synthetic-unavailable-account"], fetchImpl }));
  const source: EventSource<RpcEvent, false> = adapter;
  assert.equal(source.synthetic, false);
  assert.deepEqual(source.read(), []);
  assert.equal(adapter.status().coverage, "unknown");
  assert.equal(adapter.status().headSlot, null);
  assert.equal(cursor, 0, "construction/snapshot reading never does I/O");
  await adapter.refresh();
  assert.equal(cursor, fixture.responses.length);
  const events = source.read();
  const scope = { chain: "solana-localnet", commitment: "finalized", source: "rpc", synthetic: false };
  assert.deepEqual(events.map(({ observedAt, ...event }) => {
    assert.equal(new Date(observedAt).toISOString(), observedAt);
    return event;
  }), [
    { ...scope, slot: 10, kind: "transaction", signature: "synthetic-signature-a1", blockTime: 1800000010,
      transactionIndex: 1, staticAccountKeys: [address, "synthetic-other-account"], execution: "reported-success" },
    { ...scope, slot: 10, kind: "transaction", signature: "synthetic-signature-a2", blockTime: 1800000010,
      transactionIndex: 2, staticAccountKeys: [address], execution: "reported-failure" },
    { ...scope, slot: 14, kind: "transaction", signature: "synthetic-signature-c", blockTime: null,
      staticAccountKeys: [address], execution: "unknown" },
    { ...scope, slot: 15, kind: "account", address, owner: "synthetic-program-owner", executable: false, dataBase64: "AA==" },
  ]);
  const status = adapter.status();
  assert.deepEqual(status.signatureWindow, { from: 10, to: 14 });
  assert.equal(status.headSlot, 16);
  assert.equal(status.coverage, "partial");
  assert.equal(status.unknownExtent, true);
  assert.deepEqual(status.gaps.map(gap => [
    gap.from, gap.to, gap.status, gap.status === "unavailable" ? gap.method : null,
  ]), [
    [11, 11, "unknown", null], [13, 13, "unknown", null],
    [14, 14, "unavailable", "getBlock"], [12, 12, "unavailable", "getTransaction"],
    [16, 16, "unavailable", "getAccountInfo"],
  ]);
  assert.ok(status.gaps.every(gap => gap.commitment === "finalized"));
  if (events[0]?.kind !== "transaction") assert.fail("missing observed transaction");
  Reflect.set(events[0], "slot", 0);
  Reflect.set(events[0].staticAccountKeys, 0, "changed");
  Reflect.set(status.gaps[0]!, "from", 0);
  assert.equal(source.read()[0]?.slot, 10);
  const detached = source.read()[0];
  assert.ok(detached?.kind === "transaction");
  assert.equal(detached.staticAccountKeys[0], address);
  assert.equal(adapter.status().gaps[0]?.from, 11);
  // A provider-shaped observation cannot be mislabelled as synthetic project evidence.
  assert.throws(() => projectEvents(source as unknown as EventSource), /Only synthetic fixture replay/);
  await checkV1Window();
});

test("RPC adapter refuses missing configuration and unsafe endpoints before the first I/O", async () => {
  let calls = 0;
  const fetchImpl: FetchLike = async () => { calls++; return envelope(null); };
  for (const env of [{}, { BARK_RPC_URL: "" }, { BARK_RPC_URL: "   " }]) {
    assert.throws(() => new RpcEventSource(options({ env, fetchImpl })), /BARK_RPC_URL/);
  }
  for (const url of [
    "https://api.mainnet-beta.solana.com", "https://rpc.example.invalid", "https://api.devnet.solana.com.example.invalid",
    "http://api.devnet.solana.com", "https://api.devnet.solana.com:444", "http://localhost.example.invalid",
    "ftp://localhost", "http://user:synthetic-secret@localhost", "http://localhost/#synthetic-fragment",
    "not-a-url",
  ]) {
    assert.throws(() => new RpcEventSource(options({ env: { BARK_RPC_URL: url }, fetchImpl })));
  }
  for (const url of [
    "https://block-engine.jito.wtf", "https://JITO.WTF./api", "https://relay.nextblock.io",
    "https://nozomi.pro", "https://relay.bloxroute.com",
  ]) {
    for (const flag of ["", "1"]) assert.throws(() => new RpcEventSource(options({
      env: { BARK_RPC_URL: url, BARK_RPC_ALLOW_MAINNET: flag }, fetchImpl,
    })), /relay hosts/);
  }
  assert.throws(() => new RpcEventSource(options({ env: {
    BARK_RPC_URL: "http://rpc.example.invalid", BARK_RPC_ALLOW_MAINNET: "1",
  }, fetchImpl })), /HTTPS/);
  assert.equal(calls, 0);
  // The manual recorder's request shape refuses version 0 before I/O as well.
  await checkRecorderVersionShape();
});

test("RPC adapter allows only configured local/devnet or explicitly opted-in HTTPS read endpoints", () => {
  for (const [url, chain, allowMainnet] of [
    ["http://localhost:8899", "solana-localnet", ""],
    ["http://127.0.0.1:8899", "solana-localnet", ""],
    ["http://[::1]:8899", "solana-localnet", ""],
    ["https://api.devnet.solana.com", "solana-devnet", ""],
    ["https://rpc.example.invalid/synthetic-path", "solana-unverified", "1"],
  ]) {
    const source = new RpcEventSource(options({ env: { BARK_RPC_URL: url, BARK_RPC_ALLOW_MAINNET: allowMainnet } }));
    assert.equal(source.chain, chain);
  }
  // Construction only: no mainnet request (even fake transport) in the suite.
  assert.throws(() => new RpcEventSource(options({ env: { ...local, BARK_RPC_ALLOW_MAINNET: "true" } })), /0 or 1/);
});

test("RPC commitment is finalized by default; confirmed requires explicit opt-in and stays confirmed", async () => {
  assert.throws(() => new RpcEventSource(options({ commitment: "confirmed" })), /BARK_RPC_ALLOW_CONFIRMED/);
  assert.throws(() => new RpcEventSource(options({ commitment: "processed" as Commitment,
    env: { ...local, BARK_RPC_ALLOW_CONFIRMED: "1" } })), /commitment/);
  for (const commitment of ["finalized", "confirmed"] as const) {
    const actual: unknown[] = [];
    const data = fake({
      getSlot: 5, getSignaturesForAddress: [row()], getTransaction: tx(), getBlock: { signatures: ["synthetic-signature"] },
      getAccountInfo: { context: { slot: 5 }, value: { owner: "synthetic-owner", executable: false, data: ["", "base64"] } },
    });
    const source = new RpcEventSource(options({
      env: { ...local, BARK_RPC_ALLOW_CONFIRMED: "1" },
      ...(commitment === "confirmed" ? { commitment } : {}),
      accounts: [address],
      fetchImpl: async (url, init) => {
        const request = JSON.parse(init.body);
        actual.push(request.params.at(-1).commitment);
        return data(url, init);
      },
    }));
    assert.equal(Reflect.set(source, "commitment", "processed"), false);
    assert.equal(Reflect.set(source, "synthetic", true), false);
    assert.equal(Reflect.set(source, "chain", "solana-mainnet"), false);
    await source.refresh();
    assert.deepEqual(actual, Array(5).fill(commitment));
    assert.equal(source.read().length, 2);
    assert.ok(source.read().every(event => event.commitment === commitment));
    assert.equal(source.status().commitment, commitment);
  }
  // A weaker explicit confirmation in a finalized response must not be promoted.
  const lower = new RpcEventSource(options({ fetchImpl: fake({
    getSlot: 5, getSignaturesForAddress: [row("synthetic-signature", 5, "confirmed")],
  }) }));
  await lower.refresh();
  assert.deepEqual(lower.read(), []);
  assert.equal(lower.status().gaps[0]?.status, "unavailable");
});

test("failed head and signature-list reads retain unknown endpoints rather than fake zero coverage", async () => {
  const providerDetail = "synthetic-provider-secret";
  const tokenized = "http://localhost:8899/synthetic-path?token=synthetic-query";
  const fetchImpl: FetchLike = async (_url, init) => {
    if (JSON.parse(init.body).method === "getSlot") throw new Error(tokenized + providerDetail);
    return { ok: false, status: 429, text: async () => providerDetail + tokenized };
  };
  const source = new RpcEventSource(options({ env: { BARK_RPC_URL: tokenized }, fetchImpl }));
  await source.refresh();
  assert.deepEqual(source.read(), []);
  const { headSlot, signatureWindow, coverage, unknownExtent, gaps } = source.status();
  assert.deepEqual({ headSlot, signatureWindow, coverage, unknownExtent },
    { headSlot: null, signatureWindow: null, coverage: "unknown", unknownExtent: true });
  assert.deepEqual(gaps, [
    { chain: "solana-localnet", commitment: "finalized", from: null, to: null, status: "unavailable",
      method: "getSlot", reason: "read-failed", error: { code: 0, status: null, host: "localhost:8899" } },
    { chain: "solana-localnet", commitment: "finalized", from: null, to: null, status: "unavailable",
      method: "getSignaturesForAddress", reason: "read-failed", error: { code: 429, status: 429, host: "localhost:8899" } },
  ]);
  for (const serialized of [JSON.stringify(source), inspect(source), JSON.stringify(source.status())]) {
    assert.doesNotMatch(serialized, /synthetic-provider-secret|synthetic-query|synthetic-path/);
  }
  const empty = new RpcEventSource(options({ fetchImpl: fake({ getSlot: 0, getSignaturesForAddress: [] }) }));
  await empty.refresh();
  assert.deepEqual(empty.read(), []);
  assert.equal(empty.status().headSlot, 0, "an actually observed zero is retained");
  assert.equal(empty.status().signatureWindow, null);
  assert.equal(empty.status().coverage, "partial");
  assert.deepEqual(empty.status().gaps, []);
});

test("RPC adapter refuses inconsistent transaction metadata and unknown block positions without losing other observed data", async () => {
  const signature = "synthetic-signature";
  for (const result of [
    tx("synthetic-different-signature"), tx(signature, 4),
    { ...tx(), blockTime: 1800000001 }, { ...tx(), meta: { err: "synthetic-error" } },
    { ...tx(), meta: undefined }, { ...tx(), transaction: { message: { accountKeys: [] } } },
  ]) {
    const source = new RpcEventSource(options({ fetchImpl: fake({
      getSlot: 5, getSignaturesForAddress: [row()], getTransaction: result,
    }) }));
    await source.refresh();
    assert.deepEqual(source.read(), []);
    assert.deepEqual(source.status().gaps.map(gap => [gap.from, gap.to, gap.status]), [[5, 5, "unavailable"]]);
  }
  for (const result of [null, { signatures: [] }, { signatures: [signature, signature] }]) {
    const source = new RpcEventSource(options({ fetchImpl: fake({
      getSlot: 5, getSignaturesForAddress: [row()], getTransaction: tx(), getBlock: result,
    }) }));
    await source.refresh();
    assert.equal(source.read().length, 1);
    assert.equal(Object.hasOwn(source.read()[0]!, "transactionIndex"), false);
    assert.deepEqual(source.status().gaps.map(gap => [gap.from, gap.to, gap.status]), [[5, 5, "unavailable"]]);
  }
  // A format this reader does not know is an explicit gap with its reason, never parsed as v0.
  for (const version of [2, "1", "v1", null, -1]) {
    const source = new RpcEventSource(options({ fetchImpl: fake({
      getSlot: 5, getSignaturesForAddress: [row()], getTransaction: { ...tx(), version },
    }) }));
    await source.refresh();
    assert.deepEqual(source.read(), []);
    assert.deepEqual(source.status().gaps.map(gap => [gap.from, gap.to, gap.status === "unavailable" ? gap.reason : null]),
      [[5, 5, "unsupported-version"]]);
  }
});

test("RPC refresh reattempts unavailable transaction observations and replaces coverage only after a serialized round", async () => {
  let round = 0;
  let release!: () => void;
  const released = new Promise<void>(resolve => { release = resolve; });
  const data = fake({
    getSlot: () => { round++; return 5; },
    getSignaturesForAddress: [row()], getTransaction: () => round === 1 ? null : tx(),
    getBlock: { signatures: ["synthetic-signature"] },
  });
  const source = new RpcEventSource(options({ fetchImpl: async (url, init) => {
    if (round === 1 && JSON.parse(init.body).method === "getSignaturesForAddress") await released;
    return data(url, init);
  } }));
  const first = source.refresh();
  const overlapping = source.refresh();
  assert.equal(first, overlapping);
  assert.equal(source.status().refreshedAt, null);
  release();
  await Promise.all([first, overlapping]);
  assert.equal(round, 1);
  assert.equal(source.read().length, 0);
  assert.equal(source.status().gaps[0]?.status, "unavailable");
  await source.refresh();
  assert.equal(round, 2);
  assert.equal(source.read().length, 1);
  assert.deepEqual(source.status().gaps, []);
});

test("RPC retry backoff is bounded and the rate limit applies to every request, including retries", async t => {
  // Drive the transport's timers and monotonic clock together. The former
  // wall-clock lower bound depended on real timer resolution and host load.
  // Assert both sides of each deadline: a dispatch one millisecond early or
  // one millisecond late is now a deterministic failure.
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  t.mock.method(performance, "now", () => Date.now());
  const settle = () => new Promise<void>(resolve => setImmediate(resolve));
  const advance = async (ms: number) => {
    t.mock.timers.tick(ms);
    await settle();
  };
  // Verify settlement before awaiting a refresh: a broken extra virtual wait
  // must fail the test, not hang waiting for a timer we will never advance.
  function track(promise: Promise<void>) {
    let settled = false;
    void promise.then(() => { settled = true; }, () => { settled = true; });
    return { promise, settled: () => settled };
  }
  const starts: { method: string; at: number }[] = [];
  let reads = 0;
  const source = new RpcEventSource(options({
    minIntervalMs: 4, maxAttempts: 4, backoffMs: 8, maxBackoffMs: 12,
    fetchImpl: async (_url, init) => {
      const method = JSON.parse(init.body).method;
      starts.push({ method, at: performance.now() });
      if (method === "getSlot" && ++reads < 4) return envelope("synthetic HTTP response", 429);
      return envelope(method === "getSlot" ? 10 : []);
    },
  }));
  const refresh = track(source.refresh());
  await settle();
  assert.deepEqual(starts, [{ method: "getSlot", at: 0 }]);
  for (const [index, delay] of [8, 12, 12, 4].entries()) {
    await advance(delay - 1);
    assert.equal(starts.length, index + 1, "must not dispatch before the deadline");
    await advance(1);
    assert.equal(starts.length, index + 2, "must dispatch at the bounded deadline");
    assert.equal(starts[index + 1]!.at - starts[index]!.at, delay);
  }
  assert.equal(refresh.settled(), true, "refresh must settle after the final dispatch");
  await refresh.promise;
  assert.deepEqual(starts.map(call => call.method), ["getSlot", "getSlot", "getSlot", "getSlot", "getSignaturesForAddress"]);
  assert.deepEqual(source.status().gaps, []);
  assert.equal(source.status().headSlot, 10);
  let attempts = 0;
  const permanentlyUnavailable = new RpcEventSource(options({
    maxAttempts: 2, fetchImpl: async () => { attempts++; return envelope("synthetic HTTP failure", 503); },
  }));
  const unavailable = track(permanentlyUnavailable.refresh());
  await settle();
  assert.equal(attempts, 1);
  await advance(0);
  assert.equal(attempts, 3); // retry getSlot and initial getSignaturesForAddress
  await advance(0);
  assert.equal(unavailable.settled(), true, "exhausted retries must settle within the attempt bound");
  await unavailable.promise;
  assert.equal(attempts, 4); // two attempts per call, then explicit gaps
  assert.equal(permanentlyUnavailable.status().gaps.length, 2);
});

test("RPC deadlines turn a stalled fetch or body into unavailable evidence, even if the transport ignores cancellation", async () => {
  const signals: AbortSignal[] = [];
  const source = new RpcEventSource(options({ timeoutMs: 5, fetchImpl: async (_url, init) => {
    signals.push(init.signal!);
    if (JSON.parse(init.body).method === "getSlot") return new Promise(() => {});
    return { ok: true, status: 200, text: () => new Promise(() => {}) };
  } }));
  await source.refresh();
  assert.equal(signals.length, 2);
  assert.ok(signals.every(signal => signal.aborted));
  assert.equal(source.status().coverage, "unknown");
  assert.equal(source.status().gaps.length, 2);
});

test("RPC adapter validates bounded options and account snapshot data before publishing observations", async () => {
  for (const override of [
    { limit: 0 }, { limit: 1001 }, { maxAttempts: 0 }, { maxAttempts: 6 }, { timeoutMs: Infinity },
    { minIntervalMs: -1 }, { backoffMs: 50, maxBackoffMs: 49 }, { address: "" },
    { accounts: [address, address] },
  ]) assert.throws(() => new RpcEventSource(options(override)));
  const source = new RpcEventSource(options({ accounts: [address], fetchImpl: fake({
    getSlot: 5, getSignaturesForAddress: [], getAccountInfo: {
      context: { slot: 6 }, value: { owner: "synthetic-owner", executable: false, data: ["not-valid-base64", "base64"] },
    },
  }) }));
  await source.refresh();
  assert.deepEqual(source.read(), []);
  assert.deepEqual(source.status().gaps.map(gap => [gap.from, gap.to, gap.status]), [[6, 6, "unavailable"]]);
});

/** A synthetic v1 window replays through the source: the v1 transaction is read like v0 from the
 * provider's JSON, and an unknown format is an explicit gap, never parsed as v0. */
async function checkV1Window() {
  const v1Fixture = readFixture("rpc-v1-window.synthetic.json");
  assert.equal(v1Fixture.synthetic, true);
  const transport = replay(v1Fixture.responses);
  const source = new RpcEventSource(options({ address: v1Fixture.address, fetchImpl: transport.fetchImpl }));
  await source.refresh();
  assert.equal(transport.done(), v1Fixture.responses.length);
  const scope = { chain: "solana-localnet", commitment: "finalized", source: "rpc", synthetic: false, blockTime: 1800000020 };
  assert.deepEqual(source.read().map(({ observedAt: _, ...event }) => event), [
    { ...scope, slot: 20, kind: "transaction", signature: "synthetic-signature-v0", transactionIndex: 0,
      staticAccountKeys: [address], execution: "reported-success" },
    { ...scope, slot: 20, kind: "transaction", signature: "synthetic-signature-v1", transactionIndex: 1,
      staticAccountKeys: ["synthetic-payer", address, "synthetic-program"], execution: "reported-success" },
  ]);
  assert.deepEqual(source.status().gaps, [{ chain: "solana-localnet", commitment: "finalized", from: 21, to: 21,
    status: "unavailable", method: "getTransaction", reason: "unsupported-version", error: null }]);
}

/** record-rpc's shape check refuses a request for version 0 (or anything but 1) before I/O,
 * and a recording of the v1 window keeps only known format labels. */
async function checkRecorderVersionShape() {
  const v1Fixture = readFixture("rpc-v1-window.synthetic.json");
  const { createRpcRecorder } = await import(new URL("../../../../scripts/record-rpc.mjs", import.meta.url).href) as {
    createRpcRecorder(fetchImpl: FetchLike, address: string): { fetchImpl: FetchLike; fixture(): typeof fixture };
  };
  let calls = 0;
  const refusing = createRpcRecorder(async () => { calls++; throw new Error("Unexpected network request"); }, address);
  const request = (method: string, params: unknown[]) => ({ method: "POST", redirect: "error" as const,
    headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  for (const maxSupportedTransactionVersion of [0, 2, undefined, "1"]) {
    await assert.rejects(refusing.fetchImpl(local.BARK_RPC_URL, request("getTransaction",
      ["synthetic-signature", { commitment: "finalized", encoding: "json", maxSupportedTransactionVersion }])),
    /Invalid RPC recording shape/);
    await assert.rejects(refusing.fetchImpl(local.BARK_RPC_URL, request("getBlock",
      [5, { commitment: "finalized", transactionDetails: "signatures", rewards: false, maxSupportedTransactionVersion }])),
    /Invalid RPC recording shape/);
  }
  assert.equal(calls, 0);
  assert.deepEqual(refusing.fixture().responses, []);

  const recorder = createRpcRecorder(replay(v1Fixture.responses).fetchImpl, v1Fixture.address);
  await new RpcEventSource(options({ address: v1Fixture.address, fetchImpl: recorder.fetchImpl })).refresh();
  const recorded = recorder.fixture().responses.filter(entry => entry.method === "getTransaction");
  assert.ok(recorded.every(entry => (entry.params[1] as Record<string, unknown>).maxSupportedTransactionVersion === 1));
  assert.deepEqual(recorded.map(entry => {
    const result = entry.body.result as Record<string, unknown> | undefined;
    return result === undefined ? "no result" : result.version;
  }), ["no result", 1, 0]);
}

function readFixture(name: string): typeof fixture {
  return JSON.parse(readFileSync(new URL("../../test/fixtures/" + name, import.meta.url), "utf8")) as typeof fixture;
}

function replay(responses: typeof fixture["responses"]): { fetchImpl: FetchLike; done(): number } {
  let cursor = 0;
  return {
    fetchImpl: async (_url, init) => {
      const expected = responses[cursor++]!;
      assert.deepEqual(JSON.parse(init.body), { jsonrpc: "2.0", id: 1, method: expected.method, params: expected.params });
      return { ok: true, status: expected.status, text: async () => JSON.stringify(expected.body) };
    },
    done: () => cursor,
  };
}
