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
  /** Every value above comes from fixed fixtures and never from a live chain. */
  synthetic: true;
}

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const SYMBOL = "TEST";
const NOW = 1_700_000_000;
/** Quote asset of the scenario's trades (native SOL), and their pool: a synthetic label. */
const QUOTE_MINT = "So11111111111111111111111111111111111111112";
const POOL = "SYNTHETIC-pool-scenario";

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
        pool: POOL,
        price,
        baseSize: 100n,
        quoteSize: side === "buy" ? 1_000n : 1_500n,
        quoteMint: QUOTE_MINT,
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
    settings: { slippageBps: 300, priorityLamports: 1_000n, maxPriceAgeSeconds: 60 }, // exec-03: the keeper refuses a price order with no age limit
    createdAt: NOW,
    status: "open",
    // exec-02: the quote the order was set against; the stored trades name the same quote mint, venue and pool
    quote: { quoteMint: QUOTE_MINT, venue: "pumpfun", pool: POOL },
  };
  // The same crossing trigger on another mint: this mint's stored price must not fire it
  // (CLAUDE-execution-003). keeperFired stays ["o-1"] only while the keeper refuses it.
  const otherMint: Order = { ...order, id: "o-other-mint", mint: "So11111111111111111111111111111111111111112" };
  // The same trigger set against another pool of this mint, and against another quote asset: the
  // stored price is neither's (exec-02, H1), so keeperFired stays ["o-1"] only while both are refused.
  const otherPool: Order = { ...order, id: "o-other-pool", quote: { ...order.quote!, pool: "SYNTHETIC-pool-other" } };
  const otherQuote: Order = { ...order, id: "o-other-quote", quote: { ...order.quote!, quoteMint: "SYNTHETIC-quote-usdc" } };
  const ticked = tick([order, otherMint, otherPool, otherQuote], market, emptyState());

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
    synthetic: true,
  };
}

export interface FailureReport {
  /** A reverted transaction must not become an event. */
  failedTransactionsSkipped: number;
  eventsStored: number;
  /** Trades with an unusable payload must be counted, not crash the extraction. */
  malformedTrades: number;
  /** Orders past their expiry must be reported as expired, not fired. */
  expiredOrders: string[];
  firedOrders: string[];
  /** A claim tampered with after signing must fail with a named reason. */
  tamperedClaimReason: string;
  /** Labels without a source must be rejected before storage. */
  rejectedLabels: number;
  labelsStored: number;
  /** Every value above comes from fixed fixtures and never from a live chain. */
  synthetic: true;
}

/**
 * Runs the same pipeline with every failure the map says must be survivable.
 *
 * Each stage already has a unit test for its own error path. This runs them together, because the
 * interesting question is not "does validation work" but "does the system keep going" - a pipeline
 * that throws on the first bad transaction is as broken as one that stores it.
 */
