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

import { existsSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { LiquidityWatch, deepestLiquidityUsd, withLockedLiquidityState } from "../packages/alerts/dist/src/index.js";

let parsed;
try {
  parsed = parseArgs({
    allowPositionals: true,
    options: {
      state: { type: "string", default: "/tmp/bark-watch.json" },
      "min-drop-bps": { type: "string", default: "3000" },
      iterations: { type: "string", default: "1" },
      interval: { type: "string", default: "60" },
    },
  });
} catch (error) {
  process.stderr.write(error.message + String.fromCharCode(10));
  process.exit(2);
}
const { values, positionals: mints } = parsed;
const statePath = values.state;
const minDropBps = Number(values["min-drop-bps"]);
const iterations = Number(values.iterations);
const intervalMs = Number(values.interval) * 1000;
if (!Number.isInteger(iterations) || iterations < 1) { process.stderr.write("iterations must be a positive integer" + String.fromCharCode(10)); process.exit(2); }
// Node clamps non-finite or out-of-range delays to 1 ms, rather than waiting as requested.
if (!Number.isFinite(intervalMs) || intervalMs < 1 || intervalMs > 2_147_483_647) { process.stderr.write("interval must be a finite number of seconds between 0.001 and 2147483.647" + String.fromCharCode(10)); process.exit(2); }
if (iterations > 1 && intervalMs < 60_000) { process.stderr.write("interval under 60 seconds refused: DexScreener is public infrastructure" + String.fromCharCode(10)); process.exit(2); }
if (mints.length === 0) {
  process.stderr.write("usage: node scripts/liquidity-watch.mjs <mint...> [--state file] [--min-drop-bps n]" + String.fromCharCode(10));
  process.exit(2);
}

async function liquidityOf(mint) {
  const response = await fetch("https://api.dexscreener.com/latest/dex/tokens/" + mint, { headers: { "user-agent": "bark-recon/0.1" } });
  if (!response.ok) throw new Error("http " + response.status);
  const body = await response.json();
  return deepestLiquidityUsd(body.pairs ?? []);
}

try {
  await withLockedLiquidityState(statePath, async (path, save) => {
    let watch = new LiquidityWatch({ minDropBps });
    if (existsSync(path)) {
      try {
        const restored = LiquidityWatch.fromJSON(JSON.parse(readFileSync(path, "utf8")), { minDropBps });
        watch = restored.watch;
        if (restored.skipped > 0) process.stdout.write("skipped " + restored.skipped + " invalid state entries" + String.fromCharCode(10));
      } catch {
        process.stdout.write("state file unreadable; starting from cold baselines" + String.fromCharCode(10));
      }
    }
    const lastRound = new Map();

    for (let round = 1; round <= iterations; round += 1) {
      const now = Math.floor(Date.now() / 1000);
      const result = await watch.poll(mints, liquidityOf, now);
      let totalUsd = 0;
      const moves = [];
      const currentRound = new Map(result.readings.map(reading => [reading.mint, reading.usd]));
      for (const [mint, usd] of currentRound) {
        totalUsd += usd;
        const previous = lastRound.get(mint);
        if (previous !== undefined && previous > 0 && usd !== previous) {
          const changeBps = Math.round(((usd - previous) / previous) * 10000);
          if (Math.abs(changeBps) >= 500) moves.push(mint.slice(0, 8) + " " + (changeBps >= 0 ? "+" : "") + (changeBps / 100).toFixed(1) + "%");
        }
      }
      // Moves are comparisons between consecutive rounds with valid readings on both sides.
      lastRound.clear();
      for (const [mint, usd] of currentRound) lastRound.set(mint, usd);
      save(watch);
      const subtotal = currentRound.size > 0 && Number.isFinite(totalUsd) ? "$" + Math.round(totalUsd) : "unavailable";
      process.stdout.write("round " + round + ": observed " + result.observed + " of " + mints.length + ", failed " + result.failed.length + ", alerts " + result.alerts.length + ", observed subtotal " + subtotal + (moves.length > 0 ? " | moves " + moves.join(", ") : "") + String.fromCharCode(10));
      for (const mint of result.failed) process.stdout.write("  failed " + mint + String.fromCharCode(10));
      for (const alert of result.alerts) process.stdout.write("  ALERT " + alert.message + String.fromCharCode(10));
      if (round < iterations) await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  });
  process.stdout.write("state written to " + statePath + String.fromCharCode(10));
} catch (error) {
  process.stderr.write("liquidity-watch: " + (error instanceof Error ? error.message : String(error)) + String.fromCharCode(10));
  process.exitCode = 1;
}
