/**
 * Live wallet balances: the published types and the pure reading of RPC replies.
 *
 * `LiveBalanceFeed` (sources/rpc.ts) sends the reads and keeps the state. This module
 * decides what the replies mean. It has no network, clock, environment or kept state.
 *
 * Rules every value here follows:
 * - Amounts are exact `bigint` base units. A reply number that is not exact is refused.
 * - Zero is only ever an observation. A wallet or token account that does not exist is
 *   `missing`; a value that could not be read is `unavailable` or `unreadable`, and the
 *   snapshot lists the failed read in `gaps`.
 * - Every value names the slot it was read at.
 * - A setting that could not be checked gives a warning with effect `unknown`.
 *   No warning does not mean that a token is safe or can be sold.
 *
 * Token account layout reference: solana-program/token-2022 at commit bb1cb315,
 * `interface/src/state.rs` and `interface/src/extension/` (the one the mint reader in
 * `@bark/solana` names). Facts only; no code is copied from there.
 */

import {
  ByteReader, bytesEqual, decodeBase58, decodeTokenAccount, isReadRecord, PUBLIC_KEY_LENGTH, readToken2022Mint, SPL_TOKEN_PROGRAM,
  TOKEN_2022_MINT_BASE_LENGTH, TOKEN_2022_PROGRAM, token2022TransferFeeAt, TOKEN_ACCOUNT_MIN_LENGTH,
  type Token2022Mint, type Token2022TransferFee,
} from "@bark/solana";
import type { Commitment } from "./source.js";

export type LiveBalanceChain = "solana-localnet" | "solana-devnet";
export type TokenProgram = "spl-token" | "token-2022";
/** The only JSON-RPC methods the balance feed sends. All of them are reads. */
export type BalanceReadMethod = "getGenesisHash" | "getBalance" | "getTokenAccountsByOwner" | "getMultipleAccounts";

export type BalanceFailureReason =
  /** Transport, HTTP or JSON-RPC error on every attempt. */
  | "read-failed"
  /** The reply has the wrong shape, an inexact amount or contradicts the request. */
  | "invalid-response"
  | "response-too-large"
  /** The node's bank is older than one this feed already used. */
  | "node-behind"
  /** The genesis hash is not devnet's or, on a loopback host, a local validator's. */
  | "wrong-cluster"
  /** The wallet holds more token accounts than the feed reads. */
  | "too-many-accounts";

/** A read, or part of one, that the snapshot lacks. */
export interface BalanceGap {
  readonly scope: "cluster" | "sol" | TokenProgram | "bank" | "token-accounts";
  readonly method: BalanceReadMethod;
  readonly reason: BalanceFailureReason;
  /** Provider code, HTTP status and host only: never the URL, its query or the provider's text. */
  readonly error: { readonly code: number; readonly status: number | null; readonly host: string | null } | null;
  /** How many accounts the gap covers, when that is known. */
  readonly accounts: number | null;
}

export type SolBalance =
  | { readonly status: "observed"; readonly lamports: bigint; readonly decimals: 9; readonly slot: number }
  /** The bank has no account at this address: it was never funded, or it was emptied. */
  | { readonly status: "missing"; readonly slot: number }
  | { readonly status: "unavailable";
      /** `zero-unconfirmed`: the node said 0, as it does for a wallet that does not exist. */
      readonly reason: "not-read" | "zero-unconfirmed" | "inconsistent" };

export interface TransferFeeTerms {
  /** Basis points of the transferred amount that never reach the recipient. */
  readonly basisPoints: number;
  /** Cap on one transfer's fee, in base units. */
  readonly maximumFee: bigint;
}

/**
 * What can get in the way of trading this balance.
 * - `blocked`: a transfer or swap that needs this account fails now.
 * - `restricted`: it can succeed, but with a cost, a condition or a third party that can interfere.
 * - `unknown`: whether there is a restriction could not be checked.
 */
