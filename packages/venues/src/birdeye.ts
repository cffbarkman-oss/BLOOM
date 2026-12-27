import type { FetchLike } from "@bark/solana";
import { ReadJsonHttpClient } from "./http.js";
import {
  VenueAuthRequiredError,
  VenueUnavailableError,
  type MarketSnapshot,
  type TokenIdentity,
  type VenueAdapter,
  type VenueCapabilities,
} from "./types.js";

/**
 * Birdeye market data.
 *
 * Verified behaviour on 2026-11-08: every data route answers 401
 * {"success":false,"message":"Unauthorized"} without an X-API-KEY. This is a
 * paid, key-gated provider - so the adapter is complete but refuses to
 * fabricate anything until a key is supplied.
 *
 * The report positions Birdeye as the broadest single source (token, liquidity,
 * wallet PnL, streaming). The important caveat is theirs too: the normalized
 * token price is not the price of any single pool trade.
 */

export const BIRDEYE_BASE_URL = "https://public-api.birdeye.so";

/**
 * `observedAt` of a Birdeye market snapshot: unknown, as negative infinity (the convention of
 * `JupiterMarketSnapshot`). The shared type has no unknown state.
 */
const UNKNOWN_OBSERVED_AT = Number.NEGATIVE_INFINITY;

export class BirdeyeVenue implements VenueAdapter {
  public readonly id = "birdeye";
  public readonly capabilities: VenueCapabilities = {
    markets: true,
    holders: true,
    trading: false,
    requiresCredentials: true,
  };

  private readonly apiKey: string | undefined;
  private readonly client: ReadJsonHttpClient;

  constructor(options: { apiKey?: string; baseUrl?: string; fetch?: FetchLike } = {}) {
    this.apiKey = options.apiKey;
    this.client = new ReadJsonHttpClient({
      baseUrl: options.baseUrl ?? BIRDEYE_BASE_URL,
      fetch: options.fetch,
    });
  }

  private headers(): Record<string, string> {
    if (this.apiKey === undefined || this.apiKey.length === 0) {
      throw new VenueAuthRequiredError(
        this.id,
        "Birdeye requires an X-API-KEY; unauthenticated requests return 401 Unauthorized",
      );
    }
    return { "X-API-KEY": this.apiKey, "x-chain": "solana" };
  }

  async price(mint: string): Promise<number | null> {
    requireMintKey(this.id, mint);
    const response = await this.client.get<{ data?: { value?: number } }>(
      "/defi/price",
      { address: mint },
      this.headers(),
    );
    return response.data?.value ?? null;
  }

  /**
   * Birdeye's market figures for `mint`. Their time is Birdeye's or unknown, never the reader's
   * clock.
   *
   * No recorded `/defi/token_overview` response exists in this repository: the route answers 401
   * without a key (see the class note). So no Birdeye field is pinned as the time of these figures,
   * and `observedAt` is always unknown (negative infinity). Time-shaped keys in the body are not
   * read. Any age computed from it is infinite, so the snapshot is never fresh. It fails
   * `Number.isFinite`, so a checked consumer refuses it. JSON writes it as null.
   *
   * Open question (proposal): which Birdeye field, if any, times these figures. Pin it from a
   * recorded response first, then read it as `JupiterVenue.getMarket` reads `updatedAt`.
   */
  async getMarket(mint: string): Promise<MarketSnapshot | null> {
    requireMintKey(this.id, mint);
    const overview = await this.client.get<{
      data?: {
        price?: number;
        mc?: number;
        fdv?: number;
        liquidity?: number;
        v24hUSD?: number;
        v24hChangePercent?: number;
      };
    }>("/defi/token_overview", { address: mint }, this.headers());

    const data = overview.data;
    if (data === undefined) {
      return null;
    }
    return {
      mint,
      priceUsd: data.price ?? null,
      marketCapUsd: data.mc ?? null,
      fdvUsd: data.fdv ?? null,
      liquidityUsd: data.liquidity ?? null,
      volume24hUsd: data.v24hUSD ?? null,
      priceChange24h: data.v24hChangePercent ?? null,
      observedAt: UNKNOWN_OBSERVED_AT,
      source: "birdeye",
    };
  }

  async search(query: string): Promise<TokenIdentity[]> {
    const response = await this.client.get<{
      data?: { items?: Array<{ address: string; symbol: string; name: string; decimals?: number }> };
    }>("/defi/v3/search", { keyword: query, target: "token", chain: "solana" }, this.headers());
    return (response.data?.items ?? []).map((item) => ({
      mint: item.address,
      symbol: item.symbol,
      name: item.name,
      decimals: item.decimals ?? 0,
    }));
  }

  async getToken(mint: string): Promise<TokenIdentity | null> {
    requireMintKey(this.id, mint);
    const overview = await this.client.get<{
      data?: { address?: string; symbol?: string; name?: string; decimals?: number };
    }>("/defi/token_overview", { address: mint }, this.headers());
    const data = overview.data;
    if (data === undefined || data.address === undefined) {
      return null;
    }
    return {
      mint: data.address,
      symbol: data.symbol ?? "",
      name: data.name ?? "",
      decimals: data.decimals ?? 0,
    };
  }
}

// Provider ids are spliced into request paths and sent beside credentials, so
// only a path-safe id reaches the transport: 1-44 ASCII letters and digits, the
// character superset and maximum length of a base58 32-byte public key.
function requireMintKey(venue: string, mint: string): string {
  if (typeof mint !== "string" || !/^[0-9A-Za-z]{1,44}$/.test(mint)) {
    throw new VenueUnavailableError(venue, "request refused: id has characters or a length outside a base58 public key");
  }
  return mint;
}
