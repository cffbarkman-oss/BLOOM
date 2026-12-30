import {
  ASSOCIATED_TOKEN_PROGRAM, ByteReader, bytesEqual, COMPUTE_BUDGET_PROGRAM_ID, detectTransactionVersion, isTokenProgram,
  NATIVE_SOL_MINT, PublicKey, readAddressLookupTableAccount, resolveMessageAccountKeys, SYSTEM_PROGRAM, toHex,
  type RpcAccountInfo,
} from "@bark/solana";
import { buildSellSimulation, classifySimulation, type SimulationResponse, type VerdictDetail } from "./honeypot.js";

/**
 * The simulation gate for marketplace and Jupiter trades, buys and sells.
 *
 * `gateTradeSimulation` simulates the exact unsigned transaction through an injected devnet port. It
 * then compares the outcome with what the user reviewed. Only a full match returns `ok: true`.
 * Everything else blocks the trade, and missing evidence is never read as a match.
 *
 * A match means, in the units of the review:
 * - Input asset: some of it left the user, and never more than `amount`.
 * - Output asset: at least `minOut` reached the user. Only the network fee is left out of that sum.
 * - SOL on top: network fee, rent and other lamports together stay within `totalLamports`.
 * - Other assets of the user: no net change at all.
 * - Token accounts of the user: owner, delegate, state and close authority are unchanged.
 * - Third parties: only reviewed venue fees gained the output asset. Everyone else who gained the input
 *   asset is reported. With `inputPoolAccounts` in the review, anyone outside it is refused.
 * - Stake and nonce accounts of the user: the transaction may not write to them.
 * - Bark: no account of Bark takes part. Its fee is zero.
 *
 * How it is judged. One simulateTransaction reply reports all balances before and after the run, taken
 * from a single bank. (Read in Agave 4.5, rpc.rs and transaction_balances.rs, and seen on public
 * devnet.) That reply gives authorities only for afterwards, so a read just before it supplies the
 * earlier ones. The same read shows which token accounts exist. A reply that leaves one out is noticed.
 *
 * SOL is one asset. The wallet's lamports, its wrapped SOL and the rent in its token accounts count
 * together, so wrapping, unwrapping and closing an account never look like a gain or a loss.
 *
 * What it cannot show:
 * - A simulation is no proof. The sent transaction runs later, against another state.
 * - A venue fee taken from the input asset looks just like the share of the pool. Unless the review names
 *   the pool accounts, `unlistedInput` lists both, so the fee is still unknown.
 * - A fee taken from an intermediate asset, on a route with several steps, is not reported.
 * - State inside other programs (listings, vote accounts) is not read. For that reason only System,
 *   token and reviewed venue programs may run at the top level.
 *
 * This module only reads. It holds no key, and it never signs or sends. Devnet only.
 */

/** The deadline for all reads of one check, and the longest time its result may be used. */
export const TRADE_SIMULATION_LIMITS = Object.freeze({ timeoutMs: 10_000, maxAgeSeconds: 30 });

/** What the user reviewed. A `MarketBuyTicket` from @bark/orderentry fits without a mapping. */
export interface ReviewedTrade {
  readonly network: "devnet";
  readonly side: "buy" | "sell";
  readonly quoteMint: string;
  readonly tokenMint: string;
  /** The most the trade may spend, in base units. A buy spends quoteMint, a sell spends tokenMint. */
  readonly amount: bigint;
  /** The least it must pay out, in base units of the other mint. Zero guarantees nothing and is refused. */
  readonly minOut: bigint;
  /** The most it may cost on top, in lamports: network fee, rent and tips. It excludes `amount`. */
  readonly totalLamports: bigint;
  readonly barkFeeBps: 0n;
  /** First Unix second at which the reviewed quote no longer holds. */
  readonly expiresAt: number;
}

/** A fee of the venue that the user reviewed. */
export interface ReviewedVenueFee {
  /** The account whose balance grows: a token account, or any account for SOL. */
  readonly account: string;
  readonly mint: string;
  /** The most it may gain, in base units of `mint`. */
  readonly maxAmount: bigint;
}

export interface TradeSimulationInput {
  readonly trade: ReviewedTrade;
  /** The user's wallet. It must be the fee payer and the only signer. */
  readonly wallet: string;
  /** The exact wire bytes that the wallet would sign, still with an all-zero signature. */
  readonly transaction: Uint8Array;
  /** The reviewed route's programs, which may run at the top level. At least one must run. */
  readonly venuePrograms: readonly string[];
  /**
   * Every venue fee paid in the output asset. An unlisted one blocks the trade. Fees in the input asset
   * may be listed as well. Their cap then holds too.
   */
  readonly venueFees?: readonly ReviewedVenueFee[];
  /**
   * Accounts of the reviewed pools that take the input asset: token accounts, or any account for SOL.
   * Take them from the reviewed route, never from the transaction. With this list, every other account that
   * gains the input asset must also be in `venueFees`. For SOL that includes rent of foreign accounts and tips.
   */
  readonly inputPoolAccounts?: readonly string[];
  /** The complete list of Bark fee destinations, token accounts included. */
  readonly barkFeeAccounts: readonly string[];
  /** The caller's clock, in whole Unix seconds. */
  readonly now: () => number;
}

/** The three read-only calls this gate makes. */
export type TradeSimulationCall =
  | { readonly method: "getGenesisHash"; readonly params: readonly [] }
  | { readonly method: "getMultipleAccounts"; readonly params: readonly [readonly string[], Readonly<Record<string, unknown>>] }
  | { readonly method: "simulateTransaction"; readonly params: readonly [string, Readonly<Record<string, unknown>>] };

/** A devnet JSON-RPC endpoint. The host supplies it and bounds the size of a reply. */
export interface TradeSimulationPort {
  /** One attempt, without retries. Resolves with the JSON-RPC `result` and rejects on an RPC error. */
  request(call: TradeSimulationCall, signal: AbortSignal): Promise<unknown>;
}