export type TradingWarning =
  /** Nothing moves in or out until the mint's freeze authority thaws the account. */
  | { readonly code: "account-frozen"; readonly effect: "blocked" }
  | { readonly code: "non-transferable"; readonly effect: "blocked" }
  /** CPI Guard is on: a program cannot move the tokens on the owner's signature, so swaps fail. */
  | { readonly code: "cpi-guard"; readonly effect: "blocked" }
  /** Incoming transfers need a memo, so a purchase into this account can fail. */
  | { readonly code: "memo-required"; readonly effect: "restricted" }
  /** New accounts of this mint start frozen. */
  | { readonly code: "new-accounts-frozen"; readonly effect: "restricted" }
  | { readonly code: "transfer-fee"; readonly effect: "restricted"; readonly current: TransferFeeTerms;
      readonly scheduled: (TransferFeeTerms & { readonly epoch: bigint }) | null;
      /** An authority can still set another fee. */
      readonly changeable: boolean }
  /** Every transfer runs `program`, which can refuse it. Null: none is set, but an authority can set one. */
  | { readonly code: "transfer-hook"; readonly effect: "restricted"; readonly program: string | null }
  /** `delegate` can move or burn these tokens without the owner. */
  | { readonly code: "permanent-delegate"; readonly effect: "restricted"; readonly delegate: string }
  /** `blocked`: the mint is paused now. `restricted`: an authority can pause it. `unknown`: the setting could not be read. */
  | { readonly code: "pausable"; readonly effect: "blocked" | "restricted" | "unknown" }
  /** Extension types from a newer token program: they may restrict transfers. */
  | { readonly code: "extension-unrecognised"; readonly effect: "unknown"; readonly types: readonly number[] }
  /** The Token-2022 mint could not be read, so its transfer rules are not known. */
  | { readonly code: "restrictions-unknown"; readonly effect: "unknown" };

export type TokenMintFacts =
  | { readonly status: "observed"; readonly decimals: number; readonly slot: number;
      /** Extension names in account order. A type without a known name reads `unrecognised-<type>`. */
      readonly extensions: readonly string[] }
  | { readonly status: "unavailable"; readonly reason: "missing" | "not-read" | "unreadable" | "too-large" };

interface TokenAccountReference {
  /** Address of the token account. A wallet can have several for one mint. */
  readonly account: string;
  readonly program: TokenProgram;
  readonly slot: number;
}
export type TokenBalance =
  | (TokenAccountReference & { readonly status: "observed"; readonly mint: string;
      /** Exact base units. Showing them needs `mintFacts.decimals`, which can be unavailable. */
      readonly amount: bigint;
      readonly frozen: boolean; readonly mintFacts: TokenMintFacts; readonly warnings: readonly TradingWarning[] })
  /** The owner's list named the account, but at this newer slot it is closed or somebody else's. */
  | (TokenAccountReference & { readonly status: "missing"; readonly reason: "closed" | "reassigned" })
  /** `inconsistent`: two replies for the same slot disagree. */
  | (TokenAccountReference & { readonly status: "unreadable"; readonly reason: "layout" | "inconsistent" });

export interface LiveBalanceSnapshot {
  readonly synthetic: false;
  readonly source: "rpc";
  readonly address: string;
  readonly chain: LiveBalanceChain;
  /** Read from the endpoint in the same round, before it was sent the address. */
  readonly genesisHash: string;
  readonly commitment: Commitment;
  /** Local time just before the balances were asked for. */
  readonly observedAt: string;
  /** The bank's own clock. Null when the bank read failed. */
  readonly bankTime: string | null;
  /** Oldest and newest slot of the values below. */
  readonly slots: { readonly from: number; readonly to: number };
  /**
   * Every value below comes from one slot. Which token accounts exist was listed just before it,
   * so an account opened in between appears in the next snapshot.
   */
  readonly coherent: boolean;
  /** `complete`: every needed read succeeded and no listed account was left out. A row can still be unreadable. */
  readonly coverage: "complete" | "partial";
  readonly sol: SolBalance;
  /** One row per token account, by account address. */
  readonly tokens: readonly TokenBalance[];
  readonly gaps: readonly BalanceGap[];
}

/**
 * - `expired`: the last good read is too old, or the local clock went back.
 * - `refresh-failed`: the newest refresh failed; the snapshot is from an earlier one.
 * - `bank-behind`: the node's bank was already old when it was read.
 */
export type StaleReason = "expired" | "refresh-failed" | "bank-behind";
export type LiveBalanceView =
  | { readonly status: "idle"; readonly address: null }
  | { readonly status: "loading"; readonly address: string }
  | { readonly status: "unavailable"; readonly address: string; readonly failure: BalanceGap }
  | { readonly status: "live"; readonly address: string; readonly snapshot: LiveBalanceSnapshot }
  | { readonly status: "stale"; readonly address: string; readonly snapshot: LiveBalanceSnapshot;
      readonly reasons: readonly StaleReason[]; readonly failure: BalanceGap | null };

