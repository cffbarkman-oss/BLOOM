#!/usr/bin/env node
/**
 * Runner demo.
 *
 * Proves the loop end to end without a database, a queue or a server: transactions go in, events
 * land in a file, and a token page comes back out. Replays the batch twice to show idempotency.
 *
 * Usage: node scripts/runner-demo.mjs
 */

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileEventStore } from "../packages/runner/dist/src/store.js";
import { pageFromStore, runOnce } from "../packages/runner/dist/src/runner.js";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const store = new FileEventStore(join(mkdtempSync(join(tmpdir(), "bark-demo-")), "events.jsonl"));

const transactions = [1, 2, 3].map((n) => ({
  signature: "demo-sig-" + n,
  slot: 1000 + n,
  blockTime: 1_700_000_000 + n * 30,
  transaction: { message: { accountKeys: ["A", "B"] } },
  meta: { err: null },
}));

const decode = () => [{ mint: MINT, price: 1.5, baseSize: 10n, quoteSize: 15n }];

const first = runOnce(store, transactions, "pumpfun", decode);
const second = runOnce(store, transactions, "pumpfun", decode);

const page = pageFromStore(
  store,
  MINT,
  {
    identity: { mint: MINT, symbol: "BONK", name: "Bonk", decimals: 5 },
    cost: { platformFeeBps: 95, priorityLamports: 1_000n, rentLamports: 2_000n, totalLamports: 3_000n },
    risks: [{ id: "mint-authority", severity: "medium", sentence: "mint authority is live" }],
    concentration: { holders: 1_020_153, top10Bps: 4_100, hhi: 0.08 },
    flow: { lateBuyerNetLamports: -5_000n, earlyBuyerNetLamports: 12_000n, topClusterVolumeBps: 1_800 },
    launch: { targetLamports: 85_000_000_000n, raisedLamports: 40_000_000_000n, reservedReleasedBps: 0 },
    authenticity: { verified: false, warnings: ["creator claim not signed"] },
  },
  1_700_001_000,
);

console.log("runner demo");
console.log("");
console.log("  first pass : stored " + first.stats.stored + ", duplicates " + first.stats.duplicates);
console.log("  replay     : stored " + second.stats.stored + ", duplicates " + second.stats.duplicates);
console.log("  store size : " + store.size() + " events");
console.log("  trades     : " + store.tradesFor(MINT).length);
console.log("  page       : phase=" + page.phase + ", candles=" + page.candles.length + ", risks=" + page.risks.length);
console.log("  highest    : " + (page.highestRisk?.id ?? "none"));
console.log("");
console.log("no database, no queue, no server - and a page comes out");
