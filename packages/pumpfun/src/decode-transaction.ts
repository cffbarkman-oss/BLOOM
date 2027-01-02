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
import { deriveBondingCurveAddress } from "./derive.js";
import { decodePumpEvent, EventDecodeError, type PostCompleteBuyEvent } from "./events.js";
import { PUMP_PROGRAM_ID, PUMP_ROUTER_PROGRAM_ID } from "./programs.js";
import { toIndexableTrade, type IndexableTrade } from "./index-trades.js";

/** The subset of an RPC transaction this decoder reads. */
export interface RpcTransactionLike {
  meta?: { logMessages?: string[] | null; err?: unknown } | null;
  /** The serialized transaction, when the RPC returned base64 rather than jsonParsed. */
  transactionBase64?: string;
  /**
   * The accounts the transaction loads, as base58 strings, in the indexer's shape: lookup-table
   * addresses included, as @bark/rpc's getTransaction appends them. Read only to confirm each trade's
   * bonding curve; without a list no trade names a pool, and a curve loaded only through a lookup
   * table the list leaves out is not seen.
   */
  transaction?: { message?: { accountKeys?: readonly unknown[] | null } | null } | null;
}

export interface DecodeResult {
  trades: IndexableTrade[];
  /**
   * The decoded pool part of each buy that completed its curve (PostCompleteBuyEvent), listed in log
   * order. The TradeEvent of such a buy, in `trades`, covers only the curve part; the buyer's total
   * is both parts together. Kept apart from `trades`: never priced here, and never a trade for `reason`.
   * How the indexer records it is a later decision (res-pump-effective-reserves F2).
   */
  postCompleteBuys: PostCompleteBuyEvent[];
  /**
   * Program data lines that were not decodable, e.g. truncated by the RPC, or refused because a rate
   * or time is not exactly a `number`. A refused line of an unknown layout counts below as well.
   */
  unreadable: number;
  /** Data lines outside an established accepted program invocation. */
  unattributed: number;
  /** Recognised events that could not be priced, e.g. a trade that moved nothing. */
  unpriceable: number;
  /**
   * Accepted-program events of any kind (trade, create, complete or postComplete) with bytes past the layout this
   * decoder knows ("extended-unknown"), priced or not. The venue program has probably changed (owner
   * pick A8): the indexer counts this and pauses the venue on the mainnet path. In the shape the
   * indexer's `DecodeOutcome.extendedUnknown` takes; this decoder reads logs, never accounts.
   * An event refused for an inexact rate or time counts too.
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
    postCompleteBuys: [],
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
  const keys = transaction.transaction?.message?.accountKeys;
  const accounts: readonly unknown[] = Array.isArray(keys) ? keys : [];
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
      if (decoded.kind === "postComplete") {
        result.postCompleteBuys.push(decoded.event);
        continue;
      }
      if (decoded.kind !== "trade") continue;
      let trade: IndexableTrade;
      try {
        trade = toIndexableTrade(decoded.event);
      } catch {
        result.unpriceable += 1;
        continue;
      }
      const pool = curveInTransaction(trade.mint, accounts);
      result.trades.push(pool === undefined ? trade : { ...trade, pool });
    } catch (error) {
      // a truncated payload reaches here; one bad line must not discard the batch
      result.unreadable += 1;
      // A refused value hides the event, not the drift: without this count the A8 pause is missed.
      if (error instanceof EventDecodeError && error.extendedUnknown) result.extendedUnknown.events += 1;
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

/**
 * The bonding-curve account of a pump.fun trade, when the transaction itself shows it.
 *
 * The trade event names the mint, not the curve. A pump.fun curve sits at the address derived from
 * ("bonding-curve", mint) (derive.ts), and both recorded 8 Nov mainnet captures reproduce it: the
 * launch, and also the sell whose curve docs/pumpfun.md (open question 4) lists as not derivable.
 * A derived address is still a computation, not an observation, so it is reported only when the
 * transaction's account list holds it. With no list, or a list without it (a curve at any other
 * address included), the trade names no pool rather than a guessed one.
 */
function curveInTransaction(mint: string, accounts: readonly unknown[]): string | undefined {
  if (accounts.length === 0) return undefined;
  const curve = curveAddress(mint);
  return accounts.includes(curve) ? curve : undefined;
}

/** New mints never stop arriving, so only a cap bounds what a long ingestion run keeps. */
const MAX_CURVE_ADDRESSES = 4_096;

/**
 * Derived curve addresses by mint, both base58, least recently used first.
 *
 * A derivation runs a SHA-256 hash and a BigInt curve check per bump it tries, and an active mint trades
 * many times. The address depends on the mint alone, so an entry never goes stale. It is only that
 * computation, never an observation: each trade is still checked against its transaction's accounts.
 */
const curveAddresses = new Map<string, string>();

function curveAddress(mint: string): string {
  let curve = curveAddresses.get(mint);
  if (curve !== undefined) {
    curveAddresses.delete(mint); // set again below, as the most recently used
  } else {
    // Derive before touching the map: a mint that throws is never kept, and drops no other.
    curve = deriveBondingCurveAddress(mint).address.toBase58();
    if (curveAddresses.size >= MAX_CURVE_ADDRESSES) {
      curveAddresses.delete(curveAddresses.keys().next().value as string);
    }
  }
  curveAddresses.set(mint, curve);
  return curve;
}
