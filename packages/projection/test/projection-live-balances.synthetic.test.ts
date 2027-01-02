import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import type { FetchLike } from "@bark/rpc";
import { concatBytes, decodeBase58, encodeBase58, PublicKey, SPL_TOKEN_PROGRAM, TOKEN_2022_PROGRAM } from "@bark/solana";
import {
  LiveBalanceFeed, readBalanceRpc, type LiveBalanceFeedOptions, type LiveBalanceSnapshot, type LiveBalanceView,
  type TokenBalance, type TradingWarning,
} from "../src/index.js";
import { isPublicAddress } from "../src/projection-live-balances.js";

/*
 * Synthetic and offline. `Chain` is a small in-memory cluster. It answers the four reads as a node
 * does: a context slot, minContextSlot, dataSlice with the uncut `space`, and 0 lamports for a wallet
 * that does not exist. Account bytes follow the documented SPL Token and Token-2022 layouts.
 */

const NOW = Date.parse("2026-12-29T12:00:00.000Z");
const LOCAL = { BARK_RPC_URL: "http://127.0.0.1:8899" };
const DEVNET = { BARK_RPC_URL: "https://api.devnet.solana.com" };
const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const TESTNET_GENESIS = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";
const CLOCK = "SysvarC1ock11111111111111111111111111111111";
const SYSVAR_OWNER = "Sysvar1111111111111111111111111111111111111";
const SYSTEM = "11111111111111111111111111111111";
const SPL = SPL_TOKEN_PROGRAM.toBase58();
const T22 = TOKEN_2022_PROGRAM.toBase58();
const U64_MAX = (1n << 64n) - 1n;

const bytes32 = (fill: number, second = fill): Uint8Array => { const out = new Uint8Array(32).fill(fill); out[1] = second; return out; };
const at = (fill: number, second = fill): string => new PublicKey(bytes32(fill, second)).toBase58();
const LOCAL_GENESIS = at(200), OTHER_GENESIS = at(201);
const ALICE = at(1), BOB = at(2);

function le(value: bigint, width: number): Uint8Array {
  return Uint8Array.from({ length: width }, (_, index) => Number((value >> BigInt(8 * index)) & 0xffn));
}
const option = (key: Uint8Array | null): Uint8Array => concatBytes(le(key === null ? 0n : 1n, 4), key ?? new Uint8Array(32));
const entry = (type: number, value: Uint8Array): Uint8Array => concatBytes(le(BigInt(type), 2), le(BigInt(value.length), 2), value);

function mintBytes(decimals: number, extensions: Uint8Array[] = []): Uint8Array {
  const base = concatBytes(option(bytes32(90)), le(U64_MAX, 8), Uint8Array.of(decimals, 1), option(null));
  return extensions.length === 0 ? base : concatBytes(base, new Uint8Array(83), Uint8Array.of(1), ...extensions);
}
function tokenBytes(mint: string, owner: string, amount: bigint, options: { state?: number; extensions?: Uint8Array[]; type?: number } = {}): Uint8Array {
  const base = concatBytes(new PublicKey(mint).toBytes(), new PublicKey(owner).toBytes(), le(amount, 8), option(null),
    Uint8Array.of(options.state ?? 1), new Uint8Array(12), new Uint8Array(8), option(null));
  assert.equal(base.length, 165);
  return options.extensions === undefined ? base : concatBytes(base, Uint8Array.of(options.type ?? 2), ...options.extensions);
}
const feeEntry = (older: [bigint, bigint, bigint], newer: [bigint, bigint, bigint], authority: Uint8Array | null = bytes32(91)): Uint8Array =>
  entry(1, concatBytes(authority ?? new Uint8Array(32), new Uint8Array(32), le(0n, 8),
    ...[older, newer].map(([epoch, maximum, bps]) => concatBytes(le(epoch, 8), le(maximum, 8), le(bps, 2)))));

interface Stored { owner: string; lamports: bigint; data: Uint8Array }
interface Request { method: string; params: unknown[] }
/** Answers one request; `next` gives the chain's own result. A `Reply` replaces the whole HTTP answer. */
type Hook = (request: Request, next: () => unknown) => unknown;
class Reply { constructor(readonly status: number, readonly text: string) {} }
class RpcFault { constructor(readonly code: number) {} }

const toJson = (value: unknown): string => JSON.stringify(value, (_key, part: unknown) =>
  typeof part === "bigint" ? (JSON as unknown as { rawJSON(text: string): unknown }).rawJSON(String(part)) : part);

class Chain {
  slot = 1_000;
  epoch = 700n;
  bankMs = NOW - 15_000;
  genesis: unknown = LOCAL_GENESIS;
  readonly accounts = new Map<string, Stored>();
  readonly requests: Request[] = [];
  readonly hooks: Partial<Record<string, Hook>> = {};

  put(address: string, owner: string, data: Uint8Array = new Uint8Array(0), lamports = 2_039_280n): this {
    this.accounts.set(address, { owner, lamports, data });
    return this;
  }
  token(address: string, program: string, data: Uint8Array): this { return this.put(address, program, data); }
  sent(method: string): Request[] { return this.requests.filter(request => request.method === method); }

  image(address: string, slot = this.slot): unknown {
    const stored = address === CLOCK
      ? { owner: SYSVAR_OWNER, lamports: 1n, data: concatBytes(le(BigInt(slot), 8), le(0n, 8), le(this.epoch, 8), le(this.epoch + 1n, 8),
        le(BigInt(Math.floor(this.bankMs / 1000)), 8)) }
      : this.accounts.get(address);
    if (stored === undefined) return null;
    // u64::MAX for rentEpoch is what a real node sends; it is not an exact JavaScript number.
    return { owner: stored.owner, lamports: stored.lamports, executable: false, rentEpoch: U64_MAX, space: stored.data.length,
      data: [Buffer.from(stored.data.subarray(0, 4_096)).toString("base64"), "base64"] };
  }
  bank(addresses: string[], slot = this.slot): unknown {
    return { context: { slot, apiVersion: "synthetic" }, value: addresses.map(address => this.image(address, slot)) };
  }
  answer({ method, params }: Request): unknown {
    const config = params.at(-1) as { minContextSlot?: number } | undefined;
    if ((config?.minContextSlot ?? 0) > this.slot) return new RpcFault(-32_016);
    const context = { slot: this.slot };
    if (method === "getGenesisHash") return this.genesis;
    if (method === "getBalance") return { context, value: this.accounts.get(params[0] as string)?.lamports ?? 0 };
    if (method === "getMultipleAccounts") return this.bank(params[0] as string[]);
    assert.equal(method, "getTokenAccountsByOwner");
    const { programId } = params[1] as { programId: string };
    const viewed = Buffer.from(new PublicKey(params[0] as string).toBytes());
    return { context, value: [...this.accounts].filter(([, stored]) => stored.owner === programId
      && Buffer.from(stored.data.subarray(32, 64)).equals(viewed)).map(([pubkey]) => ({ pubkey, account: this.image(pubkey) })) };
  }
  readonly fetchImpl: FetchLike = async (_url, init) => {
    const { id, method, params } = JSON.parse(init.body) as Request & { id: number };
    const request = { method, params };
    this.requests.push(request);
    const next = (): unknown => this.answer(request);
    const result = await (this.hooks[method]?.(request, next) ?? next());
    if (result instanceof Reply) return { ok: result.status === 200, status: result.status, text: async () => result.text };
    const body = result instanceof RpcFault ? { error: { code: result.code, message: "synthetic fault" } } : { result };
    return { ok: true, status: 200, text: async () => toJson({ jsonrpc: "2.0", id, ...body }) };
  };
}

