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
import { fetchLaunchObservation } from "./label-observation.mjs";

// Mainnet-beta public read-only data only, behind the runner opt-in (owner Q8, 7 Dec 2026; Q21, 10 Dec 2026;
// 6 Dec #4). Anything but exact 1 stops here, before any file or network read (CLAUDE-gates-docs-004).
if (process.env.BARK_MAINNET_READ !== "1") {
  process.stderr.write("refused: this script reads mainnet-beta; set BARK_MAINNET_READ=1 for public read-only data" + String.fromCharCode(10));
  process.exit(2);
}
const RPC = "https://api.mainnet-beta.solana.com";
// Every read is pinned to finalized, and what it saw keeps its slot and read time (owner 6 Dec #4).
const COMMITMENT = "finalized";
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const args = process.argv.slice(2);
const valueOf = (flag, fallback) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] ?? fallback : fallback; };
const file = valueOf("--file", "labels.jsonl");
const each = Number(valueOf("--each", "5"));

const PADS = [
  { name: "launchlab", program: "LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj", size: 429, mintOffset: 205 },
  // Boop mints start with a byte in 0..6 by construction (49,932 accounts sampled: seven values, none above
  // 6), so a random byte finds nothing and the sampler must draw from that range.
  { name: "boop", program: "boop8hVGQGqehUK2iVEMEnMrL5RbjywRzHKBmBE7ry4", size: 125, mintOffset: 40, maxPrefix: 6 },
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
  const prefix = [Math.floor(Math.random() * ((pad.maxPrefix ?? 255) + 1))];
  const body = { jsonrpc: "2.0", id: 1, method: "getProgramAccounts", params: [pad.program, { encoding: "base64", commitment: COMMITMENT, withContext: true, dataSlice: { offset: pad.mintOffset, length: 32 }, filters: [{ dataSize: pad.size }, { memcmp: { offset: pad.mintOffset, bytes: b58(Uint8Array.from(prefix)) } }] }] };
  let mints = [];
  // withContext: the accounts come with the slot they were read at.
  let listing = null;
  let observedAt = "";
  try {
    const response = await (await fetch(RPC, { method: "POST", headers: { "content-type": "application/json", "user-agent": "bark-recon/0.1" }, body: JSON.stringify(body) })).json();
    observedAt = new Date().toISOString();
    if (response.error !== undefined) throw new Error(response.error.message);
    listing = response.result;
    for (const row of listing.value) {
      try { const mint = b58(Buffer.from(row.account.data[0], "base64")); if (!known.has(mint)) mints.push(mint); } catch { /* skip */ }
    }
    process.stdout.write(pad.name + " prefix " + prefix[0] + " matched " + listing.value.length + " accounts at slot " + listing.context.slot + " (" + COMMITMENT + ")" + String.fromCharCode(10));
  } catch (error) {
    process.stdout.write(pad.name + " probe failed: " + (error instanceof Error ? error.message : String(error)) + String.fromCharCode(10));
    continue;
  }
  for (const mint of mints.slice(0, each)) {
    const observation = await fetchLaunchObservation(mint);
    if (observation.status === "unavailable") {
      await new Promise((resolve) => setTimeout(resolve, 1_100));
      continue;
    }
    const record = structuredLabel(observation.value, pad.name + "-uniform-sample");
    record.notes = record.notes + "; sampled by mint prefix on " + pad.name + ", age unknown";
    record.chainRead = { cluster: "mainnet-beta", slot: listing.context.slot, commitment: COMMITMENT, observedAt };
    appendFileSync(file, JSON.stringify(record) + String.fromCharCode(10));
    written += 1;
    await new Promise((resolve) => setTimeout(resolve, 1_100));
  }
}
process.stdout.write("wrote " + written + " labels across launchpads" + String.fromCharCode(10));
