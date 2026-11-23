#!/usr/bin/env node
/**
 * Poll a watchlist for liquidity drops between runs.
 *
 * Reads DexScreener token responses (no Solana RPC needed), keeps baselines in a JSON state file, and prints
 * one alert per mint whose liquidity fell past the threshold since the previous run. First run only seeds.
 *
 * Usage: node scripts/liquidity-watch.mjs <mint...> [--state file] [--min-drop-bps 3000]
 *        [--iterations 1] [--interval 60]
 *
 * With iterations above one it becomes a scheduler: sequential polls, printing only what changed, waiting
 * --interval seconds between rounds. Intervals under 60 seconds are refused: DexScreener is a public service
 * and a watchlist is not a reason to hammer it.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { LiquidityWatch, deepestLiquidityUsd } from "../packages/alerts/dist/src/index.js";

const args = process.argv.slice(2);
const valueOf = (flag, fallback) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] ?? fallback : fallback; };
const statePath = valueOf("--state", "/tmp/bark-watch.json");
const minDropBps = Number(valueOf("--min-drop-bps", "3000"));
const iterations = Number(valueOf("--iterations", "1"));
const intervalSeconds = Number(valueOf("--interval", "60"));
if (!Number.isInteger(iterations) || iterations < 1) { process.stderr.write("iterations must be a positive integer" + String.fromCharCode(10)); process.exit(2); }
if (iterations > 1 && intervalSeconds < 60) { process.stderr.write("interval under 60 seconds refused: DexScreener is public infrastructure" + String.fromCharCode(10)); process.exit(2); }
const mints = args.filter((arg, index) => !arg.startsWith("--") && !String(args[index - 1] ?? "").startsWith("--"));
if (mints.length === 0) {
  process.stderr.write("usage: node scripts/liquidity-watch.mjs <mint...> [--state file] [--min-drop-bps n]" + String.fromCharCode(10));
  process.exit(2);
}

let watch = new LiquidityWatch({ minDropBps });
if (existsSync(statePath)) {
  try {
    const restored = LiquidityWatch.fromJSON(JSON.parse(readFileSync(statePath, "utf8")), { minDropBps });
    watch = restored.watch;
    if (restored.skipped > 0) process.stdout.write("skipped " + restored.skipped + " invalid state entries" + String.fromCharCode(10));
  } catch {
    process.stdout.write("state file unreadable; starting from cold baselines" + String.fromCharCode(10));
  }
}

async function liquidityOf(mint) {
  const response = await fetch("https://api.dexscreener.com/latest/dex/tokens/" + mint, { headers: { "user-agent": "bark-recon/0.1" } });
  if (!response.ok) throw new Error("http " + response.status);
  const body = await response.json();
  return deepestLiquidityUsd(body.pairs ?? []);
}

const lastRound = new Map();

async function tick(round) {
  const now = Math.floor(Date.now() / 1000);
  const result = await watch.poll(mints, liquidityOf, now);
  let totalUsd = 0;
  const moves = [];
  for (const mint of mints) {
    const entry = watch.entry(mint);
    if (entry === undefined) continue;
    totalUsd += entry.usd;
    const previous = lastRound.get(mint);
    if (previous !== undefined && previous > 0 && entry.usd !== previous) {
      const changeBps = Math.round(((entry.usd - previous) / previous) * 10000);
      if (Math.abs(changeBps) >= 500) moves.push(mint.slice(0, 8) + " " + (changeBps >= 0 ? "+" : "") + (changeBps / 100).toFixed(1) + "%");
    }
    lastRound.set(mint, entry.usd);
  }
  process.stdout.write("round " + round + ": observed " + result.observed + " of " + mints.length + ", failed " + result.failed.length + ", alerts " + result.alerts.length + ", total $" + Math.round(totalUsd) + (moves.length > 0 ? " | moves " + moves.join(", ") : "") + String.fromCharCode(10));
  for (const mint of result.failed) process.stdout.write("  failed " + mint + String.fromCharCode(10));
  for (const alert of result.alerts) process.stdout.write("  ALERT " + alert.message + String.fromCharCode(10));
  const state = {};
  for (const mint of mints) { const entry = watch.entry(mint); if (entry !== undefined) state[mint] = entry; }
  writeFileSync(statePath, JSON.stringify(watch.toJSON(), null, 2));
}

for (let round = 1; round <= iterations; round += 1) {
  await tick(round);
  if (round < iterations) await new Promise((resolve) => setTimeout(resolve, intervalSeconds * 1000));
}
process.stdout.write("state written to " + statePath + String.fromCharCode(10));