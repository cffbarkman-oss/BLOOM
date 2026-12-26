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

import { detectTransactionVersion, isReadRecord, readJsonRpcResult, ReadTransportError, type ReadFailureKind } from "@bark/solana";
import { readBlock, type BlockRead } from "./block-read.js";
import { createPause, groupBySlot, paceAfterRefusal, planBlocks, planSingles, singlesCost, type SlotRows } from "./read-plan.js";

// The indexer's store is append-only: never mix provisional and finalized history reads.
const HISTORY_COMMITMENT = "finalized";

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

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal; redirect?: "error" }) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
}>;

/** Backwards-compatible typed RPC classification over the common read transport error. */
export class RpcError extends ReadTransportError {
  public override readonly name = "RpcError";
  declare readonly historyGaps?: readonly RpcHistoryGap[];
}

interface RpcReadOptions {
  url: string;
  fetchImpl: FetchLike;
  signal?: AbortSignal;
  /** Retain private provider diagnostics for explicit debugging only. Defaults to false. */
  debug?: boolean;
}

function protocolError(options: RpcReadOptions, status: number, detail: unknown): RpcError {
  return new RpcError("invalid response", options.url, { status, debug: options.debug, detail });
}

async function call(
  options: RpcReadOptions,
  body: { jsonrpc: "2.0"; id: number; method: string; params: unknown[] },
  strictRead = false,
): Promise<{ result: unknown; status: number }> {
  const { url, fetchImpl, signal, debug } = options;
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
  let text: string;
  try {
    text = await response.text();
    signal?.throwIfAborted();
  } catch (detail) {
    signal?.throwIfAborted();
    throw new RpcError("transport failure", url, { status: response.status, debug, detail });
  }
  const status = response.status;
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
  reason: "fetch-unavailable" | "fetch-expired";
}

/** Diagnostics are separate from the delivered transactions (including for an empty batch). When more
 * new rows arrived than could be read, RpcLossGap rows follow the ones typed here. */
