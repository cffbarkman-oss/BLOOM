import assert from "node:assert/strict";
import { test } from "node:test";
import { PublicKey } from "@bark/solana";
import {
  gateTradeSimulation, honeypotFactor, reviewJupiterTrade, TRADE_SIMULATION_LIMITS,
  type BlockedTrade, type MatchedTrade, type ReviewedTrade, type TradeSimulationCall, type TradeSimulationInput,
  type TradeSimulationPort, type TradeSimulationResult,
} from "../src/index.js";

/**
 * End to end through the package entry point, against a fake node with a small ledger of its own.
 *
 * The ledger moves lamports and tokens, so every run conserves both. The replies copy the shape seen on
 * public devnet on 30 Dec 2026, for unsigned simulations. There a closed account has zero lamports and
 * rentEpoch lies past the safe integers. All addresses are made up. No test opens a connection, signs
 * or sends.
 */
const at = (n: number): string => new PublicKey(new Uint8Array(32).fill(n)).toBase58();
const WALLET = at(1), TOKEN = at(2), USDC = at(3), OTHER = at(4), POOL = at(5), VAULT_TOKEN = at(6), VAULT_QUOTE = at(7);
const USER_TOKEN = at(8), USER_QUOTE = at(9), USER_OTHER = at(10), FEE_ACCOUNT = at(11), FEE_OWNER = at(12), THIEF = at(13);
const THIEF_TOKEN = at(14), VENUE = at(15), BARK = at(16), TABLE = at(17), RECORD = at(18), POOL_OWNER = at(19), USER_SPARE = at(20);
const THIEF_OTHER = at(21);
const SOL = "So11111111111111111111111111111111111111112";
const SYSTEM = "11111111111111111111111111111111";
const SPL = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const ATA = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
const BUDGET = "ComputeBudget111111111111111111111111111111";
const STAKE = "Stake11111111111111111111111111111111111111";
const TABLE_PROGRAM = "AddressLookupTab1e1111111111111111111111111";
const JUPITER = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const MAINNET = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";

const NOW = 1_800_000_000, SLOT = 538_773_800;
/** What public devnet charged for a token account on that day. The gate never assumes a value. */
const RENT = 754_475n;
const FEE = 7_030n;
const bytesOf = (address: string): Uint8Array => new PublicKey(address).toBytes();

// ---- A small ledger ----

interface TokenFields {
  mint: string; owner: string; amount: bigint;
  delegate?: string; delegated?: bigint; state?: number; closer?: string; program?: string; extended?: boolean;
}
type Entry =
  | { type: "plain"; lamports: bigint; program: string; data: Uint8Array }
  | { type: "token"; lamports: bigint; token: TokenFields }
  | { type: "mint"; lamports: bigint; minter: string | null; freezer: string | null };

const word = (value: bigint): number[] => Array.from({ length: 8 }, (_, n) => Number((value >> BigInt(8 * n)) & 255n));
const option = (address: string | null | undefined): number[] => address == null ? new Array<number>(36).fill(0) : [1, 0, 0, 0, ...bytesOf(address)];

function dataOf(entry: Entry): Uint8Array {
  if (entry.type === "plain") return entry.data;
  if (entry.type === "mint") return Uint8Array.from([...option(entry.minter), ...word(1_000_000n), 6, 1, ...option(entry.freezer)]);
  const { mint, owner, amount, delegate, delegated = 0n, state = 1, closer, extended } = entry.token;
  const native = mint === SOL ? [1, 0, 0, 0, ...word(RENT)] : new Array<number>(12).fill(0);
  const body = [...bytesOf(mint), ...bytesOf(owner), ...word(amount), ...option(delegate), state, ...native, ...word(delegated), ...option(closer)];
  // Token-2022: account kind 2, then the empty ImmutableOwner extension (type 7).
  return Uint8Array.from(extended ? [...body, 2, 7, 0, 0, 0] : body);
}
const programOf = (entry: Entry): string => entry.type === "plain" ? entry.program : entry.type === "token" ? entry.token.program ?? SPL : SPL;

class Ledger {
  constructor(readonly entries = new Map<string, Entry>()) {}
  copy(): Ledger { return new Ledger(structuredClone(this.entries)); }
  plain(address: string, lamports: bigint, program = SYSTEM, data: Uint8Array = new Uint8Array()): this {
    this.entries.set(address, { type: "plain", lamports, program, data });
    return this;
  }
  token(address: string, token: TokenFields): this {
    this.entries.set(address, { type: "token", lamports: RENT + (token.mint === SOL ? token.amount : 0n), token });
    return this;
  }
  mint(address: string, minter: string | null, freezer: string | null): this {
    this.entries.set(address, { type: "mint", lamports: RENT, minter, freezer });
    return this;
  }
  held(address: string): TokenFields {
    const entry = this.entries.get(address);
    assert.equal(entry?.type, "token", "a token account at " + address);
    return (entry as Entry & { type: "token" }).token;
  }
  lamports(address: string): bigint { return this.entries.get(address)?.lamports ?? 0n; }
  /** Moves lamports. An address without an account becomes a System account. */
  pay(from: string, to: string, lamports: bigint): void {
    if (!this.entries.has(to)) this.plain(to, 0n);
    this.entries.get(from)!.lamports -= lamports;
    this.entries.get(to)!.lamports += lamports;
  }
  /** Moves tokens. Wrapped SOL takes its lamports along. */
  send(from: string, to: string, amount: bigint): void {
    this.held(from).amount -= amount;
    this.held(to).amount += amount;
    if (this.held(from).mint === SOL) this.pay(from, to, amount);
  }
  /** Creates a token account and pays only what is missing of the rent. */
  open(payer: string, address: string, token: Omit<TokenFields, "amount">): void {
    const missing = RENT - this.lamports(address);
    if (missing > 0n) this.pay(payer, address, missing);
    this.entries.set(address, { type: "token", lamports: this.lamports(address), token: { ...token, amount: 0n } });
  }
  wrap(from: string, account: string, lamports: bigint): void {
    this.pay(from, account, lamports);
    this.held(account).amount += lamports;
  }
  close(address: string, to: string): void {
    this.pay(address, to, this.lamports(address));
    this.entries.delete(address);
  }
}

// ---- A transaction on the wire ----

interface Instruction { program: string; accounts: string[]; data: number[] }
interface Table { address: string; addresses: string[]; writable: number[]; readonly: number[] }
const compact = (value: number): number[] => value < 128 ? [value] : [(value & 127) | 128, value >> 7];

interface Wire { bytes: Uint8Array; keys: string[]; programs: string[]; table: Table | null }

/** Accounts named `writable` may be written. Programs and the rest are read-only. */
function compile(instructions: Instruction[], writable: string[], table: Table | null = null, payer = WALLET): Wire {
  const loaded = table === null ? [] : [...table.writable, ...table.readonly].map(n => table.addresses[n]!);
  const named = [...new Set(instructions.flatMap(ix => [...ix.accounts, ix.program]))].filter(key => key !== payer && !loaded.includes(key));
  const statics = [payer, ...named.filter(key => writable.includes(key)), ...named.filter(key => !writable.includes(key))];
  const keys = [...statics, ...loaded];
  const message = [
    ...(table === null ? [] : [0x80]), 1, 0, named.filter(key => !writable.includes(key)).length,
    ...compact(statics.length), ...statics.flatMap(key => [...bytesOf(key)]), ...new Array<number>(32).fill(9),
    ...compact(instructions.length), ...instructions.flatMap(ix => [
      keys.indexOf(ix.program), ...compact(ix.accounts.length), ...ix.accounts.map(key => keys.indexOf(key)), ...compact(ix.data.length), ...ix.data,
    ]),
    ...(table === null ? [] : [1, ...bytesOf(table.address), ...compact(table.writable.length), ...table.writable, ...compact(table.readonly.length), ...table.readonly]),
  ];
  return { bytes: Uint8Array.from([1, ...new Array<number>(64).fill(0), ...message]), keys, programs: instructions.map(ix => ix.program), table };
}

// ---- The fake node ----

interface TokenRow { accountIndex: number; mint: string; owner: string; programId: string; uiTokenAmount: { amount: string; decimals: number } }
interface Account { data: [string, string]; executable: boolean; lamports: number; owner: string; rentEpoch: number; space: number }
interface Simulated {
  accounts: (Account | null)[] | null; err: unknown; fee: number | null; innerInstructions: null;
  loadedAddresses: { readonly: string[]; writable: string[] }; logs: string[] | null; preBalances: number[]; postBalances: number[];
  preTokenBalances: TokenRow[]; postTokenBalances: TokenRow[]; replacementBlockhash: unknown; returnData: null; unitsConsumed: number;
}
interface Reply { context: { slot: number; apiVersion: string }; value: Simulated }

interface Scenario {
  input: TradeSimulationInput;
  wire: Wire;
  before: Ledger;
  run: (ledger: Ledger) => void;
}
interface Tampering {
  genesis?: unknown;
  /** The state at the first read, when it differs from the state the simulation starts from. */
  earlier?: (ledger: Ledger) => void;
  readSlot?: number;
  table?: (table: Account) => unknown;
  accounts?: (accounts: (Account | null)[]) => unknown;
  reply?: (reply: Reply) => unknown;
}

function accountAt(ledger: Ledger, address: string, slice = Number.MAX_SAFE_INTEGER): Account | null {
  const entry = ledger.entries.get(address);
  if (entry === undefined) return null;
  const data = dataOf(entry);
  return {
    data: [Buffer.from(data.subarray(0, slice)).toString("base64"), "base64"], executable: false, lamports: Number(entry.lamports),
    owner: programOf(entry), rentEpoch: 18_446_744_073_709_552_000, space: data.length,
  };
}

