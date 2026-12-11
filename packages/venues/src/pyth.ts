import type { FetchLike } from "@bark/solana";
import { ReadJsonHttpClient } from "./http.js";
import { VenueUnavailableError } from "./types.js";

/**
 * Pyth reference prices.
 *
 * Verified open on 2026-11-08: Hermes serves feed metadata and latest parsed
 * prices without a key.
 *
 * This is a *reference* price, not an executable DEX quote. Bark should use it
 * to sanity-check the venue price and to show a second opinion, never to size a
 * trade - the two can legitimately differ, and confusing them is how a user
 * ends up with unexplained slippage.
 */

export interface PythFeed {
  /** Hex feed id, stable across chains. */
  id: string;
  description: string;
  symbol: string;
  assetType: string;
  quoteCurrency: string;
}

export interface PythPrice {
  id: string;
  /** Human price already scaled by the exponent. */
  price: number;
  confidence: number;
  exponent: number;
  /** Unix seconds when the aggregate was published. */
  publishTime: number;
  raw: { price: string; conf: string; expo: number; publish_time: number };
}

interface RawFeed {
  id?: string;
  attributes?: {
    description?: string;
    display_symbol?: string;
    asset_type?: string;
    quote_currency?: string;
  };
}

function isDecimalInteger(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && !/[^0-9]/.test(value);
}

function parsePrice(entry: unknown): PythPrice {
  if (typeof entry !== "object" || entry === null) {
    throw new VenueUnavailableError("pyth", "price: expected a parsed observation");
  }
  const { id, price: observation } = entry as { id?: unknown; price?: unknown };
  if (typeof id !== "string" || id.trim().length === 0 || typeof observation !== "object" || observation === null) {
    throw new VenueUnavailableError("pyth", "price: incomplete parsed observation");
  }
  const { price, conf, expo, publish_time } = observation as Record<string, unknown>;
  if (!isDecimalInteger(price) || !isDecimalInteger(conf)
    || typeof expo !== "number" || !Number.isSafeInteger(expo)
    || typeof publish_time !== "number" || !Number.isSafeInteger(publish_time) || publish_time < 0) {
    throw new VenueUnavailableError("pyth", "price: invalid or missing raw observation fields");
  }
  const scale = 10 ** expo;
  const scaledPrice = Number(price) * scale;
  const confidence = Number(conf) * scale;
  if (!Number.isFinite(scale) || scale <= 0
    || !Number.isFinite(scaledPrice) || scaledPrice <= 0
    || !Number.isFinite(confidence) || confidence < 0) {
    throw new VenueUnavailableError("pyth", "price: observation cannot be represented");
  }
  return {
    id, price: scaledPrice, confidence, exponent: expo, publishTime: publish_time,
    raw: { price, conf, expo, publish_time },
  };
}

export class PythVenue {
  public readonly id = "pyth";

  private readonly client: ReadJsonHttpClient;

  constructor(options: { baseUrl?: string; fetch?: FetchLike } = {}) {
    this.client = new ReadJsonHttpClient({
      baseUrl: options.baseUrl ?? "https://hermes.pyth.network",
      fetch: options.fetch,
    });
  }

  /** Searches feed metadata, e.g. query "SOL". */
  async feeds(query: string, assetType = "crypto"): Promise<PythFeed[]> {
    const raw = await this.client.get<RawFeed[]>("/v2/price_feeds", {
      query,
      asset_type: assetType,
    });
    return raw.map((feed) => ({
      id: feed.id ?? "",
      description: feed.attributes?.description ?? "",
      symbol: feed.attributes?.display_symbol ?? "",
      assetType: feed.attributes?.asset_type ?? "",
      quoteCurrency: feed.attributes?.quote_currency ?? "",
    }));
  }

  /** Latest parsed prices for the given feed ids (hex, with or without 0x).
   * Invalid observations reject with a typed unavailable error; freshness is a separate check.
   */
  async latestPrices(ids: string[]): Promise<PythPrice[]> {
    if (ids.length === 0) {
      return [];
    }
    // Hermes accepts repeated ids[] params, and the client only builds a query when it is given
    // one - passing both produced "?ids[]=...?parsed=true", which the server rejected.
    const params = ids.map((id) => "ids[]=" + encodeURIComponent(id.replace(/^0x/, ""))).join("&");
    const raw = await this.client.get<{ parsed?: unknown } | null | undefined>(
      "/v2/updates/price/latest?" + params + "&parsed=true",
    );
    if (!Array.isArray(raw?.parsed) || raw.parsed.length === 0) {
      throw new VenueUnavailableError("pyth", "price: no parsed observations");
    }
    return raw.parsed.map(parsePrice);
  }
}

/** True when the aggregate is older than the caller's tolerance. */
export function isStale(price: PythPrice, maxAgeSeconds: number, nowSeconds = Date.now() / 1000): boolean {
  return nowSeconds - price.publishTime > maxAgeSeconds;
}
