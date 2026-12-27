import { ReadTransportError, type FetchLike } from "@bark/solana";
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
 * pump.fun hosted API.
 *
 * Recon result (2026-11-08): the frontend talks to a Cloudflare-fronted host
 * whose responses are gated. Unauthenticated requests from this environment
 * received HTTP 403 with a managed challenge; the RPC endpoints behind the
 * UI are therefore NOT publicly integrable as-is.
 *
 * This adapter is deliberately a thin, honest shell: it exists so that the
 * rest of Bark can code against the venue interface today, and it refuses to
 * fabricate data until credentials are supplied.
 */

export const PUMP_FUN_API_HOST = "https://frontend-api.pump.fun";

/**
 * `observedAt` of a pump.fun market snapshot: unknown, as negative infinity (the convention of
 * `JupiterMarketSnapshot`). The shared type has no unknown state.
 */
const UNKNOWN_OBSERVED_AT = Number.NEGATIVE_INFINITY;

export interface PumpFunVenueOptions {
  /** Partner key or session token issued by pump.fun. */
  apiKey?: string;
  baseUrl?: string;
  fetch?: FetchLike;
}

export const PUMP_FUN_ENDPOINTS = {
  /** observed in the wild, gated by Cloudflare. */
  trending: { path: "/coins/trending", status: "gated" },
  /** observed in the wild, gated by Cloudflare. */
  token: { path: "/coins/{mint}", status: "gated" },
} as const;

export class PumpFunVenue implements VenueAdapter {
  public readonly id = "pumpfun-frontend";
  public readonly capabilities: VenueCapabilities = {
    markets: true,
    holders: false,
    trading: false,
    requiresCredentials: true,
  };

  private readonly apiKey: string | undefined;
  private readonly client: ReadJsonHttpClient;

  constructor(options: PumpFunVenueOptions = {}) {
    this.apiKey = options.apiKey;
    this.client = new ReadJsonHttpClient({
      baseUrl: options.baseUrl ?? PUMP_FUN_API_HOST,
      fetch: options.fetch,
    });
  }

  private requireKey(): string {
    if (this.apiKey === undefined || this.apiKey.length === 0) {
      throw new VenueAuthRequiredError(
        this.id,
        "pump.fun hosted API answers with a Cloudflare challenge without credentials",
      );
    }
    return this.apiKey;
  }

  async search(query: string, limit = 20): Promise<TokenIdentity[]> {
    const response = await this.getJson<{ coins?: unknown[] }>("/coins/search", {
      search: query,
      limit,
    });
    const coins = Array.isArray(response.coins) ? response.coins : [];
    return coins.slice(0, limit).map((coin) => toIdentity(coin));
  }

  async getToken(mint: string): Promise<TokenIdentity | null> {
    const path = "/coins/" + encodeURIComponent(requireMintKey(this.id, mint));
    try {
      const coin = await this.getJson<unknown>(path);
      return coin === null ? null : toIdentity(coin);
    } catch (error) {
      if (error instanceof ReadTransportError && error.status === 404) {
        return null;
      }
      throw error;
    }
  }

  /**
   * pump.fun's market figures for `mint`. Their time is pump.fun's or unknown, never the reader's
   * clock.
   *
   * No recorded `/coins/{mint}` response exists in this repository: the host answers with a
   * Cloudflare challenge (see the class note). So no pump.fun field is pinned as the time of these
   * figures, and `observedAt` is always unknown (negative infinity). Time-shaped keys in the body
   * are not read. A creation time, for example, dates the coin, not its price. Any age computed
   * from it is infinite, so the snapshot is never fresh. It fails `Number.isFinite`, so a checked
   * consumer refuses it. JSON writes it as null.
   *
   * Open question (proposal): which pump.fun field, if any, times these figures. Pin it from a
   * recorded response first, then read it as `JupiterVenue.getMarket` reads `updatedAt`.
   */
  async getMarket(mint: string): Promise<MarketSnapshot | null> {
    const coin = await this.getJson<Record<string, unknown>>("/coins/" + encodeURIComponent(requireMintKey(this.id, mint)));
    if (coin === null) {
      return null;
    }
    return {
      mint,
      priceUsd: numberOrNull(coin.usd_market_cap !== undefined ? coin.price : undefined),
      marketCapUsd: numberOrNull(coin.usd_market_cap),
      fdvUsd: null,
      liquidityUsd: null,
      volume24hUsd: null,
      priceChange24h: null,
      observedAt: UNKNOWN_OBSERVED_AT,
      source: "pumpfun-frontend",
    };
  }

  private async getJson<T>(
    path: string,
    query?: Record<string, string | number | boolean | undefined>,
  ): Promise<T> {
    const key = this.requireKey();
    return this.client.get<T>(path, query, { authorization: "Bearer " + key });
  }
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function toIdentity(coin: unknown): TokenIdentity {
  const record = (coin ?? {}) as Record<string, unknown>;
  const mint = typeof record.mint === "string" ? record.mint : "";
  return {
    mint,
    symbol: typeof record.symbol === "string" ? record.symbol : "",
    name: typeof record.name === "string" ? record.name : "",
    decimals: typeof record.decimals === "number" ? record.decimals : 6,
    ...(typeof record.image_uri === "string" ? { logoUri: record.image_uri } : {}),
  };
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
