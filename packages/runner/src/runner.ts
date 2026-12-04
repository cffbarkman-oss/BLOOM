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
import type { DecodeFailure, FileEventStore, HistoryGap } from "./store.js";

/** A fetcher can attach evidence even when no transactions were available for delivery. */
export interface FetchHistoryGap {
  signature?: string;
  slot: number | null;
  reason: "fetch-unavailable" | "fetch-expired";
  attempts?: number;
}

export type HistoryBatch = RpcTransaction[] & {
  readonly historyGaps?: readonly FetchHistoryGap[];
};

export function unknownFetchGap(source: EventSource): HistoryGap {
  return { source, slot: null, reason: "fetch-unavailable" };
}

/** Only identity and stable reason codes may be persisted, never provider exception text. */
export function fetchEvidence(value: unknown, source: EventSource): HistoryGap[] {
  if (typeof value !== "object" || value === null) return [];
  const evidence = (value as { historyGaps?: unknown }).historyGaps;
  if (evidence === undefined) return [];
  if (!Array.isArray(evidence)) return [unknownFetchGap(source)];
  return evidence.map((row: unknown): HistoryGap => {
    if (typeof row !== "object" || row === null) return unknownFetchGap(source);
    const gap = row as Partial<FetchHistoryGap>;
    if ((gap.reason !== "fetch-unavailable" && gap.reason !== "fetch-expired") ||
      (gap.signature !== undefined && (typeof gap.signature !== "string" || gap.signature.length === 0)) ||
      (gap.slot !== null && (typeof gap.slot !== "number" || !Number.isSafeInteger(gap.slot) || gap.slot < 0)) ||
      (gap.attempts !== undefined && (!Number.isSafeInteger(gap.attempts) || gap.attempts < 0))) {
      return unknownFetchGap(source);
    }
    return {
      source,
      ...(gap.signature === undefined ? {} : { signature: gap.signature }),
      slot: gap.slot,
      reason: gap.reason,
      ...(gap.attempts === undefined ? {} : { attempts: gap.attempts }),
    };
  });
}

export interface RunResult {
  stats: IndexStats & { stored: number; duplicates: number };
}

export interface RunOptions {
  /** Total decoder attempts per transaction before quarantine. Defaults to two. */
  maxDecodeAttempts?: number;
}

export function decodeAttemptLimit(options: RunOptions): number {
  const attempts = options.maxDecodeAttempts ?? 2;
  // Preparation is synchronous: never accept a practically unbounded retry loop.
  if (!Number.isSafeInteger(attempts) || attempts < 1 || attempts > 10) {
    throw new RangeError("maxDecodeAttempts must be an integer between 1 and 10");
  }
  return attempts;
}

/** Prepare a batch once, then retry its writes without re-running the decoder. */
export function prepareRun(
  store: FileEventStore,
  transactions: HistoryBatch,
  source: EventSource,
  decode: TradeDecoder,
  options: RunOptions = {},
): () => RunResult {
  const attempts = decodeAttemptLimit(options);
  const fetchGaps = fetchEvidence(transactions, source);
  const failures: DecodeFailure[] = [];
  const { events, stats } = indexTransactions(transactions, {
    source,
    decode(tx) {
      // Retry an ambiguous decoder exception at the transaction boundary. Never let an
      // unsupported record hold up the rest of the batch indefinitely.
      for (let attempt = 0; attempt < attempts; attempt += 1) {
        try {
          return decode(tx);
        } catch {
          // Preserve only refetchable identity and a stable reason, not arbitrary exception text.
        }
      }
      failures.push({ source, signature: tx.signature, slot: tx.slot, reason: "decode-error", attempts });
      return { trades: [], reason: "decode-error" };
    },
  });
  let failuresRecorded = false;
  let fetchGapsRecorded = false;
  return () => {
    // Do not acknowledge the fetched batch until both the gap evidence and events are written.
    if (!fetchGapsRecorded) {
      if (fetchGaps.length > 0) store.recordHistoryGaps(fetchGaps);
      fetchGapsRecorded = true;
    }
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
  transactions: HistoryBatch,
  source: EventSource,
  decode: TradeDecoder,
  options: RunOptions = {},
): RunResult {
  return prepareRun(store, transactions, source, decode, options)();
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
