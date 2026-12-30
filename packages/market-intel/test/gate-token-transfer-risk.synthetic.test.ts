import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { encodeBase58, SolanaRpc, type RpcAccountInfo } from "@bark/solana";
// Through the package root, so that dropping an export fails here.
import {
  analyseConcentration,
  assessRisk,
  explainRisk,
  readTokenTransferRisk,
  TOKEN_TRANSFER_LAUNCH_GATE,
  type RiskInput,
  type TokenTransferCheck,
  type TokenTransferCheckId,
  type TokenTransferReadOptions,
  type TokenTransferRisk,
  type TokenTransferStatus,
} from "../src/index.js";

/*
 * Synthetic accounts, built from the documented layout (solana-program/token-2022
 * at bb1cb315). Each is served to a real SolanaRpc through an injected fetch.
 * Offline and deterministic: one fixed slot, epoch and time.
 */

const DEVNET = "https://api.devnet.solana.com";
const CLOCK_SYSVAR = "SysvarC1ock11111111111111111111111111111111";
const SYSVAR_OWNER = "Sysvar1111111111111111111111111111111111111";
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const SYSTEM_PROGRAM = "11111111111111111111111111111111";
const SLOT = 534_121_343;
const EPOCH = 1_236n;
const AT = 1_797_524_800;
const READ = "Bark read via Solana devnet RPC at slot " + SLOT + " (finalized, 2026-12-17T16:26:40.000Z).";
const U64_MAX = 18_446_744_073_709_551_615n;

const bytes32 = (fill: number): Uint8Array => new Uint8Array(32).fill(fill);
const address = (fill: number): string => encodeBase58(bytes32(fill));
const NOBODY = bytes32(0);
const MINT = address(1);
const HOLDER = 2;
const FREEZER = 4;
const ADMIN = 5;
const OTHER = 6;
const ACCOUNT = address(7);

const MINT_IDS: TokenTransferCheckId[] = ["extensions", "non-transferable", "default-frozen", "paused", "pause-authority",
  "freeze-authority", "balance-authority", "transfer-fee", "transfer-fee-authority", "transfer-hook", "transfer-hook-authority"];
const ACCOUNT_IDS: TokenTransferCheckId[] = ["account-frozen", "account-delegate", "account-settings"];

// ---------------------------------------------------------------- bytes

function concat(...parts: Uint8Array[]): Uint8Array {
  return Uint8Array.from(parts.flatMap((part) => [...part]));
}
function u16(value: number): Uint8Array {
  return Uint8Array.of(value & 0xff, value >> 8);
}
function u64(value: bigint): Uint8Array {
  return Uint8Array.from({ length: 8 }, (_, index) => Number((value >> BigInt(8 * index)) & 0xffn));
}
function option(value: Uint8Array | null, size = 32): Uint8Array {
  return concat(Uint8Array.of(value === null ? 0 : 1, 0, 0, 0), value ?? new Uint8Array(size));
}
function entry(type: number, value: Uint8Array = new Uint8Array(0)): Uint8Array {
  return concat(u16(type), u16(value.length), value);
}

/** 82 bytes: no mint authority, supply 1, 6 decimals, initialized, freeze authority last. */
function classicMint(freezer: number | null = null): Uint8Array {
  return concat(option(null), u64(1n), Uint8Array.of(6, 1), option(freezer === null ? null : bytes32(freezer)));
}
function mint2022(entries: Uint8Array[], freezer: number | null = null): Uint8Array {
  return concat(classicMint(freezer), new Uint8Array(83), Uint8Array.of(1), ...entries);
}

const NON_TRANSFERABLE = entry(9);
const defaultState = (code: number): Uint8Array => entry(6, Uint8Array.of(code));
const permanentDelegate = (key: Uint8Array): Uint8Array => entry(12, key);
const hook = (authority: Uint8Array, program: Uint8Array): Uint8Array => entry(14, concat(authority, program));
/** One fee entry: first epoch, cap in base units, basis points. */
type Fee = [epoch: bigint, cap: bigint, bps: number];
const fee = (authority: Uint8Array, older: Fee, newer: Fee): Uint8Array =>
  entry(1, concat(authority, NOBODY, u64(0n), ...[older, newer].map(([epoch, cap, bps]) => concat(u64(epoch), u64(cap), u16(bps)))));
/**
 * Account extension 5 with its byte for ordinary incoming transfers.
 * All other bytes are the opposite, so a wrong offset fails a test.
 */
const confidential = (credits: number, length = 295): Uint8Array =>
  entry(5, new Uint8Array(length).fill(credits === 0 ? 1 : 0).fill(credits, 262, 263));

