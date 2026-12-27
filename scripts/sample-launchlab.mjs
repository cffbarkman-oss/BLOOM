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
const body = { jsonrpc: "2.0", id: 1, method: "getProgramAccounts", params: [PROGRAM, { encoding: "base64", commitment: COMMITMENT, withContext: true, dataSlice: { offset: 205, length: 32 }, filters: [{ dataSize: 429 }, { memcmp: { offset: 205, bytes: b58(Uint8Array.from(prefix)) } }] }] };
const response = await (await fetch(RPC, { method: "POST", headers: { "content-type": "application/json", "user-agent": "bark-recon/0.1" }, body: JSON.stringify(body) })).json();
const observedAt = new Date().toISOString();
if (response.error !== undefined) { process.stderr.write("prefix " + prefix[0] + ": " + response.error.message + String.fromCharCode(10)); process.exit(1); }
// withContext: the pools come with the slot they were read at.
const listing = response.result;
const mints = [];
for (const row of listing.value) {
  try {
    const mint = b58(Buffer.from(row.account.data[0], "base64"));
    if (!known.has(mint)) mints.push(mint);
  } catch { /* skip unreadable row */ }
}
process.stdout.write("prefix " + prefix[0] + " matched " + listing.value.length + " pools at slot " + listing.context.slot + " (" + COMMITMENT + "), " + mints.length + " unlabelled" + String.fromCharCode(10));

let written = 0;
for (const mint of mints.slice(0, want)) {
  const observation = await fetchLaunchObservation(mint);
  if (observation.status === "unavailable") {
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    continue;
  }
  const record = structuredLabel(observation.value, "launchlab-random-sample");
  record.notes = record.notes + "; sampled by mint prefix, age unknown";
  record.chainRead = { cluster: "mainnet-beta", slot: listing.context.slot, commitment: COMMITMENT, observedAt };
  appendFileSync(file, JSON.stringify(record) + String.fromCharCode(10));
  written += 1;
  await new Promise((resolve) => setTimeout(resolve, 1_100));
}
process.stdout.write("wrote " + written + " labels from a uniform LaunchLab sample" + String.fromCharCode(10));
