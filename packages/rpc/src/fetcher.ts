/**
 * A minimal Solana JSON-RPC client.
 *
 * Only the calls and fields the indexer reads: getSignaturesForAddress, getTransaction and
 * getBlock (signatures only, to recover transaction positions within the block).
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

// The indexer's store is append-only: never mix provisional and finalized history reads.
const HISTORY_COMMITMENT = "finalized";

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
}>;

/** Backwards-compatible typed RPC classification over the common read transport error. */
export class RpcError extends ReadTransportError {
  public override readonly name = "RpcError";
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
  const result = readJsonRpcResult(payload, body.id, (kind: ReadFailureKind, code) => {
    throw new RpcError(kind, url, { code, status, debug, detail: payload });
  });
  return { result, status };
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
  /**
   * Check the wire format of one transaction in N by fetching it a second time as base64.
   * Zero disables sampling. A sample is a measurement of the stream, not a property of each trade.
   */
  versionSampleEvery?: number;
}

export interface RpcFetcher {
  fetchBatch(signal?: AbortSignal): Promise<RpcTransactionLike[]>;
  /** Signatures seen so far, for an operator to inspect. */
  seen(): number;
}

/**
 * A polling fetcher: look at recent finalized signatures, fetch the ones not seen, return them.
 *
 * This is a recent-window poll, not a complete backfill: if the process is down longer than the
 * window, those transactions are missed. Saying so is the whole reason this comment exists - a
 * backfill needs `before` pagination and a cursor that survives restarts, which is deployment work
 * and not something to imply by silence.
 */
export function createRpcFetcher(options: RpcFetcherOptions): RpcFetcher {
  const seen = new Set<string>();
  const order: string[] = [];
  const remember = options.remember ?? 5_000;
  const sampleEvery = Math.max(0, Math.trunc(options.versionSampleEvery ?? 0));
  let sampled = 0;
  let inFlight: Promise<void> = Promise.resolve();

  const poll = async (signal?: AbortSignal): Promise<RpcTransactionLike[]> => {
    const signatures = await getSignaturesForAddress({
      url: options.url,
      address: options.address,
      limit: options.limit ?? 25,
      fetchImpl: options.fetchImpl,
      debug: options.debug,
      signal,
    });

    const pending = new Set<string>();
    const fresh = signatures.filter((entry) => {
      if (seen.has(entry.signature) || pending.has(entry.signature)) return false;
      pending.add(entry.signature);
      return true;
    }).reverse();
    const transactions: RpcTransactionLike[] = [];
    let batchSampled = sampled;
    for (const entry of fresh) {
      const transaction = await getTransaction({ url: options.url, signature: entry.signature, fetchImpl: options.fetchImpl, debug: options.debug, signal });
      if (transaction !== null) {
        // one extra request in N, and the value is labelled as a sample rather than a census
        if (sampleEvery > 0 && batchSampled % sampleEvery === 0) {
          batchSampled += 1;
          try {
            const { result: raw } = await call({ ...options, signal }, {
              jsonrpc: "2.0",
              id: 1,
              method: "getTransaction",
              params: [entry.signature, { encoding: "base64", maxSupportedTransactionVersion: 1, commitment: HISTORY_COMMITMENT }],
            });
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
      }
    }
    // One block lookup per slot per poll, even for a single transaction: others from the
    // same slot may arrive in later polls. Keep block lookups local to each poll.
    const bySlot = new Map<number, RpcTransactionLike[]>();
    for (const transaction of transactions) {
      const group = bySlot.get(transaction.slot);
      if (group === undefined) bySlot.set(transaction.slot, [transaction]);
      else group.push(transaction);
    }
    for (const [slot, group] of bySlot) {
      const positions = await getBlockPositions({ url: options.url, slot, fetchImpl: options.fetchImpl, debug: options.debug, signal });
      if (positions === undefined) continue;
      for (const transaction of group) {
        const index = positions.get(transaction.signature);
        if (index !== undefined) transaction.transactionIndex = index;
      }
    }
    // Commit poll state only when the whole batch is ready to return. If any fetch throws,
    // the next poll must still be able to deliver the transactions fetched before the failure.
    // A null result stays eligible for retry while its signature is in the recent window.
    signal?.throwIfAborted();
    for (const transaction of transactions) {
      seen.add(transaction.signature);
      order.push(transaction.signature);
    }
    sampled = batchSampled;
    while (order.length > remember) {
      const evicted = order.shift();
      if (evicted !== undefined) seen.delete(evicted);
    }
    return transactions;
  };

  return {
    seen: () => seen.size,
    /** Serialize reads per fetcher; each caller gets its own result, rather than
     * duplicate deliveries. A failed or cancelled poll does not poison the queue.
     * A queued abort is checked before any provider work starts. */
    fetchBatch(signal?: AbortSignal): Promise<RpcTransactionLike[]> {
      const batch = inFlight.then(() => poll(signal));
      inFlight = batch.then(() => undefined, () => undefined);
      return batch;
    },
  };
}