function node(scenario: Scenario, tampering: Tampering = {}): { port: TradeSimulationPort; calls: TradeSimulationCall[] } {
  const { wire, before, run } = scenario;
  const calls: TradeSimulationCall[] = [];
  const wired = (value: unknown): unknown => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  const answer = (call: TradeSimulationCall): unknown => {
    if (call.method === "getGenesisHash") return "genesis" in tampering ? tampering.genesis : DEVNET;
    if (call.method === "getMultipleAccounts") {
      const [addresses, config] = call.params;
      assert.equal(config.encoding, "base64");
      const context = { slot: tampering.readSlot ?? SLOT, apiVersion: "4.5.2" };
      if (wire.table !== null && addresses.length === 1 && addresses[0] === wire.table.address) {
        const never = new Array<number>(8).fill(255);
        const data = Uint8Array.from([1, 0, 0, 0, ...never, ...word(1n), 0, 0, ...new Array<number>(34).fill(0), ...wire.table.addresses.flatMap(key => [...bytesOf(key)])]);
        const table: Account = { data: [Buffer.from(data).toString("base64"), "base64"], executable: false, lamports: 1, owner: TABLE_PROGRAM, rentEpoch: 0, space: data.length };
        return { context, value: [tampering.table ? tampering.table(table) : table] };
      }
      const ledger = before.copy();
      tampering.earlier?.(ledger);
      const accounts = addresses.map(address => accountAt(ledger, address, 166));
      return { context, value: tampering.accounts ? tampering.accounts(accounts) : accounts };
    }
    const [text, config] = call.params;
    assert.equal(text, Buffer.from(wire.bytes).toString("base64"), "the exact transaction bytes are simulated");
    const after = before.copy();
    after.entries.get(WALLET)!.lamports -= FEE;
    run(after);
    const rows = (ledger: Ledger): TokenRow[] => wire.keys.flatMap((address, accountIndex) => {
      const entry = ledger.entries.get(address);
      if (entry?.type !== "token" || entry.token.state === 0) return [];
      const { mint, owner, amount } = entry.token;
      return [{ accountIndex, mint, owner, programId: programOf(entry), uiTokenAmount: { amount: amount.toString(), decimals: 6 } }];
    });
    const gone: Account = { data: ["", "base64"], executable: false, lamports: 0, owner: SYSTEM, rentEpoch: 18_446_744_073_709_552_000, space: 0 };
    const reply: Reply = {
      context: { slot: SLOT + 1, apiVersion: "4.5.2" },
      value: {
        accounts: (config.accounts as { addresses: string[] }).addresses.map(address => accountAt(after, address) ?? gone), err: null, fee: Number(FEE),
        innerInstructions: null,
        loadedAddresses: {
          writable: (wire.table?.writable ?? []).map(n => wire.table!.addresses[n]!), readonly: (wire.table?.readonly ?? []).map(n => wire.table!.addresses[n]!),
        },
        logs: wire.programs.flatMap(program => ["Program " + program + " invoke [1]", "Program " + program + " success"]),
        preBalances: wire.keys.map(address => Number(before.lamports(address))), postBalances: wire.keys.map(address => Number(after.lamports(address))),
        preTokenBalances: rows(before), postTokenBalances: rows(after), replacementBlockhash: null, returnData: null, unitsConsumed: 13_914,
      },
    };
    return tampering.reply ? tampering.reply(reply) : reply;
  };
  return { calls, port: { request: async call => { calls.push(call); return wired(answer(call)); } } };
}

// ---- The four trades ----

const IN = 1_000_000n, OUT = 5_000_000n, MIN = 4_950_000n, LIMIT = 2_000_000n, VENUE_FEE = 40_000n;
const budget: Instruction = { program: BUDGET, accounts: [], data: [3, ...word(5_000n)] };
const createAccount = (address: string, mint: string): Instruction => ({ program: ATA, accounts: [WALLET, address, WALLET, mint, SYSTEM, SPL], data: [1] });
const fund = (address: string, lamports: bigint): Instruction => ({ program: SYSTEM, accounts: [WALLET, address], data: [2, 0, 0, 0, ...word(lamports)] });
const sync = (address: string): Instruction => ({ program: SPL, accounts: [address], data: [17] });
const closeTo = (address: string): Instruction => ({ program: SPL, accounts: [address, WALLET, WALLET], data: [9] });

interface Changes {
  trade?: Partial<ReviewedTrade>;
  input?: Partial<TradeSimulationInput>;
  /** Further writable accounts that the venue instruction names. */
  named?: string[];
  before?: (ledger: Ledger) => void;
  /** Runs after the honest trade, in the same transaction. */
  then?: (ledger: Ledger) => void;
  out?: bigint;
  spend?: bigint;
  instructions?: Instruction[];
  now?: () => number;
}

const reviewed = (side: "buy" | "sell", quoteMint: string, more: Partial<ReviewedTrade> = {}): ReviewedTrade => ({
  network: "devnet", side, quoteMint, tokenMint: TOKEN, amount: IN, minOut: MIN, totalLamports: LIMIT, barkFeeBps: 0n, expiresAt: NOW + 60, ...more,
});
const world = (quoteMint: string): Ledger => new Ledger().plain(WALLET, 10_000_000_000n).plain(POOL, 5_000_000n, VENUE, new Uint8Array(300).fill(7))
  .token(VAULT_TOKEN, { mint: TOKEN, owner: POOL_OWNER, amount: 900_000_000n }).token(VAULT_QUOTE, { mint: quoteMint, owner: POOL_OWNER, amount: 900_000_000n })
  .token(USER_OTHER, { mint: OTHER, owner: WALLET, amount: 777n }).token(FEE_ACCOUNT, { mint: quoteMint, owner: FEE_OWNER, amount: 5n })
  .plain(THIEF, 1_000_000n).token(THIEF_TOKEN, { mint: TOKEN, owner: THIEF, amount: 0n }).token(THIEF_OTHER, { mint: OTHER, owner: THIEF, amount: 0n });

function scenario(trade: ReviewedTrade, venue: string, wire: Wire, before: Ledger, honest: (ledger: Ledger) => void, changes: Changes): Scenario {
  changes.before?.(before);
  return {
    wire, before,
    run: ledger => { honest(ledger); changes.then?.(ledger); },
    input: { trade: { ...trade, ...changes.trade }, wallet: WALLET, transaction: wire.bytes, venuePrograms: [venue], barkFeeAccounts: [BARK], now: changes.now ?? (() => NOW), ...changes.input },
  };
}

/** A marketplace buy with SOL: a temporary wrapped account, a new token account and a swap. */
function buyWithSol(changes: Changes = {}): Scenario {
  const { spend = IN, out = OUT, named = [], instructions = [] } = changes;
  const used = [POOL, VAULT_TOKEN, VAULT_QUOTE, USER_TOKEN, USER_QUOTE, ...named];
  const wire = compile([budget, createAccount(USER_QUOTE, SOL), fund(USER_QUOTE, IN), sync(USER_QUOTE), createAccount(USER_TOKEN, TOKEN),
    { program: VENUE, accounts: [...used, WALLET], data: [1, 2, 3] }, closeTo(USER_QUOTE), ...instructions], used);
  return scenario(reviewed("buy", SOL), VENUE, wire, world(SOL), ledger => {
    ledger.open(WALLET, USER_QUOTE, { mint: SOL, owner: WALLET });
    ledger.wrap(WALLET, USER_QUOTE, IN);
    ledger.open(WALLET, USER_TOKEN, { mint: TOKEN, owner: WALLET });
    ledger.send(USER_QUOTE, VAULT_QUOTE, spend);
    ledger.send(VAULT_TOKEN, USER_TOKEN, out);
    ledger.close(USER_QUOTE, WALLET);
  }, changes);
}

/** A marketplace sell for SOL. The pool pays the user and a venue fee. */
function sellForSol(changes: Changes = {}): Scenario {
  const { spend = IN, out = OUT, named = [], instructions = [] } = changes;
  const used = [POOL, VAULT_TOKEN, VAULT_QUOTE, USER_TOKEN, USER_QUOTE, FEE_ACCOUNT, ...named];
  const wire = compile([budget, createAccount(USER_QUOTE, SOL), { program: VENUE, accounts: [...used, WALLET], data: [4] }, closeTo(USER_QUOTE), ...instructions], used);
  const before = world(SOL).token(USER_TOKEN, { mint: TOKEN, owner: WALLET, amount: 3_000_000n });
  return scenario(reviewed("sell", SOL), VENUE, wire, before, ledger => {
    ledger.open(WALLET, USER_QUOTE, { mint: SOL, owner: WALLET });
    ledger.send(USER_TOKEN, VAULT_TOKEN, spend);
    ledger.send(VAULT_QUOTE, USER_QUOTE, out);
    ledger.send(VAULT_QUOTE, FEE_ACCOUNT, VENUE_FEE);
    ledger.close(USER_QUOTE, WALLET);
  }, { ...changes, input: { venueFees: [{ account: FEE_ACCOUNT, mint: SOL, maxAmount: VENUE_FEE }], ...changes.input } });
}

/** A version 0 Jupiter trade against USDC. A lookup table holds the pool accounts. */
function jupiter(side: "buy" | "sell", changes: Changes = {}): Scenario {
  const { spend = IN, out = OUT, named = [], instructions = [] } = changes;
  const table: Table = { address: TABLE, addresses: [at(90), VAULT_TOKEN, POOL_OWNER, VAULT_QUOTE, POOL], writable: [1, 3, 4], readonly: [2] };
  const used = [USER_TOKEN, USER_QUOTE, ...named];
  const wire = compile([budget, { program: JUPITER, accounts: [WALLET, ...used, VAULT_TOKEN, VAULT_QUOTE, POOL, POOL_OWNER], data: [187, 100, 250] }, ...instructions], used, table);
  const [inputMint, outputMint] = side === "buy" ? [USDC, TOKEN] : [TOKEN, USDC];
  const build = { inputMint, outputMint, inAmount: IN.toString(), otherAmountThreshold: MIN.toString(), swapMode: "ExactIn", taker: WALLET, barkFeeBps: 0 } as const;
  const review = reviewJupiterTrade(build, { side, totalLamports: LIMIT, expiresAt: NOW + 60 });
  const before = world(USDC).plain(POOL_OWNER, 1n).token(USER_TOKEN, { mint: TOKEN, owner: WALLET, amount: 3_000_000n, program: TOKEN_2022, extended: true })
    .token(VAULT_TOKEN, { mint: TOKEN, owner: POOL_OWNER, amount: 900_000_000n, program: TOKEN_2022, extended: true }).token(USER_QUOTE, { mint: USDC, owner: WALLET, amount: 8_000_000n });
  const [from, vaultIn, vaultOut, to] = side === "buy" ? [USER_QUOTE, VAULT_QUOTE, VAULT_TOKEN, USER_TOKEN] : [USER_TOKEN, VAULT_TOKEN, VAULT_QUOTE, USER_QUOTE];
  return scenario(review.trade, JUPITER, wire, before, ledger => { ledger.send(from, vaultIn, spend); ledger.send(vaultOut, to, out); },
    { ...changes, input: { wallet: review.wallet, venuePrograms: review.venuePrograms, ...changes.input } });
}

