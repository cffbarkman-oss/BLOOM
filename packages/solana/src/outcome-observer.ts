/**
 * Outcome observer: the read side of "Outcome unknown. Don't retry." (6 Dec 2026 #7, 8 Dec 2026
 * evening B2). It serves step D11 of the devnet rehearsal (docs/bark/backend/DEVNET-E2E-REHEARSAL.md).
 *
 * A signed transaction can lose its outcome: it was never broadcast, or its response was dropped.
 * Then only `recoveryVerdict` (scripts/frontier/devnet-e2e-rehearsal.mjs) may decide what happened.
 * This module decides nothing. It collects the evidence for that verdict through one injected read.
 * Its result is exactly the verdict's input: `{ lastValidBlockHeight, finalizedBlockHeight,
 * signatureStatus, balancesChanged }`.
 *
 * The three proofs, always read in this order:
 *
 * 1. Expiry. `getEpochInfo` at finalized commitment reads the block height and slot of one
 *    finalized bank. We call it the expiry bank. No height is ever requested at processed or
 *    confirmed commitment, so no such height can count. While the finalized height is not past
 *    `lastValidBlockHeight`, the transaction can still land: nothing else is read, and both other
 *    fields stay undefined.
 * 2. Status. `getSignatureStatuses` with `searchTransactionHistory: true`. A null entry counts as
 *    "not found" only when the answering bank is at or after the expiry bank. An older bank may not
 *    have seen the landing yet, so its null stays unknown (undefined).
 * 3. Balances. `getMultipleAccounts` at finalized commitment, with `minContextSlot` set to the expiry
 *    bank, compared exactly with a pre-drill snapshot taken before the transaction was signed. Any
 *    finalized bank from the expiry bank on holds every effect the transaction could have had.
 *
 * Expiry alone is never proof. The "not executed" shape (a null status with unchanged balances)
 * needs all three proofs. Even then, recoveryVerdict decides. A status and balances that disagree
 * come back as observed: recoveryVerdict stops on them (S5, notify Charlie).
 *
 * Failures are never evidence. A read that fails rejects with the caller's own error, unchanged.
 * A reply of the wrong shape throws OutcomeReadError. Neither one is ever read as "nothing there".
 *
 * Read-only by construction: the observer calls the injected read with the three methods above and
 * nothing else. It holds no transaction bytes, keys or signer, so it cannot send, resend, sign or
 * request funds. The caller owns the transport, the endpoint and the cluster check. Devnet and
 * localnet only. Preconditions: a recent-blockhash transaction (a durable nonce never expires by
 * height), and the `lastValidBlockHeight` returned together with the blockhash it was signed with.
 * Same-model review is not an audit; nothing here is cleared for real funds.
 */
import { decodeBase58, isBase58 } from "./base58.js";
import { isReadRecord } from "./read-transport-error.js";

/** The only JSON-RPC methods the observer calls. All three are reads. */
export type OutcomeReadMethod = "getEpochInfo" | "getSignatureStatuses" | "getMultipleAccounts";

/**
 * The injected read: one JSON-RPC request, resolving to the reply's `result` member (or rejecting).
 * The observer chooses the method and every parameter. The caller supplies the transport.
 */
export type OutcomeRead = (method: OutcomeReadMethod, params: readonly unknown[]) => Promise<unknown>;

/** One watched account's native balance. An account that does not exist holds 0 lamports. */
export interface WatchedBalance {
  readonly address: string;
  /** Exact lamports, a non-negative safe integer. A larger value is refused, never rounded. */
  readonly lamports: number;
}

/**
 * Native balances of the payer and the recipients, all read from one finalized bank. Watch the fee
 * payer. Any transaction that lands, even a failed one, moves its balance by the fee.
 */
export interface BalanceSnapshot {
  /** That bank's slot (the reply's `context.slot`). */
  readonly slot: number;
  readonly balances: readonly WatchedBalance[];
}

