/**
 * A minimal Solana JSON-RPC client.
 *
 * Typed history reads for the indexer and a strictly allow-listed read entrypoint for
 * projection sources. No write methods are exposed.
 *
 * No global fetch dependency: the fetch implementation is injected, so every test runs offline
 * against a recorded body and the network is the only thing left unverified.
 */

/** The subset of RPC transaction and ordering metadata the indexer consumes. */
export interface RpcTransactionLike {
  signature: string;
  /**
   * The wire format, when this transaction was sampled for it. Absent means unchecked - not legacy.
   * The fetcher samples rather than checking every transaction, because a version check costs a
   * second request and the distribution does not change per transaction.
   */
  version?: "legacy" | 0 | 1 | "unknown";
  slot: number;
  /** Zero-based position in the block, when known. Absent means unknown, not zero. */
  transactionIndex?: number;
  blockTime: number | null;
  transaction: { message: { accountKeys: string[] } };
  meta: { err: unknown; logMessages?: string[] | null; innerInstructions?: unknown } | null;
}

import { createSpareReads, type SendRead } from "./spare-read.js";
import { detectTransactionVersion, isReadRecord, readJsonRpcResult, ReadTransportError, type ReadFailureKind } from "@bark/solana";
import { paceAfterRefusal } from "./read-plan.js";

// The indexer's store is append-only: never mix provisional and finalized history reads.
const HISTORY_COMMITMENT = "finalized";

/** The most rows of the list that looks back after a spare. A node gives no more. */
const LOOK_BACK = 1_000;
/** The most requests one poll keeps in flight. A provider sees bursts of up to this many. */
const READ_AHEAD = 5;
/** The gap journal is read on every health check, so one process adds at most this many rows of loss. */
const MAX_LOSS_ROWS = 1_000;

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal; redirect?: "error" }) => Promise<{
  ok: boolean;
  status: number;
  /** The body as a stream, when the transport has one. Only a read with a spare looks at it. */
  body?: ReadableStream<Uint8Array> | null;
  text(): Promise<string>;
}>;

/** Backwards-compatible typed RPC classification over the common read transport error. */
export class RpcError extends ReadTransportError {
  public override readonly name = "RpcError";
  declare readonly historyGaps?: readonly (RpcHistoryGap | RpcLossGap)[];
}

interface RpcReadOptions {
  url: string;
  fetchImpl: FetchLike;
  signal?: AbortSignal;
  /** Retain private provider diagnostics for explicit debugging only. Defaults to false. */
  debug?: boolean;
  /** Learns of body bytes as they arrive. Set: an abort also closes a connection that stalled. */
  onBytes?: (count: number) => void;
  /** The provider refused the request because of its limits or its health. */
  onRefused?: () => void;
}

/** HTTP 429, the error codes that carry a limit in an HTTP 200, and "node is unhealthy". */
const REFUSALS: ReadonlySet<number> = new Set([429, -32_429, -32_005]);

function protocolError(options: RpcReadOptions, status: number, detail: unknown): RpcError {
  return new RpcError("invalid response", options.url, { status, debug: options.debug, detail });
}

/**
 * response.text(), but an abort always closes the connection. Node's fetch forgets its signal once
 * the headers are in and a major GC has run: a stalled text() then ignores the abort. Cancelling
 * our own reader does not depend on that.
 */
async function readBody(
  body: ReadableStream<Uint8Array>, signal: AbortSignal, onBytes: (count: number) => void,
): Promise<string> {
  const reader = body.getReader();
  const cancel = () => { reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const chunks: Uint8Array[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      // A cancelled read ends like a finished one. Half a body must not pass for a whole one.
      signal.throwIfAborted();
      if (done) return new TextDecoder().decode(Buffer.concat(chunks));
      chunks.push(value);
      onBytes(value.length);
    }
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

async function call(
  options: RpcReadOptions,
  body: { jsonrpc: "2.0"; id: number; method: string; params: unknown[] },
  strictRead = false,
): Promise<{ result: unknown; status: number }> {
  const { url, fetchImpl, signal, debug, onBytes } = options;
  signal?.throwIfAborted();
  let response: Awaited<ReturnType<FetchLike>>;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      ...(signal === undefined ? {} : { signal }),
      // A followed redirect would let an unapproved host supply the answer.
      redirect: "error",
    });
    signal?.throwIfAborted();
  } catch (detail) {
    signal?.throwIfAborted();
    throw new RpcError("transport failure", url, { debug, detail });
  }
  const status = response.status;
  if (REFUSALS.has(status)) options.onRefused?.();
  let text: string;
  try {
    text = onBytes && signal && response.body
      ? await readBody(response.body, signal, onBytes) : await response.text();
    signal?.throwIfAborted();
  } catch (detail) {
    signal?.throwIfAborted();
    throw new RpcError("transport failure", url, { status: response.status, debug, detail });
  }
  if (!response.ok) {
    throw new RpcError("HTTP failure", url, { code: status, status, debug, detail: text });
  }
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new RpcError("non-JSON response", url, { code: status, status, debug, detail: text });
  }
  // Legacy history reads retain their envelope compatibility; the new read entrypoint
  // requires the response to explicitly identify the request and protocol.
  if (strictRead && (!isReadRecord(payload) || payload.jsonrpc !== "2.0" || payload.id !== body.id)) {
    throw protocolError(options, status, payload);
  }
  const result = readJsonRpcResult(payload, body.id, (kind: ReadFailureKind, code) => {
    if (code !== undefined && REFUSALS.has(code)) options.onRefused?.();
    throw new RpcError(kind, url, { code, status, debug, detail: payload });
  });
  return { result, status };
}

const READ_METHODS: ReadonlySet<string> = new Set([
  "getSignaturesForAddress", "getTransaction", "getBlock", "getSlot", "getAccountInfo",
]);

/** Read-only projection request port. The source supplies endpoint policy, commitment,
 * limits and method-specific result validation. Unknown method names are refused before
 * invoking the transport; never follow redirects or retain provider diagnostics here.
 */
