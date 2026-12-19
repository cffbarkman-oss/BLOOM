import type {
  RpcAccountInfo,
  RpcBlockhash,
  RpcSignatureInfo,
  RpcTokenLargestAccount,
  RpcTokenSupply,
  RpcTransaction,
  RpcValueResponse,
} from "./types.js";
import { decodeBase58, isBase58 } from "./base58.js";
import { assertSafeLamports } from "./units.js";
import { isReadRecord, readJsonRpcResult, ReadTransportError, safeEndpointHost } from "./read-transport-error.js";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface SolanaRpcOptions {
  endpoint: string;
  /** Injectable for tests and for hosts that provide their own fetch. */
  fetch?: FetchLike;
  timeoutMs?: number;
  maxRetries?: number;
  retryBaseMs?: number;
  retryMaxMs?: number;
  /** Soft client-side ceiling. Set to 0 to disable throttling. */
  requestsPerSecond?: number;
  headers?: Record<string, string>;
  /** Explicit opt-in to retaining private diagnostics from a provider. */
  debug?: boolean;
}

export class RpcError extends ReadTransportError {
  public override readonly name = "RpcError";

  /** Provider data is available only through the explicitly enabled debug option. */
  get data(): unknown {
    const detail = this.debugDetail();
    return isReadRecord(detail) ? detail.data : undefined;
  }
}

export class RpcTransportError extends ReadTransportError {
  public override readonly name = "RpcTransportError";
  readonly #retryAfterMs: number | null;

  get retryAfterMs(): number | null { return this.#retryAfterMs; }

  constructor(kind: "transport failure" | "HTTP failure", endpoint: string, options: {
    status?: number | null;
    retryAfterMs?: number | null;
    debug?: boolean;
    detail?: unknown;
  } = {}) {
    super(kind, endpoint, { ...options, code: options.status ?? 0 });
    this.#retryAfterMs = options.retryAfterMs ?? null;
  }
}

const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_MAX_RETRIES = 4;
const DEFAULT_RETRY_BASE_MS = 250;
const DEFAULT_RETRY_MAX_MS = 8_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfter(response: Response): number | null {
  const header = response.headers.get("retry-after");
  if (header === null) {
    return null;
  }
  const seconds = Number(header);
  return Number.isFinite(seconds) ? Math.max(0, seconds * 1000) : null;
}

/**
 * The only JSON-RPC methods this client sends: the reads behind its typed
 * helpers. Every other method is refused before a request is made.
 */
const READ_METHODS: readonly string[] = [
  "getSlot", "getAccountInfo", "getMultipleAccounts", "getTransaction",
  "getSignaturesForAddress", "getProgramAccounts", "getTokenLargestAccounts",
  "getTokenAccountBalance", "getTokenSupply", "getLatestBlockhash",
  "getGenesisHash", "isBlockhashValid",
];

function isRecordOrNull(value: unknown): boolean {
  return value === null || isReadRecord(value);
}

function isArrayOf(value: unknown, accept: (entry: unknown) => boolean): boolean {
  return Array.isArray(value) && value.every(accept);
}

function isSafeCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/**
 * An account as the node reports it for base64 encoding: its payload pair,
 * owner and executable flag, a safe-integer balance and, if reported, a
 * safe-integer size. `rentEpoch` is not checked, since nodes report u64::MAX
 * for rent-exempt accounts, beyond any exact JavaScript number.
 */
function isBase64AccountOrNull(value: unknown): boolean {
  if (value === null) return true;
  if (!isReadRecord(value)) return false;
  const { data, executable, lamports, owner, space } = value;
  return Array.isArray(data) && data.length === 2 && typeof data[0] === "string" && data[1] === "base64"
    && typeof executable === "boolean" && typeof owner === "string" && isSafeCount(lamports)
    && (space === undefined || isSafeCount(space));
}

/** Refused before sending: a processed read can still be rolled back, so it is never slot-stamped evidence. */
function slotCommitment(commitment: unknown): "confirmed" | "finalized" {
  if (commitment !== "confirmed" && commitment !== "finalized") {
    throw new RangeError("a slot-stamped read needs commitment confirmed or finalized");
  }
  return commitment;
}

/** A token amount as the node reports it: base units as a digit string, plus the mint decimals. */
function isTokenAmount(value: unknown): boolean {
  return isReadRecord(value) && typeof value.amount === "string" && /^\d+$/.test(value.amount)
    && typeof value.decimals === "number" && Number.isSafeInteger(value.decimals) && value.decimals >= 0;
}

/**
 * Base58 text of exactly `bytes` bytes: 32 for a hash, 64 for a signature.
 * Longer text (over 44 or 88 characters) is refused undecoded.
 */
function isBase58Bytes(value: unknown, bytes: 32 | 64): value is string {
  return typeof value === "string" && value.length <= (bytes === 32 ? 44 : 88) && isBase58(value)
    && decodeBase58(value).length === bytes;
}

/** Throws unless `method` is in READ_METHODS. The message never echoes an unprintable method name. */
function assertReadMethod(method: string): void {
  if (!READ_METHODS.includes(method)) {
    const name = typeof method === "string" && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(method) ? method : "(unprintable)";
    throw new Error("SolanaRpc is read-only: JSON-RPC method " + name + " is not an admitted read and was not sent");
  }
}

/**
 * Read-only JSON-RPC client tuned for the failure modes public Solana endpoints
 * actually exhibit: 429 bursts, transient 5xx, dropped sockets and -32005 style
 * "node is behind" responses.
 *
 * Enforced rule: `call()` sends only the methods in READ_METHODS. Any other
 * method (sendTransaction, requestAirdrop, simulateTransaction, ...) is refused
 * before throttling or fetching, so nothing that could change state is sent,
 * let alone sent again. Admitted reads are retried with full jitter.
 *
 * A reply that is not a well-formed JSON-RPC result of the expected shape, or
 * whose id is not the request's id, is an "invalid response" error. It is never read as an empty observation.
 *
 * The endpoint (which may carry an `?api-key=`) and the request headers are
 * ECMAScript private fields: neither enumerable nor reachable from outside, so
 * `JSON.stringify` or `util.inspect` of a client never prints them. Callers see
 * only `host`; errors carry only the host as well.
 */
export class SolanaRpc {
  readonly #endpoint: string;
  readonly #headers: Record<string, string>;

  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly retryBaseMs: number;
  private readonly retryMaxMs: number;
  private readonly requestsPerSecond: number;
  private readonly debug: boolean;