/** A reply that must not be used. The message is the reason and carries no provider text. */
export class BalanceReplyError extends Error {
  constructor(readonly reason: BalanceFailureReason) { super(reason); }
}
const refuse = (reason: BalanceFailureReason = "invalid-response"): never => { throw new BalanceReplyError(reason); };

export const TOKEN_PROGRAM_IDS: Readonly<Record<TokenProgram, string>> = Object.freeze({
  "spl-token": SPL_TOKEN_PROGRAM.toBase58(),
  "token-2022": TOKEN_2022_PROGRAM.toBase58(),
});
export const CLOCK_SYSVAR = "SysvarC1ock11111111111111111111111111111111";
const SYSVAR_OWNER = "Sysvar1111111111111111111111111111111111111";
/** slot u64, epoch_start_timestamp i64, epoch u64, leader_schedule_epoch u64, unix_timestamp i64. */
const CLOCK_LENGTH = 40;

const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
/** Public clusters a loopback host must not lead to: mainnet and testnet. */
const REFUSED_GENESIS: readonly string[] = [
  "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d", "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY",
];

/**
 * Bytes asked for per account. Token accounts and the fixed-size mint extensions fit many times over.
 * Only free-form token metadata can be longer. Anybody can send a wallet a token with a huge
 * mint. Without this cut, that one mint could make the reply too large to read.
 */
export const ACCOUNT_SLICE = Object.freeze({ offset: 0, length: 4_096 });
const MAX_BASE64_LENGTH = Math.ceil(ACCOUNT_SLICE.length / 3) * 4;
const U64_MAX = (1n << 64n) - 1n;

/** The base58 form of exactly 32 bytes. Each byte value has only one such text, so a single decode is enough. */
export function isPublicAddress(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 44) return false;
  try { return decodeBase58(value).length === PUBLIC_KEY_LENGTH; } catch { return false; }
}

/** The admitted cluster behind a genesis hash. `loopback`: the endpoint is on this machine. */
export function genesisChain(value: unknown, loopback: boolean): { genesisHash: string; chain: LiveBalanceChain } {
  if (!isPublicAddress(value)) return refuse();
  if (value === DEVNET_GENESIS) return { genesisHash: value, chain: "solana-devnet" };
  // A local validator makes its own genesis: any hash that no public cluster has.
  if (loopback && !REFUSED_GENESIS.includes(value)) return { genesisHash: value, chain: "solana-localnet" };
  return refuse("wrong-cluster");
}

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** Lamports as the transport parsed them: a safe integer, or a bigint from the reply's own digits. */
function lamportsOf(value: unknown): bigint {
  if (isCount(value)) return BigInt(value);
  return typeof value === "bigint" && value >= 0n && value <= U64_MAX ? value : refuse();
}

/** `{ context: { slot }, value }`, from a bank no older than `minSlot`. */
function contextOf(reply: unknown, minSlot: number): { slot: number; value: unknown } {
  if (!isReadRecord(reply) || !isReadRecord(reply.context) || !isCount(reply.context.slot)
      || !Object.hasOwn(reply, "value")) return refuse();
  if (reply.context.slot < minSlot) return refuse("node-behind");
  return { slot: reply.context.slot, value: reply.value };
}

/** One account as the node reported it, cut to `ACCOUNT_SLICE`. */
export interface AccountImage {
  readonly owner: string;
  readonly lamports: bigint;
  readonly bytes: Uint8Array;
  /** The account is longer than the bytes that were asked for. */
  readonly cut: boolean;
}

