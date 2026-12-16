/**
 * From a raw RPC transaction to indexable trades.
 *
 * The last synthetic joint in the pipeline: every layer below this worked on objects a test built by
 * hand. This reads what an RPC actually returns - meta.logMessages, with events printed as
 * "Program data: <base64>" - and produces the same IndexableTrade the indexer consumes.
 *
 * Two facts learned by decoding a captured mainnet transaction (F67):
 *
 * 1. **A reverted transaction carries logs too.** An event emitted by a failed instruction never
 *    happened; indexing it would invent a trade nobody made.
 * 2. **A log line can be truncated.** The captured sell's Program data line was 108 base64
 *    characters - 81 bytes - where a trade event needs more than 150. Decoding is therefore per
 *    line, and a line that throws is counted and skipped rather than failing the batch.
 */

import { detectTransactionVersion, programDataLines, type TransactionVersion } from "@bark/solana";
import { decodePumpEvent } from "./events.js";
import { PUMP_PROGRAM_ID, PUMP_ROUTER_PROGRAM_ID } from "./programs.js";
import { toIndexableTrade, type IndexableTrade } from "./index-trades.js";

/** The subset of an RPC transaction this decoder reads. */
export interface RpcTransactionLike {
  meta?: { logMessages?: string[] | null; err?: unknown } | null;
  /** The serialized transaction, when the RPC returned base64 rather than jsonParsed. */
  transactionBase64?: string;
}

export interface DecodeResult {
  trades: IndexableTrade[];
  /** Program data lines that were not decodable, e.g. truncated by the RPC. */
  unreadable: number;
  /** Data lines outside an established accepted program invocation. */
  unattributed: number;
  /** Recognised events that could not be priced, e.g. a trade that moved nothing. */
  unpriceable: number;
  /**
   * Accepted-program events of any kind (trade, create, complete) with bytes past the layout this
   * decoder knows ("extended-unknown"), priced or not. The venue program has probably changed (owner
   * pick A8): the indexer counts this and pauses the venue on the mainnet path. In the shape the
   * indexer's `DecodeOutcome.extendedUnknown` takes; this decoder reads logs, never accounts.
   */
  extendedUnknown: { events: number };
  /** True when the transaction reverted; logs are not evidence of anything. */
  reverted: boolean;
  /**
   * Why no trade was produced, when the transaction produced none.
   *
   * A count without a reason is a number an operator cannot act on: "two unclassified" could mean a
   * node problem, a decoder gap, or two ordinary failed swaps.
   */
  reason: "none" | "reverted" | "missing-metadata" | "no-logs" | "no-program-data" | "no-trade-event" | "unpriceable" | "unreadable" | "unattributed";
  /**
   * The wire format, when the caller supplied serialized bytes. Log parsing itself is
   * version-agnostic - the events read the same in v0 and v1 - but instruction and account parsing
   * are not, so a mixed stream should be visible rather than assumed.
   */
  version: TransactionVersion | "unknown" | null;
  /** False when no serialized bytes were supplied, so the version is unknown rather than checked. */
  versionChecked: boolean;
}

const ACCEPTED_PROGRAMS = new Set([PUMP_PROGRAM_ID.toBase58(), PUMP_ROUTER_PROGRAM_ID.toBase58()]);

/** Decodes every pump.fun trade event in a transaction, discarding the diagnostics. */
export function decodePumpfunTransaction(transaction: RpcTransactionLike): IndexableTrade[] {
  return decodePumpfunTransactionDetailed(transaction).trades;
}

/**
 * The same decode with counts, because "no trades" has several different causes and a caller that
 * cannot tell them apart will blame the wrong one.
 */
export function decodePumpfunTransactionDetailed(transaction: RpcTransactionLike): DecodeResult {
  const result: DecodeResult = {
    trades: [],
    unreadable: 0,
    unattributed: 0,
    unpriceable: 0,
    extendedUnknown: { events: 0 },
    reverted: false,
    reason: "none",
    version: null,
    versionChecked: false,
  };
  if (transaction.transactionBase64 !== undefined) {
    const bytes = Buffer.from(transaction.transactionBase64, "base64");
    result.version = detectTransactionVersion(Uint8Array.from(bytes)).version;
    result.versionChecked = true;
  }
  const meta = transaction.meta;
  if (meta === undefined || meta === null) {
    result.reason = "missing-metadata";
    return result;
  }
  if (meta.err !== undefined && meta.err !== null) {
    result.reverted = true;
    result.reason = "reverted";
    return result;
  }
  const logs = meta.logMessages;
  if (logs === undefined || logs === null || logs.length === 0) {
    result.reason = "no-logs";
    return result;
  }
  let hasProgramData = false;
  for (const line of programDataLines(logs)) {
    hasProgramData = true;
    if (line.programId === null || !ACCEPTED_PROGRAMS.has(line.programId)) {
      result.unattributed += 1;
      continue;
    }
    const encoded = line.encoded.trim();
    if (encoded.length === 0) {
      result.unreadable += 1;
      continue;
    }

    let bytes: Uint8Array;
    try {
      bytes = Uint8Array.from(Buffer.from(encoded, "base64"));
    } catch {
      result.unreadable += 1;
      continue;
    }
    if (bytes.length < 8) {
      result.unreadable += 1;
      continue;
    }

    try {
      const decoded = decodePumpEvent(bytes);
      if (decoded.kind !== "unknown" && decoded.event.layout === "extended-unknown") result.extendedUnknown.events += 1;
      if (decoded.kind !== "trade") continue;
      try {
        result.trades.push(toIndexableTrade(decoded.event));
      } catch {
        result.unpriceable += 1;
      }
    } catch {
      // a truncated payload reaches here; one bad line must not discard the batch
      result.unreadable += 1;
    }
  }

  // an empty result must say why; "none" is reserved for a batch that produced trades
  if (result.trades.length === 0 && result.reason === "none") {
    result.reason = !hasProgramData ? "no-program-data"
      : result.unreadable > 0 ? "unreadable"
      : result.unpriceable > 0 ? "unpriceable"
      : result.unattributed > 0 ? "unattributed" : "no-trade-event";
  }
  return result;
}