interface AccountEdit {
  mint?: Uint8Array;
  amount?: bigint;
  delegate?: Uint8Array;
  delegated?: bigint;
  lifecycle?: number;
  native?: boolean;
  closer?: Uint8Array;
  extensions?: Uint8Array[];
  /** One byte to replace: its offset and value. */
  patch?: [at: number, value: number];
}
function tokenAccount(edit: AccountEdit = {}): Uint8Array {
  const base = concat(edit.mint ?? bytes32(1), bytes32(HOLDER), u64(edit.amount ?? 500n),
    option(edit.delegate ?? null), Uint8Array.of(edit.lifecycle ?? 1),
    option(edit.native === true ? u64(2_039_280n) : null, 8), u64(edit.delegated ?? 0n), option(edit.closer ?? null));
  assert.equal(base.length, 165);
  const bytes = edit.extensions === undefined ? base : concat(base, Uint8Array.of(2), ...edit.extensions);
  return bytes.map((byte, index) => (index === edit.patch?.[0] ? edit.patch[1] : byte));
}

// ---------------------------------------------------------------- replies

interface Shape {
  owner?: string;
  bytes: Uint8Array;
  executable?: boolean;
  /** The size the node reports; null leaves it out. */
  space?: number | null;
}
function accountJson({ owner = TOKEN_2022, bytes, executable = false, space = bytes.length }: Shape): unknown {
  return { data: [Buffer.from(bytes).toString("base64"), "base64"], executable, lamports: 1, owner, rentEpoch: 0,
    ...(space === null ? {} : { space }) };
}
function clock(slot = SLOT): Shape {
  return { owner: SYSVAR_OWNER, bytes: concat(u64(BigInt(slot)), u64(0n), u64(EPOCH), u64(EPOCH), u64(BigInt(AT))) };
}

type Sent = { method: string; params: unknown[] };
type Answer = readonly (Shape | null)[] | "network-down" | "rpc-error";

function client(answer: Answer, endpoint = DEVNET, genesis = ""): { rpc: SolanaRpc; sent: Sent[] } {
  const sent: Sent[] = [];
  const rpc = new SolanaRpc({
    endpoint,
    maxRetries: 0,
    fetch: async (_input, init) => {
      const { id, method, params } = JSON.parse(String(init?.body)) as Sent & { id: number };
      sent.push({ method, params });
      if (answer === "network-down") throw new Error("synthetic network failure");
      const body = answer === "rpc-error" ? { error: { code: -32_005, message: "synthetic" } }
        : method === "getGenesisHash" ? { result: genesis }
          : { result: { context: { slot: SLOT }, value: answer.map((shape) => (shape === null ? null : accountJson(shape))) } };
      return new Response(JSON.stringify({ jsonrpc: "2.0", id, ...body }));
    },
  });
  return { rpc, sent };
}

function options(rpc: TokenTransferReadOptions["rpc"], extra: Partial<TokenTransferReadOptions> = {}): TokenTransferReadOptions {
  return { rpc, commitment: "finalized", env: {}, now: () => AT * 1000, ...extra };
}
const readMint = (mint: Shape | null): Promise<TokenTransferRisk> => readTokenTransferRisk(MINT, options(client([mint, clock()]).rpc));
const readAccount = (account: Shape | null, mint: Shape = { bytes: mint2022([]) }): Promise<TokenTransferRisk> =>
  readTokenTransferRisk(MINT, options(client([mint, clock(), account]).rpc, { tokenAccount: ACCOUNT }));

function check(risk: TokenTransferRisk, id: TokenTransferCheckId): TokenTransferCheck {
  const found = risk.checks.find((one) => one.id === id);
  assert.ok(found, id);
  return found;
}
/** The checks that are not `none-observed`, as id to status. */
function findings(risk: TokenTransferRisk): Record<string, TokenTransferStatus> {
  return Object.fromEntries(risk.checks.filter((one) => one.status !== "none-observed").map((one) => [one.id, one.status]));
}
function assertUnknown(risk: TokenTransferRisk, ids: readonly TokenTransferCheckId[], reason: string, name: string): void {
  assert.equal(risk.status, "unknown", name);
  assert.equal(risk.blocked, true, name);
  assert.deepEqual(findings(risk), Object.fromEntries(ids.map((id) => [id, "unknown"])), name);
  for (const id of ids) assert.equal(check(risk, id).reason, reason, name + " " + id);
}

// ---------------------------------------------------------------- the mint

