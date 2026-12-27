/**
 * Read-only receipt replay: reconciles landed devnet transactions from `getTransaction` replies
 * (rehearsal step D9; spec docs/bark/backend/DEVNET-E2E-REHEARSAL.md, stops S2 and S11).
 *
 * Input: one account (the rehearsal wallet), its finalized opening balance (D0) and closing
 * balance, the run's signatures in send order, an injected `getTransaction`, the program allowlist
 * and the accounts that would receive a Bark fee. Output: one row per operation (slot, finality,
 * per-account lamport deltas, token deltas from the pre/post token balances, invoked programs,
 * the Bark fee leg, and a disposition) plus one disposition for the whole replay.
 *
 * - `matched`: the transaction was read at finalized commitment and every check below holds.
 * - `unmatched`: the evidence contradicts the run: a balance gap or extra debit, an operation out
 *   of order or outside the opening/closing window, a program outside the allowlist (S2), or a
 *   non-zero Bark fee leg (S11).
 * - `unknown`: the evidence is missing, unreadable, not finalized or incomplete (truncated or
 *   unrecorded logs, unrecorded inner instructions or token balances). Unknown is never matched,
 *   and an unknown fact is `null`, never 0 or an empty list.
 *
 * A contradiction outranks missing evidence: a row or replay with both is `unmatched`, and keeps
 * both reasons. A reply that contradicts itself (lamports not conserved, a failed transaction
 * with effects beyond its fee, logs that disagree with the instruction trace) is not trusted at
 * all: every fact in its row is `null`.
 *
 * Runtime facts this relies on, each checked on 502 finalized legacy and v0 devnet transactions
 * read on 18 Dec 2026 (no exception): the lamport deltas of a transaction sum to minus its fee; a
 * failed transaction changes only its fee payer's balance, by exactly the fee; the program logs'
 * depth-1 `invoke` lines are an in-order subsequence of the top-level instructions (precompiles log
 * no `invoke` line), and the deeper `invoke` lines name the inner instructions' programs in order.
 *
 * The Bark fee leg is every balance change on an account Bark holds: an address listed in
 * `barkFeeAccounts`, or a token account whose owner is listed. An amount counts on a side only
 * when Bark holds the account on that side, so a change of owner counts as the whole balance
 * moving. A fee that a venue keeps in its own pool or vault until a later claim moves no Bark
 * balance and is not visible here; the venue's reader checks that (for example the platform fee
 * field of a LaunchLab trade event).
 *
 * The replay checks balances, not completeness: an outside transaction that leaves the balance
 * unchanged is not seen; listing the account's signatures (getSignaturesForAddress) is the
 * caller's check.
 *
 * This module makes no network call and has no send path: it only calls the injected reader with
 * RECEIPT_READ_CONFIG. It does not verify signatures (the "json" encoding has no message bytes);
 * the reply is the node's claim, checked only for consistency. Devnet and localnet only;
 * same-model review is not an audit.
 */

import { decodeBase58, encodeBase58 } from "./base58.js";
import { PublicKey } from "./public-key.js";
import { isReadRecord } from "./read-transport-error.js";

/** The one request this module makes: a finalized transaction, "json" encoding, legacy or v0. */
export const RECEIPT_READ_CONFIG = Object.freeze({
  commitment: "finalized",
  encoding: "json",
  maxSupportedTransactionVersion: 0,
} as const);

export type ReceiptReadConfig = typeof RECEIPT_READ_CONFIG;

/**
 * Reads one transaction: the RPC `getTransaction` result for (signature, config), or null when
 * the node has no such transaction at that commitment. A throw is recorded as `unknown`.
 */
export type ReceiptTransactionReader = (signature: string, config: ReceiptReadConfig) => Promise<unknown>;

export type ReceiptDisposition = "matched" | "unmatched" | "unknown";

/** A finalized balance read: lamports and the slot of the read. */
export interface BalanceObservation {
  lamports: bigint;
  slot: number;
}