/**
 * A `getSignatureStatuses` entry, copied field by field. `err` is null on success and holds the
 * transaction error when it failed on-chain. It is absent when the node sent none, and success is
 * never assumed.
 */
export interface ObservedSignatureStatus {
  /** The slot the transaction landed in. */
  readonly slot: number;
  readonly confirmations: number | null;
  readonly confirmationStatus: "processed" | "confirmed" | "finalized" | null;
  readonly err?: unknown;
}

/** The transaction whose outcome was lost. */
export interface OutcomeAttempt {
  /** Its first signature (base58, 64 bytes), which is the transaction id. */
  readonly signature: string;
  /** Returned by `getLatestBlockhash` with the blockhash this transaction was signed with. */
  readonly lastValidBlockHeight: number;
  /** Payer and recipient balances, from `readBalanceSnapshot` before the transaction was signed. */
  readonly snapshot: BalanceSnapshot;
}

/**
 * Exactly the input of `recoveryVerdict`. An undefined field marks a proof that is not established.
 * The verdict then stops. Undefined is never read as null or false.
 */
export interface OutcomeObservation {
  readonly lastValidBlockHeight: number;
  readonly finalizedBlockHeight: number;
  /** The entry, null when a bank at or after the expiry bank has none, undefined when unknown. */
  readonly signatureStatus: ObservedSignatureStatus | null | undefined;
  /** Whether a watched balance differs from the snapshot, undefined when that is not proven. */
  readonly balancesChanged: boolean | undefined;
}

/** `getMultipleAccounts` answers at most this many addresses in one request. */
export const MAX_WATCHED_ACCOUNTS = 100;

/** A read whose reply has the wrong shape: the proof is unavailable, never empty. */
export class OutcomeReadError extends Error {
  constructor(readonly method: OutcomeReadMethod, problem: string) {
    super(method + " reply is malformed (" + problem + "); the proof is unavailable, never empty");
    this.name = "OutcomeReadError";
  }
}

const FINALIZED = "finalized";

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/**
 * A base58 string that decodes to exactly `bytes` bytes (an address has 32, a signature 64). The
 * length cap (44 or 88 characters) refuses a long string before decoding.
 */
function isEncoded(value: unknown, bytes: number, maxLength: number): value is string {
  return typeof value === "string" && value.length <= maxLength && isBase58(value)
    && decodeBase58(value).length === bytes;
}

function checkedAddresses(addresses: unknown): readonly string[] {
  if (!Array.isArray(addresses) || addresses.length === 0 || addresses.length > MAX_WATCHED_ACCOUNTS) {
    throw new TypeError("watched addresses must be a list of 1 to " + MAX_WATCHED_ACCOUNTS + " addresses");
  }
  const copied: unknown[] = [...addresses];
  copied.forEach((address, at) => {
    if (!isEncoded(address, 32, 44)) throw new TypeError("watched address " + at + " is not a base58 address");
    if (copied.indexOf(address) !== at) throw new TypeError("watched address " + at + " repeats an earlier one");
  });
  return Object.freeze(copied as string[]);
}

/** A frozen copy of a caller's snapshot. Every field is read once and checked. */
function checkedSnapshot(snapshot: unknown): BalanceSnapshot {
  const slot = isReadRecord(snapshot) ? snapshot.slot : undefined;
  const balances = isReadRecord(snapshot) ? snapshot.balances : undefined;
  if (!isCount(slot) || !Array.isArray(balances)) {
    throw new TypeError("the snapshot needs a slot and a list of balances");
  }
  const copied: unknown[] = [...balances];
  const addresses = checkedAddresses(copied.map(balance => isReadRecord(balance) ? balance.address : undefined));
  return Object.freeze({
    slot,
    balances: Object.freeze(addresses.map((address, at) => {
      const balance = copied[at];
      const lamports = isReadRecord(balance) ? balance.lamports : undefined;
      if (!isCount(lamports)) throw new TypeError("snapshot balance " + at + " is not a safe lamport count");
      return Object.freeze({ address, lamports });
    })),
  });
}