test("a mint without restrictions is unblocked, from one read of mint and Clock", async () => {
  const mints: [string, Shape][] = [
    ["classic", { owner: TOKEN_PROGRAM, bytes: classicMint() }],
    ["Token-2022 without extensions", { bytes: classicMint() }],
    ["metadata and display extensions",
      { bytes: mint2022([entry(18, new Uint8Array(64)), entry(19, new Uint8Array(90)), entry(25, new Uint8Array(56))]) }],
    ["every restricting extension off for good", { bytes: mint2022([defaultState(1), permanentDelegate(NOBODY), hook(NOBODY, NOBODY),
      fee(NOBODY, [0n, 0n, 0], [0n, 0n, 0])]) }],
  ];
  for (const [name, mint] of mints) {
    const { rpc, sent } = client([mint, clock()]);
    const risk = await readTokenTransferRisk(MINT, options(rpc));
    assert.deepEqual([risk.scope, risk.status, risk.blocked, findings(risk)], ["mint", "none-observed", false, {}], name);
    assert.deepEqual(risk.checks.map((one) => one.id), MINT_IDS, name);
    // An observation names its slot and never carries a reason code.
    for (const one of risk.checks) assert.ok(one.reason === null && one.text.endsWith(READ), name + ": " + one.text);
    assert.deepEqual(risk.source, { kind: "bark-read", source: "Solana devnet RPC", observedAt: AT, slot: SLOT, commitment: "finalized" });
    assert.equal(risk.tokenAccount, null);
    assert.deepEqual(sent, [
      { method: "getMultipleAccounts", params: [[MINT, CLOCK_SYSVAR], { encoding: "base64", commitment: "finalized" }] },
    ], name);
  }
});

test("each restriction in force blocks, and each key that can add one is shown as changeable", async () => {
  const cases: [string, Uint8Array[], number | null, Record<string, TokenTransferStatus>][] = [
    ["non-transferable", [NON_TRANSFERABLE], null, { "non-transferable": "blocking" }],
    ["new accounts start frozen", [defaultState(2)], null, { "default-frozen": "blocking" }],
    ["frozen by default with a freezer", [defaultState(2)], FREEZER, { "default-frozen": "blocking", "freeze-authority": "changeable" }],
    ["a freeze authority alone", [], FREEZER, { "freeze-authority": "changeable" }],
    ["a permanent delegate", [permanentDelegate(bytes32(ADMIN))], null, { "balance-authority": "blocking" }],
    ["a hook program", [hook(NOBODY, bytes32(OTHER))], null, { "transfer-hook": "blocking" }],
    ["a hook authority without a program", [hook(bytes32(ADMIN), NOBODY)], null, { "transfer-hook-authority": "changeable" }],
    ["a fee in force", [fee(NOBODY, [0n, 9n, 1], [0n, 9n, 1])], null, { "transfer-fee": "blocking" }],
    ["a fee scheduled for the next epoch", [fee(NOBODY, [0n, 0n, 0], [EPOCH + 1n, 9n, 1])], null, { "transfer-fee": "blocking" }],
    ["a fee authority at zero", [fee(bytes32(ADMIN), [0n, 0n, 0], [0n, 0n, 0])], null, { "transfer-fee-authority": "changeable" }],
  ];
  for (const [name, entries, freezer, expected] of cases) {
    const risk = await readMint({ bytes: mint2022(entries, freezer) });
    assert.deepEqual(findings(risk), expected, name);
    assert.equal(risk.status, Object.values(expected).includes("blocking") ? "blocking" : "changeable", name);
    assert.equal(risk.blocked, true, name);
  }
  const classic = await readMint({ owner: TOKEN_PROGRAM, bytes: classicMint(FREEZER) });
  assert.deepEqual([classic.status, classic.blocked], ["changeable", true]);
  assert.equal(check(classic, "freeze-authority").text, "Freeze authority present, held by " + address(FREEZER) + ". " + READ);
});

test("fee amounts stay exact to the last base unit", async () => {
  const risk = await readMint({ bytes: mint2022([fee(bytes32(ADMIN), [0n, 9_007_199_254_740_993n, 250], [EPOCH + 2n, U64_MAX, 10_000])]) });
  assert.deepEqual(risk.transferFee, {
    current: { basisPoints: 250, maximumFee: 9_007_199_254_740_993n },
    scheduled: { status: "observed", value: { basisPoints: 10_000, maximumFee: U64_MAX, epoch: Number(EPOCH) + 2 } },
  });
  assert.equal(check(risk, "transfer-fee").text, "Transfer fee now 250 bps, capped at 9007199254740993 base units per transfer; changes to " +
    "10000 bps, capped at 18446744073709551615 base units per transfer from epoch 1238; the fee authority can change it. " + READ);
  assert.equal((await readMint({ bytes: mint2022([]) })).transferFee, null);
});

test("a later fee whose epoch cannot be dated is unknown instead of zero", async () => {
  const risk = await readMint({ bytes: mint2022([fee(NOBODY, [0n, 0n, 0], [U64_MAX, U64_MAX, 10_000])]) });
  assertUnknown(risk, ["transfer-fee"], "field-missing", "undated fee");
  assert.match(check(risk, "transfer-fee").text, /scheduled change not known/);
});