const gate = (from: Scenario, tampering?: Tampering): Promise<TradeSimulationResult> => gateTradeSimulation(from.input, node(from, tampering).port);

async function passes(from: Scenario, tampering?: Tampering): Promise<MatchedTrade> {
  const result = await gate(from, tampering);
  assert.ok(result.ok, "expected a match, got " + JSON.stringify(result, (_, value: unknown) => typeof value === "bigint" ? value.toString() : value));
  return result;
}

const GAPS = ["port-failed", "timed-out", "simulation-not-run", "partial-reply", "stale-state", "clock-unusable"];
/** A blocked trade has a reason, the matching status, a sentence and nothing that could be released. */
async function blocks(from: Scenario, reason: BlockedTrade["reason"], subject?: string | null, tampering?: Tampering, label = ""): Promise<BlockedTrade> {
  const result = await gate(from, tampering);
  assert.equal(result.ok ? "passed" : result.reason, reason, label);
  assert.ok(!result.ok);
  if (subject !== undefined) assert.equal(result.subject, subject, label);
  assert.equal(result.status, GAPS.includes(reason) ? "unavailable" : "refused", label);
  assert.match(result.message, /^[A-Z][^<>{}]+\.$/u, label);
  assert.ok(!("release" in result) && !("changes" in result), label);
  return result;
}

const TRADES: readonly (readonly [string, (changes?: Changes) => Scenario, string])[] = [
  ["marketplace buy", buyWithSol, TOKEN], ["marketplace sell", sellForSol, SOL],
  ["Jupiter buy", changes => jupiter("buy", changes), TOKEN], ["Jupiter sell", changes => jupiter("sell", changes), USDC],
];

// ---- What passes ----

test("marketplace and Jupiter buys and sells pass with their exact changes", async () => {
  const expected = [
    { accountRent: RENT, venueFees: [], pool: VAULT_QUOTE },
    { accountRent: 0n, venueFees: [{ account: FEE_ACCOUNT, mint: SOL, amount: VENUE_FEE }], pool: VAULT_TOKEN },
    { accountRent: 0n, venueFees: [], pool: VAULT_QUOTE }, { accountRent: 0n, venueFees: [], pool: VAULT_TOKEN },
  ];
  for (const [index, [name, build]] of TRADES.entries()) {
    const from = build();
    const passed = await passes(from);
    const { accountRent, venueFees, pool } = expected[index]!;
    const changes = {
      spent: IN, received: OUT, costs: { networkFee: FEE, accountRent, other: 0n, total: FEE + accountRent }, venueFees,
      unlistedInput: [{ account: pool, amount: IN }], barkFeeBps: 0n,
    };
    assert.deepEqual(passed.changes, changes, name);
    // Once the review names the pool, nothing about the input asset is left open.
    assert.deepEqual((await passes(build({ input: { inputPoolAccounts: [pool] } }))).changes, { ...changes, unlistedInput: [] }, name);
    assert.deepEqual([passed.evidence, passed.network, passed.genesisHash, passed.wallet, passed.slot, passed.checkedAt, passed.expiresAt],
      ["simulated, not proof", "devnet", DEVNET, WALLET, SLOT + 1, NOW, NOW + TRADE_SIMULATION_LIMITS.maxAgeSeconds], name);
    const released = passed.release({ transaction: from.wire.bytes, wallet: WALLET, genesisHash: DEVNET });
    assert.deepEqual(released, { ok: true, transaction: from.wire.bytes }, name);
  }
});

test("a market buy ticket from the order entry package fits without a mapping", async () => {
  // Every field that `MarketBuyTicket` has today. This package does not depend on @bark/orderentry.
  const ticket = {
    network: "devnet", side: "buy", state: "observed", quoteMint: SOL, tokenMint: TOKEN, amount: IN, expectedOut: OUT, minOut: MIN, totalLamports: LIMIT,
    barkFeeBps: 0n, requestId: "synthetic", quotedAt: NOW - 1, expiresAt: NOW + 20, lastValidBlockHeight: 9n, status: "unsigned", checkedAt: NOW, checkedBlockHeight: 1n,
  } as const;
  const from = buyWithSol({ input: { trade: Object.freeze(ticket) } });
  assert.equal((await passes(from)).expiresAt, NOW + 20, "the quote ends before the result would");
});

test("the gate only makes three kinds of read and never signs or sends", async () => {
  const from = jupiter("buy");
  const { port, calls } = node(from);
  assert.ok((await gateTradeSimulation(from.input, port)).ok);
  assert.deepEqual(calls.map(call => call.method), ["getGenesisHash", "getMultipleAccounts", "getMultipleAccounts", "simulateTransaction"]);
  const [, tables, accounts, simulation] = calls;
  assert.deepEqual(tables!.params, [[TABLE], { encoding: "base64", commitment: "confirmed" }]);
  assert.deepEqual(accounts!.params[1], { encoding: "base64", commitment: "confirmed", dataSlice: { offset: 0, length: 166 } });
  // The pool and the vaults are left out: only accounts that could belong to the user are read again.
  assert.deepEqual(simulation!.params, [Buffer.from(from.wire.bytes).toString("base64"), {
    encoding: "base64", sigVerify: false, replaceRecentBlockhash: false, commitment: "confirmed", minContextSlot: SLOT,
    accounts: { encoding: "base64", addresses: [WALLET, USER_TOKEN, USER_QUOTE] },
  }]);
});

// ---- Balances ----

test("a changed balance that the user did not approve is refused", async () => {
  for (const [name, build] of TRADES) {
    const named = [USER_OTHER, THIEF_OTHER];
    await blocks(build({ named, then: ledger => ledger.send(USER_OTHER, THIEF_OTHER, 1n) }), "unapproved-change", OTHER, {}, name + ", debit");
    const gift = { named, before: (ledger: Ledger) => { ledger.held(THIEF_OTHER).amount = 9n; }, then: (ledger: Ledger) => ledger.send(THIEF_OTHER, USER_OTHER, 1n) };
    await blocks(build(gift), "unapproved-change", OTHER, {}, name + ", credit");
    await passes(build({ named }));
  }
});

test("moving a token between two accounts of the same user is no change", async () => {
  const before = (ledger: Ledger) => { ledger.token(USER_SPARE, { mint: OTHER, owner: WALLET, amount: 1n }); };
  await passes(buyWithSol({ named: [USER_OTHER, USER_SPARE], before, then: ledger => ledger.send(USER_OTHER, USER_SPARE, 700n) }));
});

test("an input debit one unit above the approved amount is refused", async () => {
  for (const [name, build] of TRADES.slice(1)) {
    await blocks(build({ trade: { amount: IN - 1n } }), "unapproved-debit", name === "Jupiter buy" ? USDC : TOKEN, {}, name);
    assert.equal((await passes(build({ trade: { amount: IN + 1n } }))).changes.spent, IN, name);
    await blocks(build({ spend: 0n }), "unapproved-change", name === "Jupiter buy" ? USDC : TOKEN, {}, name + ", nothing spent");
  }
  // With SOL as input, an extra lamport is a cost. It passes only inside the approved costs.
  const most = FEE + RENT;
  await passes(buyWithSol({ trade: { totalLamports: most } }));
  await blocks(buyWithSol({ trade: { totalLamports: most, amount: IN - 1n } }), "unapproved-debit", SOL);
  await blocks(buyWithSol({ trade: { totalLamports: most - 1n } }), "unapproved-debit", SOL);
});

test("the output is refused from one unit below the approved minimum", async () => {
  for (const [name, build, mint] of TRADES) {
    assert.equal((await passes(build({ out: MIN }))).changes.received, MIN, name);
    await blocks(build({ out: MIN - 1n }), "insufficient-output", mint, {}, name);
    await blocks(build({ out: 0n }), "insufficient-output", mint, {}, name + ", nothing paid");
  }
});

test("a hidden SOL transfer above the approved costs is refused", async () => {
  const room = { "marketplace buy": LIMIT - FEE - RENT, "marketplace sell": LIMIT - FEE, "Jupiter buy": LIMIT - FEE, "Jupiter sell": LIMIT - FEE };
  for (const [name, build] of TRADES) {
    const most = room[name as keyof typeof room];
    const skim = (lamports: bigint) => build({ named: [THIEF], out: OUT + LIMIT, then: ledger => ledger.pay(WALLET, THIEF, lamports) });
    const { costs } = (await passes(skim(most))).changes;
    assert.deepEqual([costs.other, costs.total], [most, LIMIT], name);
    await blocks(skim(most + 1n), name === "marketplace sell" ? "unreviewed-fee" : "unapproved-debit", name === "marketplace sell" ? THIEF : SOL, {}, name);
  }
});

test("rent for a foreign account is a cost of the trade", async () => {
  const opened = buyWithSol({ named: [RECORD], then: ledger => ledger.pay(WALLET, RECORD, 900_000n) });
  assert.equal((await passes(opened)).changes.costs.other, 900_000n);
});