export async function readRpc(
  options: { url: string; fetchImpl: FetchLike; signal?: AbortSignal },
  method: string,
  params: unknown[],
): Promise<unknown> {
  if (!READ_METHODS.has(method)) throw new Error("RPC method not allowed");
  if (!Array.isArray(params)) throw new Error("Expected RPC parameter array");
  const { url, fetchImpl, signal } = options;
  try {
    const { result } = await call({ url, fetchImpl, signal }, {
      jsonrpc: "2.0", id: 1, method, params,
    }, true);
    return result;
  } catch (error) {
    // A caller-supplied AbortSignal may carry a private arbitrary reason.
    if (signal?.aborted) throw new RpcError("transport failure", url);
    throw error;
  }
}

const isSlot = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const isTime = (value: unknown): value is number | null => value === null ||
  (typeof value === "number" && Number.isSafeInteger(value));
const isAddress = (value: unknown): value is string => typeof value === "string" && value.length > 0;

export interface SignatureInfo {
  signature: string;
  slot: number;
  blockTime: number | null;
  err: unknown;
}

/** Recent signatures for an address, newest first. The request shape is part of the contract. */
export async function getSignaturesForAddress(
  options: RpcReadOptions & { address: string; limit?: number; before?: string },
): Promise<SignatureInfo[]> {
  const limit = Math.min(1000, Math.max(1, options.limit ?? 50));
  const params: unknown[] = [options.address, { limit, commitment: HISTORY_COMMITMENT }];
  if (options.before !== undefined) (params[1] as Record<string, unknown>).before = options.before;

  const { result, status } = await call(options,
    { jsonrpc: "2.0", id: 1, method: "getSignaturesForAddress", params });
  if (!Array.isArray(result)) throw protocolError(options, status, result);
  return result.map((entry: unknown) => {
    if (!isReadRecord(entry) || !isAddress(entry.signature) || !isSlot(entry.slot)
      || (entry.blockTime !== undefined && !isTime(entry.blockTime)) || !Object.hasOwn(entry, "err")) {
      throw protocolError(options, status, entry);
    }
    return {
      signature: entry.signature,
      slot: entry.slot,
      blockTime: entry.blockTime ?? null,
      err: entry.err,
    };
  });
}

/** One transaction, in the shape the indexer reads. Returns null when the node has no such record. */
export async function getTransaction(
  options: RpcReadOptions & { signature: string },
): Promise<RpcTransactionLike | null> {
  const { result, status } = await call(options, {
    jsonrpc: "2.0",
    id: 1,
    method: "getTransaction",
    params: [
      options.signature,
      { encoding: "json", maxSupportedTransactionVersion: 1, commitment: HISTORY_COMMITMENT },
    ],
  });

  if (result === null) return null;
  if (!isReadRecord(result) || !isSlot(result.slot) || !isTime(result.blockTime)
    || !isReadRecord(result.transaction) || !isReadRecord(result.transaction.message)) {
    throw protocolError(options, status, result);
  }

  // Raw JSON contains static account keys; loaded addresses follow them in
  // writable-then-readonly order. jsonParsed account-key objects already
  // contain the expanded list, so do not append those addresses twice.
  const message = result.transaction.message;
  const keys = message.accountKeys;
  if (!Array.isArray(keys) || !keys.every((key: unknown) => isAddress(key) || (isReadRecord(key) && isAddress(key.pubkey)))
    || (message.addressTableLookups != null && !Array.isArray(message.addressTableLookups))) {
    throw protocolError(options, status, result);
  }
  let accountKeys: string[] = keys.map((key) => typeof key === "string" ? key : key.pubkey);
  const meta = result.meta;
  if (meta !== null && (!isReadRecord(meta) || !Object.hasOwn(meta, "err")
    || (meta.logMessages != null && (!Array.isArray(meta.logMessages) || !meta.logMessages.every((line: unknown) => typeof line === "string"))))) {
    throw protocolError(options, status, result);
  }

  if (keys.every((key: unknown) => typeof key === "string") && meta !== null) {
    const loaded = meta.loadedAddresses;
    if (loaded !== undefined) {
      const isAddressList = (value: unknown): value is string[] =>
        Array.isArray(value) && value.every(isAddress);
      if (!isReadRecord(loaded) || !isAddressList(loaded.writable) || !isAddressList(loaded.readonly)) {
        throw protocolError(options, status, result);
      }
      accountKeys = accountKeys.concat(loaded.writable, loaded.readonly);
    } else if (meta.err === null && (message.addressTableLookups?.length ?? 0) > 0) {
      throw protocolError(options, status, result);
    }
  }

  return {
    signature: options.signature,
    slot: result.slot,
    // Some providers supply an explicit full-block index on the transaction
    // response. Never infer it from an account key, log or address-window index.
    ...(isSlot(result.transactionIndex) ? { transactionIndex: result.transactionIndex } : {}),
    blockTime: result.blockTime,
    transaction: { message: { accountKeys } },
    meta: meta === null ? null : {
      err: meta.err,
      logMessages: (meta.logMessages ?? null) as string[] | null,
      innerInstructions: meta.innerInstructions,
    },
  };
}

/**
 * Whether a transaction has all that indexing reads: a node can have it without its logs or time.
 * A delivered transaction is never read again, so a spare with less must not win: neither over a full
 * answer that is still coming, nor when that fails, because the next poll can still get it in full.
 */
function isComplete(transaction: RpcTransactionLike | null): boolean {
  const logs = transaction?.meta?.logMessages;
  return transaction?.blockTime != null && Array.isArray(transaction.meta?.innerInstructions)
    && logs != null && logs.length > 0 && !logs.includes("Log truncated");
}

/**
 * Read the block's ordered list of transaction signatures, not just the ones matching our
 * address. Some RPCs cannot serve the block; in that case keep the position unknown.
 */
async function getBlockPositions(
  options: RpcReadOptions & { slot: number },
): Promise<Map<string, number> | undefined> {
  try {
    const { result } = await call(options, {
      jsonrpc: "2.0",
      id: 1,
      method: "getBlock",
      params: [options.slot, { commitment: HISTORY_COMMITMENT, transactionDetails: "signatures", rewards: false }],
    });
    const signatures = isReadRecord(result) ? result.signatures : undefined;
    if (!Array.isArray(signatures)) return undefined;

    const positions = new Map<string, number>();
    for (const [index, signature] of signatures.entries()) {
      if (typeof signature !== "string" || signature.length === 0 || positions.has(signature)) return undefined;
      positions.set(signature, index);
    }
    return positions;
  } catch {
    options.signal?.throwIfAborted();
    return undefined;
  }
}

