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
  let parsed: AssetCache;
  try {
    parsed = JSON.parse(text) as AssetCache;
  } catch {
    return { status: "corrupt", reason: "not JSON" };
  }
  if (typeof parsed.fetchedAt !== "string" || parsed.assets === undefined || parsed.assets === null) {
    return { status: "corrupt", reason: "missing fetchedAt or assets" };
  }
  const fetched = Date.parse(parsed.fetchedAt);
  if (Number.isNaN(fetched)) {
    return { status: "corrupt", reason: "fetchedAt is not a date" };
  }
  const ageSeconds = Math.max(0, Math.round((now.getTime() - fetched) / 1000));
  if (ageSeconds > maxAgeSeconds) {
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