/** The trade is not what was reviewed, or it cannot be checked at all. */
export type TradeSimulationRefusal =
  | "invalid-review" | "expired" | "wrong-network" | "unsupported-transaction" | "wrong-wallet" | "unreviewed-program"
  | "bark-fee" | "simulation-failed" | "authority-change" | "unapproved-change" | "unapproved-debit" | "unreviewed-fee"
  | "insufficient-output";
/** There is no usable answer. That is never a pass. */
export type TradeSimulationGap =
  | "port-failed" | "timed-out" | "simulation-not-run" | "partial-reply" | "stale-state" | "clock-unusable";

export interface BlockedTrade {
  readonly ok: false;
  readonly status: "refused" | "unavailable";
  readonly reason: TradeSimulationRefusal | TradeSimulationGap;
  /** Fixed text. It never repeats text from the node. */
  readonly message: string;
  /** The account, mint or program concerned, when there is one. */
  readonly subject: string | null;
  /** The classifier's result when the run itself failed. `honeypotFactor` reads it. */
  readonly simulation: VerdictDetail | null;
}

/** What the simulated trade did, in base units. */
export interface SimulatedTradeChanges {
  /** Input asset that left the user. */
  readonly spent: bigint;
  /** Output asset that reached the user. For SOL it is net of everything but the network fee and rent. */
  readonly received: bigint;
  readonly costs: {
    readonly networkFee: bigint;
    /** Lamports added to the user's own token accounts, wrapped SOL excluded. Closing one returns them. */
    readonly accountRent: bigint;
    /** Lamports for anything else: rent of foreign accounts, tips, SOL fees outside `venueFees`. */
    readonly other: bigint;
    readonly total: bigint;
  };
  /** The reviewed venue fees with the amount each account gained. Other venue fees are unknown, not zero. */
  readonly venueFees: readonly { readonly account: string; readonly mint: string; readonly amount: bigint }[];
  /**
   * Accounts of others that gained the input asset and are not in `venueFees`. Each amount may be a pool
   * share or a venue fee. The gate cannot tell which. For SOL it may also be rent or a tip. With
   * `inputPoolAccounts` it is always empty, because such an account then blocks the trade.
   */
  readonly unlistedInput: readonly { readonly account: string; readonly amount: bigint }[];
  readonly barkFeeBps: 0n;
}

/** What is about to be signed. */
export interface TradeSimulationUse {
  readonly transaction: Uint8Array;
  readonly wallet: string;
  /** The genesis hash of the endpoint that will receive the transaction. */
  readonly genesisHash: string;
}

export type TradeRelease =
  | { readonly ok: true; readonly transaction: Uint8Array }
  | { readonly ok: false; readonly reason: "other-transaction" | "other-wallet" | "other-network" | "expired" | "clock-unusable" };

export interface MatchedTrade {
  readonly ok: true;
  readonly evidence: "simulated, not proof";
  readonly network: "devnet";
  readonly genesisHash: string;
  readonly wallet: string;
  /** The slot the simulation ran at. */
  readonly slot: number;
  readonly checkedAt: number;
  /** First Unix second at which this result no longer holds. */
  readonly expiresAt: number;
  readonly changes: SimulatedTradeChanges;
  /**
   * Call this right before the wallet prompt and use only the bytes it returns. It refuses other
   * bytes, another wallet, another network and a result that expired.
   */
  release(use: TradeSimulationUse): TradeRelease;
}

export type TradeSimulationResult = MatchedTrade | BlockedTrade;

const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const SYSTEM = SYSTEM_PROGRAM.toBase58();
const ASSOCIATED_TOKEN = ASSOCIATED_TOKEN_PROGRAM.toBase58();
const STAKE = "Stake11111111111111111111111111111111111111";
const JUPITER_ROUTER = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
const U64_MAX = (1n << 64n) - 1n;
const MAX_TRANSACTION_BYTES = 1232;
/** Agave's limit on the accounts of one transaction, and on one getMultipleAccounts call. */
const MAX_ACCOUNTS = 128;
const MAX_READ = 100;
const MAX_LIST = 64;

const TOKEN_ACCOUNT_LENGTH = 165;
const MINT_LENGTH = 82;
const MULTISIG_LENGTH = 355;
const NONCE_LENGTH = 80;
/** One byte past the token account: Token-2022 stores the kind of account there. */
const HEAD_LENGTH = TOKEN_ACCOUNT_LENGTH + 1;

/** Transfer and CreateAccountWithSeed. A swap needs no other System instruction at the top level. */
const SYSTEM_TAGS: readonly number[] = [2, 3];
/** InitializeAccount 1 to 3, Transfer, CloseAccount, TransferChecked, SyncNative, InitializeImmutableOwner. */
const TOKEN_TAGS: readonly number[] = [1, 3, 9, 12, 16, 17, 18, 22];

const GAPS: readonly string[] = ["port-failed", "timed-out", "simulation-not-run", "partial-reply", "stale-state", "clock-unusable"];
const SENTENCES: Readonly<Record<TradeSimulationRefusal | TradeSimulationGap, string>> = {
  "invalid-review": "The reviewed trade is incomplete or malformed.",
  "expired": "The reviewed quote expired. Review a new one.",
  "wrong-network": "This check runs on devnet only.",
  "unsupported-transaction": "This transaction cannot be checked, so it is blocked.",
  "wrong-wallet": "Your wallet must be the only signer and pay the fee.",
  "unreviewed-program": "The transaction runs something that is not part of this trade.",
  "bark-fee": "The transaction involves a Bark fee. Bark fees are zero.",
  "simulation-failed": "The trade failed in simulation.",
  "authority-change": "The trade would change who controls one of your accounts.",
  "unapproved-change": "The trade would change a balance you did not approve.",
  "unapproved-debit": "The trade would take more than you approved.",
  "unreviewed-fee": "The trade pays someone who is not in your review.",
  "insufficient-output": "The trade would pay out less than your minimum.",
  "port-failed": "The simulation service did not answer. Nothing was checked.",
  "timed-out": "The simulation took too long. Nothing was checked.",
  "simulation-not-run": "The simulation did not run. Nothing was checked.",
  "partial-reply": "The simulation reply is incomplete or contradicts the transaction.",
  "stale-state": "Your balances moved during the check. Run it again.",
  "clock-unusable": "The clock gave no usable time.",
};

