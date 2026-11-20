#!/usr/bin/env node
/**
 * Apply the decay rule to structured labels.
 *
 * Reads labels that carry liquidityUsd and capturedAt, fetches the current liquidity for each, and runs
 * decayLabel against the stored first observation. It changes nothing unless a record is past the horizon and
 * below the floor; before the horizon every answer is unclear, which is the point of the horizon.
 *
 * Usage: node scripts/label-decay.mjs [--file labels.jsonl] [--horizon 24] [--floor 0.2]
 */

import { readFileSync, writeFileSync } from "node:fs";
import { decayLabel } from "../packages/eval/dist/src/decay.js";

const args = process.argv.slice(2);
const valueOf = (flag, fallback) => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] ?? fallback : fallback;
};
const file = valueOf("--file", "labels.jsonl");
const horizonHours = Number(valueOf("--horizon", "24"));
const floorRatio = Number(valueOf("--floor", "0.2"));

const records = readFileSync(file, "utf8").split(String.fromCharCode(10)).filter((line) => line.trim().length > 0).map((line) => JSON.parse(line));
const withNumbers = records.filter((record) => typeof record.liquidityUsd === "number" && typeof record.capturedAt === "number");
const structured = withNumbers.filter((record) => record.liquidityUsd > 0);
const noInitial = withNumbers.length - structured.length;
process.stdout.write("structured records: " + structured.length + " of " + records.length + " (" + noInitial + " skipped: never had liquidity, already rug)" + String.fromCharCode(10));

let changed = 0;
const now = Math.floor(Date.now() / 1000);
for (const record of structured) {
  let pairs = [];
  try {
    const response = await fetch("https://api.dexscreener.com/latest/dex/tokens/" + record.mint, { headers: { "user-agent": "bark-recon/0.1" } });
    pairs = (await response.json()).pairs ?? [];
  } catch { pairs = []; }
  const liquidityUsd = Math.max(0, ...pairs.map((pair) => pair?.liquidity?.usd ?? 0));
  const decision = decayLabel({ liquidityUsd: record.liquidityUsd, at: record.capturedAt }, { liquidityUsd, at: now }, { horizonHours, floorRatio });
  process.stdout.write(record.mint.slice(0, 8) + "... " + decision.verdict + " (" + decision.reason + ")" + String.fromCharCode(10));
  if (decision.verdict === "rug" && record.verdict !== "rug") {
    record.verdict = "rug";
    record.notes = record.notes + "; decay rule: " + decision.reason;
    record.verifier = "dexscreener-structured-capture+decay";
    record.labelledAt = new Date(now * 1_000).toISOString();
    changed += 1;
  }
  await new Promise((resolve) => setTimeout(resolve, 1_100));
}

if (changed > 0) {
  writeFileSync(file, records.map((record) => JSON.stringify(record)).join(String.fromCharCode(10)) + String.fromCharCode(10));
}
process.stdout.write("relabelled by decay: " + changed + String.fromCharCode(10));