export interface ReceiptReplayInput {
  /** The account whose lamport balance is replayed (the rehearsal wallet). */
  account: string;
  /** Its balance before the first operation (rehearsal D0). */
  opening: BalanceObservation;
  /** Its balance after the last operation; this read must cover every operation's slot. */
  closing: BalanceObservation;
  /** The run's transaction signatures, in send order. */
  signatures: readonly string[];
  /** Admitted programs (spec S2). Every invoked program, CPI included, must be one of them. */
  programs: readonly string[];
  /** Addresses that would receive a Bark fee: wallets, and token accounts or their owners. */
  barkFeeAccounts: readonly string[];
  getTransaction: ReceiptTransactionReader;
}

export interface ReceiptReason {
  /** What this reason does to the disposition. */
  disposition: "unmatched" | "unknown";
  /** The spec stop it raises: S2 for a program outside the allowlist, S11 for a Bark fee. */
  stop: "S2" | "S11" | null;
  /** Fixed text plus public chain facts (addresses, slots, amounts), never text from the provider. */
  text: string;
}

export interface LamportDelta {
  account: string;
  delta: bigint;
}

export interface TokenDelta {
  /** The token account. */
  account: string;
  mint: string;
  /** Its owner after the transaction, else before it; null when the node did not report one. */
  owner: string | null;
  /** Change in base units. */
  delta: bigint;
}

/** One Bark-held balance change. Wrapped SOL can show the same move twice, as lamports and as tokens. */
export interface BarkFeeLegEntry {
  account: string;
  /** The token mint, or null for lamports. */
  mint: string | null;
  delta: bigint;
}

export interface ReceiptRow {
  signature: string;
  disposition: ReceiptDisposition;
  /** "finalized" when the transaction was read at finalized commitment. */
  finality: "finalized" | null;
  slot: number | null;
  /** "failed": landed with an error, so only the fee was paid and its instructions were rolled back. */
  outcome: "succeeded" | "failed" | null;
  /** The network fee (base and priority) the fee payer paid. */
  fee: bigint | null;
  /** The replayed account's balance before and after this operation; null when it is absent. */
  balance: { pre: bigint; post: bigint } | null;
  /** Every account whose lamport balance changed, in account-key order. */
  lamportDeltas: LamportDelta[] | null;
  /** Every token account and mint whose amount changed, in account-key order. */
  tokenDeltas: TokenDelta[] | null;
  /** Every invoked program, CPI included, in first-invoked order; null when incomplete. */
  programs: string[] | null;
  /** Bark-held balance changes; an empty list is a checked zero leg. */
  barkFeeLeg: BarkFeeLegEntry[] | null;
  reasons: ReceiptReason[];
}

export interface ReceiptReplay {
  disposition: ReceiptDisposition;
  account: string;
  opening: BalanceObservation;
  closing: BalanceObservation;
  /** The balance the replay reaches after the last operation; null when that is unknown. */
  replayedClosing: bigint | null;
  rows: ReceiptRow[];
  /** Reasons that belong to the whole replay: the closing comparison. */
  reasons: ReceiptReason[];
}

const U64_MAX = (1n << 64n) - 1n;
/** Account indexes are one byte, so a message names at most 256 accounts. */
const MAX_ACCOUNT_KEYS = 256;
/** The line the runtime appends when a transaction's logs pass the log size limit. */
const TRUNCATED = "Log truncated";
const INVOKE = /^Program ([1-9A-HJ-NP-Za-km-z]{32,44}) invoke \[(\d+)\]$/;
/** A u64 as the node writes it: decimal digits, no sign, no leading zero. */
const AMOUNT = /^(?:0|[1-9]\d{0,19})$/;

const READ_FAILED = "the read failed; a failed read is never an empty result";
const NOT_FOUND = "no transaction at finalized commitment: missing, not landed or not finalized";
const NOT_RECORDED_TOKENS = "token balances not recorded, so token deltas and the Bark fee leg are unknown";
const NOT_RECORDED_INNER = "inner instructions not recorded, so the invoked programs are unknown";
const NOT_RECORDED_LOGS = "program logs not recorded, so the invoked programs are unknown";
const LOGS_TRUNCATED = "program logs truncated, so the invoked programs are unknown";
const NO_OWNER = "a token balance has no owner, so the Bark fee leg is unknown";
const NOT_IN_TRANSACTION = "the replayed account is not in this transaction";