export interface RpcFetcherOptions {
  url: string;
  address: string;
  fetchImpl: FetchLike;
  /** Explicit opt-in to retaining private provider diagnostics. */
  debug?: boolean;
  /** How many recent signatures to scan per call. */
  limit?: number;
  /** How many signatures to remember, so a poll does not refetch them. */
  remember?: number;
  /** Maximum outstanding transaction signatures retained between polls. Default 1000. */
  maxUnresolved?: number;
  /** Total read attempts for one unresolved signature before expiry. Default 3. */
  maxReadAttempts?: number;
  /** Shared deadline for optional version/block metadata within a poll. Default 2000ms. */
  metadataTimeoutMs?: number;
  /**
   * How long a list or transaction read may be quiet before a spare copy of it is sent, while the
   * provider was fast until then. The first complete answer wins. See spare-read.ts for the cost.
   * Default: none, so a stalled read waits for the injected fetch to give up.
   */
  spareAfterMs?: number;
  /**
   * Check the wire format of one transaction in N by fetching it a second time as base64.
   * Zero disables sampling. A sample is a measurement of the stream, not a property of each trade.
   */
  versionSampleEvery?: number;
}

/** Refetchable evidence of unknown history, not a failed on-chain transaction. */
export interface RpcHistoryGap {
  signature: string;
  slot: number;
  reason: "fetch-unavailable" | "fetch-expired";
  attempts: number;
}

/** Rows between the slots that these name are lost, or with a null slot: an unknown number is missing. */
export interface RpcLossGap {
  slot: number | null;
  reason: "fetch-expired";
}

/** Diagnostics are separate from the delivered transactions (including for an empty batch). */
export type RpcFetchBatch = RpcTransactionLike[] & { readonly historyGaps?: readonly (RpcHistoryGap | RpcLossGap)[] };

export interface RpcFetcherStatus {
  unresolved: number;
  /** Number of expirations/evictions, including those whose details no longer fit the bounded cache. */
  expired: number;
  unknownIntervals: Array<{ from: number; to: number; status: "unknown" }>;
  /** The recent-window fetcher cannot certify the extent/completeness of history. */
  unknownExtent: true;
}

export interface RpcFetcher {
  fetchBatch(signal?: AbortSignal): Promise<RpcFetchBatch>;
  /** Signatures seen so far, for an operator to inspect. */
  seen(): number;
  status(): RpcFetcherStatus;
}

interface PendingRead extends SignatureInfo {
  attempts: number;
}

/** Recognized Solana TransactionError unit variants. Unrecognized values fall back to getTransaction. */
const UNIT_TX_ERRORS = new Set([
  "AccountInUse", "AccountLoadedTwice", "AccountNotFound", "ProgramAccountNotFound",
  "InsufficientFundsForFee", "InvalidAccountForFee", "AlreadyProcessed", "BlockhashNotFound",
  "CallChainTooDeep", "MissingSignatureForFee", "InvalidAccountIndex", "SignatureFailure",
  "InvalidProgramForExecution", "SanitizeFailure", "ClusterMaintenance", "AccountBorrowOutstanding",
  "WouldExceedMaxBlockCostLimit", "UnsupportedVersion", "InvalidWritableAccount",
  "WouldExceedMaxAccountCostLimit", "WouldExceedAccountDataBlockLimit", "TooManyAccountLocks",
  "AddressLookupTableNotFound", "InvalidAddressLookupTableOwner", "InvalidAddressLookupTableData",
  "InvalidAddressLookupTableIndex", "InvalidRentPayingAccount", "WouldExceedMaxVoteCostLimit",
  "WouldExceedAccountDataTotalLimit", "MaxLoadedAccountsDataSizeExceeded",
  "InvalidLoadedAccountsDataSizeLimit", "ResanitizationNeeded", "UnbalancedTransaction",
  "ProgramCacheHitMaxLimit",
]);
const UNIT_IX_ERRORS = new Set([
  "GenericError", "InvalidArgument", "InvalidInstructionData", "InvalidAccountData",
  "AccountDataTooSmall", "InsufficientFunds", "IncorrectProgramId", "MissingRequiredSignature",
  "AccountAlreadyInitialized", "UninitializedAccount", "UnbalancedInstruction", "ModifiedProgramId",
  "ExternalAccountLamportSpend", "ExternalAccountDataModified", "ReadonlyLamportChange",
  "ReadonlyDataModified", "DuplicateAccountIndex", "ExecutableModified", "RentEpochModified",
  "NotEnoughAccountKeys", "AccountDataSizeChanged", "AccountNotExecutable", "AccountBorrowFailed",
  "AccountBorrowOutstanding", "DuplicateAccountOutOfSync", "InvalidError", "ExecutableDataModified",
  "ExecutableLamportChange", "ExecutableAccountNotRentExempt", "UnsupportedProgramId", "CallDepth",
  "MissingAccount", "ReentrancyNotAllowed", "PrivilegeEscalation",
  "MaxAccountsDataAllocationsExceeded", "MaxAccountsExceeded", "MaxInstructionTraceLengthExceeded",
  "BuiltinProgramsMustConsumeComputeUnits", "ComputationalBudgetExceeded",
  "ProgramEnvironmentSetupFailure", "ProgramFailedToComplete", "ProgramFailedToCompile",
  "Immutable", "IncorrectAuthority", "BorshIoError", "AccountNotRentExempt", "InvalidAccountOwner",
  "ArithmeticOverflow", "UnsupportedSysvar", "IllegalOwner", "InvalidRealloc",
]);
const isU8 = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 255;
const isU32 = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 0xffff_ffff;