/** Proof 1: the block height and slot of one finalized bank. */
async function finalizedTip(read: OutcomeRead): Promise<{ slot: number; blockHeight: number }> {
  const result = await read("getEpochInfo", [{ commitment: FINALIZED }]);
  const slot = isReadRecord(result) ? result.absoluteSlot : undefined;
  const blockHeight = isReadRecord(result) ? result.blockHeight : undefined;
  if (!isCount(slot) || !isCount(blockHeight)) {
    throw new OutcomeReadError("getEpochInfo", "absoluteSlot and blockHeight must be safe counts");
  }
  // Every slot holds at most one block. A height past the slot means swapped or foreign fields.
  if (blockHeight > slot) throw new OutcomeReadError("getEpochInfo", "blockHeight is past absoluteSlot");
  return { slot, blockHeight };
}

/** An absent or null level stays null. recoveryVerdict never reads null as finalized. */
function commitmentLevel(value: unknown): ObservedSignatureStatus["confirmationStatus"] {
  if (value === undefined || value === null) return null;
  if (value === "processed" || value === "confirmed" || value === FINALIZED) return value;
  throw new OutcomeReadError("getSignatureStatuses", "confirmationStatus is not a commitment level");
}

/** Copies the fields recoveryVerdict and the evidence record use; the deprecated `status` is dropped. */
function copiedStatus(entry: unknown): ObservedSignatureStatus {
  if (!isReadRecord(entry)) throw new OutcomeReadError("getSignatureStatuses", "the entry is not an object");
  const { slot, confirmations, confirmationStatus, err } = entry;
  if (!isCount(slot)) throw new OutcomeReadError("getSignatureStatuses", "the entry slot is not a safe count");
  if (confirmations !== undefined && confirmations !== null && !isCount(confirmations)) {
    throw new OutcomeReadError("getSignatureStatuses", "confirmations is not a count");
  }
  // A transaction error is serialised as a name (string) or as an object; nothing else is one.
  if (err !== undefined && err !== null && typeof err !== "string" && !isReadRecord(err)) {
    throw new OutcomeReadError("getSignatureStatuses", "err is neither null, a string nor an object");
  }
  const copied = { slot, confirmations: confirmations ?? null, confirmationStatus: commitmentLevel(confirmationStatus) };
  return Object.freeze(err === undefined ? copied : { ...copied, err });
}

/** Proof 2: the status, searched through the history. A null counts only from the expiry bank on. */
async function statusSince(
  read: OutcomeRead,
  signature: string,
  expirySlot: number,
): Promise<ObservedSignatureStatus | null | undefined> {
  const result = await read("getSignatureStatuses", [[signature], { searchTransactionHistory: true }]);
  const context = isReadRecord(result) ? result.context : undefined;
  const slot = isReadRecord(context) ? context.slot : undefined;
  const value = isReadRecord(result) ? result.value : undefined;
  if (!isCount(slot)) throw new OutcomeReadError("getSignatureStatuses", "context.slot is not a safe count");
  if (!Array.isArray(value) || value.length !== 1) {
    throw new OutcomeReadError("getSignatureStatuses", "value must hold exactly one entry");
  }
  const entry: unknown = value[0];
  if (entry === null) return slot >= expirySlot ? null : undefined;
  return copiedStatus(entry);
}