  private nextId = 1;
  private readonly recentRequests: number[] = [];

  constructor(options: SolanaRpcOptions) {
    if (!options.endpoint) {
      throw new Error("SolanaRpc requires an endpoint");
    }
    this.#endpoint = options.endpoint;
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.retryBaseMs = options.retryBaseMs ?? DEFAULT_RETRY_BASE_MS;
    this.retryMaxMs = options.retryMaxMs ?? DEFAULT_RETRY_MAX_MS;
    this.requestsPerSecond = options.requestsPerSecond ?? 0;
    this.#headers = options.headers ?? {};
    this.debug = options.debug === true;
  }

  /** The endpoint's host for diagnostics: no scheme, path, query or credentials. */
  get host(): string | null {
    return safeEndpointHost(this.#endpoint);
  }

  private async throttle(): Promise<void> {
    if (this.requestsPerSecond <= 0) {
      return;
    }
    const windowMs = 1_000;
    const now = Date.now();
    while (this.recentRequests.length > 0 && now - (this.recentRequests[0] as number) > windowMs) {
      this.recentRequests.shift();
    }
    if (this.recentRequests.length >= this.requestsPerSecond) {
      const oldest = this.recentRequests[0] as number;
      await sleep(Math.max(0, windowMs - (now - oldest)));
      return this.throttle();
    }
    this.recentRequests.push(now);
  }

  private backoff(attempt: number, retryAfterMs: number | null): number {
    if (retryAfterMs !== null) {
      return Math.min(retryAfterMs, this.retryMaxMs);
    }
    const exponential = Math.min(this.retryBaseMs * 2 ** attempt, this.retryMaxMs);
    return Math.floor(exponential * (0.5 + Math.random() * 0.5));
  }

  /**
   * Performs a single read-only JSON-RPC call with retries. The envelope is
   * checked here; the typed helpers below also check the result shape.
   */
  async call<T>(method: string, params: unknown[] = []): Promise<T> {
    // Before throttling, fetching and the retry loop: a refused method is never sent.
    assertReadMethod(method);
    let lastError: unknown;

    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      await this.throttle();
      try {
        return await this.callOnce<T>(method, params);
      } catch (error) {
        lastError = error;
        const retryable =
          error instanceof RpcTransportError ||
          (error instanceof RpcError && (error.code === 429 || error.code === -32005));
        if (!retryable || attempt === this.maxRetries) {
          throw error;
        }
        const retryAfter =
          error instanceof RpcTransportError ? error.retryAfterMs : null;
        await sleep(this.backoff(attempt, retryAfter));
      }
    }

    throw lastError instanceof Error ? lastError : new RpcError("RPC error", this.#endpoint, { code: -1 });
  }

  private async callOnce<T>(method: string, params: unknown[]): Promise<T> {
    // Checked again here, so the allow-list cannot be bypassed through this private method.
    assertReadMethod(method);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const id = this.nextId;

    try {
      this.nextId += 1;
      const response = await this.fetchImpl(this.#endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...this.#headers,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new RpcTransportError(
          "HTTP failure", this.#endpoint,
          { status: response.status, retryAfterMs: parseRetryAfter(response) },
        );
      }

      const payload: unknown = await response.json();
      // A missing result, a reply id other than this request's id or a malformed
      // error object is an "invalid response" (code 0, not retried), never a
      // successful read: a reply that belongs to another request is not decoded.
      return readJsonRpcResult(payload, id, (kind, code) => {
        throw new RpcError(kind, this.#endpoint, {
          code, status: response.status, debug: this.debug,
          detail: kind === "RPC error" && isReadRecord(payload) ? payload.error : payload,
        });
      }) as T;
    } catch (error) {
      if (error instanceof RpcTransportError || error instanceof RpcError) {
        throw error;
      }
      if (error instanceof Error && error.name === "AbortError") {
        throw new RpcTransportError("transport failure", this.#endpoint, { debug: this.debug, detail: error });
      }
      throw new RpcTransportError(
        "transport failure", this.#endpoint,
        { debug: this.debug, detail: error },
      );
    } finally {
      clearTimeout(timer);
    }
  }