function accountImage(value: unknown): AccountImage {
  if (!isReadRecord(value) || !isPublicAddress(value.owner) || typeof value.executable !== "boolean"
      || !Array.isArray(value.data) || value.data.length !== 2 || value.data[1] !== "base64") return refuse();
  const text: unknown = value.data[0];
  if (typeof text !== "string" || text.length > MAX_BASE64_LENGTH) return refuse();
  const bytes = Buffer.from(text, "base64");
  // Buffer skips characters it does not know: only a canonical text is the account's data.
  if (bytes.toString("base64") !== text || bytes.length > ACCOUNT_SLICE.length) return refuse();
  const full = bytes.length === ACCOUNT_SLICE.length;
  // `space` is the uncut size. An older node omits it. A full slice may then be a cut one.
  if (value.space !== undefined && (!isCount(value.space) || (full ? value.space < bytes.length : value.space !== bytes.length))) {
    return refuse();
  }
  return { owner: value.owner, lamports: lamportsOf(value.lamports), bytes: new Uint8Array(bytes),
    cut: full && value.space !== bytes.length };
}

/** `getBalance`. The node answers 0 both for an empty wallet and for one that does not exist. */
export function balanceReply(reply: unknown, minSlot: number): { slot: number; lamports: bigint } {
  const { slot, value } = contextOf(reply, minSlot);
  return { slot, lamports: lamportsOf(value) };
}

/** What the feed uses of a token account. */
interface HeldAccount {
  readonly mint: string;
  readonly owner: string;
  readonly amount: bigint;
  readonly frozen: boolean;
  readonly cpiGuard: boolean;
  readonly memoRequired: boolean;
  readonly unrecognised: readonly number[];
}

const ACCOUNT_STATE_OFFSET = 108;
/** Option tags of delegate, is_native and close_authority. */
const OPTION_OFFSETS: readonly number[] = [72, 109, 129];
/** A longer Token-2022 account holds its type at byte 165 (2 = token account), then the extension entries. */
const ACCOUNT_TYPE_TOKEN = 2;
const MULTISIG_LENGTH = 355;
const MEMO_TRANSFER = 8;
const CPI_GUARD = 11;
/** Extension types that belong on token accounts, then the highest type that the layout reference names. */
const TOKEN_ACCOUNT_TYPES: readonly number[] = [2, 5, 7, 8, 11, 13, 15, 17, 27];
const LAST_KNOWN_TYPE = 28;

/** Null unless the bytes are an initialized token account of `program`. */
function heldAccount(address: string, image: AccountImage, program: TokenProgram): HeldAccount | null {
  const { bytes } = image;
  if (image.cut || bytes.length < TOKEN_ACCOUNT_MIN_LENGTH) return null;
  if (bytes.length > TOKEN_ACCOUNT_MIN_LENGTH
      && (program === "spl-token" || bytes.length === MULTISIG_LENGTH || bytes[TOKEN_ACCOUNT_MIN_LENGTH] !== ACCOUNT_TYPE_TOKEN)) return null;
  const state = bytes[ACCOUNT_STATE_OFFSET];
  if (state !== 1 && state !== 2) return null;
  if (OPTION_OFFSETS.some(offset => new ByteReader(bytes.subarray(offset)).u32() > 1)) return null;
  const { mint, owner, amount } = decodeTokenAccount(address, bytes);

  let cpiGuard = false, memoRequired = false;
  const types: number[] = [];
  const entry = new ByteReader(bytes.subarray(TOKEN_ACCOUNT_MIN_LENGTH + 1));
  while (entry.remaining >= 2) {
    const type = entry.u16();
    if (type === 0) break;
    if (entry.remaining < 2) return null;
    const length = entry.u16();
    if (entry.remaining < length || types.includes(type)
        || (type <= LAST_KNOWN_TYPE && !TOKEN_ACCOUNT_TYPES.includes(type))) return null;
    types.push(type);
    const value = entry.bytes(length);
    if (type !== MEMO_TRANSFER && type !== CPI_GUARD) continue;
    if (length !== 1) return null;
    if (type === CPI_GUARD) cpiGuard = value[0] !== 0;
    else memoRequired = value[0] !== 0;
  }
  return { mint: mint.toBase58(), owner: owner.toBase58(), amount, frozen: state === 2, cpiGuard, memoRequired,
    unrecognised: types.filter(type => type > LAST_KNOWN_TYPE) };
}

/** One row of the owner's token account list, at the list's own slot. */
export interface ListedAccount {
  readonly address: string;
  readonly program: TokenProgram;
  readonly slot: number;
  readonly image: AccountImage;
  /** Null when the bytes could not be read. */
  readonly mint: string | null;
  readonly amount: bigint | null;
}

const byAddress = (a: { address: string }, b: { address: string }): number =>
  a.address < b.address ? -1 : a.address > b.address ? 1 : 0;

