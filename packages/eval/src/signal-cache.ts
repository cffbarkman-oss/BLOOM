/** Complete, finite observations used by the offline holder-signal matrix. */
export interface SignalObservation {
  mint: string;
  share: number;
  owners: number;
}

function identity(row: unknown): string | null {
  if (typeof row !== "object" || row === null || Array.isArray(row)) return null;
  const mint = (row as Record<string, unknown>).mint;
  return typeof mint === "string" && mint.length > 0 && mint.trim() === mint ? mint : null;
}

export function signalObservation(row: unknown): SignalObservation | null {
  const mint = identity(row);
  if (mint === null) return null;
  const { share, owners, missing } = row as Record<string, unknown>;
  if (missing !== undefined && missing !== false) return null;
  if (typeof share !== "number" || !Number.isFinite(share) || share < 0 || share > 1) return null;
  if (typeof owners !== "number" || !Number.isSafeInteger(owners) || owners < 0) return null;
  return { mint, share, owners };
}

/**
 * The last identifiable record is the latest observation. Missing or incomplete
 * observations stay unscored, even if an older record was complete.
 */
export function readSignalCache(text: string): Map<string, SignalObservation> {
  const cache = new Map<string, SignalObservation>();
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let row: unknown;
    try { row = JSON.parse(line); } catch { continue; }
    const mint = identity(row);
    if (mint === null) continue;
    const observation = signalObservation(row);
    if (observation === null) cache.delete(mint);
    else cache.set(mint, observation);
  }
  return cache;
}
