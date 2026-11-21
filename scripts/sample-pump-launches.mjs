#!/usr/bin/env node
/**
 * Sample launches from the pump.fun program itself, not from a promoted feed.
 *
 * Walks recent program transactions, decodes CreateEvent program data with the package decoder, and labels
 * each new mint from its market state. This is the first source in the dataset that is not a paid listing,
 * which is a different bias: it over-represents launches that produce transactions, not launches that paid.
 *
 * Usage: node scripts/sample-pump-launches.mjs [--file labels.jsonl] [--scan 40] [--want 8]
 */

import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { decodePumpEvent } from "../packages/pumpfun/dist/src/events.js";
import { structuredLabel } from "../packages/eval/dist/src/capture.js";

const RPC = "https://api.mainnet-beta.solana.com";
const PROGRAM = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
const args = process.argv.slice(2);
const valueOf = (flag, fallback) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] ?? fallback : fallback; };
const file = valueOf("--file", "labels.jsonl");
const scan = Number(valueOf("--scan", "40"));
const want = Number(valueOf("--want", "8"));

const known = new Set();
if (existsSync(file)) {
  for (const line of readFileSync(file, "utf8").split(String.fromCharCode(10))) {
    if (line.trim().length === 0) continue;
    try { known.add(JSON.parse(line).mint); } catch { /* label status reports malformed lines */ }
  }
}

async function rpc(method, params) {
  const response = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json", "user-agent": "bark-recon/0.1" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const body = await response.json();
  if (body.error !== undefined) throw new Error(method + ": " + body.error.message);
  return body.result;
}

const signatures = await rpc("getSignaturesForAddress", [PROGRAM, { limit: scan }]);
process.stdout.write("recent program transactions: " + signatures.length + String.fromCharCode(10));

const mints = [];
for (const entry of signatures) {
  if (mints.length >= want) break;
  let transaction = null;
  try { transaction = await rpc("getTransaction", [entry.signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0 }]); } catch { continue; }
  if (transaction === null) continue;
  for (const log of transaction.meta?.logMessages ?? []) {
    if (!log.startsWith("Program data: ")) continue;
    try {
      const event = decodePumpEvent(new Uint8Array(Buffer.from(log.slice("Program data: ".length), "base64")));
      if (event.kind === "create" && !known.has(event.event.mint)) { mints.push(event.event.mint); break; }
    } catch { /* not a pump event we can decode */ }
  }
  await new Promise((resolve) => setTimeout(resolve, 300));
}

process.stdout.write("create events found: " + mints.length + String.fromCharCode(10));
let written = 0;
for (const mint of mints) {
  let pairs = [];
  try { pairs = (await (await fetch("https://api.dexscreener.com/latest/dex/tokens/" + mint, { headers: { "user-agent": "bark-recon/0.1" } })).json()).pairs ?? []; } catch { pairs = []; }
  const liquidityUsd = Math.max(0, ...pairs.map((pair) => pair?.liquidity?.usd ?? 0));
  const volume24hUsd = Math.max(0, ...pairs.map((pair) => pair?.volume?.h24 ?? 0));
  const observation = { mint, liquidityUsd, volume24hUsd, capturedAt: Math.floor(Date.now() / 1000), hasPair: pairs.length > 0 };
  appendFileSync(file, JSON.stringify(structuredLabel(observation, "pump-create-event-sample")) + String.fromCharCode(10));
  written += 1;
  await new Promise((resolve) => setTimeout(resolve, 1_100));
}
process.stdout.write("wrote " + written + " labels from program events" + String.fromCharCode(10));