  /** A result of the wrong shape is a provider fault. It is never read as "nothing there". */
  private shaped<T>(result: unknown, accept: (result: unknown) => boolean): T {
    if (!accept(result)) {
      throw new RpcError("invalid response", this.#endpoint, { debug: this.debug, detail: result });
    }
    return result as T;
  }

  /** Reads `value` from a `{ context, value }` result. A missing `value` is malformed, not empty. */
  private valueOf<T>(result: unknown, accept: (value: unknown) => boolean): T {
    return this.shaped<RpcValueResponse<T>>(result, (reply) => isReadRecord(reply) && accept(reply.value)).value;
  }

  /** Reads `{ context: { slot }, value }`. A missing or malformed slot is malformed: never a read without a slot. */
  private atSlot<T>(result: unknown, accept: (value: unknown) => boolean): { slot: number; value: T } {
    const reply = this.shaped<RpcValueResponse<T>>(
      result,
      (candidate) => isReadRecord(candidate) && isReadRecord(candidate.context)
        && isSafeCount(candidate.context.slot) && accept(candidate.value),
    );
    return { slot: reply.context.slot, value: reply.value };
  }

  async getSlot(): Promise<number> {
    return this.shaped<number>(
      await this.call<unknown>("getSlot", [{ commitment: "confirmed" }]),
      (slot) => typeof slot === "number" && Number.isSafeInteger(slot) && slot >= 0,
    );
  }

  async getAccountInfo(address: string): Promise<RpcAccountInfo | null> {
    const account = this.valueOf<RpcAccountInfo | null>(
      await this.call<unknown>("getAccountInfo", [address, { encoding: "base64", commitment: "confirmed" }]),
      isRecordOrNull,
    );
    if (account !== null) {
      assertSafeLamports(account.lamports, "lamports");
    }
    return account;
  }

  async getMultipleAccounts(addresses: string[]): Promise<Array<RpcAccountInfo | null>> {
    if (addresses.length === 0) {
      return [];
    }
    // One entry per requested address, in order: callers pair them by index.
    const accounts = this.valueOf<Array<RpcAccountInfo | null>>(
      await this.call<unknown>("getMultipleAccounts", [addresses, { encoding: "base64", commitment: "confirmed" }]),
      (value) => isArrayOf(value, isRecordOrNull) && (value as unknown[]).length === addresses.length,
    );
    for (const account of accounts) {
      if (account !== null) {
        assertSafeLamports(account.lamports, "lamports");
      }
    }
    return accounts;
  }

  /**
   * The account at `address` and the slot the node read it at (`context.slot`),
   * at an explicit commitment; `value` is null when no account exists at that
   * slot. The request is the one `getAccountInfo` sends, with the given
   * commitment. A reply without a non-negative safe-integer slot, or whose
   * account lacks a base64 payload, owner, executable flag or safe-integer
   * balance, is an invalid response, never a read without a slot.
   */
  async getAccountInfoAt(
    address: string,
    commitment: "confirmed" | "finalized",
  ): Promise<{ slot: number; value: RpcAccountInfo | null }> {
    const params = [address, { encoding: "base64", commitment: slotCommitment(commitment) }];
    return this.atSlot(await this.call<unknown>("getAccountInfo", params), isBase64AccountOrNull);
  }

  /**
   * Several accounts read from one bank: every entry holds at the returned
   * slot, one entry per address in request order (null where no account
   * exists). Commitment and shape rules are those of `getAccountInfoAt`. An
   * empty list is refused before sending: it has no slot.
   */
  async getMultipleAccountsAt(
    addresses: readonly string[],
    commitment: "confirmed" | "finalized",
  ): Promise<{ slot: number; value: Array<RpcAccountInfo | null> }> {
    const count = addresses.length;
    if (count === 0) throw new RangeError("getMultipleAccountsAt needs at least one address");
    const params = [[...addresses], { encoding: "base64", commitment: slotCommitment(commitment) }];
    return this.atSlot(
      await this.call<unknown>("getMultipleAccounts", params),
      (value) => isArrayOf(value, isBase64AccountOrNull) && (value as unknown[]).length === count,
    );
  }

  /**
   * Fetches a confirmed transaction.
   *
   * Defaults to maxSupportedTransactionVersion 1. pump.fun launches now arrive
   * as version-1 transactions, and a client pinned to 0 is rejected outright
   * with -32015 rather than quietly returning null - which is how an indexer
   * ends up missing every launch while looking healthy.
   */
  async getTransaction(
    signature: string,
    options: { version?: number } = {},
  ): Promise<RpcTransaction | null> {
    const transaction = this.shaped<RpcTransaction | null>(await this.call<unknown>("getTransaction", [
      signature,
      {
        encoding: "jsonParsed",
        commitment: "confirmed",
        maxSupportedTransactionVersion: options.version ?? 1,
      },
    ]), isRecordOrNull);
    const meta = transaction?.meta;
    if (meta !== undefined && meta !== null) {
      assertSafeLamports(meta.fee, "meta.fee");
      for (const balance of meta.preBalances) {
        assertSafeLamports(balance, "meta.preBalances");
      }
      for (const balance of meta.postBalances) {
        assertSafeLamports(balance, "meta.postBalances");
      }
    }
    return transaction;
  }

  async getSignaturesForAddress(
    address: string,
    options: { limit?: number; before?: string; until?: string } = {},
  ): Promise<RpcSignatureInfo[]> {
    const params: Record<string, unknown> = { limit: options.limit ?? 100 };
    if (options.before !== undefined) {
      params.before = options.before;
    }
    if (options.until !== undefined) {
      params.until = options.until;
    }
    return this.shaped<RpcSignatureInfo[]>(
      await this.call<unknown>("getSignaturesForAddress", [address, params]),
      (rows) => isArrayOf(rows, isReadRecord),
    );
  }

  /**
   * Largest token accounts for a mint.
   *
   * The RPC caps this at 20 accounts regardless of the limit passed. That is
   * enough for top-N concentration (which is the metric that matters) but not
   * for a full holder distribution - that needs an indexer.
   */
  /**
   * Accounts owned by a program, with a filter config. Used for full holder scans; expensive by
   * nature, and a public endpoint may refuse it.
   */
  async getProgramAccounts(programId: string, config: unknown): Promise<Array<{ pubkey: string; account: RpcAccountInfo }>> {
    return this.shaped(
      await this.call<unknown>("getProgramAccounts", [programId, config]),
      (rows) => isArrayOf(rows, isReadRecord),
    );
  }

  async getTokenLargestAccounts(mint: string): Promise<RpcTokenLargestAccount[]> {
    // An empty array from the node stays empty; a missing or non-array `value` throws.
    return this.valueOf<RpcTokenLargestAccount[]>(
      await this.call<unknown>("getTokenLargestAccounts", [mint, { commitment: "confirmed" }]),
      (value) => isArrayOf(value, isReadRecord),
    );
  }

  async getTokenAccountBalance(address: string): Promise<{ amount: string; decimals: number }> {
    const balance = this.valueOf<{ amount: string; decimals: number } | null>(
      await this.call<unknown>("getTokenAccountBalance", [address, { commitment: "confirmed" }]),
      (value) => value === null || isTokenAmount(value),
    );
    if (balance === null) throw new Error("no token account at " + address);
    return balance;
  }

  /**
   * Total supply of a mint. A node answers an unknown mint with a JSON-RPC
   * error, so a missing or null `value` is a malformed reply and throws; this
   * method no longer turns one into `null` ("no supply").
   */
  async getTokenSupply(mint: string): Promise<RpcTokenSupply | null> {
    return this.valueOf<RpcTokenSupply>(
      await this.call<unknown>("getTokenSupply", [mint, { commitment: "confirmed" }]),
      isTokenAmount,
    );
  }

  async getLatestBlockhash(): Promise<RpcBlockhash> {
    return this.valueOf<RpcBlockhash>(
      await this.call<unknown>("getLatestBlockhash", [{ commitment: "confirmed" }]),
      (value) => isReadRecord(value) && typeof value.blockhash === "string" && value.blockhash.length > 0
        && typeof value.lastValidBlockHeight === "number" && Number.isSafeInteger(value.lastValidBlockHeight)
        && value.lastValidBlockHeight >= 0,
    );
  }

  /**
   * The genesis hash of the cluster behind this endpoint, read afresh on every call.
   * A cluster check (for example `requireCluster`) decides which hash is admitted.
   * This read checks only the shape: base58 text of 32 bytes.
   * Any other reply is an invalid response, never a hash.
   */
  async getGenesisHash(): Promise<string> {
    return this.shaped<string>(await this.call<unknown>("getGenesisHash", []), (hash) => isBase58Bytes(hash, 32));
  }

  /**
   * Whether the finalized bank still accepts `blockhash`, with that bank's slot.
   * The request always sends commitment finalized; no option changes that.
   *
   * True: that bank accepts it, so expiry is not proven.
   * False alone does not prove expiry.
   * That bank reads false for any hash it has not seen.
   * It may be too new for that bank, or from another fork or cluster.
   * Expiry is proven by finalized block height (outcome-observer.ts).
   * This read can only confirm that proof.
   *
   * Any blockhash other than base58 text of 32 bytes is refused before sending.
   */
  async isBlockhashValid(blockhash: string): Promise<{ slot: number; value: boolean }> {
    if (!isBase58Bytes(blockhash, 32)) throw new TypeError("isBlockhashValid needs a base58 blockhash of 32 bytes");
    return this.atSlot(
      await this.call<unknown>("isBlockhashValid", [blockhash, { commitment: "finalized" }]),
      (value) => typeof value === "boolean",
    );
  }

  /**
   * One transaction's finalized receipt: the node's raw `getTransaction` result.
   * The request is fixed: commitment finalized, encoding json, maxSupportedTransactionVersion 0.
   * That is RECEIPT_READ_CONFIG (receipt-replay.ts), the one read replayReceipts makes.
   *
   * Null means the node has no such transaction at finalized commitment.
   * It never means the transaction did not land.
   * A result that is neither an object nor null is an invalid response.
   * Nothing inside it is checked here: replayReceipts checks what it reads.
   * Parsing loses precision past 2^53; replayReceipts reads such numbers as unknown.
   * A version 1 transaction is refused by the node (-32015).
   * That throws RpcError, never null.
   *
   * Any signature other than base58 text of 64 bytes is refused before sending.
   */
  async getFinalizedReceipt(signature: string): Promise<Record<string, unknown> | null> {
    if (!isBase58Bytes(signature, 64)) throw new TypeError("getFinalizedReceipt needs a base58 signature of 64 bytes");
    return this.shaped<Record<string, unknown> | null>(await this.call<unknown>("getTransaction", [
      signature,
      { commitment: "finalized", encoding: "json", maxSupportedTransactionVersion: 0 },
    ]), isRecordOrNull);
  }
}