function feedOn(chain: Chain, options: LiveBalanceFeedOptions = {}): LiveBalanceFeed {
  return new LiveBalanceFeed({ env: LOCAL, fetchImpl: chain.fetchImpl, now: () => NOW, minIntervalMs: 0, backoffMs: 0, maxAttempts: 1, ...options });
}
function snapshotOf(view: LiveBalanceView): LiveBalanceSnapshot {
  assert.ok(view.status === "live" || view.status === "stale", "no snapshot: " + inspect(view, { depth: 4 }));
  return view.snapshot;
}
async function load(chain: Chain, options: LiveBalanceFeedOptions = {}, address = ALICE): Promise<LiveBalanceSnapshot> {
  const feed = feedOn(chain, options);
  feed.view(address);
  await feed.refresh();
  return snapshotOf(feed.read());
}
type ObservedToken = Extract<TokenBalance, { status: "observed" }>;
function held(snapshot: LiveBalanceSnapshot, account: string): ObservedToken {
  const row = snapshot.tokens.find(token => token.account === account);
  assert.ok(row?.status === "observed", "not observed: " + inspect(row));
  return row;
}
const codes = (row: ObservedToken): TradingWarning["code"][] => row.warnings.map(warning => warning.code);
/** Let every settled promise run its continuations. */
const turn = (): Promise<void> => new Promise(resolve => { setImmediate(resolve); });
function gate(): { opened: Promise<void>; open(): void } {
  let open = (): void => {};
  const opened = new Promise<void>(resolve => { open = resolve; });
  return { opened, open };
}

/** Alice holds SOL, a classic token and a Token-2022 token. */
function wallet(): Chain {
  return new Chain().put(ALICE, SYSTEM, new Uint8Array(0), 1_500_000_001n)
    .put(at(10), SPL, mintBytes(6)).token(at(20), SPL, tokenBytes(at(10), ALICE, U64_MAX))
    .put(at(11), T22, mintBytes(9, [entry(18, new Uint8Array(64))]))
    .token(at(21), T22, tokenBytes(at(11), ALICE, 7n, { extensions: [entry(7, new Uint8Array(0))] }));
}

test("a wallet's SOL, SPL and Token-2022 balances come from one bank with exact units", async () => {
  const chain = wallet();
  chain.token(at(22), SPL, tokenBytes(at(10), BOB, 5n));
  const snapshot = await load(chain);
  assert.deepEqual(snapshot, {
    synthetic: false, source: "rpc", address: ALICE, chain: "solana-localnet", genesisHash: LOCAL_GENESIS, commitment: "finalized",
    observedAt: "2026-12-29T12:00:00.000Z", bankTime: "2026-12-29T11:59:45.000Z", slots: { from: 1_000, to: 1_000 },
    coherent: true, coverage: "complete", gaps: [],
    sol: { status: "observed", lamports: 1_500_000_001n, decimals: 9, slot: 1_000 },
    tokens: [
      { account: at(20), program: "spl-token", slot: 1_000, status: "observed", mint: at(10), amount: U64_MAX, frozen: false,
        mintFacts: { status: "observed", decimals: 6, slot: 1_000, extensions: [] }, warnings: [] },
      { account: at(21), program: "token-2022", slot: 1_000, status: "observed", mint: at(11), amount: 7n, frozen: false,
        mintFacts: { status: "observed", decimals: 9, slot: 1_000, extensions: ["MetadataPointer"] }, warnings: [] },
    ],
  });
  const slice = { encoding: "base64", dataSlice: { offset: 0, length: 4_096 } };
  const first = { commitment: "finalized" };
  assert.deepEqual(chain.requests, [
    { method: "getGenesisHash", params: [] },
    { method: "getBalance", params: [ALICE, first] },
    { method: "getTokenAccountsByOwner", params: [ALICE, { programId: SPL }, { ...first, ...slice }] },
    { method: "getTokenAccountsByOwner", params: [ALICE, { programId: T22 }, { ...first, ...slice }] },
    { method: "getMultipleAccounts", params: [[ALICE, CLOCK, at(20), at(21), at(10), at(11)], { ...first, minContextSlot: 1_000, ...slice }] },
  ]);
});

test("the published snapshot is frozen all the way down and shared between reads", async () => {
  const chain = wallet();
  const feed = feedOn(chain);
  feed.view(ALICE);
  await feed.refresh();
  const snapshot = snapshotOf(feed.read());
  assert.equal(snapshotOf(feed.read()), snapshot);
  for (const part of [snapshot, snapshot.sol, snapshot.tokens, snapshot.tokens[0]!, held(snapshot, at(20)).mintFacts, held(snapshot, at(20)).warnings, snapshot.gaps]) {
    assert.ok(Object.isFrozen(part));
  }
});

test("importing, constructing, viewing and reading send nothing; only refresh does", async () => {
  const chain = wallet();
  const feed = feedOn(chain);
  assert.deepEqual(feed.read(), { status: "idle", address: null });
  await feed.refresh();
  feed.view(ALICE);
  assert.deepEqual(feed.read(), { status: "loading", address: ALICE });
  assert.equal(chain.requests.length, 0);
});

test("a wrong cluster is refused before the address leaves the machine", async () => {
  const opened = { ...LOCAL, BARK_RPC_URL: "https://devnet.provider.example/?api-key=synthetic", BARK_RPC_ALLOW_MAINNET: "1" };
  const cases: [string, Record<string, string>, unknown, string][] = [
    ["mainnet behind loopback", LOCAL, MAINNET_GENESIS, "wrong-cluster"],
    ["testnet behind loopback", LOCAL, TESTNET_GENESIS, "wrong-cluster"],
    ["a local genesis on the devnet host", DEVNET, LOCAL_GENESIS, "wrong-cluster"],
    ["mainnet on the devnet host", DEVNET, MAINNET_GENESIS, "wrong-cluster"],
    ["mainnet behind an opted-in provider", opened, MAINNET_GENESIS, "wrong-cluster"],
    ["a local genesis behind an opted-in provider", opened, LOCAL_GENESIS, "wrong-cluster"],
    ["no hash", LOCAL, null, "invalid-response"],
    ["a short hash", LOCAL, "abc", "invalid-response"],
    ["a hash with characters outside base58", LOCAL, "0".repeat(44), "invalid-response"],
    ["a very long hash", LOCAL, "1".repeat(100_000), "invalid-response"],
  ];
  for (const [name, env, genesis, reason] of cases) {
    const chain = wallet();
    chain.genesis = genesis;
    const feed = feedOn(chain, { env, maxAttempts: 2 });
    feed.view(ALICE);
    await feed.refresh();
    assert.deepEqual(feed.read(), { status: "unavailable", address: ALICE,
      failure: { scope: "cluster", method: "getGenesisHash", reason, error: null, accounts: null } }, name);
    assert.deepEqual(new Set(chain.requests.map(request => request.method)), new Set(["getGenesisHash"]), name);
    assert.equal(chain.requests.length, reason === "wrong-cluster" ? 1 : 2, name + ": a wrong cluster is final");
  }
});

test("devnet is admitted by its genesis hash on its own host, a tunnel and a provider", async () => {
  for (const env of [DEVNET, LOCAL, { BARK_RPC_URL: "https://devnet.provider.example/", BARK_RPC_ALLOW_MAINNET: "1" }]) {
    const chain = wallet();
    chain.genesis = DEVNET_GENESIS;
    const snapshot = await load(chain, { env });
    assert.equal(snapshot.chain, "solana-devnet");
    assert.equal(snapshot.genesisHash, DEVNET_GENESIS);
  }
});

test("a mainnet endpoint, an unknown host and bad settings are refused at construction", () => {
  const chain = new Chain();
  const mainnet = { BARK_RPC_URL: "https://api.mainnet-beta.solana.com" };
  assert.throws(() => feedOn(chain, { env: mainnet }), /not allowed/);
  assert.throws(() => feedOn(chain, { env: { ...mainnet, BARK_RPC_ALLOW_MAINNET: "1" } }), /devnet or localnet only/);
  assert.throws(() => feedOn(chain, { env: { BARK_RPC_URL: "https://provider.example" } }), /not allowed/);
  assert.throws(() => feedOn(chain, { env: {} }), /BARK_RPC_URL is required/);
  assert.throws(() => feedOn(chain, { commitment: "confirmed" }), /BARK_RPC_ALLOW_CONFIRMED/);
  for (const bad of [{ maxTokenAccounts: 0 }, { maxTokenAccounts: 1_001 }, { maxAttempts: 6 }, { minIntervalMs: -1 }, { timeoutMs: 0 },
    { maxResponseBytes: 1.5 }, { staleAfterMs: Number.NaN }, { maxBankLagMs: 0 }, { backoffMs: 9, maxBackoffMs: 8 }]) {
    assert.throws(() => feedOn(chain, bad), RangeError, inspect(bad));
  }
  assert.equal(chain.requests.length, 0);
});