type Dictionary = Record<string, true>;

interface Checked {
  account: string;
  opening: BalanceObservation;
  closing: BalanceObservation;
  signatures: string[];
  admitted: Dictionary;
  bark: Dictionary;
  read: ReceiptTransactionReader;
}

interface TokenBalance {
  index: number;
  mint: string;
  owner: string | null;
  amount: bigint;
}

/** What a reply holds once it is known to be well formed and consistent. */
interface Landed {
  slot: number;
  failed: boolean;
  fee: bigint;
  keys: string[];
  pre: bigint[];
  post: bigint[];
  /** Program of each top-level instruction. */
  outer: string[];
  /** Programs of each top-level instruction's inner instructions; null when not recorded. */
  inner: string[][] | null;
  /** Null when not recorded. */
  tokens: { pre: TokenBalance[]; post: TokenBalance[] } | null;
  /** Programs that `invoke` lines name, marked top at depth 1; null when not recorded. */
  invokes: Array<{ program: string; top: boolean }> | null;
  truncated: boolean;
}

function unmatched(text: string, stop: "S2" | "S11" | null = null): ReceiptReason {
  return { disposition: "unmatched", stop, text };
}

function unknown(text: string): ReceiptReason {
  return { disposition: "unknown", stop: null, text };
}

function dispositionOf(reasons: readonly ReceiptReason[]): ReceiptDisposition {
  if (reasons.some((reason) => reason.disposition === "unmatched")) return "unmatched";
  return reasons.length > 0 ? "unknown" : "matched";
}

function isSafeCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isByte(value: unknown): boolean {
  return isSafeCount(value) && value <= 255;
}

/** A canonical base58 address: 32 bytes that encode back to the same text. */
function isAddressText(value: unknown): value is string {
  if (typeof value !== "string" || value.length < 32 || value.length > 44) return false;
  try {
    return new PublicKey(value).toBase58() === value;
  } catch {
    return false;
  }
}

/** A canonical base58 transaction signature (64 bytes). */
function isSignatureText(value: unknown): value is string {
  if (typeof value !== "string" || value.length < 64 || value.length > 88) return false;
  try {
    const bytes = decodeBase58(value);
    return bytes.length === 64 && encodeBase58(bytes) === value;
  } catch {
    return false;
  }
}

/** An exact lamport amount, or null: a JSON number beyond 2^53 - 1 has lost precision. */
function lamportsOf(value: unknown): bigint | null {
  return isSafeCount(value) ? BigInt(value) : null;
}

function signed(amount: bigint): string {
  return amount < 0n ? amount.toString() : "+" + amount.toString();
}

function observation(value: unknown, name: string): BalanceObservation {
  if (!isReadRecord(value) || typeof value.lamports !== "bigint" || value.lamports < 0n || value.lamports > U64_MAX
      || !isSafeCount(value.slot)) {
    throw new TypeError(name + " must be { lamports: u64 bigint, slot: slot number }");
  }
  return { lamports: value.lamports, slot: value.slot };
}

/** A non-empty list of distinct canonical addresses, as a lookup. */
function addressLookup(value: unknown, name: string): Dictionary {
  if (!Array.isArray(value) || value.length === 0 || !value.every(isAddressText)) {
    throw new TypeError(name + " must be a non-empty list of base58 addresses");
  }
  const lookup: Dictionary = Object.create(null);
  for (const address of value) {
    if (lookup[address]) throw new RangeError(name + " lists an address twice");
    lookup[address] = true;
  }
  return lookup;
}

