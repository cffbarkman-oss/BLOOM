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
import { structuredLabel as observationLabel } from "../packages/eval/dist/src/capture.js";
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

const signatures = await rpc("getSignaturesForAddress", [PROGRAM, { limit: scan, commitment: COMMITMENT }]);
process.stdout.write("recent program transactions: " + signatures.length + String.fromCharCode(10));

const mints = [];
for (const entry of signatures) {
  if (mints.length >= want) break;
  let transaction = null;
  // Version 1: most pump.fun traffic is v1, and a lower maximum gets -32015 for it.
  // Only `Program data:` log lines are read below, and those are the same bytes in every format.
  try { transaction = await rpc("getTransaction", [entry.signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 1, commitment: COMMITMENT }]); } catch { continue; }
  if (transaction === null) continue;
  for (const log of transaction.meta?.logMessages ?? []) {
    if (!log.startsWith("Program data: ")) continue;
    try {
      const event = decodePumpEvent(new Uint8Array(Buffer.from(log.slice("Program data: ".length), "base64")));
      if (event.kind === "create") {
        const mint = event.event.mint.toBase58();
        if (!known.has(mint)) { mints.push({ mint, slot: transaction.slot, observedAt: new Date().toISOString() }); break; }
      }
    } catch { /* not a pump event we can decode */ }
  }
  await new Promise((resolve) => setTimeout(resolve, 300));
}

process.stdout.write("create events found: " + mints.length + String.fromCharCode(10));
let written = 0;
for (const found of mints) {
  // Each label keeps the create event's chain read in `chainRead`, like the LaunchLab and launchpad samplers:
  // its transaction slot, the commitment and when it was read (owner 6 Dec #4).
  const structuredLabel = (value, verifier) => ({ ...observationLabel(value, verifier),
    chainRead: { cluster: "mainnet-beta", slot: found.slot, commitment: COMMITMENT, observedAt: found.observedAt } });
  const observation = await fetchLaunchObservation(found.mint);
  if (observation.status === "unavailable") {
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    continue;
  }
  appendFileSync(file, JSON.stringify(structuredLabel(observation.value, "pump-create-event-sample")) + String.fromCharCode(10));
  process.stdout.write("  " + found.mint + ": create event at slot " + found.slot + " (" + COMMITMENT + "), read " + found.observedAt + String.fromCharCode(10));
  written += 1;
  await new Promise((resolve) => setTimeout(resolve, 1_100));
}
process.stdout.write("wrote " + written + " labels from program events" + String.fromCharCode(10));
