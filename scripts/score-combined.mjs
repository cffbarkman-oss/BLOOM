#!/usr/bin/env node
/**
 * Score three rules in one pass: concentration, owner count, and the union.
 *
 * The two detectors were measured separately and their errors did not obviously overlap; this computes both
 * signals from the same account scan and reports each rule plus the union, per source. Thresholds are the same
 * as the individual runs and are not tuned here.
 *
 * Usage: node scripts/score-combined.mjs [--file labels.jsonl] [--since 0] [--delay 1400]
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
const since = Number(valueOf("--since", "0"));
const delay = Number(valueOf("--delay", "1400"));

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

const records = [];
const skipped = [];
for (const row of decidable) {
  try {
    const mintAccount = await rpc("getAccountInfo", [row.mint, { encoding: "base64", commitment: COMMITMENT }]);
    if (mintAccount === null) { skipped.push([row.mint, "no mint account"]); continue; }
    const mintData = Buffer.from(mintAccount.value.data[0], "base64");
    const supply = mintData.readBigUInt64LE(36);
    const program = mintAccount.value.owner;
    if (!TOKEN_PROGRAMS.includes(program)) { skipped.push([row.mint, "not a token program"]); continue; }
    const accounts = (await rpc("getProgramAccounts", [program, { encoding: "base64", commitment: COMMITMENT, withContext: true, dataSlice: { offset: 0, length: 72 }, filters: [{ memcmp: { offset: 0, bytes: row.mint } }] }])).value;
    const byOwner = new Map();
    for (const entry of accounts) {
      const data = Buffer.from(entry.account.data[0], "base64");
      const owner = data.subarray(32, 64).toString("hex");
      byOwner.set(owner, (byOwner.get(owner) ?? 0n) + data.readBigUInt64LE(64));
    }
    const top = [...byOwner.values()].sort((a, b) => (a > b ? -1 : a < b ? 1 : 0)).slice(0, 10).reduce((sum, value) => sum + value, 0n);
    const share = supply === 0n ? 0 : Number((top * 10_000n) / supply) / 10_000;
    records.push({ source: sourceOf(row), label: row.verdict, share, owners: byOwner.size });
  } catch (error) {
    skipped.push([row.mint, error instanceof Error ? error.message.slice(0, 60) : String(error)]);
  }
  await new Promise((resolve) => setTimeout(resolve, delay));
}

const decide = (record, rule) => {
  if (rule === "share") return record.share >= 0.3 ? "rug" : "survivor";
  if (rule === "owners") return record.owners < 50 ? "rug" : "survivor";
  return record.share >= 0.3 || record.owners < 50 ? "rug" : "survivor";
};

process.stdout.write("scored " + records.length + " of " + decidable.length + "; skipped " + skipped.length + String.fromCharCode(10));
process.stdout.write("read mainnet-beta at " + COMMITMENT + " commitment, slots " + (firstSlot ?? "none") + " to " + (lastSlot ?? "none") + ", " + startedAt + " to " + new Date().toISOString() + String.fromCharCode(10));
for (const rule of ["share", "owners", "union"]) {
  const scored = records.map((record) => ({ source: record.source, label: record.label, predicted: decide(record, rule) }));
  process.stdout.write("rule: " + rule + String.fromCharCode(10));
  process.stdout.write("source".padEnd(26) + "n     precision  recall" + String.fromCharCode(10));
  for (const entry of countsBySource(scored)) {
    const c = entry.confusion;
    process.stdout.write(entry.source.padEnd(26) + String(c.total).padEnd(6) + (c.precision === null ? "n/a" : (c.precision * 100).toFixed(1) + "%").padEnd(11) + (c.recall === null ? "n/a" : (c.recall * 100).toFixed(1) + "%") + String.fromCharCode(10));
  }
}