test("output that goes to someone outside the review is refused", async () => {
  for (const [name, build] of [TRADES[0]!, TRADES[2]!]) {
    // The user still gets more than the minimum, so only the third party gives it away.
    const skim = (input: Partial<TradeSimulationInput> = {}) => build({
      input, named: [THIEF_TOKEN], before: ledger => ledger.token(THIEF_TOKEN, { ...ledger.held(VAULT_TOKEN), owner: THIEF, amount: 0n }),
      then: ledger => ledger.send(USER_TOKEN, THIEF_TOKEN, 30_000n),
    });
    await blocks(skim(), "unreviewed-fee", THIEF_TOKEN, {}, name);
    await blocks(skim({ venueFees: [{ account: THIEF_TOKEN, mint: TOKEN, maxAmount: 29_999n }] }), "unreviewed-fee", THIEF_TOKEN, {}, name);
    // A reviewed fee in another mint approves nothing here.
    await blocks(skim({ venueFees: [{ account: THIEF_TOKEN, mint: USDC, maxAmount: 30_000n }] }), "unreviewed-fee", THIEF_TOKEN, {}, name);
    const { changes } = await passes(skim({ venueFees: [{ account: THIEF_TOKEN, mint: TOKEN, maxAmount: 30_000n }] }));
    assert.deepEqual([changes.received, changes.venueFees], [OUT - 30_000n, [{ account: THIEF_TOKEN, mint: TOKEN, amount: 30_000n }]], name);
  }
});

/** Trades in which someone outside the review takes a part of the input. The user still gets the output. */
const INPUT_SKIMS: readonly (readonly [string, (input?: Partial<TradeSimulationInput>) => Scenario, { pool: string; taker: string; mint: string; pooled: bigint; taken: bigint }])[] = [
  ["Jupiter buy, 99% of the USDC", input => jupiter("buy", { input, named: [FEE_ACCOUNT], then: ledger => ledger.send(VAULT_QUOTE, FEE_ACCOUNT, 990_000n) }),
    { pool: VAULT_QUOTE, taker: FEE_ACCOUNT, mint: USDC, pooled: 10_000n, taken: 990_000n }],
  ["marketplace sell, 10% of the token", input => sellForSol({ input, named: [THIEF_TOKEN], then: ledger => ledger.send(VAULT_TOKEN, THIEF_TOKEN, 100_000n) }),
    { pool: VAULT_TOKEN, taker: THIEF_TOKEN, mint: TOKEN, pooled: 900_000n, taken: 100_000n }],
  ["SOL buy, 10% from the wallet", input => buyWithSol({ input, named: [THIEF], spend: 900_000n, trade: { totalLamports: FEE + RENT }, then: ledger => ledger.pay(WALLET, THIEF, 100_000n) }),
    { pool: VAULT_QUOTE, taker: THIEF, mint: SOL, pooled: 900_000n, taken: 100_000n }],
];

test("whoever gains the input asset outside the reviewed fees is reported", async () => {
  for (const [name, build, { pool, taker, mint, pooled, taken }] of INPUT_SKIMS) {
    const { changes } = await passes(build());
    assert.equal(changes.spent, IN, name);
    assert.deepEqual(new Map(changes.unlistedInput.map(({ account, amount }) => [account, amount])), new Map([[pool, pooled], [taker, taken]]), name);
    // A reviewed fee leaves the list for its own mint only.
    const listed = async (fee: string) => (await passes(build({ venueFees: [{ account: taker, mint: fee, maxAmount: taken }] }))).changes;
    const reviewed = await listed(mint);
    assert.deepEqual([reviewed.unlistedInput, reviewed.venueFees], [[{ account: pool, amount: pooled }], [{ account: taker, mint, amount: taken }]], name);
    assert.equal((await listed(OTHER)).unlistedInput.length, 2, name);
    assert.ok(Object.isFrozen(changes.unlistedInput) && changes.unlistedInput.every(Object.isFrozen), name);
  }
});

test("with the pool accounts in the review, nobody else may gain the input asset", async () => {
  for (const [name, build, { pool, taker, mint, taken }] of INPUT_SKIMS) {
    const known = (inputPoolAccounts: string[], maxAmount?: bigint, fee = mint) =>
      build({ inputPoolAccounts, ...(maxAmount === undefined ? {} : { venueFees: [{ account: taker, mint: fee, maxAmount }] }) });
    await blocks(known([pool]), "unreviewed-fee", taker, {}, name);
    await blocks(known([pool], taken - 1n), "unreviewed-fee", taker, {}, name + ", fee above its cap");
    await blocks(known([pool], taken, OTHER), "unreviewed-fee", taker, {}, name + ", fee in another mint");
    await blocks(known([taker]), "unreviewed-fee", pool, {}, name + ", another pool");
    await blocks(known([]), "unreviewed-fee", undefined, {}, name + ", no pool");
    const { changes } = await passes(known([pool], taken));
    assert.deepEqual([changes.unlistedInput, changes.venueFees], [[], [{ account: taker, mint, amount: taken }]], name);
  }
  // Taking the input is no permission to take the output too.
  const both = buyWithSol({ named: [THIEF_TOKEN], input: { inputPoolAccounts: [VAULT_QUOTE, THIEF_TOKEN] }, then: ledger => ledger.send(USER_TOKEN, THIEF_TOKEN, 1n) });
  await blocks(both, "unreviewed-fee", THIEF_TOKEN);
});

test("a venue fee in SOL must be reviewed, up to its exact amount", async () => {
  const fees = (maxAmount: bigint) => ({ input: { venueFees: [{ account: FEE_ACCOUNT, mint: SOL, maxAmount }] } });
  await passes(sellForSol(fees(VENUE_FEE)));
  await blocks(sellForSol(fees(VENUE_FEE - 1n)), "unreviewed-fee", FEE_ACCOUNT);
  await blocks(sellForSol({ input: { venueFees: [] }, trade: { totalLamports: FEE + VENUE_FEE - 1n } }), "unreviewed-fee", FEE_ACCOUNT);
  assert.equal((await passes(sellForSol({ input: { venueFees: [] }, trade: { totalLamports: FEE + VENUE_FEE } }))).changes.costs.other, VENUE_FEE);
});

test("SOL that a stranger gains never counts towards the minimum", async () => {
  // The pool pays 1,000 lamports too little and gives them to a stranger, inside the approved costs.
  await blocks(sellForSol({ named: [THIEF], out: MIN, then: ledger => ledger.pay(WALLET, THIEF, 1_000n) }), "insufficient-output", SOL);
});

test("an account that is closed and filled again no longer counts as the user's", async () => {
  // The spare account's rent comes back and is sent there again. The user no longer controls it.
  const refilled = (totalLamports: bigint) => buyWithSol({
    named: [USER_SPARE], trade: { totalLamports }, before: ledger => ledger.token(USER_SPARE, { mint: OTHER, owner: WALLET, amount: 0n }),
    then: ledger => { ledger.close(USER_SPARE, WALLET); ledger.pay(WALLET, USER_SPARE, RENT); },
  });
  assert.deepEqual((await passes(refilled(FEE + 2n * RENT))).changes.costs, { networkFee: FEE, accountRent: RENT, other: RENT, total: FEE + 2n * RENT });
  await blocks(refilled(FEE + 2n * RENT - 1n), "unapproved-debit", SOL);
});

test("closing an empty account returns its rent and is neither income nor a cost", async () => {
  const closed = (changes: Changes = {}) => sellForSol({ ...changes, spend: 3_000_000n, trade: { amount: 3_000_000n, ...changes.trade }, then: ledger => ledger.close(USER_TOKEN, WALLET) });
  const { received, costs } = (await passes(closed())).changes;
  assert.deepEqual([received, costs.accountRent, costs.other], [OUT, 0n, 0n]);
  await blocks(closed({ out: MIN - 1n }), "insufficient-output", SOL);
  // The rent of the closed account goes to someone else instead.
  await blocks(jupiter("sell", {
    named: [THIEF], spend: 3_000_000n, trade: { amount: 3_000_000n, totalLamports: FEE + RENT - 1n }, then: ledger => ledger.close(USER_TOKEN, THIEF),
  }), "unapproved-debit", SOL);
});

test("lamports sent ahead to a new token account change nothing", async () => {
  const gift = { before: (ledger: Ledger) => { ledger.plain(USER_TOKEN, 1_000n); } };
  assert.equal((await passes(buyWithSol(gift))).changes.costs.accountRent, RENT - 1_000n);
  const spare = { named: [USER_SPARE], before: (ledger: Ledger) => { ledger.plain(USER_SPARE, 1_000n); },
    then: (ledger: Ledger) => ledger.open(WALLET, USER_SPARE, { mint: USDC, owner: WALLET }) };
  assert.equal((await passes(jupiter("buy", spare))).changes.costs.other, 0n);
});

test("wrapped SOL is judged with the wallet, and only in a trade against SOL", async () => {
  const wrapped = { before: (ledger: Ledger) => { ledger.token(USER_SPARE, { mint: SOL, owner: WALLET, amount: 40_000_000n }); }, named: [USER_SPARE, FEE_ACCOUNT] };
  const unwrap = (ledger: Ledger) => ledger.close(USER_SPARE, WALLET);
  assert.equal((await passes(buyWithSol({ ...wrapped, then: unwrap }))).changes.spent, IN);
  assert.equal((await passes(sellForSol({ ...wrapped, named: [USER_SPARE], then: unwrap }))).changes.received, OUT);
  await blocks(jupiter("buy", { ...wrapped, then: unwrap }), "unapproved-change", SOL);
  await blocks(buyWithSol({ ...wrapped, then: ledger => ledger.send(USER_SPARE, FEE_ACCOUNT, 30_000_000n) }), "unapproved-debit", SOL);
});

test("unasked SOL income in a trade without SOL is refused", async () => {
  await blocks(jupiter("sell", { named: [THIEF], then: ledger => ledger.pay(THIEF, WALLET, 1n) }), "unapproved-change", SOL);
});

/** A delegated stake account: state, rent reserve, staker, withdrawer and padding. */
const stakeData = (staker: string, withdrawer: string): Uint8Array => {
  const data = new Uint8Array(200);
  data.set([2, 0, 0, 0, ...word(2_282_880n), ...bytesOf(staker), ...bytesOf(withdrawer)]);
  return data;
};
/** An initialized nonce account: version, state, authority, nonce and fee. */
const nonceData = (authority: string): Uint8Array => Uint8Array.from([1, 0, 0, 0, 1, 0, 0, 0, ...bytesOf(authority), ...new Array<number>(32).fill(3), ...word(5_000n)]);

