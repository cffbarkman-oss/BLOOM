import type {
  RpcAccountInfo,
  RpcBlockhash,
  RpcSignatureInfo,
  RpcTokenLargestAccount,
  RpcTokenSupply,
  RpcTransaction,
  RpcValueResponse,
} from "./types.js";
import { assertSafeLamports } from "./units.js";
import { isReadRecord, ReadTransportError } from "./read-transport-error.js";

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
 * JSON-RPC client tuned for the failure modes public Solana endpoints actually
 * exhibit: 429 bursts, transient 5xx, dropped sockets and -32005 style
 * "node is behind" responses.
 *
 * Every call is retried with full jitter; the client never retries a request
 * that may have mutated state, which is safe here because every method used by
 * this repository is read-only.
 */
export class SolanaRpc {
  public readonly endpoint: string;

  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly retryBaseMs: number;
  private readonly retryMaxMs: number;
  private readonly requestsPerSecond: number;
  private readonly headers: Record<string, string>;
  private readonly debug: boolean;

  private nextId = 1;
  private readonly recentRequests: number[] = [];

  constructor(options: SolanaRpcOptions) {
    if (!options.endpoint) {
      throw new Error("SolanaRpc requires an endpoint");
    }
    this.endpoint = options.endpoint;
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.retryBaseMs = options.retryBaseMs ?? DEFAULT_RETRY_BASE_MS;
    this.retryMaxMs = options.retryMaxMs ?? DEFAULT_RETRY_MAX_MS;
    this.requestsPerSecond = options.requestsPerSecond ?? 0;
    this.headers = options.headers ?? {};
    this.debug = options.debug === true;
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

  /** Performs a single JSON-RPC call with retries. */
  async call<T>(method: string, params: unknown[] = []): Promise<T> {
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

    throw lastError instanceof Error ? lastError : new RpcError("RPC error", this.endpoint, { code: -1 });
  }

  private async callOnce<T>(method: string, params: unknown[]): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const id = this.nextId;

    try {
      this.nextId += 1;
      const response = await this.fetchImpl(this.endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...this.headers,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new RpcTransportError(
          "HTTP failure", this.endpoint,
          { status: response.status, retryAfterMs: parseRetryAfter(response) },
        );
      }

      const payload = (await response.json()) as {
        result?: T;
        error?: { code?: number; message?: string; data?: unknown };
      };

      if (payload.error !== undefined) {
        const code = Number.isSafeInteger(payload.error.code) ? payload.error.code! : -1;
        throw new RpcError(
          "RPC error", this.endpoint,
          { code, status: response.status, debug: this.debug, detail: payload.error },
        );
      }

      return payload.result as T;
    } catch (error) {
      if (error instanceof RpcTransportError || error instanceof RpcError) {
        throw error;
      }
      if (error instanceof Error && error.name === "AbortError") {
        throw new RpcTransportError("transport failure", this.endpoint, { debug: this.debug, detail: error });
      }
      throw new RpcTransportError(
        "transport failure", this.endpoint,
        { debug: this.debug, detail: error },
      );
    } finally {
      clearTimeout(timer);
    }
  }

  async getSlot(): Promise<number> {
    return this.call<number>("getSlot", [{ commitment: "confirmed" }]);
  }

  async getAccountInfo(address: string): Promise<RpcAccountInfo | null> {
    const response = await this.call<RpcValueResponse<RpcAccountInfo | null>>(
      "getAccountInfo",
      [address, { encoding: "base64", commitment: "confirmed" }],
    );
    if (response.value !== null) {
      assertSafeLamports(response.value.lamports, "lamports");
    }
    return response.value;
  }

  async getMultipleAccounts(addresses: string[]): Promise<Array<RpcAccountInfo | null>> {
    if (addresses.length === 0) {
      return [];
    }
    const response = await this.call<RpcValueResponse<Array<RpcAccountInfo | null>>>(
      "getMultipleAccounts",
      [addresses, { encoding: "base64", commitment: "confirmed" }],
    );
    const accounts = response.value ?? [];
    for (const account of accounts) {
      if (account !== null) {
        assertSafeLamports(account.lamports, "lamports");
      }
    }
    return accounts;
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
    const transaction = await this.call<RpcTransaction | null>("getTransaction", [
      signature,
      {
        encoding: "jsonParsed",
        commitment: "confirmed",
        maxSupportedTransactionVersion: options.version ?? 1,
      },
    ]);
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
    return this.call<RpcSignatureInfo[]>("getSignaturesForAddress", [address, params]);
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
  async getProgramAccounts(programId: string, config: unknown): Promise<Array<{ pubkey: string; account: { data: [string, string] } }>> {
    return this.call("getProgramAccounts", [programId, config]);
  }

  async getTokenLargestAccounts(mint: string): Promise<RpcTokenLargestAccount[]> {
    const response = await this.call<RpcValueResponse<RpcTokenLargestAccount[]>>(
      "getTokenLargestAccounts",
      [mint, { commitment: "confirmed" }],
    );
    return response.value ?? [];
  }

  async getTokenAccountBalance(address: string): Promise<{ amount: string; decimals: number }> {
    const response = await this.call<RpcValueResponse<{ amount: string; decimals: number }>>("getTokenAccountBalance", [
      address,
      { commitment: "confirmed" },
    ]);
    if (response.value === null || response.value === undefined) throw new Error("no token account at " + address);
    return response.value;
  }

  async getTokenSupply(mint: string): Promise<RpcTokenSupply | null> {
    const response = await this.call<RpcValueResponse<RpcTokenSupply>>("getTokenSupply", [
      mint,
      { commitment: "confirmed" },
    ]);
    return response.value ?? null;
  }

  async getLatestBlockhash(): Promise<RpcBlockhash> {
    const response = await this.call<RpcValueResponse<RpcBlockhash>>("getLatestBlockhash", [
      { commitment: "confirmed" },
    ]);
    return response.value;
  }
}