test("an extension type without a reviewed effect is unknown", async () => {
  // The decoder names these two, but nobody reviewed their effect: only the extension check can catch them.
  for (const [type, name] of [[24, "ConfidentialMintBurn"], [28, "PermissionedBurn"]] as const) {
    const risk = await readMint({ bytes: mint2022([entry(type, new Uint8Array(40))]) });
    assertUnknown(risk, ["extensions"], "ambiguous", name);
    assert.equal(check(risk, "extensions").text, "Not known: the source's answer does not say either way. " +
      "Extensions with no reviewed effect on transfers: " + name + " (type " + type + "). Scope: this mint account, " + READ);
  }
  // Pausable is known to stop transfers, but its value is not decoded yet.
  const pausable = await readMint({ bytes: mint2022([entry(26, new Uint8Array(33))]) });
  assertUnknown(pausable, ["paused", "pause-authority"], "not-integrated", "Pausable");
  // A type from a newer program could add any restriction, so the settings that look absent are unknown as well.
  const newer = await readMint({ bytes: mint2022([entry(29), entry(65_535, Uint8Array.of(1))]) });
  assert.equal(newer.status, "unknown");
  assert.deepEqual(Object.keys(findings(newer)), MINT_IDS.filter((id) => id !== "freeze-authority"));
  assert.match(check(newer, "extensions").text, /on transfers: type 29, type 65535\. Scope/);
  // The text stays short on a hostile reply.
  const many = await readMint({ bytes: mint2022(Array.from({ length: 300 }, (_, index) => entry(1_000 + index))) });
  assert.match(check(many, "extensions").text, /: type 1000, [^.]*type 1007 and 292 more\. Scope/);
});

test("every extension type outside the reviewed list blocks a mint", async () => {
  // Bytes that the decoder accepts for its sized types, with every restriction off.
  const sized: Record<number, Uint8Array> = { 1: new Uint8Array(108), 3: NOBODY, 6: Uint8Array.of(1), 12: NOBODY, 14: new Uint8Array(64) };
  const types = [...Array.from({ length: 64 }, (_, index) => index + 1), 255, 256, 65_535];
  const unblocked: number[] = [];
  await Promise.all(types.map(async (type) => {
    if (!(await readMint({ bytes: mint2022([entry(type, sized[type] ?? new Uint8Array(0))]) })).blocked) unblocked.push(type);
  }));
  assert.deepEqual(unblocked.sort((a, b) => a - b), [1, 3, 4, 6, 10, 12, 14, 16, 18, 19, 20, 21, 22, 23, 25]);
});

test("a restriction in force outranks an unknown, and both stay visible", async () => {
  const risk = await readMint({ bytes: mint2022([NON_TRANSFERABLE, entry(29)]) });
  assert.equal(risk.status, "blocking");
  assert.equal(check(risk, "non-transferable").status, "blocking");
  assert.equal(check(risk, "extensions").status, "unknown");
});

test("a malformed or missing mint is unknown and never throws", async () => {
  const good = mint2022([permanentDelegate(NOBODY)]);
  const edited = (at: number, value: number): Uint8Array => good.map((byte, index) => (index === at ? value : byte));
  const cases: [string, Shape | null][] = [
    ["no account", null],
    ["empty", { bytes: new Uint8Array(0) }],
    ["not initialized", { bytes: edited(45, 0) }],
    ["bad option tag", { bytes: edited(0, 2) }],
    ["padding in use", { bytes: edited(100, 1) }],
    ["a token account type", { bytes: edited(165, 2) }],
    ["an entry past the end", { bytes: good.slice(0, -1), space: null }],
    ["a repeated entry", { bytes: mint2022([permanentDelegate(NOBODY), permanentDelegate(bytes32(ADMIN))]) }],
    ["a wrong size", { bytes: mint2022([entry(14, new Uint8Array(63))]) }],
    ["a fee above 10000 bps", { bytes: mint2022([fee(NOBODY, [0n, 0n, 10_001], [0n, 0n, 0])]) }],
    ["a default state that does not exist", { bytes: mint2022([defaultState(3)]) }],
    ["a classic mint with extensions", { owner: TOKEN_PROGRAM, bytes: good }],
    ["another owner", { owner: SYSTEM_PROGRAM, bytes: classicMint() }],
    ["a program", { bytes: classicMint(), executable: true }],
  ];
  for (const [name, mint] of cases) assertUnknown(await readMint(mint), MINT_IDS, "field-missing", name);
});

test("a mint cut at any length stays blocked", async () => {
  // The base 82 bytes alone are a valid mint without the delegate, so the size that the node reports has to count.
  const whole = mint2022([permanentDelegate(bytes32(ADMIN))]);
  const cut = await Promise.all(Array.from({ length: whole.length }, (_, length) =>
    readMint({ bytes: whole.slice(0, length), space: whole.length })));
  assert.equal(cut.length, 202);
  cut.forEach((risk, length) => assertUnknown(risk, MINT_IDS, "source-error", "cut at " + length));
  assert.equal((await readMint({ bytes: whole })).status, "blocking");
});