/** Ends a check. It never leaves this module. */
class TradeBlock extends Error {
  constructor(readonly reason: TradeSimulationRefusal | TradeSimulationGap, readonly subject: string | null = null,
    readonly simulation: VerdictDetail | null = null) {
    super(reason);
  }
}

function refuseUnless(condition: unknown, reason: TradeSimulationRefusal | TradeSimulationGap, subject: string | null = null): asserts condition {
  if (!condition) throw new TradeBlock(reason, subject);
}

type Fields = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const isAmount = (value: unknown): value is bigint => typeof value === "bigint" && value >= 0n && value <= U64_MAX;

/** A base58 address of exactly 32 bytes in its canonical spelling. */
function isAddress(value: unknown): value is string {
  if (typeof value !== "string" || value.length < 32 || value.length > 44) return false;
  try {
    return new PublicKey(value).toBase58() === value;
  } catch {
    return false;
  }
}

const isDistinct = (list: readonly string[]): boolean => list.every((entry, at) => list.indexOf(entry) === at);

/** Distinct addresses. The value is already a private copy. */
function isAddressList(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= MAX_LIST && value.every(isAddress) && isDistinct(value);
}

/** A private copy of real bytes, or null. A proxy or a look-alike object is no byte array. */
function copyBytes(value: unknown): Uint8Array | null {
  return ArrayBuffer.isView(value) && value instanceof Uint8Array ? new Uint8Array(value) : null;
}

function readClock(now: () => number): number {
  let seconds: unknown;
  try {
    seconds = now();
  } catch {
    seconds = null;
  }
  refuseUnless(isCount(seconds), "clock-unusable");
  return seconds;
}

// ---- The review ----

interface Review {
  readonly wallet: string;
  readonly inputMint: string;
  readonly outputMint: string;
  readonly amount: bigint;
  readonly minOut: bigint;
  readonly totalLamports: bigint;
  readonly expiresAt: number;
  readonly venuePrograms: readonly string[];
  readonly venueFees: readonly ReviewedVenueFee[];
  /** Null when the review does not name them. */
  readonly inputPoolAccounts: readonly string[] | null;
  readonly barkFeeAccounts: readonly string[];
}

/** Reads every field once, into a private copy. Nothing the caller changes later has an effect. */
function readReview(input: TradeSimulationInput): { review: Review; transaction: Uint8Array; now: () => number } {
  const { trade, wallet, transaction, venuePrograms, venueFees, inputPoolAccounts, barkFeeAccounts, now } = input;
  const reviewed: unknown = structuredClone(trade);
  const programs: unknown = structuredClone(venuePrograms);
  const bark: unknown = structuredClone(barkFeeAccounts);
  const listed: unknown = venueFees === undefined ? [] : structuredClone(venueFees);
  const pools: unknown = inputPoolAccounts === undefined ? [] : structuredClone(inputPoolAccounts);
  const bytes = copyBytes(transaction);
  refuseUnless(isRecord(reviewed) && typeof now === "function" && isAddress(wallet) && bytes !== null, "invalid-review");

  const { network, side, quoteMint, tokenMint, amount, minOut, totalLamports, barkFeeBps, expiresAt } = reviewed;
  refuseUnless(network === "devnet", "wrong-network");
  refuseUnless(barkFeeBps === 0n, "bark-fee");
  refuseUnless((side === "buy" || side === "sell") && isAddress(quoteMint) && isAddress(tokenMint) && quoteMint !== tokenMint &&
    isAmount(amount) && amount > 0n && isAmount(minOut) && minOut > 0n && isAmount(totalLamports) && isCount(expiresAt), "invalid-review");
  // Without a list there is nothing to compare a Bark fee with, so an empty one is no evidence.
  refuseUnless(isAddressList(programs) && programs.length > 0 && isAddressList(bark) && bark.length > 0 && isAddressList(pools), "invalid-review");

  refuseUnless(Array.isArray(listed) && listed.length <= MAX_LIST, "invalid-review");
  const fees = listed.map((fee: unknown): ReviewedVenueFee => {
    refuseUnless(isRecord(fee) && isAddress(fee.account) && isAddress(fee.mint) && isAmount(fee.maxAmount), "invalid-review");
    return { account: fee.account, mint: fee.mint, maxAmount: fee.maxAmount };
  });
  refuseUnless(fees.every((fee, at) => !fees.slice(0, at).some(other => other.account === fee.account && other.mint === fee.mint)), "invalid-review");

  const [inputMint, outputMint] = side === "buy" ? [quoteMint, tokenMint] : [tokenMint, quoteMint];
  return {
    review: {
      wallet, inputMint, outputMint, amount, minOut, totalLamports, expiresAt, venuePrograms: programs, venueFees: fees,
      inputPoolAccounts: inputPoolAccounts === undefined ? null : pools, barkFeeAccounts: bark,
    },
    transaction: bytes, now,
  };
}

// ---- The transaction ----

interface Lookup {
  readonly accountKey: string;
  readonly writableIndexes: readonly number[];
  readonly readonlyIndexes: readonly number[];
}

interface UnsignedTransaction {
  readonly staticKeys: readonly string[];
  readonly readonlyUnsigned: number;
  /** Top-level programs, in order. */
  readonly programs: readonly string[];
  readonly lookups: readonly Lookup[];
}

/** Solana's compact-u16. The runtime accepts only the shortest form, and so does this. */
function compact(reader: ByteReader): number {
  let value = 0;
  for (let shift = 0; shift <= 14; shift += 7) {
    const byte = reader.u8();
    value += (byte & 0x7f) * 2 ** shift;
    if (byte < 0x80) {
      refuseUnless((byte !== 0 || shift === 0) && value <= 0xffff, "unsupported-transaction");
      return value;
    }
  }
  throw new TradeBlock("unsupported-transaction");
}

