#!/usr/bin/env node
/**
 * Score an owner-count detector: flag rug when fewer than N distinct owners hold the mint.
 *
 * Unlike the authority detector this has variance: a dead launch can have zero holders, a live one hundreds.
 * Two RPC calls per mint (mint owner, then its token program accounts), at a cadence the public endpoint
 * tolerates. The threshold is a stated choice, not tuned here.
 *
 * Usage: node scripts/score-owner-count.mjs [--file labels.jsonl] [--min-owners 50] [--delay 1500]
 */

import { readFileSync } from "node:fs";
import { confusionCounts, countsBySource } from "../packages/eval/dist/src/scoring.js";

// Mainnet-beta public read-only data only, behind the runner opt-in (owner Q8, 7 Dec 2026; Q21, 10 Dec 2026;
// 6 Dec #4). Anything but exact 1 stops here, before any file or network read (CLAUDE-gates-docs-004).
if (process.env.BARK_MAINNET_READ !== "1") {
  process.stderr.write("refused: this script reads mainnet-beta; set BARK_MAINNET_READ=1 for public read-only data" + String.fromCharCode(10));
  process.exit(2);
}
const RPC = "https://api.mainnet-beta.solana.com";
// Every read is pinned to finalized, and what it saw keeps its slot and read time (owner 6 Dec #4).
const COMMITMENT = "finalized";
// The slot range the reads were answered at, and when they ran (owner 6 Dec #4).
let firstSlot = null;
let lastSlot = null;
const startedAt = new Date().toISOString();
const TOKEN_PROGRAMS = ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"];
const args = process.argv.slice(2);
const valueOf = (flag, fallback) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] ?? fallback : fallback; };
const file = valueOf("--file", "labels.jsonl");
const minOwners = Number(valueOf("--min-owners", "50"));
const delay = Number(valueOf("--delay", "1500"));
const since = Number(valueOf("--since", "0"));

async function rpc(method, params) {
  const response = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json", "user-agent": "bark-recon/0.1" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const body = await response.json();
  if (body.error !== undefined) throw new Error(body.error.message);
  const slot = body.result?.context?.slot;
  if (Number.isSafeInteger(slot)) { firstSlot = Math.min(firstSlot ?? slot, slot); lastSlot = Math.max(lastSlot ?? slot, slot); }
  return body.result;
}

const rows = readFileSync(file, "utf8").split(String.fromCharCode(10)).filter((line) => line.trim().length > 0).map((line) => JSON.parse(line));
const decidable = rows.filter((row) => (row.verdict === "rug" || row.verdict === "survivor") && (since === 0 || Number(row.capturedAt ?? 0) >= since));
const sourceOf = (row) => /(uniform|random)-sample/.test(String(row.verifier)) ? "uniform launchpad sample" : "promoted feeds";

const scored = [];
const skipped = [];
for (const row of decidable) {
  try {
    const mintAccount = await rpc("getAccountInfo", [row.mint, { encoding: "base64", commitment: COMMITMENT }]);
    if (mintAccount === null) { skipped.push([row.mint, "no mint account"]); continue; }
    const program = mintAccount.value.owner;
    if (!TOKEN_PROGRAMS.includes(program)) { skipped.push([row.mint, "not a token program"]); continue; }
    const accounts = (await rpc("getProgramAccounts", [program, { encoding: "base64", commitment: COMMITMENT, withContext: true, dataSlice: { offset: 32, length: 32 }, filters: [{ memcmp: { offset: 0, bytes: row.mint } }] }])).value;
    const owners = new Set(accounts.map((entry) => Buffer.from(entry.account.data[0], "base64").toString("hex")));
    scored.push({ source: sourceOf(row), label: row.verdict, predicted: owners.size < minOwners ? "rug" : "survivor", owners: owners.size });
  } catch (error) {
    skipped.push([row.mint, error instanceof Error ? error.message.slice(0, 60) : String(error)]);
  }
  await new Promise((resolve) => setTimeout(resolve, delay));
}

process.stdout.write("scored " + scored.length + " of " + decidable.length + "; skipped " + skipped.length + String.fromCharCode(10));
process.stdout.write("read mainnet-beta at " + COMMITMENT + " commitment, slots " + (firstSlot ?? "none") + " to " + (lastSlot ?? "none") + ", " + startedAt + " to " + new Date().toISOString() + String.fromCharCode(10));
for (const entry of skipped.slice(0, 4)) process.stdout.write("  skip " + entry[0].slice(0, 8) + "... " + entry[1] + String.fromCharCode(10));
const owners = scored.map((row) => row.owners).sort((a, b) => a - b);
process.stdout.write("owner counts: min " + (owners[0] ?? 0) + ", median " + (owners[Math.floor(owners.length / 2)] ?? 0) + ", max " + (owners[owners.length - 1] ?? 0) + String.fromCharCode(10));
process.stdout.write("detector: fewer than " + minOwners + " owners" + String.fromCharCode(10));
process.stdout.write("source".padEnd(26) + "n     precision  recall" + String.fromCharCode(10));
for (const entry of countsBySource(scored)) {
  const c = entry.confusion;
  process.stdout.write(entry.source.padEnd(26) + String(c.total).padEnd(6) + (c.precision === null ? "n/a" : (c.precision * 100).toFixed(1) + "%").padEnd(11) + (c.recall === null ? "n/a" : (c.recall * 100).toFixed(1) + "%") + String.fromCharCode(10));
}
const pooled = confusionCounts(scored);
process.stdout.write("pooled".padEnd(26) + String(pooled.total).padEnd(6) + (pooled.precision === null ? "n/a" : (pooled.precision * 100).toFixed(1) + "%").padEnd(11) + (pooled.recall === null ? "n/a" : (pooled.recall * 100).toFixed(1) + "%") + String.fromCharCode(10));