test("a read that fails or is refused blocks and says why", async () => {
  const good: Shape = { bytes: classicMint() };
  const ids = [...MINT_IDS, ...ACCOUNT_IDS];
  const extra = { tokenAccount: ACCOUNT };
  for (const answer of ["network-down", "rpc-error", [good, clock(SLOT + 1), null], [good, null, null], [good, clock()]] as const) {
    const risk = await readTokenTransferRisk(MINT, options(client(answer).rpc, extra));
    assertUnknown(risk, ids, "source-error", JSON.stringify(answer).slice(0, 40));
    assert.equal(risk.source.kind === "bark-read" ? risk.source.slot : 0, null);
    assert.equal(check(risk, "freeze-authority").text, "Unavailable: the source could not be reached. Try again later.");
  }
  // Mainnet stays off without the opt-in, and no request leaves.
  const mainnet = client([good, clock(), null], "https://api.mainnet-beta.solana.com");
  assertUnknown(await readTokenTransferRisk(MINT, options(mainnet.rpc, extra)), ids, "mainnet-read-off", "mainnet");
  assert.deepEqual(mainnet.sent, []);
  // A bare client without SolanaRpc's own count check: only the account it left out is unavailable.
  const short = options({ host: "api.devnet.solana.com", getMultipleAccountsAt: async () =>
    ({ slot: SLOT, value: [good, clock()].map(accountJson) as RpcAccountInfo[] }) }, extra);
  assertUnknown(await readTokenTransferRisk(MINT, short), ACCOUNT_IDS, "source-error", "short reply");
});

test("a local validator is asked for its genesis hash first", async () => {
  const { rpc, sent } = client([{ bytes: classicMint() }, clock()], "http://127.0.0.1:8899", address(9));
  const risk = await readTokenTransferRisk(MINT, options(rpc));
  assert.equal(risk.source.source, "Solana localnet RPC");
  assert.equal(risk.blocked, false);
  assert.deepEqual(sent.map((one) => one.method), ["getGenesisHash", "getMultipleAccounts"]);
});

// ---------------------------------------------------------------- the token account

test("a named token account is read in the same request and shown exactly", async () => {
  const amount = 9_007_199_254_740_993n;
  const extensions = [entry(7), entry(2, u64(3n)), entry(11, Uint8Array.of(0)), entry(8, Uint8Array.of(0)), confidential(1)];
  const { rpc, sent } = client([{ bytes: mint2022([]) }, clock(), { bytes: tokenAccount({ amount, extensions }) }]);
  const risk = await readTokenTransferRisk(MINT, options(rpc, { tokenAccount: ACCOUNT }));
  assert.deepEqual(sent.map((one) => one.params[0]), [[MINT, CLOCK_SYSVAR, ACCOUNT]]);
  assert.deepEqual([risk.scope, risk.status, risk.blocked], ["mint-and-account", "none-observed", false]);
  assert.deepEqual(risk.checks.map((one) => one.id), [...MINT_IDS, ...ACCOUNT_IDS]);
  assert.deepEqual(risk.tokenAccount, { address: ACCOUNT, owner: address(HOLDER), amount, frozen: false, delegate: null,
    closeAuthority: null, wrappedSol: false, nonTransferable: false, cpiGuard: false, memoRequired: false, incomingTransfersOff: false,
    unreviewedExtensions: [] });
  assert.equal(check(risk, "account-frozen").text, "This token account is not frozen. Scope: token account " + ACCOUNT + ", " + READ);
});