/** Whether a top-level instruction may be part of a swap. Token and System authority changes may not. */
function isReviewed(program: string, data: Uint8Array, venuePrograms: readonly string[]): boolean {
  if (program === COMPUTE_BUDGET_PROGRAM_ID) return true;
  if (program === SYSTEM) return data.length >= 4 && SYSTEM_TAGS.includes(new ByteReader(data).u32());
  if (isTokenProgram(program)) return data.length > 0 && TOKEN_TAGS.includes(data[0]!);
  // Create and CreateIdempotent. The third instruction moves tokens out of a nested account.
  if (program === ASSOCIATED_TOKEN) return data.length === 0 || (data.length === 1 && data[0]! <= 1);
  return venuePrograms.includes(program);
}

/** Decodes a legacy or v0 transaction in full. Anything it does not know is refused, never skipped. */
function readTransaction(bytes: Uint8Array, review: Review): UnsignedTransaction {
  try {
    return decodeTransaction(bytes, review);
  } catch (error) {
    throw error instanceof TradeBlock ? error : new TradeBlock("unsupported-transaction");
  }
}

function decodeTransaction(bytes: Uint8Array, review: Review): UnsignedTransaction {
  refuseUnless(bytes.length <= MAX_TRANSACTION_BYTES, "unsupported-transaction");
  const detected = detectTransactionVersion(bytes);
  refuseUnless(detected.version === "legacy" || detected.version === 0, "unsupported-transaction");
  const reader = new ByteReader(bytes);
  const signatures = compact(reader);
  refuseUnless(reader.bytes(signatures * 64).every(byte => byte === 0), "unsupported-transaction");
  if (detected.version === 0) reader.skip(1);

  const signers = reader.u8();
  const readonlySigned = reader.u8();
  const readonlyUnsigned = reader.u8();
  const list = <T>(read: () => T): T[] => Array.from({ length: compact(reader) }, read);
  const staticKeys = list(() => new PublicKey(reader.bytes(32)).toBase58());
  refuseUnless(signers === signatures && readonlySigned < signers && signers + readonlyUnsigned <= staticKeys.length, "unsupported-transaction");
  // Another signer could bind the user to terms that this check does not see.
  refuseUnless(signers === 1 && staticKeys[0] === review.wallet, "wrong-wallet");
  reader.skip(32); // the blockhash; the simulation checks its age

  const instructions = list(() => ({ program: reader.u8(), accounts: list(() => reader.u8()), data: reader.bytes(compact(reader)) }));
  const lookups = detected.version === "legacy" ? [] : list((): Lookup => ({
    accountKey: new PublicKey(reader.bytes(32)).toBase58(),
    writableIndexes: list(() => reader.u8()),
    readonlyIndexes: list(() => reader.u8()),
  }));
  refuseUnless(reader.remaining === 0, "unsupported-transaction");

  const total = lookups.reduce((sum, lookup) => sum + lookup.writableIndexes.length + lookup.readonlyIndexes.length, staticKeys.length);
  refuseUnless(total <= MAX_ACCOUNTS, "unsupported-transaction");
  const programs = instructions.map(({ program, accounts, data }) => {
    const address = staticKeys[program];
    refuseUnless(program > 0 && address !== undefined && accounts.every(account => account < total), "unsupported-transaction");
    refuseUnless(isReviewed(address, data, review.venuePrograms), "unreviewed-program", address);
    return address;
  });
  refuseUnless(programs.some(program => review.venuePrograms.includes(program)), "unreviewed-program");
  return { staticKeys, readonlyUnsigned, programs, lookups };
}

/** Every account of the transaction in runtime order, and whether the message may write to it. */
interface Accounts {
  readonly keys: readonly string[];
  readonly writable: readonly boolean[];
  readonly loaded: { readonly writable: readonly string[]; readonly readonly: readonly string[] };
}

function accountsOf(transaction: UnsignedTransaction, tables: readonly unknown[]): Accounts {
  const { staticKeys, readonlyUnsigned, lookups } = transaction;
  const read = lookups.map(({ accountKey }, at) => {
    try {
      return readAddressLookupTableAccount(accountKey, tables[at] as RpcAccountInfo);
    } catch {
      throw new TradeBlock("partial-reply", accountKey);
    }
  });
  const resolved = resolveMessageAccountKeys({ staticAccountKeys: staticKeys, addressTableLookups: lookups }, read);
  refuseUnless(resolved.status !== "invalid", "unsupported-transaction");
  refuseUnless(resolved.status === "resolved", "partial-reply");
  const { accountKeys: keys, loadedAddresses: loaded } = resolved;
  refuseUnless(isDistinct(keys), "unsupported-transaction");
  const firstReadonly = staticKeys.length - readonlyUnsigned;
  const writable = keys.map((_, at) => at < firstReadonly || (at >= staticKeys.length && at < staticKeys.length + loaded.writable.length));
  refuseUnless(writable.filter(Boolean).length <= MAX_READ, "unsupported-transaction");
  return { keys, writable, loaded };
}

// ---- What the node reports ----

/** An initialized token account. */
interface Holding {
  readonly mint: string;
  readonly owner: string;
  readonly amount: bigint;
}

interface AccountFacts {
  readonly kind: "absent" | "token" | "mint" | "system" | "other";
  /** The program that owns the account. Empty when there is no account. */
  readonly program: string;
  readonly lamports: bigint;
  readonly holding: Holding | null;
  /** Everything that decides who controls a token account or mint, as comparable text. Null otherwise. */
  readonly control: string | null;
  /** True for an account without data. */
  readonly empty: boolean;
  /** Keys whose signature can take the SOL out of a stake or nonce account. */
  readonly withdrawers: readonly string[];
}

