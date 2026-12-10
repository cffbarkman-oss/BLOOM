import type { CanonicalTokenId } from "@bark/project";
import type { Commitment, DiscoveryRow } from "@bark/projection";
import { MarketDataSeries, type MarketObservation } from "./candles.js";

/** Canonical identity, not an unqualified mint/address or project alias. */
export function candleAssetKey(asset: CanonicalTokenId): string {
  return JSON.stringify([asset.chain, asset.address]);
}

/** Index the visible identity candidates, not their listing decisions. Listing
 * decisions must be checked again for every read, including cached series. */
export function candleRows(rows: readonly DiscoveryRow[], commitment: Commitment): ReadonlyMap<string, DiscoveryRow> {
  const result = new Map<string, DiscoveryRow>();
  for (const row of rows) {
    if (row.commitment !== commitment) throw new Error("Unexpected candle projection commitment");
    const token = row.facts.tokenId;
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
 * was added before the previous incremental reorder window or disappeared. */
export function projectionSeries(asset: CanonicalTokenId, row: DiscoveryRow): MarketDataSeries {
  const history = row.facts.tradeHistory;
  if (history.commitment !== row.commitment) throw new Error("Unexpected candle history commitment");
  const observations: MarketObservation[] = history.status === "observed" ? history.value.map(trade => {
    if (trade.status !== "observed" || trade.commitment !== row.commitment)
      throw new Error("Unexpected candle trade commitment");
    const fact = trade.value;
    return {
      id: fact.id, blockTime: fact.blockTime, slot: trade.slot,
      commitment: trade.commitment, source: trade.source,
      ...(fact.signature === undefined ? {} : { signature: fact.signature }),
      ...(fact.transactionIndex === undefined ? {} : { transactionIndex: fact.transactionIndex }),
      ...(fact.eventIndex === undefined ? {} : { index: fact.eventIndex }),
      baseSize: fact.baseSize, quoteSize: fact.quoteSize,
      ...(fact.quoteMint === undefined ? {} : { quoteMint: fact.quoteMint }),
    };
  }) : [];
  const series = new MarketDataSeries(asset);
  series.update(observations);
  return series;
}