test("a stake or nonce account that the user controls may not be written to", async () => {
  const accounts: readonly (readonly [string, string, Uint8Array])[] = [
    ["stake", STAKE, stakeData(WALLET, WALLET)], ["stake, staker only", STAKE, stakeData(WALLET, THIEF)],
    ["stake, withdrawer only", STAKE, stakeData(THIEF, WALLET)], ["nonce", SYSTEM, nonceData(WALLET)],
  ];
  const drains: readonly (readonly [string, Scenario["run"] | undefined, bigint?])[] = [
    ["drained by a stranger", ledger => ledger.pay(RECORD, THIEF, 8_000_000n)],
    ["paid out as the proceeds", ledger => ledger.pay(RECORD, WALLET, 5_000_000n), 1n],
    ["not touched", undefined],
  ];
  for (const [kind, program, data] of accounts) {
    for (const [name, build] of TRADES) {
      for (const [drain, then, out = OUT] of drains) {
        const from = build({ named: [RECORD, THIEF], out, before: ledger => ledger.plain(RECORD, 9_000_000n, program, data), ...(then && { then }) });
        const { port, calls } = node(from);
        const result = await gateTradeSimulation(from.input, port);
        const label = [name, kind, drain].join(", ");
        assert.deepEqual([result.ok, !result.ok && result.reason, !result.ok && result.subject], [false, "unapproved-change", RECORD], label);
        assert.ok(calls.every(call => call.method !== "simulateTransaction"), label);
      }
    }
  }
});

test("a stake or nonce account of somebody else does not block a trade", async () => {
  for (const [program, data] of [[STAKE, stakeData(POOL_OWNER, POOL_OWNER)], [SYSTEM, nonceData(POOL_OWNER)]] as const) {
    for (const [, build] of TRADES) await passes(build({ named: [RECORD], before: ledger => ledger.plain(RECORD, 9_000_000n, program, data) }));
  }
  // The transaction only reads this one, so nothing can leave it.
  await passes(buyWithSol({ instructions: [{ program: VENUE, accounts: [RECORD], data: [] }], before: ledger => ledger.plain(RECORD, 9_000_000n, STAKE, stakeData(WALLET, WALLET)) }));
  // Data that ends before both keys does not say whose account it is.
  const cut = (accounts: (Account | null)[]) => accounts.map(account => account?.owner === STAKE ? { ...account, data: [Buffer.from(account.data[0], "base64").subarray(0, 75).toString("base64"), "base64"] } : account);
  await blocks(buyWithSol({ named: [RECORD], before: ledger => ledger.plain(RECORD, 9_000_000n, STAKE, stakeData(POOL_OWNER, WALLET)) }), "partial-reply", null, { accounts: cut });
});

// ---- Authority ----

test("a new controller for any account of the user is refused", async () => {
  const cases: readonly (readonly [string, (token: TokenFields) => void])[] = [
    ["a delegate", token => { token.delegate = THIEF; token.delegated = 5n; }],
    ["a delegate without an allowance", token => { token.delegate = THIEF; }],
    ["another owner", token => { token.owner = THIEF; }],
    ["a close authority", token => { token.closer = THIEF; }],
    ["a frozen account", token => { token.state = 2; }],
  ];
  for (const [name, change] of cases) {
    for (const [trade, build] of TRADES) {
      const subject = trade === "marketplace buy" ? USER_TOKEN : USER_OTHER;
      const named = trade === "marketplace buy" ? [] : [USER_OTHER];
      // The first trade creates this account. With another owner it is simply a third party's.
      if (trade === "marketplace buy" && name === "another owner") continue;
      await blocks(build({ named, then: ledger => change(ledger.held(subject)) }), "authority-change", subject, {}, trade + ", " + name);
    }
  }
  await blocks(buyWithSol({ then: ledger => { ledger.held(USER_TOKEN).owner = THIEF; } }), "unreviewed-fee", USER_TOKEN);
});

test("a delegate that was there before is no change, a larger allowance is", async () => {
  const before = (ledger: Ledger) => { Object.assign(ledger.held(USER_OTHER), { delegate: THIEF, delegated: 5n, closer: FEE_OWNER }); };
  await passes(jupiter("buy", { named: [USER_OTHER], before }));
  await blocks(jupiter("buy", { named: [USER_OTHER], before, then: ledger => { ledger.held(USER_OTHER).delegated = 6n; } }), "authority-change", USER_OTHER);
  await blocks(jupiter("buy", { named: [USER_OTHER], before, then: ledger => { ledger.held(USER_OTHER).delegate = BARK; } }), "authority-change", USER_OTHER);
});

test("a token account handed to the user is refused as well", async () => {
  await blocks(buyWithSol({ named: [THIEF_OTHER], then: ledger => { ledger.held(THIEF_OTHER).owner = WALLET; } }), "authority-change", THIEF_OTHER);
});

test("the wallet must stay a plain System account", async () => {
  const wallet = (program: string, data: Uint8Array) => (ledger: Ledger) => { ledger.plain(WALLET, ledger.lamports(WALLET), program, data); };
  await blocks(buyWithSol({ then: wallet(VENUE, new Uint8Array()) }), "authority-change", WALLET);
  await blocks(buyWithSol({ then: wallet(SYSTEM, new Uint8Array(80)) }), "authority-change", WALLET);
});

test("the mint and freeze authority of a mint may not change", async () => {
  const before = (ledger: Ledger) => { ledger.mint(TOKEN, WALLET, WALLET); };
  await passes(jupiter("buy", { named: [TOKEN], before }));
  await blocks(jupiter("buy", { named: [TOKEN], before, then: ledger => { ledger.mint(TOKEN, THIEF, WALLET); } }), "authority-change", TOKEN);
  await blocks(jupiter("buy", { named: [TOKEN], before, then: ledger => { ledger.mint(TOKEN, WALLET, null); } }), "authority-change", TOKEN);
});

// ---- Bark fees ----

test("a nonzero Bark fee is refused in every form", async () => {
  for (const barkFeeBps of [1n, 0, "0", null, undefined, -0]) {
    await blocks(buyWithSol({ trade: { barkFeeBps: barkFeeBps as 0n } }), "bark-fee", null, {}, String(barkFeeBps));
  }
  const paid = { before: (ledger: Ledger) => { ledger.plain(BARK, 5n); }, then: (ledger: Ledger) => ledger.pay(WALLET, BARK, 1n) };
  await blocks(buyWithSol({ named: [BARK], ...paid }), "bark-fee", BARK);
  // Naming the account is enough, also in a lookup table and without a payment.
  await blocks(buyWithSol({ named: [BARK] }), "bark-fee", BARK);
  const loaded = jupiter("sell", { input: { barkFeeAccounts: [BARK, POOL] } });
  await blocks(loaded, "bark-fee", POOL);
  const { port, calls } = node(loaded);
  await gateTradeSimulation(loaded.input, port);
  assert.deepEqual(calls.map(call => call.method), ["getGenesisHash", "getMultipleAccounts"], "it is not even simulated");
  // A token account that belongs to a Bark wallet, and one that only does so afterwards.
  await blocks(sellForSol({ input: { barkFeeAccounts: [FEE_OWNER] } }), "bark-fee", FEE_ACCOUNT);
  const opened = (ledger: Ledger) => ledger.open(WALLET, RECORD, { mint: OTHER, owner: BARK });
  await blocks(buyWithSol({ named: [RECORD], then: opened }), "bark-fee", RECORD);
});

// ---- Simulations that fail or do not answer ----

test("a simulation that fails is refused and keeps the classifier's result", async () => {
  const failed = (err: unknown, logs: string[]) => ({ reply: (reply: Reply) => ({ ...reply, value: { ...reply.value, err, logs, accounts: reply.value.accounts!.map(() => null) } }) });
  const from = sellForSol();
  const index = from.wire.programs.indexOf(VENUE);
  const logs = [...from.wire.programs.slice(0, index).flatMap(program => ["Program " + program + " invoke [1]", "Program " + program + " success"]),
    "Program " + VENUE + " invoke [1]", "Program " + VENUE + " failed: custom program error: 0x1771"];
  const reverted = await blocks(from, "simulation-failed", null, failed({ InstructionError: [index, { Custom: 6001 }] }, logs));
  assert.equal(reverted.simulation?.verdict, "reverts");
  assert.equal(honeypotFactor(reverted.simulation).severity, "high");
  for (const error of ["BlockhashNotFound", "AccountNotFound", "SanitizeFailure", { InsufficientFundsForRent: { account_index: 0 } }]) {
    const missed = await blocks(from, "simulation-not-run", null, failed(error, []), JSON.stringify(error));
    assert.equal(missed.simulation?.verdict, "unknown");
  }
});

test("a token program that rejects the sale is reported as the token's own doing", async () => {
  const from = jupiter("sell", { instructions: [{ program: TOKEN_2022, accounts: [USER_TOKEN, VAULT_TOKEN, WALLET], data: [3, ...word(1n)] }] });
  const logs = [BUDGET, JUPITER].flatMap(program => ["Program " + program + " invoke [1]", "Program " + program + " success"]);
  const reply = (reply: Reply) => ({ ...reply, value: { ...reply.value, err: { InstructionError: [2, { Custom: 17 }] },
    logs: [...logs, "Program " + TOKEN_2022 + " invoke [1]", "Program " + TOKEN_2022 + " failed: custom program error: 0x11"] } });
  assert.equal((await blocks(from, "simulation-failed", null, { reply })).simulation?.honeypot, true);
});