const ABSENT: AccountFacts = { kind: "absent", program: "", lamports: 0n, holding: null, control: null, empty: true, withdrawers: [] };
/** The control text of a new token account: initialized, with no delegate and no close authority. */
const NEW_ACCOUNT_CONTROL = "none/0/1/none";

/** An optional key: a u32 tag, then 32 bytes. Bytes left behind an unset tag mean nothing. */
function optionalKey(bytes: Uint8Array, offset: number): string {
  const tag = new ByteReader(bytes.subarray(offset, offset + 4)).u32();
  refuseUnless(tag <= 1, "partial-reply");
  return tag === 0 ? "none" : toHex(bytes.subarray(offset + 4, offset + 36));
}

const u64At = (bytes: Uint8Array, offset: number): bigint => new ByteReader(bytes.subarray(offset, offset + 8)).u64();
const addressAt = (bytes: Uint8Array, offset: number): string => new PublicKey(bytes.subarray(offset, offset + 32)).toBase58();

/** The staker (who can split) and the withdrawer of a stake account, or the authority of a nonce account. */
function withdrawersOf(program: string, bytes: Uint8Array): string[] {
  const offsets = program === STAKE ? [12, 44] : program === SYSTEM && bytes.length === NONCE_LENGTH ? [8] : [];
  return offsets.map(offset => addressAt(bytes, offset));
}

function tokenKind(bytes: Uint8Array, space: unknown): "token" | "mint" | "other" {
  if (bytes.length === MINT_LENGTH) return "mint";
  if (bytes.length === TOKEN_ACCOUNT_LENGTH) return bytes[108] === 0 ? "other" : "token";
  if (bytes.length < HEAD_LENGTH || space === MULTISIG_LENGTH) return "other";
  const type = bytes[TOKEN_ACCOUNT_LENGTH];
  return type === 1 ? "mint" : type === 2 && bytes[108] !== 0 ? "token" : "other";
}

/** Reads one account of a reply. An account without lamports does not exist, however it is written. */
function readAccount(value: unknown): AccountFacts {
  if (value === null) return ABSENT;
  refuseUnless(isRecord(value) && isCount(value.lamports) && isAddress(value.owner) && Array.isArray(value.data), "partial-reply");
  const [text, encoding] = value.data as unknown[];
  refuseUnless(typeof text === "string" && encoding === "base64", "partial-reply");
  if (value.lamports === 0) return ABSENT;
  const binary = atob(text);
  refuseUnless(btoa(binary) === text, "partial-reply");
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  const program = value.owner;
  const plain = { program, lamports: BigInt(value.lamports), holding: null, control: null, empty: bytes.length === 0, withdrawers: withdrawersOf(program, bytes) };
  if (!isTokenProgram(program)) return { ...plain, kind: program === SYSTEM ? "system" : "other" };

  const kind = tokenKind(bytes, value.space);
  if (kind === "mint") return { ...plain, kind, control: optionalKey(bytes, 0) + "/" + optionalKey(bytes, 46) };
  if (kind === "other") return { ...plain, kind };
  return {
    ...plain, kind,
    holding: { mint: addressAt(bytes, 0), owner: addressAt(bytes, 32), amount: u64At(bytes, 64) },
    control: [optionalKey(bytes, 72), u64At(bytes, 121), bytes[108], optionalKey(bytes, 129)].join("/"),
  };
}

/** Splits `{ context, value }` and requires the slot. */
function readReply(reply: unknown): { slot: number; value: unknown } {
  refuseUnless(isRecord(reply) && isRecord(reply.context) && isCount(reply.context.slot), "partial-reply");
  return { slot: reply.context.slot, value: reply.value };
}

function readAccountList(reply: unknown, count: number): { slot: number; accounts: unknown[] } {
  const { slot, value } = readReply(reply);
  refuseUnless(Array.isArray(value) && value.length === count, "partial-reply");
  return { slot, accounts: value };
}

/** Lamports per account. A JSON number past the safe integers has lost digits and is no amount. */
function readLamports(value: unknown, count: number): bigint[] {
  refuseUnless(Array.isArray(value) && value.length === count, "partial-reply");
  return Array.from(value as unknown[], amount => {
    refuseUnless(isCount(amount), "partial-reply");
    return BigInt(amount);
  });
}

/** Token accounts by account position. An account the node does not list stays null. */
function readHoldings(value: unknown, count: number): (Holding | null)[] {
  refuseUnless(Array.isArray(value) && value.length <= count, "partial-reply");
  const holdings = Array.from({ length: count }, (): Holding | null => null);
  for (const row of value as unknown[]) {
    refuseUnless(isRecord(row) && isRecord(row.uiTokenAmount), "partial-reply");
    const { accountIndex: at, mint, owner, programId } = row;
    const { amount } = row.uiTokenAmount;
    refuseUnless(isCount(at) && at < count && holdings[at] === null && isAddress(mint) && isAddress(owner) &&
      isAddress(programId) && isTokenProgram(programId) && typeof amount === "string" && /^(?:0|[1-9][0-9]{0,19})$/u.test(amount), "partial-reply");
    const units = BigInt(amount);
    refuseUnless(units <= U64_MAX, "partial-reply");
    holdings[at] = { mint, owner, amount: units };
  }
  return holdings;
}

// ---- The comparison ----

/** One account at one moment. */
interface Side {
  readonly lamports: bigint;
  readonly holding: Holding | null;
  /** The wallet itself, or a token account that belongs to it at this moment. */
  readonly own: boolean;
}

/** One account of the transaction, before and after the simulated run. */
interface Effect {
  readonly address: string;
  readonly before: Side;
  readonly after: Side;
}

const sameHolding = (a: Holding | null, b: Holding | null): boolean =>
  a === b || (a !== null && b !== null && a.mint === b.mint && a.owner === b.owner && a.amount === b.amount);
const atLeastZero = (value: bigint): bigint => value > 0n ? value : 0n;
const sumOf = (effects: readonly Effect[], value: (effect: Effect) => bigint): bigint => effects.reduce((sum, effect) => sum + value(effect), 0n);

