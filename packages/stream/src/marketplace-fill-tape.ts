/**
 * Marketplace fill tape: the live trade tape, read as buy and sell fills.
 *
 * It is a createLiveTape with one more read, fills(maxAgeMs, gaps). The host feeds it in the same way, so the rules for
 * order, repeats, commitment levels, rollbacks and age are those of stream-live-tape.ts. Here each trade gets the
 * labels that a marketplace page prints:
 *
 *   side     buy or sell. Unknown when the decoder could not tell.
 *   filled   partial when the order wanted more than this trade gave. Full when this trade completed it. Or unknown.
 *   status   processed, confirmed or finalized as the tape holds it, or stale, or rolled-back.
 *
 * Each label fails towards doubt:
 *
 * - A decoder that says nothing about the rest of the order gives unknown. A venue gets partial and full labels once
 *   its decoder sets `remainingBaseSize` or `remainingQuoteSize`.
 * - A fill is never called full while it is disputed, stale or rolled back.
 * - A processed or confirmed fill keeps that status only until the tape is stale. After that a rollback may have been
 *   missed, so the status reads stale too. A gap in the feed does the same to the fills at or below its end. Finalized
 *   stays, because no rollback undoes it.
 * - No fills mean no trades only while freshness.label is empty. Under unknown, nobody can say.
 * - An unknown amount is null, never zero. A trade without a base amount is refused by observe().
 *
 * A rollback takes the trade off the tape. Its fill stays on this list, marked rolled-back, while
 * freshness.rolledBack names the transaction. So the mark leaves when the transaction is proven again, or when its
 * block is too old to matter. If another copy of the trade comes in first, it takes the place of the mark, and it
 * reads rolled-back as well until it is proven. At most maxTrades marks are kept.
 *
 * It only reads. Nothing here signs, sends, places or cancels anything. Reverted transactions are no fills, so only
 * snapshot() lists them. Process memory only. Fills leave out the trader's address.
 */

import { compareEvents, type EventSource } from "./events.js";
import type { StreamCommitment } from "./rollback.js";
import {
  createLiveTape, type LiveTape, type LiveTapeGaps, type LiveTapeNetwork, type LiveTapePolicy, type LiveTapeRow,
  type LiveTapeTradeRow,
} from "./stream-live-tape.js";
import { liveTapeLabels, type LiveTapeFreshness, type LiveTapeRowLabel } from "./stream-tape-freshness-label.js";

export type MarketplaceFillStatus = StreamCommitment | "stale" | "rolled-back";

/** One trade of an order. Amounts are exact, in raw units. Null always means unknown. */
export interface MarketplaceFill {
  /** Unique on the list. It stays the same for the life of the fill. */
  readonly id: string;
  readonly signature: string;
  readonly slot: number;
  /** Position in the block. While null, the order inside the slot is not proven. */
  readonly transactionIndex: number | null;
  readonly index: number;
  /** Unix seconds from the block. */
  readonly blockTime: number;
  readonly source: EventSource;
  readonly mint: string | null;
  readonly pool: string | null;
  readonly side: "buy" | "sell" | "unknown";
  readonly filled: "partial" | "full" | "unknown";
  readonly status: MarketplaceFillStatus;
  /** For a rolled-back fill, the amounts say what was undone. */
  readonly baseSize: bigint;
  readonly quoteSize: bigint | null;
  readonly quoteMint: string | null;
  readonly quoteDecimals: number | null;
  /** What the order still wanted after this trade, in the asset that it was sized in. */
  readonly remainingBaseSize: bigint | null;
  readonly remainingQuoteSize: bigint | null;
  /** Rounded, for display. The amounts are exact. */
  readonly price: number | null;
  /** Two observations of this transaction disagree. The fill shows the first one. */
  readonly disputed: boolean;
  /** The decoder met bytes that it does not know, so the venue program may have changed. */
  readonly layout: "extended-unknown" | null;
  /** True for made-up trades. They never happened on a chain. */
  readonly simulated: boolean;
}

