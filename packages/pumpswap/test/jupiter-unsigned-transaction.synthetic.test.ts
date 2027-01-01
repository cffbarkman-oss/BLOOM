import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ADDRESS_LOOKUP_TABLE_PROGRAM, ASSOCIATED_TOKEN_PROGRAM, COMPUTE_BUDGET_PROGRAM_ID, encodeBase58, findAssociatedTokenAddress,
  NATIVE_SOL_MINT, PublicKey, SPL_TOKEN_PROGRAM, SYSTEM_PROGRAM,
} from "@bark/solana";
import {
  prepareJupiterUnsignedTransaction, PUMPSWAP_PROGRAM_ID,
  type ApprovedJupiterTrade, type JupiterReadPort, type JupiterSimulatedChanges, type JupiterTransactionBlock,
  type JupiterUnsignedTransactionInput, type JupiterUnsignedTransactionPorts, type JupiterUnsignedTransactionResult,
} from "../src/index.js";

/**
 * End to end through the package entry point, with a synthetic Router, a synthetic devnet node and a simulator of its own.
 *
 * The node decodes the wire bytes with a reader of its own and runs the instructions it finds on a small
 * ledger. A wrongly compiled message therefore moves the wrong balances or none. Its replies have the
 * shape of public devnet. All addresses are made up. Nothing here opens a connection, signs or sends.
 */
const at = (n: number): string => encodeBase58(new Uint8Array(32).fill(n));
const USER = at(1), TOKEN = at(2), USDC = at(3), SOL = NATIVE_SOL_MINT, THIEF = at(4), BARK = at(5), POOL = at(6), POOL_OWNER = at(7);
const TABLE = at(8), SPARE_TABLE = at(9), UNUSED = at(10);
const ROUTER = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4", EVENTS = "D8cy77BBepLMngZx6ZukaTff5hCt1HrWyKk3Hnd9oitf";
const BUDGET = COMPUTE_BUDGET_PROGRAM_ID, VENUE = new PublicKey(PUMPSWAP_PROGRAM_ID).toBase58();
const [SYSTEM, SPL, ATA, TABLES] = [SYSTEM_PROGRAM, SPL_TOKEN_PROGRAM, ASSOCIATED_TOKEN_PROGRAM, ADDRESS_LOOKUP_TABLE_PROGRAM].map(key => key.toBase58()) as [string, string, string, string];
const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG", MAINNET = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const NOW = 1_800_000_000, SLOT = 538_773_800, RENT = 2_039_280n, FEE = 7_030n;
const IN = 1_000_000n, OUT = 5_000_000n, MIN = 4_975_000n, LIMIT = 5_000_000n; // MIN is OUT less 50 bps
const BLOCKHASH = Array.from({ length: 32 }, (_, n) => 200 - n);
const ata = (owner: string, mint: string): string => findAssociatedTokenAddress(new PublicKey(owner), new PublicKey(mint)).address.toBase58();
const vault = (mint: string): string => ata(POOL_OWNER, mint);
const raw = (address: string): Uint8Array => new PublicKey(address).toBytes();
const u64 = (value: bigint): number[] => Array.from({ length: 8 }, (_, n) => Number((value >> BigInt(8 * n)) & 255n));
const readU64 = (data: Uint8Array, offset: number): bigint => Buffer.from(data).readBigUInt64LE(offset);

// ---- The Router ----

interface Meta { pubkey: string; isSigner: boolean; isWritable: boolean }
interface Instruction { programId: string; accounts: Meta[]; data: string }
const meta = (pubkey: string, isWritable = false, isSigner = false): Meta => ({ pubkey, isSigner, isWritable });
const ix = (programId: string, accounts: Meta[], data: number[]): Instruction => ({ programId, accounts, data: Buffer.from(data).toString("base64") });
const open = (mint: string, owner = USER): Instruction =>
  ix(ATA, [meta(USER, true, true), meta(ata(owner, mint), true), meta(owner), meta(mint), meta(SYSTEM), meta(SPL)], [1]);
const close = (to = USER): Instruction => ix(SPL, [meta(ata(USER, SOL), true), meta(to, true), meta(USER, false, true)], [9]);

interface Query { inputMint: string; outputMint: string; amount: string; taker: string; slippageBps?: string; transactionVersion: string }

/** Answers a /build query as documented: RouteV2 with one PumpSwap step, and setup for both accounts. */
function routerBody(query: Query, extra: Meta[] = []) {
  const { inputMint, outputMint, amount, taker } = query;
  const slippageBps = Number(query.slippageBps ?? 50);
  const data = Buffer.alloc(39);
  data.write("bb64facc31c4af14", 0, "hex");
  data.writeBigUInt64LE(BigInt(amount), 8);
  data.writeBigUInt64LE(OUT, 16);
  data.writeUInt16LE(slippageBps, 24);
  data.writeUInt32LE(1, 30);
  data.writeUInt8(99, 34);
  data.writeUInt16LE(10_000, 35);
  data.writeUInt8(1, 38);
  const wrap = [ix(SYSTEM, [meta(taker, true, true), meta(ata(taker, SOL), true)], [2, 0, 0, 0, ...u64(BigInt(amount))]), ix(SPL, [meta(ata(taker, SOL), true)], [17])];
  return {
    inputMint, outputMint, inAmount: amount, outAmount: OUT.toString(), otherAmountThreshold: (OUT * BigInt(10_000 - slippageBps) / 10_000n).toString(),
    swapMode: "ExactIn", slippageBps, transactionVersion: 0,
    computeBudgetInstructions: [ix(BUDGET, [], [2, 0xc0, 0x5c, 0x15, 0]), ix(BUDGET, [], [3, ...u64(5_000n)])],
    setupInstructions: inputMint === SOL ? [open(SOL), ...wrap, open(outputMint)] : [open(outputMint)],
    swapInstruction: ix(ROUTER, [
      meta(taker, false, true), meta(ata(taker, inputMint), true), meta(ata(taker, outputMint), true), meta(inputMint), meta(outputMint),
      meta(SPL), meta(SPL), meta(ROUTER), meta(EVENTS), meta(ROUTER), meta(VENUE), meta(POOL, true), meta(vault(inputMint), true),
      meta(vault(outputMint), true), meta(POOL_OWNER), ...extra,
    ], [...data]),
    cleanupInstruction: inputMint === SOL || outputMint === SOL ? close() : null as Instruction | null,
    otherInstructions: [] as Instruction[], tipInstruction: null,
    addressesByLookupTableAddress: { [TABLE]: [UNUSED, vault(outputMint), POOL_OWNER, POOL], [SPARE_TABLE]: [vault(inputMint), POOL] } as Record<string, string[]> | null,
    blockhashWithMetadata: { blockhash: [...BLOCKHASH], lastValidBlockHeight: 321_000_000, fetchedAt: { secs_since_epoch: NOW, nanos_since_epoch: 5 } },
  };
}
type Body = ReturnType<typeof routerBody>;