const tokensOf = (side: Side, mint: string): bigint => side.holding?.mint === mint ? side.holding.amount : 0n;
/** Units of a mint at one account. For SOL that is all of its lamports, wrapped or not. */
const unitsOf = (side: Side, mint: string): bigint => mint === NATIVE_SOL_MINT ? side.lamports : tokensOf(side, mint);
/** What one account adds to the user's side (`own`) or to everybody else's. */
const movedTo = (own: boolean, { before, after }: Effect, units: (side: Side) => bigint): bigint =>
  (after.own === own ? units(after) : 0n) - (before.own === own ? units(before) : 0n);

/** Whether the state after the run is needed. It is not for pools and the token accounts of others. */
function isWatched(facts: AccountFacts, wallet: string): boolean {
  return facts.kind === "token" ? facts.holding!.owner === wallet : facts.kind !== "other";
}

interface Snapshot {
  readonly slot: number;
  /** By account position. Null for an account the message cannot write to. */
  readonly facts: readonly (AccountFacts | null)[];
  readonly watched: readonly number[];
}

/**
 * Turns the reply into one effect per account, or refuses it. A reply counts only when it is complete:
 * it covers every account, the lamports add up, and no token account is missing on either side.
 */
function readEffects(value: Fields, accounts: Accounts, snapshot: Snapshot, wallet: string): { effects: Effect[]; fee: bigint } {
  const { keys, writable, loaded } = accounts;
  // A replaced blockhash means that the node ran another transaction than this one.
  refuseUnless(value.replacementBlockhash === undefined || value.replacementBlockhash === null, "partial-reply");
  if (loaded.writable.length + loaded.readonly.length > 0) {
    const reported = value.loadedAddresses;
    refuseUnless(isRecord(reported) && Array.isArray(reported.writable) && Array.isArray(reported.readonly), "partial-reply");
    const seen: unknown[] = [...reported.writable, null, ...reported.readonly];
    const expected = [...loaded.writable, null, ...loaded.readonly];
    refuseUnless(seen.length === expected.length && expected.every((address, at) => seen[at] === address), "partial-reply");
  }

  refuseUnless(isCount(value.fee), "partial-reply");
  const fee = BigInt(value.fee);
  const pre = readLamports(value.preBalances, keys.length);
  const post = readLamports(value.postBalances, keys.length);
  refuseUnless(post.reduce((sum, amount, at) => sum + amount - pre[at]!, 0n) === -fee, "partial-reply");
  const held = readHoldings(value.preTokenBalances, keys.length);
  const holds = readHoldings(value.postTokenBalances, keys.length);
  refuseUnless(Array.isArray(value.accounts) && value.accounts.length === snapshot.watched.length, "partial-reply");
  const watched = Array.from(value.accounts as unknown[], readAccount);

  const effects = keys.map((address, at): Effect => {
    const [had, has] = [held[at]!, holds[at]!];
    const ownAfter = at === 0 || has?.owner === wallet;
    // Anyone can send lamports to an address that becomes the user's token account in this run. Such a
    // gift counts as the user's from the start. It can neither block a trade nor look like income.
    const ownBefore = at === 0 || (had === null ? ownAfter : had.owner === wallet);
    const effect: Effect = {
      address,
      before: { lamports: pre[at]!, holding: had, own: ownBefore },
      after: { lamports: post[at]!, holding: has, own: ownAfter },
    };
    const was = snapshot.facts[at]!;
    if (was === null) {
      refuseUnless(pre[at] === post[at] && sameHolding(had, has), "partial-reply", address);
      return effect;
    }
    // The user's own accounts must be exactly as read before. For others the owner and mint are enough.
    refuseUnless(was.holding === null || had !== null, "partial-reply", address);
    refuseUnless(ownBefore || was.holding?.owner === wallet
      ? was.lamports === pre[at] && sameHolding(was.holding, had)
      : was.holding?.mint === had?.mint && was.holding?.owner === had?.owner, "stale-state", address);
    refuseUnless(had === null || has === null || had.owner === has.owner || !(ownBefore || ownAfter), "authority-change", address);

    const position = snapshot.watched.indexOf(at);
    if (position < 0) {
      // Not read afterwards. Such a token account may have been closed. It never appears or vanishes.
      refuseUnless((had === null) === (has === null) || (has === null && post[at] === 0n), "partial-reply", address);
      return effect;
    }
    const is = watched[position]!;
    refuseUnless(is.lamports === post[at] && sameHolding(is.holding, has), "partial-reply", address);
    if (at === 0) refuseUnless(is.kind === "system" && is.empty, "authority-change", address);
    // A closed account has no controller left. A new one must be the user's alone.
    const control = was.kind === is.kind ? was.control : is.kind === "token" && ownAfter ? NEW_ACCOUNT_CONTROL : is.control;
    refuseUnless(is.control === control, "authority-change", address);
    return effect;
  });
  return { effects, fee };
}