function checkedInput(input: ReceiptReplayInput): Checked {
  if (!isReadRecord(input)) throw new TypeError("replayReceipts needs an input object");
  const { account, signatures, getTransaction } = input;
  if (!isAddressText(account)) throw new TypeError("account must be a base58 address");
  const opening = observation(input.opening, "opening");
  const closing = observation(input.closing, "closing");
  if (closing.slot < opening.slot) throw new RangeError("the closing read must not be older than the opening read");
  if (!Array.isArray(signatures) || !signatures.every(isSignatureText)) {
    throw new TypeError("signatures must be base58 transaction signatures");
  }
  const listed: Dictionary = Object.create(null);
  for (const signature of signatures) {
    if (listed[signature]) throw new RangeError("a signature is listed twice; a replay counts each once");
    listed[signature] = true;
  }
  const admitted = addressLookup(input.programs, "programs");
  const bark = addressLookup(input.barkFeeAccounts, "barkFeeAccounts");
  if (bark[account]) throw new RangeError("the replayed account cannot also be a Bark fee account");
  if (typeof getTransaction !== "function") throw new TypeError("getTransaction must be a function");
  return { account, opening, closing, signatures: [...signatures], admitted, bark, read: getTransaction };
}

/** How many addresses the v0 lookups load, writable and readonly, or null when malformed. */
function lookupCounts(value: unknown): { writable: number; readonly: number } | null {
  if (!Array.isArray(value)) return null;
  let writable = 0;
  let readonly = 0;
  for (const lookup of value) {
    if (!isReadRecord(lookup) || !isAddressText(lookup.accountKey)) return null;
    const { writableIndexes, readonlyIndexes } = lookup;
    if (!Array.isArray(writableIndexes) || !Array.isArray(readonlyIndexes)) return null;
    if (!writableIndexes.every(isByte) || !readonlyIndexes.every(isByte)) return null;
    writable += writableIndexes.length;
    readonly += readonlyIndexes.length;
  }
  return { writable, readonly };
}

/** The full account list (static keys, loaded writable, loaded readonly), or the reason it is unreadable. */
function accountKeysOf(version: "legacy" | 0, message: Record<string, unknown>, meta: Record<string, unknown>): string[] | string {
  const statics = message.accountKeys;
  if (!Array.isArray(statics) || statics.length === 0 || !statics.every(isAddressText)) return "unreadable account keys";
  const loaded = meta.loadedAddresses;
  let writable: string[] = [];
  let readonly: string[] = [];
  if (version === "legacy") {
    if (message.addressTableLookups !== undefined) return "a legacy message cannot use address lookup tables";
    const none = loaded === undefined || loaded === null || (isReadRecord(loaded) && Array.isArray(loaded.writable)
      && loaded.writable.length === 0 && Array.isArray(loaded.readonly) && loaded.readonly.length === 0);
    if (!none) return "a legacy message cannot load addresses";
  } else {
    const counts = lookupCounts(message.addressTableLookups);
    if (counts === null) return "unreadable address table lookups";
    if (!isReadRecord(loaded) || !Array.isArray(loaded.writable) || !Array.isArray(loaded.readonly)
        || !loaded.writable.every(isAddressText) || !loaded.readonly.every(isAddressText)) {
      return "loaded addresses not recorded or unreadable";
    }
    if (loaded.writable.length !== counts.writable || loaded.readonly.length !== counts.readonly) {
      return "the loaded addresses do not match the lookup table indexes";
    }
    writable = loaded.writable;
    readonly = loaded.readonly;
  }
  const keys: string[] = [...statics, ...writable, ...readonly];
  if (keys.length > MAX_ACCOUNT_KEYS) return "more than 256 account keys";
  const seen: Dictionary = Object.create(null);
  for (const key of keys) {
    if (seen[key]) return "an account key appears twice";
    seen[key] = true;
  }
  return keys;
}

function balancesOf(value: unknown, count: number): bigint[] | null {
  if (!Array.isArray(value) || value.length !== count) return null;
  const amounts: bigint[] = [];
  for (const entry of value) {
    const lamports = lamportsOf(entry);
    if (lamports === null) return null;
    amounts.push(lamports);
  }
  return amounts;
}