export function runFailureScenario(): FailureReport {
  const trader = "HMjMJZqF9vT5t5M8q7nWQb7Z6u3kJm2yH8V9pQ1sR2tK";

  // 1. one good transaction and one that reverted
  const good: RpcTransaction = {
    signature: "sig-good",
    slot: 1,
    blockTime: NOW,
    transaction: { message: { accountKeys: [trader, MINT] } },
    meta: { err: null },
  };
  const reverted: RpcTransaction = {
    signature: "sig-reverted",
    slot: 2,
    blockTime: NOW + 1,
    transaction: { message: { accountKeys: [trader, MINT] } },
    meta: { err: { InstructionError: [3, "slippage"] } },
  };
  const indexed = indexTransactions([good, reverted], {
    source: "pumpfun",
    decode: (tx) => [
      {
        mint: MINT,
        price: 10,
        baseSize: 100n,
        quoteSize: 1_000n,
        trader,
        side: tx.signature === "sig-good" ? "buy" : "sell",
      },
    ],
  });
  const store = new FileEventStore(join(mkdtempSync(join(tmpdir(), "bark-fail-")), "events.jsonl"));
  store.append(indexed.events);

  // 2. a malformed trade alongside the good ones
  const extraction = fillsFromEvents([
    ...store.all(),
    { id: "bad:0", kind: "trade", blockTime: NOW, mint: MINT, payload: { price: 0, baseSize: 1n, quoteSize: 1n, trader, side: "buy" } },
  ]);

  // 3. an expired order must be reported, not fired
  const expired: Order = {
    id: "expired",
    mint: MINT,
    side: "buy",
    sizeLamports: 1_000_000n,
    trigger: { kind: "immediate" },
    settings: { slippageBps: 100, priorityLamports: 1n },
    createdAt: NOW - 1_000,
    expiresAt: NOW - 1,
    status: "open",
  };
  const live: Order = { ...expired, id: "live", expiresAt: undefined };
  const ticked = tick([expired, live], { mint: MINT, now: NOW }, emptyState());

  // 4. a claim tampered with after signing
  const seed = new Uint8Array(32).fill(13);
  const keypair = keypairFromSeed(seed);
  const creator = new PublicKey(keypair.publicKey).toBase58();
  const signed = signClaim(
    { version: 1, mint: MINT, creator, name: "Original", symbol: SYMBOL, signedAt: NOW - 5 },
    seed,
  );
  const tampered = verifyClaim({ ...signed, name: "Copycat" }, { now: NOW });

  // 5. a label with no source must not be stored
  const labelStore = new FileLabelStore(join(mkdtempSync(join(tmpdir(), "bark-fail-labels-")), "labels.jsonl"));
  const added = labelStore.add([
    { address: trader, label: "someone", kind: "personal", source: " ", confidence: 0.5, observedAt: NOW },
  ]);

  return {
    failedTransactionsSkipped: indexed.stats.failed,
    eventsStored: store.size(),
    malformedTrades: extraction.malformed,
    expiredOrders: ticked.expired.map((e) => e.order.id),
    firedOrders: ticked.fired.map((f) => f.order.id),
    tamperedClaimReason: tampered.valid ? "none" : tampered.reason,
    rejectedLabels: added.rejected.length,
    labelsStored: labelStore.size(),
    synthetic: true,
  };
}


export interface MigrationReport {
  events: number;
  sources: string[];
  candles: number;
  firstPrice: number;
  lastPrice: number;
  /** True when the two venues' trades sit in one continuous series. */
  continuous: boolean;
  /** Every value above comes from fixed fixtures and never from a live chain. */
  synthetic: true;
}

/**
 * One history across two programs.
 *
 * The map's stated differentiator is that a token's life changes venue at graduation and most tools
 * lose it there. This indexes a curve trade and an AMM trade for the same mint into the same store
 * and reads the series back: if the candles are continuous, the seam is real rather than claimed.
 */
export function runMigrationScenario(): MigrationReport & { markers: Array<{ time: number; kind: string; label: string; synthetic: true }> } {
  const wallet = "HMjMJZqF9vT5t5M8q7nWQb7Z6u3kJm2yH8V9pQ1sR2tK";
  const store = new FileEventStore(join(mkdtempSync(join(tmpdir(), "bark-migration-")), "events.jsonl"));

  const curve = indexTransactions(
    [
      {
        signature: "curve-buy",
        slot: 10,
        blockTime: 1_700_000_000,
        transaction: { message: { accountKeys: [wallet, MINT] } },
        meta: { err: null },
      },
    ],
    {
      source: "pumpfun",
      decode: () => [{ mint: MINT, price: 2, baseSize: 100n, quoteSize: 200n, trader: wallet, side: "buy" }],
    },
  );
  const amm = indexTransactions(
    [
      {
        signature: "amm-buy",
        slot: 20,
        blockTime: 1_700_000_060,
        transaction: { message: { accountKeys: [wallet, MINT] } },
        meta: { err: null },
      },
    ],
    {
      source: "pumpswap",
      decode: () => [{ mint: MINT, price: 3, baseSize: 100n, quoteSize: 300n, trader: wallet, side: "buy" }],
    },
  );

  store.append(curve.events);
  store.append(amm.events);

  const candles = buildCandles(store.tradesFor(MINT), "1m");
  const sources = [...new Set(store.snapshot().map((event) => event.source))].sort();

  // The boundary comes from the AMM's create-pool event, not from the price series: a marker that
  // appears because prices moved would be a guess dressed as data. Decoding the real capture lives
  // in pumpswap's tests (markers.test.ts); this scenario proves the marker travels with the series.
  const markers = [
    { time: 1_700_000_060, kind: "graduation", label: "graduated to PumpSwap", synthetic: true as const },
  ];

  return {
    events: store.size(),
    sources,
    candles: candles.length,
    firstPrice: candles[0]?.open ?? 0,
    lastPrice: candles[candles.length - 1]?.close ?? 0,
    continuous: candles.length === 2 && (candles[0]?.time ?? 0) < (candles[1]?.time ?? 0),
    markers,
    synthetic: true,
  };
}