test("confirmed commitment needs the opt-in and goes with every balance read", async () => {
  const chain = wallet();
  const snapshot = await load(chain, { env: { ...LOCAL, BARK_RPC_ALLOW_CONFIRMED: "1" }, commitment: "confirmed" });
  assert.equal(snapshot.commitment, "confirmed");
  const reads = chain.requests.slice(1);
  assert.equal(reads.length, 4);
  for (const { params } of reads) assert.equal((params.at(-1) as { commitment: string }).commitment, "confirmed");
});

test("the balance port refuses every method outside its four reads before the transport", async () => {
  let calls = 0;
  const fetchImpl: FetchLike = async () => { calls++; throw new Error("unexpected I/O"); };
  const options = { url: LOCAL.BARK_RPC_URL, fetchImpl, id: 1, maxBytes: 1_024, signal: new AbortController().signal };
  for (const method of ["sendTransaction", "simulateTransaction", "requestAirdrop", "getProgramAccounts", "getbalance", "getBalance ", "__proto__", "includes"]) {
    await assert.rejects(readBalanceRpc(options, method, []), /RPC method not allowed/);
  }
  assert.equal(calls, 0);
  const chain = new Chain();
  let redirect: unknown;
  const spy: FetchLike = (url, init) => { redirect = init.redirect; return chain.fetchImpl(url, init); };
  assert.equal(await readBalanceRpc({ ...options, fetchImpl: spy }, "getGenesisHash", []), LOCAL_GENESIS);
  assert.equal(redirect, "error");
});

test("a wallet that does not exist is missing, and an empty token account is an observed zero", async () => {
  const chain = new Chain().put(at(10), SPL, mintBytes(6)).token(at(20), SPL, tokenBytes(at(10), ALICE, 0n));
  const snapshot = await load(chain);
  assert.deepEqual(snapshot.sol, { status: "missing", slot: 1_000 });
  assert.equal(held(snapshot, at(20)).amount, 0n);
  assert.equal(snapshot.coverage, "complete");
  const nothing = await load(new Chain());
  assert.deepEqual([nothing.sol.status, nothing.tokens, nothing.coverage, nothing.coherent], ["missing", [], "complete", true]);
});

test("a token account that closed, changed owner or changed mint after the list is not a zero", async () => {
  const chain = wallet();
  chain.token(at(22), SPL, tokenBytes(at(10), ALICE, 9n)).token(at(23), SPL, tokenBytes(at(10), ALICE, 9n)).token(at(24), SPL, tokenBytes(at(10), ALICE, 9n));
  chain.hooks.getMultipleAccounts = (_request, next) => {
    chain.slot = 1_001;
    chain.accounts.delete(at(20));
    chain.put(at(22), SYSTEM);
    chain.token(at(23), SPL, tokenBytes(at(10), BOB, 9n)).token(at(24), SPL, tokenBytes(at(12), ALICE, 3n));
    return next();
  };
  const snapshot = await load(chain);
  const reference = { program: "spl-token", slot: 1_001, status: "missing" };
  assert.deepEqual(snapshot.tokens.filter(token => token.status === "missing"), [
    { account: at(20), ...reference, reason: "closed" }, { account: at(22), ...reference, reason: "closed" },
    { account: at(23), ...reference, reason: "reassigned" },
  ]);
  const changed = held(snapshot, at(24));
  assert.deepEqual([changed.mint, changed.amount, changed.mintFacts], [at(12), 3n, { status: "unavailable", reason: "not-read" }]);
  assert.deepEqual(snapshot.slots, { from: 1_001, to: 1_001 });
});

test("lamports above the exact range of a JavaScript number keep their last unit", async () => {
  const lamports = 500_000_000_000_000_001n;
  const chain = new Chain().put(ALICE, SYSTEM, new Uint8Array(0), lamports);
  assert.deepEqual((await load(chain)).sol, { status: "observed", lamports, decimals: 9, slot: 1_000 });
  for (const text of ["500000000000000001.5", "5e17", "18446744073709551616", "-1", "1.5", "null", "\"7\""]) {
    chain.hooks.getBalance = () => new Reply(200, `{"jsonrpc":"2.0","id":2,"result":{"context":{"slot":1000},"value":${text}}}`);
    chain.hooks.getMultipleAccounts = () => new RpcFault(-32_603);
    const { sol, gaps } = await load(chain);
    assert.deepEqual(sol, { status: "unavailable", reason: "not-read" }, text);
    assert.deepEqual([gaps[0]?.scope, gaps[0]?.reason], ["sol", "invalid-response"], text);
  }
});

test("a frozen account is reported on classic and Token-2022 balances", async () => {
  const chain = wallet();
  chain.token(at(20), SPL, tokenBytes(at(10), ALICE, 4n, { state: 2 })).token(at(21), T22, tokenBytes(at(11), ALICE, 5n, { state: 2 }));
  const snapshot = await load(chain);
  for (const account of [at(20), at(21)]) {
    assert.equal(held(snapshot, account).frozen, true);
    assert.deepEqual(held(snapshot, account).warnings, [{ code: "account-frozen", effect: "blocked" }]);
  }
});

test("each Token-2022 transfer restriction becomes its own trading warning", async () => {
  const off = Uint8Array.of(0), on = Uint8Array.of(1), none = new Uint8Array(32);
  const cases: { name: string; mint?: Uint8Array[]; account?: Uint8Array[]; expected: TradingWarning[] }[] = [
    { name: "non-transferable", mint: [entry(9, new Uint8Array(0))], expected: [{ code: "non-transferable", effect: "blocked" }] },
    { name: "CPI guard on", account: [entry(11, on)], expected: [{ code: "cpi-guard", effect: "blocked" }] },
    { name: "CPI guard off", account: [entry(11, off)], expected: [] },
    { name: "memo required", account: [entry(8, on)], expected: [{ code: "memo-required", effect: "restricted" }] },
    { name: "memo not required", account: [entry(8, off)], expected: [] },
    { name: "accounts start frozen", mint: [entry(6, Uint8Array.of(2))], expected: [{ code: "new-accounts-frozen", effect: "restricted" }] },
    { name: "accounts start usable", mint: [entry(6, on)], expected: [] },
    { name: "hook with a program", mint: [entry(14, concatBytes(none, bytes32(60)))],
      expected: [{ code: "transfer-hook", effect: "restricted", program: at(60) }] },
    { name: "hook that can be set", mint: [entry(14, concatBytes(bytes32(61), none))],
      expected: [{ code: "transfer-hook", effect: "restricted", program: null }] },
    { name: "hook that nobody can set", mint: [entry(14, concatBytes(none, none))], expected: [] },
    { name: "permanent delegate", mint: [entry(12, bytes32(62))], expected: [{ code: "permanent-delegate", effect: "restricted", delegate: at(62) }] },
    { name: "permanent delegate given up", mint: [entry(12, none)], expected: [] },
    { name: "paused now", mint: [entry(26, concatBytes(bytes32(63), on))], expected: [{ code: "pausable", effect: "blocked" }] },
    // Every byte but zero reads as true, and without an authority nobody can ever resume the mint.
    { name: "paused for good", mint: [entry(26, concatBytes(none, Uint8Array.of(2)))], expected: [{ code: "pausable", effect: "blocked" }] },
    { name: "not paused, but it can be", mint: [entry(26, concatBytes(bytes32(63), off))], expected: [{ code: "pausable", effect: "restricted" }] },
    { name: "not paused, and nobody can pause it", mint: [entry(26, concatBytes(none, off))], expected: [] },
    { name: "a pause setting without its flag", mint: [entry(26, bytes32(63))], expected: [{ code: "pausable", effect: "unknown" }] },
    { name: "a longer pause setting", mint: [entry(26, new Uint8Array(34))], expected: [{ code: "pausable", effect: "unknown" }] },
    { name: "newer mint extension", mint: [entry(900, on)], expected: [{ code: "extension-unrecognised", effect: "unknown", types: [900] }] },
    { name: "newer account extension", account: [entry(901, on)], expected: [{ code: "extension-unrecognised", effect: "unknown", types: [901] }] },
  ];
  const chain = new Chain();
  for (const [index, { mint, account }] of cases.entries()) {
    chain.put(at(100, index), T22, mintBytes(2, mint)).token(at(101, index), T22, tokenBytes(at(100, index), ALICE, 1n, { extensions: account ?? [] }));
  }
  const snapshot = await load(chain);
  assert.equal(snapshot.tokens.length, cases.length);
  for (const [index, { name, expected }] of cases.entries()) assert.deepEqual(held(snapshot, at(101, index)).warnings, expected, name);
  const newer = held(snapshot, at(101, cases.findIndex(({ name }) => name === "newer mint extension")));
  assert.deepEqual(newer.mintFacts.status === "observed" && newer.mintFacts.extensions, ["unrecognised-900"]);
});