test("an incomplete or contradicting reply is never a pass", async () => {
  const value = (change: (value: Simulated) => void): Tampering => ({ reply: reply => { change(reply.value); return reply; } });
  const cases: Record<string, readonly [Tampering, BlockedTrade["reason"]?]> = {
    "no reply": [{ reply: () => null }],
    "an empty reply": [{ reply: () => ({}) }],
    "no context": [{ reply: reply => ({ value: reply.value }) }],
    "a slot as text": [{ reply: reply => ({ ...reply, context: { slot: String(SLOT + 1) } }) }],
    "no value": [{ reply: reply => ({ context: reply.context }) }, "simulation-not-run"],
    "no err field": [value(v => { delete (v as Partial<Simulated>).err; }), "simulation-not-run"],
    "no logs": [value(v => { v.logs = null; }), "simulation-not-run"],
    "logs of another transaction": [value(v => { v.logs!.splice(0, 2); }), "simulation-not-run"],
    "a replaced blockhash": [value(v => { v.replacementBlockhash = { blockhash: at(9), lastValidBlockHeight: 1 }; })],
    "no fee": [value(v => { v.fee = null; })],
    "a fee that does not add up": [value(v => { v.fee! -= 1; })],
    "no balances before": [value(v => { delete (v as Partial<Simulated>).preBalances; })],
    "no balances after": [value(v => { delete (v as Partial<Simulated>).postBalances; })],
    "a balance too few": [value(v => { v.postBalances.pop(); v.preBalances.pop(); })],
    "a balance past the safe integers": [value(v => { v.preBalances[3] = v.postBalances[3] = 2 ** 53; })],
    "a fractional balance": [value(v => { v.preBalances[3]! += 0.5; v.postBalances[3]! += 0.5; })],
    "no token balances before": [value(v => { delete (v as Partial<Simulated>).preTokenBalances; })],
    "no token balances after": [value(v => { delete (v as Partial<Simulated>).postTokenBalances; })],
    "a token account listed twice": [value(v => { v.preTokenBalances.push(v.preTokenBalances[0]!); })],
    "a token account out of range": [value(v => { v.postTokenBalances[0]!.accountIndex = 99; })],
    "a token balance without owner": [value(v => { delete (v.postTokenBalances[0] as Partial<TokenRow>).owner; })],
    "a token amount as a number": [value(v => { (v.postTokenBalances[0]!.uiTokenAmount as { amount: unknown }).amount = 5; })],
    "a token amount past u64": [value(v => { v.postTokenBalances[0]!.uiTokenAmount.amount = (1n << 64n).toString(); })],
    "a pool balance past u64": [value(v => { for (const row of [...v.preTokenBalances, ...v.postTokenBalances]) if (row.owner === POOL_OWNER) row.uiTokenAmount.amount = (1n << 64n).toString(); })],
    "a read-only account that changed": [value(v => { v.postBalances[v.postBalances.length - 1]! += 1; v.postBalances[v.postBalances.length - 2]! -= 1; })],
    "no accounts": [value(v => { v.accounts = null; })],
    "an account too many": [value(v => { v.accounts!.push(null); })],
    "an account without owner": [value(v => { delete (v.accounts![0] as Partial<Account>).owner; })],
    "an account with a space in its data": [value(v => { v.accounts![1]!.data[0] = " " + v.accounts![1]!.data[0]; })],
    "an account with an impossible delegate": [value(v => {
      const data = Buffer.from(v.accounts![1]!.data[0], "base64");
      data[72] = 2;
      v.accounts![1]!.data[0] = data.toString("base64");
    })],
    "an account too few": [value(v => { v.accounts!.pop(); })],
    "an account in another encoding": [value(v => { v.accounts![1]!.data[1] = "base58"; })],
    "an account with broken data": [value(v => { v.accounts![1]!.data[0] = v.accounts![1]!.data[0].slice(1); })],
    "an account that disagrees with its balance": [value(v => { v.accounts![1]!.lamports += 1; })],
    "no loaded addresses": [value(v => { delete (v as Partial<Simulated>).loadedAddresses; })],
    "other loaded addresses": [value(v => { v.loadedAddresses.writable.reverse(); })],
    "a loaded address moved to read-only": [value(v => { v.loadedAddresses.readonly.unshift(v.loadedAddresses.writable.pop()!); })],
    "no answer to the first read": [{ accounts: () => null }],
    "a short answer to the first read": [{ accounts: accounts => accounts.slice(1) }],
    "no lookup table": [{ table: () => null }],
    "a lookup table of another program": [{ table: table => ({ ...table, owner: VENUE }) }],
    "a genesis hash that is no text": [{ genesis: null }],
  };
  for (const [label, [tampering, reason = "partial-reply"]] of Object.entries(cases)) await blocks(jupiter("buy"), reason, undefined, tampering, label);
});

test("a token account left out of either balance list is noticed", async () => {
  for (const side of ["buy", "sell"] as const) {
    const from = jupiter(side, { named: [USER_OTHER, THIEF_OTHER] });
    const owned = [USER_TOKEN, USER_QUOTE, USER_OTHER, THIEF_OTHER, VAULT_TOKEN, VAULT_QUOTE];
    for (const address of owned) {
      for (const list of ["preTokenBalances", "postTokenBalances"] as const) {
        const reply = (reply: Reply) => { reply.value[list] = reply.value[list].filter(row => from.wire.keys[row.accountIndex] !== address); return reply; };
        await blocks(from, "partial-reply", address, { reply }, side + ", " + list + ", " + owned.indexOf(address));
      }
    }
  }
});

test("a token balance that differs from the account itself is refused", async () => {
  const from = jupiter("buy");
  const reply = (reply: Reply) => { reply.value.postTokenBalances.find(row => from.wire.keys[row.accountIndex] === USER_TOKEN)!.uiTokenAmount.amount = "99000000"; return reply; };
  await blocks(from, "partial-reply", USER_TOKEN, { reply });
});

test("a balance that moved between the reads makes the check stale", async () => {
  await blocks(jupiter("buy", { named: [USER_OTHER] }), "stale-state", USER_OTHER, { earlier: ledger => { ledger.held(USER_OTHER).amount = 778n; } });
  await blocks(buyWithSol(), "stale-state", WALLET, { earlier: ledger => { ledger.plain(WALLET, 9n); } });
  await blocks(sellForSol(), "stale-state", USER_TOKEN, { earlier: ledger => { ledger.held(USER_TOKEN).owner = THIEF; } });
  await blocks(buyWithSol(), "stale-state", null, { readSlot: SLOT + 2 });
  await passes(buyWithSol(), { readSlot: SLOT + 1 });
  // Pools move all the time. Their amounts are taken from the simulation alone.
  await passes(buyWithSol(), { earlier: ledger => { ledger.held(VAULT_TOKEN).amount += 5n; ledger.plain(POOL, 1n, VENUE); } });
});

test("a port that fails, throws or answers with live objects gives no pass", async () => {
  const from = buyWithSol();
  for (let failing = 0; failing < 3; failing += 1) {
    for (const [reason, fail] of [["port-failed", () => { throw new Error("synthetic"); }], ["port-failed", () => Promise.reject(new Error("synthetic"))],
      ["partial-reply", async () => new Proxy({}, {})], ["partial-reply", async () => undefined], ["partial-reply", async () => () => 1]] as const) {
      const { port } = node(from);
      let count = 0;
      const broken: TradeSimulationPort = { request: (call, signal) => count++ === failing ? fail() as Promise<unknown> : port.request(call, signal) };
      const result = await gateTradeSimulation(from.input, broken);
      assert.deepEqual([result.ok, !result.ok && result.status, !result.ok && result.reason], [false, "unavailable", reason], reason + " at call " + failing);
    }
  }
  assert.equal((await gateTradeSimulation(from.input, null as unknown as TradeSimulationPort)).ok, false);
  // An answer that would change between two reads is read once.
  const { port } = node(from);
  let reads = 0;
  const live: TradeSimulationPort = { request: async (call, signal) => {
    const reply = await port.request(call, signal);
    if (call.method !== "simulateTransaction") return reply;
    const { context, value } = reply as Reply;
    return { context, get value() { reads += 1; return reads === 1 ? value : null; } };
  } };
  assert.deepEqual([(await gateTradeSimulation(from.input, live)).ok, reads], [true, 1]);
});

test("a port that never answers ends at the deadline and is told to stop", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const from = buyWithSol();
  const { port, calls } = node(from);
  let stopped = false;
  let reached: () => void;
  const waiting = new Promise<void>(resolve => { reached = resolve; });
  const silent: TradeSimulationPort = {
    request: (call, signal) => {
      if (call.method !== "simulateTransaction") return port.request(call, signal);
      signal.addEventListener("abort", () => { stopped = true; });
      reached();
      return new Promise(() => {});
    },
  };
  const pending = gateTradeSimulation(from.input, silent);
  await waiting;
  t.mock.timers.tick(TRADE_SIMULATION_LIMITS.timeoutMs - 1);
  assert.equal(stopped, false);
  t.mock.timers.tick(1);
  const result = await pending;
  assert.deepEqual([result.ok, !result.ok && result.status, !result.ok && result.reason, stopped, calls.length], [false, "unavailable", "timed-out", true, 2]);
});

// ---- Binding ----

test("another network is refused before the transaction leaves", async () => {
  for (const genesis of [MAINNET, "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY", at(9), ""]) {
    const from = buyWithSol();
    const { port, calls } = node(from, { genesis });
    const result = await gateTradeSimulation(from.input, port);
    assert.deepEqual([result.ok, !result.ok && result.reason], [false, "wrong-network"]);
    assert.deepEqual(calls.map(call => call.method), ["getGenesisHash"]);
  }
  await blocks(buyWithSol({ trade: { network: "mainnet-beta" as "devnet" } }), "wrong-network");
});

test("a result holds for its own bytes, wallet and network only", async () => {
  const from = jupiter("sell");
  const passed = await passes(from);
  const use = { transaction: from.wire.bytes, wallet: WALLET, genesisHash: DEVNET };
  assert.equal(passed.release(use).ok, true);
  const refused = (more: object) => { const result = passed.release({ ...use, ...more }); return result.ok ? "released" : result.reason; };
  for (let n = 0; n < from.wire.bytes.length; n += 1) {
    const other = Uint8Array.from(from.wire.bytes);
    other[n]! ^= 1;
    assert.equal(refused({ transaction: other }), "other-transaction", "byte " + n);
  }
  for (const transaction of [from.wire.bytes.slice(1), Uint8Array.from([...from.wire.bytes, 0]), new Uint8Array(), [...from.wire.bytes], null, undefined,
    Buffer.from(from.wire.bytes).toString("base64"), new Proxy(from.wire.bytes, {}), buyWithSol().wire.bytes]) {
    assert.equal(refused({ transaction }), "other-transaction");
  }
  for (const wallet of [THIEF, "", undefined, new String(WALLET)]) assert.equal(refused({ wallet }), "other-wallet");
  for (const genesisHash of [MAINNET, "devnet", undefined]) assert.equal(refused({ genesisHash }), "other-network");
  assert.deepEqual(passed.release(null as never), { ok: false, reason: "other-transaction" });
  assert.equal(passed.release(use).ok, true, "refusals do not use the result up");
});

