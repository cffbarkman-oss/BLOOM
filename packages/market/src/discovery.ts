import type { Commitment, DiscoveryRow, PipelineResult, Projection, discover } from "@bark/projection";
import type { Evidence } from "@bark/evidence";

export type { LiveMarketplace } from "./live-marketplace.js";

/** A synthetic or a live row. `synthetic` says which. One service never holds both kinds. */
export type MarketRow = Omit<DiscoveryRow, "synthetic"> & { readonly synthetic: boolean };

/** Inject the existing projection reader; the marketplace has no event or provider client.
 * All pages are read before listing filters and market-specific ordering are applied.
 */
export function discoveryRows(
  projection: Projection,
  read: typeof discover,
  commitment: Commitment,
): readonly DiscoveryRow[] {
  if (commitment !== "confirmed" && commitment !== "finalized") throw new TypeError("Explicit commitment required");
  const rows: DiscoveryRow[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = read(projection, { commitment, limit: 200, cursor, sort: "projectId" });
    for (const row of page.items) {
      if (seen.has(row.id) || row.commitment !== commitment) throw new Error("Inconsistent discovery snapshot");
      seen.add(row.id);
      rows.push(row);
    }
    if (page.nextCursor !== undefined && (page.nextCursor === cursor || page.items.length === 0))
      throw new Error("Discovery cursor did not advance");
    cursor = page.nextCursor;
  } while (cursor !== undefined);
  return structuredClone(rows);
}

/** Consume the pipeline's already folded discovery output. Commitment is a
 * partition, never a fallback or promotion. Read-model ownership stays local.
 */
export function pipelineRows(result: PipelineResult, commitment: Commitment): readonly DiscoveryRow[] {
  if (result.synthetic !== true || (commitment !== "confirmed" && commitment !== "finalized"))
    throw new TypeError("Invalid projection feed");
  const seen = new Set<string>();
  const rows = result.discovery[commitment];
  for (const row of rows) {
    if (row.synthetic !== true || row.commitment !== commitment || seen.has(row.id)) throw new Error("Inconsistent discovery snapshot");
    seen.add(row.id);
  }
  return structuredClone(rows);
}

export interface MarketAge {
  /** Observation time in Unix seconds, not the time the feed was consumed. */
  readonly observedAt: number | null;
  readonly asOf: number | null;
  readonly ageSeconds: number | null;
  readonly freshness: "unknown" | "fresh" | "stale";
  readonly limitSeconds: number | null;
}

/** TODO(Q09): a freshness limit is explicit host policy, not a default. A
 * missing value or future observation has unknown age; replay does not refresh
 * the source time. This is not a coverage, risk or availability judgement.
 */
export function marketAge(observedAt: number | null, asOf: number | null, limitSeconds: number | null): MarketAge {
  for (const value of [observedAt, asOf, limitSeconds]) {
    if (value !== null && (!Number.isFinite(value) || value < 0)) throw new TypeError("Invalid marketplace observation time or limit");
  }
  const ageSeconds = observedAt === null || asOf === null || asOf < observedAt ? null : asOf - observedAt;
  return { observedAt, asOf, ageSeconds, limitSeconds,
    freshness: ageSeconds === null || limitSeconds === null ? "unknown" : ageSeconds > limitSeconds ? "stale" : "fresh" };
}

/** Latest projected envelope in this commitment, not freshness of every
 * projected field. Per-field ages are reported independently.
 */
export function projectionAge(row: Pick<MarketRow, "facts">, asOf: number | null, limitSeconds: number | null): MarketAge {
  let latest: number | null = null;
  for (const reference of row.facts.evidenceReferences) {
    const time = Date.parse(reference.observedAt) / 1000;
    if (!Number.isFinite(time) || time < 0) throw new TypeError("Invalid projection observation time");
    if (latest === null || time > latest) latest = time;
  }
  return marketAge(latest, asOf, limitSeconds);
}

export function evidenceAge(entry: Evidence<unknown>, asOf: number | null, limitSeconds: number | null): MarketAge {
  return marketAge(entry.state === "observed" ? entry.observedAt : null, asOf, limitSeconds);
}

/** Put what is for sale into each marketplace result. Their order and count stay as they are. A sale is
 * no ranking input. A project cannot move up by being listed for sale.
 */
export function withSales<Hit extends object, Found extends { readonly results: readonly Hit[] }, Sale>(
  found: Found & { readonly results: readonly Hit[] }, saleOf: (hit: Hit) => Sale,
): Omit<Found, "results"> & { results: (Hit & { readonly sale: Sale })[] } {
  return { ...found, results: found.results.map(hit => ({ ...hit, sale: saleOf(hit) })) };
}