test("the transfer fee is the one the bank's own epoch charges", async () => {
  const older: [bigint, bigint, bigint] = [600n, 5n, 100n], newer: [bigint, bigint, bigint] = [701n, U64_MAX, 250n];
  const read = async (extension: Uint8Array, epoch: bigint) => {
    const chain = new Chain().put(at(11), T22, mintBytes(9, [extension])).token(at(21), T22, tokenBytes(at(11), ALICE, 1n));
    chain.epoch = epoch;
    return held(await load(chain), at(21)).warnings;
  };
  const warning = { code: "transfer-fee", effect: "restricted" };
  const before = { basisPoints: 100, maximumFee: 5n }, after = { basisPoints: 250, maximumFee: U64_MAX }, free = { basisPoints: 0, maximumFee: 0n };
  assert.deepEqual(await read(feeEntry(older, newer), 700n), [{ ...warning, current: before, scheduled: { ...after, epoch: 701n }, changeable: true }]);
  assert.deepEqual(await read(feeEntry(older, newer), 701n), [{ ...warning, current: after, scheduled: null, changeable: true }]);
  assert.deepEqual(await read(feeEntry(older, [701n, 5n, 100n], null), 700n), [{ ...warning, current: before, scheduled: null, changeable: false }]);
  // No fee now: still a warning while one is scheduled or can be set, and none once it is fixed at zero.
  assert.deepEqual(await read(feeEntry([600n, 0n, 0n], newer, null), 700n), [{ ...warning, current: free, scheduled: { ...after, epoch: 701n }, changeable: false }]);
  assert.deepEqual(await read(feeEntry([600n, 0n, 0n], [600n, 0n, 0n]), 700n), [{ ...warning, current: free, scheduled: null, changeable: true }]);
  assert.deepEqual(await read(feeEntry([600n, 0n, 0n], [600n, 0n, 0n], null), 700n), []);
  assert.deepEqual(await read(feeEntry([600n, 0n, 50n], [600n, 0n, 50n], null), 700n), [], "a cap of zero never charges");
});

test("a mint that cannot be read leaves its amount exact, its decimals unknown and a warning", async () => {
  const chain = wallet();
  const huge = concatBytes(mintBytes(3, [entry(19, new Uint8Array(5_000))]));
  chain.put(at(30), T22, huge).put(at(31), T22, new Uint8Array(82)).put(at(32), SPL, mintBytes(6)).put(at(33), T22, mintBytes(6));
  const mints = [at(30), at(31), at(32), at(34)];
  for (const [index, mint] of mints.entries()) chain.token(at(40, index), T22, tokenBytes(mint, ALICE, 11n));
  // A classic token whose mint belongs to the other program, or is longer than a classic mint can be.
  chain.token(at(41), SPL, tokenBytes(at(33), ALICE, 12n));
  chain.put(at(35), SPL, mintBytes(6, [entry(18, new Uint8Array(64))])).token(at(42), SPL, tokenBytes(at(35), ALICE, 13n));
  const snapshot = await load(chain);
  assert.deepEqual(mints.map((_, index) => held(snapshot, at(40, index)).mintFacts), [
    { status: "unavailable", reason: "too-large" }, { status: "unavailable", reason: "unreadable" },
    { status: "unavailable", reason: "unreadable" }, { status: "unavailable", reason: "missing" },
  ]);
  for (const index of mints.keys()) {
    assert.equal(held(snapshot, at(40, index)).amount, 11n);
    assert.deepEqual(held(snapshot, at(40, index)).warnings, [{ code: "restrictions-unknown", effect: "unknown" }]);
  }
  for (const [account, amount] of [[at(41), 12n], [at(42), 13n]] as const) {
    const row = held(snapshot, account);
    assert.deepEqual([row.amount, row.mintFacts, row.warnings], [amount, { status: "unavailable", reason: "unreadable" }, []]);
  }
  // The other balances are not affected by the bad mints.
  assert.equal(held(snapshot, at(20)).mintFacts.status, "observed");
  assert.equal(snapshot.coverage, "complete");
});

test("token account bytes that are not an initialized account are unreadable, never a balance", async () => {
  const good = tokenBytes(at(11), ALICE, 5n);
  const patched = (offset: number, value: number, data = good): Uint8Array => { const copy = Uint8Array.from(data); copy[offset] = value; return copy; };
  const longer = (extensions: Uint8Array[], type = 2): Uint8Array => tokenBytes(at(11), ALICE, 5n, { extensions, type });
  const cases: [string, string, Uint8Array][] = [
    ["not initialized", T22, patched(108, 0)], ["an unknown state", T22, patched(108, 3)], ["a bad delegate tag", T22, patched(72, 2)],
    ["a bad native tag", T22, patched(110, 1)], ["a bad close authority tag", T22, patched(129, 7)],
    ["a mint's account type", T22, longer([], 1)], ["a multisig's length", T22, concatBytes(longer([]), new Uint8Array(355 - 166))],
    ["a mint extension", T22, longer([entry(9, new Uint8Array(0))])], ["a repeated extension", T22, longer([entry(7, new Uint8Array(0)), entry(7, new Uint8Array(0))])],
    ["an entry past the end", T22, longer([concatBytes(le(7n, 2), le(9n, 2))])], ["an entry without a length", T22, longer([Uint8Array.of(7, 0, 1)])],
    ["a guard of two bytes", T22, longer([entry(11, new Uint8Array(2))])], ["an account longer than the slice", T22, longer([entry(901, new Uint8Array(5_000))])],
    // The slice ends exactly where the first entry does, so only the size shows that a CPI guard follows.
    ["an account cut between two entries", T22, longer([entry(901, new Uint8Array(4_096 - 166 - 4)), entry(11, Uint8Array.of(1))])],
    ["a long classic account", SPL, longer([])],
  ];
  const chain = new Chain().put(at(11), T22, mintBytes(9));
  for (const [index, [, program, data]] of cases.entries()) chain.token(at(50, index), program, data);
  const snapshot = await load(chain);
  for (const [index, [name, program]] of cases.entries()) {
    assert.deepEqual(snapshot.tokens.find(token => token.account === at(50, index)), { account: at(50, index),
      program: program === SPL ? "spl-token" : "token-2022", slot: 1_000, status: "unreadable", reason: "layout" }, name);
  }
});

test("one failed token list is a gap, not an empty wallet, and the rest is still published", async () => {
  const chain = wallet();
  chain.hooks.getTokenAccountsByOwner = ({ params }, next) => (params[1] as { programId: string }).programId === T22 ? new Reply(429, "slow down") : next();
  const snapshot = await load(chain, { env: { BARK_RPC_URL: "http://127.0.0.1:8899/?api-key=synthetic-value" } });
  assert.equal(snapshot.coverage, "partial");
  assert.equal(snapshot.coherent, true);
  assert.deepEqual(snapshot.tokens.map(token => token.account), [at(20)]);
  assert.deepEqual(snapshot.gaps, [{ scope: "token-2022", method: "getTokenAccountsByOwner", reason: "read-failed",
    error: { code: 429, status: 429, host: "127.0.0.1:8899" }, accounts: null }]);
  assert.doesNotMatch(inspect(snapshot, { depth: 9 }), /synthetic-value|slow down/);
});

test("a failed getBalance alone hides nothing, because the bank read has the wallet itself", async () => {
  const chain = wallet();
  chain.hooks.getBalance = () => new Reply(500, "");
  const snapshot = await load(chain);
  assert.deepEqual([snapshot.sol, snapshot.coverage], [{ status: "observed", lamports: 1_500_000_001n, decimals: 9, slot: 1_000 }, "complete"]);
});

