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
import { createLogger, currentRequestId, newRequestId, observabilityMetrics, withRequestId,
  type Logger, type ObservabilityMetrics } from "@bark/telemetry";
import { assertPageSubject, composeTokenPage, type PageSubject, type TokenPage } from "@bark/tokenpage";
import type {
  Concentration,
  CostSummary,
  FlowSummary,
  LaunchState,
  RiskFactor,
  PageIdentity,
} from "@bark/tokenpage";
import type { DecodeFailure, FetchGap, FileEventStore, HistoryGap } from "./store.js";

/** One row names at most this many transactions, which bounds the files that it is kept in. */
const MAX_NAMED_ROWS = 100;

/** A fetcher can attach evidence even when no transactions were available for delivery. */
export interface FetchHistoryGap {
  signature?: string;
  /** Instead of `signature`: all rows of this slot that the gap stands for. Without either, the store gives no positions to this slot. */
  signatures?: readonly string[];
  slot: number | null;
  reason: "fetch-unavailable" | "fetch-expired";
  attempts?: number;
}

export type HistoryBatch = RpcTransaction[] & {
  readonly historyGaps?: readonly FetchHistoryGap[];
  readonly incompleteGaps?: readonly FetchHistoryGap[];
  /** By slot, the one list that the transaction positions come from. The store compares it with what it has of the slot. */
  readonly positionLists?: ReadonlyMap<number, ReadonlyMap<string, number>>;
  /** Transactions that the fetcher listed and has not read yet. Replaces what an earlier batch said. */
  readonly waitingGaps?: readonly FetchHistoryGap[];
  /** Slots where the fetcher was shown a row that it does not deliver, without a gap that names it. The store gives no positions there once it was opened again. */
  readonly forgottenSlots?: ReadonlyArray<{ readonly from: number; readonly to: number }>;
  /**
   * What the fetcher learned after this batch, asked for once polling has stopped: losses, and the rows that wait now.
   * The error of a poll can carry it too. For a poll that the stop itself cut off, it names the rows that were listed.
   */
  readonly outstanding?: () => Promise<Pick<HistoryBatch, "historyGaps" | "waitingGaps" | "forgottenSlots">>;
};

export function unknownFetchGap(source: EventSource): HistoryGap {
  return { source, slot: null, reason: "fetch-unavailable" };
}

/** Only identity and stable reason codes may be persisted, never provider exception text. */
export function fetchEvidence(value: unknown, source: EventSource, field: "historyGaps" | "waitingGaps" = "historyGaps"): FetchGap[] {
  if (typeof value !== "object" || value === null) return [];
  const record = value as Record<string, unknown>;
  const forgotten = field === "historyGaps" ? forgottenSlots(record.forgottenSlots, source) : [];
  let evidence = record[field];
  if (field === "historyGaps" && record.incompleteGaps !== undefined) {
    const incomplete = record.incompleteGaps;
    if (!Array.isArray(incomplete)) return [unknownFetchGap(source), ...forgotten];
    if (evidence === undefined) evidence = incomplete;
    else if (Array.isArray(evidence)) evidence = [...evidence, ...incomplete];
  }
  if (evidence === undefined) return forgotten;
  if (!Array.isArray(evidence)) return [unknownFetchGap(source), ...forgotten];
  return evidence.map((row: unknown): FetchGap => {
    if (typeof row !== "object" || row === null) return unknownFetchGap(source);
    const gap = row as Partial<FetchHistoryGap>;
    if ((gap.reason !== "fetch-unavailable" && gap.reason !== "fetch-expired") ||
      (gap.signature !== undefined && (typeof gap.signature !== "string" || gap.signature.length === 0)) ||
      (gap.slot !== null && (typeof gap.slot !== "number" || !Number.isSafeInteger(gap.slot) || gap.slot < 0)) ||
      (gap.attempts !== undefined && (!Number.isSafeInteger(gap.attempts) || gap.attempts < 0))) {
      return unknownFetchGap(source);
    }
    // Unusable names are no reason to drop the gap itself. It then counts as one that cannot name its rows.
    const names = gap.slot !== null && Array.isArray(gap.signatures) && gap.signatures.length <= MAX_NAMED_ROWS
      && gap.signatures.every((name: unknown) => typeof name === "string" && name.length > 0) ? [...gap.signatures] : undefined;
    return {
      source,
      ...(gap.signature === undefined ? {} : { signature: gap.signature }),
      ...(names === undefined || gap.signature !== undefined ? {} : { signatures: names }),
      slot: gap.slot,
      reason: gap.reason,
      ...(gap.attempts === undefined ? {} : { attempts: gap.attempts }),
    };
  }).concat(forgotten);
}

/** One row per range. The store keeps them apart from gaps. */
function forgottenSlots(ranges: unknown, source: EventSource): FetchGap[] {
  if (ranges === undefined) return [];
  if (!Array.isArray(ranges)) return [unknownFetchGap(source)];
  const isSlot = (slot: unknown): slot is number => typeof slot === "number" && Number.isSafeInteger(slot) && slot >= 0;
  return ranges.map((range: unknown): FetchGap => {
    const { from, to } = (typeof range === "object" && range !== null ? range : {}) as { from?: unknown; to?: unknown };
    return isSlot(from) && isSlot(to) && from <= to ? { source, from, slot: to, reason: "fetch-expired" } : unknownFetchGap(source);
  });
}