/** Token balances as the node records them, or null when malformed (an index listed twice included). */
function tokenBalancesOf(value: unknown, keyCount: number): TokenBalance[] | null {
  if (!Array.isArray(value)) return null;
  const balances: TokenBalance[] = [];
  for (const entry of value) {
    if (!isReadRecord(entry)) return null;
    const { accountIndex, mint, owner, uiTokenAmount } = entry;
    if (!isSafeCount(accountIndex) || accountIndex >= keyCount || !isAddressText(mint)) return null;
    if (owner !== undefined && owner !== null && !isAddressText(owner)) return null;
    if (!isReadRecord(uiTokenAmount) || typeof uiTokenAmount.amount !== "string" || !AMOUNT.test(uiTokenAmount.amount)) return null;
    const amount = BigInt(uiTokenAmount.amount);
    if (amount > U64_MAX || balances.some((seen) => seen.index === accountIndex)) return null;
    balances.push({ index: accountIndex, mint, owner: typeof owner === "string" ? owner : null, amount });
  }
  return balances;
}

/** Programs of the top-level instructions; a top-level program is always a static key. */
function outerProgramsOf(value: unknown, keys: readonly string[], staticCount: number): string[] | null {
  if (!Array.isArray(value)) return null;
  const programs: string[] = [];
  for (const instruction of value) {
    if (!isReadRecord(instruction) || !isSafeCount(instruction.programIdIndex) || instruction.programIdIndex >= staticCount) return null;
    programs.push(keys[instruction.programIdIndex]!);
  }
  return programs;
}

/** Inner instruction programs per top-level instruction, or null when malformed. */
function innerProgramsOf(value: unknown, keys: readonly string[], outerCount: number): string[][] | null {
  if (!Array.isArray(value)) return null;
  const groups: string[][] = Array.from({ length: outerCount }, () => []);
  let last = -1;
  for (const group of value) {
    if (!isReadRecord(group) || !isSafeCount(group.index) || group.index >= outerCount || group.index <= last) return null;
    if (!Array.isArray(group.instructions)) return null;
    last = group.index;
    for (const instruction of group.instructions) {
      if (!isReadRecord(instruction) || !isSafeCount(instruction.programIdIndex) || instruction.programIdIndex >= keys.length) return null;
      groups[group.index]!.push(keys[instruction.programIdIndex]!);
    }
  }
  return groups;
}

/** The `invoke` lines of the logs, or a reason when a line is not text or names no address. */
function invokesOf(logs: readonly unknown[]): Array<{ program: string; top: boolean }> | string {
  const invokes: Array<{ program: string; top: boolean }> = [];
  for (const line of logs) {
    if (typeof line !== "string") return "unreadable program logs";
    const match = INVOKE.exec(line);
    if (match === null) continue;
    if (!isAddressText(match[1])) return "unreadable program logs";
    invokes.push({ program: match[1], top: match[2] === "1" });
  }
  return invokes;
}

/** True when the logs and the instruction trace describe the same execution (see the module comment). */
function logsAgree(invokes: ReadonlyArray<{ program: string; top: boolean }>, outer: readonly string[], inner: readonly string[][]): boolean {
  let next = 0;
  for (const invoke of invokes) {
    if (!invoke.top) continue;
    while (next < outer.length && outer[next] !== invoke.program) next += 1;
    if (next === outer.length) return false;
    next += 1;
  }
  const deep = invokes.filter((invoke) => !invoke.top);
  const calls = inner.flat();
  return deep.length === calls.length && deep.every((invoke, at) => invoke.program === calls[at]);
}

function sameTokens(pre: readonly TokenBalance[], post: readonly TokenBalance[]): boolean {
  return pre.length === post.length && pre.every((before) => post.some((after) => after.index === before.index
    && after.mint === before.mint && after.owner === before.owner && after.amount === before.amount));
}

function isRecorded(value: unknown): boolean {
  return value !== null && value !== undefined;
}

