import type { Commitment, DiscoveryRow, Projection, discover } from "@bark/projection";

/** Inject the existing projection reader; the marketplace has no event or provider client.
 * All pages are read before listing filters and market-specific ordering are applied.
 */
export function discoveryRows(
  projection: Projection,
  read: typeof discover,
  commitment: Commitment,
): readonly DiscoveryRow[] {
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