export interface RunResult {
  stats: IndexStats & { stored: number; duplicates: number };
}

export interface RunOptions {
  /** Total decoder attempts per transaction before quarantine. Defaults to two. */
  maxDecodeAttempts?: number;
  /** Optional isolated observers; by default all local operations share the process registry. */
  logger?: Logger;
  metrics?: ObservabilityMetrics;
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
  // Preparation has its own trace when it is not already inside a host request. Reusing
  // this id in the detached write closure also correlates later scheduler write retries.
  const requestId = currentRequestId() ?? newRequestId();
  const logger = options.logger ?? createLogger("runner");
  const metrics = options.metrics ?? observabilityMetrics;
  const log = (level: "info" | "warn" | "error", event: string, fields: Record<string, unknown>) => {
    try { void Promise.resolve(logger.log(level, event, { venue: source, ...fields })).catch(() => {}); } catch {}
  };
  const stage = (name: string, count: number, event = "pipeline.stage", level: "info" | "warn" | "error" = "info") => {
    try { void Promise.resolve(metrics.pipeline(name, count, source)).catch(() => {}); } catch {}
    log(level, event, { stage: name, count });
  };
  const failed = () => stage("legacy-failed", 1, "pipeline.failure", "error");
  return withRequestId(requestId, () => {
    log("info", "pipeline.start", { stage: "legacy-source", count: transactions.length });
    stage("legacy-source", transactions.length);
    const failures: DecodeFailure[] = [];
    try {
      const fetchGaps = fetchEvidence(transactions, source);
      const partial = new Map<string, RpcTransaction>();
      const { events, stats } = indexTransactions(transactions, {
        source,
        decode(tx) {
          // Retry an ambiguous decoder exception at the transaction boundary. Never let an
          // unsupported record hold up the rest of the batch indefinitely.
          for (let attempt = 0; attempt < attempts; attempt += 1) {
            try {
              const outcome = decode(tx);
              const lost = outcome === null || Array.isArray(outcome) ? [] : [outcome.unreadable, outcome.unpriceable];
              if (tx.meta?.err === null && (Array.isArray(tx.meta.logMessages) && tx.meta.logMessages.includes("Log truncated")
                  || lost.some((count) => Number.isFinite(count) && count! > 0))) {
                partial.set(tx.signature, tx);
              }
              return outcome;
            } catch {
              // Preserve only refetchable identity and a stable reason, not arbitrary exception text.
            }
          }
          failures.push({ source, signature: tx.signature, slot: tx.slot, reason: "decode-error", attempts });
          return { trades: [], reason: "decode-error" };
        },
      });
      // Keep the trades that were readable, and persist a gap for those that were not.
      for (const tx of partial.values()) {
        fetchGaps.push({ source, signature: tx.signature, slot: tx.slot, reason: "fetch-expired" });
      }
      stage("legacy-decoded", stats.indexed);
      stage("legacy-deduplicated", stats.deduped);
      if (failures.length > 0) stage("legacy-quarantined", failures.length, "pipeline.quarantine", "warn");
      else stage("legacy-quarantined", 0);
      let failuresRecorded = false;
      let fetchGapsRecorded = false;
      return () => withRequestId(requestId, () => {
        try {
          // Do not acknowledge the fetched batch until both the gap evidence and events are written.
          if (!fetchGapsRecorded) {
            if (fetchGaps.length > 0) store.recordHistoryGaps(fetchGaps, true);
            fetchGapsRecorded = true;
          }
          if (!failuresRecorded) {
            store.recordDecodeFailures(failures);
            failuresRecorded = true;
          }
          const appended = store.append(events, transactions.positionLists ?? new Map());
          stage("legacy-persisted", appended.added);
          log("info", "pipeline.end", { stage: "legacy-persisted", count: appended.added });
          return { stats: { ...stats, stored: appended.added, duplicates: appended.duplicates } };
        } catch (error) {
          failed();
          throw error;
        }
      });
    } catch (error) {
      failed();
      throw error;
    }
  });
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
  identity: PageIdentity;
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
  // The legacy FileEventStore is a Solana-only stream, indexed by exact mint.
  const tradeSubject: PageSubject = { mint, chain: "solana" };
  assertPageSubject(tradeSubject, inputs.identity);
  const { subject, trades } = store.pageTradeSeries(mint);
  assertPageSubject(subject, inputs.identity);
  const candles: Candle[] = buildCandles(trades, inputs.interval ?? "1m");
  return composeStoredPage(inputs, subject, candles, now);
}

/** HTTP page composition takes only a bounded set of whole, preaggregated candles. */
export function pageFromHistory(
  store: FileEventStore,
  mint: string,
  inputs: PageInputs,
  now: number,
  limit: number,
  position?: string,
): { page: TokenPage; nextPosition?: string; stale?: true } {
  const subject: PageSubject = { mint, chain: "solana" };
  assertPageSubject(subject, inputs.identity);
  const { items, nextPosition, stale } = store.candleHistoryPage(mint, inputs.interval ?? "1m", limit, position, true);
  return {
    page: composeStoredPage(inputs, subject, items, now),
    ...(nextPosition === undefined ? {} : { nextPosition }),
    ...(stale ? { stale } : {}),
  };
}

function composeStoredPage(inputs: PageInputs, subject: PageSubject, candles: Candle[], now: number): TokenPage {
  return composeTokenPage({
    identity: inputs.identity,
    tradeSubject: subject,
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
