/**
 * The runner: index a batch, store it, and build a page from what is stored.
 *
 * This is the smallest thing that can be called a system: events go in, a page comes out, and the
 * only durable state is a file. It exists to answer one question - does the chain of contracts
 * actually produce a product when connected? - before any infrastructure is bought.
 */

import { buildCandles } from "@bark/chart";
import type { Candle, Marker } from "@bark/chart";
import { indexTransactions, type IndexStats, type RpcTransaction, type TradeDecoder } from "@bark/indexer";
import type { EventSource } from "@bark/stream";
import { composeTokenPage, type TokenPage } from "@bark/tokenpage";
import type {
  Concentration,
  CostSummary,
  FlowSummary,
  LaunchState,
  RiskFactor,
  TokenIdentity,
} from "@bark/tokenpage";
import type { DecodeFailure, FileEventStore } from "./store.js";

export interface RunResult {
  stats: IndexStats & { stored: number; duplicates: number };
}

/** Prepare a batch once, then retry its writes without re-running the decoder. */
export function prepareRun(
  store: FileEventStore,
  transactions: RpcTransaction[],
  source: EventSource,
  decode: TradeDecoder,
): () => RunResult {
  const failures: DecodeFailure[] = [];
  const { events, stats } = indexTransactions(transactions, {
    source,
    decode(tx) {
      // Retry an ambiguous decoder exception once, at the transaction boundary. Never let an
      // unsupported record hold up the rest of the batch indefinitely.
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          return decode(tx);
        } catch {
          // Preserve only refetchable identity and a stable reason, not arbitrary exception text.
        }
      }
      failures.push({ source, signature: tx.signature, slot: tx.slot, reason: "decode-error", attempts: 2 });
      return { trades: [], reason: "decode-error" };
    },
  });
  let failuresRecorded = false;
  return () => {
    // Do not acknowledge the fetched batch until both the gap evidence and events are written.
    if (!failuresRecorded) {
      store.recordDecodeFailures(failures);
      failuresRecorded = true;
    }
    const appended = store.append(events);
    return { stats: { ...stats, stored: appended.added, duplicates: appended.duplicates } };
  };
}

/** Indexes one batch and persists it. Re-running the same batch is safe for trade records. */
export function runOnce(
  store: FileEventStore,
  transactions: RpcTransaction[],
  source: EventSource,
  decode: TradeDecoder,
): RunResult {
  return prepareRun(store, transactions, source, decode)();
}

export interface PageInputs {
  identity: TokenIdentity;
  cost: CostSummary;
  risks: RiskFactor[];
  concentration: Concentration;
  flow: FlowSummary;
  launch: LaunchState;
  authenticity: { verified: boolean; warnings: string[] };
  markers?: Marker[];
  interval?: "1m" | "5m" | "15m" | "1h" | "4h" | "1d";
}

/**
 * Builds a token page from stored trades.
 *
 * Everything that is not derivable from events is passed in, so the page cannot silently invent a
 * cost, a risk or a launch state that nothing measured.
 */
export function pageFromStore(
  store: FileEventStore,
  mint: string,
  inputs: PageInputs,
  now: number,
): TokenPage {
  const trades = store.tradesFor(mint);
  const candles: Candle[] = buildCandles(trades, inputs.interval ?? "1m");
  return composeTokenPage({
    identity: inputs.identity,
    candles,
    markers: inputs.markers ?? [],
    cost: inputs.cost,
    risks: inputs.risks,
    concentration: inputs.concentration,
    flow: inputs.flow,
    launch: inputs.launch,
    authenticity: inputs.authenticity,
    now,
  });
}
