#!/usr/bin/env node
/**
 * Score holder signals over the current labels, resumably.
 *
 * Each mint costs a mint read and one token-program scan. That is too much for one tool call at a rate the
 * public endpoint tolerates, so every result is cached to a JSONL file and later runs only fetch the mints
 * that are missing. Metrics are always computed over cache entries that still match a current label, so a
 * stale cache entry for a relabelled mint is ignored rather than silently reused.
 *
 * Usage: node scripts/score-signals.mjs [--new-limit 60] [--delay 1200] [--cache /tmp/bark-signals.jsonl]
 */

import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { RateBudget, acquire, pacingDelayMs } from "../packages/eval/dist/src/pacing.js";
import { confusionCounts, countsBySource } from "../packages/eval/dist/src/scoring.js";
import { selectTargets } from "../packages/eval/dist/src/targets.js";
import { readSignalCache, signalObservation } from "../packages/eval/dist/src/signal-cache.js";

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
const newLimit = Number(valueOf("--new-limit", "60"));
const delay = Number(valueOf("--delay", "1200"));
const jitter = Number(valueOf("--jitter", "400"));
const maxPerMinute = Number(valueOf("--max-per-minute", "20"));
const stopAfterFailures = Number(valueOf("--stop-after-failures", "5"));
const cachePath = valueOf("--cache", "/tmp/bark-signals.jsonl");
const mintsPath = valueOf("--mints", "");
const file = "labels.jsonl";

async function rpc(method, params) {
  await acquire(budget);
  const response = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json", "user-agent": "bark-recon/0.1" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(15000) });
  const body = await response.json();
  if (body.error !== undefined) throw new Error(body.error.message);
  const slot = body.result?.context?.slot;
  if (Number.isSafeInteger(slot)) { firstSlot = Math.min(firstSlot ?? slot, slot); lastSlot = Math.max(lastSlot ?? slot, slot); }
  return body.result;
}

const labels = readFileSync(file, "utf8").split(String.fromCharCode(10)).filter((line) => line.trim().length > 0).map((line) => JSON.parse(line));
let decidable = labels.filter((row) => row.verdict === "rug" || row.verdict === "survivor");
if (mintsPath.length > 0) {
  const text = readFileSync(mintsPath, "utf8");
  let wanted = [];
  try {
    const parsed = JSON.parse(text);
    wanted = Array.isArray(parsed) ? parsed.map((entry) => typeof entry === "string" ? entry : entry.mint).filter((mint) => typeof mint === "string") : [];
  } catch {
    wanted = text.split(String.fromCharCode(10)).filter((line) => line.trim().length > 0).map((line) => JSON.parse(line).mint);
  }
  const selection = selectTargets(decidable, wanted);
  decidable = selection.selected;
  process.stdout.write("targets: requested " + selection.requested + ", matched " + selection.selected.length + ", missing " + selection.missing.length + String.fromCharCode(10));
}
const sourceOf = (row) => /(uniform|random)-sample/.test(String(row.verifier)) ? "uniform launchpad sample" : "promoted feeds";

const cache = readSignalCache(existsSync(cachePath) ? readFileSync(cachePath, "utf8") : "");

