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
  readonly incompleteGaps?: readonly FetchHistoryGap[];
  /** Transactions that the fetcher listed and has not read yet. Replaces what an earlier batch said. */
  readonly waitingGaps?: readonly FetchHistoryGap[];
  /** What the fetcher learned after this batch, asked for once polling has stopped: losses, and the rows that wait now. */
  readonly outstanding?: () => Promise<Pick<HistoryBatch, "historyGaps" | "waitingGaps">>;
};

export function unknownFetchGap(source: EventSource): HistoryGap {
  return { source, slot: null, reason: "fetch-unavailable" };
}

/** Only identity and stable reason codes may be persisted, never provider exception text. */
export function fetchEvidence(value: unknown, source: EventSource, field: "historyGaps" | "waitingGaps" = "historyGaps"): HistoryGap[] {
  if (typeof value !== "object" || value === null) return [];
  const record = value as Record<string, unknown>;
  let evidence = record[field];
  if (field === "historyGaps" && record.incompleteGaps !== undefined) {
    const incomplete = record.incompleteGaps;
    if (!Array.isArray(incomplete)) return [unknownFetchGap(source)];
    if (evidence === undefined) evidence = incomplete;
    else if (Array.isArray(evidence)) evidence = [...evidence, ...incomplete];
  }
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

/** Health reads the whole gap journal, so one process adds at most this many rows of fetch and decode losses. */
const MAX_FETCH_GAP_ROWS = 1_000;
const recordedFetchGaps = new WeakMap<FileEventStore, { rows: number; signatures: Set<string> }>();

/**
 * Write lost or incomplete reads to the gap journal: a signature once, not once per attempt or per reporter.
 * The last row that fits has a null slot. It says that more is missing than the journal names.
 */
export function recordFetchGaps(store: FileEventStore, gaps: readonly HistoryGap[]): void {
  const { rows, signatures } = recordedFetchGaps.get(store) ?? { rows: 0, signatures: new Set<string>() };
  const fresh: HistoryGap[] = [];
  const named = new Set<string>();
  for (const gap of gaps) {
    if (gap.signature !== undefined && (signatures.has(gap.signature) || named.has(gap.signature))) continue;
    const left = MAX_FETCH_GAP_ROWS - rows - fresh.length;
    if (left === 1) fresh.push({ source: gap.source, slot: null, reason: "fetch-expired" });
    if (left <= 1) break;
    fresh.push(gap);
    if (gap.signature !== undefined) named.add(gap.signature);
  }
  if (fresh.length === 0) return;
  store.recordHistoryGaps(fresh);
  // Only what was written counts: a failed write is tried again.
  for (const signature of named) signatures.add(signature);
  recordedFetchGaps.set(store, { rows: rows + fresh.length, signatures });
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
            if (fetchGaps.length > 0) recordFetchGaps(store, fetchGaps);
            fetchGapsRecorded = true;
          }
          if (!failuresRecorded) {
            store.recordDecodeFailures(failures);
            failuresRecorded = true;
          }
          const appended = store.append(events);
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
