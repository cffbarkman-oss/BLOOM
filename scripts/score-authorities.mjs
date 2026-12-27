#!/usr/bin/env node
/**
 * Score an authority-based detector: flag rug when the mint or freeze authority is still set.
 *
 * Mints are read up to 100 at a time with getMultipleAccounts. A mint the batch does not clearly answer is
 * read again on its own with getAccountInfo, and only that read can skip it. The mint account is 82 bytes of
 * base layout whatever the token program, so the two authority options sit at fixed offsets. Threshold-free,
 * which makes it a different kind of hypothesis from the holder detector.
 *
 * Usage: node scripts/score-authorities.mjs [--file labels.jsonl] [--delay 700] [--limit 0] [--since 0]
 */

import { readFileSync } from "node:fs";
import { confusionCounts, countsBySource } from "../packages/eval/dist/src/scoring.js";
import { readToken2022Mint } from "../packages/solana/dist/src/token2022-extensions.js";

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
const args = process.argv.slice(2);
const valueOf = (flag, fallback) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] ?? fallback : fallback; };
const file = valueOf("--file", "labels.jsonl");
const delay = Number(valueOf("--delay", "700"));
const limit = Number(valueOf("--limit", "0"));
const since = Number(valueOf("--since", "0"));

function noteSlot(slot) {
  if (Number.isSafeInteger(slot)) { firstSlot = Math.min(firstSlot ?? slot, slot); lastSlot = Math.max(lastSlot ?? slot, slot); }
}

const MAX_BATCH_RESPONSE_BYTES = 2 * 1024 * 1024;
async function readBoundedJson(response, maxBytes) {
  if (!response.body) return response.json();
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error("batch response exceeded " + maxBytes + " bytes");
      }
      chunks.push(value);
    }
  } catch (error) {
    try { await reader.cancel(); } catch { /* ignore cancel error */ }
    throw error;
  }
  return JSON.parse(Buffer.concat(chunks, total).toString("utf8"));
}

let nextRequestId = 1;
async function post(method, params, signal, { strict = false } = {}) {
  const requestId = nextRequestId++;
  const response = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json", "user-agent": "bark-recon/0.1" }, body: JSON.stringify({ jsonrpc: "2.0", id: requestId, method, params }), signal });
  if (strict) {
    if (!response.ok) {
      try { await response.body?.cancel(); } catch { /* ignore */ }
      throw new Error("HTTP " + response.status);
    }
    const body = await readBoundedJson(response, MAX_BATCH_RESPONSE_BYTES);
    if (body === null || typeof body !== "object") throw new Error("invalid JSON-RPC response");
    if (body.error !== undefined) throw new Error(body.error.message);
    if (body.jsonrpc !== "2.0" || body.id !== requestId) throw new Error("invalid JSON-RPC envelope");
    return body.result;
  }
  const body = await response.json();
  if (body.error !== undefined) throw new Error(body.error.message);
  return body.result;
}

async function rpc(method, params) {
  const result = await post(method, params);
  noteSlot(result?.context?.slot);
  return result;
}

const pause = () => new Promise((resolve) => setTimeout(resolve, delay));

// The most accounts one getMultipleAccounts call may name.
const BATCH = 100;
// Giving up on a batch loses nothing, because its mints are then read one by one.
const BATCH_TIMEOUT_MS = 15_000;
let batching = true;

/** One read of many mints at one slot, or null when the answer cannot be matched to the mints one to one. */
async function readBatch(mints) {
  try {
    const result = await post("getMultipleAccounts", [mints, { encoding: "base64", commitment: COMMITMENT }], AbortSignal.timeout(BATCH_TIMEOUT_MS), { strict: true });
    const slot = result?.context?.slot;
    if (!Number.isSafeInteger(slot) || slot < 0 || !Array.isArray(result?.value) || result.value.length !== mints.length) return null;
    return { slot, accounts: result.value };
  } catch (error) {
    // A server that hangs on batches is not asked for another one.
    if (error?.name === "TimeoutError") batching = false;
    return null;
  }
}

const SPL_TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
// Cap base64 payload size accepted on the batch fast path (16 KiB covers any mint + extensions without risking OOM/stack overflow).
const MAX_BATCH_BASE64_LEN = 16_384;