// ---- The wire, read back ----

interface Wire {
  signature: Uint8Array; version: number; header: number[]; statics: string[]; blockhash: number[];
  instructions: { program: number; accounts: number[]; data: Uint8Array }[];
  lookups: { table: string; writable: number[]; readonly: number[] }[];
}

/** Written from the wire format. It shares no code with the compiler. */
function readWire(bytes: Uint8Array): Wire {
  let offset = 0;
  const take = (count: number): Uint8Array => {
    assert.ok(offset + count <= bytes.length, "the transaction ends early");
    return bytes.slice(offset, offset += count);
  };
  const byte = (): number => take(1)[0]!;
  const count = (): number => {
    const first = byte();
    if (first < 128) return first;
    const second = byte();
    assert.ok(second > 0 && second < 128, "a canonical length of two bytes");
    return first - 128 + second * 128;
  };
  const list = <T>(read: () => T): T[] => Array.from({ length: count() }, read);
  const address = (): string => encodeBase58(take(32));
  assert.equal(count(), 1, "one signature slot");
  const wire = {
    signature: take(64), version: byte(), header: [...take(3)], statics: list(address), blockhash: [...take(32)],
    instructions: list(() => ({ program: byte(), accounts: list(byte), data: take(count()) })),
    lookups: list(() => ({ table: address(), writable: list(byte), readonly: list(byte) })),
  };
  assert.equal(offset, bytes.length, "nothing follows the message");
  return wire;
}

/** Every account in runtime order, with the access the message grants. */
function accountsOf(wire: Wire, tables: Record<string, string[]>): Meta[] {
  const [signers, readonlySigned, readonlyUnsigned] = wire.header as [number, number, number];
  const loaded = (side: "writable" | "readonly"): Meta[] => wire.lookups.flatMap(lookup => lookup[side].map(index => {
    const pubkey = tables[lookup.table]?.[index];
    assert.ok(pubkey !== undefined, "the live table has the entry");
    return meta(pubkey, side === "writable");
  }));
  return [...wire.statics.map((pubkey, n) => meta(pubkey,
    n < signers ? n < signers - readonlySigned : n < wire.statics.length - readonlyUnsigned, n < signers)), ...loaded("writable"), ...loaded("readonly")];
}

// ---- The node ----

interface Account { lamports: bigint; program: string; token?: { mint: string; owner: string; amount: bigint } }
type Ledger = Map<string, Account>;
const transferTo = (ledger: Ledger, from: string, to: string, lamports: bigint): void => {
  const target = ledger.get(to) ?? { lamports: 0n, program: SYSTEM };
  ledger.set(to, target);
  ledger.get(from)!.lamports -= lamports;
  target.lamports += lamports;
};
const sendTokens = (ledger: Ledger, from: string, to: string, amount: bigint): void => {
  const [source, target] = [ledger.get(from)!.token!, ledger.get(to)!.token!];
  assert.equal(source.mint, target.mint);
  source.amount -= amount;
  target.amount += amount;
  if (source.mint === SOL) transferTo(ledger, from, to, amount);
};
const holding = (mint: string, owner: string, amount: bigint): Account =>
  ({ lamports: RENT + (mint === SOL ? amount : 0n), program: SPL, token: { mint, owner, amount } });

interface Scenario {
  side: "buy" | "sell";
  quoteMint: string;
  trade?: Partial<ApprovedJupiterTrade>;
  input?: Partial<JupiterUnsignedTransactionInput>;
  /** Changes the Router's answer. */
  body?: (body: Body) => unknown;
  extra?: Meta[];
  /** Changes the balances before the trade. */
  before?: (ledger: Ledger) => void;
  status?: number;
  cluster?: string;
  genesis?: unknown;
  /** Changes what the node says about the lookup tables. The list starts as the Router's own. */
  live?: (tables: Record<string, string[]>) => void;
  tables?: (accounts: unknown[]) => unknown;
  /** What the venue pays in the simulation, and to whom. */
  paid?: bigint;
  payee?: string;
  error?: unknown;
  simulate?: JupiterUnsignedTransactionPorts<JupiterSimulatedChanges>["simulate"];
  rpc?: (method: string, signal: AbortSignal) => Promise<unknown> | undefined;
}
type Calls = { router: { path: string; query: Query }[]; rpc: { method: string; params: readonly unknown[] }[]; wires: Wire[] };

function tableAccount(addresses: string[], change: { owner?: string; deactivated?: bigint; cut?: number } = {}) {
  const data = Buffer.from([1, 0, 0, 0, ...u64(change.deactivated ?? (1n << 64n) - 1n), ...u64(1n), 0, 0, ...new Uint8Array(34), ...addresses.flatMap(key => [...raw(key)])]);
  return { data: [data.subarray(0, data.length - (change.cut ?? 0)).toString("base64"), "base64"], executable: false, lamports: 1, owner: change.owner ?? TABLES, rentEpoch: 0 };
}

function accountReply({ lamports, program, token }: Account) {
  const native = token?.mint === SOL ? [1, 0, 0, 0, ...u64(RENT)] : new Array<number>(12).fill(0);
  const data = token === undefined ? [] : [
    ...raw(token.mint), ...raw(token.owner), ...u64(token.amount), ...new Array<number>(36).fill(0), 1, ...native, ...new Array<number>(44).fill(0)];
  return { data: [Buffer.from(data).toString("base64"), "base64"], executable: false, lamports: Number(lamports), owner: program, rentEpoch: 0, space: data.length };
}

function world(): Ledger {
  const ledger: Ledger = new Map([[USER, { lamports: 10_000_000_000n, program: SYSTEM }], [POOL, { lamports: 5_000_000n, program: VENUE }]]);
  for (const mint of [SOL, USDC, TOKEN]) ledger.set(vault(mint), holding(mint, POOL_OWNER, 900_000_000n)).set(ata(THIEF, mint), holding(mint, THIEF, 0n));
  return ledger.set(ata(USER, USDC), holding(USDC, USER, 8_000_000n)).set(ata(USER, TOKEN), holding(TOKEN, USER, 3_000_000n));
}