export interface MarketplaceFills {
  readonly network: LiveTapeNetwork;
  /** The tape's revision. Marks leave without a new revision, so replace the whole list with each read. */
  readonly revision: number;
  /** The label and age of the whole tape. Show it with the list. */
  readonly freshness: LiveTapeFreshness;
  /** In stream order, oldest first, as orderEvents and tradesFromEvents give it. */
  readonly fills: readonly MarketplaceFill[];
}

export interface MarketplaceFillTape extends LiveTape {
  /** Every fill, labelled at this moment. Takes the same arguments as freshness(), and throws as it does. */
  fills(maxAgeMs: number, gaps: LiveTapeGaps): MarketplaceFills;
}

function isTrade(row: LiveTapeRow): row is LiveTapeTradeRow {
  return row.outcome !== "failed";
}

function statusOf(commitment: StreamCommitment, label: LiveTapeRowLabel | undefined): MarketplaceFillStatus {
  if (commitment === "finalized" || label === "live") return commitment;
  return label === "rolled-back" ? label : "stale";
}

function filledOf(row: LiveTapeTradeRow, status: MarketplaceFillStatus): MarketplaceFill["filled"] {
  const { remainingBaseSize: base, remainingQuoteSize: quote, disputed } = row;
  if ((base !== undefined && base > 0n) || (quote !== undefined && quote > 0n)) return "partial";
  const doubted = disputed || status === "stale" || status === "rolled-back";
  return doubted || (base === undefined && quote === undefined) ? "unknown" : "full";
}

function fillOf(row: LiveTapeTradeRow, label: LiveTapeRowLabel | undefined, network: LiveTapeNetwork): MarketplaceFill {
  const { id, signature, slot, index, blockTime, source, baseSize, quoteMint, price, disputed, outcome } = row;
  const status = statusOf(row.commitment, label);
  return Object.freeze({
    id, signature, slot, transactionIndex: row.transactionIndex ?? null, index, blockTime, source,
    mint: row.mint ?? null, pool: row.pool ?? null,
    side: outcome === "unknown-side" ? "unknown" : outcome,
    filled: filledOf(row, status),
    status,
    baseSize, quoteSize: row.quoteSize ?? null, quoteDecimals: row.quoteDecimals ?? null,
    // Decoders write "unknown" for a quote token that they cannot name.
    quoteMint: quoteMint === undefined || quoteMint === "unknown" ? null : quoteMint,
    remainingBaseSize: row.remainingBaseSize ?? null, remainingQuoteSize: row.remainingQuoteSize ?? null,
    price, disputed, layout: row.layout ?? null,
    simulated: network === "synthetic" || row.synthetic === true,
  });
}

/** Takes the policy of createLiveTape, and throws as it does. */
export function createMarketplaceFillTape(policy: LiveTapePolicy): MarketplaceFillTape {
  const tape = createLiveTape(policy);
  /** The last version of each fill that a rollback removed, oldest rollback first. None of them is finalized. */
  let marks: readonly LiveTapeTradeRow[] = [];

  return {
    ...tape,

    rollback(notice) {
      const { rows, limit } = tape.snapshot();
      const result = tape.rollback(notice);
      // Null-prototype record: no id can reach Object.prototype.
      const removed: Record<string, true> = Object.create(null);
      for (const id of result.removed) removed[id] = true;
      const undone = rows.filter(isTrade).filter(({ id }) => removed[id] === true).reverse();
      marks = [...marks.filter(({ id }) => removed[id] !== true), ...undone].slice(-limit);
      return result;
    },

    fills(maxAgeMs, gaps) {
      const freshness = tape.freshness(maxAgeMs, gaps);
      const snapshot = tape.snapshot();
      const { network, revision, rows } = snapshot;
      const labels = liveTapeLabels(snapshot, freshness);
      const held: Record<string, true> = Object.create(null);
      for (const { id } of rows) held[id] = true;
      const marked = marks.filter(({ id, signature }) => held[id] !== true && labels[signature] === "rolled-back");
      const fills = [...rows.filter(isTrade), ...marked].sort(compareEvents)
        .map((row) => fillOf(row, labels[row.signature], network));
      return Object.freeze({ network, revision, freshness, fills: Object.freeze(fills) });
    },
  };
}
