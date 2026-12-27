import { BackpackVenue, parseBackpackAssets, resolveToken, resolveWithOverrides } from "@bark/venues";
import { renderResolution, exitCodeFor } from "../resolve-cmd.js";
import { describeSource, readAssetCache, writeAssetCache } from "../asset-cache.js";
import { readFileSync } from "node:fs";
import { type Args, fail, numericFlag, serializeJson } from "./shared.js";

async function runResolve(symbol: string, chain: string, assetsPath: string, json: boolean, cachePath: string, maxAgeSeconds: number): Promise<void> {
  let assets;
  let source = "fixture file";
  try {
    if (assetsPath.length > 0) {
      assets = parseBackpackAssets(JSON.parse(readFileSync(assetsPath, "utf8"))).assets;
    } else {
      const cached = cachePath.length > 0 ? readAssetCache(cachePath, maxAgeSeconds) : { status: "missing" as const };
      if (cached.status === "fresh") {
        assets = parseBackpackAssets(cached.assets).assets;
        source = describeSource(cached, false);
      } else {
        assets = (await new BackpackVenue().assets()).assets;
        source = cachePath.length > 0 ? describeSource(cached, true) : "live (no cache requested)";
        if (cachePath.length > 0) writeAssetCache(cachePath, JSON.parse(JSON.stringify(assets)));
      }
    }
  } catch (error) {
    fail("resolve: could not load assets: " + (error instanceof Error ? error.message : String(error)), 1);
  }
  const resolution = chain.length > 0 ? resolveToken(assets, symbol, chain) : resolveWithOverrides(assets, symbol);
  const view = {
    symbol: symbol.toUpperCase(),
    mode: (chain.length > 0 ? "exact-chain" : "policy") as "exact-chain" | "policy",
    resolution,
    capturedAt: new Date().toISOString(),
    source,
  };
  if (json) {
    process.stdout.write(serializeJson(view));
  } else {
    process.stdout.write(renderResolution(view) + String.fromCharCode(10));
  }
  process.exitCode = exitCodeFor(resolution);
}

async function commandResolve(args: Args, argv: readonly string[] = process.argv): Promise<void> {
    const valueOf = (flag: string): string => {
      const index = argv.indexOf(flag);
      return index >= 0 ? (argv[index + 1] ?? "") : "";
    };
    // 0 is a real limit: only a cache written this very millisecond is fresh.
    const maxAge = numericFlag(argv, "resolve", "--max-age", "a number of seconds of at least 0", (seconds) => seconds >= 0) ?? 3600;
    await runResolve(args.target, valueOf("--chain"), valueOf("--assets"), args.json, valueOf("--cache"), maxAge);
    return;
  }

export { commandResolve };
