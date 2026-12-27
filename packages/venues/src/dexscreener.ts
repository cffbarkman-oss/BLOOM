import { ReadTransportError, type FetchLike } from "@bark/solana";
import { ReadJsonHttpClient } from "./http.js";
import { liquidityUsdOf, numberOrNull, readDexScreenerPairList } from "./dexscreener-pairs.js";
import { validateDexPairIdentity } from "./pair-identity.js";
import { VenueUnavailableError } from "./types.js";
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

/**
 * The pair that stands for the mint: one that prices it, else one that quotes it.
 * Among pairs that publish a USD liquidity, the deepest stands.
 * The pump.fun curves read on 17 Dec 2026 had no liquidity.
 * Ranked as -1, that gap let a $0.94 side pool win.
 * The curve it beat had $134,616 of 24h volume.
 * So the busiest pair without liquidity competes on published 24h volume.
 * It wins unless the deepest pair publishes at least as much.
 * A missing liquidity is never ranked; ties keep the provider's order.
 */
function bestPair(pairs: DexScreenerPair[], mint: string): DexScreenerPair | null {
  const scoped = pairs.filter(pair => validateDexPairIdentity(pair, { chainId: "solana", mint }).status === "valid");
  // USD token metrics describe the base token; prefer a pair that prices this mint.
  const priced = scoped.filter(pair => pair.baseToken.address === mint);
  const candidates = priced.length > 0 ? priced : scoped.filter(pair => pair.quoteToken.address === mint);
  let deepest: { pair: DexScreenerPair; depth: number; volume: number | null } | null = null;
  let busiest: { pair: DexScreenerPair; volume: number } | null = null;
  for (const pair of candidates) {
    const liquidity = liquidityUsdOf(pair.liquidity);
    const volume = numberOrNull(pair.volume?.h24);
    if (typeof liquidity === "number") {
      if (deepest === null || liquidity > deepest.depth) deepest = { pair, depth: liquidity, volume };
    } else if (liquidity === "not-published" && volume !== null && (busiest === null || volume > busiest.volume)) {
      // Malformed liquidity is bad data, never an unpublished curve: it does not compete on volume.
      busiest = { pair, volume };
    }
  }
  // No published liquidity: the busiest pair stands, else the provider's first.
  if (deepest === null) {
    if (busiest !== null) return busiest.pair;
    // Prefer an unpublished pair over a malformed one when nothing else ranks.
    return candidates.find(pair => liquidityUsdOf(pair.liquidity) === "not-published") ?? candidates[0] ?? null;
  }
  // The unpublished pair wins only on affirmative volume evidence: both volumes published and strictly greater.
  if (busiest === null) {
    // The unpublished pair published no volume. It still stands unless the valued pair publishes volume.
    const unpublished = candidates.find(pair => liquidityUsdOf(pair.liquidity) === "not-published");
    return unpublished !== undefined && deepest.volume === null ? unpublished : deepest.pair;
  }
  // The valued pair wins only by publishing strictly more 24h volume than the unpublished pair.
  const valuedStrictlyBusier = deepest.volume !== null && busiest.volume !== null && deepest.volume > busiest.volume;
  return valuedStrictlyBusier ? deepest.pair : busiest.pair;
}

function toSnapshot(mint: string, pair: DexScreenerPair): MarketSnapshot {
  const isBase = pair.baseToken.address === mint;
  return {
    mint,
    priceUsd: isBase ? numberOrNull(pair.priceUsd, true) : null,
    marketCapUsd: isBase ? numberOrNull(pair.marketCap) : null,
    fdvUsd: isBase ? numberOrNull(pair.fdv) : null,
    liquidityUsd: numberOrNull(pair.liquidity?.usd),
    volume24hUsd: numberOrNull(pair.volume?.h24),
    priceChange24h: isBase && Number.isFinite(pair.priceChange?.h24) ? pair.priceChange!.h24! : null,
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
 * A pair without published liquidity can still win on volume.
 */
export class DexScreenerVenue implements VenueAdapter {
  public readonly id = "dexscreener";
  public readonly capabilities: VenueCapabilities = {
    markets: true,
    holders: false,
    trading: false,
    requiresCredentials: false,
  };

  private readonly client: ReadJsonHttpClient;
  private readonly baseUrl: string;
  private readonly debug: boolean;

  constructor(options: { baseUrl?: string; fetch?: FetchLike; debug?: boolean } = {}) {
    this.baseUrl = options.baseUrl ?? "https://api.dexscreener.com";
    this.debug = options.debug === true;
    this.client = new ReadJsonHttpClient({
      baseUrl: this.baseUrl,
      fetch: options.fetch,
      debug: this.debug,
    });
  }

  private async readPairs(path: string, query?: Record<string, string>): Promise<DexScreenerPair[]> {
    const response = await this.client.get<unknown>(path, query);
    try {
      return readDexScreenerPairList(response) as DexScreenerPair[];
    } catch {
      throw new ReadTransportError("invalid response", this.baseUrl, { debug: this.debug, detail: response });
    }
  }

  async getPairs(mint: string): Promise<DexScreenerPair[]> {
    const rows = await this.readPairs("/latest/dex/tokens/" + encodeURIComponent(requireMintKey(this.id, mint)));
    const pairs = rows.filter(pair => validateDexPairIdentity(pair, { chainId: "solana", mint }).status === "valid");
    if (rows.length > 0 && pairs.length === 0) {
      throw new VenueUnavailableError(this.id, "pair identity mismatch or malformed identity");
    }
    return pairs;
  }

  async search(query: string): Promise<TokenIdentity[]> {
    const pairs = await this.readPairs("/latest/dex/search", { q: query });
    const seen = new Set<string>();
    const out: TokenIdentity[] = [];
    for (const pair of pairs) {
      if (validateDexPairIdentity(pair, { chainId: "solana" }).status !== "valid"
        || typeof pair.baseToken.symbol !== "string" || typeof pair.baseToken.name !== "string" || seen.has(pair.baseToken.address)) {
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

// Provider ids are spliced into request paths and sent beside credentials, so
// only a path-safe id reaches the transport: 1-44 ASCII letters and digits, the
// character superset and maximum length of a base58 32-byte public key.
function requireMintKey(venue: string, mint: string): string {
  if (typeof mint !== "string" || !/^[0-9A-Za-z]{1,44}$/.test(mint)) {
    throw new VenueUnavailableError(venue, "request refused: id has characters or a length outside a base58 public key");
  }
  return mint;
}
