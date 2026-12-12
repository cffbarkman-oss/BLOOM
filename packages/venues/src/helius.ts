import { isReadRecord, ReadTransportError, readJsonRpcResult, SolanaRpc, type FetchLike } from "@bark/solana";
import { VenueAuthRequiredError } from "./types.js";

/**
 * Helius: managed Solana RPC reads and DAS asset queries. Sender and all
 * transaction submission paths are outside this adapter's contract.
 *
 * DAS (Digital Asset Standard) is the piece a plain RPC cannot do: fetching
 * token metadata, authorities and ownership in one call instead of an N+1 walk.
 */

export interface HeliusOptions {
  /** Caller injects the credential from the environment. Never put it in baseUrl. */
  apiKey?: string;
  /** Documented HTTPS read root (optional trailing slash); defaults to devnet. */
  baseUrl?: string;
  fetch?: FetchLike;
  /** Explicit opt-in to private DAS provider diagnostics, never logged automatically. */
  debug?: boolean;
}

const DEVNET_READ_ROOT = "https://devnet.helius-rpc.com";
const READ_ROOTS = [DEVNET_READ_ROOT, "https://mainnet.helius-rpc.com"];

function readEndpoint(baseUrl: string, apiKey: string): string {
  // Validate the original spelling, not a normalized URL: even a path or
  // query that normalizes to the root is not valid configuration. Never echo
  // the supplied value; it may inadvertently contain credentials.
  if (!READ_ROOTS.some(root => baseUrl === root || baseUrl === root + "/")) {
    throw new Error("Helius baseUrl must be a documented HTTPS RPC read root without credentials, query, or path");
  }
  const url = new URL(baseUrl);
  url.searchParams.set("api-key", apiKey);
  return url.href;
}

const RPC_READ_METHODS: readonly string[] = [
  "getSlot", "getAccountInfo", "getMultipleAccounts", "getTransaction",
  "getSignaturesForAddress", "getProgramAccounts", "getTokenLargestAccounts",
  "getTokenAccountBalance", "getTokenSupply", "getLatestBlockhash",
];

/** Keep the shared read helpers/retries but deny unreviewed generic methods. */
class HeliusReadRpc extends SolanaRpc {
  override async call<T>(method: string, params: unknown[] = []): Promise<T> {
    if (!RPC_READ_METHODS.includes(method)) {
      throw new Error("Helius RPC method is not an admitted read");
    }
    return super.call<T>(method, params);
  }
}

export interface DasAsset {
  id: string;
  interface: string;
  authorities: Array<{ address: string; scopes: string[] }>;
  ownership: { owner?: string; delegate?: string; frozen: boolean; delegated: boolean };
  content?: { metadata?: { name?: string; symbol?: string }; links?: Record<string, string> };
  tokenInfo?: {
    symbol?: string;
    supply?: string;
    decimals?: number;
    tokenProgram?: string;
    mintAuthority?: string | null;
    freezeAuthority?: string | null;
  };
  mutable: boolean;
  burnt: boolean;
}

export class HeliusVenue {
  public readonly id = "helius";

  public readonly rpc: SolanaRpc;
  // ECMAScript private, not only TypeScript-private: the endpoint carries the
  // api-key query, so it must not be enumerable or reachable from outside
  // (JSON.stringify and util.inspect of the venue never print it).
  readonly #endpoint: string;
  private readonly fetchImpl: FetchLike;
  private readonly debug: boolean;

  constructor(options: HeliusOptions = {}) {
    const apiKey = options.apiKey;
    if (apiKey === undefined || apiKey.trim().length === 0) {
      throw new VenueAuthRequiredError(
        "helius",
        "Helius requires an api-key query parameter; unauthenticated requests return 401",
      );
    }
    this.#endpoint = readEndpoint(options.baseUrl ?? DEVNET_READ_ROOT, apiKey);
    const transport = options.fetch ?? ((input, init) => fetch(input, init));
    // Refuse redirects rather than forwarding the credential or POST to an
    // unreviewed host/path. Applies to both DAS and the shared RPC transport.
    this.fetchImpl = (input, init) => transport(input, { ...init, redirect: "error" });
    this.debug = options.debug === true;
    this.rpc = new HeliusReadRpc({ endpoint: this.#endpoint, fetch: this.fetchImpl, debug: this.debug });
  }

  private async readDas(method: string, id: string, params: unknown): Promise<{ result: unknown; status: number }> {
    let response: Response;
    try {
      response = await this.fetchImpl(this.#endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      });
    } catch (detail) {
      throw new ReadTransportError("transport failure", this.#endpoint, { debug: this.debug, detail });
    }
    let text: string;
    try {
      text = await response.text();
    } catch (detail) {
      throw new ReadTransportError("transport failure", this.#endpoint, { status: response.status, debug: this.debug, detail });
    }
    const status = response.status;
    if (!response.ok) {
      throw new ReadTransportError("HTTP failure", this.#endpoint, { code: status, status, debug: this.debug, detail: text });
    }
    let payload: unknown;
    try {
      payload = JSON.parse(text);
    } catch {
      throw new ReadTransportError("non-JSON response", this.#endpoint, { status, debug: this.debug, detail: text });
    }
    const result = readJsonRpcResult(payload, id, (kind, code) => {
      throw new ReadTransportError(kind, this.#endpoint, { status, code, debug: this.debug, detail: payload });
    });
    return { result, status };
  }

  private requireAssets(value: unknown, status: number): DasAsset[] {
    if (!Array.isArray(value) || !value.every((asset: unknown) => isReadRecord(asset) && typeof asset.id === "string" && asset.id.length > 0)) {
      throw new ReadTransportError("invalid response", this.#endpoint, { status, debug: this.debug, detail: value });
    }
    return value as DasAsset[];
  }

  /** DAS: fetch one or more assets by mint address. */
  async getAssets(ids: string[]): Promise<DasAsset[]> {
    if (ids.length === 0) return [];
    const { result, status } = await this.readDas("getAssetBatch", "bark-das", { ids });
    return this.requireAssets(result, status);
  }

  /** DAS: assets owned by a wallet, capped by the caller. */
  async getAssetsByOwner(owner: string, limit = 100): Promise<DasAsset[]> {
    const { result, status } = await this.readDas("getAssetsByOwner", "bark-das-owner",
      { ownerAddress: owner, page: 1, limit });
    return this.requireAssets(isReadRecord(result) ? result.items : undefined, status);
  }
}
