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
import { readBlock, type BlockRead } from "./block-read.js";
import { createPause, groupBySlot, paceAfterRefusal, planBlocks, planSingles, singlesCost, type SlotRows } from "./read-plan.js";

// The indexer's store is append-only: never mix provisional and finalized history reads.
const HISTORY_COMMITMENT = "finalized";

/** The most rows of the list that looks back after a spare. A node gives no more. */
const LOOK_BACK = 1_000;
/** The most requests one poll keeps in flight. A provider sees bursts of up to this many. */
const READ_AHEAD = 5;
/** Whole blocks are megabytes each: fewer at once. */
const BLOCKS_AHEAD = 3;
/** The most rows one signature listing returns. */
const MAX_LISTING = 1_000;
/** Rows that wait for a later poll are given up, with a gap, once they are this far behind: 5 minutes. */
const MAX_WAIT_SLOTS = 750;
/** The first block of a poll shows whether the provider serves blocks at all. */
const FIRST_BLOCK_MS = 2_000;
const OLDER_PAGE_MS = 2_000;
const MORE_BLOCKS_MS = 5_000;
/** The gap journal is read on every health check, so one process adds at most this many rows of loss. */
const MAX_LOSS_ROWS = 1_000;
/** Slots whose order is known to be unknown. A provider that serves no blocks at all adds every slot. */
const MAX_UNORDERED_SLOTS = 5_000;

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
  declare readonly historyGaps?: readonly RpcGap[];
  declare readonly waitingGaps?: readonly RpcWaitingGap[];
  declare readonly forgottenSlots?: readonly RpcSlotRange[];
  declare readonly outstanding?: () => Promise<RpcOutstanding>;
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
  options: RpcReadOptions & { address: string; limit?: number; before?: string; until?: string },
): Promise<SignatureInfo[]> {
  const limit = Math.min(1000, Math.max(1, options.limit ?? 50));
  const params: unknown[] = [options.address, { limit, commitment: HISTORY_COMMITMENT }];
  if (options.before !== undefined) (params[1] as Record<string, unknown>).before = options.before;
  if (options.until !== undefined) (params[1] as Record<string, unknown>).until = options.until;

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

  return result === null ? null : parseTransaction(options, status, options.signature, result);
}

/** The one validator of a transaction, whether it came alone or inside its block. */
function parseTransaction(
  options: RpcReadOptions, status: number, signature: string, result: unknown,
): RpcTransactionLike {
  if (!isReadRecord(result) || !isSlot(result.slot) || !isTime(result.blockTime)
    || !isReadRecord(result.transaction) || !isReadRecord(result.transaction.message)) {
    throw protocolError(options, status, result);
  }

  // Older compatible responses omit the signature list. An explicit list must identify the
  // transaction that was requested; never relabel another transaction as seen.
  if (Object.hasOwn(result.transaction, "signatures")) {
    const signatures = result.transaction.signatures;
    if (!Array.isArray(signatures) || signatures.length === 0 || signatures[0] !== signature) {
      throw protocolError(options, status, result);
    }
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
    signature,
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
 * Whether the indexer can judge it: a success without its time or its logs says nothing about trades,
 * and the indexer would only count it.
 */
function hasEvidence(entry: PendingRead, { meta, blockTime }: RpcTransactionLike): boolean {
  if (meta === null) return false;
  if (meta.err !== null) {
    // Only a recognized error proves a reverted transaction. It never does against a successful listing, or an answer that showed the success.
    return entry.err !== null && !isShown(entry.err) && isReverted({ ...entry, err: meta.err });
  }
  return blockTime !== null && (meta.logMessages?.length ?? 0) > 0 && !meta.logMessages!.includes("Log truncated");
}

/** The runtime itself cut the logs of this success. No later read brings more, so what is readable counts now. */
function isCutForGood({ meta, blockTime }: RpcTransactionLike): boolean {
  return meta !== null && meta.err === null && blockTime !== null && meta.logMessages?.includes("Log truncated") === true;
}

/**
 * Read the block's ordered list of transaction signatures, not just the ones matching our
 * address. Some RPCs cannot serve the block; in that case keep the position unknown. A list that is there
 * but malformed is no such case: it comes back empty, and so confirms no position of its slot at all.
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
    if (signatures == null) return undefined;
    if (!Array.isArray(signatures)) return new Map();

    const positions = new Map<string, number>();
    for (const [index, signature] of signatures.entries()) {
      if (typeof signature !== "string" || signature.length === 0 || positions.has(signature)) return new Map();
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
  /**
   * Also list and read the rows that a full page does not show, whole blocks at a time if needed.
   * Default false: they are lost, with a gap. A busy address then costs hundreds of megabytes per minute,
   * and whoever stores the result keeps many times more events.
   */
  catchUp?: boolean;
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
  /** The lost rows of this slot that some list had shown. Empty if it only bounds a stretch that was never listed. */
  signatures?: readonly string[];
}

/** What a batch, or the error of a failed poll, says about rows that it does not deliver. */
export type RpcGap = RpcHistoryGap | RpcLossGap;

/** The slot of rows that were listed but not asked for. A later poll reads them, or reports a loss. */
export interface RpcWaitingGap {
  slot: number;
  reason: "fetch-unavailable";
  /** These rows. A list of the slot without one of them is not whole, also for the next process. */
  signatures: readonly string[];
}

/** All slots from `from` to `to`. */
export interface RpcSlotRange {
  readonly from: number;
  readonly to: number;
}

/** What a fetcher learned after its last batch. */
export interface RpcOutstanding {
  /** Losses that no batch has reported. They are handed over once. */
  readonly historyGaps: readonly RpcLossGap[];
  /** The slots of all rows that wait now. */
  readonly waitingGaps: readonly RpcWaitingGap[];
  /** As on a batch. */
  readonly forgottenSlots?: readonly RpcSlotRange[];
}

/** Diagnostics are separate from the delivered transactions (including for an empty batch). */
export type RpcFetchBatch = RpcTransactionLike[] & {
  readonly historyGaps?: readonly RpcGap[];
  /** Delivered transactions without enough evidence to classify every trade. The runner persists these as gaps. */
  readonly incompleteGaps?: readonly RpcGap[];
  /**
   * By slot, the one list that the positions of this batch come from: signature to position. A store checks what it
   * has against it, because only the store still knows what an earlier process delivered.
   */
  readonly positionLists?: ReadonlyMap<number, ReadonlyMap<string, number>>;
  /**
   * With `catchUp` or `spareAfterMs`, and from the first row on that waits without them: the slots of all rows that
   * wait. Each poll replaces the last list.
   */
  readonly waitingGaps?: readonly RpcWaitingGap[];
  /**
   * Slots where some list had a row that is not delivered, and that no gap names. Handed over once, so that whoever stores
   * the batch gives no positions there after a restart. A new fetcher would accept a list that lacks the row.
   */
  readonly forgottenSlots?: readonly RpcSlotRange[];
  /**
   * On the same batches as `waitingGaps`, and for a caller that stops polling. A look back can end after its batch. This waits
   * for it, unless the signal of that poll is aborted, and says what no batch has said. It never rejects.
   * The reason of a cancelled poll carries it with any options, and it then also names the rows that this poll had listed.
   */
  readonly outstanding?: () => Promise<RpcOutstanding>;
};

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

/** No error that Solana writes, so only the transaction itself can say what became of it. */
const CONTRADICTED = "listed as reverted and as successful";
/** Nor is this. Its block or a single read has shown that it succeeded, but lacked something. No answer can take that back. */
const SUCCEEDED = "shown as successful";
/** Nor this. A single read has shown the success with all that counts, but its poll came to nothing. So another read like it is enough. */
const READ = "read as successful";
const isShown = (err: unknown): boolean => err === SUCCEEDED || err === READ;

/**
 * Two listings of one transaction, in whatever order they came. If they do not agree that it reverted, neither
 * proves it, and the transaction has to be read. Of two slots the later one counts, so that the row stays new.
 */
function combine(one: SignatureInfo, other: SignatureInfo): SignatureInfo {
  const sameErr = (one.err === null && other.err === null) || (isReverted(one) && isReverted(other));
  return {
    signature: one.signature, slot: Math.max(one.slot, other.slot), blockTime: one.blockTime ?? other.blockTime,
    err: sameErr ? one.err : [READ, SUCCEEDED].find((shown) => one.err === shown || other.err === shown) ?? CONTRADICTED,
  };
}

/** A lost row, or only the slot where a stretch of them ends. */
interface LostRow { slot: number; signature?: string }

/** The slots of these rows in their order, each with its named rows. */
function namesBySlot(rows: Iterable<LostRow>): Map<number, string[]> {
  const slots = new Map<number, Set<string>>();
  for (const { slot, signature } of rows) {
    const names = slots.get(slot) ?? new Set();
    if (signature !== undefined) names.add(signature);
    slots.set(slot, names);
  }
  return new Map([...slots].map(([slot, names]) => [slot, [...names]]));
}

/** What a poll did about more new rows than one page shows. Nothing of it counts until the poll ends. */
interface Burst {
  /** Rows whose transaction is already in hand. */
  taken: PendingRead[];
  /** Rows for a later poll. */
  left: PendingRead[];
  /** Rows given up. */
  dropped: PendingRead[];
  /** Slots that bound a stretch that was never listed. Also rows too old for the list that showed them. */
  unlisted: LostRow[];
  /** What the second listing showed, known rows included. */
  shown: SignatureInfo[];
  /** What came from the whole block of a slot, which can be nothing, and where everything in that block stands. */
  fromBlocks: Map<number, { received: RpcTransactionLike[]; positions: ReadonlyMap<string, number> }>;
}

/** One list of a block may lack a transaction. Its positions are then not those of another list. */
const agrees = (expected: ReadonlyMap<string, number | undefined>, positions: ReadonlyMap<string, number>) =>
  [...expected].every(([signature, delivered]) => {
    const now = positions.get(signature);
    return now !== undefined && (delivered === undefined || delivered === now);
  });

/** Whether a list has everything that the block of its slot showed, in the same order. It may have more, because a block can be short too. */
function follows(block: ReadonlyMap<string, number>, positions: ReadonlyMap<string, number>): boolean {
  let last = -1;
  for (const signature of block.keys()) {
    const position = positions.get(signature);
    if (position === undefined || position <= last) return false;
    last = position;
  }
  return true;
}

function gap(entry: PendingRead, reason: RpcHistoryGap["reason"]): RpcHistoryGap {
  return { signature: entry.signature, slot: entry.slot, reason, attempts: entry.attempts };
}

function withGaps<T extends object>(value: T, gaps: RpcGap[]): T {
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
    /** Close, and stop what is still being read. */
    end() {
      clearTimeout(timer);
      timeout.abort();
    },
  };
}