/** Runs the decoded instructions. Every account they change must be writable in the message. */
function run(wire: Wire, accounts: Meta[], before: Ledger, scenario: Scenario): Ledger {
  const ledger = structuredClone(before);
  ledger.get(accounts[0]!.pubkey)!.lamports -= FEE;
  const rent = (from: string, to: string): void => transferTo(ledger, from, to, RENT);
  for (const { program, accounts: indexes, data } of wire.instructions) {
    assert.ok(program > 0 && program < wire.statics.length, "programs are static keys");
    const named = indexes.map(index => accounts[index]!.pubkey);
    const [a, b, c, d] = named as [string, string, string, string];
    switch (accounts[program]!.pubkey) {
      case BUDGET: break;
      case ATA:
        if (!ledger.has(b)) { rent(a, b); ledger.set(b, { ...ledger.get(b)!, program: SPL, token: { mint: d, owner: c, amount: 0n } }); }
        break;
      case SYSTEM: transferTo(ledger, a, b, readU64(data, 4)); break;
      case SPL:
        if (data[0] === 17) ledger.get(a)!.token!.amount = ledger.get(a)!.lamports - RENT;
        else { transferTo(ledger, a, b, ledger.get(a)!.lamports); ledger.delete(a); }
        break;
      case ROUTER: {
        // SharedAccountsRouteV2 has one more byte and two more accounts in front, then puts the user second.
        const shared = data[0] === 0xd1;
        const [source, destination] = shared ? [c, named[5]!] : [b, c];
        sendTokens(ledger, source, named[shared ? 14 : 12]!, readU64(data, shared ? 9 : 8));
        sendTokens(ledger, named[shared ? 15 : 13]!, scenario.payee ?? destination, scenario.paid ?? readU64(data, shared ? 17 : 16));
        break;
      }
      default: assert.fail("an unknown program ran");
    }
  }
  const shown = (account: Account | undefined): string => account === undefined ? "" : JSON.stringify(accountReply(account));
  for (const [address, account] of [...before, ...ledger]) {
    if (shown(before.get(address)) === shown(ledger.get(address))) continue;
    const entry = accounts.find(({ pubkey }) => pubkey === address);
    assert.ok(entry?.isWritable, "the message may write to " + address + " " + account.program);
  }
  return ledger;
}

function setup(scenario: Scenario) {
  const calls: Calls = { router: [], rpc: [], wires: [] };
  const before = world();
  scenario.before?.(before);
  let listed: Record<string, string[]> = {};
  const router = {
    cluster: (scenario.cluster ?? "devnet") as "devnet",
    async request({ path, query }: { path: string; query: Query }) {
      calls.router.push({ path, query });
      const body = routerBody(query, scenario.extra);
      const answer = scenario.body?.(body) ?? body;
      listed = structuredClone((answer as Body).addressesByLookupTableAddress ?? {});
      scenario.live?.(listed);
      return { status: scenario.status ?? 200, body: answer };
    },
  };
  const answer = (method: string, params: readonly unknown[]): unknown => {
    const context = { slot: SLOT, apiVersion: "4.5.2" };
    if (method === "getGenesisHash") return "genesis" in scenario ? scenario.genesis : DEVNET;
    if (method === "getMultipleAccounts") {
      const [addresses, config] = params as [string[], { encoding: string }];
      assert.equal(config.encoding, "base64");
      if (addresses.every(address => address in listed)) {
        const accounts = addresses.map(address => tableAccount(listed[address]!));
        return { context, value: scenario.tables?.(accounts) ?? accounts };
      }
      return { context, value: addresses.map(address => before.has(address) ? accountReply(before.get(address)!) : null) };
    }
    const [text, config] = params as [string, { sigVerify: boolean; replaceRecentBlockhash: boolean; accounts: { addresses: string[] } }];
    assert.deepEqual([config.sigVerify, config.replaceRecentBlockhash], [false, false], "the bytes run as they are, unsigned");
    const wire = readWire(new Uint8Array(Buffer.from(text, "base64")));
    calls.wires.push(wire);
    const accounts = accountsOf(wire, listed);
    const failed = scenario.error !== undefined;
    const after = failed ? before : run(wire, accounts, before, scenario);
    const rows = (ledger: Ledger) => accounts.flatMap(({ pubkey }, accountIndex) => {
      const token = ledger.get(pubkey)?.token;
      return token === undefined ? [] : [{ accountIndex, mint: token.mint, owner: token.owner, programId: SPL, uiTokenAmount: { amount: token.amount.toString(), decimals: 6 } }];
    });
    const balances = (ledger: Ledger) => accounts.map(({ pubkey }) => Number(ledger.get(pubkey)?.lamports ?? 0n));
    const loaded = accounts.slice(wire.statics.length);
    return {
      context: { ...context, slot: SLOT + 1 },
      value: {
        accounts: failed ? null : config.accounts.addresses.map(address => accountReply(after.get(address) ?? { lamports: 0n, program: SYSTEM })),
        err: scenario.error ?? null, fee: failed ? null : Number(FEE), innerInstructions: null,
        loadedAddresses: { writable: loaded.filter(key => key.isWritable).map(key => key.pubkey), readonly: loaded.filter(key => !key.isWritable).map(key => key.pubkey) },
        logs: wire.instructions.flatMap(({ program }) => ["Program " + accounts[program]!.pubkey + " invoke [1]", "Program " + accounts[program]!.pubkey + " success"]),
        preBalances: balances(before), postBalances: balances(after), preTokenBalances: rows(before), postTokenBalances: rows(after),
        replacementBlockhash: null, returnData: null, unitsConsumed: 90_000,
      },
    };
  };
  const rpc: JupiterReadPort = {
    async request({ method, params }, signal) {
      calls.rpc.push({ method, params: structuredClone(params) });
      return await (scenario.rpc?.(method, signal) ?? JSON.parse(JSON.stringify(answer(method, params))));
    },
  };
  const { side, quoteMint } = scenario;
  const input: JupiterUnsignedTransactionInput = {
    trade: { network: "devnet", side, quoteMint, tokenMint: TOKEN, amount: IN, minOut: MIN, totalLamports: LIMIT, barkFeeBps: 0n, expiresAt: NOW + 60, ...scenario.trade },
    wallet: USER, barkFeeAccounts: [BARK], now: () => NOW, ...scenario.input,
  };
  return { calls, input, ports: { router, rpc, simulate: scenario.simulate ?? simulator } as JupiterUnsignedTransactionPorts<JupiterSimulatedChanges> };
}

// ---- The simulator ----

type Simulate = JupiterUnsignedTransactionPorts<JupiterSimulatedChanges>["simulate"];

/**
 * A small stand-in for `gateTradeSimulation`, which this package cannot import. It asks the same node, treats
 * SOL as one asset and answers with the same codes, so these tests hold for the real gate as well.
 */
