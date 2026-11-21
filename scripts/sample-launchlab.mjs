#!/usr/bin/env node
/**
 * Sample LaunchLab pools uniformly, not from a promoted feed.
 *
 * Filtering on a one-byte mint prefix makes getProgramAccounts return a few thousand pools out of 1.5M
 * without paging (the RPC has no cursor), and a dataSlice of just the mint keeps the response small. Age is
 * not in the account, so these are a mature mixed sample rather than fresh launches - a different bias from
 * the boosted feeds, and stated in every note.
 *
 * Usage: node scripts/sample-launchlab.mjs [--file labels.jsonl] [--want 10]
 */

import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { structuredLabel } from "../packages/eval/dist/src/capture.js";

const RPC = "https://api.mainnet-beta.solana.com";
const PROGRAM = "LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj";
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const args = process.argv.slice(2);
const valueOf = (flag, fallback) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] ?? fallback : fallback; };
const file = valueOf("--file", "labels.jsonl");
const want = Number(valueOf("--want", "10"));

function b58(bytes) {
  let n = 0n;
  for (const byte of bytes) n = (n << 8n) | BigInt(byte);
  let out = "";
  while (n > 0n) { const r = Number(n % 58n); out = ALPHABET[r] + out; n /= 58n; }
  for (const byte of bytes) { if (byte === 0) out = "1" + out; else break; }
  return out;
}

const known = new Set();
if (existsSync(file)) {
  for (const line of readFileSync(file, "utf8").split(String.fromCharCode(10))) {
    if (line.trim().length === 0) continue;
    try { known.add(JSON.parse(line).mint); } catch { /* label status reports malformed lines */ }
  }
}

const prefix = [1 + Math.floor(Math.random() * 255)];
const body = { jsonrpc: "2.0", id: 1, method: "getProgramAccounts", params: [PROGRAM, { encoding: "base64", dataSlice: { offset: 205, length: 32 }, filters: [{ dataSize: 429 }, { memcmp: { offset: 205, bytes: b58(Uint8Array.from(prefix)) } }] }] };
const response = await (await fetch(RPC, { method: "POST", headers: { "content-type": "application/json", "user-agent": "bark-recon/0.1" }, body: JSON.stringify(body) })).json();
if (response.error !== undefined) { process.stderr.write("prefix " + prefix[0] + ": " + response.error.message + String.fromCharCode(10)); process.exit(1); }
const mints = [];
for (const row of response.result) {
  try {
    const mint = b58(Buffer.from(row.account.data[0], "base64"));
    if (!known.has(mint)) mints.push(mint);
  } catch { /* skip unreadable row */ }
}
process.stdout.write("prefix " + prefix[0] + " matched " + response.result.length + " pools, " + mints.length + " unlabelled" + String.fromCharCode(10));

let written = 0;
for (const mint of mints.slice(0, want)) {
  let pairs = [];
  try { pairs = (await (await fetch("https://api.dexscreener.com/latest/dex/tokens/" + mint, { headers: { "user-agent": "bark-recon/0.1" } })).json()).pairs ?? []; } catch { pairs = []; }
  const liquidityUsd = Math.max(0, ...pairs.map((pair) => pair?.liquidity?.usd ?? 0));
  const volume24hUsd = Math.max(0, ...pairs.map((pair) => pair?.volume?.h24 ?? 0));
  const observation = { mint, liquidityUsd, volume24hUsd, capturedAt: Math.floor(Date.now() / 1000), hasPair: pairs.length > 0 };
  const record = structuredLabel(observation, "launchlab-random-sample");
  record.notes = record.notes + "; sampled by mint prefix, age unknown";
  appendFileSync(file, JSON.stringify(record) + String.fromCharCode(10));
  written += 1;
  await new Promise((resolve) => setTimeout(resolve, 1_100));
}
process.stdout.write("wrote " + written + " labels from a uniform LaunchLab sample" + String.fromCharCode(10));
