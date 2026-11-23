#!/usr/bin/env node
/**
 * Sample recently created launchpad pools from GeckoTerminal, then label their tokens from DexScreener.
 *
 * This exists because program-account sampling needs an RPC and the public endpoint is throttled. The new-pools
 * feed is a different population: it only sees tokens that reached a pool, so it under-samples launches that
 * never traded. That bias is stated in the doc and in the verifier name, not hidden.
 *
 * Usage: node scripts/sample-pools.mjs [--pages 3] [--per-dex 4] [--file labels.jsonl] [--write]
 */

import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { structuredLabel } from "../packages/eval/dist/src/capture.js";
import { parsePoolName } from "../packages/market-intel/dist/src/quote-assets.js";

const LAUNCHPAD_DEXES = ["pump-fun", "meteora-dbc", "raydium-launchlab", "raydium-launchpad", "stonkfun"];
const args = process.argv.slice(2);
const valueOf = (flag, fallback) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] ?? fallback : fallback; };
const pages = Number(valueOf("--pages", "3"));
const perDex = Number(valueOf("--per-dex", "4"));
const file = valueOf("--file", "labels.jsonl");
const write = args.includes("--write");

const known = new Set();
if (existsSync(file)) {
  for (const line of readFileSync(file, "utf8").split(String.fromCharCode(10))) {
    if (line.trim().length === 0) continue;
    try { known.add(JSON.parse(line).mint); } catch { /* ignore corrupt line */ }
  }
}

async function getJson(url) {
  const response = await fetch(url, { headers: { "user-agent": "bark-recon/0.1", "accept": "application/json" }, signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error("http " + response.status);
  return response.json();
}

const byDex = new Map();
for (let page = 1; page <= pages; page += 1) {
  try {
    const body = await getJson("https://api.geckoterminal.com/api/v2/networks/solana/new_pools?page=" + page);
    for (const pool of body.data ?? []) {
      const dex = pool?.relationships?.dex?.data?.id ?? "unknown";
      const baseId = pool?.relationships?.base_token?.data?.id ?? "";
      const mint = baseId.startsWith("solana_") ? baseId.slice(7) : "";
      if (mint.length < 32 || known.has(mint)) continue;
      const list = byDex.get(dex) ?? [];
      if (!list.some((entry) => entry.mint === mint)) list.push({ mint, name: pool?.attributes?.name ?? "" });
      byDex.set(dex, list);
    }
  } catch (error) {
    process.stdout.write("page " + page + " failed: " + String(error).slice(0, 60) + String.fromCharCode(10));
  }
  await new Promise((resolve) => setTimeout(resolve, 1000));
}

const batch = [];
for (const dex of LAUNCHPAD_DEXES) {
  const list = byDex.get(dex) ?? [];
  process.stdout.write(dex + ": " + list.length + " new pools" + String.fromCharCode(10));
  batch.push(...list.slice(0, perDex).map((entry) => ({ mint: entry.mint, poolName: entry.name, dex })));
}
process.stdout.write("labelling " + batch.length + " tokens" + String.fromCharCode(10));

let written = 0;
for (const entry of batch) {
  let pairs = [];
  try {
    const response = await fetch("https://api.dexscreener.com/latest/dex/tokens/" + entry.mint, { headers: { "user-agent": "bark-recon/0.1" }, signal: AbortSignal.timeout(15000) });
    pairs = (await response.json()).pairs ?? [];
  } catch { pairs = []; }
  const liquidityUsd = Math.max(0, ...pairs.map((pair) => pair?.liquidity?.usd ?? 0));
  const volume24hUsd = Math.max(0, ...pairs.map((pair) => pair?.volume?.h24 ?? 0));
  const observation = { mint: entry.mint, liquidityUsd, volume24hUsd, capturedAt: Math.floor(Date.now() / 1000), hasPair: pairs.length > 0 };
  const label = structuredLabel(observation, "gecko-new-pool-sample");
  const parts = parsePoolName(entry.poolName ?? "");
  label.notes = label.notes + " (dex " + entry.dex + (parts === null ? "" : ", quote " + parts.quote + (parts.stockPaired ? " stock-paired" : "")) + ")"
  if (write) appendFileSync(file, JSON.stringify(label) + String.fromCharCode(10));
  written += 1;
  process.stdout.write(entry.mint.slice(0, 8) + "... " + entry.dex + " " + label.verdict + String.fromCharCode(10));
  await new Promise((resolve) => setTimeout(resolve, 1100));
}
process.stdout.write((write ? "wrote " : "dry run: ") + written + " labels" + String.fromCharCode(10));
