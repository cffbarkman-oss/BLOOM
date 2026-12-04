import { isReadRecord, ReadTransportError, readJsonRpcResult, SolanaRpc, type FetchLike } from "@bark/solana";
import { VenueAuthRequiredError } from "./types.js";

/**
 * Helius: managed Solana RPC, DAS asset queries and transaction sending.
 *
 * Verified behaviour on 2026-11-08: https://mainnet.helius-rpc.com/ without a
 * key answers 401 Unauthorized. The adapter wraps a SolanaRpc instance so the
 * whole decoding stack in this repo works unchanged against a Helius endpoint -
 * which is the point: provider boundaries stay in one place.
 *
 * DAS (Digital Asset Standard) is the piece a plain RPC cannot do: fetching
 * token metadata, authorities and ownership in one call instead of an N+1 walk.
 */

export interface HeliusOptions {
  apiKey?: string;
  /** Override for devnet or a dedicated cluster. */
  baseUrl?: string;
  fetch?: FetchLike;
  /** Explicit opt-in to private DAS provider diagnostics, never logged automatically. */
  debug?: boolean;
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
  private readonly endpoint: string;
  private readonly fetchImpl: FetchLike;
  private readonly debug: boolean;

  constructor(options: HeliusOptions = {}) {
    const apiKey = options.apiKey;
    if (apiKey === undefined || apiKey.length === 0) {
      throw new VenueAuthRequiredError(
        "helius",
        "Helius requires an api-key query parameter; unauthenticated requests return 401",
      );
    }
    this.endpoint = (options.baseUrl ?? "https://mainnet.helius-rpc.com") + "/?api-key=" + apiKey;
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
    this.debug = options.debug === true;
    this.rpc = new SolanaRpc({ endpoint: this.endpoint, fetch: this.fetchImpl, debug: this.debug });
  }

  private async readDas(method: string, id: string, params: unknown): Promise<{ result: unknown; status: number }> {
    let response: Response;
    try {
      response = await this.fetchImpl(this.endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      });
    } catch (detail) {
      throw new ReadTransportError("transport failure", this.endpoint, { debug: this.debug, detail });
    }
    let text: string;
    try {
      text = await response.text();
    } catch (detail) {
      throw new ReadTransportError("transport failure", this.endpoint, { status: response.status, debug: this.debug, detail });
    }
    const status = response.status;
    if (!response.ok) {
      throw new ReadTransportError("HTTP failure", this.endpoint, { code: status, status, debug: this.debug, detail: text });
    }
    let payload: unknown;
    try {
      payload = JSON.parse(text);
    } catch {
      throw new ReadTransportError("non-JSON response", this.endpoint, { status, debug: this.debug, detail: text });
    }
    const result = readJsonRpcResult(payload, id, (kind, code) => {
      throw new ReadTransportError(kind, this.endpoint, { status, code, debug: this.debug, detail: payload });
    });
    return { result, status };
  }

  private requireAssets(value: unknown, status: number): DasAsset[] {
    if (!Array.isArray(value) || !value.every((asset: unknown) => isReadRecord(asset) && typeof asset.id === "string" && asset.id.length > 0)) {
      throw new ReadTransportError("invalid response", this.endpoint, { status, debug: this.debug, detail: value });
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