/** Strictly validated Solana TransactionError representation. Malformed/unknown values fall back to getTransaction. */
function isReverted({ err }: SignatureInfo): boolean {
  if (typeof err === "string") return UNIT_TX_ERRORS.has(err);
  if (!isReadRecord(err)) return false;
  const keys = Object.keys(err);
  if (keys.length !== 1) return false;
  const key = keys[0]!;
  const val = err[key];
  if (key === "InstructionError") {
    if (!Array.isArray(val) || val.length !== 2) return false;
    const [ix, inner] = val;
    if (!isU8(ix)) return false;
    if (typeof inner === "string") return UNIT_IX_ERRORS.has(inner);
    if (isReadRecord(inner)) {
      const innerKeys = Object.keys(inner);
      if (innerKeys.length !== 1) return false;
      const ik = innerKeys[0]!;
      if (ik === "Custom") return isU32(inner[ik]);
      if (ik === "BorshIoError") return typeof inner[ik] === "string";
    }
    return false;
  }
  if (key === "DuplicateInstruction") return isU8(val);
  if (key === "InsufficientFundsForRent" || key === "ProgramExecutionTemporarilyRestricted") {
    return isReadRecord(val) && Object.keys(val).length === 1 && isU8(val.account_index);
  }
  return false;
}

/** The listing already says that it reverted, and the indexer only counts those. Not worth a request. */
function revertedTransaction(entry: PendingRead): RpcTransactionLike {
  return {
    signature: entry.signature, slot: entry.slot, blockTime: entry.blockTime,
    transaction: { message: { accountKeys: [] } }, meta: { err: entry.err, logMessages: null },
  };
}

function gap(entry: PendingRead, reason: RpcHistoryGap["reason"]): RpcHistoryGap {
  return { signature: entry.signature, slot: entry.slot, reason, attempts: entry.attempts };
}

function withGaps<T extends object>(value: T, gaps: Array<RpcHistoryGap | RpcLossGap>): T {
  // Preserve the array/error's wire format. In-process read consumers explicitly inspect this
  // non-enumerable evidence before acknowledging a delivery, even when the array is empty.
  if (gaps.length > 0) Object.defineProperty(value, "historyGaps", { value: gaps });
  return value;
}

type Outcome<T> = { value: T } | { error: unknown };

/**
 * Send reads ahead, but hand outcomes out strictly in input order.
 *
 * Each call returns the next input's value, or throws its error. With `ahead` false it sends
 * at most that one read. With `ahead` true it first tops up the reads in flight to READ_AHEAD, less
 * the `extra` requests the provider may be busy with.
 * An input that `alone` names is never in flight with any other read. `read` learns whether
 * its request is part of a window, so it can pick the signal.
 *
 * Outcomes are settled as reads are sent, so an untaken one is never an unhandled rejection.
 * The caller takes one at a time and never more than there are inputs.
 */
function readInOrder<Input, T>(
  inputs: readonly Input[],
  read: (input: Input, ahead: boolean) => Promise<T>,
  alone: (input: Input) => boolean = () => false,
  extra: () => number = () => 0,
): (ahead: boolean) => Promise<T> {
  const untaken: Array<Promise<Outcome<T>>> = [];
  let sent = 0;
  const send = (ahead: boolean) => {
    untaken.push(read(inputs[sent]!, ahead).then((value) => ({ value }), (error: unknown) => ({ error })));
    sent += 1;
  };
  return async (ahead) => {
    if (untaken.length === 0 && (!ahead || alone(inputs[sent]!))) {
      send(false);
    } else if (ahead) {
      while (untaken.length < READ_AHEAD - extra() && sent < inputs.length && !alone(inputs[sent]!)) send(true);
    }
    const outcome = await untaken.shift()!;
    if ("error" in outcome) throw outcome.error;
    return outcome.value;
  };
}

/** Bound optional work for the entire poll, including a fetch/body reader that ignores abort. */
function metadataBudget(timeoutMs: number, parent?: AbortSignal) {
  const timeout = new AbortController();
  const signal = parent === undefined ? timeout.signal : AbortSignal.any([parent, timeout.signal]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    async read<T>(operation: (signal: AbortSignal) => Promise<T>): Promise<T | undefined> {
      parent?.throwIfAborted();
      if (timeout.signal.aborted) return undefined;
      timer ??= setTimeout(() => timeout.abort(), timeoutMs);
      let abort!: () => void;
      const stopped = new Promise<never>((_, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener("abort", abort, { once: true });
      });
      try {
        return await Promise.race([operation(signal), stopped]);
      } catch {
        // An optional metadata timeout is not a failed transaction. An outer cancellation is.
        parent?.throwIfAborted();
        return undefined;
      } finally {
        signal.removeEventListener("abort", abort);
      }
    },
    close() {
      clearTimeout(timer);
    },
  };
}

/**
 * A polling fetcher: look at recent finalized signatures, fetch the ones not seen, return them.
 *
 * This is a recent-window poll, not a complete backfill: if the process is down longer than the
 * window, those transactions are missed. Saying so is the whole reason this comment exists - a
 * backfill needs `before` pagination and a cursor that survives restarts, which is deployment work
 * and not something to imply by silence.
 */