let fetched = 0;
let consecutiveFailures = 0;
const budget = new RateBudget(maxPerMinute);
for (const row of decidable) {
  if (cache.has(row.mint)) continue;
  if (fetched >= newLimit) break;
  try {
    const mintAccount = await rpc("getAccountInfo", [row.mint, { encoding: "base64", commitment: COMMITMENT }]);
    if (mintAccount === null) { appendFileSync(cachePath, JSON.stringify({ mint: row.mint, missing: true }) + String.fromCharCode(10)); fetched += 1; continue; }
    const mintData = Buffer.from(mintAccount.value.data[0], "base64");
    const supply = mintData.readBigUInt64LE(36);
    const program = mintAccount.value.owner;
    if (!TOKEN_PROGRAMS.includes(program)) { appendFileSync(cachePath, JSON.stringify({ mint: row.mint, missing: true }) + String.fromCharCode(10)); fetched += 1; continue; }
    const listing = await rpc("getProgramAccounts", [program, { encoding: "base64", commitment: COMMITMENT, withContext: true, dataSlice: { offset: 0, length: 72 }, filters: [{ memcmp: { offset: 0, bytes: row.mint } }] }]);
    const accounts = listing.value;
    const byOwner = new Map();
    for (const entry of accounts) {
      const data = Buffer.from(entry.account.data[0], "base64");
      const owner = data.subarray(32, 64).toString("hex");
      byOwner.set(owner, (byOwner.get(owner) ?? 0n) + data.readBigUInt64LE(64));
    }
    const top = [...byOwner.values()].sort((a, b) => (a > b ? -1 : a < b ? 1 : 0)).slice(0, 10).reduce((sum, value) => sum + value, 0n);
    const share = supply === 0n ? 0 : Number((top * 10_000n) / supply) / 10_000;
    // Each cached observation keeps the slots of its two reads, the commitment and the read time.
    const record = { mint: row.mint, supply: supply.toString(), share, owners: byOwner.size,
      slots: { mint: mintAccount.context.slot, holders: listing.context.slot }, commitment: COMMITMENT, observedAt: new Date().toISOString() };
    appendFileSync(cachePath, JSON.stringify(record) + String.fromCharCode(10));
    const observation = signalObservation(record);
    if (observation !== null) cache.set(row.mint, observation);
    consecutiveFailures = 0;
  } catch (error) {
    appendFileSync(cachePath, JSON.stringify({ mint: row.mint, missing: true, error: String(error).slice(0, 80) }) + String.fromCharCode(10));
    consecutiveFailures += 1;
  }
  fetched += 1;
  if (consecutiveFailures >= stopAfterFailures) {
    process.stdout.write("stopping after " + consecutiveFailures + " consecutive failures: the endpoint is refusing, not slow; exit 3" + String.fromCharCode(10));
    process.exitCode = 3;
    break;
  }
  await new Promise((resolve) => setTimeout(resolve, pacingDelayMs({ baseMs: delay, jitterMs: jitter, maxPerMinute })));
}

const usable = decidable.filter((row) => cache.has(row.mint));
process.stdout.write("decidable " + decidable.length + ", cached " + usable.length + ", fetched this run " + fetched + String.fromCharCode(10));
process.stdout.write("read mainnet-beta at " + COMMITMENT + " commitment, slots " + (firstSlot ?? "none") + " to " + (lastSlot ?? "none") + ", " + startedAt + " to " + new Date().toISOString() + String.fromCharCode(10));
const scored = usable.map((row) => ({ source: sourceOf(row), label: row.verdict, share: cache.get(row.mint).share, owners: cache.get(row.mint).owners }));
const decide = (record, rule) => rule === "share" ? (record.share >= 0.3 ? "rug" : "survivor") : rule === "owners" ? (record.owners < 50 ? "rug" : "survivor") : (record.share >= 0.3 || record.owners < 50 ? "rug" : "survivor");
for (const rule of ["share", "owners", "union"]) {
  const rows = scored.map((record) => ({ source: record.source, label: record.label, predicted: decide(record, rule) }));
  process.stdout.write("rule: " + rule + String.fromCharCode(10));
  for (const entry of countsBySource(rows)) {
    const c = entry.confusion;
    process.stdout.write("  " + entry.source.padEnd(24) + String(c.total).padEnd(5) + (c.precision === null ? "n/a" : (c.precision * 100).toFixed(1) + "%").padEnd(10) + (c.recall === null ? "n/a" : (c.recall * 100).toFixed(1) + "%") + String.fromCharCode(10));
  }
  const pooled = confusionCounts(rows);
  process.stdout.write("  pooled".padEnd(26) + String(pooled.total).padEnd(5) + (pooled.precision === null ? "n/a" : (pooled.precision * 100).toFixed(1) + "%").padEnd(10) + (pooled.recall === null ? "n/a" : (pooled.recall * 100).toFixed(1) + "%") + String.fromCharCode(10));
}
