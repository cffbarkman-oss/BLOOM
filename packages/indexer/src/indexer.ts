/**
 * Reference indexer.
 *
 * The event contract (packages/stream) was defined before anything produced it, which is the wrong
 * order for a contract: an interface nobody implements is a guess. This is a deliberately small
 * implementation that turns RPC transaction responses into envelopes, so the contract is proven
 * against something real before a database, a queue or a streaming tier is chosen.
 *
 * It has no persistence, no network and no scheduler. Those are deployment decisions; the shape of
 * the data is not.
 */

import { dedupe, eventId, orderEvents, transactionPosition, type EventEnvelope, type EventSource } from "@bark/stream";

/** The subset of an RPC getTransaction result this indexer needs. */
export interface RpcTransaction {
  signature: string;
  slot: number;
  /** Zero-based position in the full block, absent when the source cannot establish it. */
  transactionIndex?: number;
  blockTime: number | null;
  transaction: {
    message: { accountKeys: string[] };
  };
  meta: {
    err: unknown;
    logMessages?: string[] | null;
    innerInstructions?: unknown;
  } | null;
}

interface TradeIdentity {
  mint: string;
  pool?: string;
  baseSize: bigint;
  /** The wallet that traded, when the program exposes it. */
  trader?: string;
  side?: "buy" | "sell";
}

/** Observed trades can retain activity when their quote asset is unknown.
 * Such rows must not supply a price or fabricate a missing amount. */
export type DecodedTrade = TradeIdentity & (
  { price: number; quoteSize: bigint; quoteMint?: string }
  | { price: null; quoteSize?: bigint; quoteMint: "unknown" }
);

/** Turns one transaction into trades, or null when it carries none this indexer understands. */
/**
 * A decoder returns trades, or trades plus the wire format it observed.
 *
 * The version is optional because most decoders parse logs, which are version-agnostic. A decoder
 * that can see the serialized transaction should report it, so a mixed stream is countable rather
 * than assumed uniform (F68).
 */
export type DecodeOutcome = {
  trades: DecodedTrade[];
  version?: string;
  /** Why this transaction produced no trade, when the decoder can say. */
  reason?: string;
};
export type TradeDecoder = (tx: RpcTransaction) => DecodedTrade[] | DecodeOutcome | null;

export interface IndexerOptions {
  source: EventSource;
  decode: TradeDecoder;
  /** Called for every transaction the decoder could not classify, for observability. */
  onUnclassified?: (tx: RpcTransaction) => void;
}

export interface IndexStats {
  seen: number;
  indexed: number;
  failed: number;
  unclassified: number;
  /** Why transactions produced no trade, keyed by reason; "unreported" when the decoder said nothing. */
  unclassifiedReasons: Record<string, number>;
  deduped: number;
  /** Wire formats reported by decoders, keyed by version; empty when none reported. */
  versions: Record<string, number>;
  /**
   * Trades whose mint was not among the transaction's account keys.
   *
   * A diagnostic, not a gate: a PumpSwap swap names a pool, not a mint, so a correctly decoded trade
   * can legitimately have no mint in its account list. Skipping on that signal would discard valid
   * trades; counting it surfaces a decoder bug without pretending the check is precise.
   */
  unverifiedMint: number;
}

export interface IndexResult {
  events: EventEnvelope[];
  stats: IndexStats;
}

/**
 * Indexes a batch of transactions.
 *
 * Failed transactions are skipped rather than indexed with an error payload: a reverted swap moved
 * no funds, so a "trade" event for it would put volume on a chart that never happened.
 */
export function indexTransactions(transactions: RpcTransaction[], options: IndexerOptions): IndexResult {
  const events: EventEnvelope[] = [];
  const stats: IndexStats = {
    seen: transactions.length,
    indexed: 0,
    failed: 0,
    unclassified: 0,
    unclassifiedReasons: {},
    deduped: 0,
    versions: {},
    unverifiedMint: 0,
  };

  for (const tx of transactions) {
    if (tx.meta === null || tx.meta === undefined) {
      stats.unclassified += 1;
      stats.unclassifiedReasons["missing-metadata"] = (stats.unclassifiedReasons["missing-metadata"] ?? 0) + 1;
      options.onUnclassified?.(tx);
      continue;
    }
    if (tx.meta.err !== null) {
      stats.failed += 1;
      continue;
    }
    if (tx.blockTime === null) {
      stats.unclassified += 1;
      stats.unclassifiedReasons["missing-block-time"] = (stats.unclassifiedReasons["missing-block-time"] ?? 0) + 1;
      options.onUnclassified?.(tx);
      continue;
    }

    const decoded = options.decode(tx);
    // a decoder may report the wire format it observed; an array means it did not look
    const trades = decoded === null ? null : Array.isArray(decoded) ? decoded : decoded.trades;
    const version = decoded !== null && !Array.isArray(decoded) && decoded.version !== undefined ? decoded.version : null;
    if (version !== null) {
      stats.versions[version] = (stats.versions[version] ?? 0) + 1;
    }
    if (trades !== null) {
      const keys = tx.transaction?.message?.accountKeys ?? [];
      if (keys.length > 0) {
        for (const trade of trades) {
          if (!keys.includes(trade.mint)) stats.unverifiedMint += 1;
        }
      }
    }
    if (trades === null || trades.length === 0) {
      stats.unclassified += 1;
      const reason = decoded !== null && !Array.isArray(decoded) && decoded.reason !== undefined ? decoded.reason : "unreported";
      stats.unclassifiedReasons[reason] = (stats.unclassifiedReasons[reason] ?? 0) + 1;
      options.onUnclassified?.(tx);
      continue;
    }

    const transactionIndex = transactionPosition(tx);
    trades.forEach((trade, index) => {
      events.push({
        id: eventId(tx.signature, index, options.source, "trade"),
        kind: "trade",
        source: options.source,
        slot: tx.slot,
        ...(transactionIndex !== "unknown-position"
          ? { transactionIndex } : {}),
        index,
        blockTime: tx.blockTime as number,
        signature: tx.signature,
        mint: trade.mint,
        pool: trade.pool,
        payload: {
          price: trade.price,
          baseSize: trade.baseSize,
          ...(trade.quoteSize === undefined ? {} : { quoteSize: trade.quoteSize }),
          ...(trade.quoteMint === undefined ? {} : { quoteMint: trade.quoteMint }),
          ...(trade.trader === undefined ? {} : { trader: trade.trader }),
          ...(trade.side === undefined ? {} : { side: trade.side }),
        },
      });
    });
    stats.indexed += 1;
  }

  const unique = dedupe(orderEvents(events));
  stats.deduped = events.length - unique.length;
  return { events: unique, stats };
}
