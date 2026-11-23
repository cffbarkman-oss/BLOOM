#!/usr/bin/env node
/**
 * Build a watchlist from DEX Screener: the mints whose liquidity is most likely to move.
 *
 * Reads the latest token profiles, aggregates one row per mint across its pairs, and ranks by turnover
 * (24h volume / liquidity). Discovery only; nothing here needs a Solana RPC.
 *
 * Usage: node scripts/watchlist.mjs [--limit 14] [--pick 8] [--min-liquidity 5000] [--out /tmp/mints.txt]
 */

import { writeFileSync } from "node:fs";
import { selectVolatileTokens } from "../packages/venues/dist/src/index.js";

const args = process.argv.slice(2);
const valueOf = (flag, fallback) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] ?? fallback : fallback; };
const limit = Number(valueOf("--limit", "14"));
const pick = Number(valueOf("--pick", "8"));
const minLiquidityUsd = Number(valueOf("--min-liquidity", "5000"));
const outPath = valueOf("--out", "/tmp/bark-watchlist.txt");

async function getJson(url) {
  const response = await fetch(url, { headers: { "user-agent": "bark-recon/0.1" } });
  if (!response.ok) throw new Error("http " + response.status + " for " + url);
  return response.json();
}

const profiles = await getJson("https://api.dexscreener.com/token-profiles/latest/v1");
const mints = profiles.filter((row) => row.chainId === "solana").slice(0, limit).map((row) => row.tokenAddress);
const rows = [];
for (const mint of mints) {
  try {
    const body = await getJson("https://api.dexscreener.com/latest/dex/tokens/" + mint);
    const pairs = body.pairs ?? [];
    let liquidityUsd = 0;
    let volume24hUsd = 0;
    for (const pair of pairs) {
      const liquidity = pair.liquidity?.usd;
      const volume = pair.volume?.h24;
      if (typeof liquidity === "number" && liquidity > liquidityUsd) liquidityUsd = liquidity;
      if (typeof volume === "number" && volume > volume24hUsd) volume24hUsd = volume;
    }
    if (liquidityUsd > 0) rows.push({ mint, liquidityUsd, volume24hUsd });
  } catch (error) {
    process.stderr.write("skip " + mint + ": " + String(error).slice(0, 60) + String.fromCharCode(10));
  }
  await new Promise((resolve) => setTimeout(resolve, 1100));
}

const selected = selectVolatileTokens(rows, { minLiquidityUsd, limit: pick });
process.stdout.write("mints scanned " + rows.length + ", selected " + selected.length + String.fromCharCode(10));
for (const row of selected) {
  process.stdout.write("  " + row.mint + " liq " + Math.round(row.liquidityUsd) + " vol24 " + Math.round(row.volume24hUsd) + " turnover " + row.turnover.toFixed(2) + String.fromCharCode(10));
}
writeFileSync(outPath, selected.map((row) => row.mint).join(" ") + String.fromCharCode(10));
process.stdout.write("watchlist written to " + outPath + String.fromCharCode(10));