const simulator: Simulate = async (input, port) => {
  const { trade, wallet, now } = input;
  const transaction = input.transaction.slice();
  const stop = (reason: string, status: "refused" | "unavailable" = "refused") => ({ ok: false, status, reason }) as const;
  const { signal } = new AbortController();
  const ask: JupiterReadPort["request"] = (call, until) => port.request(call, until).catch(() => null);
  const genesisHash = await ask({ method: "getGenesisHash", params: [] }, signal) as string;
  const config = { encoding: "base64", sigVerify: false, replaceRecentBlockhash: false, commitment: "confirmed", accounts: { encoding: "base64", addresses: [wallet] } };
  const reply = await ask({ method: "simulateTransaction", params: [Buffer.from(transaction).toString("base64"), config] }, signal) as {
    context: { slot: number };
    value: { err: unknown; fee: number; preBalances: number[]; postBalances: number[]; preTokenBalances: Row[]; postTokenBalances: Row[] };
  } | null;
  if (reply === null) return stop("port-failed", "unavailable");
  const { value } = reply;
  if (value.err === "BlockhashNotFound") return stop("simulation-not-run", "unavailable");
  if (value.err !== null) return stop("simulation-failed");
  interface Row { accountIndex: number; mint: string; owner: string; uiTokenAmount: { amount: string } }
  const held = (rows: Row[], balances: number[]) => {
    const own = rows.filter(row => row.owner === wallet);
    const tokens = (mint: string): bigint => own.filter(row => row.mint === mint).reduce((sum, row) => sum + BigInt(row.uiTokenAmount.amount), 0n);
    const lamports = BigInt(balances[0]!) + own.reduce((sum, row) => sum + BigInt(balances[row.accountIndex]!), 0n);
    return { tokens, lamports, rent: lamports - BigInt(balances[0]!) - tokens(SOL) };
  };
  const [was, is] = [held(value.preTokenBalances, value.preBalances), held(value.postTokenBalances, value.postBalances)];
  const [inputMint, outputMint] = trade.side === "buy" ? [trade.quoteMint, trade.tokenMint] : [trade.tokenMint, trade.quoteMint];
  const networkFee = BigInt(value.fee);
  const accountRent = is.rent > was.rent ? is.rent - was.rent : 0n;
  const gain = (mint: string): bigint => mint === SOL ? is.lamports - was.lamports + networkFee : is.tokens(mint) - was.tokens(mint);
  const [spent, received, total] = [-gain(inputMint), gain(outputMint), networkFee + accountRent];
  const gains = (mint: string) => value.postTokenBalances.filter(row => row.owner !== wallet && row.mint === mint).flatMap(row => {
    const earlier = value.preTokenBalances.find(({ accountIndex }) => accountIndex === row.accountIndex)?.uiTokenAmount.amount ?? "0";
    const amount = BigInt(row.uiTokenAmount.amount) - BigInt(earlier);
    return amount > 0n ? [amount] : [];
  });
  if (gains(outputMint).length > 0) return stop("unreviewed-fee");
  if (spent > trade.amount || total > trade.totalLamports) return stop("unapproved-debit");
  if (received < trade.minOut) return stop("insufficient-output");
  const expiresAt = Math.min(trade.expiresAt, NOW + 30);
  return {
    ok: true, network: "devnet", genesisHash, wallet, slot: reply.context.slot, expiresAt,
    changes: { spent, received, costs: { networkFee, accountRent, other: 0n, total }, barkFeeBps: 0n } as JupiterSimulatedChanges,
    release: use => now() >= expiresAt ? { ok: false, reason: "expired" }
      : Buffer.from(use.transaction).equals(transaction) && use.wallet === wallet && use.genesisHash === DEVNET ? { ok: true, transaction: use.transaction }
      : { ok: false, reason: "other-transaction" },
  };
};

// ---- Helpers ----

type Ready = Extract<JupiterUnsignedTransactionResult<JupiterSimulatedChanges>, { ok: true }>;

async function prepares(scenario: Scenario): Promise<{ ready: Ready; calls: Calls; wire: Wire; accounts: Meta[]; body: Body }> {
  const { calls, input, ports } = setup(scenario);
  const ready = await prepareJupiterUnsignedTransaction(input, ports);
  assert.ok(ready.ok, "expected a transaction, got " + (ready.ok ? "one" : ready.reason + ", " + ready.detail));
  const wire = readWire(ready.transaction);
  const body = routerBody(calls.router[0]!.query, scenario.extra);
  const sent = (scenario.body?.(body) ?? body) as Body;
  const listed = structuredClone(sent.addressesByLookupTableAddress ?? {});
  scenario.live?.(listed);
  return { ready, calls, wire, accounts: accountsOf(wire, listed), body: sent };
}

const GAPS = ["clock-unusable", "router-unavailable", "rpc-unavailable", "simulation-unavailable", "timed-out"];
/** Calls to the node, to the Router and for a simulation, by the last step that ran. */
const STEPS = { nothing: [0, 0, 0], genesis: [1, 0, 0], router: [1, 1, 0], tables: [2, 1, 0] } as const;

/** Expects exactly this block, after exactly these calls. A blocked trade never carries a transaction. */
async function stops(scenario: Scenario, reason: JupiterTransactionBlock, detail: string | null, after: keyof typeof STEPS | "simulation", label = ""): Promise<void> {
  const { calls, input, ports } = setup(scenario);
  const result = await prepareJupiterUnsignedTransaction(input, ports);
  assert.deepEqual(result, { ok: false, status: GAPS.includes(reason) ? "unavailable" : "refused", reason, detail }, label);
  assert.ok(Object.isFrozen(result));
  const simulations = calls.rpc.filter(call => call.method === "simulateTransaction").length;
  if (after === "simulation") assert.equal(calls.router.length, 1, label);
  else assert.deepEqual([calls.rpc.length, calls.router.length, simulations], STEPS[after], label);
}

const TRADES: readonly [string, Scenario][] = [
  ["buy with SOL", { side: "buy", quoteMint: SOL }], ["sell for SOL", { side: "sell", quoteMint: SOL }],
  ["buy with USDC", { side: "buy", quoteMint: USDC }], ["sell for USDC", { side: "sell", quoteMint: USDC }],
];
const BUY: Scenario = { side: "buy", quoteMint: USDC };
const flat = (body: Body): Instruction[] => [
  ...body.computeBudgetInstructions, ...body.setupInstructions, body.swapInstruction, ...(body.cleanupInstruction ? [body.cleanupInstruction] : [])];

// ---- What comes back ----