test("frozen, delegated and guarded token accounts block", async () => {
  const cases: [string, AccountEdit, TokenTransferCheckId, RegExp][] = [
    ["frozen", { lifecycle: 2 }, "account-frozen", /^This token account is frozen, and only the freeze authority can thaw it\. /],
    ["delegated", { delegate: bytes32(OTHER), delegated: U64_MAX }, "account-delegate",
      new RegExp("^Delegate " + address(OTHER) + " may move up to 18446744073709551615 base units; the balance is 500\\. ")],
    ["one unit delegated", { delegate: bytes32(OTHER), delegated: 1n }, "account-delegate", /up to 1 base units/],
    ["CPI Guard", { extensions: [entry(11, Uint8Array.of(1))] }, "account-settings", /^CPI Guard is on/],
    ["CPI Guard with another true byte", { extensions: [entry(11, Uint8Array.of(255))] }, "account-settings", /^CPI Guard is on/],
    ["ordinary incoming transfers off", { extensions: [confidential(0)] }, "account-settings",
      /^Ordinary incoming transfers are off, so a buy into this account cannot succeed\. Scope: token account /],
    ["marked non-transferable", { extensions: [entry(7), entry(13)] }, "account-settings",
      /^This account is marked non-transferable, so no token in it can be sold\. Scope: token account /],
    ["memo required", { extensions: [entry(8, Uint8Array.of(1)), entry(29)] }, "account-settings", /^Incoming transfers fail without a memo/],
  ];
  for (const [name, edit, id, text] of cases) {
    const risk = await readAccount({ bytes: tokenAccount(edit) });
    assert.deepEqual(findings(risk), { [id]: "blocking" }, name);
    assert.deepEqual([risk.status, risk.blocked], ["blocking", true], name);
    assert.match(check(risk, id).text, text, name);
  }
  // One buy can meet more than one refusal, and the text names each.
  const both = await readAccount({ bytes: tokenAccount({ extensions: [confidential(0), entry(8, Uint8Array.of(1))] }) });
  assert.match(check(both, "account-settings").text, /^Incoming transfers fail without a memo\. Ordinary incoming transfers are off/);
  // The same goes for a classic account of a classic mint.
  const classic = { owner: TOKEN_PROGRAM, bytes: classicMint() };
  const frozen = { owner: TOKEN_PROGRAM, bytes: tokenAccount({ lifecycle: 2 }) };
  assert.deepEqual(findings(await readAccount(frozen, classic)), { "account-frozen": "blocking" });
  // A mint that closed at zero supply can return without its non-transferable setting. Older accounts keep the marker.
  const returned = { bytes: mint2022([entry(3, bytes32(ADMIN))]) };
  const marked = await readAccount({ bytes: tokenAccount({ extensions: [entry(7), entry(13)] }) }, returned);
  assert.deepEqual([check(marked, "non-transferable").status, marked.blocked, marked.tokenAccount?.nonTransferable], ["none-observed", true, true]);
  assert.equal(assessRisk({ ...HEALTHY, transfer: marked }).level, "critical");
});

test("a confidential account blocks a buy unless it takes ordinary transfers", async () => {
  // Only such a mint has accounts with this extension.
  const mint = { bytes: mint2022([entry(4, new Uint8Array(65))]) };
  for (const credits of [0, 1, 255]) {
    const risk = await readAccount({ bytes: tokenAccount({ extensions: [confidential(credits)] }) }, mint);
    const off = credits === 0;
    assert.deepEqual([risk.status, risk.blocked, risk.tokenAccount?.incomingTransfersOff], [off ? "blocking" : "none-observed", off, off]);
    assert.equal(assessRisk({ ...HEALTHY, transfer: risk }).level, off ? "critical" : "low");
  }
});

test("every account extension type outside the reviewed list blocks", async () => {
  // Bytes that the reader accepts for its sized types, with every restriction off.
  const sized: Record<number, Uint8Array> = { 5: confidential(1), 8: entry(8, Uint8Array.of(0)), 11: entry(11, Uint8Array.of(0)) };
  const types = [...Array.from({ length: 64 }, (_, index) => index + 1), 255, 256, 65_535];
  const unblocked: number[] = [];
  await Promise.all(types.map(async (type) => {
    if (!(await readAccount({ bytes: tokenAccount({ extensions: [sized[type] ?? entry(type)] }) })).blocked) unblocked.push(type);
  }));
  assert.deepEqual(unblocked.sort((a, b) => a - b), [2, 5, 7, 8, 11, 15, 17, 27]);
});

test("a delegate with nothing left and a closer that needs an empty account do not block", async () => {
  const spent = await readAccount({ bytes: tokenAccount({ delegate: bytes32(OTHER) }) });
  assert.equal(spent.blocked, false);
  assert.deepEqual(spent.tokenAccount?.delegate, { address: address(OTHER), amount: 0n });
  assert.match(check(spent, "account-delegate").text, /may move up to 0 base units/);

  assert.equal((await readAccount({ bytes: tokenAccount({ closer: bytes32(OTHER) }) })).blocked, false);
  // Closing a wrapped SOL account pays out the whole balance.
  const wrapped = await readAccount({ bytes: tokenAccount({ native: true, closer: bytes32(OTHER) }) });
  assert.deepEqual(findings(wrapped), { "account-delegate": "blocking" });
  assert.match(check(wrapped, "account-delegate").text, new RegExp("^Close authority " + address(OTHER) + " can take the wrapped SOL"));
  assert.equal((await readAccount({ bytes: tokenAccount({ native: true, closer: bytes32(HOLDER) }) })).blocked, false);
});

