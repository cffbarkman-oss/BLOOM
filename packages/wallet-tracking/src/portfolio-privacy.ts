import {
  requireReconCompliance, type PrivacyExportRow, type PrivacyJsonScalar,
  type PrivacyRetentionFacts, type PrivacyStorePort,
} from "@bark/compliance";
import { PortfolioStore } from "./portfolio.js";

function principal(subject: string): void {
  if (typeof subject !== "string" || !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}(?![\s\S])/.test(subject))
    throw new TypeError("invalid portfolio privacy subject");
}

function row(subject: string, values: Readonly<Record<string, PrivacyJsonScalar>>): PrivacyExportRow {
  return { fields: Object.entries(values).map(([name, value]) => ({ name, value, subject, disclosure: "subject-only" })) };
}

/** TODO(frontier: F14): Q05/Q14 subject linkage, retention, disclosure and
 * authority are unresolved for real data. This adapter covers only the
 * supplied process-local portfolio instance, not the tracking list, shared
 * public observations, or any downstream copies. Q08 durable replay fences
 * remain unqualified. The host must supply retention facts, never infer
 * them from a candle timestamp or a tracked wallet's age. */
export function portfolioPrivacyPort(portfolio: PortfolioStore,
  retentionFacts: (subject: string) => PrivacyRetentionFacts =
    () => ({ triggerAt: null, hold: "unknown" })): PrivacyStorePort {
  requireReconCompliance("privacy");
  if (!(portfolio instanceof PortfolioStore) || typeof retentionFacts !== "function")
    throw new TypeError("invalid synthetic portfolio privacy adapter");
  return Object.freeze({
    synthetic: true as const,
    id: "wallet-portfolio",
    exportRows: (subject: string) => {
      requireReconCompliance("privacy");
      principal(subject);
      const rows: PrivacyExportRow[] = [];
      // Never enumerate public wallet addresses or derive subjects from them.
      // The backend exposes only currently owned tracking generations.
      for (const trackingId of portfolio.privacyTrackingIds(subject)) {
        const history = portfolio.history(subject, trackingId);
        if (history === null) throw new Error("portfolio history unavailable");
        for (const snapshot of history) {
          const parent = { synthetic: true, indicative: true, trackingId: snapshot.trackingId,
            address: snapshot.address, chain: snapshot.chain, asOf: snapshot.asOf,
            quoteMint: snapshot.quoteMint, quoteDecimals: snapshot.quoteDecimals };
          rows.push(row(subject, { ...parent, record: "snapshot", coverage: snapshot.coverage,
            totalValueBaseUnits: snapshot.totalValueBaseUnits, excludedCount: snapshot.excludedCount }));
          for (const holding of snapshot.holdings) {
            rows.push(row(subject, { ...parent, record: "holding", mint: holding.mint, decimals: holding.decimals,
              amountBaseUnits: holding.amountBaseUnits, observedAt: holding.observedAt, source: holding.source,
              valueBaseUnits: holding.valueBaseUnits,
              // Unknown is explicit; no default numeric price, timestamp or freshness.
              ...(holding.price === "unknown" ? { price: "unknown" } : {
                price: "observed", priceSource: holding.price.source, priceObservedAt: holding.price.observedAt,
                priceStale: holding.price.stale, priceNumerator: holding.price.numerator,
                priceDenominator: holding.price.denominator,
              }),
            }));
          }
        }
      }
      return rows;
    },
    retentionFacts: (subject: string) => {
      requireReconCompliance("privacy");
      principal(subject);
      const facts = retentionFacts(subject);
      requireReconCompliance("privacy");
      return facts;
    },
    tombstone: (subject: string) => {
      requireReconCompliance("privacy");
      principal(subject);
      portfolio.tombstoneSubject(subject);
    },
    purge: (subject: string) => {
      requireReconCompliance("privacy");
      principal(subject);
      portfolio.purgeSubject(subject);
    },
    pseudonymize: () => {
      requireReconCompliance("privacy");
      throw new Error("portfolio adapter requires purge");
    },
  });
}
