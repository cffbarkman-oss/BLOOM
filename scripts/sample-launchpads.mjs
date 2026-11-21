#!/usr/bin/env node
/**
 * Sample recent-ish launches from three launchpads uniformly by mint prefix.
 *
 * Each program stores the mint at a known offset and has a unique account size, so a dataSlice plus a
 * one-byte memcmp on the mint returns a uniform slice without paging. Age is unknown everywhere - none of
 * these accounts carries a timestamp - so the notes say so.
 *
 * Usage: node scripts/sample-launchpads.mjs [--file labels.jsonl] [--each 5]
 */

import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { structuredLabel } from "../packages/eval/dist/src/capture.js";

const RPC = "https://api.mainnet-beta.solana.com";
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const args = process.argv.slice(2);
const valueOf = (flag, fallback) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] ?? fallback : fallback; };
const file = valueOf("--file", "labels.jsonl");
const each = Number(valueOf("--each", "5"));

const PADS = [
  { name: "launchlab", program: "LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj", size: 429, mintOffset: 205 },
  // Boop is disabled: its mint offset verifies against a live curve, but a two-character base58 prefix at
  // offset 40 returns zero accounts while the same shape works for LaunchLab and Moonshot. Until that RPC
  // anomaly is understood, sampling it would silently add nothing.
  // { name: "boop", program: "boop8hVGQGqehUK2iVEMEnMrL5RbjywRzHKBmBE7ry4", size: 125, mintOffset: 40 },
  { name: "moonshot", program: "MoonCVVNZFSYkqNXP6bxHLPL6QQJiMagDL3qcqUQTrG", size: 409, mintOffset: 24 },
];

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

let written = 0;
for (const pad of PADS) {
  const prefix = [1 + Math.floor(Math.random() * 255)];
  const body = { jsonrpc: "2.0", id: 1, method: "getProgramAccounts", params: [pad.program, { encoding: "base64", dataSlice: { offset: pad.mintOffset, length: 32 }, filters: [{ dataSize: pad.size }, { memcmp: { offset: pad.mintOffset, bytes: b58(Uint8Array.from(prefix)) } }] }] };
  let mints = [];
  try {
    const response = await (await fetch(RPC, { method: "POST", headers: { "content-type": "application/json", "user-agent": "bark-recon/0.1" }, body: JSON.stringify(body) })).json();
    if (response.error !== undefined) throw new Error(response.error.message);
    for (const row of response.result) {
      try { const mint = b58(Buffer.from(row.account.data[0], "base64")); if (!known.has(mint)) mints.push(mint); } catch { /* skip */ }
    }
    process.stdout.write(pad.name + " prefix " + prefix[0] + " matched " + response.result.length + " accounts" + String.fromCharCode(10));
  } catch (error) {
    process.stdout.write(pad.name + " probe failed: " + (error instanceof Error ? error.message : String(error)) + String.fromCharCode(10));
    continue;
  }
  for (const mint of mints.slice(0, each)) {
    let pairs = [];
    try { pairs = (await (await fetch("https://api.dexscreener.com/latest/dex/tokens/" + mint, { headers: { "user-agent": "bark-recon/0.1" } })).json()).pairs ?? []; } catch { pairs = []; }
    const liquidityUsd = Math.max(0, ...pairs.map((pair) => pair?.liquidity?.usd ?? 0));
    const volume24hUsd = Math.max(0, ...pairs.map((pair) => pair?.volume?.h24 ?? 0));
    const observation = { mint, liquidityUsd, volume24hUsd, capturedAt: Math.floor(Date.now() / 1000), hasPair: pairs.length > 0 };
    const record = structuredLabel(observation, pad.name + "-uniform-sample");
    record.notes = record.notes + "; sampled by mint prefix on " + pad.name + ", age unknown";
    appendFileSync(file, JSON.stringify(record) + String.fromCharCode(10));
    written += 1;
    await new Promise((resolve) => setTimeout(resolve, 1_100));
  }
}
process.stdout.write("wrote " + written + " labels across launchpads" + String.fromCharCode(10));
