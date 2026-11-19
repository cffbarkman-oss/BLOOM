/**
 * One scenario, every path.
 *
 * Each package has its own tests; what none of them prove is that the outputs actually feed the
 * next stage. This runs the whole chain on shared fixtures - a launch, a buy, a sell, a label, a
 * claim, a keeper decision and a page - so a change that breaks a seam fails here rather than in a
 * screenshot.
 *
 * It is deliberately a single in-process function: no network, no database, no clock. If this file
 * needs infrastructure to run, the seams were designed wrong.
 */

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildCandles } from "@bark/chart";
import { indexTransactions, type RpcTransaction } from "@bark/indexer";
import { FileEventStore } from "@bark/runner";
import { marketFromStore } from "@bark/runner";
import { pageFromStore } from "@bark/runner";
import { fillsFromEvents } from "@bark/pnl";
import { computePosition } from "@bark/pnl";
import { FileLabelStore } from "@bark/labels";
import { labelsFromLaunches } from "@bark/labels";
import { signClaim, verifyClaim } from "@bark/authenticity";
import { keypairFromSeed } from "@bark/txbuilder";
import { PublicKey } from "@bark/solana";
import { emptyState, tick } from "@bark/orders";
import type { Order } from "@bark/orders";

export interface ScenarioReport {
  events: number;
  candles: number;
  fills: number;
  realizedPnl: bigint;
  label: string;
  claimValid: boolean;
  keeperFired: string[];
  pagePhase: string;
}

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const SYMBOL = "TEST";
const NOW = 1_700_000_000;

function transaction(
  signature: string,
  slot: number,
  side: "buy" | "sell",
  price: number,
  trader: string,
): RpcTransaction {
  return {
    signature,
    slot,
    blockTime: NOW + slot,
    transaction: { message: { accountKeys: [trader, MINT] } },
    meta: { err: null },
  };
}

/**
 * Runs the scenario and returns what each stage produced.
 *
 * The trader's keypair is generated from a fixed seed so the claim in stage five can be signed by
 * the same wallet that traded in stage two - which is the point of running them together.
 */
export function runScenario(): ScenarioReport {
  const seed = new Uint8Array(32).fill(11);
  const keypair = keypairFromSeed(seed);
  // the trader address must be the keypair's own, or stage six cannot claim what stage two traded
  const trader = new PublicKey(keypair.publicKey).toBase58();

  // 1. index two trades from the same wallet
  const decoded = (tx: RpcTransaction) => {
    const side = tx.signature.includes("sell") ? "sell" : "buy";
    const price = side === "buy" ? 10 : 15;
    return [
      {
        mint: MINT,
        price,
        baseSize: 100n,
        quoteSize: side === "buy" ? 1_000n : 1_500n,
        trader,
        side: side as "buy" | "sell",
      },
    ];
  };
  const indexed = indexTransactions(
    [transaction("sig-buy", 1, "buy", 10, trader), transaction("sig-sell", 2, "sell", 15, trader)],
    { source: "pumpfun", decode: decoded },
  );

  // 2. persist, then read back through the store
  const store = new FileEventStore(join(mkdtempSync(join(tmpdir(), "bark-scenario-")), "events.jsonl"));
  store.append(indexed.events);

  // 3. chart from the same events
  const trades = store.tradesFor(MINT);
  const candles = buildCandles(trades, "1m");

  // 4. fills from the same events, then a position
  const extracted = fillsFromEvents(store.all());
  const position = computePosition(extracted.fills, trader, MINT);

  // 5. a creator label, stored and resolved
  const labelStore = new FileLabelStore(join(mkdtempSync(join(tmpdir(), "bark-labels-")), "labels.jsonl"));
  labelStore.add(labelsFromLaunches([{ mint: MINT, symbol: SYMBOL, creator: trader, observedAt: NOW }]), NOW);
  const resolution = labelStore.resolveFor(trader, NOW);

  // 6. a claim signed by the same wallet that traded
  const claim = signClaim(
    { version: 1, mint: MINT, creator: trader, name: "Test", symbol: SYMBOL, signedAt: NOW - 10 },
    seed,
  );
  const verified = verifyClaim(claim, { now: NOW, expectedCreator: trader });

  // 7. a keeper decision from the stored market
  const market = marketFromStore(store, MINT, NOW + 10);
  const order: Order = {
    id: "o-1",
    mint: MINT,
    side: "buy",
    sizeLamports: 1_000_000n,
    trigger: { kind: "price", op: "below", price: 20 },
    settings: { slippageBps: 300, priorityLamports: 1_000n },
    createdAt: NOW,
    status: "open",
  };
  const ticked = tick([order], market, emptyState());

  // 8. a page from the same store
  const page = pageFromStore(
    store,
    MINT,
    {
      identity: { mint: MINT, symbol: SYMBOL, name: "Test", decimals: 5 },
      cost: { platformFeeBps: 95, priorityLamports: 1_000n, rentLamports: 2_000n, totalLamports: 3_000n },
      risks: [],
      concentration: { holders: 1, top10Bps: 0, hhi: 0 },
      flow: { lateBuyerNetLamports: 0n, earlyBuyerNetLamports: 0n, topClusterVolumeBps: 0 },
      launch: { targetLamports: 85_000_000_000n, raisedLamports: 1n, reservedReleasedBps: 0 },
      authenticity: { verified: verified.valid, warnings: [] },
    },
    NOW + 20,
  );

  return {
    events: store.size(),
    candles: candles.length,
    fills: extracted.fills.length,
    realizedPnl: position.realizedPnl,
    label: resolution.best?.label ?? "unlabelled",
    claimValid: verified.valid,
    keeperFired: ticked.fired.map((f) => f.order.id),
    pagePhase: page.phase,
  };
}