test("an approved buy or sell becomes a simulated, unsigned v0 transaction", async () => {
  for (const [name, scenario] of TRADES) {
    const { ready, calls, wire, accounts, body } = await prepares(scenario);
    assert.deepEqual([wire.signature.length, wire.signature.some(Boolean), wire.version], [64, false, 0x80], name);
    assert.deepEqual([wire.header[0], wire.header[1], wire.statics[0], accounts.filter(key => key.isSigner).length], [1, 0, USER, 1], name);
    assert.deepEqual(wire.blockhash, BLOCKHASH, name);

    // Every instruction of the checked build, in order, with its accounts and bytes.
    assert.deepEqual(wire.instructions.map(({ program, accounts: indexes, data }) => ({
      programId: accounts[program]!.pubkey, accounts: indexes.map(index => accounts[index]!.pubkey), data: Buffer.from(data).toString("base64"),
    })), flat(body).map(({ programId, accounts: metas, data }) => ({ programId, accounts: metas.map(({ pubkey }) => pubkey), data })), name);
    // An account is writable when one instruction writes to it, and never otherwise.
    const wanted = (pubkey: string): boolean => pubkey === USER || flat(body).some(({ accounts: metas }) => metas.some(entry => entry.pubkey === pubkey && entry.isWritable));
    for (const entry of accounts) assert.equal(entry.isWritable, wanted(entry.pubkey), name + " " + entry.pubkey);
    assert.equal(new Set(accounts.map(entry => entry.pubkey)).size, accounts.length, name);

    assert.deepEqual([ready.status, ready.evidence, ready.network, ready.wallet, ready.barkFeeBps, ready.slot, ready.expiresAt],
      ["unsigned", "simulated, not proof", "devnet", USER, 0, SLOT + 1, NOW + 30], name);
    const { spent, received, costs, barkFeeBps } = ready.changes;
    assert.deepEqual({ spent, received, costs, barkFeeBps }, { spent: IN, received: OUT, costs: { networkFee: FEE, accountRent: 0n, other: 0n, total: FEE }, barkFeeBps: 0n }, name);
    assert.deepEqual([ready.build.outAmount, ready.build.otherAmountThreshold, ready.build.blockhashWithMetadata.lastValidBlockHeight],
      [OUT.toString(), MIN.toString(), 321_000_000], name);
    assert.ok([ready, ready.build, ready.changes, ready.changes.costs].every(Object.isFrozen), name);
    assert.deepEqual(calls.wires, [wire], "the simulated bytes are the returned bytes");
    assert.deepEqual(ready.release({ transaction: ready.transaction, wallet: USER, genesisHash: DEVNET }), { ok: true, transaction: ready.transaction }, name);
  }
});

test("the first buy of a token pays its account rent inside the approved costs", async () => {
  const first = (totalLamports: bigint): Scenario => ({ ...BUY, trade: { totalLamports }, before: ledger => { ledger.delete(ata(USER, TOKEN)); } });
  const { ready } = await prepares(first(FEE + RENT));
  assert.equal(ready.changes.costs.total, FEE + RENT);
  await stops(first(FEE + RENT - 1n), "simulation-refused", "unapproved-debit", "simulation");
});

test("a shared route becomes the same trade", async () => {
  const shared = (body: Body): Body => {
    const { accounts: a, data } = body.swapInstruction;
    const accounts = [meta(at(41)), a[0]!, a[1]!, meta(at(42), true), meta(at(43), true), a[2]!, ...a.slice(3, 7), ...a.slice(8)];
    const bytes = [...Buffer.from("d19853937cfed8e901", "hex"), ...Buffer.from(data, "base64").subarray(8)];
    return { ...body, swapInstruction: ix(ROUTER, accounts, bytes) };
  };
  for (const [name, scenario] of TRADES) {
    const { ready } = await prepares({ ...scenario, body: shared });
    assert.deepEqual([ready.changes.spent, ready.changes.received], [IN, OUT], name);
  }
});

// ---- What the Router may answer ----

test("the Router request names version 0 and only the approved terms", async () => {
  const query = { inputMint: USDC, outputMint: TOKEN, amount: IN.toString(), taker: USER, transactionVersion: "0" };
  const { calls } = await prepares(BUY);
  assert.deepEqual(calls.router, [{ path: "/swap/v2/build", query }]);
  const tighter = await prepares({ ...BUY, side: "sell", input: { slippageBps: 0 } });
  assert.deepEqual(tighter.calls.router[0]!.query, { ...query, inputMint: TOKEN, outputMint: USDC, slippageBps: "0" });
});

test("a response with another version, fee or quote is refused before any simulation", async () => {
  const zero = { amount: "0", feeBps: 0 };
  const changes: [string, object][] = [
    ["version 1", { transactionVersion: 1 }], ["legacy", { transactionVersion: "legacy" }], ["version as text", { transactionVersion: "0" }],
    ["no version", { transactionVersion: undefined }], ["fee rate", { platformFeeBps: 1 }], ["fee amount", { platformFee: { ...zero, amount: "1" } }],
    ["fee account", { feeAccount: BARK }], ["tip", { tipInstruction: open(TOKEN) }], ["other output", { outputMint: USDC }],
    ["other input amount", { inAmount: (IN + 1n).toString() }], ["other slippage", { slippageBps: 51 }], ["signed", { signatures: ["synthetic"] }],
  ];
  for (const [name, change] of changes) await stops({ ...BUY, body: body => ({ ...body, ...change }) }, "router-refused", "invalid-response", "router", name);
  await prepares({ ...BUY, body: body => ({ ...body, platformFee: zero, platformFeeBps: 0 }) as unknown as Body });
  // The fee inside the swap instruction counts too, whatever the response says beside it.
  for (const offset of [26, 28]) {
    await stops({ ...BUY, body: body => {
      const data = Buffer.from(body.swapInstruction.data, "base64");
      data[offset] = 1;
      return { ...body, swapInstruction: { ...body.swapInstruction, data: data.toString("base64") } };
    } }, "router-refused", "invalid-swap", "router", "fee at byte " + offset);
  }
});

test("a Router that fails is unavailable, not refused", async () => {
  for (const status of [400, 429, 503]) await stops({ ...BUY, status }, "router-unavailable", "http-error", "router");
  const { input, ports } = setup(BUY);
  const router = { cluster: "devnet" as const, request: () => Promise.reject(new Error(USER)) };
  assert.deepEqual(await prepareJupiterUnsignedTransaction(input, { ...ports, router }),
    { ok: false, status: "unavailable", reason: "router-unavailable", detail: "transport-error" });
});

test("altered recipients are refused", async () => {
  const swapTo = (index: number, pubkey: string) => (body: Body): Body => {
    const accounts = body.swapInstruction.accounts.map((entry, n) => n === index ? { ...entry, pubkey } : entry);
    return { ...body, swapInstruction: { ...body.swapInstruction, accounts } };
  };
  await stops({ ...BUY, body: swapTo(2, ata(THIEF, TOKEN)) }, "router-refused", "invalid-swap", "router", "output account");
  await stops({ ...BUY, body: swapTo(7, ata(THIEF, TOKEN)) }, "router-refused", "invalid-swap", "router", "destination override");
  await stops({ ...BUY, body: body => ({ ...body, setupInstructions: [open(TOKEN, THIEF)] }) }, "router-refused", "unexpected-instruction", "router", "setup");
  await stops({ side: "sell", quoteMint: SOL, body: body => ({ ...body, cleanupInstruction: close(THIEF) }) }, "router-refused", "unexpected-instruction", "router", "cleanup");
  // The instructions look right, but the venue pays someone else when it runs.
  const aside: Scenario = { ...BUY, extra: [meta(ata(THIEF, TOKEN), true)], payee: ata(THIEF, TOKEN) };
  await stops(aside, "simulation-refused", "unreviewed-fee", "simulation", "paid aside");
});