/**
 * A polling fetcher: look at recent finalized signatures, fetch the ones not seen, return them.
 *
 * This is a recent-window poll, not a complete backfill: if the process is down longer than the
 * window, those transactions are missed. Saying so is the whole reason this comment exists - a
 * backfill needs a cursor that survives restarts, which is deployment work and not something to
 * imply by silence. Between two polls of one process, `catchUp` also lists more new rows than the
 * window, and what cannot be read in time gets a gap (`readBurst`).
 *
 * The most requests of one poll: the listing, two per row of a full page (the transaction and its
 * position) and one version sample in `versionSampleEvery` rows of a page. Rows left over from earlier
 * polls come on top with two each: failed reads, and at most five a poll that a look back found or a later list or block
 * contradicted. So do spare copies and the list that looks back, which only a provider that was fast until then gets.
 */
export function createRpcFetcher(givenOptions: RpcFetcherOptions): RpcFetcher {
  let pollRequests = 0;
  const paced = paceAfterRefusal(givenOptions.fetchImpl);
  const fetchImpl: typeof paced = (...request) => {
    pollRequests += 1;
    return paced(...request);
  };
  const options = { ...givenOptions, fetchImpl };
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
  /** Unread rows that a look back found, oldest first, or that a later list or block contradicted. They wait here for their turn, five a poll. */
  const older = new Map<string, SignatureInfo>();
  const lost: RpcLossGap[] = [];
  /** Rows that the last look back reported as lost. They stay unread, so the next one shows them again. */
  let toldLate = new Set<string>();
  let lossRows = 0;
  let extentTold = false;
  let incompleteRows = 0;
  /** All rows of loss share one bound. If none has a null slot yet, the last one gets it: more is missing than they name. */
  const addLoss = (rows: RpcLossGap[], slot: number | null, signatures: readonly string[] = []): void => {
    let named: number | null = null;
    if (lossRows < MAX_LOSS_ROWS) {
      lossRows += 1;
      named = lossRows < MAX_LOSS_ROWS || extentTold ? slot : null;
      extentTold ||= named === null;
      rows.push({ slot: named, reason: "fetch-expired", ...named === null ? {} : { signatures } });
    }
    if (named === null && slot !== null && signatures.length > 0) forget(slot);
  };
  /** For `forgottenSlots` of the next batch. At the limit, which takes cancelled polls one after another, they become one range. */
  const forgotten: RpcSlotRange[] = [];
  const forget = (slot: number): void => {
    forgotten.push({ from: slot, to: slot });
    if (forgotten.length <= MAX_UNORDERED_SLOTS) return;
    const all = forgotten.splice(0);
    forgotten.push({ from: Math.min(...all.map(({ from }) => from)), to: Math.max(...all.map(({ to }) => to)) });
  };
  const recordRecoveryLoss = (slot: number | null = null, signatures: readonly string[] = []): void => addLoss(lost, slot, signatures);
  const isKnown = (signature: string) =>
    seen.has(signature) || expired.has(signature) || pending.has(signature) || waiting.has(signature);

  const readList = async (list: RpcReadOptions & { address: string; limit?: number }): Promise<SignatureInfo[]> => {
    const sparesBefore = spares?.sent() ?? 0;
    const received = await read(list.signal, (signal, onBytes) => getSignaturesForAddress({ ...list, signal, onBytes, onRefused }),
      (spare) => spare.length >= lastLength && (spare[0]?.slot ?? 0) >= newestSlot);
    // Providers are expected to list newest first. Decide continuity from the newest slot,
    // not from a first row that an out-of-order provider happened to put there.
    let rows = received;
    if (received.some((row, index) => index > 0 && row.slot > received[index - 1]!.slot)) {
      rows = [...received].sort((a, b) => b.slot - a.slot);
    }
    const spareSentDuring = (spares?.sent() ?? 0) > sparesBefore;
    if (spareSentDuring) seedEpisodeDelivered();
    const limit = list.limit ?? pageSize;
    if (rows.length > limit) {
      // Do not advance the cursor or schedule any read from a listing that ignored its limit.
      throw withGaps(protocolError(list, 200, "signature listing exceeds the requested limit"), lossEvidence([]));
    }
    pendingLastLength = rows.length;
    pendingNewestSlot = rows[0]?.slot;
    if (rows.length > 0 && !spareSentDuring && sparesLookedBackFor === (spares?.sent() ?? 0)) pendingListedTo = rows[0]!.slot;
    const pageSigs = new Set(rows.map((r) => r.signature));
    pendingPageSigs = pageSigs;
    pendingPageBoundary = rows.length > 0
      ? { oldestSlot: rows.at(-1)!.slot, newestSlot: rows[0]!.slot, sigs: pageSigs }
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
    let stop!: () => void;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        deadline.abort();
        reject(new Error("lookBack deadline"));
      }, spareAfterMs);
      // A transport that ignores its signal must not hold up a caller that stops.
      stop = () => reject(new Error("lookBack stopped"));
      caller?.addEventListener("abort", stop, { once: true });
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
      const rows = await Promise.race([requestPromise, timeoutPromise]);
      // A listing that ignored its limit is a failed one, so nothing in it is read.
      if (rows.length > LOOK_BACK) throw new Error("lookBack exceeds the requested limit");
      settled = true;
      const recNewest = rows[0]?.slot;
      const recSigs = new Set(rows.map((r) => r.signature));
      const oldestFirst = [...note(rows).values()].reverse();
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
      // Rows from before the last list are not read again. But one that no list had shown until now must not go unsaid.
      // Rows that wait since an earlier look back still get their turn.
      const late = oldestFirst.filter((row) => row.slot < (from ?? 0) && isLate(row) && !older.has(row.signature)
        && !deliveredDuring.has(row.signature) && !episodeDelivered.has(row.signature));
      const untold = namesBySlot(late.filter(({ signature }) => !toldLate.has(signature)));
      for (const [slot, signatures] of untold) recordRecoveryLoss(slot, signatures);
      toldLate = new Set(late.map(({ signature }) => signature));
      // The others that stay unread are from before the first page, or there was no room.
      for (const { signature, slot } of oldestFirst) {
        if (![older, toldLate, placed, deliveredDuring, episodeDelivered].some((named) => named.has(signature)) && !isKnown(signature)) forget(slot);
      }
      leave(oldestFirst);
      if (oldestFirst.length === 0 && from === undefined && newest === 0 && !inFlightPagesOverflow) {
        return;
      }
      const reachedStart = from === undefined ? rows.length < LOOK_BACK : (oldestFirst.length > 0 && oldestFirst[0]!.slot <= from);
      if (oldestFirst.length > 0 && reachedStart && oldestFirst.at(-1)!.slot >= newest && older.size < LOOK_BACK) {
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
      caller?.removeEventListener("abort", stop);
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
  const { catchUp = false } = options;
  if (typeof catchUp !== "boolean") throw new TypeError("catchUp must be true or false");
  let inFlight: Promise<void> = Promise.resolve();
  let pending = new Map<string, PendingRead>();
  const expired = new Map<string, RpcHistoryGap>();
  let expiredCount = 0;
  let rejectedTransactionPoll = false;
  const pageSize = Math.min(MAX_LISTING, Math.max(1, options.limit ?? 25));
  const samplesPerPoll = sampleEvery > 0 ? Math.max(1, Math.ceil(pageSize / sampleEvery)) : 0;
  /** A full page of new rows, each alone in its slot: the listing, a read and a position each, the samples. */
  const requestsPerPoll = 1 + 2 * pageSize + samplesPerPoll;
  /** What the last poll was shown. The next listing must reach back to it, or rows in between were not. */
  let lastListing: SignatureInfo[] | undefined;
  let lastDropped = new Set<string>();
  const onLastListing = (): Set<string> => new Set(lastListing?.map(({ signature }) => signature));
  /** The oldest slot of any page. Rows from before it are older than this fetcher. From then on, an unknown row is a late one. */
  let watchedFrom: number | undefined;
  const isLate = ({ signature, slot }: SignatureInfo) => slot >= (watchedFrom ?? 0) && !isKnown(signature) && !placed.has(signature);
  /** What the poll under way has listed and not settled, and the same of cancelled ones. No batch carries it. */
  let unsettled: SignatureInfo[] = [];
  const cutOff = new Map<string, SignatureInfo>();
  /** The end of the last listing, if a stretch behind it was not in the page. `open`: nor in any other list. */
  interface Stretch { slot: number; open: boolean }
  let unsettledStretch: Stretch | undefined;
  let cutStretch: Stretch | undefined;
  /** Only with `catchUp`: listed, not asked for yet. At most maxUnresolved, newest first. */
  let waiting = new Map<string, PendingRead>();
  /** Where recently delivered transactions stand, oldest first: at most max(remember, maxUnresolved) of them. */
  const placed = new Map<string, { slot: number; position: number | undefined; succeeded: boolean }>();
  /**
   * Rows that no delivery has settled, and that some listing called reverted or a block or a read has shown to be successful,
   * with all that is known about them. `delivered`: on the word of a listing alone, so a later list that says otherwise reopens it. Kept as long as anything else here
   * knows the row, because each of these can keep a later list from being heard.
   */
  const unverified = new Map<string, SignatureInfo & { delivered: boolean }>();
  /**
   * Slots with a delivered success of unknown position. A replay puts that one last, and what is stored stays as it is.
   * So nothing that comes later for such a slot may claim a position. Nor for a slot with a listed row that was forgotten, delivered
   * or not: a later list may lack that row or count it elsewhere, which nobody could tell then. All slots up to `unorderedTo` count as such.
   */
  const unordered = new Set<number>();
  let unorderedTo = -1;
  const leaveUnordered = (slot: number): void => {
    unordered.add(slot);
    for (const oldest of unordered) {
      if (unordered.size <= MAX_UNORDERED_SLOTS) break;
      unordered.delete(oldest);
      unorderedTo = Math.max(unorderedTo, oldest);
    }
  };
  /** Of these listed rows, those that nothing here names any more leave their slots without an order. */
  const leave = (rows: Iterable<{ signature: string; slot: number }>): void => {
    const page = onLastListing();
    for (const { signature, slot } of rows) {
      if (![page, placed, pending, waiting, older, expired, cutOff].some((named) => named.has(signature))) leaveUnordered(slot);
    }
  };
  /** The look backs under way, for `outstanding`. */
  let lookingBack: Promise<unknown> = Promise.resolve();
  const olderPages = createPause(300_000, 10_000);
  const wholeBlocks = createPause(300_000, 10_000);

  const status = (): RpcFetcherStatus => {
    const slots = [...new Set([...pending.values(), ...waiting.values(), ...expired.values()].map((entry) => entry.slot))].sort((a, b) => a - b);
    const unknownIntervals: RpcFetcherStatus["unknownIntervals"] = [];
    for (const slot of slots) {
      const last = unknownIntervals[unknownIntervals.length - 1];
      if (last !== undefined && slot - last.to <= 1) last.to = slot;
      else unknownIntervals.push({ from: slot, to: slot, status: "unknown" });
    }
    return { unresolved: pending.size + waiting.size + older.size, expired: expiredCount, unknownIntervals, unknownExtent: true };
  };

  const retainPending = (stage: Map<string, PendingRead>, newlyExpired: RpcHistoryGap[]): RpcGap[] => {
    // Keep the oldest outstanding signatures. If the bound is exhausted, record rather than
    // silently forget an evicted signature; a later window or explicit backfill can recover it.
    const sorted = [...stage.values()].sort((a, b) => a.slot - b.slot);
    pending = new Map(sorted.slice(0, maxUnresolved).map((entry) => [entry.signature, entry]));
    for (const entry of sorted.slice(maxUnresolved)) newlyExpired.push(gap(entry, "fetch-expired"));
    for (const signature of pending.keys()) older.delete(signature);
    retainExpired(newlyExpired);
    return [...[...pending.values()].map((entry) => gap(entry, "fetch-unavailable")), ...newlyExpired, ...lost.splice(0)];
  };

  const retainExpired = (entries: RpcHistoryGap[]): void => {
    for (const entry of entries) {
      older.delete(entry.signature);
      expired.set(entry.signature, entry);
      expiredCount = Math.min(Number.MAX_SAFE_INTEGER, expiredCount + 1);
    }
    // Remember bounded expiry tombstones independently of successful deliveries. If details
    // fall out of this cache, the cumulative count and unknown extent survive.
    for (const [signature, entry] of expired) {
      if (expired.size <= Math.max(remember, maxUnresolved)) break;
      expired.delete(signature);
      leave([entry]);
    }
  };

  /**
   * More new rows than the page shows: record the known skipped slot(s) and, once per process,
   * a null slot for unknownExtent. Strictly capped at MAX_LOSS_ROWS total rows per process.
   */
  let nullLossEmitted = false;
  const lossEvidence = (lostRows: Iterable<LostRow>): RpcLossGap[] => {
    const rows: RpcLossGap[] = [];
    if (!nullLossEmitted) addLoss(rows, null);
    nullLossEmitted = true;
    for (const [slot, signatures] of namesBySlot(lostRows)) addLoss(rows, slot, signatures);
    return rows;
  };

  /**
   * A listing, or a block, contradicts the one on whose word this row was delivered as reverted. So it is unread again, and waits
   * with the rows of a look back. Without room there it is told as lost. What the lists said stays on record until it is read: a poll
   * under way can still have it in hand as reverted, and takes it out of the rows that wait when it delivers it or fails.
   */
  const readAgain = (row: SignatureInfo): void => {
    if (older.size >= LOOK_BACK) {
      unverified.delete(row.signature);
      return recordRecoveryLoss(row.slot, [row.signature]);
    }
    unverified.set(row.signature, { ...row, delivered: false });
    if (seen.delete(row.signature)) order.splice(order.indexOf(row.signature), 1);
    older.set(row.signature, row);
  };

  /** A row with all that is on record about it. */
  const recall = (row: SignatureInfo, listings: ReadonlyMap<string, SignatureInfo>): SignatureInfo =>
    [listings, older, cutOff, unverified].reduce((known, from) => {
      const before = from.get(row.signature);
      return before === undefined ? known : combine(before, known);
    }, row);

  /**
   * One row per signature, with all that is known to be listed about it. A row that waits since a look back learns it too.
   * Every list goes through here before anything is concluded from what one of its rows says.
   */
  const note = (rows: Iterable<SignatureInfo>, listings = new Map<string, SignatureInfo>()): Map<string, SignatureInfo> => {
    for (const row of rows) {
      const { signature } = row;
      const now = recall(row, listings);
      listings.set(signature, now);
      if (older.has(signature)) older.set(signature, now);
      const before = unverified.get(signature);
      const delivered = before?.delivered === true;
      // One that was delivered is settled, and one that was given up already has its gap.
      if (before !== undefined || ((isReverted(now) || isShown(now.err)) && !seen.has(signature) && !expired.has(signature))) unverified.set(signature, { ...now, delivered });
      if (delivered && !isReverted(now)) readAgain(now);
    }
    return listings;
  };

  /** An entry with what the listings of this poll say about it as well, and everything else on record. */
  const withListings = (entry: PendingRead, listings: ReadonlyMap<string, SignatureInfo>): PendingRead =>
    ({ ...recall(entry, listings), attempts: entry.attempts });

  const forgetUnverified = (): void => {
    const knowing = [onLastListing(), seen, placed, pending, waiting, older, cutOff, episodeDelivered, ...inFlightDelivered === undefined ? [] : [inFlightDelivered]];
    for (const signature of unverified.keys()) {
      if (!knowing.some((rows) => rows.has(signature))) unverified.delete(signature);
    }
  };

  /** Rows that wait are not lost yet, so they stay apart from the gaps, which are for good. */
  const waitingGaps = (): RpcWaitingGap[] =>
    [...namesBySlot([...waiting.values(), ...older.values(), ...cutOff.values(), ...cutStretch === undefined ? [] : [cutStretch]])]
      .map(([slot, signatures]) => ({ slot, reason: "fetch-unavailable", signatures }));

  const withForgotten = <T extends object>(value: T): T =>
    forgotten.length === 0 ? value : Object.defineProperty(value, "forgottenSlots", { value: forgotten.splice(0) });

  const outstanding = async (): Promise<RpcOutstanding> => {
    await lookingBack;
    // One that is still owed can find nothing any more, so it counts as one that failed.
    if (spares !== undefined && spares.sent() !== sparesLookedBackFor) {
      sparesLookedBackFor = spares.sent();
      recordRecoveryLoss();
    }
    // The waiting slots name both ends of a stretch that only a cancelled poll saw. What lies between them has no name.
    if (cutStretch?.open) {
      cutStretch = { ...cutStretch, open: false };
      lost.push(...lossEvidence([]));
    }
    return withForgotten({ historyGaps: lost.splice(0), waitingGaps: waitingGaps() });
  };

  let tellsWaiting = catchUp || spares !== undefined;
  const withWaiting = <T extends object>(value: T): T => {
    // Once told, always told: only the next list takes back what the last one said.
    tellsWaiting ||= older.size > 0;
    return tellsWaiting ? Object.defineProperties(value, { waitingGaps: { value: waitingGaps() }, outstanding: { value: outstanding } }) : value;
  };

  /**
   * A cancelled poll rejects with the reason of its caller, and commits nothing. What it had listed is on no
   * record, and there may be no earlier batch to ask. So the reason itself carries `outstanding`.
   */
  const cancelled = (reason: unknown): unknown => {
    // A look back can have ended during the poll, and say otherwise about one of them.
    for (const row of note(unsettled).values()) cutOff.set(row.signature, row);
    unsettled = [];
    if (unsettledStretch !== undefined) cutStretch = { slot: unsettledStretch.slot, open: unsettledStretch.open || cutStretch?.open === true };
    unsettledStretch = undefined;
    // Only a caller that cancels poll after poll gets here.
    if (cutOff.size > 2 * MAX_LISTING + 1) {
      const given = [...cutOff.values()].slice(0, cutOff.size - 2 * MAX_LISTING - 1);
      for (const { signature, slot } of given) {
        cutOff.delete(signature);
        forget(slot);
      }
      leave(given);
      recordRecoveryLoss();
    }
    forgetUnverified();
    if (typeof reason === "object" && reason !== null) {
      Reflect.defineProperty(reason, "outstanding", { value: outstanding, configurable: true });
    }
    return reason;
  };

  /**
   * Every signature that this fetcher knows to be in these slots, each with its delivered position. A list
   * that lacks one of them is incomplete, and counts the others wrong.
   */
  const knownIn = (slots: Iterable<number>, rows: Iterable<SignatureInfo>): Map<number, Map<string, number | undefined>> => {
    const known = new Map<number, Map<string, number | undefined>>();
    for (const slot of slots) known.set(slot, new Map());
    for (const entries of [rows, lastListing ?? [], pending.values(), waiting.values(), older.values(), expired.values(), cutOff.values()]) {
      for (const { slot, signature } of entries) known.get(slot)?.set(signature, undefined);
    }
    for (const [signature, { slot, position }] of placed) known.get(slot)?.set(signature, position);
    return known;
  };

  /** A row that its block does not have, or not with all that a read alone could bring, is undefined. */
  const fromBlock = (entry: PendingRead, block: BlockRead): RpcTransactionLike | undefined => {
    const found = block.transactions.get(entry.signature);
    if (found === undefined) return undefined;
    try {
      const transaction = parseTransaction(options, 200, entry.signature,
        { ...found.record, slot: entry.slot, blockTime: block.blockTime });
      // It is listed for this address. So without it among the accounts, some of them are missing.
      if (!transaction.transaction.message.accountKeys.includes(options.address)) return undefined;
      return hasEvidence(entry, transaction) || isCutForGood(transaction) ? transaction : undefined;
    } catch {
      return undefined;
    }
  };

  /**
   * A whole block is one more list of its slot. It can contradict the listings that called a row reverted, now or before the
   * row was delivered. And it can show a success that nothing here names: no list had it yet, or it was forgotten since.
   * Returns the rows that it can settle, and the unnamed ones. A success that it shows counts from here on for every row that is
   * not read yet (`isUnread`), also if the poll is cancelled or the block lacks something that only a read alone can bring.
   */
  const hear = (
    block: BlockRead, slot: number, listings: Map<string, SignatureInfo>, isUnread: (signature: string) => boolean,
  ): { own: string[]; late: SignatureInfo[] } => {
    const own: SignatureInfo[] = [];
    const late: SignatureInfo[] = [];
    const page = onLastListing();
    for (const [signature, { record: { meta } }] of block.transactions) {
      if (!isReadRecord(meta) || !Object.hasOwn(meta, "err")) continue;
      const row = { signature, slot, blockTime: null, err: meta.err === null ? SUCCEEDED : meta.err };
      if (unverified.has(signature) || (meta.err === null && isUnread(signature))) own.push(row);
      else if (isLate(row) && !isReverted(row) && ![listings, older, page].some((named) => named.has(signature))) late.push(row);
    }
    note(own, listings);
    unsettled.push(...own.filter(({ signature }) => isUnread(signature)), ...late);
    return { own: own.map(({ signature }) => signature).filter((signature) => !isReverted(listings.get(signature)!)), late };
  };

  /**
   * More new rows than the page shows, or rows left over from such a poll.
   *
   * List what lies between the page and the last one, then choose what to read within the requests
   * a full page costs anyway. Newest first: what does not fit waits, and gets a gap if its turn does
   * not come, so new trades are never held up by old ones. Every step that fails leaves the
   * plain page: its newest rows, read one by one.
   *
   * Every row of `page` is accounted for here, wherever it stands: the next poll takes all of them for known.
   */
  const readBurst = async (
    page: SignatureInfo[], listings: Map<string, SignatureInfo>, shown: ReadonlySet<string>, reachesBack: boolean,
    stage: Map<string, PendingRead>, inHand: Map<string, RpcTransactionLike>, signal: AbortSignal | undefined,
  ): Promise<Burst> => {
    const burst: Burst = { taken: [], left: [], dropped: [], unlisted: [], shown: [], fromBlocks: new Map() };
    const accounted = (signature: string) => shown.has(signature) || isKnown(signature) || stage.has(signature);
    let requests = 1 + samplesPerPoll;
    const listed = page.filter((entry) => !accounted(entry.signature));
    if (!reachesBack) {
      let olderRows: SignatureInfo[] | undefined;
      // Without blocks, do not spend a request on listing rows that there is no request left to read.
      const spare = requestsPerPoll - requests - singlesCost(page.filter((entry) => !isReverted(entry)));
      if (!olderPages.active() && !(wholeBlocks.active() && spare < 3)) {
        requests += 1;
        // `until` leaves out the row it names. With the last row of a page, the others show up again.
        const until = lastListing!.length > 1 ? lastListing!.at(-1)!.signature : undefined;
        const budget = metadataBudget(OLDER_PAGE_MS, signal);
        olderRows = await budget.read((listSignal) => getSignaturesForAddress({
          ...options, limit: MAX_LISTING, before: page.at(-1)!.signature, until, signal: listSignal, onBytes() {}, onRefused,
        }));
        budget.end();
        // One that ignored its limit has failed, and is not read.
        if (olderRows !== undefined && olderRows.length > MAX_LISTING) olderRows = undefined;
        if (olderRows === undefined) olderPages.fail();
        else olderPages.worked();
      }
      // Like a page, it may come out of order. Judge it as a whole before anything in it counts as the end.
      burst.shown = [...olderRows ?? []].sort((a, b) => b.slot - a.slot);
      note(burst.shown, listings);
      const oldest = lastListing!.at(-1);
      // A provider that ignores `until` shows that row too, and goes on into history from before the last listing.
      const goesOn = burst.shown.some((entry) => entry.signature === oldest?.signature);
      let reached = false;
      const tooOld: SignatureInfo[] = [];
      for (const entry of new Set(burst.shown.map(({ signature }) => listings.get(signature)!))) {
        if (accounted(entry.signature)) reached = true;
        // Also behind a known row, because it can be listed late: even behind the end of the last listing.
        else if (entry.slot >= (oldest?.slot ?? 0) || isLate(entry)) listed.push(entry);
        // Too old for a list that ends at `until`. It is not read, so it must not go unsaid, unless it waits for its turn.
        else if (older.has(entry.signature)) continue;
        else if (goesOn) forget(entry.slot);
        else tooOld.push(entry);
      }
      burst.unlisted.push(...tooOld);
      const whole = olderRows !== undefined && olderRows.length < MAX_LISTING && lastListing!.length === 0;
      if (!reached && !whole) burst.unlisted.push({ slot: lastListing![0]?.slot ?? 0 }, { slot: listed.at(-1)!.slot });
      else if (unsettledStretch !== undefined) unsettledStretch.open = false;
      unsettled = unsettled.concat(listed, tooOld).map(({ signature }) => listings.get(signature)!);
    }
    const rows = new Map(waiting);
    for (const entry of listed.reverse()) rows.set(entry.signature, { ...entry, attempts: 0 });
    for (const [signature, entry] of rows) rows.set(signature, withListings(entry, listings));
    const take = (entry: PendingRead, transaction: RpcTransactionLike) => {
      inHand.set(entry.signature, transaction);
      rows.delete(entry.signature);
      burst.taken.push(entry);
    };
    // These cost no read, but a block can still say otherwise. So their turn comes after the blocks.
    const believed = new Map([...rows].filter(([, entry]) => isReverted(entry)));
    for (const signature of believed.keys()) rows.delete(signature);

    if (!wholeBlocks.active()) {
      const blocks = planBlocks(groupBySlot(rows.values()), requestsPerPoll - requests);
      const first = metadataBudget(FIRST_BLOCK_MS, signal);
      const more = metadataBudget(MORE_BLOCKS_MS, signal);
      const isUnread = (signature: string) => [rows, believed, stage, older].some((named) => named.has(signature));
      const wanted = (signature: string) => isUnread(signature) || unverified.has(signature);
      let sent = 0;
      /** From the moment that any block fails, even while an earlier one is still awaited, no more are sent. Nor is one that the pacer still holds back. */
      const failure = new AbortController();
      const failed = () => failure.signal.aborted;
      const next = readInOrder(blocks, async ({ slot }: SlotRows<PendingRead>) => {
        requests += 1;
        sent += 1;
        const block = await (slot === blocks[0]!.slot ? first : more).read((blockSignal) => readBlock({
          ...options, slot, signal: blockSignal, wanted, onFailure: (code) => { if (REFUSALS.has(code)) onRefused?.(); },
          fetchImpl: (target, init) => fetchImpl(target, init, failure.signal),
        }));
        if (block === undefined) {
          failure.abort();
          return undefined;
        }
        // Its word counts from here on, whatever becomes of the blocks before it or of this poll.
        return { block, ...hear(block, slot, listings, isUnread) };
      }, undefined, () => READ_AHEAD - BLOCKS_AHEAD + (spares?.extra() ?? 0));
      const before = burst.taken.length;
      try {
        for (const [at, group] of blocks.entries()) {
          // After a failure no more are sent. But those under way are paid for, and can still succeed.
          if (failed() && at >= sent) break;
          const answer = await next(at > 0 && !failed() && !rejectedTransactionPoll);
          if (answer === undefined) continue;
          const { block } = answer;
          const received: RpcTransactionLike[] = [];
          for (const row of answer.late) {
            burst.shown.push(row);
            rows.set(row.signature, { ...row, attempts: 0 });
          }
          for (const signature of answer.own) {
            const held = believed.get(signature);
            if (held === undefined) continue;
            believed.delete(signature);
            rows.set(signature, held);
          }
          // Whatever the block has in full needs no read and no turn of its own, be it a row of this poll, one that is staged for a read
          // or one that waits since a look back, or since a listing contradicted its delivery.
          for (const signature of new Set([...group.rows, ...answer.late].map((row) => row.signature).concat(answer.own))) {
            const held = stage.get(signature) ?? rows.get(signature) ?? older.get(signature);
            if (held === undefined || inHand.has(signature)) continue;
            const entry = withListings({ attempts: 0, ...held }, listings);
            // If a listing names a later slot than this one, then only the transaction can tell.
            const transaction = entry.slot === group.slot ? fromBlock(entry, block) : undefined;
            if (transaction === undefined) continue;
            received.push(transaction);
            if (stage.has(signature)) inHand.set(signature, transaction);
            else take(entry, transaction);
          }
          burst.fromBlocks.set(group.slot, { received, positions: block.positions });
        }
      } finally {
        // Also ends the reads sent ahead that nobody waits for any more.
        first.end();
        more.end();
      }
      // Cut short with little to show for it: on a slow link single reads do as well, and sooner.
      const got = burst.taken.length - before;
      if (failed() ? got >= 3 * pageSize : got > 0) wholeBlocks.worked();
      else if (blocks.length > 0) wholeBlocks.fail();
    }
    for (const entry of believed.values()) take(entry, revertedTransaction(entry));
    // The blocks can have said more about those left over.
    for (const [signature, entry] of rows) rows.set(signature, withListings(entry, listings));
    for (const entry of planSingles(groupBySlot(rows.values()), requestsPerPoll - requests)) {
      stage.set(entry.signature, entry);
      rows.delete(entry.signature);
    }
    const oldestSlot = (page[0]?.slot ?? 0) - MAX_WAIT_SLOTS;
    for (const entry of rows.values()) (entry.slot >= oldestSlot ? burst.left : burst.dropped).push(entry);
    return burst;
  };

  const poll = async (signal?: AbortSignal): Promise<RpcFetchBatch> => {
    signal?.throwIfAborted();
    pollRequests = 0;
    const sparesAtStart = spares?.sent() ?? 0;
    const additional = new Set(pending.keys());
    const mayTakeOlder = !spares?.recovering();
    pendingListedTo = undefined;
    pendingLastLength = undefined;
    pendingNewestSlot = undefined;
    pendingPageBoundary = undefined;
    pendingPageSigs = undefined;
    // After the first poll, ask for one row more. It shows whether a page of only new rows starts
    // right after the last one, while keeping processing and retention strictly bounded.
    const asked = lastListing === undefined ? pageSize : Math.min(MAX_LISTING, pageSize + 1);
    const bounded = await readList({
      url: options.url,
      address: options.address,
      limit: asked,
      fetchImpl: options.fetchImpl,
      debug: options.debug,
      signal,
    });
    const watchedBefore = watchedFrom;
    if (bounded.length > 0) watchedFrom = Math.min(watchedFrom ?? Infinity, bounded.at(-1)!.slot);
    else watchedFrom ??= 0;
    /** Only these come on top of the page. A row that this page itself contradicts is one of its rows, or waits. */
    const leftOver = new Set(older.keys());
    /** What the listings of this poll say, one row per signature. */
    const listings = note(bounded);
    const shown = onLastListing();
    const isListed = (signature: string) => shown.has(signature) || isKnown(signature) || older.has(signature);
    const skipForStage = (signature: string) =>
      seen.has(signature) || expired.has(signature) || pending.has(signature) || lastDropped.has(signature);
    const unseenInBounded = [...listings.values()].filter((entry) => !skipForStage(entry.signature));
    const genuinelyNew = unseenInBounded.filter((entry) => !shown.has(entry.signature));
    const reShown = unseenInBounded.filter((entry) => shown.has(entry.signature));
    const signatures = [...genuinelyNew, ...reShown].slice(0, pageSize);
    const reachesBack = bounded.some(({ signature }) => isListed(signature));
    const droppedUnseen = genuinelyNew.slice(pageSize).filter((entry) => !older.has(entry.signature));

    const stage = new Map(pending);
    if (mayTakeOlder) {
      let room = Math.max(0, READ_AHEAD - stage.size);
      for (const [signature, row] of older) {
        if (room <= 0) break;
        if (leftOver.has(signature) && !seen.has(signature) && !expired.has(signature) && !stage.has(signature)) {
          stage.set(signature, { ...row, attempts: 0 });
          additional.add(signature);
          room -= 1;
        }
      }
    }
    // A node that is behind shows rows from before the last listing, and an empty answer shows nothing.
    const newer = bounded.length > 0 && bounded[0]!.slot >= (lastListing?.[0]?.slot ?? 0);
    // An address that had no rows is shown whole as long as the listing is not full.
    const unlisted = lastListing !== undefined && newer && !reachesBack && (lastListing.length > 0 || bounded.length >= asked);
    const overrun = newer && (unlisted || droppedUnseen.length > 0);
    // From here on a cancelled poll leaves these rows behind, and both ends of a stretch that it knew to be unlisted.
    unsettled = unseenInBounded;
    unsettledStretch = unlisted && lastListing!.length > 0 ? { slot: lastListing![0]!.slot, open: true } : undefined;
    /** Transactions that need no request of their own. */
    const inHand = new Map<string, RpcTransactionLike>();
    const burst = catchUp && (unlisted || genuinelyNew.length > pageSize || waiting.size > 0)
      ? await readBurst(bounded, listings, shown, !unlisted, stage, inHand, signal) : undefined;
    for (const entry of burst === undefined ? [...signatures].reverse() : []) {
      if (seen.has(entry.signature) || expired.has(entry.signature) || stage.has(entry.signature)) continue;
      stage.set(entry.signature, { ...entry, attempts: 0 });
    }
    for (const [signature, held] of stage) {
      const entry = withListings(held, listings);
      stage.set(signature, entry);
      if (isReverted(entry)) inHand.set(signature, revertedTransaction(entry));
    }
    const rows = [...stage.values(), ...burst?.taken ?? []].sort((a, b) => a.slot - b.slot);
    const candidates = rows.filter((entry) => !inHand.has(entry.signature));
    /** Every row of this page is now delivered, pending, waiting or given up, so the next poll starts from here. */
    const keepPage = (rejected: boolean): RpcLossGap[] => {
      // A burst accounts for all of its rows itself. What a node that is behind shows from before the first page is no loss.
      const dropped = burst !== undefined ? [] : overrun ? droppedUnseen
        : droppedUnseen.filter(({ signature, slot }) => slot >= (watchedBefore ?? Infinity) && !placed.has(signature));
      if (burst === undefined) for (const row of droppedUnseen) if (!dropped.includes(row) && !placed.has(row.signature)) forget(row.slot);
      const listed = [...lastListing ?? [], ...bounded, ...burst?.shown ?? [], ...cutOff.values()];
      if (newer) {
        lastListing = bounded;
        lastDropped = new Set(dropped.map((entry) => entry.signature));
      }
      lastListing ??= bounded;
      const burstLost = burst === undefined ? [] : keepBurst(burst, rejected);
      const lostRows = [...dropped, ...burstLost, ...keepCutOff(rejected, dropped)];
      if (!rejected) keepPlaces(transactions);
      leave(listed);
      forgetUnverified();
      // A plain page can have lost rows without knowing the slot of any.
      return lostRows.length > 0 || (burst === undefined && overrun) ? lossEvidence(lostRows) : [];
    };
    /** A later poll may bring more rows of the same slot, even when nothing is outstanding now. */
    const keepPlaces = (delivered: readonly RpcTransactionLike[]): void => {
      for (const { slot, signature, transactionIndex, meta } of delivered) {
        placed.delete(signature);
        placed.set(signature, { slot, position: transactionIndex, succeeded: meta?.err === null });
        if (meta?.err === null && transactionIndex === undefined) leaveUnordered(slot);
      }
      for (const [signature, { slot }] of placed) {
        if (placed.size <= Math.max(remember, maxUnresolved)) break;
        placed.delete(signature);
        leaveUnordered(slot);
      }
    };
    /**
     * A row that a cancelled poll had listed is off this record once it is delivered, kept for a retry or reported as lost.
     * That it was shown again proves none of these. What no other record has is lost, unless this node is behind it.
     */
    const keepCutOff = (rejected: boolean, dropped: readonly SignatureInfo[]): LostRow[] => {
      unsettled = [];
      unsettledStretch = undefined;
      const settled = new Set([...rejected ? [] : transactions, ...dropped].map(({ signature }) => signature));
      const lostRows: LostRow[] = [];
      for (const { signature, slot, err } of [...cutOff.values()]) {
        // One that was delivered as reverted, and that only a cancelled poll then read as a success, is still owed.
        const delivered = placed.get(signature);
        if (!settled.has(signature) && !isKnown(signature) && !older.has(signature) && (delivered === undefined || (isShown(err) && !delivered.succeeded))) {
          if (bounded.length === 0 || slot > bounded[0]!.slot) continue;
          lostRows.push({ signature, slot });
        }
        cutOff.delete(signature);
      }
      // While this node is behind some of these rows, it is no proof about the stretch below them either.
      if (cutOff.size === 0) cutStretch = undefined;
      return lostRows;
    };
    const keepBurst = (from: Burst, rejected: boolean): LostRow[] => {
      // A rejected poll delivers nothing, so what it had in hand waits as well, under the same bound.
      const newestFirst = from.left.concat(rejected ? from.taken : []).sort((a, b) => b.slot - a.slot);
      const givenUp = from.dropped.concat(newestFirst.splice(maxUnresolved));
      waiting = new Map(newestFirst.map((entry) => [entry.signature, entry]));
      for (const signature of waiting.keys()) older.delete(signature);
      retainExpired(givenUp.map((entry) => gap(entry, "fetch-expired")));
      // One gap per row would grow the journal without end on a busy address: name both ends of the stretch.
      const lostRows = from.unlisted.concat(givenUp).sort((a, b) => a.slot - b.slot);
      const atAnEnd = ({ slot }: LostRow) => slot === lostRows[0]!.slot || slot === lostRows.at(-1)!.slot;
      for (const row of lostRows) if (row.signature !== undefined && !atAnEnd(row)) forget(row.slot);
      return lostRows.filter(atAnEnd);
    };
    const newlyExpired: RpcHistoryGap[] = [];
    const incompleteReads: RpcGap[] = [];
    const boundIncomplete = (gaps: readonly RpcGap[]): RpcGap[] => {
      const out: RpcGap[] = [];
      for (const entry of gaps) {
        // These losses have their own bound, so they cannot use up the listing-loss records.
        if (incompleteRows < MAX_LOSS_ROWS - 1) {
          incompleteRows += 1;
          out.push(entry);
        } else {
          if (incompleteRows === MAX_LOSS_ROWS - 1) {
            incompleteRows += 1;
            out.push({ slot: null, reason: "fetch-expired" });
          }
          if (entry.slot !== null) forget(entry.slot);
        }
      }
      return out;
    };
    const transactions: RpcFetchBatch = [];
    /** Delivered as reverted before, and read now because a later listing said otherwise. They did revert, so they are not news. */
    const confirmed: RpcTransactionLike[] = [];
    const positionLists = new Map<number, ReadonlyMap<string, number>>();
    let known: ReturnType<typeof knownIn> = new Map();
    let batchSampled = sampled;
    let samplesLeft = samplesPerPoll;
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
    /**
     * Whether an answer settles its row. One that is known to have succeeded although something was missing must now also name the
     * address that it is listed for.
     */
    const settles = (entry: PendingRead, transaction: RpcTransactionLike): boolean => hasEvidence(entry, transaction)
      && (entry.err !== SUCCEEDED || transaction.transaction.message.accountKeys.includes(options.address));
    const nextTransaction = readInOrder(
      candidates,
      (entry, ahead) => read(ahead ? aheadSignal : signal, async (readSignal, onBytes) => {
        const transaction = await getTransaction({
          url: options.url, signature: entry.signature, fetchImpl: options.fetchImpl, debug: options.debug,
          signal: readSignal, onBytes, onRefused,
        });
        // A success counts from here on, whatever becomes of this copy, of the reads before it or of the poll.
        if (transaction?.meta?.err === null) note([{ ...entry, err: settles(entry, transaction) ? READ : SUCCEEDED }]);
        return transaction;
      }, isComplete),
      // A burst can fail as a whole: never let one spend the last attempt of a signature.
      (entry) => entry.attempts + 1 >= maxReadAttempts,
      spares?.extra,
    );
    try {
      // Probe first: a window opens only behind a completed read, and a failed read closes it.
      let ahead = false;
      for (let entry of rows) {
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
            const retained = retainPending(stage, newlyExpired);
            const kept = keepPage(true);
            const gaps: RpcGap[] = [...retained, ...kept];
            throw error instanceof Error ? withForgotten(withWaiting(withGaps(error, gaps))) : error;
          }
          continue;
        }
        // The spare copy of this read can have shown a success that this answer now denies.
        if (transaction?.meta != null && transaction.meta.err !== null && isShown(unverified.get(entry.signature)?.err)) entry = { ...entry, err: SUCCEEDED };
        // Seen is for good. A node that lacks the logs or the time of a trade now may have them later.
        const complete = transaction !== null && settles(entry, transaction);
        if (transaction === null || (catchUp && !complete && !isCutForGood(transaction))) {
          failedRead(entry);
          continue;
        }
        if (complete && transaction.meta!.err !== null && !isReverted(entry) && placed.has(entry.signature)) {
          confirmed.push(transaction);
          continue;
        }
        // Cut logs stay cut. With catch-up off, nothing is read twice for its evidence. What is there is
        // delivered, but an incomplete transaction must not look like a complete record: it leaves a gap.
        if (!complete) {
          incompleteReads.push(gap({ ...entry, attempts: entry.attempts + 1 }, "fetch-expired"));
        }
        // one extra request in N, and the value is labelled as a sample rather than a census
        const sampleDue = sampleEvery > 0 && batchSampled % sampleEvery === 0 && !isReverted(entry);
        // One that is due when the poll has none left stays due for the next poll.
        if (sampleDue && samplesLeft > 0) {
          batchSampled += 1;
          samplesLeft -= 1;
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
        } else if (sampleEvery > 0 && !sampleDue) {
          batchSampled += 1;
        }
        transactions.push(transaction);
        if (ready === undefined) ahead = mayReadAhead;
      }
      known = knownIn(transactions.map(({ slot }) => slot), [...bounded, ...burst?.shown ?? []]);
      // One block lookup per slot per poll, even for a single transaction: others from the
      // same slot may arrive in later polls. Keep block lookups local to each poll.
      const bySlot = new Map<number, RpcTransactionLike[]>();
      for (const transaction of transactions) {
        if (inHand.has(transaction.signature)) continue;
        const group = bySlot.get(transaction.slot);
        if (group === undefined) bySlot.set(transaction.slot, [transaction]);
        else group.push(transaction);
      }
      // The rows of one slot get their positions from one list, also when a block had only some of them. What the
      // block said about the others is then forgotten: it can lack a transaction that nobody here knows of.
      const place = (slot: number, group: readonly RpcTransactionLike[], positions: ReadonlyMap<string, number>): void => {
        const expected = known.get(slot)!;
        // A transaction may say another slot than its listing did, and a position of its own.
        for (const { signature, transactionIndex } of group) expected.set(signature, transactionIndex ?? expected.get(signature));
        // One missing or contradictory position means that the others may be wrong as well. So does a list that contradicts
        // the block of the slot, or lacks some of it: for all that is known, either of them can be the wrong one.
        const block = burst?.fromBlocks.get(slot)?.positions;
        const whole = agrees(expected, positions) && (block === undefined || follows(block, positions));
        if (whole) positionLists.set(slot, positions);
        for (const transaction of group) {
          if (whole) transaction.transactionIndex = positions.get(transaction.signature)!;
          else delete transaction.transactionIndex;
        }
      };
      for (const [slot, { received, positions }] of burst?.fromBlocks ?? []) {
        const others = bySlot.get(slot);
        if (others !== undefined) others.push(...received);
        else if (received.length > 0) place(slot, received, positions);
      }
      const skippedPositions = new Set<number>();
      let reservedPositions = 0;
      const positionBudget = requestsPerPoll + 2 * additional.size;
      const sparesUsed = () => (spares?.sent() ?? 0) - sparesAtStart;
      const positionsStarted = pollRequests - sparesUsed();
      const nextPositions = readInOrder([...bySlot.keys()], async (slot) => {
        // Transaction responses decide the actual slots. Optional position reads must fit what is left,
        // including reads that were sent ahead but have not been dispatched by the pacer yet.
        const used = Math.max(pollRequests - sparesUsed(), positionsStarted + reservedPositions);
        if (used >= positionBudget) {
          skippedPositions.add(slot);
          return undefined;
        }
        reservedPositions += 1;
        return metadata.read((optionalSignal) => getBlockPositions({
          url: options.url, slot, fetchImpl: options.fetchImpl, debug: options.debug, signal: optionalSignal, onRefused,
        }));
      });
      ahead = false;
      for (const [slot, group] of bySlot) {
        const positions = await nextPositions(ahead);
        if (!skippedPositions.has(slot)) {
          ahead = mayReadAhead && positions !== undefined;
          // Without any list, a transaction may keep the position that it says itself. Not beside rows of a block.
          if (positions === undefined && !burst?.fromBlocks.has(slot)) continue;
          if (positions !== undefined) {
            place(slot, group, positions);
            continue;
          }
        }
        for (const transaction of group) delete transaction.transactionIndex;
      }
    } finally {
      metadata.close();
      unused.abort();
    }
    // Never deliver two transactions of one slot at the same position, including across polls. And never only some
    // of a slot with a position, also across polls: a replay would put those first.
    const deliveredSlots = new Map<number, RpcTransactionLike[]>();
    for (const transaction of transactions) {
      const group = deliveredSlots.get(transaction.slot);
      if (group === undefined) deliveredSlots.set(transaction.slot, [transaction]);
      else group.push(transaction);
    }
    // Once more, because a look back can have shown more rows of a slot since its list was compared.
    known = knownIn(deliveredSlots.keys(), [...bounded, ...burst?.shown ?? []]);
    for (const [slot, group] of deliveredSlots) {
      const list = positionLists.get(slot);
      const short = list !== undefined && !agrees(known.get(slot)!, list);
      if (short) positionLists.delete(slot);
      const occupied = new Map<number, string>();
      let conflict = false;
      const claim = (signature: string, index: number | undefined): void => {
        if (index === undefined) return;
        const previous = occupied.get(index);
        if (previous !== undefined && previous !== signature) conflict = true;
        else occupied.set(index, signature);
      };
      for (const [signature, index] of known.get(slot)!) claim(signature, index);
      for (const transaction of group) claim(transaction.signature, transaction.transactionIndex);
      const partly = group.some(({ meta, transactionIndex }) => meta?.err === null && transactionIndex === undefined);
      const unorderedBefore = slot <= unorderedTo || unordered.has(slot);
      if (short || conflict || partly || unorderedBefore) for (const transaction of group) delete transaction.transactionIndex;
    }
    // Only mark successful deliveries seen; expiry is explicit gap evidence, not a deliverable
    // transaction. On cancellation no staged deliveries or attempt changes are committed.
    signal?.throwIfAborted();
    if (pendingListedTo !== undefined) listedTo = Math.max(listedTo ?? 0, pendingListedTo);
    commitPageContinuity();
    const onListing = new Map(rows.filter(isReverted).map((entry) => [entry.signature, entry]));
    for (const transaction of [...transactions, ...confirmed]) {
      stage.delete(transaction.signature);
      older.delete(transaction.signature);
      seen.add(transaction.signature);
      order.push(transaction.signature);
      // A look back can end during the poll, and contradict a row that this poll still took for reverted.
      const listed = unverified.get(transaction.signature) ?? onListing.get(transaction.signature);
      if (listed === undefined || !onListing.has(transaction.signature)) unverified.delete(transaction.signature);
      else if (isReverted(listed)) unverified.set(transaction.signature, { ...listed, delivered: true });
      else readAgain(listed);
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
    const retained = retainPending(stage, newlyExpired);
    const kept = keepPage(false);
    const evidence: RpcGap[] = [...retained, ...kept];
    const result = withWaiting(withGaps(transactions, evidence));
    Object.defineProperty(result, "positionLists", { value: positionLists });
    const incomplete = boundIncomplete(incompleteReads);
    if (incomplete.length > 0) Object.defineProperty(result, "incompleteGaps", { value: incomplete });
    return withForgotten(result);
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
      }).catch((error: unknown): never => { throw signal?.aborted ? cancelled(error) : error; });
      inFlight = batch.then(() => {
        const others = lookingBack;
        lookingBack = lookBack(signal).then(() => others);
      }, () => undefined);
      return batch;
    },
  };
}