test("an account that does not exist yet is an observation, and the mint's default still counts", async () => {
  for (const account of [null, { owner: SYSTEM_PROGRAM, bytes: new Uint8Array(0) }]) {
    const risk = await readAccount(account);
    assert.deepEqual([risk.status, risk.blocked, risk.tokenAccount], ["none-observed", false, null]);
    assert.match(check(risk, "account-frozen").text, /^No token account exists here yet\. /);
    assert.deepEqual(findings(await readAccount(account, { bytes: mint2022([defaultState(2)]) })), { "default-frozen": "blocking" });
  }
});

test("an unreadable or foreign token account is unknown", async () => {
  const cases: [string, Shape][] = [
    ["another mint", { bytes: tokenAccount({ mint: bytes32(8) }) }],
    ["the other token program", { owner: TOKEN_PROGRAM, bytes: tokenAccount() }],
    ["another owner", { owner: SYSVAR_OWNER, bytes: tokenAccount() }],
    ["a wallet with data", { owner: SYSTEM_PROGRAM, bytes: tokenAccount() }],
    ["a program", { bytes: tokenAccount(), executable: true }],
    ["not initialized", { bytes: tokenAccount({ lifecycle: 0 }) }],
    ["a state that does not exist", { bytes: tokenAccount({ lifecycle: 3 }) }],
    ["a bad delegate tag", { bytes: tokenAccount({ patch: [72, 2] }) }],
    ["a bad wrapped SOL tag", { bytes: tokenAccount({ patch: [109, 2] }) }],
    ["a bad close authority tag", { bytes: tokenAccount({ patch: [129, 2] }) }],
    ["the account type of a mint", { bytes: tokenAccount({ extensions: [], patch: [165, 1] }) }],
    ["a mint", { bytes: mint2022([]) }],
    ["a multisig size", { bytes: tokenAccount({ extensions: [entry(7, new Uint8Array(185))] }) }],
    ["an entry past the end", { bytes: tokenAccount({ extensions: [Uint8Array.of(7, 0, 1, 0)] }) }],
    ["an entry without a length", { bytes: tokenAccount({ extensions: [Uint8Array.of(7, 0)] }) }],
    ["a repeated entry", { bytes: tokenAccount({ extensions: [entry(11, Uint8Array.of(0)), entry(11, Uint8Array.of(1))] }) }],
    ["a CPI Guard without its byte", { bytes: tokenAccount({ extensions: [entry(11)] }) }],
    ["confidential state without its bytes", { bytes: tokenAccount({ extensions: [entry(5)] }) }],
    ["confidential state one byte short", { bytes: tokenAccount({ extensions: [confidential(1, 294)] }) }],
    ["confidential state one byte long", { bytes: tokenAccount({ extensions: [confidential(1, 296)] }) }],
    ["a non-transferable marker with a value", { bytes: tokenAccount({ extensions: [entry(13, Uint8Array.of(0))] }) }],
    ["too long", { bytes: tokenAccount({ extensions: [entry(7), new Uint8Array(4_096)] }) }],
  ];
  for (const [name, account] of cases) {
    const risk = await readAccount(account);
    assertUnknown(risk, ACCOUNT_IDS, "field-missing", name);
    assert.equal(risk.tokenAccount, null, name);
  }
  assert.equal(cases.find(([name]) => name === "a multisig size")?.[1].bytes.length, 355);
  // When a payload contradicts its own size, the read of that account failed, and only that one.
  assertUnknown(await readAccount({ bytes: tokenAccount(), space: 170 }), ACCOUNT_IDS, "source-error", "cut account");
  const newer = await readAccount({ bytes: tokenAccount({ extensions: [entry(29)] }) });
  assertUnknown(newer, ["account-settings"], "ambiguous", "newer extension");
  assert.deepEqual(newer.tokenAccount?.unreviewedExtensions, [29]);
});

test("a frozen account still blocks when the mint cannot be read", async () => {
  const risk = await readAccount({ bytes: tokenAccount({ lifecycle: 2 }) }, { bytes: mint2022([defaultState(3)]) });
  assert.equal(risk.status, "blocking");
  assert.equal(check(risk, "account-frozen").status, "blocking");
  assert.equal(check(risk, "freeze-authority").status, "unknown");
});

test("malformed addresses are refused before any request", async () => {
  const { rpc, sent } = client([{ bytes: classicMint() }, clock(), null]);
  for (const bad of ["", "not an address", MINT.slice(1) + "0", "1".repeat(100_000), 7 as unknown as string, null as unknown as string]) {
    await assert.rejects(readTokenTransferRisk(MINT, options(rpc, { tokenAccount: bad })),
      { name: "TypeError", message: /^tokenAccount must be/ });
    await assert.rejects(readTokenTransferRisk(bad, options(rpc)), { name: "TypeError", message: /^mint must be/ });
  }
  assert.deepEqual(sent, []);
});

// ---------------------------------------------------------------- the risk score

