/**
 * Live RPC reads. Each one states its commitment, and none is sent before the cluster is proven.
 *
 * The history fetcher (fetcher.ts) always reads finalized, because the indexer stores what it returns. A live view also
 * wants trades that are only confirmed, and those can still be rolled back. So there is no default here: the caller names
 * the commitment of each read and keeps the two kinds apart.
 *
 * Cluster. The endpoint first has to name the expected genesis hash. Until then only `getGenesisHash` is sent. One match
 * is enough for all later reads. Any later answer that names another cluster withdraws it, also for reads under way.
 *
 * Honesty. What the node does not have is null. It is never zero, and never an empty list. A reply that is malformed,
 * belongs to another request or leaves out part of a transaction is an error. An error names at most the host of the
 * endpoint, because the rest of the URL and the body of a reply can hold a key.
 *
 * For the host: a call sends one request, plus `getGenesisHash` while the cluster is not proven. Reads that start together
 * before that each ask for it, so call `proveCluster` first. Nothing here retries, paces or limits the wait: that is up to
 * `signal` and `fetchImpl`. Nothing here signs or sends a transaction.
 */
import { isReadRecord, readJsonRpcResult, safeEndpointHost } from "@bark/solana";
import { RpcError, type FetchLike, type RpcTransactionLike, type SignatureInfo } from "./fetcher.js";

/** What is confirmed can still be rolled back. Nodes give no history below that level, so there is no third one. */
export type LiveCommitment = "confirmed" | "finalized";

export interface LiveReadsOptions {
  /** The http or https endpoint. It can hold a key, so it is never told to anyone but `fetchImpl`. */
  readonly url: string;
  readonly fetchImpl: FetchLike;
  /** The cluster that the endpoint has to be on: devnet, testnet or your own validator. Mainnet is refused. */
  readonly genesisHash: string;
  /** Hears the RPC method of each request before it is sent. What it throws is ignored. */
  readonly onRequest?: (method: string) => void;
}

/** A transaction as the indexer reads it, with what a view of balances and instructions needs besides. */
export interface LiveTransaction extends RpcTransactionLike {
  /** `accountKeys` has every account: the message's own, then the loaded ones, writable first. All indexes below refer to it. */
  readonly transaction: { readonly message: { readonly accountKeys: string[]; readonly instructions: unknown[] } };
  /** The lists are as the node gave them, and their rows are not checked. Null means not recorded, which is not "none". */
  readonly meta: {
    readonly err: unknown;
    readonly logMessages: string[] | null;
    readonly innerInstructions: unknown[] | null;
    readonly preTokenBalances: unknown[] | null;
    readonly postTokenBalances: unknown[] | null;
  } | null;
}

export interface LiveReads {
  /** Asks afresh which cluster the endpoint is on. It returns the answer also when that is another cluster. */
  getGenesisHash(signal?: AbortSignal): Promise<string>;
  /** Asks afresh too, but rejects with `WrongClusterError` when the endpoint is on another cluster. */
  proveCluster(signal?: AbortSignal): Promise<void>;
  /** Whether the node accepts the blockhash. False is no proof of expiry: the node may not have seen it yet. */
  isRecentBlockhash(blockhash: string, commitment: LiveCommitment, signal?: AbortSignal): Promise<boolean>;
  getSlot(commitment: LiveCommitment, signal?: AbortSignal): Promise<number>;
  /**
   * The block time in Unix seconds. Null when the slot was skipped or has no known time. This RPC method takes no
   * commitment, and a node also answers for a slot that may be rolled back. So ask for slots that a read has shown.
   */
  getBlockTime(slot: number, signal?: AbortSignal): Promise<number | null>;
  /**
   * Newest first, at most `limit` rows (1 to 1,000), and only rows older than `before` when it is given. The order is that
   * of the node and is not checked. One malformed row refuses the whole listing, since a listing with a hole would look complete.
   */
  getSignaturesForAddress(
    request: { readonly address: string; readonly limit: number; readonly before?: string },
    commitment: LiveCommitment,
    signal?: AbortSignal,
  ): Promise<SignatureInfo[]>;
  /** Null when the node has no such transaction at this commitment. It can still have landed. */
  getTransaction(signature: string, commitment: LiveCommitment, signal?: AbortSignal): Promise<LiveTransaction | null>;
}

/** The endpoint works, but it is on another cluster than the host expects. */
export class WrongClusterError extends Error {
  constructor(host: string | null) {
    super("the endpoint is not on the expected cluster (host=" + (host ?? "unknown") + ")");
    this.name = "WrongClusterError";
  }
}

const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
/** 32 bytes in base58: an address, a blockhash or a genesis hash. */
const BASE58_32 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/u;
/** 64 bytes in base58. */
const BASE58_64 = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/u;
/** The slot was skipped. The second code is the answer of a node that looked in its archive. */
const SKIPPED_SLOT: readonly number[] = [-32_007, -32_009];