test("later changes to the caller's objects have no effect", async () => {
  const from = buyWithSol();
  const original = Uint8Array.from(from.wire.bytes);
  const trade = { ...from.input.trade };
  const barkFeeAccounts = [BARK], venuePrograms = [VENUE], inputPoolAccounts = [VAULT_QUOTE], bytes = Uint8Array.from(original);
  const input = { ...from.input, trade, barkFeeAccounts, venuePrograms, inputPoolAccounts, transaction: bytes };
  const { port } = node(from);
  const pending = gateTradeSimulation(input, { request: (call, signal) => {
    bytes.fill(0);
    Object.assign(trade, { amount: 1n, minOut: 1n << 60n, totalLamports: 0n });
    Object.assign(input, { wallet: THIEF });
    barkFeeAccounts[0] = POOL;
    venuePrograms.length = 0;
    inputPoolAccounts.length = 0;
    return port.request(call, signal);
  } });
  const passed = await pending;
  assert.ok(passed.ok);
  const use = { transaction: original, wallet: WALLET, genesisHash: DEVNET };
  const first = passed.release(use);
  assert.ok(first.ok);
  first.transaction.fill(1);
  assert.deepEqual(passed.release(use), { ok: true, transaction: original });
  assert.throws(() => { (passed.changes as { spent: bigint }).spent = 0n; }, TypeError);
});

test("each field of the review is read once", async () => {
  const from = buyWithSol({ input: { inputPoolAccounts: [VAULT_QUOTE] } });
  const reads: string[] = [];
  const watched = <T extends object>(value: T, name: string): T => Object.defineProperties({}, Object.fromEntries(Object.entries(value).map(([key, field]: [string, unknown]) =>
    [key, { enumerable: true, get: () => { reads.push(name + key); return reads.filter(read => read === name + key).length === 1 ? field : THIEF; } }]))) as T;
  const input = watched({ ...from.input, trade: watched(from.input.trade, "trade.") }, "");
  assert.ok((await gateTradeSimulation(input, node(from).port)).ok);
  assert.equal(new Set(reads).size, reads.length);
});

test("a result expires with the quote, with its age and with a clock that runs back", async () => {
  const use = (from: Scenario) => ({ transaction: from.wire.bytes, wallet: WALLET, genesisHash: DEVNET });
  for (const [expiresAt, last] of [[NOW + 5, NOW + 4], [NOW + 500, NOW + TRADE_SIMULATION_LIMITS.maxAgeSeconds - 1]] as const) {
    let time: number = NOW;
    const from = buyWithSol({ trade: { expiresAt }, now: () => time });
    const passed = await passes(from);
    const at = (seconds: number) => { time = seconds; const result = passed.release(use(from)); return result.ok ? "released" : result.reason; };
    assert.deepEqual([at(last), at(last + 1), at(NOW - 1), at(Number.NaN), at(NOW + 0.5), at(last)],
      ["released", "expired", "clock-unusable", "clock-unusable", "clock-unusable", "released"]);
  }
  const old = buyWithSol({ trade: { expiresAt: NOW } });
  const { port, calls } = node(old);
  assert.equal((await blocks(old, "expired")).ok || (await gateTradeSimulation(old.input, port)).ok, false);
  assert.equal(calls.length, 0, "an expired quote is not simulated");
  const clock = (...times: (number | Error)[]) => () => { const time = times.shift() ?? NOW; if (time instanceof Error) throw time; return time; };
  await blocks(buyWithSol({ trade: { expiresAt: NOW + 9 }, now: clock(NOW, NOW + 9) }), "expired");
  await blocks(buyWithSol({ now: clock(NOW, NOW + TRADE_SIMULATION_LIMITS.maxAgeSeconds) }), "expired");
  await blocks(buyWithSol({ now: clock(NOW, NOW - 1) }), "clock-unusable");
  await blocks(buyWithSol({ now: clock(new Error("synthetic")) }), "clock-unusable");
  await blocks(buyWithSol({ now: clock(-1) }), "clock-unusable");
});

// ---- The transaction and the review ----

test("only an unsigned transaction with the wallet as its one signer is simulated", async () => {
  const from = jupiter("buy");
  const { bytes } = from.wire;
  const edit = (change: (bytes: number[]) => void): Uint8Array => { const copy = [...bytes]; change(copy); return Uint8Array.from(copy); };
  const cases: readonly (readonly [string, Uint8Array, BlockedTrade["reason"]])[] = [
    ["a signature", edit(copy => { copy[64] = 1; }), "unsupported-transaction"],
    ["two signatures", edit(copy => { copy[0] = 2; copy.splice(1, 0, ...new Array<number>(64).fill(0)); }), "unsupported-transaction"],
    ["two signers", edit(copy => { copy[0] = 2; copy.splice(1, 0, ...new Array<number>(64).fill(0)); copy[130] = 2; }), "wrong-wallet"],
    ["no signature", edit(copy => { copy.splice(0, 65, 0); }), "unsupported-transaction"],
    ["a read-only fee payer", edit(copy => { copy[67] = 1; }), "unsupported-transaction"],
    ["another fee payer", edit(copy => { copy[70] = 99; }), "wrong-wallet"],
    ["version 1", edit(copy => { copy[65] = 0x81; }), "unsupported-transaction"],
    ["version 1 without signatures", edit(copy => { copy[0] = 0x81; }), "unsupported-transaction"],
    ["a trailing byte", edit(copy => { copy.push(0); }), "unsupported-transaction"],
    ["a padded length", edit(copy => { copy.splice(69, 1, copy[69]! | 0x80, 0); }), "unsupported-transaction"],
    ["too many bytes", Uint8Array.from({ length: 1_233 }, (_, n) => bytes[n] ?? 0), "unsupported-transaction"],
  ];
  const { port, calls } = node(from);
  for (const [label, transaction, reason] of cases) {
    const result = await gateTradeSimulation({ ...from.input, transaction }, port);
    assert.equal(result.ok ? "passed" : result.reason, reason, label);
  }
  for (let length = 0; length < bytes.length; length += 1) {
    const result = await gateTradeSimulation({ ...from.input, transaction: bytes.slice(0, length) }, port);
    assert.ok(!result.ok && result.status === "refused", "cut at " + length);
  }
  assert.equal(calls.length, 0, "nothing was asked for a transaction that cannot be checked");
});

test("a transaction is checked up to the limits of the network", async () => {
  const sized = (length: number) => {
    const memo = (size: number) => buyWithSol({ instructions: [{ program: VENUE, accounts: [], data: new Array<number>(size).fill(1) }] });
    const from = memo(200 + length - memo(200).wire.bytes.length);
    assert.equal(from.wire.bytes.length, length);
    return from;
  };
  await passes(sized(1_232));
  await blocks(sized(1_233), "unsupported-transaction");

  const crowd = (writable: number, readonly: number, addresses = Array.from({ length: writable + readonly }, (_, n) => at(100 + n))) => {
    const from = buyWithSol();
    const table: Table = { address: TABLE, addresses, writable: Array.from({ length: writable }, (_, n) => n), readonly: Array.from({ length: readonly }, (_, n) => writable + n) };
    const used = [POOL, VAULT_TOKEN, VAULT_QUOTE, USER_TOKEN, USER_QUOTE];
    const wire = compile([budget, createAccount(USER_QUOTE, SOL), fund(USER_QUOTE, IN), sync(USER_QUOTE), createAccount(USER_TOKEN, TOKEN),
      { program: VENUE, accounts: [...used, WALLET], data: [1, 2, 3] }, closeTo(USER_QUOTE)], used, table);
    return { ...from, wire, input: { ...from.input, transaction: wire.bytes } };
  };
  // The wallet and five more static accounts are writable, and seven programs and mints are not.
  await passes(crowd(94, 21));
  await blocks(crowd(95, 20), "unsupported-transaction");
  await blocks(crowd(94, 22), "unsupported-transaction");
  await blocks(crowd(0, 0), "unsupported-transaction");
  await blocks(crowd(2, 0, [POOL_OWNER, POOL_OWNER]), "unsupported-transaction");
  await blocks(crowd(2, 0), "partial-reply", null, { table: table => ({ ...table, data: [Buffer.from(Buffer.from(table.data[0], "base64").subarray(0, 88)).toString("base64"), "base64"], space: 88 }) });

  const stray = buyWithSol({ instructions: [{ program: VENUE, accounts: [WALLET], data: [] }] });
  const edited = (offset: number, value: number) => { const bytes = Uint8Array.from(stray.wire.bytes); bytes[bytes.length - offset] = value; return { ...stray, wire: { ...stray.wire, bytes }, input: { ...stray.input, transaction: bytes } }; };
  await passes(edited(2, 0));
  await blocks(edited(2, stray.wire.keys.length), "unsupported-transaction", null, {}, "an account past the list");
  await blocks(edited(4, 0), "unsupported-transaction", null, {}, "the wallet as a program");
  await blocks(edited(4, stray.wire.keys.length), "unsupported-transaction", null, {}, "a program past the list");
});

