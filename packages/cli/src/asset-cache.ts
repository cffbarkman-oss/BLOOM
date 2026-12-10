import { readFileSync, writeFileSync } from "node:fs";

/**
 * A file cache for the asset registry, with its age attached.
 *
 * resolve fetches 7,403 assets in about a second, which is fine once and wasteful in a loop. The
 * cache stores the registry with the time it was fetched and refuses to serve it past a stated age;
 * the caller prints which source it used, because "cached" and "current" are different claims.
 */

export interface AssetCache {
  fetchedAt: string;
  assets: unknown;
}

export type CacheLookup =
  | { status: "missing" }
  | { status: "fresh"; assets: unknown; ageSeconds: number }
  | { status: "stale"; ageSeconds: number }
  | { status: "corrupt"; reason: string };

export function writeAssetCache(path: string, assets: unknown, now: Date = new Date()): void {
  const cache: AssetCache = { fetchedAt: now.toISOString(), assets };
  writeFileSync(path, JSON.stringify(cache) + String.fromCharCode(10));
}

export function readAssetCache(path: string, maxAgeSeconds: number, now: Date = new Date()): CacheLookup {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return { status: "missing" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { status: "corrupt", reason: "not JSON" };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed) ||
      !("fetchedAt" in parsed) || typeof parsed.fetchedAt !== "string" ||
      !("assets" in parsed) || parsed.assets === undefined || parsed.assets === null) {
    return { status: "corrupt", reason: "missing fetchedAt or assets" };
  }
  const fetched = Date.parse(parsed.fetchedAt);
  if (!Number.isFinite(fetched)) {
    return { status: "corrupt", reason: "fetchedAt is not a date" };
  }
  if (!Number.isFinite(now.getTime()) || !Number.isFinite(maxAgeSeconds) || maxAgeSeconds < 0) {
    return { status: "corrupt", reason: "invalid clock or cache age limit" };
  }
  const elapsedMs = now.getTime() - fetched;
  // No clock-skew allowance: after a rollback or a future-dated write, freshness is unknown.
  if (elapsedMs < 0) {
    return { status: "corrupt", reason: "fetchedAt is in the future" };
  }
  const ageSeconds = Math.round(elapsedMs / 1000);
  // Rounded age is only for presentation, never for the freshness decision.
  if (elapsedMs > maxAgeSeconds * 1000) {
    return { status: "stale", ageSeconds };
  }
  return { status: "fresh", assets: parsed.assets, ageSeconds };
}

/** One line for the command output: where the assets came from, and how old they were. */
export function describeSource(lookup: CacheLookup, fetchedNow: boolean): string {
  if (fetchedNow) {
    return lookup.status === "stale" ? "live (cache was " + lookup.ageSeconds + "s old)" : "live (no usable cache)";
  }
  return lookup.status === "fresh" ? "cache (" + lookup.ageSeconds + "s old, limit stated by --max-age)" : "live";
}
