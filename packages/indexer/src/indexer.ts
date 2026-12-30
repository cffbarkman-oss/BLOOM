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
  /** Trader's debit or credit in raw quote units after venue fees. */
  walletQuoteSize?: string;
  /** The wallet that traded, when the program exposes it. */
  trader?: string;
  side?: "buy" | "sell";
  /** Present when the decoded event had bytes past the layout its decoder knows. */
  layout?: "extended-unknown";
}

/**
 * Where a batch was read. "mainnet" is the public read-only path a host opens only behind its
 * BARK_MAINNET_READ=1 opt-in. This package reads no environment, so the host says which path it is on.
 */
type ReadNetwork = "mainnet" | "devnet" | "localnet" | "synthetic";

/**
 * A venue paused because a decoder met a layout it does not know, which most likely means the venue
 * program changed (owner decisions 6 Dec 2026 #4 and 8 Dec 2026 A8). A state, never a price or a 0.
 * The venue account decoders take and write the same shape.
 */
interface VenuePause {
  readonly state: "unavailable";
  readonly reason: "venue-program-changed";
  readonly message: "unavailable: venue program changed";
  /** The first observation that showed the unknown layout. */
  readonly evidence:
    | { readonly kind: "transaction"; readonly signature: string; readonly slot: number }
    | { readonly kind: "account"; readonly address: string };
}

/**
 * Trades the batch may have lost. Only transactions given to the decoder are counted, including those
 * a venue pause withholds. All zeros is not proof of completeness. A decoder that returns a bare array
 * or null reports no counts, so only its cut-off logs show here.
 */
interface IncompleteEvidence {
  /** Transactions with at least one cause below. Each may also be indexed or unclassified. */
  transactions: number;
  /** Transactions whose logs the runtime cut off. How much is missing is unknown. */
  truncatedLogs: number;
  /** Program data lines decoders reported as unreadable, summed over the batch. */
  unreadable: number;
  /** Trade events decoders reported as unpriceable, summed over the batch. */
  unpriceable: number;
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
  /**
   * Events and accounts in this transaction whose layout is longer than the decoder knows
   * ("extended-unknown"), including any that produced no trade. A trade that carries the layout is
   * counted even when the decoder reports nothing here.
   */
  extendedUnknown?: { events?: number; accounts?: number };
  /** Program data lines the decoder could not read. Any of them may have been a trade. */
  unreadable?: number;
  /** Trade events the decoder read but could not price. */
  unpriceable?: number;
};
export type TradeDecoder = (tx: RpcTransaction) => DecodedTrade[] | DecodeOutcome | null;

export interface IndexerOptions {
  source: EventSource;
  decode: TradeDecoder;
  /** Called for every transaction the decoder could not classify, for observability. */
  onUnclassified?: (tx: RpcTransaction) => void;
  /**
   * Called when the decoder throws. That transaction then counts as unclassified with the reason
   * "decode-failed", and the other transactions of the batch are indexed. Without this hook the
   * error is thrown.
   */
  onDecodeFailure?: (tx: RpcTransaction, error: unknown) => void;
  /**
   * Where these transactions were read. On "mainnet" an unknown layout pauses the venue; on devnet,
   * localnet and synthetic data it is counted and flagged, and the known prefix stays indexed. Only an
   * explicit "mainnet" takes the mainnet path. A network that is not stated, or any other value (also
   * one from untyped input), is never mainnet: it gets the devnet treatment and never pauses a venue.
   */
  network?: ReadNetwork;
  /**
   * Paused mainnet venues: one object for the life of the process, passed to every batch and to the
   * venue account decoders. The indexer only ever adds a venue. Nothing in this package removes one,
   * so a pause lasts until a reviewed decoder update ships and the process restarts. Without this
   * object a pause covers the rest of the batch only.
   */
  pausedVenues?: { [venue in EventSource]?: VenuePause };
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
  /**
   * Events and accounts whose layout is longer than their decoder knows ("extended-unknown"), keyed
   * by venue; empty when none. Counted on every network, including in batches a pause withholds.
   */
  extendedUnknown: Record<string, { events: number; accounts: number }>;
}