/** `getTokenAccountsByOwner` for one token program, by address. A row for another program or owner refuses the reply. */
export function ownedAccountsReply(reply: unknown, program: TokenProgram, viewed: string, minSlot: number): { slot: number; accounts: readonly ListedAccount[] } {
  const { slot, value } = contextOf(reply, minSlot);
  if (!Array.isArray(value)) return refuse();
  const accounts = value.map((row: unknown): ListedAccount => {
    if (!isReadRecord(row) || !isPublicAddress(row.pubkey)) return refuse();
    const image = accountImage(row.account);
    const held = heldAccount(row.pubkey, image, program);
    if (image.owner !== TOKEN_PROGRAM_IDS[program] || (held !== null && held.owner !== viewed)) return refuse();
    return { address: row.pubkey, program, slot, image, mint: held?.mint ?? null, amount: held?.amount ?? null };
  }).sort(byAddress);
  if (accounts.some((row, index) => row.address === accounts[index - 1]?.address)) return refuse();
  return { slot, accounts };
}

/**
 * The accounts one round reads, by address, and how many it leaves out. Balances above zero and
 * accounts that could not be read come first, so empty accounts are the first to be left out.
 */
export function chooseAccounts(listed: readonly ListedAccount[], limit: number): { chosen: readonly ListedAccount[]; omitted: number } {
  const ordered = [...listed].sort((a, b) => Number(a.amount === 0n) - Number(b.amount === 0n) || byAddress(a, b));
  const chosen = ordered.slice(0, limit).sort(byAddress);
  return { chosen, omitted: listed.length - chosen.length };
}

/** `getMultipleAccounts`: one entry per requested address, in request order. Null where no account exists. */
export function accountsReply(reply: unknown, count: number, minSlot: number): { slot: number; images: readonly (AccountImage | null)[] } {
  const { slot, value } = contextOf(reply, minSlot);
  if (!Array.isArray(value) || value.length !== count) return refuse();
  return { slot, images: value.map((account: unknown) => account === null ? null : accountImage(account)) };
}

/** Epoch and time of the bank at `slot`, from its Clock. A clock of another slot refuses the reply. */
export function bankClock(image: AccountImage | null | undefined, slot: number): { epoch: bigint; time: string } {
  if (!image || image.owner !== SYSVAR_OWNER || image.bytes.length !== CLOCK_LENGTH) return refuse();
  const reader = new ByteReader(image.bytes);
  const clockSlot = reader.u64();
  reader.i64();
  const epoch = reader.u64();
  reader.u64();
  const time = new Date(Number(reader.i64()) * 1_000);
  if (clockSlot !== BigInt(slot) || !(time.getTime() > 0)) return refuse();
  return { epoch, time: time.toISOString() };
}

/** An account in the bank read; `image` null means the bank has none at that address. */
export interface BankAccount { readonly slot: number; readonly image: AccountImage | null }
export interface BankRead {
  readonly epoch: bigint;
  readonly time: string;
  /** Undefined when the account was not read. */
  at(address: string): BankAccount | undefined;
}

const charges = (fee: TransferFeeTerms): boolean => fee.basisPoints > 0 && fee.maximumFee > 0n;
const terms = (fee: Token2022TransferFee): TransferFeeTerms => ({ basisPoints: fee.basisPoints, maximumFee: fee.maximumFee });

/** Pausable holds its authority (32 bytes, all zero when nobody has it), then a flag that is true for every byte but zero. */
const PAUSED_OFFSET = 32;

function pauseWarnings(mint: Token2022Mint): TradingWarning[] {
  if (!mint.extensions.some(extension => extension.name === "Pausable")) return [];
  const value = mint.undecoded.find(extension => extension.name === "Pausable")?.value;
  if (value?.length !== PAUSED_OFFSET + 1) return [{ code: "pausable", effect: "unknown" }];
  if (value[PAUSED_OFFSET] !== 0) return [{ code: "pausable", effect: "blocked" }];
  return value.some(byte => byte !== 0) ? [{ code: "pausable", effect: "restricted" }] : [];
}