test("without the bank read the first replies stand in, and what they cannot show stays unknown", async () => {
  const chain = wallet();
  chain.token(at(21), T22, tokenBytes(at(11), ALICE, 7n, { state: 2 }));
  chain.hooks.getMultipleAccounts = () => new Reply(503, "");
  const snapshot = await load(chain);
  assert.deepEqual(snapshot.sol, { status: "observed", lamports: 1_500_000_001n, decimals: 9, slot: 1_000 });
  assert.equal(snapshot.bankTime, null);
  assert.equal(snapshot.coverage, "partial");
  assert.deepEqual(snapshot.gaps, [{ scope: "bank", method: "getMultipleAccounts", reason: "read-failed",
    error: { code: 503, status: 503, host: "127.0.0.1:8899" }, accounts: 6 }]);
  const classic = held(snapshot, at(20)), extended = held(snapshot, at(21));
  assert.deepEqual([classic.amount, classic.mintFacts, classic.warnings], [U64_MAX, { status: "unavailable", reason: "not-read" }, []]);
  assert.deepEqual([extended.amount, codes(extended)], [7n, ["account-frozen", "restrictions-unknown"]]);
  // getBalance says 0 for an empty wallet and for one that does not exist: that is not an observed zero.
  chain.accounts.delete(ALICE);
  assert.deepEqual((await load(chain)).sol, { status: "unavailable", reason: "zero-unconfirmed" });
});

test("two answers for one slot that disagree are inconsistent; otherwise the newer slot wins", async () => {
  const chain = wallet();
  const quick = { slot: 1_000 };
  chain.hooks.getBalance = () => ({ context: quick, value: 5 });
  chain.hooks.getTokenAccountsByOwner = (_request, next) => {
    const list = next() as { context: { slot: number } };
    return { ...list, context: quick };
  };
  chain.hooks.getMultipleAccounts = (_request, next) => { chain.token(at(20), SPL, tokenBytes(at(10), ALICE, 1n)); return next(); };
  const conflicting = await load(chain);
  assert.deepEqual(conflicting.sol, { status: "unavailable", reason: "inconsistent" });
  assert.deepEqual(conflicting.tokens[0], { account: at(20), program: "spl-token", slot: 1_000, status: "unreadable", reason: "inconsistent" });
  assert.equal(held(conflicting, at(21)).amount, 7n);

  chain.token(at(20), SPL, tokenBytes(at(10), ALICE, 2n));
  quick.slot = 999;
  const newer = await load(chain);
  assert.deepEqual(newer.sol, { status: "observed", lamports: 1_500_000_001n, decimals: 9, slot: 1_000 });
  assert.equal(held(newer, at(20)).amount, 1n);
  assert.deepEqual(newer.slots, { from: 1_000, to: 1_000 });
});

test("switching the address drops the old balances at once and discards every late reply", async () => {
  for (const held of ["getGenesisHash", "getBalance", "getTokenAccountsByOwner", "getMultipleAccounts"]) {
    const chain = wallet();
    chain.put(BOB, SYSTEM, new Uint8Array(0), 42n);
    const feed = feedOn(chain), late = gate(), asked = gate();
    // This transport ignores its abort signal and answers only after the switch happened.
    chain.hooks[held] = async (_request, next) => { asked.open(); await late.opened; return next(); };
    const seen: string[] = [];
    feed.subscribe(view => { seen.push(view.status + " " + view.address); });
    feed.view(ALICE);
    const first = feed.refresh();
    await asked.opened;
    delete chain.hooks[held];
    feed.view(BOB);
    assert.deepEqual(feed.read(), { status: "loading", address: BOB }, held);
    await first;
    const sent = chain.requests.length;
    late.open();
    await turn();
    assert.equal(chain.requests.length, sent, held + ": the cancelled round asks for nothing more");
    assert.deepEqual(feed.read(), { status: "loading", address: BOB }, held);
    await feed.refresh();
    const snapshot = snapshotOf(feed.read());
    assert.equal(snapshot.address, BOB, held);
    assert.deepEqual([snapshot.sol.status === "observed" && snapshot.sol.lamports, snapshot.tokens], [42n, []], held);
    assert.deepEqual(seen, ["idle null", "loading " + ALICE, "loading " + BOB, "live " + BOB], held);
  }
});

test("a switch at any step between the last reply and the publication keeps the old balances out", async () => {
  let published = 0;
  for (let steps = 0; steps < 60; steps++) {
    const chain = wallet();
    const feed: LiveBalanceFeed = feedOn(chain, { fetchImpl: async (url, init) => {
      const reply = await chain.fetchImpl(url, init);
      if (JSON.parse(init.body).method === "getMultipleAccounts") void (async () => {
        for (let step = 0; step < steps; step++) await null;
        feed.view(BOB);
      })();
      return reply;
    } });
    feed.subscribe(view => {
      if (view.status !== "live") return;
      published++;
      assert.equal(view.address, view.snapshot.address);
    });
    feed.view(ALICE);
    await feed.refresh();
    await turn();
    assert.deepEqual(feed.read(), { status: "loading", address: BOB }, steps + " steps");
  }
  assert.ok(published > 0 && published < 60, "the steps reach both sides of the publication: " + published);
});

test("going back to an address does not revive its cancelled round", async () => {
  const chain = wallet();
  const feed = feedOn(chain), late = gate(), asked = gate();
  let calls = 0;
  chain.hooks.getBalance = async (_request, next) => {
    if (++calls > 1) return next();
    asked.open();
    await late.opened;
    return { context: { slot: 1_000 }, value: 1 };
  };
  feed.view(ALICE);
  const first = feed.refresh();
  await asked.opened;
  feed.view(BOB);
  feed.view(ALICE);
  const second = feed.refresh();
  assert.notEqual(first, second);
  late.open();
  await Promise.all([first, second]);
  const { sol } = snapshotOf(feed.read());
  assert.equal(sol.status === "observed" && sol.lamports, 1_500_000_001n);
});

test("null clears the wallet; the same address keeps it; a bad address changes nothing", async () => {
  const chain = wallet();
  const feed = feedOn(chain);
  feed.view(ALICE);
  await feed.refresh();
  const snapshot = snapshotOf(feed.read());
  feed.view(ALICE);
  assert.equal(snapshotOf(feed.read()), snapshot);
  for (const bad of ["", "abc", ALICE + "11", " " + ALICE, "0".repeat(32), "1".repeat(100_000), undefined, 7, { toString: () => ALICE }]) {
    assert.throws(() => feed.view(bad as string), /base58 public address/);
  }
  assert.equal(snapshotOf(feed.read()), snapshot);
  feed.view(null);
  assert.deepEqual(feed.read(), { status: "idle", address: null });
  feed.view(ALICE);
  assert.deepEqual(feed.read(), { status: "loading", address: ALICE });
});

test("a failed refresh keeps the last balances as stale until a good one", async () => {
  const chain = wallet();
  const feed = feedOn(chain);
  feed.view(ALICE);
  await feed.refresh();
  const snapshot = snapshotOf(feed.read());
  for (const method of ["getBalance", "getTokenAccountsByOwner", "getMultipleAccounts"]) chain.hooks[method] = () => { throw new Error("offline"); };
  await feed.refresh();
  const failure = { scope: "sol", method: "getBalance", reason: "read-failed", error: { code: 0, status: null, host: "127.0.0.1:8899" }, accounts: null };
  assert.deepEqual(feed.read(), { status: "stale", address: ALICE, snapshot, reasons: ["refresh-failed"], failure });
  for (const method of Object.keys(chain.hooks)) delete chain.hooks[method];
  await feed.refresh();
  assert.equal(feed.read().status, "live");

  const never = feedOn(chain);
  chain.hooks.getGenesisHash = () => new Reply(502, "");
  never.view(ALICE);
  await never.refresh();
  assert.equal(never.read().status, "unavailable");
});