export function createRpcFetcher(givenOptions: RpcFetcherOptions): RpcFetcher {
  const options = { ...givenOptions, fetchImpl: paceAfterRefusal(givenOptions.fetchImpl) };
  const seen = new Set<string>();
  const order: string[] = [];
  const remember = options.remember ?? 5_000;
  const maxUnresolved = options.maxUnresolved ?? 1_000;
  const maxReadAttempts = options.maxReadAttempts ?? 3;
  const metadataTimeoutMs = options.metadataTimeoutMs ?? 2_000;
  if (!Number.isSafeInteger(remember) || remember < 0) throw new RangeError("remember must be a nonnegative safe integer");
  if (!Number.isSafeInteger(maxUnresolved) || maxUnresolved < 1) throw new RangeError("maxUnresolved must be a positive safe integer");
  if (!Number.isSafeInteger(maxReadAttempts) || maxReadAttempts < 1) throw new RangeError("maxReadAttempts must be a positive safe integer");
  if (!Number.isSafeInteger(metadataTimeoutMs) || metadataTimeoutMs < 1 || metadataTimeoutMs > 2_147_483_647) {
    throw new RangeError("metadataTimeoutMs must be a positive integer timer delay");
  }
  const { spareAfterMs } = options;
  if (spareAfterMs !== undefined
    && (!Number.isSafeInteger(spareAfterMs) || spareAfterMs < 1 || spareAfterMs > 2_147_483_647)) {
    throw new RangeError("spareAfterMs must be a positive integer timer delay");
  }
  const spares = spareAfterMs === undefined ? undefined : createSpareReads(spareAfterMs);
  const read = <T>(signal: AbortSignal | undefined, send: SendRead<T>, complete: (value: T) => boolean) =>
    spares === undefined ? send(signal) : spares.read(signal, send, complete);
  const onRefused = spares?.refused;
  /** Rows of the last list, and the newest slot of any. A spare list with less must not replace a full one. */
  let lastLength = 0;
  let newestSlot = 0;
  /** A spare makes its poll late, and a spare list is newer than the one it replaces: rows can be missing
   * after this slot. It moves with every list until a spare is sent, and again after the look back. */
  let listedTo: number | undefined;
  let pendingListedTo: number | undefined;
  let pendingLastLength: number | undefined;
  let pendingNewestSlot: number | undefined;
  let pendingPageBoundary: PageBoundary | undefined;
  let pendingPageSigs: Set<string> | undefined;
  let sparesLookedBackFor = 0;
  let longListFailed = false;
  let recoveryUpperSlot: number | undefined;
  let recoveryUpperSigs: Set<string> | undefined;
  type PageBoundary = { readonly oldestSlot: number; readonly newestSlot: number; readonly sigs: ReadonlySet<string> };
  let inFlightRecoveryPages: PageBoundary[] | undefined;
  let inFlightPagesOverflow = false;
  let inFlightDelivered: Set<string> | undefined;
  /** Signatures delivered since the active spare episode began, bounded so small caches do not duplicate on recovery. */
  const episodeDelivered = new Set<string>();
  const trackEpisodeDelivered = (signature: string): void => {
    if (episodeDelivered.has(signature)) episodeDelivered.delete(signature);
    episodeDelivered.add(signature);
    while (episodeDelivered.size > LOOK_BACK * 2) {
      const oldest = episodeDelivered.values().next().value;
      if (oldest === undefined) break;
      episodeDelivered.delete(oldest);
    }
  };
  const seedEpisodeDelivered = (): void => {
    if (spares === undefined || spares.sent() === sparesLookedBackFor) return;
    if (episodeDelivered.size === 0) {
      for (const sig of seen) trackEpisodeDelivered(sig);
    }
  };
  let currentPageSigs = new Set<string>();
  /** Unread rows that a look back found, oldest first. They wait here for their turn. */
  const older = new Map<string, SignatureInfo>();
  const lost: RpcLossGap[] = [];
  let lossRows = 0;
  const recordRecoveryLoss = (): void => {
    if (lossRows >= MAX_LOSS_ROWS) return;
    lossRows += 1;
    lost.push({ slot: null, reason: "fetch-expired" });
  };
  const isKnown = (signature: string) => seen.has(signature) || expired.has(signature) || pending.has(signature);

  const readList = async (list: RpcReadOptions & { address: string; limit?: number }): Promise<SignatureInfo[]> => {
    const sparesBefore = spares?.sent() ?? 0;
    const rows = await read(list.signal, (signal, onBytes) => getSignaturesForAddress({ ...list, signal, onBytes, onRefused }),
      (spare) => spare.length >= lastLength && (spare[0]?.slot ?? 0) >= newestSlot);
    const spareSentDuring = (spares?.sent() ?? 0) > sparesBefore;
    if (spareSentDuring) seedEpisodeDelivered();
    const limit = list.limit ?? pageSize;
    const boundedRows = rows.length > limit ? rows.slice(0, limit) : rows;
    pendingLastLength = boundedRows.length;
    pendingNewestSlot = boundedRows[0]?.slot;
    if (boundedRows.length > 0 && !spareSentDuring && sparesLookedBackFor === (spares?.sent() ?? 0)) pendingListedTo = boundedRows[0]!.slot;
    const pageSigs = new Set(boundedRows.map((r) => r.signature));
    pendingPageSigs = pageSigs;
    pendingPageBoundary = boundedRows.length > 0
      ? { oldestSlot: boundedRows.at(-1)!.slot, newestSlot: boundedRows[0]!.slot, sigs: pageSigs }
      : undefined;
    return rows;
  };

  /**
   * Once per time of trouble, when the provider is fast again: one long list for the rows that the
   * normal ones may have missed. The fetcher does not wait for it. If it fails or does not reach back
   * far enough, an unknown number of rows is recorded as missing. After a failure there are no more
   * long lists: one that blocks a provider for long makes the next read quiet, which asks for another.
   */
  const commitPageContinuity = (): void => {
    const committedLastLength = pendingLastLength as number | undefined;
    if (committedLastLength !== undefined) lastLength = committedLastLength;
    const committedNewestSlot = pendingNewestSlot as number | undefined;
    if (committedNewestSlot !== undefined) newestSlot = Math.max(newestSlot, committedNewestSlot);
    const committedPageSigs = pendingPageSigs as Set<string> | undefined;
    if (committedPageSigs !== undefined) currentPageSigs = committedPageSigs;
    const committedBoundary = pendingPageBoundary as PageBoundary | undefined;
    if (committedBoundary !== undefined) {
      if (inFlightRecoveryPages !== undefined) {
        if (inFlightRecoveryPages.length < 64) {
          inFlightRecoveryPages.push(committedBoundary);
        } else {
          inFlightPagesOverflow = true;
        }
      }
      if (recoveryUpperSlot !== undefined && committedBoundary.newestSlot >= recoveryUpperSlot) {
        const continuous = committedBoundary.oldestSlot <= recoveryUpperSlot
          || [...committedBoundary.sigs].some((sig) => recoveryUpperSigs!.has(sig));
        if (!continuous) recordRecoveryLoss();
        recoveryUpperSlot = undefined;
        recoveryUpperSigs = undefined;
      }
    }
  };

  const lookBack = async (caller?: AbortSignal): Promise<void> => {
    if (spares === undefined || spares.sent() === sparesLookedBackFor) return;
    if (longListFailed) {
      const missed = spares.sent() - sparesLookedBackFor;
      sparesLookedBackFor = spares.sent();
      for (let i = 0; i < missed; i += 1) recordRecoveryLoss();
      episodeDelivered.clear();
      return;
    }
    if (spares.recovering()) return;
    sparesLookedBackFor = spares.sent();
    const from = listedTo;
    const newest = newestSlot;
    const deadline = new AbortController();
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        deadline.abort();
        reject(new Error("lookBack deadline"));
      }, spareAfterMs);
    });
    const pagesDuring: PageBoundary[] = [];
    inFlightRecoveryPages = pagesDuring;
    inFlightPagesOverflow = false;
    const deliveredDuring = new Set<string>();
    for (const sig of seen) {
      if (deliveredDuring.size >= LOOK_BACK) break;
      deliveredDuring.add(sig);
    }
    inFlightDelivered = deliveredDuring;
    const requestPromise = getSignaturesForAddress({
      url: options.url, address: options.address, limit: LOOK_BACK, fetchImpl: options.fetchImpl,
      signal: caller === undefined ? deadline.signal : AbortSignal.any([caller, deadline.signal]),
      onBytes() {}, onRefused,
    });
    requestPromise.catch(() => {});
    try {
      const rawRows = await Promise.race([requestPromise, timeoutPromise]);
      settled = true;
      const oversizedRecovery = rawRows.length > LOOK_BACK;
      const rows = oversizedRecovery ? rawRows.slice(0, LOOK_BACK) : rawRows;
      const recNewest = rows[0]?.slot;
      const recSigs = new Set(rows.map((r) => r.signature));
      const oldestFirst = [...rows].reverse();
      for (const row of oldestFirst) {
        if (
          (from === undefined || row.slot >= from)
          && !isKnown(row.signature)
          && !deliveredDuring.has(row.signature)
          && !episodeDelivered.has(row.signature)
          && older.size < LOOK_BACK
        ) {
          older.set(row.signature, row);
        }
      }
      if (!oversizedRecovery && oldestFirst.length === 0 && from === undefined && newest === 0 && !inFlightPagesOverflow) {
        return;
      }
      const reachedStart = from === undefined ? rows.length < LOOK_BACK : (oldestFirst.length > 0 && oldestFirst[0]!.slot <= from);
      if (!oversizedRecovery && oldestFirst.length > 0 && reachedStart && oldestFirst.at(-1)!.slot >= newest && older.size < LOOK_BACK) {
        if (recNewest !== undefined) {
          let chainOk = !inFlightPagesOverflow;
          let prevSlot = recNewest;
          let prevSigs: ReadonlySet<string> = recSigs;
          for (const page of pagesDuring) {
            if (!chainOk) break;
            if (page.newestSlot < prevSlot) continue;
            const linked = page.oldestSlot <= prevSlot || [...page.sigs].some((sig) => prevSigs.has(sig));
            if (!linked) {
              chainOk = false;
              break;
            }
            prevSlot = page.newestSlot;
            prevSigs = page.sigs;
          }
          if (chainOk) {
            recoveryUpperSlot = prevSlot;
            recoveryUpperSigs = new Set(prevSigs);
            return;
          }
        } else {
          return;
        }
      }
    } catch {
      if (!settled) longListFailed = true;
    } finally {
      clearTimeout(timer);
      if (inFlightRecoveryPages === pagesDuring) {
        inFlightRecoveryPages = undefined;
        inFlightPagesOverflow = false;
      }
      if (inFlightDelivered === deliveredDuring) inFlightDelivered = undefined;
      if (spares.sent() === sparesLookedBackFor) episodeDelivered.clear();
    }
    recordRecoveryLoss();
  };


  const sampleEvery = Math.max(0, Math.trunc(options.versionSampleEvery ?? 0));
  let sampled = 0;
  let inFlight: Promise<void> = Promise.resolve();
  let pending = new Map<string, PendingRead>();
  const expired = new Map<string, RpcHistoryGap>();
  let expiredCount = 0;
  let rejectedTransactionPoll = false;
  const pageSize = Math.min(1_000, Math.max(1, options.limit ?? 25));
  /** What the last poll was shown. The next listing must reach back to it, or rows in between were not. */
  let lastListing: SignatureInfo[] | undefined;
  let lastDropped = new Set<string>();

  const status = (): RpcFetcherStatus => {
    const slots = [...new Set([...pending.values(), ...expired.values()].map((entry) => entry.slot))].sort((a, b) => a - b);
    const unknownIntervals: RpcFetcherStatus["unknownIntervals"] = [];
    for (const slot of slots) {
      const last = unknownIntervals[unknownIntervals.length - 1];
      if (last !== undefined && slot - last.to <= 1) last.to = slot;
      else unknownIntervals.push({ from: slot, to: slot, status: "unknown" });
    }
    return { unresolved: pending.size + older.size, expired: expiredCount, unknownIntervals, unknownExtent: true };
  };

  const retainPending = (stage: Map<string, PendingRead>, newlyExpired: RpcHistoryGap[]): Array<RpcHistoryGap | RpcLossGap> => {
    // Keep the oldest outstanding signatures. If the bound is exhausted, record rather than
    // silently forget an evicted signature; a later window or explicit backfill can recover it.
    const sorted = [...stage.values()].sort((a, b) => a.slot - b.slot);
    pending = new Map(sorted.slice(0, maxUnresolved).map((entry) => [entry.signature, entry]));
    for (const entry of sorted.slice(maxUnresolved)) newlyExpired.push(gap(entry, "fetch-expired"));
    for (const signature of pending.keys()) older.delete(signature);
    for (const entry of newlyExpired) {
      older.delete(entry.signature);
      expired.set(entry.signature, entry);
      expiredCount = Math.min(Number.MAX_SAFE_INTEGER, expiredCount + 1);
    }
    // Remember bounded expiry tombstones independently of successful deliveries. If details
    // fall out of this cache, the cumulative count and unknown extent survive.
    while (expired.size > Math.max(remember, maxUnresolved)) {
      expired.delete(expired.keys().next().value!);
    }
    return [...[...pending.values()].map((entry) => gap(entry, "fetch-unavailable")), ...newlyExpired, ...lost.splice(0)];
  };

  /**
   * More new rows than the page shows: record the known skipped slot(s) and, once per process,
   * a null slot for unknownExtent. Strictly capped at MAX_LOSS_ROWS total rows per process.
   */
  let nullLossEmitted = false;
  const lossEvidence = (dropped: SignatureInfo[]): RpcLossGap[] => {
    const remaining = MAX_LOSS_ROWS - lossRows;
    if (remaining <= 0) return [];
    const rows: RpcLossGap[] = [];
    if (!nullLossEmitted) {
      nullLossEmitted = true;
      rows.push({ slot: null, reason: "fetch-expired" });
    }
    const skippedSlots = [...new Set(dropped.map((entry) => entry.slot))];
    for (const slot of skippedSlots) rows.push({ slot, reason: "fetch-expired" });
    const capped = rows.slice(0, remaining);
    lossRows += capped.length;
    return capped;
  };

  const poll = async (signal?: AbortSignal): Promise<RpcFetchBatch> => {
    signal?.throwIfAborted();
    const mayTakeOlder = !spares?.recovering();
    pendingListedTo = undefined;
    pendingLastLength = undefined;
    pendingNewestSlot = undefined;
    pendingPageBoundary = undefined;
    pendingPageSigs = undefined;
    // After the first poll, ask for one row more. It shows whether a page of only new rows starts
    // right after the last one, while keeping processing and retention strictly bounded.
    const asked = lastListing === undefined ? pageSize : Math.min(1_000, pageSize + 1);
    const rawListing = await readList({
      url: options.url,
      address: options.address,
      limit: asked,
      fetchImpl: options.fetchImpl,
      debug: options.debug,
      signal,
    });
    const bounded = rawListing.length > asked ? rawListing.slice(0, asked) : rawListing;
    const shown = new Set(lastListing?.map((entry) => entry.signature));
    const isKnown = (signature: string) =>
      shown.has(signature) || seen.has(signature) || expired.has(signature) || pending.has(signature) || older.has(signature);
    const skipForStage = (signature: string) =>
      seen.has(signature) || expired.has(signature) || pending.has(signature) || lastDropped.has(signature);
    const unseenInBounded: SignatureInfo[] = [];
    const seenInBounded = new Set<string>();
    for (const entry of bounded) {
      if (skipForStage(entry.signature) || seenInBounded.has(entry.signature)) continue;
      seenInBounded.add(entry.signature);
      unseenInBounded.push(entry);
    }
    const genuinelyNew = unseenInBounded.filter((entry) => !shown.has(entry.signature));
    const reShown = unseenInBounded.filter((entry) => shown.has(entry.signature));
    const signatures = [...genuinelyNew, ...reShown].slice(0, pageSize);
    const reachesBack = bounded.some(({ signature }) => isKnown(signature));
    const droppedUnseen = genuinelyNew.slice(pageSize).filter((entry) => !older.has(entry.signature));
    const oversizedUnseen = rawListing.length > asked
      ? rawListing.slice(asked).filter((entry) => !isKnown(entry.signature) && !seenInBounded.has(entry.signature))
      : [];
    if (droppedUnseen.length === 0 && oversizedUnseen.length > 0) droppedUnseen.push(oversizedUnseen[0]!);

    const stage = new Map(pending);
    if (mayTakeOlder) {
      let room = Math.max(0, READ_AHEAD - stage.size);
      for (const [signature, row] of older) {
        if (room <= 0) break;
        if (!seen.has(signature) && !expired.has(signature) && !stage.has(signature)) {
          stage.set(signature, { ...row, attempts: 0 });
          room -= 1;
        }
      }
    }
    for (const entry of [...signatures].reverse()) {
      if (seen.has(entry.signature) || expired.has(entry.signature) || stage.has(entry.signature)) continue;
      stage.set(entry.signature, { ...entry, attempts: 0 });
    }
    /** Transactions that need no request of their own. */
    const inHand = new Map<string, RpcTransactionLike>();
    for (const entry of stage.values()) if (isReverted(entry)) inHand.set(entry.signature, revertedTransaction(entry));
    const rows = [...stage.values()].sort((a, b) => a.slot - b.slot);
    const candidates = rows.filter((entry) => !inHand.has(entry.signature));
    // A node that is behind shows rows from before the last listing, and an empty answer shows nothing.
    const newer = bounded.length > 0 && bounded[0]!.slot >= (lastListing?.[0]?.slot ?? 0);
    // An address that had no rows is shown whole as long as the listing is not full.
    const overrun = lastListing !== undefined && newer && (
      droppedUnseen.length > 0 ||
      oversizedUnseen.length > 0 ||
      (!reachesBack && (lastListing.length > 0 || bounded.length >= asked))
    );
    /** Every row of this page is now delivered or pending, so the next poll starts from here. */
    const keepPage = (): RpcLossGap[] => {
      const lost = overrun ? lossEvidence(droppedUnseen) : [];
      if (newer) {
        lastListing = bounded;
        lastDropped = overrun ? new Set(droppedUnseen.map((entry) => entry.signature)) : new Set();
      }
      lastListing ??= bounded;
      return lost;
    };
    const newlyExpired: RpcHistoryGap[] = [];
    const transactions: RpcFetchBatch = [];
    let batchSampled = sampled;
    // Reads sent ahead stop when the caller cancels or when this poll ends without using them.
    const unused = new AbortController();
    const aheadSignal = signal === undefined ? unused.signal : AbortSignal.any([signal, unused.signal]);
    const metadata = metadataBudget(metadataTimeoutMs, aheadSignal);
    // After a rejected poll, read one at a time: a provider that refused a burst gets no second one.
    const mayReadAhead = !rejectedTransactionPoll;
    const failedRead = (entry: PendingRead) => {
      const failed = { ...entry, attempts: entry.attempts + 1 };
      if (failed.attempts >= maxReadAttempts) {
        stage.delete(entry.signature);
        newlyExpired.push(gap(failed, "fetch-expired"));
      } else {
        stage.set(entry.signature, failed);
      }
      return failed;
    };
    const nextTransaction = readInOrder(
      candidates,
      (entry, ahead) => read(ahead ? aheadSignal : signal, (readSignal, onBytes) => getTransaction({
        url: options.url, signature: entry.signature, fetchImpl: options.fetchImpl, debug: options.debug,
        signal: readSignal, onBytes, onRefused,
      }), isComplete),
      // A burst can fail as a whole: never let one spend the last attempt of a signature.
      (entry) => entry.attempts + 1 >= maxReadAttempts,
      spares?.extra,
    );
    try {
      // Probe first: a window opens only behind a completed read, and a failed read closes it.
      let ahead = false;
      for (const entry of rows) {
        const ready = inHand.get(entry.signature);
        let transaction: RpcTransactionLike | null;
        try {
          transaction = ready ?? await nextTransaction(ahead);
          // The outcome may have settled some time before the caller cancelled.
          signal?.throwIfAborted();
        } catch (error) {
          signal?.throwIfAborted();
          ahead = false;
          const failed = failedRead(entry);
          // Keep the original all-or-nothing behavior for a first ambiguous transport
          // failure, but retain *all* listed candidates even if the window advances.
          // On retry, isolate still-unavailable items so unrelated transactions proceed.
          if (!rejectedTransactionPoll && failed.attempts === 1 && failed.attempts < maxReadAttempts) {
            rejectedTransactionPoll = true;
            commitPageContinuity();
            const gaps = [...retainPending(stage, newlyExpired), ...keepPage()];
            throw error instanceof Error ? withGaps(error, gaps) : error;
          }
          continue;
        }
        if (transaction === null) {
          failedRead(entry);
          continue;
        }
        // one extra request in N, and the value is labelled as a sample rather than a census
        if (sampleEvery > 0 && batchSampled % sampleEvery === 0 && ready === undefined) {
          batchSampled += 1;
          try {
            const sample = await metadata.read((optionalSignal) => call({ ...options, onRefused, signal: optionalSignal }, {
              jsonrpc: "2.0",
              id: 1,
              method: "getTransaction",
              params: [entry.signature, { encoding: "base64", maxSupportedTransactionVersion: 1, commitment: HISTORY_COMMITMENT }],
            }));
            const raw = sample?.result;
            if (isReadRecord(raw) && Array.isArray(raw.transaction) && typeof raw.transaction[0] === "string") {
              const bytes = Uint8Array.from(Buffer.from(raw.transaction[0], "base64"));
              transaction.version = detectTransactionVersion(bytes).version;
            }
          } catch {
            signal?.throwIfAborted();
            // a failed sample leaves the version unchecked, which is the honest outcome
          }
        } else if (sampleEvery > 0) {
          batchSampled += 1;
        }
        transactions.push(transaction);
        if (ready === undefined) ahead = mayReadAhead;
      }
      // One block lookup per slot per poll, even for a single transaction: others from the
      // same slot may arrive in later polls. Keep block lookups local to each poll.
      const bySlot = new Map<number, RpcTransactionLike[]>();
      for (const transaction of transactions) {
        if (inHand.has(transaction.signature)) continue;
        const group = bySlot.get(transaction.slot);
        if (group === undefined) bySlot.set(transaction.slot, [transaction]);
        else group.push(transaction);
      }
      const nextPositions = readInOrder([...bySlot.keys()], (slot) => metadata.read((optionalSignal) => getBlockPositions({
        url: options.url, slot, fetchImpl: options.fetchImpl, debug: options.debug, signal: optionalSignal, onRefused,
      })));
      ahead = false;
      for (const group of bySlot.values()) {
        const positions = await nextPositions(ahead);
        ahead = mayReadAhead && positions !== undefined;
        if (positions === undefined) continue;
        for (const transaction of group) {
          const index = positions.get(transaction.signature);
          // A missing or contradictory signature position in an available block
          // is not independent confirmation of a provider's transaction index.
          if (index === undefined
              || (transaction.transactionIndex !== undefined && transaction.transactionIndex !== index)) {
            delete transaction.transactionIndex;
          } else {
            transaction.transactionIndex = index;
          }
        }
      }
    } finally {
      metadata.close();
      unused.abort();
    }
    // Only mark successful deliveries seen; expiry is explicit gap evidence, not a deliverable
    // transaction. On cancellation no staged deliveries or attempt changes are committed.
    signal?.throwIfAborted();
    if (pendingListedTo !== undefined) listedTo = Math.max(listedTo ?? 0, pendingListedTo);
    commitPageContinuity();
    for (const transaction of transactions) {
      stage.delete(transaction.signature);
      older.delete(transaction.signature);
      seen.add(transaction.signature);
      order.push(transaction.signature);
      if (inFlightDelivered !== undefined && inFlightDelivered.size < LOOK_BACK) {
        inFlightDelivered.add(transaction.signature);
      }
      if (spares !== undefined && spares.sent() > sparesLookedBackFor) {
        seedEpisodeDelivered();
        trackEpisodeDelivered(transaction.signature);
      }
    }
    sampled = batchSampled;
    let skipped = 0;
    while (order.length > remember) {
      const evicted = order.shift();
      if (evicted === undefined) break;
      if (remember >= currentPageSigs.size && currentPageSigs.has(evicted) && skipped < order.length) {
        order.push(evicted);
        skipped += 1;
        continue;
      }
      seen.delete(evicted);
    }
    rejectedTransactionPoll = false;
    return withGaps(transactions, [...retainPending(stage, newlyExpired), ...keepPage()]);
  };

  return {
    seen: () => seen.size,
    status,
    /** Serialize reads per fetcher; each caller gets its own result, rather than
     * duplicate deliveries. A failed or cancelled poll does not poison the queue.
     * A queued abort is checked before any provider work starts. */
    fetchBatch(signal?: AbortSignal): Promise<RpcFetchBatch> {
      const batch = inFlight.then(() => {
        signal?.throwIfAborted();
        return poll(signal);
      });
      inFlight = batch.then(() => { void lookBack(signal); }, () => undefined);
      return batch;
    },
  };
}
