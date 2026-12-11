/** Additive synthetic display contract; legacy numeric chart and quote APIs remain unchanged. */
import { array, bool, choices, int, literal, nil, nonnegative, nullable, obj,
  query, ref, str, union, type WireRoute, type WireSchema } from "./wire-schema.js";

export const MARKET_CANDLE_PATH = "/v1/market/:asset/candles";
export const MARKET_CANDLE_DISCLOSURE = "display-only: not an executable price" as const;
export const MARKET_CANDLE_MAX_BUCKETS = 1000;
export const MARKET_CANDLE_IDENTIFIER_PATTERN = "^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$";
const identifier: WireSchema = { ...str, minLength: 1, maxLength: 128, pattern: MARKET_CANDLE_IDENTIFIER_PATTERN };
const interval = choices("1s", "1m", "5m", "15m", "1h", "4h", "1d");
const commitment = choices("confirmed", "finalized");
const timestamp: WireSchema = { ...nonnegative, maximum: Number.MAX_SAFE_INTEGER };
const units: WireSchema = { ...str, pattern: "^(0|[1-9][0-9]*)$(?![\\s\\S])", description: "Exact observed base units, not a decimal-adjusted token amount." };
const price: WireSchema = { ...str, pattern: "^([1-9][0-9]*(\\.[0-9]+)?|0\\.[0-9]*[1-9][0-9]*)$(?![\\s\\S])", description: "Quote units per base unit; see exact ratio and priceRounding." };
const positiveUnits: WireSchema = { ...str, pattern: "^[1-9][0-9]*$(?![\\s\\S])" };
const ratio = obj({ numerator: positiveUnits, denominator: positiveUnits });
const nullRatios = obj({ open: nil, high: nil, low: nil, close: nil });
const pricesUnknown = { open: nil, high: nil, low: nil, close: nil, priceRatios: nullRatios, priceRounding: literal("unavailable") };
const asset = obj({ chain: identifier, address: identifier });
const cursor: WireSchema = { ...str, minLength: 1, maxLength: 4096, pattern: "^[A-Za-z0-9_-]+$" };
const disclosure = literal(MARKET_CANDLE_DISCLOSURE);

function observedCandle(finality: "finalized" | "provisional"): WireSchema {
  const observedVolume = { time: timestamp, volumeBase: units, trades: { ...int, minimum: 1 }, status: literal("observed"),
    coverage: literal("partial"), finality: literal(finality) };
  const quoteMint = { ...str, minLength: 1, maxLength: 512 };
  const availablePrice = { ...observedVolume, volumeBase: positiveUnits, volumeQuote: positiveUnits, quoteMint,
    priceStatus: literal("observed"), high: price, low: price, priceRounding: choices("exact", "rounded") };
  return union(
    obj({ time: timestamp, ...pricesUnknown, volumeBase: nil, volumeQuote: nil, quoteMint: nil, trades: literal(0),
      status: literal("no-observations"), coverage: literal("unknown"), finality: literal("unknown"), orderingUncertain: literal(false), priceStatus: literal("no-observations") }),
    obj({ ...observedVolume, orderingUncertain: bool, ...pricesUnknown, volumeQuote: nil, quoteMint: nil,
      priceStatus: choices("unknown-denomination", "mixed-denomination") }),
    obj({ ...observedVolume, orderingUncertain: bool, ...pricesUnknown, volumeQuote: units, quoteMint,
      priceStatus: literal("invalid-amount") }),
    obj({ ...availablePrice, orderingUncertain: literal(false), open: price, close: price,
      priceRatios: obj({ open: ratio, high: ratio, low: ratio, close: ratio }) }),
    obj({ ...availablePrice, orderingUncertain: literal(true), open: nullable(price), close: nullable(price),
      priceRatios: obj({ open: nullable(ratio), high: ratio, low: ratio, close: nullable(ratio) }) }),
  );
}

function observedStats(finality: "finalized" | "provisional"): WireSchema {
  return union(
    obj({ asset, from: timestamp, to: timestamp, volumeBase: nil, trades: literal(0), finality: literal("unknown"),
      coverage: literal("unknown"), usd: literal("unavailable"), disclosure }),
    obj({ asset, from: timestamp, to: timestamp, volumeBase: units, trades: { ...int, minimum: 1 }, finality: literal(finality),
      coverage: literal("partial"), usd: literal("unavailable"), disclosure }),
  );
}

function candlePage(commitment: "confirmed" | "finalized", candleRef: string, statsRef: string): WireSchema {
  return obj({ synthetic: literal(true), disclosure, asset, interval, commitment: literal(commitment),
    from: timestamp, to: timestamp, candles: array(ref(candleRef)), stats: ref(statsRef),
    nextCursor: nullable(cursor) });
}

export const candleSchemas: Record<string, WireSchema> = {
  MarketConfirmedCandle: observedCandle("provisional"),
  MarketFinalizedCandle: observedCandle("finalized"),
  MarketConfirmedStats: observedStats("provisional"),
  MarketFinalizedStats: observedStats("finalized"),
  MarketCandlePage: union(
    candlePage("confirmed", "MarketConfirmedCandle", "MarketConfirmedStats"),
    candlePage("finalized", "MarketFinalizedCandle", "MarketFinalizedStats"),
  ),
};

export const candleWire: Record<string, WireRoute> = {
  [MARKET_CANDLE_PATH]: { query: {
    chain: query(identifier, true), interval: query(interval, true), commitment: query(commitment, true),
    from: query({ ...timestamp, description: "Inclusive Unix seconds, aligned to the requested interval." }, true),
    to: query({ ...timestamp, description: "Exclusive Unix seconds, aligned to the interval. At most 1000 buckets; also fixes the end of the 24h observation window." }, true),
    limit: query({ ...int, minimum: 1, maximum: 200 }),
    cursor: query({ ...cursor, description: "Opaque position scoped to this asset, query and observed snapshot; changed snapshots require a new first page." }),
  }, response: ref("MarketCandlePage") },
};