function mintWarnings(mint: Token2022Mint, epoch: bigint): TradingWarning[] {
  const warnings: TradingWarning[] = [];
  if (mint.nonTransferable) warnings.push({ code: "non-transferable", effect: "blocked" });
  if (mint.defaultAccountState === "frozen") warnings.push({ code: "new-accounts-frozen", effect: "restricted" });
  if (mint.transferFeeConfig !== null) {
    const fee = token2022TransferFeeAt(mint.transferFeeConfig, epoch);
    const changeable = mint.transferFeeConfig.transferFeeConfigAuthority !== null;
    // A scheduled fee equal to the one in force changes nothing.
    const scheduled = fee.scheduled === null || (fee.scheduled.basisPoints === fee.current.basisPoints
      && fee.scheduled.maximumFee === fee.current.maximumFee) ? null : { ...terms(fee.scheduled), epoch: fee.scheduled.epoch };
    if (changeable || charges(fee.current) || (scheduled !== null && charges(scheduled))) {
      warnings.push({ code: "transfer-fee", effect: "restricted", current: terms(fee.current), scheduled, changeable });
    }
  }
  const hook = mint.transferHook;
  if (hook !== null && (hook.programId !== null || hook.authority !== null)) {
    warnings.push({ code: "transfer-hook", effect: "restricted", program: hook.programId?.toBase58() ?? null });
  }
  const delegate = mint.permanentDelegate?.delegate ?? null;
  if (delegate !== null) warnings.push({ code: "permanent-delegate", effect: "restricted", delegate: delegate.toBase58() });
  warnings.push(...pauseWarnings(mint));
  const types = mint.extensions.filter(extension => extension.name === null).map(extension => extension.type);
  if (types.length > 0) warnings.push({ code: "extension-unrecognised", effect: "unknown", types });
  return warnings;
}

function readMint(read: BankAccount | undefined, program: TokenProgram, epoch: bigint | null): { facts: TokenMintFacts; warnings: readonly TradingWarning[] } {
  // A classic mint has no extension area, so an unread one hides no rule.
  const without = (reason: Extract<TokenMintFacts, { status: "unavailable" }>["reason"]) => ({
    facts: { status: "unavailable" as const, reason },
    warnings: program === "spl-token" ? [] : [{ code: "restrictions-unknown" as const, effect: "unknown" as const }],
  });
  if (read === undefined || epoch === null) return without("not-read");
  const { image } = read;
  if (image === null) return without("missing");
  if (image.owner !== TOKEN_PROGRAM_IDS[program]) return without("unreadable");
  if (image.cut) return without("too-large");
  if (program === "spl-token" && image.bytes.length !== TOKEN_2022_MINT_BASE_LENGTH) return without("unreadable");
  let mint: Token2022Mint;
  // Anybody can send a wallet a token, so one bad mint must not hide the other balances.
  try { mint = readToken2022Mint(image.bytes); } catch { return without("unreadable"); }
  return {
    facts: { status: "observed", decimals: mint.decimals, slot: read.slot,
      extensions: mint.extensions.map(extension => extension.name ?? "unrecognised-" + extension.type) },
    warnings: mintWarnings(mint, epoch),
  };
}

const sameImage = (a: AccountImage | null, b: AccountImage): boolean =>
  a !== null && a.owner === b.owner && a.lamports === b.lamports && bytesEqual(a.bytes, b.bytes);

function tokenBalance(listed: ListedAccount, bank: BankRead | null, viewed: string): TokenBalance {
  const { address: account, program } = listed;
  // The bank read is the newer one. Without it, the list's own bytes are still an observation at the list's slot.
  const read = bank?.at(account) ?? { slot: listed.slot, image: listed.image };
  const reference = { account, program, slot: read.slot };
  if (read.slot === listed.slot && !sameImage(read.image, listed.image)) return { ...reference, status: "unreadable", reason: "inconsistent" };
  if (read.image === null || read.image.owner !== TOKEN_PROGRAM_IDS[program]) return { ...reference, status: "missing", reason: "closed" };
  const held = heldAccount(account, read.image, program);
  if (held === null) return { ...reference, status: "unreadable", reason: "layout" };
  if (held.owner !== viewed) return { ...reference, status: "missing", reason: "reassigned" };
  const mint = readMint(bank?.at(held.mint), program, bank?.epoch ?? null);
  const warnings: TradingWarning[] = [];
  if (held.frozen) warnings.push({ code: "account-frozen", effect: "blocked" });
  if (held.cpiGuard) warnings.push({ code: "cpi-guard", effect: "blocked" });
  if (held.memoRequired) warnings.push({ code: "memo-required", effect: "restricted" });
  if (held.unrecognised.length > 0) warnings.push({ code: "extension-unrecognised", effect: "unknown", types: held.unrecognised });
  return { ...reference, status: "observed", mint: held.mint, amount: held.amount, frozen: held.frozen,
    mintFacts: mint.facts, warnings: [...warnings, ...mint.warnings] };
}

