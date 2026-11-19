import type { FetchLike } from "@bark/solana";
import { JsonHttpClient } from "./http.js";
import { VenueUnavailableError } from "./types.js";

/**
 * Backpack Exchange public market data.
 *
 * Verified on 2026-11-19: GET /api/v1/markets answers unauthenticated with 192 markets.
 * Fields that matter for a trading system survive a parse: marketType, fundingInterval,
 * fundingRateLowerBound/UpperBound, imfFunction and price filters. Documentation lives at
 * docs.backpack.exchange.
 *
 * The endpoint is public, so unlike Birdeye there is no credential gate - but the exchange
 * runs on its own ledger, not on Solana AMMs, so a price from here is a venue price and not a
 * chain price. Mixing the two without labelling them is how a PnL number becomes fiction.
 */

export const BACKPACK_BASE_URL = "https://api.backpack.exchange";

export interface BackpackMarket {
  symbol: string;
  baseSymbol: string;
  quoteSymbol: string;
  marketType: string;
  createdAt: string | null;
  fundingInterval: number | null;
  fundingRateLowerBound: string | null;
  fundingRateUpperBound: string | null;
  imfFunction: unknown;
  priceFilter: unknown;
}

export interface BackpackParse {
  markets: BackpackMarket[];
  /** Entries that did not carry the fields a market needs; counted, never invented. */
  skipped: number;
}

const stringOrNull = (value: unknown): string | null => (typeof value === "string" ? value : null);
const numberOrNull = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

/** Parses the markets payload, keeping only entries that can be used and counting the rest. */
export function parseBackpackMarkets(payload: unknown): BackpackParse {
  if (!Array.isArray(payload)) {
    throw new VenueUnavailableError("backpack", "markets: expected an array");
  }
  const markets: BackpackMarket[] = [];
  let skipped = 0;
  for (const entry of payload) {
    if (typeof entry !== "object" || entry === null) {
      skipped += 1;
      continue;
    }
    const record = entry as Record<string, unknown>;
    const symbol = stringOrNull(record.symbol);
    const baseSymbol = stringOrNull(record.baseSymbol);
    if (symbol === null || baseSymbol === null) {
      skipped += 1;
      continue;
    }
    markets.push({
      symbol,
      baseSymbol,
      quoteSymbol: stringOrNull(record.quoteSymbol) ?? symbol.split("_")[1] ?? "",
      marketType: stringOrNull(record.marketType) ?? "unknown",
      createdAt: stringOrNull(record.createdAt),
      fundingInterval: numberOrNull(record.fundingInterval),
      fundingRateLowerBound: stringOrNull(record.fundingRateLowerBound),
      fundingRateUpperBound: stringOrNull(record.fundingRateUpperBound),
      imfFunction: record.imfFunction ?? null,
      priceFilter: (record.filters as Record<string, unknown> | undefined)?.price ?? null,
    });
  }
  return { markets, skipped };
}

/**
 * A public market-data source, not a token-identity venue: it knows symbols, not mints, so it
 * deliberately does not implement VenueAdapter (search/getToken would have to be invented).
 */
export class BackpackVenue {
  public readonly id = "backpack";
  public readonly capabilities = { markets: true, holders: false, trading: false, requiresCredentials: false };

  private readonly client: JsonHttpClient;

  constructor(options: { baseUrl?: string; fetch?: FetchLike } = {}) {
    this.client = new JsonHttpClient({ baseUrl: options.baseUrl ?? BACKPACK_BASE_URL, fetch: options.fetch });
  }

  /** All public markets, with the parse counting anything it had to reject. */
  async markets(): Promise<BackpackParse> {
    return parseBackpackMarkets(await this.client.get("/api/v1/markets"));
  }

  /** Not implemented on purpose: a symbol-level price is not a chain price. */
  async snapshot(): Promise<never> {
    throw new VenueUnavailableError(
      "backpack",
      "use markets() for the public surface; a snapshot needs a price source keyed by symbol, not mint",
    );
  }
}