const matches = (pattern: RegExp, value: unknown): value is string => typeof value === "string" && pattern.test(value);
const isSlot = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
/** No block is from 1970, so zero is never a block time here. */
const isTimeOrNull = (value: unknown): value is number | null => value === null || (isSlot(value) && value > 0);
const isListOrNull = (value: unknown): value is unknown[] | null => value === null || Array.isArray(value);
const isAddressList = (value: unknown): value is string[] => Array.isArray(value) && value.every((key) => matches(BASE58_32, key));

function checkCommitment(commitment: unknown): LiveCommitment {
  if (commitment !== "confirmed" && commitment !== "finalized") throw new RangeError("commitment must be confirmed or finalized");
  return commitment;
}

// Each reader below gives undefined for a malformed result.

function listingOf(result: unknown, limit: number): SignatureInfo[] | undefined {
  if (!Array.isArray(result) || result.length > limit) return undefined;
  const found: SignatureInfo[] = [];
  for (const row of result as unknown[]) {
    if (!isReadRecord(row)) return undefined;
    const { signature, slot, blockTime = null, err } = row;
    // Without `err` nobody knows if the transaction succeeded.
    if (!matches(BASE58_64, signature) || !isSlot(slot) || !isTimeOrNull(blockTime) || err === undefined) return undefined;
    found.push({ signature, slot, blockTime, err });
  }
  return found;
}

/** The accounts from lookup tables, writable first. All have to be there: one that is missing moves those behind it. */
function loadedKeys(lookups: unknown, loaded: unknown): string[] | undefined {
  if (!Array.isArray(lookups) || !isReadRecord(loaded)) return undefined;
  const { writable = [], readonly: readable = [] } = loaded;
  if (!isAddressList(writable) || !isAddressList(readable)) return undefined;
  let [writes, reads] = [0, 0];
  for (const table of lookups as unknown[]) {
    if (!isReadRecord(table) || !Array.isArray(table.writableIndexes) || !Array.isArray(table.readonlyIndexes)) return undefined;
    writes += table.writableIndexes.length;
    reads += table.readonlyIndexes.length;
  }
  return writable.length === writes && readable.length === reads ? [...writable, ...readable] : undefined;
}

function transactionOf(result: unknown, asked: string): LiveTransaction | null | undefined {
  if (result === null) return null;
  if (!isReadRecord(result) || !isReadRecord(result.transaction) || !isReadRecord(result.transaction.message)) return undefined;
  const { slot, blockTime = null, transactionIndex, meta } = result;
  const { signatures, message } = result.transaction;
  const { accountKeys, instructions, addressTableLookups } = message;
  // The first signature is the id of a transaction. Another one means that this is not the one that was asked for.
  if (!isSlot(slot) || !isTimeOrNull(blockTime) || !Array.isArray(signatures) || signatures[0] !== asked) return undefined;
  if (!isAddressList(accountKeys) || !Array.isArray(instructions) || (meta !== null && !isReadRecord(meta))) return undefined;
  const loaded = loadedKeys(addressTableLookups ?? [], meta?.loadedAddresses ?? {});
  if (loaded === undefined) return undefined;
  const known = {
    signature: asked, slot, blockTime,
    // The place in the block, when the provider gives it. Without it the place is unknown.
    ...(isSlot(transactionIndex) ? { transactionIndex } : {}),
    transaction: { message: { accountKeys: [...accountKeys, ...loaded], instructions: instructions as unknown[] } },
  };
  if (meta === null) return { ...known, meta };
  const { err, logMessages = null, innerInstructions = null, preTokenBalances = null, postTokenBalances = null } = meta;
  if (err === undefined || !isListOrNull(logMessages) || !isListOrNull(innerInstructions)) return undefined;
  if (!isListOrNull(preTokenBalances) || !isListOrNull(postTokenBalances)) return undefined;
  if (logMessages?.some((line) => typeof line !== "string")) return undefined;
  return { ...known, meta: { err, logMessages: logMessages as string[] | null, innerInstructions, preTokenBalances, postTokenBalances } };
}