/** The reply as checked facts, or the reason it cannot be trusted (unknown). */
function landedOf(reply: unknown, signature: string): Landed | string {
  if (!isReadRecord(reply)) return "unreadable reply: not a transaction object";
  const { slot, version, transaction, meta } = reply;
  if (!isSafeCount(slot)) return "unreadable reply: no slot";
  if (version !== "legacy" && version !== 0) return "transaction version missing or not legacy or 0";
  if (!isReadRecord(transaction) || !Array.isArray(transaction.signatures) || transaction.signatures[0] !== signature) {
    return "the reply is not the requested transaction";
  }
  const message = transaction.message;
  if (!isReadRecord(message)) return "unreadable reply: no message";
  if (!isRecorded(meta)) return "no status metadata: the node did not record the outcome";
  if (!isReadRecord(meta)) return "unreadable status metadata";
  if (meta.err === undefined) return "the status has no err field; success is never assumed";
  const fee = lamportsOf(meta.fee);
  if (fee === null) return "unreadable fee";
  const keys = accountKeysOf(version, message, meta);
  if (typeof keys === "string") return keys;
  const pre = balancesOf(meta.preBalances, keys.length);
  const post = balancesOf(meta.postBalances, keys.length);
  if (pre === null || post === null) return "unreadable lamport balances";
  let sum = 0n;
  for (let index = 0; index < keys.length; index += 1) sum += post[index]! - pre[index]!;
  if (sum !== -fee) return "lamports not conserved: the deltas sum to " + sum + " and the fee is " + fee;
  if (isRecorded(meta.rewards) && !(Array.isArray(meta.rewards) && meta.rewards.length === 0)) {
    return "the node reports rewards inside the transaction";
  }
  const outer = outerProgramsOf(message.instructions, keys, (message.accountKeys as unknown[]).length);
  if (outer === null) return "unreadable instructions";

  let inner: string[][] | null = null;
  if (isRecorded(meta.innerInstructions)) {
    inner = innerProgramsOf(meta.innerInstructions, keys, outer.length);
    if (inner === null) return "unreadable inner instructions";
  }
  let tokens: Landed["tokens"] = null;
  if (isRecorded(meta.preTokenBalances) || isRecorded(meta.postTokenBalances)) {
    const before = tokenBalancesOf(meta.preTokenBalances, keys.length);
    const after = tokenBalancesOf(meta.postTokenBalances, keys.length);
    if (before === null || after === null) return "unreadable token balances";
    tokens = { pre: before, post: after };
  }
  let invokes: Landed["invokes"] = null;
  let truncated = false;
  if (isRecorded(meta.logMessages)) {
    if (!Array.isArray(meta.logMessages)) return "unreadable program logs";
    const found = invokesOf(meta.logMessages);
    if (typeof found === "string") return found;
    invokes = found;
    truncated = meta.logMessages.includes(TRUNCATED);
    if (!truncated && inner !== null && !logsAgree(found, outer, inner)) return "the program logs and the instruction trace disagree";
  }

  const failed = meta.err !== null;
  const beyondFee = pre.some((before, index) => post[index] !== (index === 0 ? before - fee : before))
    || (tokens !== null && !sameTokens(tokens.pre, tokens.post));
  if (failed && beyondFee) return "a failed transaction shows changes beyond its fee";
  return { slot, failed, fee, keys, pre, post, outer, inner, tokens, invokes, truncated };
}

/** Mints held at one account index before and after, in that order, each once. */
function mintsAt(before: TokenBalance | undefined, after: TokenBalance | undefined): string[] {
  const mints = before === undefined ? [] : [before.mint];
  if (after !== undefined && after.mint !== before?.mint) mints.push(after.mint);
  return mints;
}