test("a top-level instruction outside the reviewed trade is refused unsimulated", async () => {
  const cases: readonly (readonly [string, Instruction])[] = [
    ["an unknown program", { program: THIEF, accounts: [WALLET], data: [1] }],
    ["the stake program", { program: STAKE, accounts: [RECORD, WALLET], data: [4, 0, 0, 0] }],
    ["Approve", { program: SPL, accounts: [USER_TOKEN, THIEF, WALLET], data: [4, ...word(1n)] }],
    ["SetAuthority", { program: SPL, accounts: [TOKEN, WALLET], data: [6, 0, 0] }],
    ["MintTo", { program: SPL, accounts: [TOKEN, THIEF_TOKEN, WALLET], data: [7, ...word(1n)] }],
    ["ApproveChecked of Token-2022", { program: TOKEN_2022, accounts: [USER_TOKEN, TOKEN, THIEF, WALLET], data: [13, ...word(1n), 6] }],
    ["an empty token instruction", { program: SPL, accounts: [], data: [] }],
    ["Assign", { program: SYSTEM, accounts: [WALLET], data: [1, 0, 0, 0, ...bytesOf(THIEF)] }],
    ["WithdrawNonceAccount", { program: SYSTEM, accounts: [RECORD, THIEF, WALLET], data: [5, 0, 0, 0, ...word(1n)] }],
    ["a short System instruction", { program: SYSTEM, accounts: [WALLET], data: [2] }],
    ["RecoverNested", { program: ATA, accounts: [RECORD, WALLET], data: [2] }],
  ];
  for (const [label, instruction] of cases) {
    const from = buyWithSol({ instructions: [instruction] });
    const { port, calls } = node(from);
    const result = await gateTradeSimulation(from.input, port);
    assert.deepEqual([result.ok, !result.ok && result.reason, !result.ok && result.subject, calls.length], [false, "unreviewed-program", instruction.program, 0], label);
  }
  const idle = buyWithSol({ input: { venuePrograms: [STAKE] } });
  await blocks(idle, "unreviewed-program", VENUE);
  const wire = compile([budget], []);
  await blocks({ ...idle, wire, input: { ...idle.input, transaction: wire.bytes } }, "unreviewed-program", null, {}, "no venue instruction at all");
});

test("an incomplete or malformed review is refused without a call", async () => {
  const from = buyWithSol();
  const trade = (more: object) => ({ trade: { ...from.input.trade, ...more } });
  const fee = { account: FEE_ACCOUNT, mint: SOL, maxAmount: 1n };
  const cases: readonly object[] = [
    trade({ side: "swap" }), trade({ quoteMint: TOKEN }), trade({ quoteMint: "SOL" }), trade({ tokenMint: "0" + TOKEN.slice(1) }), trade({ tokenMint: TOKEN.slice(2) }), trade({ amount: 0n }), trade({ amount: -1n }),
    trade({ amount: 1_000_000 }), trade({ amount: 1n << 64n }), trade({ minOut: 0n }), trade({ minOut: undefined }), trade({ totalLamports: -1n }), trade({ totalLamports: null }),
    trade({ expiresAt: 1.5 }), trade({ expiresAt: Number.POSITIVE_INFINITY }), { trade: null }, { trade: [] }, { trade: new Proxy(from.input.trade, {}) },
    { wallet: "" }, { wallet: undefined }, { transaction: undefined }, { transaction: Buffer.from(from.wire.bytes).toString("base64") }, { transaction: { length: 4 } },
    { venuePrograms: [] }, { venuePrograms: VENUE }, { venuePrograms: [VENUE, VENUE] }, { venuePrograms: Array.from({ length: 65 }, (_, n) => at(n + 30)) },
    { barkFeeAccounts: [] }, { barkFeeAccounts: undefined }, { barkFeeAccounts: ["bark"] }, { venueFees: null }, { venueFees: {} }, { venueFees: [null] }, { venueFees: [fee, fee] },
    { venueFees: Array.from({ length: 65 }, (_, n) => ({ ...fee, account: at(n + 30) })) },    { venueFees: [{ ...fee, maxAmount: 1 }] }, { venueFees: [{ ...fee, account: "x" }] }, { now: undefined }, { now: NOW },
    { inputPoolAccounts: null }, { inputPoolAccounts: VAULT_QUOTE }, { inputPoolAccounts: ["pool"] }, { inputPoolAccounts: [VAULT_QUOTE, VAULT_QUOTE] },
    { inputPoolAccounts: Array.from({ length: 65 }, (_, n) => at(n + 30)) },
  ];
  const { port, calls } = node(from);
  for (const [index, change] of cases.entries()) {
    const result = await gateTradeSimulation({ ...from.input, ...change }, port);
    assert.equal(result.ok ? "passed" : result.reason, "invalid-review", "case " + index);
  }
  for (const input of [null, undefined, 5, new Proxy({}, { get: () => { throw new Error("synthetic"); } })]) {
    assert.deepEqual((await gateTradeSimulation(input as unknown as TradeSimulationInput, port)).ok, false);
  }
  assert.equal(calls.length, 0);
});

test("a Jupiter build maps onto the review and a doubtful one throws an error", () => {
  const build = { inputMint: USDC, outputMint: TOKEN, inAmount: "18446744073709551615", otherAmountThreshold: "7", swapMode: "ExactIn", taker: WALLET, barkFeeBps: 0 } as const;
  const terms = { totalLamports: 5n, expiresAt: NOW };
  const common = { network: "devnet", amount: (1n << 64n) - 1n, minOut: 7n, barkFeeBps: 0n, ...terms };
  assert.deepEqual(reviewJupiterTrade(build, { side: "buy", ...terms }), { trade: { ...common, side: "buy", quoteMint: USDC, tokenMint: TOKEN }, wallet: WALLET, venuePrograms: [JUPITER] });
  assert.deepEqual(reviewJupiterTrade(build, { side: "sell", ...terms }).trade, { ...common, side: "sell", quoteMint: TOKEN, tokenMint: USDC });
  for (const bad of [{ barkFeeBps: 1 }, { barkFeeBps: undefined }, { barkFeeBps: -0 }, { swapMode: "ExactOut" }, { inAmount: "0" }, { inAmount: "01" }, { inAmount: 5 }, { inAmount: "1e3" }, { otherAmountThreshold: "0" }]) {
    assert.throws(() => reviewJupiterTrade({ ...build, ...bad } as typeof build, { side: "buy", ...terms }), TypeError, JSON.stringify(bad));
  }
  assert.throws(() => reviewJupiterTrade(build, { side: "swap" as "buy", ...terms }), TypeError);
});

// ---- Random runs against an independent count ----

test("whatever a run does, a pass keeps the user within the approved bounds", async () => {
  let state = 20_261_230;
  const random = (below: number): number => { state = (state * 48_271) % 2_147_483_647; return state % below; };
  const pick = <T>(list: readonly T[]): T => list[random(list.length)]!;
  const named = [USER_OTHER, USER_SPARE, THIEF, THIEF_TOKEN, THIEF_OTHER, RECORD];
  let passed = 0, blocked = 0;
  for (let round = 0; round < 600; round += 1) {
    const [name, build] = pick(TRADES);
    const input = name === "marketplace buy" || name === "Jupiter buy" ? (name === "Jupiter buy" ? USDC : SOL) : TOKEN;
    const output = name === "marketplace sell" ? SOL : name === "Jupiter sell" ? USDC : TOKEN;
    let end: Ledger | undefined;
    const steps = Array.from({ length: random(4) }, () => [random(7), pick(named), pick(named), BigInt(pick([0, 1, 777, 30_000, 1_500_000, 3_000_000]))] as const);
    const from = build({
      named, out: pick([OUT, MIN, MIN - 1n, OUT + LIMIT]), spend: pick([IN, IN, IN - 1n]),
      before: ledger => { ledger.token(USER_SPARE, { mint: pick([OTHER, input, output]), owner: WALLET, amount: pick([0n, 50n]) }); },
      then: ledger => {
        for (const [kind, one, two, amount] of steps) {
          try {
            const [a, b] = [ledger.entries.get(one), ledger.entries.get(two)];
            if (kind === 0) ledger.pay(WALLET, one, amount);
            else if (kind === 1 && a !== undefined && a.lamports > amount + 1n) ledger.pay(one, two, a.type === "token" ? 0n : amount);
            else if (kind <= 3 && one !== two && a?.type === "token" && b?.type === "token" && a.token.mint === b.token.mint && a.token.amount >= amount) ledger.send(one, two, amount);
            else if (kind === 4 && a?.type === "token" && a.token.amount === 0n) ledger.close(one, pick([WALLET, THIEF]));
            else if (kind === 5 && a === undefined) ledger.open(WALLET, one, { mint: pick([OTHER, input, output]), owner: pick([WALLET, THIEF]) });
            else if (kind === 6 && a?.type === "token") a.token.delegate = THIEF;
          } finally { end = ledger; }
        }
        end = ledger;
      },
    });
    const result = await gate(from);
    if (!result.ok) { blocked += 1; continue; }
    passed += 1;
    // Counted from the ledgers alone, without the gate's own notion of an own account.
    const mine = (ledger: Ledger, value: (entry: Entry & { type: "token" }) => bigint): bigint =>
      [...ledger.entries.values()].reduce((sum, entry) => sum + (entry.type === "token" && entry.token.owner === WALLET ? value(entry) : 0n), 0n);
    const change = (value: (entry: Entry & { type: "token" }) => bigint): bigint => mine(end!, value) - mine(from.before, value);
    const tokens = (mint: string) => change(entry => entry.token.mint === mint ? entry.token.amount : 0n);
    const sol = end!.lamports(WALLET) - from.before.lamports(WALLET) + change(entry => entry.lamports);
    const label = name + ", round " + round;
    assert.equal(tokens(OTHER), 0n, label);
    assert.ok(input === SOL || (tokens(input) < 0n && tokens(input) >= -IN), label);
    assert.ok((output === SOL ? sol + FEE : tokens(output)) >= MIN, label);
    assert.ok(sol >= -LIMIT - (input === SOL ? IN : 0n), label);
    assert.ok(result.changes.unlistedInput.reduce((sum, { amount }) => sum + amount, 0n) >= result.changes.spent, label + ", who took the input");
    for (const entry of end!.entries.values()) assert.ok(entry.type !== "token" || entry.token.owner !== WALLET || entry.token.delegate === undefined, label);
  }
  assert.ok(passed > 60 && blocked > 200, passed + " passed, " + blocked + " blocked");
});