/** `text()`, but an abort always ends it. Node's fetch can forget its signal when a major GC runs after the headers are in. */
async function textOf(response: Awaited<ReturnType<FetchLike>>, signal: AbortSignal | undefined): Promise<string> {
  if (!signal || !response.body) return response.text();
  const reader = response.body.getReader();
  const stop = () => { reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", stop, { once: true });
  if (signal.aborted) stop();
  const chunks: Uint8Array[] = [];
  try {
    for (let part = await reader.read(); !part.done; part = await reader.read()) chunks.push(part.value);
  } finally {
    signal.removeEventListener("abort", stop);
  }
  signal.throwIfAborted(); // A cancelled read ends like a finished one. Half a body must not pass for a whole one.
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/** Bad options throw at once. Nothing is sent before the first call. */
export function createLiveReads(options: LiveReadsOptions): LiveReads {
  const { url, fetchImpl, genesisHash, onRequest } = options;
  const host = typeof url === "string" ? safeEndpointHost(url) : null;
  if (host === null) throw new TypeError("url must be an http or https URL");
  if (typeof fetchImpl !== "function") throw new TypeError("fetchImpl must be a function");
  if (!matches(BASE58_32, genesisHash)) throw new TypeError("genesisHash must be the base58 genesis hash of a cluster");
  if (genesisHash === MAINNET_GENESIS) throw new TypeError("live reads are not for mainnet");
  if (onRequest !== undefined && typeof onRequest !== "function") throw new TypeError("onRequest must be a function when given");
  let lastId = 0;
  let isProven = false;
  /** How often the endpoint has named another cluster. An answer counts only if this stood still since its request. */
  let refusals = 0;

  function tell(method: string): void {
    try {
      void Promise.resolve(onRequest?.(method)).catch(() => {});
    } catch {
      // An observer that fails must not end the read.
    }
  }

  /** One request. `parse` gives undefined for a malformed result. */
  async function send<T>(
    method: string, params: readonly unknown[], signal: AbortSignal | undefined, parse: (result: unknown) => T | undefined,
  ): Promise<T> {
    if (signal?.aborted) throw new RpcError("transport failure", url);
    // Every request has its own id, so the answer to another one never passes.
    const id = (lastId += 1);
    tell(method);
    let status: number | null = null;
    let isOk: boolean;
    let text: string;
    try {
      const response = await fetchImpl(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
        signal,
        // A followed redirect would let a host answer whose cluster nobody has checked.
        redirect: "error",
      });
      ({ status, ok: isOk } = response);
      text = await textOf(response, signal);
    } catch {
      // What was thrown can name the whole URL, so it is not passed on.
      throw new RpcError("transport failure", url, { status });
    }
    if (!isOk) throw new RpcError("HTTP failure", url, { code: status, status });
    let payload: unknown;
    try {
      payload = JSON.parse(text);
    } catch {
      throw new RpcError("non-JSON response", url, { code: status, status });
    }
    const malformed = () => new RpcError("invalid response", url, { status });
    if (!isReadRecord(payload) || payload.jsonrpc !== "2.0" || payload.id !== id) throw malformed();
    const value = parse(readJsonRpcResult(payload, id, (kind, code) => { throw new RpcError(kind, url, { code, status }); }));
    if (value === undefined) throw malformed();
    return value;
  }

  async function getGenesisHash(signal?: AbortSignal): Promise<string> {
    const before = refusals;
    const hash = await send("getGenesisHash", [], signal, (result) => (matches(BASE58_32, result) ? result : undefined));
    if (hash !== genesisHash) {
      refusals += 1;
      isProven = false;
    } else if (before === refusals) {
      isProven = true;
    }
    return hash;
  }

  async function proveCluster(signal?: AbortSignal): Promise<void> {
    const hash = await getGenesisHash(signal);
    if (hash !== genesisHash || !isProven) throw new WrongClusterError(host);
  }

  /** One request on the proven cluster. `recover` sees only the failures of that request, not those of the proof. */
  async function read<T>(
    method: string, params: readonly unknown[], signal: AbortSignal | undefined, parse: (result: unknown) => T | undefined,
    recover: (error: unknown) => T = (error) => { throw error; },
  ): Promise<T> {
    if (!isProven) await proveCluster(signal);
    const before = refusals;
    const value = await send(method, params, signal, parse).catch(recover);
    if (before !== refusals) throw new WrongClusterError(host);
    return value;
  }

  return {
    getGenesisHash,
    proveCluster,
    async isRecentBlockhash(blockhash, commitment, signal) {
      if (!matches(BASE58_32, blockhash)) throw new TypeError("blockhash must be base58 text of 32 bytes");
      return read("isBlockhashValid", [blockhash, { commitment: checkCommitment(commitment) }], signal,
        (result) => (isReadRecord(result) && typeof result.value === "boolean" ? result.value : undefined));
    },
    async getSlot(commitment, signal) {
      return read("getSlot", [{ commitment: checkCommitment(commitment) }], signal, (result) => (isSlot(result) ? result : undefined));
    },
    async getBlockTime(slot, signal) {
      if (!isSlot(slot)) throw new RangeError("slot must be a nonnegative safe integer");
      return read<number | null>("getBlockTime", [slot], signal, (result) => (isTimeOrNull(result) ? result : undefined), (error) => {
        if (error instanceof RpcError && SKIPPED_SLOT.includes(error.code)) return null;
        throw error;
      });
    },
    async getSignaturesForAddress(request, commitment, signal) {
      const { address, limit, before } = request;
      if (!matches(BASE58_32, address)) throw new TypeError("address must be base58 text of 32 bytes");
      if (!Number.isInteger(limit) || limit < 1 || limit > 1_000) throw new RangeError("limit must be an integer from 1 to 1000");
      if (before !== undefined && !matches(BASE58_64, before)) throw new TypeError("before must be a base58 signature");
      const config = { limit, commitment: checkCommitment(commitment), ...(before === undefined ? {} : { before }) };
      return read("getSignaturesForAddress", [address, config], signal, (result) => listingOf(result, limit));
    },
    async getTransaction(signature, commitment, signal) {
      if (!matches(BASE58_64, signature)) throw new TypeError("signature must be a base58 signature");
      const config = { encoding: "json", maxSupportedTransactionVersion: 1, commitment: checkCommitment(commitment) };
      return read("getTransaction", [signature, config], signal, (result) => transactionOf(result, signature));
    },
  };
}