/** Compares the effects with the review. Returns what the trade did when all of it was approved. */
function compare(effects: readonly Effect[], networkFee: bigint, review: Review): SimulatedTradeChanges {
  const { inputMint, outputMint, amount, minOut, totalLamports, venueFees, inputPoolAccounts, barkFeeAccounts } = review;
  const isBark = (address: string | undefined): boolean => address !== undefined && barkFeeAccounts.includes(address);
  for (const { address, before, after } of effects) {
    refuseUnless(!isBark(address) && !isBark(before.holding?.owner) && !isBark(after.holding?.owner), "bark-fee", address);
  }

  const tokenChange = (mint: string): bigint => sumOf(effects, effect => movedTo(true, effect, side => tokensOf(side, mint)));
  for (const { before, after } of effects) {
    for (const side of [before, after]) {
      const mint = side.own ? side.holding?.mint : undefined;
      refuseUnless(mint === undefined || mint === inputMint || mint === outputMint || tokenChange(mint) === 0n, "unapproved-change", mint);
    }
  }

  // All SOL under the user's control, so the wallet plus its token accounts and their rent.
  const solChange = sumOf(effects, effect => movedTo(true, effect, side => side.lamports));
  const rentIn = (side: Side): bigint => side.lamports - tokensOf(side, NATIVE_SOL_MINT);
  const accountRent = sumOf(effects.slice(1), effect => effect.after.own ? atLeastZero(movedTo(true, effect, rentIn)) : 0n);

  const gained = (effect: Effect, mint: string): bigint => atLeastZero(movedTo(false, effect, side => unitsOf(side, mint)));
  const paid = venueFees.map(({ account, mint, maxAmount }) => {
    const recipient = effects.find(effect => effect.address === account);
    const fee = recipient === undefined ? 0n : gained(recipient, mint);
    refuseUnless(fee <= maxAmount, "unreviewed-fee", account);
    return Object.freeze({ account, mint, amount: fee });
  });
  const unlistedGains = (mint: string): Effect[] => effects.filter(effect => gained(effect, mint) > 0n &&
    !venueFees.some(fee => fee.account === effect.address && fee.mint === mint));
  // Pools gain the input asset, and so does whoever takes a fee from it. Only the review can tell them apart.
  const unlistedInput = unlistedGains(inputMint).filter(({ address }) => inputPoolAccounts?.includes(address) !== true);
  refuseUnless(inputPoolAccounts === null || unlistedInput.length === 0, "unreviewed-fee", unlistedInput[0]?.address);
  // Pools lose the output asset. Whoever else gains it was paid out of this trade.
  const unlisted = unlistedGains(outputMint);

  let spent = -tokenChange(inputMint);
  let received: bigint;
  let other: bigint;
  if (outputMint === NATIVE_SOL_MINT) {
    // Lamports do not say who paid them. SOL that others gained outside the reviewed fees is therefore a
    // cost of the user, inside the approved costs. It never counts as output.
    other = sumOf(unlisted, effect => gained(effect, NATIVE_SOL_MINT));
    received = solChange + networkFee;
    refuseUnless(other === 0n || networkFee + accountRent + other <= totalLamports, "unreviewed-fee", unlisted[0]?.address);
  } else {
    refuseUnless(unlisted.length === 0, "unreviewed-fee", unlisted[0]?.address);
    other = -solChange - networkFee;
    refuseUnless(other >= 0n, "unapproved-change", NATIVE_SOL_MINT);
    if (inputMint === NATIVE_SOL_MINT) {
      // Lamports past the approved amount are costs, whatever they were for.
      spent = other < amount ? other : amount;
      other -= spent;
    }
    received = tokenChange(outputMint);
  }
  const total = networkFee + accountRent + other;
  refuseUnless(spent > 0n, "unapproved-change", inputMint);
  refuseUnless(spent <= amount, "unapproved-debit", inputMint);
  refuseUnless(total <= totalLamports, "unapproved-debit", NATIVE_SOL_MINT);
  refuseUnless(received >= minOut, "insufficient-output", outputMint);
  return Object.freeze({
    spent, received, costs: Object.freeze({ networkFee, accountRent, other, total }), venueFees: Object.freeze(paid),
    unlistedInput: Object.freeze(unlistedInput.map(effect => Object.freeze({ account: effect.address, amount: gained(effect, inputMint) }))), barkFeeBps: 0n,
  });
}

// ---- The gate ----

const TIMED_OUT = Symbol("timed out");

/** Hands `run` a reader that ends at the deadline, also when the port ignores its signal. */
async function withDeadline<T>(port: TradeSimulationPort, run: (ask: (call: TradeSimulationCall) => Promise<unknown>) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<typeof TIMED_OUT>(resolve => {
    timer = setTimeout(() => {
      resolve(TIMED_OUT);
      controller.abort();
    }, TRADE_SIMULATION_LIMITS.timeoutMs);
  });
  try {
    return await run(async call => {
      let reply: unknown;
      try {
        reply = await Promise.race([port.request(call, controller.signal), deadline]);
      } catch {
        throw new TradeBlock(controller.signal.aborted ? "timed-out" : "port-failed");
      }
      refuseUnless(reply !== TIMED_OUT && !controller.signal.aborted, "timed-out");
      try {
        return structuredClone(reply); // plain data from here on, each getter read once
      } catch {
        throw new TradeBlock("partial-reply");
      }
    });
  } finally {
    clearTimeout(timer);
  }
}