/** Native balances of `addresses` from one finalized bank, in request order. */
async function finalizedBalances(
  read: OutcomeRead,
  addresses: readonly string[],
  minContextSlot: number | undefined,
): Promise<{ slot: number; lamports: readonly number[] }> {
  // Only lamports are compared, so no account data is fetched.
  const config = { commitment: FINALIZED, encoding: "base64", dataSlice: { offset: 0, length: 0 } };
  const result = await read("getMultipleAccounts", [
    [...addresses], minContextSlot === undefined ? config : { ...config, minContextSlot },
  ]);
  const context = isReadRecord(result) ? result.context : undefined;
  const slot = isReadRecord(context) ? context.slot : undefined;
  const value = isReadRecord(result) ? result.value : undefined;
  if (!isCount(slot)) throw new OutcomeReadError("getMultipleAccounts", "context.slot is not a safe count");
  if (!Array.isArray(value) || value.length !== addresses.length) {
    throw new OutcomeReadError("getMultipleAccounts", "value must hold one entry per address");
  }
  const lamports = value.map((account: unknown) => {
    if (account === null) return 0;
    const held = isReadRecord(account) ? account.lamports : undefined;
    if (!isCount(held)) throw new OutcomeReadError("getMultipleAccounts", "lamports is not a safe count");
    return held;
  });
  return { slot, lamports };
}

/** Proof 3: did a watched balance move after the snapshot? Read from the expiry bank on. */
async function changedSince(read: OutcomeRead, snapshot: BalanceSnapshot, expirySlot: number): Promise<boolean | undefined> {
  // A snapshot from the expiry bank or later may already hold the landing: comparing proves nothing.
  if (snapshot.slot >= expirySlot) return undefined;
  const now = await finalizedBalances(read, snapshot.balances.map(balance => balance.address), expirySlot);
  if (now.slot < expirySlot) return undefined;
  return now.lamports.some((lamports, at) => lamports !== snapshot.balances[at]!.lamports);
}

function observation(
  lastValidBlockHeight: number,
  finalizedBlockHeight: number,
  signatureStatus: ObservedSignatureStatus | null | undefined,
  balancesChanged: boolean | undefined,
): OutcomeObservation {
  return Object.freeze({ lastValidBlockHeight, finalizedBlockHeight, signatureStatus, balancesChanged });
}

/**
 * Reads the native balances of the payer and the recipients at finalized commitment, from one bank.
 * Take it before the transaction is signed; observeOutcome compares against it.
 */
export async function readBalanceSnapshot(read: OutcomeRead, addresses: readonly string[]): Promise<BalanceSnapshot> {
  if (typeof read !== "function") throw new TypeError("readBalanceSnapshot needs an injected read function");
  const watched = checkedAddresses(addresses);
  const { slot, lamports } = await finalizedBalances(read, watched, undefined);
  return Object.freeze({
    slot,
    balances: Object.freeze(watched.map((address, at) => Object.freeze({ address, lamports: lamports[at]! }))),
  });
}

/**
 * Collects the finalized proofs for a transaction whose outcome is unknown. Returns exactly the
 * input of recoveryVerdict. Input that is not well formed is refused before any read.
 */
export async function observeOutcome(read: OutcomeRead, attempt: OutcomeAttempt): Promise<OutcomeObservation> {
  if (typeof read !== "function") throw new TypeError("observeOutcome needs an injected read function");
  const signature = isReadRecord(attempt) ? attempt.signature : undefined;
  const lastValidBlockHeight = isReadRecord(attempt) ? attempt.lastValidBlockHeight : undefined;
  if (!isEncoded(signature, 64, 88)) throw new TypeError("the signature is not a base58 transaction signature");
  if (!isCount(lastValidBlockHeight)) throw new TypeError("lastValidBlockHeight is not a safe block height");
  const snapshot = checkedSnapshot(isReadRecord(attempt) ? attempt.snapshot : undefined);

  const tip = await finalizedTip(read);
  if (tip.blockHeight <= lastValidBlockHeight) {
    // It can still land, so a status or balance read now proves nothing yet.
    return observation(lastValidBlockHeight, tip.blockHeight, undefined, undefined);
  }
  const signatureStatus = await statusSince(read, signature, tip.slot);
  const balancesChanged = await changedSince(read, snapshot, tip.slot);
  return observation(lastValidBlockHeight, tip.blockHeight, signatureStatus, balancesChanged);
}