export interface IndexResult {
  events: EventEnvelope[];
  stats: IndexStats;
  /**
   * The venue on the mainnet path: "observed", or paused with "unavailable: venue program changed".
   * Off mainnet it stays "observed"; drift shows in `stats.extendedUnknown` and on the trade payloads.
   */
  venue: { state: "observed" } | VenuePause;
  /** Transactions whose evidence was incomplete, so `events` may understate what happened in them. */
  incomplete: IncompleteEvidence;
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
    extendedUnknown: {},
  };
  const incomplete: IncompleteEvidence = { transactions: 0, truncatedLogs: 0, unreadable: 0, unpriceable: 0 };
  const mainnet = options.network === "mainnet";
  const paused = options.pausedVenues ?? {};
  let pause = mainnet ? paused[options.source] : undefined;
  const ready: { tx: RpcTransaction; trades: DecodedTrade[] }[] = [];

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

    const decoded = decodeOne(tx, options);
    const reported = decoded !== null && !Array.isArray(decoded) ? decoded : undefined;
    const unreadable = count(reported?.unreadable);
    const unpriceable = count(reported?.unpriceable);
    // The runtime's own marker is the whole line; a program printing the same words gets "Program log: ".
    const truncated = Array.isArray(tx.meta.logMessages) && tx.meta.logMessages.includes("Log truncated");
    if (truncated) incomplete.truncatedLogs += 1;
    incomplete.unreadable += unreadable;
    incomplete.unpriceable += unpriceable;
    if (truncated || unreadable > 0 || unpriceable > 0) incomplete.transactions += 1;
    // a decoder may report the wire format it observed; an array means it did not look
    const trades = decoded === null ? null : Array.isArray(decoded) ? decoded : decoded.trades;
    const version = decoded !== null && !Array.isArray(decoded) && decoded.version !== undefined ? decoded.version : null;
    if (version !== null) {
      stats.versions[version] = (stats.versions[version] ?? 0) + 1;
    }
    const drift = layoutDrift(decoded, trades);
    if (drift.events + drift.accounts > 0) {
      const counted = stats.extendedUnknown[options.source] ??= { events: 0, accounts: 0 };
      counted.events += drift.events;
      counted.accounts += drift.accounts;
      if (mainnet && pause === undefined) {
        pause = {
          state: "unavailable",
          reason: "venue-program-changed",
          message: "unavailable: venue program changed",
          evidence: { kind: "transaction", signature: tx.signature, slot: tx.slot },
        };
        paused[options.source] = pause;
      }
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
    ready.push({ tx, trades });
  }

  for (const { tx, trades } of ready) {
    if (pause !== undefined) {
      // A changed program can also emit known-sized events whose meaning changed, and a batch is not
      // in chain order, so a paused venue has no trade of the batch indexed or priced.
      stats.unclassified += 1;
      stats.unclassifiedReasons["venue-program-changed"] = (stats.unclassifiedReasons["venue-program-changed"] ?? 0) + 1;
      options.onUnclassified?.(tx);
      continue;
    }
    const transactionIndex = transactionPosition(tx);
    trades.forEach((trade, index) => {
      const walletQuoteSize = walletAmount(trade);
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
          ...(walletQuoteSize === undefined ? {} : { walletQuoteSize }),
          ...(trade.quoteMint === undefined ? {} : { quoteMint: trade.quoteMint }),
          ...(trade.trader === undefined ? {} : { trader: trade.trader }),
          ...(trade.side === undefined ? {} : { side: trade.side }),
          ...(trade.layout === "extended-unknown" ? { layout: trade.layout } : {}),
        },
      });
    });
    stats.indexed += 1;
  }

  const unique = dedupe(orderEvents(events));
  stats.deduped = events.length - unique.length;
  return { events: unique, stats, venue: pause ?? { state: "observed" }, incomplete };
}

/** One decoder call. With an onDecodeFailure hook, a throw becomes an outcome without trades. */
function decodeOne(tx: RpcTransaction, options: IndexerOptions): ReturnType<TradeDecoder> {
  if (options.onDecodeFailure === undefined) return options.decode(tx);
  try {
    return options.decode(tx);
  } catch (error) {
    options.onDecodeFailure(tx, error);
    return { trades: [], reason: "decode-failed" };
  }
}

/** The JSON store needs canonical positive u64 strings. */
function walletAmount(trade: DecodedTrade): string | undefined {
  const value = trade.walletQuoteSize;
  if (typeof value !== "string" || !/^[1-9][0-9]{0,19}$/.test(value)) return undefined;
  if (trade.layout !== undefined || trade.price === null || trade.quoteMint === "unknown") return undefined;
  return BigInt(value) <= 0xffff_ffff_ffff_ffffn ? value : undefined;
}

