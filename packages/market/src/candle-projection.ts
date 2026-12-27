import type { CanonicalTokenId } from "@bark/project";
import type { Commitment, DiscoveryRow } from "@bark/projection";
import { MarketDataSeries, type MarketObservation } from "./candles.js";

// Replay snapshots and host callers supply these inputs. Each adapter checks
// their shapes at run time and throws, so a malformed identity, row or history
// never becomes a colliding key, a silently skipped hole or an empty series.

function objectValue<T>(value: T): value is T & object {
  return typeof value === "object" && value !== null;
}

/** One identity part as given: a string that is non-blank and already trimmed.
 * A padded variant would be a second key for the same asset and so evade the
 * conflicting identity check below. */
function identityPart(value: unknown, field: "chain" | "address"): string {
  if (typeof value !== "string") throw new TypeError("Candle asset " + field + " must be a string");
  if (value.trim() === "" || value.trim() !== value)
    throw new RangeError("Candle asset " + field + " must be non-blank and trimmed");
  return value;
}

function requireCommitment(value: unknown): Commitment {
  if (typeof value !== "string") throw new TypeError("Candle commitment must be a string");
  if (value !== "confirmed" && value !== "finalized") throw new RangeError("Unknown candle commitment");
  return value;
}

/** Only the three observation states exist. Any other status is malformed
 * input, not an absent observation. */
function requireObservation<T extends { readonly status: string }>(value: T, what: string): T {
  if (!objectValue(value)) throw new TypeError("Candle projection " + what + " must be an observation");
  if (value.status !== "observed" && value.status !== "unavailable" && value.status !== "unknown")
    throw new TypeError("Unknown candle projection " + what + " status");
  return value;
}

function rowFacts(row: DiscoveryRow): DiscoveryRow["facts"] {
  if (!objectValue(row)) throw new TypeError("Candle projection row must be an object");
  const facts = row.facts;
  if (!objectValue(facts)) throw new TypeError("Candle projection row has no facts");
  return facts;
}

/** Canonical identity, not an unqualified mint/address or project alias. Each
 * part is read once, so an accessor cannot pass the check with one value and
 * then key another. */
export function candleAssetKey(asset: CanonicalTokenId): string {
  if (!objectValue(asset) || Array.isArray(asset)) throw new TypeError("Candle asset must be an identity object");
  const chain = identityPart(asset.chain, "chain");
  const address = identityPart(asset.address, "address");
  return JSON.stringify([chain, address]);
}

/** Index the visible identity candidates, not their listing decisions. Listing
 * decisions must be checked again for every read, including cached series.
 * Rows are read by index, so a hole fails instead of being skipped. */
export function candleRows(rows: readonly DiscoveryRow[], commitment: Commitment): ReadonlyMap<string, DiscoveryRow> {
  if (!Array.isArray(rows)) throw new TypeError("Candle projection rows must be an array");
  requireCommitment(commitment);
  const result = new Map<string, DiscoveryRow>();
  for (let i = 0; i < rows.length; i++) {
    if (!(i in rows)) throw new RangeError("Candle projection rows must not have holes");
    const row = rows[i]!;
    const facts = rowFacts(row);
    if (row.commitment !== commitment) throw new Error("Unexpected candle projection commitment");
    const token = requireObservation(facts.tokenId, "token identity");
    if (token.status !== "observed") continue;
    if (token.commitment !== commitment) throw new Error("Unexpected candle identity commitment");
    const key = candleAssetKey(token.value);
    if (result.has(key)) throw new Error("Conflicting candle asset identity");
    result.set(key, row);
  }
  return result;
}

/** Adapt the detached projection observation track without using the old float
 * price, current pool identity, source-name denomination or wall clock.
 * A complete replacement replay initializes a fresh series even if an event
 * was added before the previous incremental reorder window or disappeared.
 * The row must carry the requested asset's observed identity, so one asset's
 * trades are never charted under another asset. */
export function projectionSeries(asset: CanonicalTokenId, row: DiscoveryRow): MarketDataSeries {
  const key = candleAssetKey(asset);
  const facts = rowFacts(row);
  const commitment = requireCommitment(row.commitment);
  const token = requireObservation(facts.tokenId, "token identity");
  if (token.status !== "observed" || candleAssetKey(token.value) !== key)
    throw new Error("Candle asset does not match its projection row");
  if (token.commitment !== commitment) throw new Error("Unexpected candle identity commitment");
  const history = requireObservation(facts.tradeHistory, "trade history");
  if (history.commitment !== commitment) throw new Error("Unexpected candle history commitment");
  const observations: MarketObservation[] = [];
  if (history.status === "observed") {
    const trades = history.value;
    if (!Array.isArray(trades)) throw new TypeError("Observed candle trade history must be an array");
    for (let i = 0; i < trades.length; i++) {
      if (!(i in trades)) throw new RangeError("Observed candle trade history must not have holes");
      const trade = trades[i];
      if (!objectValue(trade)) throw new TypeError("Candle trade must be an observation");
      if (trade.status !== "observed" || trade.commitment !== commitment)
        throw new Error("Unexpected candle trade commitment");
      const fact = trade.value;
      if (!objectValue(fact)) throw new TypeError("Candle trade fact must be an object");
      observations.push({
        id: fact.id, blockTime: fact.blockTime, slot: trade.slot,
        commitment: trade.commitment, source: trade.source,
        ...(fact.signature === undefined ? {} : { signature: fact.signature }),
        ...(fact.transactionIndex === undefined ? {} : { transactionIndex: fact.transactionIndex }),
        ...(fact.eventIndex === undefined ? {} : { index: fact.eventIndex }),
        baseSize: fact.baseSize, quoteSize: fact.quoteSize,
        ...(fact.quoteMint === undefined ? {} : { quoteMint: fact.quoteMint }),
      });
    }
  }
  const series = new MarketDataSeries(asset);
  series.update(observations);
  return series;
}