test("Bark takes no fee and no Bark account takes part", async () => {
  await stops({ ...BUY, trade: { barkFeeBps: 1n as 0n } }, "bark-fee", null, "nothing");
  await stops({ ...BUY, trade: { barkFeeBps: 0 as unknown as 0n } }, "bark-fee", null, "nothing");
  await stops({ ...BUY, extra: [meta(BARK)] }, "router-refused", "bark-fee-account", "router");
  await stops({ ...BUY, body: body => ({ ...body, addressesByLookupTableAddress: { [TABLE]: [BARK] } }) }, "router-refused", "bark-fee-account", "router");
});

test("the minimum the program enforces must reach the approved one", async () => {
  await prepares({ ...BUY, trade: { minOut: MIN } });
  await stops({ ...BUY, trade: { minOut: MIN + 1n } }, "minimum-below-approved", null, "router");
  // A higher minimum beside the instruction changes nothing on chain.
  const boast = (body: Body): Body => ({ ...body, otherAmountThreshold: OUT.toString() });
  await stops({ ...BUY, trade: { minOut: MIN + 1n }, body: boast }, "minimum-below-approved", null, "router");
  // Less slippage than the user approved leaves room for the price.
  await prepares({ ...BUY, trade: { minOut: MIN + 1n }, input: { slippageBps: 49 } });
  // The Router's own minimum still has to hold in the simulation.
  await prepares({ ...BUY, body: boast });
  await stops({ ...BUY, body: boast, paid: OUT - 1n }, "simulation-refused", "insufficient-output", "simulation");
});

// ---- Lookup tables ----

test("lookup tables hold what the instructions use, and programs stay static", async () => {
  const { wire } = await prepares(BUY);
  assert.deepEqual(wire.lookups, [{ table: TABLE, writable: [3, 1], readonly: [2] }, { table: SPARE_TABLE, writable: [0], readonly: [] }]);
  // The first table also lists programs and the payer. The second one repeats the first, so it is left out.
  const everything = [ROUTER, USER, VENUE, SPL, vault(USDC), vault(TOKEN), POOL, POOL_OWNER, EVENTS];
  const packed = await prepares({ ...BUY, body: body => ({ ...body, addressesByLookupTableAddress: { [TABLE]: everything, [SPARE_TABLE]: [POOL, POOL_OWNER] } }) });
  // The ATA program only runs, so it stays static. Two more are used as plain accounts only.
  assert.deepEqual(packed.wire.lookups, [{ table: TABLE, writable: [6, 4, 5], readonly: [3, 8, 2, 7] }]);
  assert.ok(packed.wire.statics.includes(ROUTER) && packed.wire.statics[0] === USER);
  for (const none of [null, {}]) {
    const bare = await prepares({ ...BUY, body: body => ({ ...body, addressesByLookupTableAddress: none }) });
    // The second call is the simulator's first one, so no table was read.
    assert.deepEqual([bare.wire.lookups, bare.calls.rpc[1]!.method], [[], "getGenesisHash"]);
  }
});

test("lookup tables are read in one call before the simulation", async () => {
  const { calls } = await prepares(BUY);
  const read = { method: "getMultipleAccounts", params: [[TABLE, SPARE_TABLE], { encoding: "base64", commitment: "confirmed" }] };
  assert.deepEqual(calls.rpc.slice(0, 3), [{ method: "getGenesisHash", params: [] }, read, { method: "getGenesisHash", params: [] }]);
});

test("a table that grew since the Router read it still serves the confirmed part", async () => {
  // The new entry would be a second position for the pool. Only the confirmed list counts.
  const { wire } = await prepares({ ...BUY, live: tables => { tables[TABLE]!.push(at(50), POOL); } });
  assert.deepEqual(wire.lookups[0], { table: TABLE, writable: [3, 1], readonly: [2] });
});

test("unresolved and unexpected lookup tables are refused", async () => {
  const swapped = (tables: Record<string, string[]>): void => { [tables[TABLE]![1], tables[TABLE]![3]] = [tables[TABLE]![3]!, tables[TABLE]![1]!]; };
  await stops({ ...BUY, tables: ([, spare]) => [null, spare] }, "lookup-table-unresolved", TABLE, "tables", "no such table");
  await stops({ ...BUY, tables: ([first]) => [first, null] }, "lookup-table-unresolved", SPARE_TABLE, "tables", "second table missing");
  const live: [string, (tables: Record<string, string[]>) => void][] = [
    ["another address", tables => { tables[TABLE]![1] = ata(THIEF, TOKEN); }], ["two addresses swapped", swapped],
    ["an unused address differs", tables => { tables[TABLE]![0] = THIEF; }], ["a shorter table", tables => { tables[TABLE]!.pop(); }],
  ];
  for (const [name, change] of live) await stops({ ...BUY, live: change }, "lookup-table-unexpected", TABLE, "tables", name);
  const first = [UNUSED, vault(TOKEN), POOL_OWNER, POOL];
  const accounts: [string, unknown][] = [
    ["another owner", tableAccount(first, { owner: SYSTEM })], ["deactivated", tableAccount(first, { deactivated: BigInt(SLOT) })],
    ["cut data", tableAccount(first, { cut: 1 })], ["not an account", "synthetic"], ["no data", { ...tableAccount(first), data: [] }],
  ];
  for (const [name, account] of accounts) await stops({ ...BUY, tables: ([, spare]) => [account, spare] }, "lookup-table-unexpected", TABLE, "tables", name);
  const many = Object.fromEntries(Array.from({ length: 33 }, (_, n) => [at(100 + n), [at(50)]]));
  await stops({ ...BUY, body: body => ({ ...body, addressesByLookupTableAddress: many }) }, "lookup-table-unexpected", null, "router", "33 tables");
});

test("a table reply that is incomplete is unavailable", async () => {
  for (const value of [[], [tableAccount([])], {}, 1]) await stops({ ...BUY, tables: () => value }, "rpc-unavailable", null, "tables");
  for (const reply of [null, {}, "synthetic"]) {
    await stops({ ...BUY, rpc: method => method === "getMultipleAccounts" ? Promise.resolve(reply) : undefined }, "rpc-unavailable", null, "tables");
  }
  await stops({ ...BUY, rpc: method => method === "getMultipleAccounts" ? Promise.reject(new Error(USER)) : undefined }, "rpc-unavailable", null, "tables");
});