test("age, a clock that went back and a lagging bank make a snapshot stale", async () => {
  const chain = wallet();
  let now = NOW;
  const feed = feedOn(chain, { now: () => now, staleAfterMs: 5_000, maxBankLagMs: 60_000 });
  feed.view(ALICE);
  await feed.refresh();
  const reasons = (): readonly string[] => { const view = feed.read(); return view.status === "stale" ? view.reasons : [view.status]; };
  for (const [offset, expected] of [[0, "live"], [5_000, "live"], [5_001, "expired"], [-1, "expired"], [Number.NaN, "expired"]] as const) {
    now = NOW + offset;
    assert.deepEqual(reasons(), [expected], String(offset));
  }
  now = NOW;
  for (const [lag, expected] of [[60_000, "live"], [61_000, "bank-behind"]] as const) {
    chain.bankMs = NOW - lag;
    await feed.refresh();
    assert.deepEqual(reasons(), [expected], String(lag));
  }
});

test("a refresh never goes back to an older bank", async () => {
  const chain = wallet();
  const feed = feedOn(chain, { maxAttempts: 2 });
  feed.view(ALICE);
  await feed.refresh();
  const snapshot = snapshotOf(feed.read());
  const behind = (view: LiveBalanceView) => view.status === "stale" && [view.snapshot === snapshot, view.failure?.reason, view.failure?.error?.code];
  // An honest node that lags refuses the minimum slot; one that ignores it is caught by its own slot.
  chain.slot = 990;
  await feed.refresh();
  assert.deepEqual(behind(feed.read()), [true, "node-behind", -32_016]);
  for (const method of ["getBalance", "getTokenAccountsByOwner", "getMultipleAccounts"]) {
    chain.hooks[method] = request => chain.answer({ method, params: request.params.map((part, index, all) =>
      index === all.length - 1 ? { ...(part as object), minContextSlot: 0 } : part) });
  }
  await feed.refresh();
  assert.deepEqual(behind(feed.read()), [true, "node-behind", undefined]);
  // Another node answers the second attempt.
  let calls = 0;
  for (const method of Object.keys(chain.hooks)) delete chain.hooks[method];
  chain.hooks.getBalance = (_request, next) => { if (++calls === 1) return next(); chain.slot = 1_010; return next(); };
  await feed.refresh();
  assert.equal(calls, 2);
  assert.equal(snapshotOf(feed.read()).slots.to, 1_010);
});

test("after a failed bank read, an older node cannot replace what the newer first replies showed", async () => {
  const SOL = "getBalance", LISTS = "getTokenAccountsByOwner";
  const cases: [string, (request: Request) => boolean][] = [
    ["all first replies", () => true],
    ["getBalance alone", ({ method }) => method === SOL],
    ["the classic list alone", ({ method, params }) => method === LISTS && (params[1] as { programId: string }).programId === SPL],
    // An empty list has no row to date the snapshot by, but it still says that the tokens are gone.
    ["the empty Token-2022 list alone", ({ method, params }) => method === LISTS && (params[1] as { programId: string }).programId === T22],
  ];
  for (const [name, ahead] of cases) {
    const chain = wallet();
    const feed = feedOn(chain);
    feed.view(ALICE);
    await feed.refresh();
    assert.equal(feed.read().status, "live", name);

    // The Token-2022 account is closed at slot 2000. The node that serves the bank read is not there yet.
    const closed = chain.accounts.get(at(21))!;
    chain.accounts.delete(at(21));
    for (const method of [SOL, LISTS]) {
      chain.hooks[method] = (request, next) => ahead(request) ? { ...(next() as object), context: { slot: 2_000 } } : next();
    }
    await feed.refresh();
    const view = feed.read(), newer = snapshotOf(view);
    assert.deepEqual([view.status, newer.coverage, newer.gaps.map(({ scope, reason }) => [scope, reason])], ["live", "partial", [["bank", "node-behind"]]], name);
    assert.deepEqual(newer.tokens.map(token => token.account), [at(20)], name);

    for (const method of Object.keys(chain.hooks)) delete chain.hooks[method];
    chain.accounts.set(at(21), closed);
    chain.slot = 1_500;
    await feed.refresh();
    const older = feed.read();
    assert.equal(older.status, "stale", name);
    assert.equal(snapshotOf(older), newer, name);
    assert.deepEqual(older.status === "stale" && [older.reasons, older.failure?.reason], [["refresh-failed"], "node-behind"], name);
    assert.equal((chain.sent(SOL).at(-1)!.params[1] as { minContextSlot?: number }).minContextSlot, 2_000, name);

    chain.slot = 2_000;
    await feed.refresh();
    assert.equal(feed.read().status, "live", name);
  }
});

test("a reset local validator starts again, without the balances of the old chain", async () => {
  const chain = wallet();
  const feed = feedOn(chain);
  feed.view(ALICE);
  await feed.refresh();
  chain.genesis = OTHER_GENESIS;
  chain.slot = 3;
  for (const method of ["getBalance", "getTokenAccountsByOwner", "getMultipleAccounts"]) chain.hooks[method] = () => new Reply(500, "");
  await feed.refresh();
  assert.equal(feed.read().status, "unavailable");
  for (const method of Object.keys(chain.hooks)) delete chain.hooks[method];
  await feed.refresh();
  const snapshot = snapshotOf(feed.read());
  assert.deepEqual([snapshot.genesisHash, snapshot.slots], [OTHER_GENESIS, { from: 3, to: 3 }]);
});

test("a wallet that needs several requests is read again until every chunk is from one bank", async () => {
  const chain = new Chain().put(ALICE, SYSTEM, new Uint8Array(0), 1n);
  for (let index = 0; index < 60; index++) chain.put(at(70, index), SPL, mintBytes(0)).token(at(71, index), SPL, tokenBytes(at(70, index), ALICE, BigInt(index)));
  // The second chunk comes from the next slot, as from another node, for the first `apart` tries.
  const run = async (apart: number) => {
    let calls = 0;
    chain.requests.length = 0;
    chain.hooks.getMultipleAccounts = ({ params }) => {
      const pair = Math.floor(calls / 2), second = calls++ % 2;
      return chain.bank(params[0] as string[], 1_000 + 10 * pair + (pair < apart ? second : 0));
    };
    return load(chain);
  };
  const settled = await run(1);
  assert.deepEqual([settled.coherent, settled.slots, settled.coverage], [true, { from: 1_010, to: 1_010 }, "complete"]);
  assert.deepEqual(settled.tokens.map(token => token.status === "observed" && token.amount), Array.from({ length: 60 }, (_, index) => BigInt(index)));
  assert.deepEqual(chain.sent("getMultipleAccounts").map(({ params }) => [(params[0] as string[]).length, (params[1] as { minContextSlot: number }).minContextSlot]),
    [[100, 1_000], [22, 1_000], [100, 1_001], [22, 1_001]]);

  const apart = await run(9);
  assert.equal(chain.sent("getMultipleAccounts").length, 6, "three tries of two chunks, then no more");
  assert.deepEqual([apart.coherent, apart.slots, apart.coverage], [false, { from: 1_020, to: 1_021 }, "complete"]);
});

test("after chunks from two slots, the next round starts from the newer one", async () => {
  const chain = new Chain().put(ALICE, SYSTEM, new Uint8Array(0), 1n);
  for (let index = 0; index < 60; index++) chain.put(at(70, index), SPL, mintBytes(0)).token(at(71, index), SPL, tokenBytes(at(70, index), ALICE, 1n));
  let calls = 0;
  chain.hooks.getMultipleAccounts = ({ params }) => chain.bank(params[0] as string[], 1_000 + 10 * Math.floor(calls / 2) + calls++ % 2);
  const feed = feedOn(chain);
  feed.view(ALICE);
  await feed.refresh();
  const snapshot = snapshotOf(feed.read());
  assert.deepEqual(snapshot.slots, { from: 1_020, to: 1_021 });
  delete chain.hooks.getMultipleAccounts;
  for (const [slot, status] of [[1_020, "stale"], [1_021, "live"]] as const) {
    chain.slot = slot;
    await feed.refresh();
    assert.equal(feed.read().status, status, String(slot));
    assert.equal(snapshotOf(feed.read()) === snapshot, status === "stale", String(slot));
  }
});