/** Unknown-layout events and accounts in one transaction. A flagged trade counts even when unreported. */
function layoutDrift(decoded: ReturnType<TradeDecoder>, trades: DecodedTrade[] | null): { events: number; accounts: number } {
  const reported = decoded !== null && !Array.isArray(decoded) ? decoded.extendedUnknown : undefined;
  const flagged = trades === null ? 0 : trades.filter(trade => trade.layout === "extended-unknown").length;
  return { events: Math.max(flagged, count(reported?.events)), accounts: count(reported?.accounts) };
}

function count(value: number | undefined): number {
  return value !== undefined && Number.isSafeInteger(value) && value > 0 ? value : 0;
}

/** A transaction that a live subscription announced. Its slot is a claim until a read confirms it. */
export interface AnnouncedSignature {
  readonly signature: string;
  readonly slot: number;
  /** How many listings lacked it so far. */
  readonly misses: number;
}

/**
 * What a live feed remembers about signatures: the announced ones that wait for a read, and the ones
 * it has settled. Both lists are bounded. It lives in process memory only and holds no transaction data.
 */
export interface SignatureWindow {
  /** "repeated": waiting or settled already. "dropped": the waiting list is full, so it is not kept. */
  announce(signature: string, slot: number): "waiting" | "repeated" | "dropped";
  /** The waiting signatures that `listed` lacks. Each call counts one more miss for them. */
  unlisted(listed: readonly { readonly signature: string }[]): readonly AnnouncedSignature[];
  /** The waiting signatures from slot `from` to below slot `below` that `listed` lacks and no gap has reported. */
  unreported(listed: readonly { readonly signature: string }[], from: number, below: number): readonly AnnouncedSignature[];
  /** Remembers that a gap has reported a waiting signature. It waits on, in case a later listing shows it. */
  report(signature: string): void;
  isReported(signature: string): boolean;
  /** Marks a signature as done. True when it was announced and still waiting. */
  settle(signature: string, slot: number): boolean;
  /** Stops waiting for a signature that an earlier run already covered. */
  dismiss(signature: string): void;
  isSettled(signature: string): boolean;
  /** Counts a failed read of a signature that is not settled, and returns how many there were. */
  strike(signature: string): number;
  waiting(): number;
  /** The lowest slot at which "not settled" still means a first sighting here. Older memory was given up. */
  floorSlot(): number;
}

export function createSignatureWindow(limits: { readonly maxWaiting: number; readonly maxSettled: number }): SignatureWindow {
  const waiting = new Map<string, { readonly slot: number; misses: number; reported: boolean }>();
  const settled = new Map<string, number>();
  const strikes = new Map<string, number>();
  let floor = 0;
  return {
    announce(signature, slot) {
      if (settled.has(signature) || waiting.has(signature)) return "repeated";
      if (waiting.size >= limits.maxWaiting) return "dropped";
      waiting.set(signature, { slot, misses: 0, reported: false });
      return "waiting";
    },
    unlisted(listed) {
      const found = new Set(listed.map((entry) => entry.signature));
      const missing: AnnouncedSignature[] = [];
      for (const [signature, entry] of waiting) {
        if (found.has(signature)) continue;
        entry.misses += 1;
        missing.push({ signature, slot: entry.slot, misses: entry.misses });
      }
      return missing;
    },
    unreported(listed, from, below) {
      const open = [...waiting].filter(([, { slot, reported }]) => !reported && slot >= from && slot < below);
      if (open.length === 0) return [];
      const found = new Set(listed.map((entry) => entry.signature));
      return open.filter(([signature]) => !found.has(signature)).map(([signature, { slot, misses }]) => ({ signature, slot, misses }));
    },
    report(signature) {
      const entry = waiting.get(signature);
      if (entry !== undefined) entry.reported = true;
    },
    isReported: (signature) => waiting.get(signature)?.reported ?? false,
    settle(signature, slot) {
      const announced = waiting.delete(signature);
      strikes.delete(signature);
      settled.set(signature, slot);
      if (settled.size > limits.maxSettled) {
        // Maps iterate in insertion order, so this is the oldest one.
        const [oldest, oldSlot] = settled.entries().next().value!;
        settled.delete(oldest);
        floor = Math.max(floor, oldSlot + 1);
      }
      return announced;
    },
    dismiss: (signature) => void waiting.delete(signature),
    isSettled: (signature) => settled.has(signature),
    strike(signature) {
      const count = (strikes.get(signature) ?? 0) + 1;
      if (strikes.size >= limits.maxSettled) strikes.clear();
      strikes.set(signature, count);
      return count;
    },
    waiting: () => waiting.size,
    floorSlot: () => floor,
  };
}
