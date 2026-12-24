/** Adapt existing observed read models, never quotes or executable prices. */
import { createHash } from "node:crypto";
import type { MarketAlertObservation } from "@bark/alerts";
import type { Evidence } from "@bark/evidence";
import { MARKET_INTERVAL_SECONDS, type MarketInterval, type ObservedCandle } from "./candles.js";

export type MarketAlertRead = Omit<MarketAlertObservation, "sourceHref" | "value">;
const id = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$(?![\s\S])/.test(value);

/** Source identity is provenance-bound, not a provider choice or a credential.
 * Different evidence producers/methods are separate series. No raw provider
 * identifiers or endpoint secrets are rendered in links or alert copy. */
export function capturedAlertSourceId(metric: "holders" | "liquidity", entry: Evidence<number>): string | null {
  if (entry.kind !== "fact" || typeof entry.source !== "string" || entry.source.trim() === "" ||
      typeof entry.method !== "string" || entry.method.trim() === "") return null;
  return "market-" + metric + ":" + createHash("sha256").update(JSON.stringify([entry.source, entry.method])).digest("hex");
}

export function validateAlertRead(request: MarketAlertRead, now: number): MarketInterval {
  if (!request || request.synthetic !== true || !id(request.asset?.chain) || !id(request.asset?.address) ||
      !id(request.sourceId) || !id(request.unit) || !Number.isSafeInteger(now) || !Number.isSafeInteger(request.closedAt) ||
      !Number.isSafeInteger(request.intervalSeconds) || request.intervalSeconds < 1 ||
      request.closedAt < request.intervalSeconds || request.closedAt > now ||
      request.closedAt % request.intervalSeconds !== 0) throw new Error("Invalid closed alert bucket");
  const interval = (Object.keys(MARKET_INTERVAL_SECONDS) as MarketInterval[])
    .find(label => MARKET_INTERVAL_SECONDS[label] === request.intervalSeconds);
  if (!interval) throw new Error("Unsupported alert interval");
  return interval;
}

/** The prompt-70 decimal display close is rounded in some buckets; use only
 * the exact witnessed ratio. Base volume remains in raw base units and can
 * legitimately be zero on an observed bucket, never on a gap. */
export function candleAlertValue(request: MarketAlertRead, candle: ObservedCandle): MarketAlertObservation["value"] {
  if (candle.status !== "observed") return null;
  if (request.metric === "price" && candle.priceStatus === "observed" &&
      !candle.orderingUncertain && candle.quoteMint !== null &&
      request.unit === "quote:" + candle.quoteMint + "-per-base-unit")
    return candle.priceRatios.close;
  if (request.metric === "volume" && request.unit === "base-units" && candle.volumeBase !== null) {
    const numerator = candle.volumeBase.toString();
    return numerator.length <= 144 ? { numerator, denominator: "1" } : null;
  }
  return null;
}

/** Represent exactly the captured JavaScript number's canonical decimal text.
 * No USD rate conversion, interpolation, projection or precision claim.
 * Out-of-domain readings remain unknown; holder counts require exact safe
 * integers. Sample time must be in this half-open bucket, never carried ahead.
 * It is Unix seconds and may be fractional (evidence adapters divide
 * milliseconds by 1000), so it is compared as given and never rounded. */
export function capturedAlertValue(request: MarketAlertRead, entry: Evidence<number>): MarketAlertObservation["value"] {
  if (entry.kind !== "fact" || entry.state !== "observed" || entry.observedAt === null ||
      !Number.isFinite(entry.observedAt) || entry.observedAt < request.closedAt - request.intervalSeconds ||
      entry.observedAt >= request.closedAt || !Number.isFinite(entry.value) || entry.value < 0) return null;
  if (request.metric === "holders" && request.unit === "holders" && Number.isSafeInteger(entry.value))
    return { numerator: String(entry.value), denominator: "1" };
  if (request.metric !== "liquidity" || request.unit !== "usd-observed") return null;
  const match = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/.exec(String(entry.value));
  if (!match) return null;
  const fraction = match[2] ?? "";
  const scale = fraction.length - Number(match[3] ?? 0);
  if (Math.abs(scale) > 100) return null;
  const digits = BigInt(match[1]! + fraction);
  return { numerator: (scale < 0 ? digits * 10n ** BigInt(-scale) : digits).toString(),
    denominator: (scale > 0 ? 10n ** BigInt(scale) : 1n).toString() };
}
