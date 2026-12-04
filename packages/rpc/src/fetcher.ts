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

import { detectTransactionVersion } from "@bark/solana";

// The indexer's store is append-only: never mix provisional and finalized history reads.
const HISTORY_COMMITMENT = "finalized";

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
}>;

export class RpcError extends Error {
  public override readonly name = "RpcError";
  public readonly code: number;
  constructor(message: string, code: number) {
    super(message);
    this.code = code;
  }
}

interface JsonRpcResponse<T> {
  jsonrpc?: string;
  id?: number | string;
  result?: T;
  error?: { code: number; message: string };
}

async function call<T>(url: string, body: unknown, fetchImpl: FetchLike, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted();
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    ...(signal === undefined ? {} : { signal }),
  });
  signal?.throwIfAborted();
  const text = await response.text();
  signal?.throwIfAborted();
  if (!response.ok) {
    throw new RpcError("rpc http " + response.status + ": " + text.slice(0, 200), response.status);
  }
  let parsed: JsonRpcResponse<T>;
  try {
    parsed = JSON.parse(text) as JsonRpcResponse<T>;
  } catch {
    throw new RpcError("rpc returned non-JSON: " + text.slice(0, 200), response.status);
  }
  if (parsed.error !== undefined) {
    throw new RpcError("rpc error " + parsed.error.code + ": " + parsed.error.message, parsed.error.code);
  }
  if (parsed.result === undefined) {
    throw new RpcError("rpc returned no result", 0);
  }
  return parsed.result;
}

export interface SignatureInfo {
  signature: string;
  slot: number;
  blockTime: number | null;
  err: unknown;
}

/** Recent signatures for an address, newest first. The request shape is part of the contract. */
export async function getSignaturesForAddress(
  options: { url: string; address: string; limit?: number; before?: string; fetchImpl: FetchLike; signal?: AbortSignal },
): Promise<SignatureInfo[]> {
  const limit = Math.min(1000, Math.max(1, options.limit ?? 50));
  const params: unknown[] = [options.address, { limit, commitment: HISTORY_COMMITMENT }];
  if (options.before !== undefined) (params[1] as Record<string, unknown>).before = options.before;

  const result = await call<Array<{ signature: string; slot: number; blockTime?: number | null; err?: unknown }>>(
    options.url,
    { jsonrpc: "2.0", id: 1, method: "getSignaturesForAddress", params },
    options.fetchImpl,
    options.signal,
  );

  return result.map((entry) => ({
    signature: entry.signature,
    slot: entry.slot,
    blockTime: entry.blockTime ?? null,
    err: entry.err ?? null,
  }));
}

/** One transaction, in the shape the indexer reads. Returns null when the node has no such record. */
export async function getTransaction(
  options: { url: string; signature: string; fetchImpl: FetchLike; signal?: AbortSignal },
): Promise<RpcTransactionLike | null> {
  const result = await call<{
    slot: number;
    blockTime: number | null;
    transaction: { message: { accountKeys: Array<string | { pubkey: string }>; addressTableLookups?: unknown[] | null } };
    meta: { err: unknown; logMessages?: string[] | null; innerInstructions?: unknown; loadedAddresses?: unknown } | null;
  } | null>(
    options.url,
    {
      jsonrpc: "2.0",
      id: 1,
      method: "getTransaction",
      params: [
        options.signature,
        { encoding: "json", maxSupportedTransactionVersion: 1, commitment: HISTORY_COMMITMENT },
      ],
    },
    options.fetchImpl,
    options.signal,
  );

  if (result === null) return null;

  // Raw JSON contains static account keys; loaded addresses follow them in
  // writable-then-readonly order. jsonParsed account-key objects already
  // contain the expanded list, so do not append those addresses twice.
  const message = result.transaction.message;
  let accountKeys = message.accountKeys.map((key) =>
    typeof key === "string" ? key : key.pubkey,
  );
  if (message.accountKeys.every((key) => typeof key === "string") && result.meta !== null) {
    const loaded = result.meta.loadedAddresses;
    if (loaded !== undefined) {
      const addresses = loaded as { writable?: unknown; readonly?: unknown } | null;
      const isAddressList = (value: unknown): value is string[] =>
        Array.isArray(value) && value.every((key) => typeof key === "string" && key.length > 0);
      if (typeof addresses !== "object" || addresses === null
        || !isAddressList(addresses.writable) || !isAddressList(addresses.readonly)) {
        throw new RpcError("rpc returned invalid loaded addresses", 0);
      }
      accountKeys = accountKeys.concat(addresses.writable, addresses.readonly);
    } else if (result.meta.err === null && (message.addressTableLookups?.length ?? 0) > 0) {
      throw new RpcError("rpc transaction omitted loaded addresses", 0);
    }
  }

  return {
    signature: options.signature,
    slot: result.slot,
    blockTime: result.blockTime,
    transaction: { message: { accountKeys } },
    meta: result.meta === null ? null : {
      err: result.meta.err,
      logMessages: result.meta.logMessages ?? null,
      innerInstructions: result.meta.innerInstructions,
    },
  };
}

/**
 * Read the block's ordered list of transaction signatures, not just the ones matching our
 * address. Some RPCs cannot serve the block; in that case keep the position unknown.
 */
async function getBlockPositions(
  options: { url: string; slot: number; fetchImpl: FetchLike; signal?: AbortSignal },
): Promise<Map<string, number> | undefined> {
  try {
    const result = await call<{ signatures?: unknown } | null>(
      options.url,
      {
        jsonrpc: "2.0",
        id: 1,
        method: "getBlock",
        params: [options.slot, { commitment: HISTORY_COMMITMENT, transactionDetails: "signatures", rewards: false }],
      },
      options.fetchImpl,
      options.signal,
    );
    const signatures = result?.signatures;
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

  return {
    seen: () => seen.size,
    async fetchBatch(signal?: AbortSignal): Promise<RpcTransactionLike[]> {
      const signatures = await getSignaturesForAddress({
        url: options.url,
        address: options.address,
        limit: options.limit ?? 25,
        fetchImpl: options.fetchImpl,
        signal,
      });

      const fresh = signatures.filter((entry) => !seen.has(entry.signature)).reverse();
      const transactions: RpcTransactionLike[] = [];
      let batchSampled = sampled;
      for (const entry of fresh) {
        const transaction = await getTransaction({ url: options.url, signature: entry.signature, fetchImpl: options.fetchImpl, signal });
        if (transaction !== null) {
          // one extra request in N, and the value is labelled as a sample rather than a census
          if (sampleEvery > 0 && batchSampled % sampleEvery === 0) {
            batchSampled += 1;
            try {
              const raw = await call<{ transaction: [string, string] } | null>(
                options.url,
                {
                  jsonrpc: "2.0",
                  id: 1,
                  method: "getTransaction",
                  params: [entry.signature, { encoding: "base64", maxSupportedTransactionVersion: 1, commitment: HISTORY_COMMITMENT }],
                },
                options.fetchImpl,
                signal,
              );
              if (raw !== null && typeof raw.transaction?.[0] === "string") {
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
        const positions = await getBlockPositions({ url: options.url, slot, fetchImpl: options.fetchImpl, signal });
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
    },
  };
}
