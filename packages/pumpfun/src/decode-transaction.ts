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

import { decodePumpEvent } from "./events.js";
import { toIndexableTrade, type IndexableTrade } from "./index-trades.js";

/** The subset of an RPC transaction this decoder reads. */
export interface RpcTransactionLike {
  meta?: { logMessages?: string[] | null; err?: unknown } | null;
}

export interface DecodeResult {
  trades: IndexableTrade[];
  /** Program data lines that were not decodable, e.g. truncated by the RPC. */
  unreadable: number;
  /** Recognised events that could not be priced, e.g. a trade that moved nothing. */
  unpriceable: number;
  /** True when the transaction reverted; logs are not evidence of anything. */
  reverted: boolean;
}

const PROGRAM_DATA_PREFIX = "Program data: ";

/** Decodes every pump.fun trade event in a transaction, discarding the diagnostics. */
export function decodePumpfunTransaction(transaction: RpcTransactionLike): IndexableTrade[] {
  return decodePumpfunTransactionDetailed(transaction).trades;
}

/**
 * The same decode with counts, because "no trades" has several different causes and a caller that
 * cannot tell them apart will blame the wrong one.
 */
export function decodePumpfunTransactionDetailed(transaction: RpcTransactionLike): DecodeResult {
  const result: DecodeResult = { trades: [], unreadable: 0, unpriceable: 0, reverted: false };
  const meta = transaction.meta;
  if (meta === undefined || meta === null) return result;
  if (meta.err !== undefined && meta.err !== null) {
    result.reverted = true;
    return result;
  }
  const logs = meta.logMessages;
  if (logs === undefined || logs === null) return result;

  for (const line of logs) {
    if (!line.startsWith(PROGRAM_DATA_PREFIX)) continue;
    const encoded = line.slice(PROGRAM_DATA_PREFIX.length).trim();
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
  return result;
}
