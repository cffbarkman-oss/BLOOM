#!/usr/bin/env node
/**
 * Capture and label new Solana launches with structured liquidity fields.
 *
 * Reads the existing labels file, pulls DexScreener latest profiles, and labels only mints not already
 * present. Records carry liquidityUsd, volume24hUsd and capturedAt so the decay rule can compare two
 * observations without parsing prose.
 *
 * Usage: node scripts/label-capture.mjs [--file labels.jsonl] [--max 20]
 */

import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { structuredLabel } from "../packages/eval/dist/src/capture.js";

const args = process.argv.slice(2);
const valueOf = (flag, fallback) => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] ?? fallback : fallback;
};
const file = valueOf("--file", "labels.jsonl");
const max = Number(valueOf("--max", "20"));

const known = new Set();
if (existsSync(file)) {
  for (const line of readFileSync(file, "utf8").split(String.fromCharCode(10))) {
    if (line.trim().length === 0) continue;
    try { known.add(JSON.parse(line).mint); } catch { /* a malformed line is reported by label status */ }
  }
}

const SOURCES = [
  "https://api.dexscreener.com/token-profiles/latest/v1",
  "https://api.dexscreener.com/token-boosts/latest/v1",
  "https://api.dexscreener.com/token-boosts/top/v1",
];
const seen = new Set();
const candidates = [];
for (const source of SOURCES) {
  try {
    const rows = await (await fetch(source, { headers: { "user-agent": "bark-recon/0.1" } })).json();
    for (const row of Array.isArray(rows) ? rows : []) {
      if (row.chainId !== "solana") continue;
      const mint = row.tokenAddress;
      if (typeof mint !== "string" || seen.has(mint) || known.has(mint)) continue;
      seen.add(mint);
      candidates.push(mint);
    }
  } catch { /* a source being unavailable is reported by the counts below */ }
}
const solana = candidates;
const batch = solana.slice(0, max);
process.stdout.write("new solana mints: " + solana.length + ", capturing " + batch.length + String.fromCharCode(10));

let written = 0;
for (const mint of batch) {
  let pairs = [];
  try {
    const response = await fetch("https://api.dexscreener.com/latest/dex/tokens/" + mint, { headers: { "user-agent": "bark-recon/0.1" } });
    pairs = (await response.json()).pairs ?? [];
  } catch { pairs = []; }
  const liquidityUsd = Math.max(0, ...pairs.map((pair) => pair?.liquidity?.usd ?? 0));
  const volume24hUsd = Math.max(0, ...pairs.map((pair) => pair?.volume?.h24 ?? 0));
  const observation = { mint, liquidityUsd, volume24hUsd, capturedAt: Math.floor(Date.now() / 1000), hasPair: pairs.length > 0 };
  appendFileSync(file, JSON.stringify(structuredLabel(observation, "dexscreener-structured-capture")) + String.fromCharCode(10));
  written += 1;
  await new Promise((resolve) => setTimeout(resolve, 1_100));
}
process.stdout.write("wrote " + written + " structured labels" + String.fromCharCode(10));