async function check(review: Review, bytes: Uint8Array, now: () => number, port: TradeSimulationPort): Promise<MatchedTrade> {
  const checkedAt = readClock(now);
  refuseUnless(checkedAt < review.expiresAt, "expired");
  const transaction = readTransaction(bytes, review);
  const { wallet, barkFeeAccounts } = review;

  const { slot, changes } = await withDeadline(port, async ask => {
    // The network comes first, so the transaction never reaches an endpoint outside devnet.
    const genesisHash = await ask({ method: "getGenesisHash", params: [] });
    refuseUnless(typeof genesisHash === "string", "partial-reply");
    refuseUnless(genesisHash === DEVNET_GENESIS, "wrong-network");

    const read = async (addresses: readonly string[], config: Fields) => readAccountList(
      await ask({ method: "getMultipleAccounts", params: [addresses, { encoding: "base64", commitment: "confirmed", ...config }] }), addresses.length);
    const tableKeys = transaction.lookups.map(lookup => lookup.accountKey);
    const tables = tableKeys.length === 0 ? [] : (await read(tableKeys, {})).accounts;
    const accounts = accountsOf(transaction, tables);
    const bark = accounts.keys.find(address => barkFeeAccounts.includes(address));
    refuseUnless(bark === undefined, "bark-fee", bark);

    const targets = accounts.keys.filter((_, at) => accounts.writable[at]);
    const snapshot = await read(targets, { dataSlice: { offset: 0, length: HEAD_LENGTH } });
    const known = snapshot.accounts.map(readAccount);
    const facts = accounts.keys.map(address => known[targets.indexOf(address)] ?? null);
    // A venue program can use the wallet's signature to empty these. No balance list says whose they are.
    const exposed = accounts.keys.find((_, at) => facts[at]?.withdrawers.includes(wallet) === true);
    refuseUnless(exposed === undefined, "unapproved-change", exposed);
    const watched = facts.flatMap((fact, at) => fact !== null && (at === 0 || isWatched(fact, wallet)) ? [at] : []);

    const [text, config] = buildSellSimulation(btoa(String.fromCharCode(...bytes)), "confirmed").params;
    const reply = await ask({ method: "simulateTransaction", params: [text, {
      ...config, minContextSlot: snapshot.slot, accounts: { encoding: "base64", addresses: watched.map(at => accounts.keys[at]!) },
    }] });
    const simulated = readReply(reply);
    refuseUnless(simulated.slot >= snapshot.slot, "stale-state");

    // A failure is put down to the token only when its own program refused.
    const traded = facts.find(fact => fact?.holding?.owner === wallet && fact.holding.mint === review.inputMint);
    const verdict = classifySimulation(reply as SimulationResponse, { tokenProgram: traded?.program ?? "", instructionPrograms: transaction.programs });
    if (verdict.verdict !== "ran-proceeds-unchecked") {
      throw new TradeBlock(verdict.verdict === "reverts" ? "simulation-failed" : "simulation-not-run", null, verdict);
    }
    const { effects, fee } = readEffects(simulated.value as Fields, accounts, { ...snapshot, facts, watched }, wallet);
    return { slot: simulated.slot, changes: compare(effects, fee, review) };
  });

  const expiresAt = Math.min(review.expiresAt, checkedAt + TRADE_SIMULATION_LIMITS.maxAgeSeconds);
  const lapsed = (): "expired" | "clock-unusable" | null => {
    let time: number;
    try {
      time = readClock(now);
    } catch {
      return "clock-unusable";
    }
    return time < checkedAt ? "clock-unusable" : time >= expiresAt ? "expired" : null;
  };
  const late = lapsed();
  if (late !== null) throw new TradeBlock(late);

  const release = (use: TradeSimulationUse): TradeRelease => {
    const refuse = (reason: Extract<TradeRelease, { ok: false }>["reason"]): TradeRelease => Object.freeze({ ok: false, reason });
    let next: { bytes: Uint8Array | null; wallet: unknown; genesisHash: unknown };
    try {
      next = { bytes: copyBytes(use.transaction), wallet: use.wallet, genesisHash: use.genesisHash };
    } catch {
      return refuse("other-transaction");
    }
    if (next.bytes === null || !bytesEqual(next.bytes, bytes)) return refuse("other-transaction");
    if (next.wallet !== wallet) return refuse("other-wallet");
    if (next.genesisHash !== DEVNET_GENESIS) return refuse("other-network");
    const reason = lapsed();
    return reason === null ? Object.freeze({ ok: true, transaction: next.bytes }) : refuse(reason);
  };
  return Object.freeze({
    ok: true, evidence: "simulated, not proof", network: "devnet", genesisHash: DEVNET_GENESIS, wallet, slot, checkedAt, expiresAt, changes, release,
  });
}

/**
 * Simulates the exact unsigned transaction on devnet and compares it with the reviewed trade.
 *
 * It always resolves. Proceed only on `ok: true`, and then only with the bytes `release` returns. Any
 * other result blocks the trade and says why.
 */
export async function gateTradeSimulation(input: TradeSimulationInput, port: TradeSimulationPort): Promise<TradeSimulationResult> {
  let started = false;
  try {
    const { review, transaction, now } = readReview(input);
    started = true;
    return await check(review, transaction, now, port);
  } catch (error) {
    // Anything unforeseen blocks as well. It is a bad review at first, and a bad reply from then on.
    const block = error instanceof TradeBlock ? error : new TradeBlock(started ? "partial-reply" : "invalid-review");
    const { reason, subject, simulation } = block;
    return Object.freeze({
      ok: false, status: GAPS.includes(reason) ? "unavailable" : "refused", reason, message: SENTENCES[reason], subject, simulation,
    });
  }
}

/** The part of a `JupiterRouterBuild` (@bark/pumpswap) that states the trade. */
export interface JupiterTradeBuild {
  readonly inputMint: string;
  readonly outputMint: string;
  /** Exact input and minimum output, as decimal text in base units. */
  readonly inAmount: string;
  readonly otherAmountThreshold: string;
  readonly swapMode: "ExactIn";
  readonly taker: string;
  readonly barkFeeBps: 0;
}

/**
 * Maps a Jupiter build onto the gate's input. The caller adds the transaction, the fee and pool lists
 * and the clock. Pass a build that `checkJupiterRouterBuild` accepted. Throws on malformed fields.
 */
export function reviewJupiterTrade(build: JupiterTradeBuild, review: Pick<ReviewedTrade, "side" | "totalLamports" | "expiresAt">):
  Pick<TradeSimulationInput, "trade" | "wallet" | "venuePrograms"> {
  const { inputMint, outputMint, inAmount, otherAmountThreshold, swapMode, taker, barkFeeBps } = build;
  const { side, totalLamports, expiresAt } = review;
  if (swapMode !== "ExactIn" || !Object.is(barkFeeBps, 0) || (side !== "buy" && side !== "sell")) throw new TypeError("invalid Jupiter trade");
  const units = (text: string): bigint => {
    if (typeof text !== "string" || !/^[1-9][0-9]{0,19}$/u.test(text)) throw new TypeError("invalid Jupiter amount");
    return BigInt(text);
  };
  const [quoteMint, tokenMint] = side === "buy" ? [inputMint, outputMint] : [outputMint, inputMint];
  return {
    trade: {
      network: "devnet", side, quoteMint, tokenMint, amount: units(inAmount), minOut: units(otherAmountThreshold),
      totalLamports, barkFeeBps: 0n, expiresAt,
    },
    wallet: taker,
    venuePrograms: [JUPITER_ROUTER],
  };
}