function tokenDeltasOf(landed: Landed, pre: readonly TokenBalance[], post: readonly TokenBalance[]): TokenDelta[] {
  const changes: TokenDelta[] = [];
  for (let index = 0; index < landed.keys.length; index += 1) {
    const before = pre.find((balance) => balance.index === index);
    const after = post.find((balance) => balance.index === index);
    for (const mint of mintsAt(before, after)) {
      const from = before?.mint === mint ? before.amount : 0n;
      const to = after?.mint === mint ? after.amount : 0n;
      if (to === from) continue;
      const owner = after?.mint === mint ? after.owner : (before?.owner ?? null);
      changes.push({ account: landed.keys[index]!, mint, owner, delta: to - from });
    }
  }
  return changes;
}

/** Bark-held balance changes (see the module comment); null when a token owner is missing. */
function barkFeeLegOf(landed: Landed, pre: readonly TokenBalance[], post: readonly TokenBalance[], bark: Dictionary): BarkFeeLegEntry[] | null {
  const leg: BarkFeeLegEntry[] = [];
  for (let index = 0; index < landed.keys.length; index += 1) {
    const account = landed.keys[index]!;
    const before = pre.find((balance) => balance.index === index);
    const after = post.find((balance) => balance.index === index);
    const listed = bark[account] === true;
    if (!listed && ((before !== undefined && before.owner === null) || (after !== undefined && after.owner === null))) return null;
    const heldBefore = listed || (before !== undefined && before.owner !== null && bark[before.owner] === true);
    const heldAfter = listed || (after !== undefined && after.owner !== null && bark[after.owner] === true);
    const lamports = (heldAfter ? landed.post[index]! : 0n) - (heldBefore ? landed.pre[index]! : 0n);
    if (lamports !== 0n) leg.push({ account, mint: null, delta: lamports });
    for (const mint of mintsAt(before, after)) {
      const from = heldBefore && before?.mint === mint ? before.amount : 0n;
      const to = heldAfter && after?.mint === mint ? after.amount : 0n;
      if (to !== from) leg.push({ account, mint, delta: to - from });
    }
  }
  return leg;
}

function unknownRow(signature: string, text: string): ReceiptRow {
  return {
    signature, disposition: "unknown", finality: null, slot: null, outcome: null, fee: null, balance: null,
    lamportDeltas: null, tokenDeltas: null, programs: null, barkFeeLeg: null, reasons: [unknown(text)],
  };
}

/** One operation's facts and own checks; replayReceipts checks the balance chain. */
function rowOf(signature: string, reply: unknown, checked: Checked): ReceiptRow {
  if (!isRecorded(reply)) return unknownRow(signature, NOT_FOUND);
  const landed = landedOf(reply, signature);
  if (typeof landed === "string") return unknownRow(signature, landed);
  const reasons: ReceiptReason[] = [];

  const lamportDeltas: LamportDelta[] = [];
  for (let index = 0; index < landed.keys.length; index += 1) {
    const delta = landed.post[index]! - landed.pre[index]!;
    if (delta !== 0n) lamportDeltas.push({ account: landed.keys[index]!, delta });
  }

  // Every program this reply names, in first-invoked order; complete only with full logs and inner instructions.
  const named: string[] = [];
  const add = (program: string): void => {
    if (!named.includes(program)) named.push(program);
  };
  landed.outer.forEach((program, at) => {
    add(program);
    for (const call of landed.inner?.[at] ?? []) add(call);
  });
  for (const invoke of landed.invokes ?? []) add(invoke.program);
  if (landed.inner === null) reasons.push(unknown(NOT_RECORDED_INNER));
  if (landed.invokes === null) reasons.push(unknown(NOT_RECORDED_LOGS));
  else if (landed.truncated) reasons.push(unknown(LOGS_TRUNCATED));
  const outside = named.filter((program) => checked.admitted[program] !== true);
  if (outside.length > 0) reasons.push(unmatched("program not in the allowlist: " + outside.join(", "), "S2"));
  const complete = landed.inner !== null && landed.invokes !== null && !landed.truncated;

  let tokenDeltas: TokenDelta[] | null = null;
  let barkFeeLeg: BarkFeeLegEntry[] | null = null;
  if (landed.tokens === null) {
    reasons.push(unknown(NOT_RECORDED_TOKENS));
  } else {
    tokenDeltas = tokenDeltasOf(landed, landed.tokens.pre, landed.tokens.post);
    barkFeeLeg = barkFeeLegOf(landed, landed.tokens.pre, landed.tokens.post, checked.bark);
    if (barkFeeLeg === null) reasons.push(unknown(NO_OWNER));
    for (const entry of barkFeeLeg ?? []) {
      reasons.push(unmatched("non-zero Bark fee leg: " + entry.account + " " + (entry.mint === null ? "lamports" : "mint " + entry.mint)
        + " " + signed(entry.delta), "S11"));
    }
  }

  const at = landed.keys.indexOf(checked.account);
  if (at < 0) reasons.push(unmatched(NOT_IN_TRANSACTION));
  return {
    signature, disposition: "matched", finality: "finalized", slot: landed.slot, outcome: landed.failed ? "failed" : "succeeded",
    fee: landed.fee, balance: at < 0 ? null : { pre: landed.pre[at]!, post: landed.post[at]! },
    lamportDeltas, tokenDeltas, programs: complete ? named : null, barkFeeLeg, reasons,
  };
}