/** The mint bytes of one batch entry, or null when the mint needs its own read (absent, malformed or contradictory). */
function batchedMint(account) {
  try {
    if (account === null || typeof account !== "object") return null;
    if (account.executable !== false) return null;
    if (account.owner !== SPL_TOKEN_PROGRAM && account.owner !== TOKEN_2022_PROGRAM) return null;
    const data = account.data;
    if (!Array.isArray(data) || data.length !== 2 || typeof data[0] !== "string" || data[1] !== "base64") return null;
    const payload = data[0];
    if (payload.length === 0 || payload.length > MAX_BATCH_BASE64_LEN || payload.length % 4 !== 0) return null;
    const bytes = Buffer.from(payload, "base64");
    if (bytes.toString("base64") !== payload) return null;
    if (account.space !== undefined && (!Number.isSafeInteger(account.space) || account.space !== bytes.length)) return null;
    if (account.owner === SPL_TOKEN_PROGRAM ? bytes.length !== 82 : bytes.length < 82) return null;
    readToken2022Mint(bytes);
    return bytes;
  } catch {
    return null;
  }
}

const rows = readFileSync(file, "utf8").split(String.fromCharCode(10)).filter((line) => line.trim().length > 0).map((line) => JSON.parse(line));
const decidable = rows.filter((row) => (row.verdict === "rug" || row.verdict === "survivor") && (since === 0 || Number(row.capturedAt ?? 0) >= since));
const sourceOf = (row) => /(uniform|random)-sample/.test(String(row.verifier)) ? "uniform launchpad sample" : "promoted feeds";

const scored = [];
const skipped = [];
const score = (row, data) => {
  const mintAuthority = data.readUInt32LE(0) !== 0;
  const freezeAuthority = data.readUInt32LE(46) !== 0;
  scored.push({ source: sourceOf(row), label: row.verdict, predicted: mintAuthority || freezeAuthority ? "rug" : "survivor" });
};
const picked = limit > 0 ? decidable.slice(0, limit) : decidable;
let batch = null;
for (const [index, row] of picked.entries()) {
  if (index % BATCH === 0) {
    const mints = picked.slice(index, index + BATCH).map((entry) => entry.mint);
    batch = null;
    if (batching && mints.length > 1) { batch = await readBatch(mints); await pause(); }
  }
  const batched = batch === null ? null : batchedMint(batch.accounts[index % BATCH]);
  if (batched !== null) {
    try {
      noteSlot(batch.slot);
      score(row, batched);
    } catch (error) {
      skipped.push([row.mint, error instanceof Error ? error.message.slice(0, 60) : String(error)]);
    }
    continue;
  }
  try {
    const account = await rpc("getAccountInfo", [row.mint, { encoding: "base64", commitment: COMMITMENT }]);
    if (account === null) { skipped.push([row.mint, "no mint account"]); continue; }
    score(row, Buffer.from(account.value.data[0], "base64"));
  } catch (error) {
    skipped.push([row.mint, error instanceof Error ? error.message.slice(0, 60) : String(error)]);
  }
  await pause();
}

process.stdout.write("scored " + scored.length + " of " + decidable.length + "; skipped " + skipped.length + String.fromCharCode(10));
process.stdout.write("read mainnet-beta at " + COMMITMENT + " commitment, slots " + (firstSlot ?? "none") + " to " + (lastSlot ?? "none") + ", " + startedAt + " to " + new Date().toISOString() + String.fromCharCode(10));
for (const entry of skipped.slice(0, 4)) process.stdout.write("  skip " + entry[0].slice(0, 8) + "... " + entry[1] + String.fromCharCode(10));
process.stdout.write("detector: mint or freeze authority still set" + String.fromCharCode(10));
process.stdout.write("source".padEnd(26) + "n     precision  recall" + String.fromCharCode(10));
for (const entry of countsBySource(scored)) {
  const c = entry.confusion;
  process.stdout.write(entry.source.padEnd(26) + String(c.total).padEnd(6) + (c.precision === null ? "n/a" : (c.precision * 100).toFixed(1) + "%").padEnd(11) + (c.recall === null ? "n/a" : (c.recall * 100).toFixed(1) + "%") + String.fromCharCode(10));
}
const pooled = confusionCounts(scored);
process.stdout.write("pooled".padEnd(26) + String(pooled.total).padEnd(6) + (pooled.precision === null ? "n/a" : (pooled.precision * 100).toFixed(1) + "%").padEnd(11) + (pooled.recall === null ? "n/a" : (pooled.recall * 100).toFixed(1) + "%") + String.fromCharCode(10));