test("a message past the size or account limit is refused", async () => {
  const pools = (count: number): string[] => Array.from({ length: count }, (_, n) => encodeBase58(new Uint8Array(32).fill(77).fill(n, 31)));
  const many = (count: number, tabled: boolean): Scenario => ({
    ...BUY, extra: pools(count).map(pubkey => meta(pubkey)),
    body: body => tabled ? { ...body, addressesByLookupTableAddress: { ...body.addressesByLookupTableAddress, [at(60)]: pools(count) } } : body,
  });
  await stops(many(24, false), "unsupported-message", "too-large", "tables");
  const { wire, accounts } = await prepares(many(24, true));
  assert.equal(wire.lookups[2]!.readonly.length, 24);
  // 128 accounts fit, 129 do not.
  const room = 128 - (accounts.length - 24);
  assert.equal((await prepares(many(room, true))).accounts.length, 128);
  await stops(many(room + 1, true), "unsupported-message", "too-many-accounts", "tables");
});

test("lengths of 128 and more take two bytes", async () => {
  for (const count of [127, 128, 130]) {
    const { wire } = await prepares({ ...BUY, extra: Array.from({ length: count - 15 }, () => meta(POOL)) });
    assert.equal(wire.instructions[3]!.accounts.length, count);
  }
});

test("the largest transaction is exactly 1,232 bytes", async () => {
  const bare = (body: Body): Body => ({ ...body, addressesByLookupTableAddress: null });
  const base = (await prepares({ ...BUY, body: bare })).ready.transaction.length;
  // A new account adds its address and one position. A repeated one adds the position only.
  const sized = (size: number): Scenario => {
    const news = Math.floor((size - base) / 33);
    return { ...BUY, body: bare, extra: [
      ...Array.from({ length: news }, (_, n) => meta(at(70 + n))), ...Array.from({ length: size - base - news * 33 }, () => meta(POOL))] };
  };
  assert.equal((await prepares(sized(1232))).ready.transaction.length, 1232);
  await stops(sized(1233), "unsupported-message", "too-large", "router");
});

// ---- The simulation ----

test("one unit less than the minimum is refused, and the exact minimum passes", async () => {
  for (const [name, scenario] of TRADES) {
    assert.equal((await prepares({ ...scenario, paid: MIN })).ready.changes.received, MIN, name);
    await stops({ ...scenario, paid: MIN - 1n }, "simulation-refused", "insufficient-output", "simulation", name);
  }
});

test("a failed simulation is refused and a missing one is unavailable", async () => {
  await stops({ ...BUY, error: { InstructionError: [3, { Custom: 6001 }] } }, "simulation-refused", "simulation-failed", "simulation");
  await stops({ ...BUY, error: "BlockhashNotFound" }, "simulation-unavailable", "simulation-not-run", "simulation");
  const broken: [string, () => unknown][] = [
    ["rejects", () => Promise.reject(new Error(USER))], ["throws", () => { throw new Error(USER); }], ["nothing", () => Promise.resolve(undefined)],
    ["no result", () => Promise.resolve({ ok: true })],
  ];
  for (const [name, simulate] of broken) await stops({ ...BUY, simulate: simulate as Simulate }, "simulation-unavailable", null, "simulation", name);
  await stops({ ...BUY, rpc: method => method === "simulateTransaction" ? Promise.reject(new Error("synthetic")) : undefined }, "simulation-unavailable", "port-failed", "simulation");
});

test("a simulator that claims success is checked against the approved trade", async () => {
  type Passed = Extract<Awaited<ReturnType<Simulate>>, { ok: true }>;
  const claims = (change: (passed: Passed) => object): Scenario => ({ ...BUY, simulate: async (input, port) => {
    const passed = await simulator(input, port);
    assert.ok(passed.ok);
    return { ...passed, ...change(passed) } as Passed;
  } });
  const changed = (change: object): Scenario => claims(({ changes }) => ({ changes: { ...changes, ...change } }));
  await prepares(claims(() => ({})));
  const cases: [string, Scenario, JupiterTransactionBlock, string | null][] = [
    ["low output", changed({ received: MIN - 1n }), "simulation-refused", "insufficient-output"],
    ["overspent", changed({ spent: IN + 1n }), "simulation-refused", "unapproved-debit"],
    ["nothing spent", changed({ spent: 0n }), "simulation-refused", "unapproved-debit"],
    ["costs", changed({ costs: { total: LIMIT + 1n } }), "simulation-refused", "unapproved-debit"],
    ["Bark fee", changed({ barkFeeBps: 1n }), "bark-fee", null], ["no Bark fee", changed({ barkFeeBps: undefined }), "bark-fee", null],
    ["output as text", changed({ received: OUT.toString() }), "simulation-unavailable", "partial-reply"],
    ["output as number", changed({ received: Number(OUT) }), "simulation-unavailable", "partial-reply"],
    ["no output", changed({ received: undefined }), "simulation-unavailable", "partial-reply"],
    ["no cost", changed({ costs: {} }), "simulation-unavailable", "partial-reply"],
    ["another wallet", claims(() => ({ wallet: THIEF })), "simulation-unavailable", "partial-reply"],
    ["no slot", claims(() => ({ slot: undefined })), "simulation-unavailable", "partial-reply"],
    ["no expiry", claims(() => ({ expiresAt: Number.NaN })), "simulation-unavailable", "partial-reply"],
    ["mainnet", claims(() => ({ genesisHash: MAINNET })), "wrong-network", null], ["another label", claims(() => ({ network: "mainnet-beta" })), "wrong-network", null],
    ["another transaction", claims(() => ({ release: () => ({ ok: true, transaction: new Uint8Array(300) }) })), "simulation-refused", "other-transaction"],
    ["no longer valid", claims(() => ({ release: () => ({ ok: false, reason: "expired" }) })), "simulation-refused", "expired"],
    ["no release", claims(() => ({ release: undefined })), "simulation-unavailable", null],
  ];
  for (const [name, scenario, reason, detail] of cases) await stops(scenario, reason, detail, "simulation", name);
  const late = await prepares(claims(() => ({ expiresAt: NOW + 9_000 })));
  assert.equal(late.ready.expiresAt, NOW + 60, "a result never outlives the approval");
});