/**
 * Replays `account` from `opening` through every signature, in order, to `closing`.
 *
 * Reads one transaction at a time with RECEIPT_READ_CONFIG; a reader that throws gives an `unknown`
 * row. Throws TypeError or RangeError only for malformed input (a repeated signature or address,
 * a closing read older than the opening read, or the account listed as a Bark fee account). See
 * the module comment for the dispositions.
 */
export async function replayReceipts(input: ReceiptReplayInput): Promise<ReceiptReplay> {
  const checked = checkedInput(input);
  const { opening, closing } = checked;
  const replayed: ReceiptRow[] = [];
  // The balance the next operation must start from; null after an operation that could not be read.
  let expected: bigint | null = opening.lamports;
  let latest: number | null = null;
  let covered = true;
  for (const signature of checked.signatures) {
    let reply: unknown;
    let failedRead = false;
    try {
      reply = await checked.read(signature, RECEIPT_READ_CONFIG);
    } catch {
      failedRead = true;
    }
    const row = failedRead ? unknownRow(signature, READ_FAILED) : rowOf(signature, reply, checked);
    if (row.slot !== null) {
      if (row.slot <= opening.slot) {
        row.reasons.push(unmatched("slot " + row.slot + " is not after the opening read at slot " + opening.slot));
      }
      if (row.slot > closing.slot) {
        row.reasons.push(unknown("the closing read at slot " + closing.slot + " does not include slot " + row.slot));
        covered = false;
      }
      if (latest !== null && row.slot < latest) {
        row.reasons.push(unmatched("out of order: slot " + row.slot + " follows an operation at slot " + latest));
      }
      latest = latest === null ? row.slot : Math.max(latest, row.slot);
    }
    if (row.balance !== null) {
      if (expected !== null && row.balance.pre !== expected) {
        row.reasons.push(unmatched("balance gap before this operation: the replay expects " + expected
          + " lamports and the transaction starts at " + row.balance.pre + " (" + signed(row.balance.pre - expected) + ")"));
      }
      expected = row.balance.post;
    } else if (row.lamportDeltas === null) {
      expected = null;
    }
    row.disposition = dispositionOf(row.reasons);
    replayed.push(row);
  }

  const reasons: ReceiptReason[] = [];
  if (!covered) {
    reasons.push(unknown("the closing read misses an operation, so the closing balance is not compared"));
  } else if (expected === null) {
    reasons.push(unknown("the last operation is unknown, so the replay cannot reach the closing balance"));
  } else if (closing.lamports !== expected) {
    reasons.push(unmatched("closing gap: the replay ends at " + expected + " lamports, the closing read shows "
      + closing.lamports + " (" + signed(closing.lamports - expected) + ")"));
  }
  const all = [...replayed.flatMap((row) => row.reasons), ...reasons];
  return {
    disposition: dispositionOf(all), account: checked.account, opening, closing,
    replayedClosing: expected, rows: replayed, reasons,
  };
}