test("a lost chunk leaves its mints unread and says how many accounts are missing", async () => {
  const chain = new Chain().put(ALICE, SYSTEM, new Uint8Array(0), 1n);
  for (let index = 0; index < 60; index++) chain.put(at(70, index), SPL, mintBytes(0)).token(at(71, index), SPL, tokenBytes(at(70, index), ALICE, 1n));
  chain.hooks.getMultipleAccounts = ({ params }, next) => (params[0] as string[]).includes(ALICE) ? next() : new Reply(500, "");
  const snapshot = await load(chain);
  assert.deepEqual(snapshot.gaps.map(({ scope, accounts }) => [scope, accounts]), [["bank", 22]]);
  const unread = snapshot.tokens.filter(token => token.status === "observed" && token.mintFacts.status === "unavailable");
  assert.equal(unread.length, 22);
  assert.equal(snapshot.tokens.length, 60);
});

test("with too many token accounts the empty ones are left out first and counted", async () => {
  const chain = new Chain().put(at(10), SPL, mintBytes(6));
  for (let index = 0; index < 8; index++) chain.token(at(71, index), SPL, tokenBytes(at(10), ALICE, index < 5 ? 0n : 1n));
  const snapshot = await load(chain, { maxTokenAccounts: 4 });
  assert.deepEqual(snapshot.tokens.map(token => token.account), [at(71, 0), at(71, 5), at(71, 6), at(71, 7)]);
  assert.equal(snapshot.coverage, "partial");
  assert.deepEqual(snapshot.gaps, [{ scope: "token-accounts", method: "getTokenAccountsByOwner", reason: "too-many-accounts", error: null, accounts: 4 }]);
});

test("malformed list and bank replies are refused as a whole", async () => {
  const chain = wallet();
  const list = (change: (rows: Record<string, any>[]) => unknown): Hook => ({ params }, next) => {
    const reply = next() as { value: Record<string, any>[] };
    return (params[1] as { programId: string }).programId === SPL ? { ...reply, value: change(structuredClone(reply.value)) } : reply;
  };
  const row = (change: (row: Record<string, any>) => void) => list(rows => { change(rows[0]!); return rows; });
  const lists: [string, Hook][] = [
    ["another wallet's account", row(r => { r.account.data[0] = Buffer.from(tokenBytes(at(10), BOB, 1n)).toString("base64"); })],
    ["another program's account", row(r => { r.account.owner = T22; })],
    ["a repeated account", list(rows => [rows[0], rows[0]])],
    ["a bad address", row(r => { r.pubkey = "abc"; })],
    ["base64 with extra characters", row(r => { r.account.data[0] += "\n"; })],
    ["another encoding", row(r => { r.account.data[1] = "base58"; })],
    ["a size that contradicts the data", row(r => { r.account.space = 164; })],
    ["more bytes than asked for", row(r => { r.account.data[0] = Buffer.alloc(4_097).toString("base64"); r.account.space = 4_097; })],
    ["a missing executable flag", row(r => { delete r.account.executable; })],
    ["no list", list(() => null)],
    ["no slot", (_request, next) => ({ value: (next() as { value: unknown }).value })],
    ["a fractional slot", (_request, next) => ({ ...(next() as object), context: { slot: 1_000.5 } })],
  ];
  for (const [name, hook] of lists) {
    chain.hooks.getTokenAccountsByOwner = hook;
    const { gaps, tokens } = await load(chain);
    assert.deepEqual([gaps[0]?.scope, gaps[0]?.reason, tokens.some(token => token.program === "spl-token")], ["spl-token", "invalid-response", false], name);
  }
  delete chain.hooks.getTokenAccountsByOwner;

  const bank = (change: (accounts: any[]) => unknown): Hook => (_request, next) => {
    const reply = next() as { value: unknown[] };
    return { ...reply, value: change([...reply.value]) };
  };
  const swap = (accounts: any[], index: number, account: unknown): unknown[] => accounts.map((old, position) => position === index ? account : old);
  const banks: [string, Hook][] = [
    ["the first account left out", bank(accounts => accounts.slice(1))],
    ["the last account left out", bank(accounts => accounts.slice(0, -1))],
    ["one account too many", bank(accounts => [...accounts, null])],
    ["no Clock", bank(accounts => swap(accounts, 1, null))],
    ["the Clock of another slot", bank(accounts => swap(accounts, 1, chain.image(CLOCK, 999)))],
    ["a Clock with another owner", bank(accounts => swap(accounts, 1, { ...accounts[1], owner: SYSTEM }))],
    ["an account that is not an object", bank(accounts => swap(accounts, 2, "account"))],
  ];
  for (const [name, hook] of banks) {
    chain.hooks.getMultipleAccounts = hook;
    const { gaps, bankTime } = await load(chain);
    assert.deepEqual([gaps[0]?.scope, gaps[0]?.reason, bankTime], ["bank", "invalid-response", null], name);
  }
});

test("a node that omits the account size still cannot pass a cut account as a whole one", async () => {
  const chain = new Chain().put(at(30), T22, mintBytes(3, [entry(19, new Uint8Array(5_000))])).put(at(31), T22, mintBytes(4))
    .token(at(40), T22, tokenBytes(at(30), ALICE, 1n)).token(at(41), T22, tokenBytes(at(31), ALICE, 1n));
  chain.hooks.getMultipleAccounts = (_request, next) => {
    const reply = next() as { value: (Record<string, unknown> | null)[] };
    for (const account of reply.value) delete account?.space;
    return reply;
  };
  const snapshot = await load(chain);
  assert.deepEqual(held(snapshot, at(40)).mintFacts, { status: "unavailable", reason: "too-large" });
  assert.deepEqual(held(snapshot, at(41)).mintFacts, { status: "observed", decimals: 4, slot: 1_000, extensions: [] });
});

test("envelopes that do not name the request are refused", async () => {
  const replies = ["", "[]", "{}", `{"jsonrpc":"2.0","result":"${LOCAL_GENESIS}"}`, `{"id":1,"result":"${LOCAL_GENESIS}"}`,
    `{"jsonrpc":"2.0","id":2,"result":"${LOCAL_GENESIS}"}`, `{"jsonrpc":"2.0","id":1}`,
    `{"jsonrpc":"2.0","id":1,"result":"${LOCAL_GENESIS}","error":{"code":1,"message":"both"}}`, `{"jsonrpc":"2.0","id":1,"error":"text"}`];
  for (const text of replies) {
    const chain = wallet();
    chain.hooks.getGenesisHash = () => new Reply(200, text);
    const feed = feedOn(chain);
    feed.view(ALICE);
    await feed.refresh();
    const view = feed.read();
    assert.equal(view.status === "unavailable" && view.failure.reason, "invalid-response", text);
  }
});

test("a reply over the byte limit is dropped, streamed or not, and is not asked for again", async () => {
  for (const streamed of [true, false]) {
    let pulled = 0, cancelled = false, calls = 0;
    const text = " ".repeat(1_000);
    const fetchImpl: FetchLike = async () => {
      calls++;
      const body = new ReadableStream<Uint8Array>({
        pull(controller) { pulled++; controller.enqueue(new TextEncoder().encode(text)); }, cancel() { cancelled = true; },
      });
      return { ok: true, status: 200, text: async () => text.repeat(5), ...(streamed ? { body } : {}) };
    };
    const feed = feedOn(new Chain(), { fetchImpl, maxResponseBytes: 2_500, maxAttempts: 3 });
    feed.view(ALICE);
    await feed.refresh();
    const view = feed.read();
    assert.equal(view.status === "unavailable" && view.failure.reason, "response-too-large");
    assert.equal(calls, 1);
    assert.equal(cancelled, streamed);
    assert.ok(pulled <= 5, "an endless body is not read to its end");
  }
});

test("the unread body of an HTTP error is cancelled to free its connection", async () => {
  let cancelled = 0;
  const fetchImpl: FetchLike = async () => ({ ok: false, status: 429, text: async () => assert.fail("the text is not needed"),
    body: new ReadableStream<Uint8Array>({ cancel() { cancelled++; } }) });
  const feed = feedOn(new Chain(), { fetchImpl, maxAttempts: 3 });
  feed.view(ALICE);
  await feed.refresh();
  assert.equal(cancelled, 3);
});

test("a streamed reply split inside a character is read whole", async () => {
  const chain = wallet();
  const fetchImpl: FetchLike = async (url, init) => {
    const reply = await chain.fetchImpl(url, init);
    const data = new TextEncoder().encode((await reply.text()).replace(/^\{/, '{"note":"é",'));
    const cut = data.indexOf(0xc3) + 1;
    assert.ok(cut > 0);
    const body = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(data.slice(0, cut)); controller.enqueue(data.slice(cut)); controller.close(); } });
    return { ...reply, body, text: async () => { throw new Error("the stream is there to be used"); } };
  };
  assert.equal((await load(chain, { fetchImpl })).coverage, "complete");
});