/** Scores low on every measured factor. */
const HEALTHY: RiskInput = {
  concentration: analyseConcentration(Array.from({ length: 500 }, (_, index) => ({ owner: "w" + index, amount: 2n })), 1_000n),
  liquidityUsd: 5_000_000,
  holderCount: 5_000,
  ageMinutes: 1_440,
};

test("the risk assessment of a healthy token follows its transfer result", async () => {
  const plain = assessRisk(HEALTHY);
  assert.equal(plain.level, "low");
  const cases: [Uint8Array, TokenTransferStatus, number, string][] = [
    [mint2022([]), "none-observed", plain.score, "low"],
    [mint2022([], FREEZER), "changeable", 25, "medium"],
    [mint2022([entry(29)]), "unknown", 50, "high"],
    [mint2022([NON_TRANSFERABLE]), "blocking", 100, "critical"],
  ];
  for (const [bytes, status, score, level] of cases) {
    const transfer = await readMint({ bytes });
    assert.equal(transfer.status, status);
    // The measured factors stay as they were, and the assessment carries the checks behind the floor.
    assert.deepEqual(assessRisk({ ...HEALTHY, transfer }), { score, level, factors: plain.factors, transfer }, status);
    const explained = explainRisk({ ...HEALTHY, transfer });
    assert.deepEqual([explained.score, explained.level], [score, level], status);
    // With no other evidence, a surface that explains the score shows none, not a low one.
    assert.deepEqual([explainRisk({ transfer }).score, explainRisk({ transfer }).level], [null, "unknown"], status);
  }
});

test("a transfer result never lowers a score", async () => {
  const risky: RiskInput = { liquidityUsd: 0, holderCount: 0 };
  assert.equal(assessRisk(risky).score, 100);
  for (const bytes of [mint2022([]), mint2022([], FREEZER), mint2022([entry(29)])]) {
    const { score, level } = assessRisk({ ...risky, transfer: await readMint({ bytes }) });
    assert.deepEqual([score, level], [100, "critical"]);
  }
});

test("the risk assessment refuses a cut or edited transfer result", async () => {
  const blocked = await readAccount({ bytes: tokenAccount({ lifecycle: 2 }) });
  const edits: [string, unknown][] = [
    ["status only", { ...blocked, status: "none-observed", blocked: false }],
    ["blocked only", { ...blocked, blocked: false }],
    ["the finding removed", { ...blocked, status: "none-observed", blocked: false,
      checks: blocked.checks.filter((one) => one.id !== "account-frozen") }],
    ["the account checks cut", { ...blocked, status: "none-observed", blocked: false, checks: blocked.checks.slice(0, MINT_IDS.length) }],
    ["no checks", { ...blocked, status: "none-observed", blocked: false, checks: [] }],
    ["a check listed twice", { ...blocked, checks: blocked.checks.map((one, index) => (index === 1 ? blocked.checks[0] : one)) }],
    ["a check added", { ...blocked, checks: [...blocked.checks, blocked.checks[0]] }],
    ["a made-up status", { ...blocked, status: "none-observed", blocked: false,
      checks: blocked.checks.map((one) => (one.id === "account-frozen" ? { ...one, status: "fine" } : one)) }],
    ["a made-up scope", { ...blocked, scope: "wallet" }],
    ["an empty object", {}],
    ["null", null],
  ];
  for (const [name, transfer] of edits) {
    assert.throws(() => assessRisk({ ...HEALTHY, transfer: transfer as TokenTransferRisk }), /^(?:Type|Range)Error/, name);
  }
  assert.equal(assessRisk({ ...HEALTHY, transfer: structuredClone(blocked) }).level, "critical");
});

// ---------------------------------------------------------------- the launch gate

test("the result names the launch gate, threat and open item of the frontier docs", async () => {
  assert.equal((await readMint({ bytes: mint2022([]) })).launchGate, TOKEN_TRANSFER_LAUNCH_GATE);
  const { id, requirement, threat, openItem } = TOKEN_TRANSFER_LAUNCH_GATE;
  const lines = (name: string): string[] => readFileSync(new URL("../../../../docs/frontier/" + name, import.meta.url), "utf8").split("\n");
  const row = (name: string, start: string): string => {
    const found = lines(name).filter((line) => line.startsWith("| " + start));
    assert.equal(found.length, 1, start);
    return found[0] as string;
  };
  assert.ok(row("GATES.md", id + " |").includes("| " + requirement + " |"));
  const threatRow = row("anti-snipe-mev.md", threat + " ");
  assert.ok(threatRow.includes("unqualified hook/CPI/authority/exit effects deny") && threatRow.includes(openItem));
  assert.match(row("anti-snipe-mev.md", openItem + " |"), /Token-2022 mint\/account\/authority\/extension allowlist/);
});