function solBalance(quick: { slot: number; lamports: bigint } | null, wallet: BankAccount | undefined): SolBalance {
  if (wallet !== undefined) {
    const lamports = wallet.image?.lamports ?? 0n;
    if (quick !== null && quick.slot === wallet.slot && quick.lamports !== lamports) return { status: "unavailable", reason: "inconsistent" };
    return wallet.image === null ? { status: "missing", slot: wallet.slot }
      : { status: "observed", lamports, decimals: 9, slot: wallet.slot };
  }
  if (quick === null) return { status: "unavailable", reason: "not-read" };
  return quick.lamports === 0n ? { status: "unavailable", reason: "zero-unconfirmed" }
    : { status: "observed", lamports: quick.lamports, decimals: 9, slot: quick.slot };
}

export interface BalanceReads {
  readonly address: string;
  readonly chain: LiveBalanceChain;
  readonly genesisHash: string;
  readonly commitment: Commitment;
  readonly observedAt: string;
  /** `getBalance`, or null when it failed. */
  readonly quick: { readonly slot: number; readonly lamports: bigint } | null;
  /** Slots of the owner lists that succeeded: they also date an empty list. */
  readonly listSlots: readonly number[];
  readonly listed: readonly ListedAccount[];
  readonly bank: BankRead | null;
  readonly gaps: readonly BalanceGap[];
}

/** Put one round's reads together. Null when none of them observed anything about the wallet. */
export function balanceSnapshot(reads: BalanceReads): LiveBalanceSnapshot | null {
  const { bank } = reads;
  const sol = solBalance(reads.quick, bank?.at(reads.address));
  if (sol.status === "unavailable" && sol.reason === "not-read" && reads.listSlots.length === 0) return null;
  const tokens = reads.listed.map(listed => tokenBalance(listed, bank, reads.address));
  const slots = [
    ...(sol.status === "unavailable" ? [] : [sol.slot]),
    ...tokens.flatMap(token => token.status === "observed" && token.mintFacts.status === "observed"
      ? [token.slot, token.mintFacts.slot] : [token.slot]),
  ];
  // Nothing to date the snapshot by but the reads themselves: an empty list, or a zero that is not confirmed.
  if (slots.length === 0) slots.push(...reads.listSlots, ...(reads.quick === null ? [] : [reads.quick.slot]));
  const from = slots.reduce((a, b) => Math.min(a, b)), to = slots.reduce((a, b) => Math.max(a, b));
  return frozen({
    synthetic: false, source: "rpc", address: reads.address, chain: reads.chain, genesisHash: reads.genesisHash,
    commitment: reads.commitment, observedAt: reads.observedAt, bankTime: bank?.time ?? null,
    slots: { from, to }, coherent: from === to, coverage: reads.gaps.length === 0 ? "complete" : "partial",
    sol, tokens, gaps: [...reads.gaps],
  });
}

/** Why a kept snapshot must not be shown as live. Empty when nothing says so. */
export function staleReasons(snapshot: LiveBalanceSnapshot, failed: boolean, nowMs: number,
  limits: { readonly staleAfterMs: number; readonly maxBankLagMs: number }): readonly StaleReason[] {
  const age = nowMs - Date.parse(snapshot.observedAt);
  const lag = snapshot.bankTime === null ? 0 : Date.parse(snapshot.observedAt) - Date.parse(snapshot.bankTime);
  return [
    ...(failed ? ["refresh-failed" as const] : []),
    // Written so that a clock that is not a number, or went back, is not fresh.
    ...(age >= 0 && age <= limits.staleAfterMs ? [] : ["expired" as const]),
    ...(lag <= limits.maxBankLagMs ? [] : ["bank-behind" as const]),
  ];
}

/** Freeze a value built here (plain objects and arrays) so that readers can share it. */
export function frozen<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const part of Object.values(value)) frozen(part);
  }
  return value;
}