test("the simulator gets the approved terms and cannot change the result", async () => {
  const venueFees = [{ account: at(30), mint: TOKEN, maxAmount: 7n }], inputPoolAccounts = [vault(USDC)];
  const seen: Parameters<Simulate>[0][] = [];
  const { ready } = await prepares({ ...BUY, input: { venueFees, inputPoolAccounts }, simulate: async (input, port) => {
    const passed = await simulator(input, port);
    seen.push({ ...input, transaction: input.transaction.slice() });
    input.transaction.fill(0);
    return passed;
  } });
  const { transaction, now, ...terms } = seen[0]!;
  assert.equal(now(), NOW);
  assert.deepEqual(terms, {
    trade: { network: "devnet", side: "buy", quoteMint: USDC, tokenMint: TOKEN, amount: IN, minOut: MIN, totalLamports: LIMIT, barkFeeBps: 0n, expiresAt: NOW + 60 },
    wallet: USER, barkFeeAccounts: [BARK], venueFees, inputPoolAccounts, venuePrograms: [ROUTER],
  });
  assert.deepEqual(ready.transaction, transaction);
  assert.equal(readWire(ready.transaction).statics[0], USER);
  // Bytes that change later are no longer the simulated ones.
  ready.transaction[70]! ^= 1;
  assert.deepEqual(ready.release({ transaction: ready.transaction, wallet: USER, genesisHash: DEVNET }), { ok: false, reason: "other-transaction" });
});

// ---- Network, time and input ----

test("only devnet qualifies, and the Router is not asked before that is known", async () => {
  for (const genesis of [MAINNET, null, undefined, [DEVNET]]) {
    await stops({ ...BUY, rpc: method => method === "getGenesisHash" ? Promise.resolve(genesis) : undefined }, "wrong-network", null, "genesis", String(genesis));
  }
  await stops({ ...BUY, rpc: () => Promise.reject(new Error("synthetic")) }, "rpc-unavailable", null, "genesis");
  for (const cluster of ["localnet", "mainnet-beta", ""]) await stops({ ...BUY, cluster }, "wrong-network", null, "nothing", cluster);
  for (const network of ["mainnet", "localnet", undefined]) await stops({ ...BUY, trade: { network: network as "devnet" } }, "wrong-network", null, "nothing");
});

test("an expired approval and an unusable clock stop before any call", async () => {
  await stops({ ...BUY, trade: { expiresAt: NOW } }, "expired", null, "nothing");
  await prepares({ ...BUY, trade: { expiresAt: NOW + 1 } });
  for (const time of [Number.NaN, -1, 1.5, "1", undefined]) await stops({ ...BUY, input: { now: () => time as number } }, "clock-unusable", null, "nothing");
  await stops({ ...BUY, input: { now: () => { throw new Error("synthetic"); } } }, "clock-unusable", null, "nothing");
  // The approval ends while the simulation runs.
  let reads = 0;
  await stops({ ...BUY, input: { now: () => reads++ === 0 ? NOW : NOW + 60 } }, "simulation-refused", "expired", "simulation");
});

test("malformed trades and settings never reach a port", async () => {
  const trades: Record<string, unknown[]> = {
    side: ["swap", undefined], quoteMint: [TOKEN, "bad", raw(USDC), undefined], tokenMint: [USDC + " ", null],
    amount: [0n, -1n, 1n << 64n, 1, "1", undefined], minOut: [0n, -1n, 1n << 64n, 1], totalLamports: [-1n, 1n << 64n, 5, undefined],
    expiresAt: [Number.NaN, 1.5, "1", undefined],
  };
  for (const [field, values] of Object.entries(trades)) {
    for (const value of values) await stops({ ...BUY, trade: { [field]: value } }, "invalid-request", null, "nothing", field + " " + String(value));
  }
  const settings: Record<string, unknown[]> = {
    wallet: ["bad", "", undefined], slippageBps: [-1, 10_001, 1.5, "50", null], barkFeeAccounts: [[], undefined, [BARK, "bad"], BARK, new Proxy([BARK], {})],
    venueFees: [() => 1], trade: [null, undefined],
  };
  for (const [field, values] of Object.entries(settings)) {
    for (const value of values) await stops({ ...BUY, input: { [field]: value } }, "invalid-request", null, "nothing", field);
  }
  for (const input of [null, undefined, {}]) {
    const result = await prepareJupiterUnsignedTransaction(input as unknown as JupiterUnsignedTransactionInput, setup(BUY).ports);
    assert.deepEqual(result, { ok: false, status: "refused", reason: "invalid-request", detail: null });
  }
});

test("each field is read once, and later changes have no effect", async () => {
  const { input, ports, calls } = setup(BUY);
  const reads: string[] = [];
  const once = <T extends object>(target: T): T => Object.defineProperties({}, Object.fromEntries(Object.entries(target).map(([name, value]) =>
    [name, { enumerable: true, get: () => { reads.push(name); return value; } }]))) as T;
  const barkFeeAccounts = [BARK];
  const trade = { ...input.trade };
  const pending = prepareJupiterUnsignedTransaction(once({ ...input, barkFeeAccounts, trade: once(trade) }), ports);
  barkFeeAccounts[0] = THIEF;
  trade.minOut = 1n;
  const result = await pending;
  assert.ok(result.ok);
  assert.deepEqual([...reads].sort(), ["amount", "barkFeeAccounts", "barkFeeBps", "expiresAt", "minOut", "network", "now", "quoteMint", "side", "tokenMint", "totalLamports", "trade", "wallet"]);
  assert.equal(calls.router[0]!.query.amount, IN.toString());
});

test("a port that never answers ends at the deadline", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const silent of ["getGenesisHash", "getMultipleAccounts", "simulate"]) {
    let reached = (_signal?: AbortSignal): void => {};
    const waiting = new Promise<AbortSignal | undefined>(resolve => { reached = resolve; });
    const hang = (signal?: AbortSignal): Promise<never> => { reached(signal); return new Promise(() => {}); };
    const { input, ports } = setup({
      ...BUY, rpc: (method, signal) => method === silent ? hang(signal) : undefined, ...(silent === "simulate" ? { simulate: () => hang() } : {}),
    });
    const pending = prepareJupiterUnsignedTransaction(input, ports);
    let settled = false;
    void pending.then(() => { settled = true; });
    const signal = await waiting;
    t.mock.timers.tick(14_999);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual([settled, signal?.aborted ?? false], [false, false], silent);
    t.mock.timers.tick(1);
    assert.deepEqual(await pending, { ok: false, status: "unavailable", reason: "timed-out", detail: null }, silent);
    assert.equal(signal?.aborted ?? true, true, "the port is told to stop");
  }
});

test("a deadline that passes during the Router call is reported as a timeout", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { calls, input, ports } = setup({
    ...BUY, body: body => { t.mock.timers.tick(1_200); return body; },
    rpc: method => { if (method === "getGenesisHash") t.mock.timers.tick(14_000); return undefined; },
  });
  // Like fetch, this port does not start after an abort.
  const rpc: JupiterReadPort = { request(call, signal) { signal.throwIfAborted(); return ports.rpc.request(call, signal); } };
  assert.deepEqual(await prepareJupiterUnsignedTransaction(input, { ...ports, rpc }), { ok: false, status: "unavailable", reason: "timed-out", detail: null });
  assert.deepEqual([calls.router.length, calls.rpc.length], [1, 1]);
});