test("transient failures are tried again up to the limit and refusals are not", async () => {
  const cases: [string, Hook, number][] = [
    ["HTTP 429", () => new Reply(429, ""), 3], ["HTTP 503", () => new Reply(503, ""), 3], ["an unhealthy node", () => new RpcFault(-32_005), 3],
    ["a dropped connection", () => { throw new Error("socket"); }, 3], ["not JSON", () => new Reply(200, "<html>"), 3],
    ["HTTP 403", () => new Reply(403, ""), 1], ["bad parameters", () => new RpcFault(-32_602), 1], ["a disabled method", () => new RpcFault(-32_601), 1],
    ["a key the node does not index", () => new RpcFault(-32_010), 1],
  ];
  for (const [name, hook, expected] of cases) {
    const chain = wallet();
    chain.hooks.getBalance = hook;
    await load(chain, { maxAttempts: 3 });
    assert.equal(chain.sent("getBalance").length, expected, name);
  }
});

test("retries back off to a ceiling, a silent request times out, and rounds keep their distance", async t => {
  const chain = wallet();
  let now = NOW;
  const waits: number[] = [];
  // Replace the timer: record each wait and end it on the next turn, so nothing here takes real time.
  t.mock.method(globalThis, "setTimeout", ((run: () => void, ms: number) => {
    waits.push(ms);
    return setImmediate(() => { if (ms !== 7_777) run(); });
  }) as unknown as typeof setTimeout);
  t.mock.method(globalThis, "clearTimeout", (timer: NodeJS.Immediate | undefined) => { clearImmediate(timer); });
  const taken = (): number[] => waits.splice(0).filter(ms => ms !== 7_777);

  chain.hooks.getGenesisHash = () => new Reply(503, "");
  const feed = feedOn(chain, { now: () => now, timeoutMs: 7_777, minIntervalMs: 1_000, backoffMs: 100, maxBackoffMs: 250, maxAttempts: 5 });
  feed.view(ALICE);
  await feed.refresh();
  assert.deepEqual(taken(), [100, 200, 250, 250]);

  delete chain.hooks.getGenesisHash;
  now += 400;
  await feed.refresh();
  assert.deepEqual(taken(), [600], "the rest of the interval");
  now += 1_000;
  await feed.refresh();
  assert.deepEqual(taken(), []);
  now -= 3_600_000;
  await feed.refresh();
  assert.deepEqual(taken(), [1_000], "a clock that jumps back cannot hold a round longer");

  chain.hooks.getGenesisHash = () => new Promise(() => {});
  const silent = feedOn(chain, { timeoutMs: 50 });
  silent.view(ALICE);
  await silent.refresh();
  const view = silent.read();
  assert.deepEqual(view.status === "unavailable" && [view.failure.reason, view.failure.error?.status], ["read-failed", null]);
  assert.deepEqual(taken(), [50]);
});

test("a switch ends a retry wait at once", async () => {
  const chain = wallet(), asked = gate();
  chain.hooks.getGenesisHash = () => { asked.open(); return new Reply(503, ""); };
  const feed = feedOn(chain, { maxAttempts: 5, backoffMs: 60_000, maxBackoffMs: 60_000 });
  feed.view(ALICE);
  const round = feed.refresh();
  await asked.opened;
  await turn();
  feed.view(null);
  await round;
  assert.equal(chain.requests.length, 1);
});

test("overlapping refreshes share one round", async () => {
  const chain = wallet();
  const feed = feedOn(chain);
  feed.view(ALICE);
  const first = feed.refresh();
  assert.equal(feed.refresh(), first);
  await first;
  assert.equal(chain.sent("getGenesisHash").length, 1);
  await feed.refresh();
  assert.equal(chain.sent("getGenesisHash").length, 2, "the cluster is verified again in every round");
});

test("subscribers get the present view, then every change, and one that throws does not stop the others", async () => {
  const chain = wallet();
  const feed = feedOn(chain);
  const seen: string[] = [];
  const listener = (view: LiveBalanceView): void => { seen.push(view.status); };
  const broken = (view: LiveBalanceView): void => { if (view.status === "live") throw new Error("subscriber"); };
  feed.subscribe(broken);
  const stop = feed.subscribe(listener);
  assert.throws(() => feed.subscribe(listener), /Invalid balance subscription/);
  feed.view(ALICE);
  await assert.rejects(feed.refresh(), /subscriber failed/);
  assert.equal(feed.read().status, "live", "the balances were published before the error was reported");
  stop();
  stop();
  feed.view(null);
  assert.deepEqual(seen, ["idle", "loading", "live"]);
});

test("a subscriber that switches the wallet does not leave the next one with the old balances", async () => {
  const chain = wallet();
  const feed = feedOn(chain);
  const seen: string[] = [];
  feed.subscribe(view => { if (view.status === "live") feed.view(BOB); });
  feed.subscribe(view => { seen.push(view.status + " " + view.address); });
  feed.view(ALICE);
  await feed.refresh();
  assert.deepEqual(new Set(seen.slice(2)), new Set(["loading " + BOB]));
});

test("a clock that gives no time rejects the refresh and leaves the feed usable", async () => {
  const chain = wallet();
  let now = Number.NaN;
  const feed = feedOn(chain, { now: () => now });
  feed.view(ALICE);
  await assert.rejects(feed.refresh(), RangeError);
  now = NOW;
  await feed.refresh();
  assert.equal(feed.read().status, "live");
});

test("a public address is the base58 form of exactly 32 bytes", () => {
  // The rule before one decode was enough: the text also had to come back from its own bytes.
  const roundTrips = (text: string): boolean => {
    if (text.length > 44) return false;
    try { return new PublicKey(text).toBase58() === text; } catch { return false; }
  };
  const check = (text: string, expected: boolean, label: string): void => {
    assert.equal(isPublicAddress(text), expected, label);
    assert.equal(roundTrips(text), expected, label + ", by the round trip");
  };
  for (let fill = 0; fill < 256; fill += 1) {
    for (const second of [0, 1, 255]) check(at(fill, second), true, "32 bytes of " + fill + " and " + second);
    check(encodeBase58(new Uint8Array(31).fill(fill)), false, "31 bytes of " + fill);
    check(encodeBase58(new Uint8Array(33).fill(fill)), false, "33 bytes of " + fill);
  }
  for (let zeros = 0; zeros <= 32; zeros += 1) check(encodeBase58(new Uint8Array(32).fill(7).fill(0, 0, zeros)), true, zeros + " leading zeros");
  // 2^256 has 44 characters, as many as an address can have. Only the byte count refuses it.
  const over = encodeBase58(Uint8Array.of(1, ...new Uint8Array(32)));
  assert.equal(over.length, 44);
  check(over, false, "2^256 needs 33 bytes");
  for (const length of [0, 1, 31, 33, 44, 45]) check("1".repeat(length), false, length + " ones");
  for (const char of ["0", "O", "I", "l", " ", "\u0000", "\u0131", "\ud83d"]) {
    for (const where of [0, 20, ALICE.length - 1]) check(ALICE.slice(0, where) + char + ALICE.slice(where + 1), false, JSON.stringify(char) + " at " + where);
  }
  const untouched = new Proxy({}, { get() { throw new Error("read"); } });
  for (const value of [undefined, null, 32, 32n, true, Symbol("a"), [ALICE], new String(ALICE), new PublicKey(ALICE), bytes32(1), untouched]) {
    assert.equal(isPublicAddress(value), false);
  }

  // Every conversion on this path allocates one limb array, so the count shows a second conversion.
  const original = globalThis.Uint16Array;
  const limbArrays = (run: () => unknown): number => {
    let count = 0;
    globalThis.Uint16Array = new Proxy(original, { construct(target, args) { count += 1; return Reflect.construct(target, args); } });
    try { run(); } finally { globalThis.Uint16Array = original; }
    return count;
  };
  assert.equal(limbArrays(() => decodeBase58(ALICE)), 1);
  assert.equal(limbArrays(() => assert.ok(isPublicAddress(ALICE))), 1);
});
