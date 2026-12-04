import type { FetchLike } from "@bark/solana";
import { JsonHttpClient } from "./http.js";
import type {
  MarketSnapshot,
  TokenIdentity,
  VenueAdapter,
  VenueCapabilities,
} from "./types.js";

export interface DexScreenerPair {
  chainId: string;
  dexId: string;
  pairAddress: string;
  baseToken: { address: string; name: string; symbol: string };
  quoteToken: { address: string; name: string; symbol: string };
  priceUsd?: string;
  fdv?: number;
  marketCap?: number;
  liquidity?: { usd?: number; base?: number; quote?: number };
  volume?: { h24?: number; h6?: number; h1?: number; m5?: number };
  priceChange?: { h24?: number; h6?: number; h1?: number; m5?: number };
  pairCreatedAt?: number;
}

interface DexScreenerResponse {
  schemaVersion: string;
  pairs: DexScreenerPair[] | null;
}

function hasAddress(token: DexScreenerPair["baseToken"]): boolean {
  return typeof token?.address === "string" && token.address.length > 0 && token.address.trim() === token.address;
}

function bestPair(pairs: DexScreenerPair[], mint: string): DexScreenerPair | null {
  let bestBase: DexScreenerPair | null = null;
  let bestQuote: DexScreenerPair | null = null;
  for (const pair of pairs) {
    if (pair?.chainId !== "solana" || !hasAddress(pair.baseToken) || !hasAddress(pair.quoteToken)) {
      continue;
    }
    if (pair.baseToken.address === mint) {
      if (bestBase === null || (pair.liquidity?.usd ?? 0) > (bestBase.liquidity?.usd ?? 0)) {
        bestBase = pair;
      }
    } else if (pair.quoteToken.address === mint &&
      (bestQuote === null || (pair.liquidity?.usd ?? 0) > (bestQuote.liquidity?.usd ?? 0))) {
      bestQuote = pair;
    }
  }
  // USD token metrics describe the base token; prefer a pair that prices this mint.
  return bestBase ?? bestQuote;
}

function toSnapshot(mint: string, pair: DexScreenerPair): MarketSnapshot {
  const isBase = pair.baseToken.address === mint;
  return {
    mint,
    priceUsd: isBase && pair.priceUsd !== undefined ? Number(pair.priceUsd) : null,
    marketCapUsd: isBase ? pair.marketCap ?? null : null,
    fdvUsd: isBase ? pair.fdv ?? null : null,
    liquidityUsd: pair.liquidity?.usd ?? null,
    volume24hUsd: pair.volume?.h24 ?? null,
    priceChange24h: isBase ? pair.priceChange?.h24 ?? null : null,
    observedAt: Date.now(),
    source: "dexscreener",
  };
}

/**
 * DexScreener pair data.
 *
 * Verified against api.dexscreener.com on 2026-11-08. Returns one row per DEX
 * pair, so the adapter picks the deepest Solana pair with the requested mint
 * as base token (or quote token when no base pair exists) rather than averaging.
 */
export class DexScreenerVenue implements VenueAdapter {
  public readonly id = "dexscreener";
  public readonly capabilities: VenueCapabilities = {
    markets: true,
    holders: false,
    trading: false,
    requiresCredentials: false,
  };

  private readonly client: JsonHttpClient;

  constructor(options: { baseUrl?: string; fetch?: FetchLike } = {}) {
    this.client = new JsonHttpClient({
      baseUrl: options.baseUrl ?? "https://api.dexscreener.com",
      fetch: options.fetch,
    });
  }

  async getPairs(mint: string): Promise<DexScreenerPair[]> {
    const response = await this.client.get<DexScreenerResponse>("/latest/dex/tokens/" + mint);
    return response.pairs ?? [];
  }

  async search(query: string): Promise<TokenIdentity[]> {
    const response = await this.client.get<DexScreenerResponse>("/latest/dex/search", { q: query });
    const seen = new Set<string>();
    const out: TokenIdentity[] = [];
    for (const pair of response.pairs ?? []) {
      if (pair.chainId !== "solana" || seen.has(pair.baseToken.address)) {
        continue;
      }
      seen.add(pair.baseToken.address);
      out.push({
        mint: pair.baseToken.address,
        symbol: pair.baseToken.symbol,
        name: pair.baseToken.name,
        decimals: 0,
      });
    }
    return out;
  }

  async getToken(mint: string): Promise<TokenIdentity | null> {
    const pairs = await this.getPairs(mint);
    const pair = bestPair(pairs, mint);
    if (pair === null) {
      return null;
    }
    const token = pair.baseToken.address === mint ? pair.baseToken : pair.quoteToken;
    if (typeof token.symbol !== "string" || typeof token.name !== "string") {
      return null;
    }
    return {
      mint,
      symbol: token.symbol,
      name: token.name,
      decimals: 0,
    };
  }

  async getMarket(mint: string): Promise<MarketSnapshot | null> {
    const pair = bestPair(await this.getPairs(mint), mint);
    return pair === null ? null : toSnapshot(mint, pair);
  }
}