export type RpcFetchBatch = RpcTransactionLike[] & {
  readonly historyGaps?: readonly RpcHistoryGap[];
  /** With `catchUp`: the slots of all rows that wait for a later poll. Each poll replaces the last list. */
  readonly waitingGaps?: readonly RpcLossGap[];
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

/** An error as Solana writes it: a name or an object. Anything else but null is looked up as before. */
const isReverted = ({ err }: SignatureInfo) => typeof err === "string" || isReadRecord(err);

/** The listing already says that it reverted, and the indexer only counts those. Not worth a request. */
function revertedTransaction(entry: PendingRead): RpcTransactionLike {
  return {
    signature: entry.signature, slot: entry.slot, blockTime: entry.blockTime,
    transaction: { message: { accountKeys: [] } }, meta: { err: entry.err, logMessages: null },
  };
}

/** What a poll did about more new rows than one page shows. Nothing of it counts until the poll ends. */
interface Burst {
  /** Rows whose transaction is already in hand. */
  taken: PendingRead[];
  /** Rows for a later poll, newest first. */
  left: PendingRead[];
  /** Rows given up. */
  dropped: PendingRead[];
  /** Slots that bound a stretch that was never listed. */
  unlisted: number[];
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
 * imply by silence. Between two polls of one process, more new rows than the window are listed too,
 * and what cannot be read in time gets a gap (`readBurst`).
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
  const samplesPerPoll = sampleEvery > 0 ? Math.ceil(pageSize / sampleEvery) : 0;
  /** A full page of new rows, each alone in its slot: the listing, a read and a position each, the samples. */
  const requestsPerPoll = 1 + 2 * pageSize + samplesPerPoll;
  /** What the last poll was shown. The next listing must reach back to it, or rows in between were not. */
  let lastListing: SignatureInfo[] | undefined;
  /** Its signatures. */
  let shown = new Set<string>();
  /** Listed, not asked for yet. At most maxUnresolved. */
  let waiting = new Map<string, PendingRead>();
  let lossRows = 0;
  const olderPages = createPause(300_000, 10_000);
  const wholeBlocks = createPause(300_000, 10_000);

  const isKnown = (signature: string) =>
    seen.has(signature) || expired.has(signature) || pending.has(signature) || waiting.has(signature);

  const status = (): RpcFetcherStatus => {
    const slots = [...new Set([...pending.values(), ...waiting.values(), ...expired.values()].map((entry) => entry.slot))].sort((a, b) => a - b);
    const unknownIntervals: RpcFetcherStatus["unknownIntervals"] = [];
    for (const slot of slots) {
      const last = unknownIntervals[unknownIntervals.length - 1];
      if (last !== undefined && slot - last.to <= 1) last.to = slot;
      else unknownIntervals.push({ from: slot, to: slot, status: "unknown" });
    }
    return { unresolved: pending.size + waiting.size, expired: expiredCount, unknownIntervals, unknownExtent: true };
  };

  const retainPending = (stage: Map<string, PendingRead>, newlyExpired: RpcHistoryGap[]): RpcHistoryGap[] => {
    // Keep the oldest outstanding signatures. If the bound is exhausted, record rather than
    // silently forget an evicted signature; a later window or explicit backfill can recover it.
    const sorted = [...stage.values()].sort((a, b) => a.slot - b.slot);
    pending = new Map(sorted.slice(0, maxUnresolved).map((entry) => [entry.signature, entry]));
    for (const entry of sorted.slice(maxUnresolved)) newlyExpired.push(gap(entry, "fetch-expired"));
    retainExpired(newlyExpired);
    return [...pending.values()].map((entry) => gap(entry, "fetch-unavailable")).concat(newlyExpired);
  };

  const retainExpired = (entries: RpcHistoryGap[]): void => {
    for (const entry of entries) {
      expired.set(entry.signature, entry);
      expiredCount = Math.min(Number.MAX_SAFE_INTEGER, expiredCount + 1);
    }
    // Remember bounded expiry tombstones independently of successful deliveries. If details
    // fall out of this cache, the cumulative count and unknown extent survive.
    while (expired.size > Math.max(remember, maxUnresolved)) {
      expired.delete(expired.keys().next().value!);
    }
  };

  /**
   * One gap per lost row would grow the journal without end on a busy address, so name the first and
   * last slot of a stretch. That the history is incomplete at all is recorded once per process.
   */
  const lossEvidence = (slots: number[]): RpcLossGap[] => {
    if (slots.length === 0 || lossRows >= MAX_LOSS_ROWS) return [];
    const rows: RpcLossGap[] = [...new Set([Math.min(...slots), Math.max(...slots)])].map((slot) => ({ slot, reason: "fetch-expired" }));
    if (lossRows === 0) rows.unshift({ slot: null, reason: "fetch-expired" });
    lossRows += rows.length;
    return rows;
  };

  /** Rows that wait are not lost yet, so they stay apart from the gaps, which are for good. */
  const withWaiting = <T extends object>(value: T): T => {
    if (!catchUp) return value;
    const slots = new Set([...waiting.values()].map((entry) => entry.slot));
    return Object.defineProperty(value, "waitingGaps", { value: [...slots].map((slot) => ({ slot, reason: "fetch-unavailable" })) });
  };

  /** A row that its block does not have, or not in good order, is undefined, and read singly. */
  const fromBlock = (entry: PendingRead, block: BlockRead): RpcTransactionLike | undefined => {
    const found = block.transactions.get(entry.signature);
    if (found === undefined) return undefined;
    try {
      const transaction = parseTransaction(options, 200, entry.signature,
        { ...found.record, slot: entry.slot, blockTime: block.blockTime });
      if (transaction.transactionIndex === undefined) transaction.transactionIndex = found.index;
      else if (transaction.transactionIndex !== found.index) delete transaction.transactionIndex;
      return transaction;
    } catch {
      return undefined;
    }
  };

  /**
   * More new rows than the page shows, or rows left over from such a poll.
   *
   * List what lies between the page and the last one, then choose what to read within the requests
   * a full page costs anyway. Newest first: what does not fit waits, and gets a gap if its turn does
   * not come, so new trades are never held up by old ones. Every step that fails leaves the
   * plain page: its newest rows, read one by one.
   */
  const readBurst = async (
    page: SignatureInfo[], overrun: boolean, stage: Map<string, PendingRead>,
    inHand: Map<string, RpcTransactionLike>, signal: AbortSignal | undefined,
  ): Promise<Burst> => {
    const burst: Burst = { taken: [], left: [], dropped: [], unlisted: [] };
    let requests = 1 + samplesPerPoll;
    const listed = page.filter((entry) => !isKnown(entry.signature));
    if (overrun) {
      let older: SignatureInfo[] | undefined;
      // Without blocks, do not spend a request on listing rows that there is no request left to read.
      const spare = requestsPerPoll - requests - singlesCost(page.filter((entry) => !isReverted(entry)));
      if (!olderPages.active() && !(wholeBlocks.active() && spare < 3)) {
        requests += 1;
        // `until` leaves out the row it names. With the last row of a page, the others show up again.
        const until = lastListing!.length > 1 ? lastListing!.at(-1)!.signature : undefined;
        const budget = metadataBudget(OLDER_PAGE_MS, signal);
        older = await budget.read((listSignal) => getSignaturesForAddress({
          ...options, limit: MAX_LISTING, before: page.at(-1)!.signature, until, signal: listSignal,
        }));
        budget.end();
        if (older === undefined) olderPages.fail();
        else olderPages.worked();
      }
      // Rows just behind a known one may have been listed late, so look a page further, as the plain
      // window does. Not more: a provider that ignores `until` goes on into old history.
      let beyond = 0;
      for (const entry of older ?? []) {
        if (shown.has(entry.signature) || isKnown(entry.signature)) beyond ||= 1;
        else listed.push(entry);
        if (beyond > 0 && ++beyond > pageSize) break;
      }
      const whole = older !== undefined && older.length < MAX_LISTING && lastListing!.length === 0;
      if (beyond === 0 && !whole) burst.unlisted.push(lastListing![0]?.slot ?? 0, (older?.at(-1) ?? page.at(-1)!).slot);
    }
    const rows = new Map(waiting);
    for (const entry of listed.reverse()) rows.set(entry.signature, { ...entry, attempts: 0 });
    const take = (entry: PendingRead, transaction: RpcTransactionLike) => {
      inHand.set(entry.signature, transaction);
      rows.delete(entry.signature);
      burst.taken.push(entry);
    };
    for (const entry of [...rows.values()]) if (isReverted(entry)) take(entry, revertedTransaction(entry));

    if (!wholeBlocks.active()) {
      const blocks = planBlocks(groupBySlot(rows.values()), requestsPerPoll - requests);
      const first = metadataBudget(FIRST_BLOCK_MS, signal);
      const more = metadataBudget(MORE_BLOCKS_MS, signal);
      const next = readInOrder(blocks, ({ slot }: SlotRows<PendingRead>) => {
        requests += 1;
        return (slot === blocks[0]!.slot ? first : more).read((blockSignal) =>
          readBlock({ ...options, slot, signal: blockSignal }));
      }, undefined, () => READ_AHEAD - BLOCKS_AHEAD);
      const before = burst.taken.length;
      let worthIt = false;
      try {
        for (const [at, group] of blocks.entries()) {
          const block = await next(at > 0 && !rejectedTransactionPoll);
          for (const entry of block === undefined ? [] : group.rows) {
            const transaction = fromBlock(entry, block!);
            if (transaction !== undefined) take(entry, transaction);
          }
          const got = burst.taken.length - before;
          // Cut short with little to show for it: on a slow link single reads do as well, and sooner.
          worthIt = block === undefined ? got >= 3 * pageSize : got > 0;
          if (block === undefined) break;
        }
      } finally {
        // Also ends the reads sent ahead that nobody waits for any more.
        first.end();
        more.end();
      }
      if (worthIt) wholeBlocks.worked();
      else if (blocks.length > 0) wholeBlocks.fail();
    }
    for (const entry of planSingles(groupBySlot(rows.values()), requestsPerPoll - requests)) {
      stage.set(entry.signature, entry);
      rows.delete(entry.signature);
    }
    const newestFirst = [...rows.values()].sort((a, b) => b.slot - a.slot);
    const oldestSlot = (page[0]?.slot ?? 0) - MAX_WAIT_SLOTS;
    for (const entry of newestFirst) {
      (burst.left.length < maxUnresolved && entry.slot >= oldestSlot ? burst.left : burst.dropped).push(entry);
    }
    return burst;
  };

  const poll = async (signal?: AbortSignal): Promise<RpcFetchBatch> => {
    // After the first poll, ask for one row more. It is not part of the page: it shows whether a page of
    // only new rows starts right after the last one.
    const asked = lastListing === undefined ? options.limit ?? 25 : Math.min(MAX_LISTING, pageSize + 1);
    const listing = await getSignaturesForAddress({
      url: options.url,
      address: options.address,
      limit: asked,
      fetchImpl: options.fetchImpl,
      debug: options.debug,
      signal,
    });
    const signatures = listing.length === pageSize + 1 && asked === listing.length ? listing.slice(0, pageSize) : listing;

    const stage = new Map(pending);
    /** Transactions that need no request of their own. */
    const inHand = new Map<string, RpcTransactionLike>();
    const reachesBack = listing.some(({ signature }) => shown.has(signature) || isKnown(signature));
    // A node that is behind shows rows from before the last listing, and an empty answer shows nothing.
    const newer = listing.length > 0 && listing[0]!.slot >= (lastListing?.[0]?.slot ?? 0);
    // An address that had no rows is shown whole as long as the listing is not full.
    const overrun = lastListing !== undefined && newer && !reachesBack && (lastListing.length > 0 || listing.length >= asked);
    let burst: Burst | undefined;
    if (catchUp && (overrun || waiting.size > 0)) {
      burst = await readBurst(overrun ? listing : signatures, overrun, stage, inHand, signal);
    } else {
      for (const entry of [...signatures].reverse()) {
        if (isKnown(entry.signature) || stage.has(entry.signature)) continue;
        stage.set(entry.signature, { ...entry, attempts: 0 });
      }
    }
    for (const entry of stage.values()) if (isReverted(entry)) inHand.set(entry.signature, revertedTransaction(entry));
    /** Every listed row is now delivered, pending, waiting or given up, so the next poll starts from here. */
    const keepBurst = (rejected: boolean): RpcLossGap[] => {
      const unlisted = burst !== undefined ? burst.unlisted
        : overrun ? [...lastListing!.slice(0, 1), signatures.at(-1)!].map((entry) => entry.slot) : [];
      if (newer || lastListing === undefined) {
        lastListing = listing;
        shown = new Set(listing.map((entry) => entry.signature));
      }
      if (burst === undefined) return lossEvidence(unlisted);
      waiting = new Map(burst.left.concat(rejected ? burst.taken : []).map((entry) => [entry.signature, entry]));
      retainExpired(burst.dropped.map((entry) => gap(entry, "fetch-expired")));
      return lossEvidence(unlisted.concat(burst.dropped.map((entry) => entry.slot)));
    };
    const rows = [...stage.values(), ...burst?.taken ?? []].sort((a, b) => a.slot - b.slot);
    const candidates = rows.filter((entry) => !inHand.has(entry.signature));
    let samplesLeft = burst === undefined ? Infinity : samplesPerPoll;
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
      (entry, ahead) => getTransaction({
        url: options.url, signature: entry.signature, fetchImpl: options.fetchImpl, debug: options.debug,
        signal: ahead ? aheadSignal : signal,
      }),
      // A burst can fail as a whole: never let one spend the last attempt of a signature.
      (entry) => entry.attempts + 1 >= maxReadAttempts,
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
            const gaps = [...retainPending(stage, newlyExpired), ...keepBurst(true)];
            throw error instanceof Error ? withWaiting(withGaps(error, gaps)) : error;
          }
          continue;
        }
        if (transaction === null) {
          failedRead(entry);
          continue;
        }
        // one extra request in N, and the value is labelled as a sample rather than a census
        const sampleDue = sampleEvery > 0 && batchSampled % sampleEvery === 0 && !isReverted(entry);
        if (sampleDue && samplesLeft > 0) {
          batchSampled += 1;
          samplesLeft -= 1;
          try {
            const sample = await metadata.read((optionalSignal) => call({ ...options, signal: optionalSignal }, {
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
        url: options.url, slot, fetchImpl: options.fetchImpl, debug: options.debug, signal: optionalSignal,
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
    for (const transaction of transactions) {
      stage.delete(transaction.signature);
      seen.add(transaction.signature);
      order.push(transaction.signature);
    }
    sampled = batchSampled;
    while (order.length > remember) {
      const evicted = order.shift();
      if (evicted !== undefined) seen.delete(evicted);
    }
    rejectedTransactionPoll = false;
    return withWaiting(withGaps(transactions, [...retainPending(stage, newlyExpired), ...keepBurst(false)]));
  };

  return {
    seen: () => seen.size,
    status,
    /** Serialize reads per fetcher; each caller gets its own result, rather than
     * duplicate deliveries. A failed or cancelled poll does not poison the queue.
     * A queued abort is checked before any provider work starts. */
    fetchBatch(signal?: AbortSignal): Promise<RpcFetchBatch> {
      const batch = inFlight.then(() => poll(signal));
      inFlight = batch.then(() => undefined, () => undefined);
      return batch;
    },
  };
}
