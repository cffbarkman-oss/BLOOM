#!/usr/bin/env node
/**
 * Score an authority-based detector: flag rug when the mint or freeze authority is still set.
 *
 * One getAccountInfo per mint; the mint account is 82 bytes of base layout whatever the token program, so the
 * two authority options sit at fixed offsets. Threshold-free, which makes it a different kind of hypothesis
 * from the holder detector.
 *
 * Usage: node scripts/score-authorities.mjs [--file labels.jsonl] [--delay 700] [--limit 0] [--since 0]
 */

import { readFileSync } from "node:fs";
import { confusionCounts, countsBySource } from "../packages/eval/dist/src/scoring.js";

const RPC = "https://api.mainnet-beta.solana.com";
const args = process.argv.slice(2);
const valueOf = (flag, fallback) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] ?? fallback : fallback; };
const file = valueOf("--file", "labels.jsonl");
const delay = Number(valueOf("--delay", "700"));
const limit = Number(valueOf("--limit", "0"));
const since = Number(valueOf("--since", "0"));

async function rpc(method, params) {
  const response = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json", "user-agent": "bark-recon/0.1" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const body = await response.json();
  if (body.error !== undefined) throw new Error(body.error.message);
  return body.result;
}

const rows = readFileSync(file, "utf8").split(String.fromCharCode(10)).filter((line) => line.trim().length > 0).map((line) => JSON.parse(line));
const decidable = rows.filter((row) => (row.verdict === "rug" || row.verdict === "survivor") && (since === 0 || Number(row.capturedAt ?? 0) >= since));
const sourceOf = (row) => /(uniform|random)-sample/.test(String(row.verifier)) ? "uniform launchpad sample" : "promoted feeds";

const scored = [];
const skipped = [];
for (const row of (limit > 0 ? decidable.slice(0, limit) : decidable)) {
  try {
    const account = await rpc("getAccountInfo", [row.mint, { encoding: "base64" }]);
    if (account === null) { skipped.push([row.mint, "no mint account"]); continue; }
    const data = Buffer.from(account.value.data[0], "base64");
    const mintAuthority = data.readUInt32LE(0) !== 0;
    const freezeAuthority = data.readUInt32LE(46) !== 0;
    scored.push({ source: sourceOf(row), label: row.verdict, predicted: mintAuthority || freezeAuthority ? "rug" : "survivor" });
  } catch (error) {
    skipped.push([row.mint, error instanceof Error ? error.message.slice(0, 60) : String(error)]);
  }
  await new Promise((resolve) => setTimeout(resolve, delay));
}

process.stdout.write("scored " + scored.length + " of " + decidable.length + "; skipped " + skipped.length + String.fromCharCode(10));
for (const entry of skipped.slice(0, 4)) process.stdout.write("  skip " + entry[0].slice(0, 8) + "... " + entry[1] + String.fromCharCode(10));
process.stdout.write("detector: mint or freeze authority still set" + String.fromCharCode(10));
process.stdout.write("source".padEnd(26) + "n     precision  recall" + String.fromCharCode(10));
for (const entry of countsBySource(scored)) {
  const c = entry.confusion;
  process.stdout.write(entry.source.padEnd(26) + String(c.total).padEnd(6) + (c.precision === null ? "n/a" : (c.precision * 100).toFixed(1) + "%").padEnd(11) + (c.recall === null ? "n/a" : (c.recall * 100).toFixed(1) + "%") + String.fromCharCode(10));
}
const pooled = confusionCounts(scored);
process.stdout.write("pooled".padEnd(26) + String(pooled.total).padEnd(6) + (pooled.precision === null ? "n/a" : (pooled.precision * 100).toFixed(1) + "%").padEnd(11) + (pooled.recall === null ? "n/a" : (pooled.recall * 100).toFixed(1) + "%") + String.fromCharCode(10));
