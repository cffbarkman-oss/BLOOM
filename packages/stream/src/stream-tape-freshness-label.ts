/**
 * Freshness labels for the live trade tape. They tell a page what it may call live.
 *
 * LiveTape.freshness(maxAgeMs, gaps) gives the whole tape one label. The first one that is true wins:
 *
 *   empty         no row, nothing awaited or rolled back, a new slot within maxAgeMs, and no gap that counts.
 *   unknown       no row, nothing awaited or rolled back, but the feed may be dead or may have missed a trade.
 *   stale         the newest update is older than maxAgeMs, or its age is unknown.
 *   partial       a gap counts. A trade, a rollback or a commitment level may be missing.
 *   rolled-back   the block of a transaction was abandoned, and nothing has proven it again.
 *   awaiting      a transaction landed in another block, which has not been read yet.
 *   live          none of these.
 *
 * liveTapeLabels gives each transaction its own label, so a rollback marks only the rows that it affects. A live row
 * belongs to a live feed. That does not make its own block new, so a page shows the block time of each row as well.
 *
 * An update is a trade or a failed transaction that the tape did not hold from that block, with a known block time.
 * These are not updates, so none of them makes a stale tape live: a clock notice, a repeat, a refused or ignored
 * input, a row that leaves, a later commitment level or a filled field of a trade that is there already, a failed
 * transaction while its block time is unknown, a copy from an abandoned block, and history (a block more than
 * maxUnfinalizedSlots behind the newest one). The tape cannot tell a quiet market from a dead trade subscription, so
 * both read stale. A page shows ageMs to say how long nothing has happened.
 *
 * The newest update is the one on the tape with the highest block time. Its age is the larger of two times: since it
 * came in, and since its block. So an old block is old even when it arrived just now, and a wall clock that is set
 * back cannot make a silent tape young. The age is unknown, and the tape stale, in each of these cases:
 *
 * - No slot clock notice came in within maxAgeMs. Only the chain clock shows that a block is recent. A host that
 *   passes on no clock notices never gets a live tape. A repeated or lower slot does not count.
 * - The clock shows that the update is history by now.
 * - No block time is known, or the highest one is over 60 seconds ahead of the wall clock.
 * - The arrival clock went back, or one of the clocks gave no time.
 *
 * Gaps. The tape cannot see a message that it never got, so the host has to say which slots its feed did not read. It
 * passes the open ranges of its gap detector, for every subscription that feeds the tape, or "unknown" when it cannot
 * tell. While a subscription is down, its gap has no end: { from, to: null }. A gap stays in the list until a backfill
 * has read its slots. A new trade does not close it.
 *
 * A gap counts when it has no end, or when it ends at or above the oldest slot that the tape holds. The tape says
 * nothing about the slots before that one. With no row and nothing awaited every gap counts, because it can hide the
 * only trade. Unknown gaps count as one without an end.
 *
 * A gap can also hide that an earlier block was abandoned. So a row at or below gapEnd is stale until it is finalized.
 * Finalized rows, and all rows above gapEnd, keep the label that they would have without the gap.
 *
 * A row that leaves takes its time with it, so an abandoned block never keeps the other rows live. When the tape has
 * no proven row, the last known time still counts. It cannot make the tape live, because only awaited or rolled-back
 * transactions are left then, and it lets the label name them.
 *
 * A label describes the rows of its own revision only. Under the label of another one no row is live. It can be a late
 * copy that the label does not list yet. So the host takes the updates and the label in one turn, and sends both in the
 * same message. If it sends them apart, the rows read stale in between. Time passes without an update, so the host does
 * this on a timer too, also when there is no update. A page that hears nothing ages its last label itself:
 *
 *   const aged = ageLiveTapeFreshness(freshness, performance.now() - receivedAt);
 *   const labels = liveTapeLabels(snapshot, aged);
 *   const label = labels[row.signature];
 *
 * Pure functions and one bounded memory. No I/O, no timer. Labels describe the feed, never tokens.
 */

import type { CommitmentTrack } from "./commitment.js";
import type { StreamCommitment } from "./rollback.js";
import { validateSlotRange } from "./slot-ranges.js";
import type { LiveTapeGaps, LiveTapeRow, LiveTapeSnapshot } from "./stream-live-tape.js";

export type LiveTapeRowLabel = "live" | "stale" | "awaiting" | "rolled-back";
export type LiveTapeLabel = LiveTapeRowLabel | "partial" | "empty" | "unknown";

/** Plain JSON data, frozen. */
export interface LiveTapeFreshness {
  readonly label: LiveTapeLabel;
  /** The snapshot revision that this describes. It says nothing about the rows of another one. */
  readonly revision: number;
  /** Milliseconds since the newest update: since its block or its arrival, the longer of both. Null when unknown. */
  readonly ageMs: number | null;
  /** Milliseconds since the last new slot came in. Null when unknown. It is what keeps an empty tape empty. */
  readonly clockAgeMs: number | null;
  /** The age limit. An age equal to it is not stale. */
  readonly maxAgeMs: number;
  /**
   * The last slot of the gaps that count. "open" when nothing bounds them: one has no end yet, or the gaps are unknown.
   * Null when no gap counts.
   */
  readonly gapEnd: number | "open" | null;
  /** As LiveTape.awaiting(). */
  readonly awaiting: readonly string[];
  /**
   * Signatures whose block was abandoned and that nothing has proven since. Either a rollback took the row off the
   * tape, or the tape shows a late copy from a dead fork. Without a row, a signature leaves the list once its block is
   * more than maxUnfinalizedSlots behind the newest one.
   */
  readonly rolledBack: readonly string[];
}

/** What the tape knows when it is asked for its label. */
export interface LiveTapeFacts {
  readonly revision: number;
  /** Milliseconds since the last new slot clock notice. Not a number when there was none. */
  readonly sinceClockMs: number;
  /** Milliseconds since the newest update came in. Not a number when there was no update yet. */
  readonly sinceArrivalMs: number;
  /** Milliseconds since the block of that update, by the wall clock. Negative when the block is ahead of it. */
  readonly sinceBlockMs: number;
  /** The slot clock shows that this block is too old to be news. */
  readonly isHistory: boolean;
  readonly maxAgeMs: number;
  /** As lastGapSlot(). */
  readonly gapSlot: number;
  /** The oldest slot that the tape holds. 0 while it has no row and awaits nothing, so that every gap counts. */
  readonly oldestSlot: number;
  readonly hasRows: boolean;
  readonly awaiting: readonly string[];
  readonly rolledBack: readonly string[];
}

/** Block times are whole seconds, voted on by validators, so they run a little ahead of a good wall clock at times. */
const MAX_BLOCK_AHEAD_MS = 60_000;

/** Stands for the end of a gap that has none. */
const NO_END = Number.MAX_SAFE_INTEGER;

/**
 * The highest slot that a gap reaches: NO_END for a gap without an end and for unknown gaps, -1 without a gap. Throws
 * TypeError or RangeError on anything else, because a gap that cannot be read must not pass for none. Every field is
 * read once.
 */
export function lastGapSlot(gaps: LiveTapeGaps): number {
  if (gaps === "unknown") return NO_END;
  if (!Array.isArray(gaps)) throw new TypeError("gaps must be a list of coverage gaps or \"unknown\"");
  const list: Exclude<LiveTapeGaps, string> = gaps;
  const { length } = list;
  let last = -1;
  for (let at = 0; at < length; at += 1) {
    const gap = list[at];
    if (typeof gap !== "object" || gap === null) throw new TypeError("a coverage gap must be an object");
    const { from, to } = gap;
    // Null is an open side. A missing one is a mistake, and it is refused here.
    last = Math.max(last, validateSlotRange({ from: from === null ? 0 : from, to: to === null ? NO_END : to }).to);
  }
  return last;
}

/** Null for an age that no clock can have given. */
function knownAge(ageMs: number): number | null {
  return Number.isFinite(ageMs) && ageMs >= 0 ? ageMs : null;
}

function isStale(ageMs: number | null, maxAgeMs: number): boolean {
  return ageMs === null || !(ageMs <= maxAgeMs);
}

/** The age of the newest update. Null unless a recent slot clock and both other clocks vouch for it. */
function updateAge({ sinceClockMs, sinceArrivalMs, sinceBlockMs, isHistory, maxAgeMs }: LiveTapeFacts): number | null {
  if (isHistory || isStale(knownAge(sinceClockMs), maxAgeMs)) return null;
  const arrivalAge = knownAge(sinceArrivalMs);
  if (arrivalAge === null || !Number.isFinite(sinceBlockMs) || sinceBlockMs < -MAX_BLOCK_AHEAD_MS) return null;
  return Math.max(arrivalAge, sinceBlockMs);
}

export function labelLiveTape(facts: LiveTapeFacts): LiveTapeFreshness {
  const { revision, maxAgeMs, gapSlot, oldestSlot, hasRows, awaiting, rolledBack } = facts;
  const ageMs = updateAge(facts);
  const clockAgeMs = knownAge(facts.sinceClockMs);
  const gapEnd = gapSlot < oldestSlot ? null : gapSlot === NO_END ? "open" : gapSlot;
  let label: LiveTapeLabel = "live";
  if (!hasRows && awaiting.length === 0 && rolledBack.length === 0) {
    label = gapEnd !== null || isStale(clockAgeMs, maxAgeMs) ? "unknown" : "empty";
  } else if (isStale(ageMs, maxAgeMs)) label = "stale";
  else if (gapEnd !== null) label = "partial";
  else if (rolledBack.length > 0) label = "rolled-back";
  else if (awaiting.length > 0) label = "awaiting";
  return Object.freeze({
    label, revision, ageMs, clockAgeMs, maxAgeMs, gapEnd,
    awaiting: Object.freeze([...awaiting]), rolledBack: Object.freeze([...rolledBack]),
  });
}

/**
 * The same label after more time without news, for a page that has heard nothing for elapsedMs. A page whose
 * connection died therefore turns stale by itself, and an empty one turns unknown. A negative or unknown elapsed time
 * leaves both ages unknown. The age of the slot clock decides only whether a tape is still empty. For an update, it was
 * enough that the clock was recent when the host made the label.
 */
export function ageLiveTapeFreshness(freshness: LiveTapeFreshness, elapsedMs: number): LiveTapeFreshness {
  const { label, revision, ageMs: before, clockAgeMs: clockBefore, maxAgeMs, gapEnd, awaiting, rolledBack } = freshness;
  const later = (age: number | null): number | null =>
    (age === null || !(elapsedMs >= 0) ? null : knownAge(age + elapsedMs));
  const ageMs = later(before);
  const clockAgeMs = later(clockBefore);
  let aged = label;
  if (label === "empty") aged = isStale(clockAgeMs, maxAgeMs) ? "unknown" : label;
  else if (label !== "unknown" && isStale(ageMs, maxAgeMs)) aged = "stale";
  return Object.freeze({ label: aged, revision, ageMs, clockAgeMs, maxAgeMs, gapEnd, awaiting, rolledBack });
}

/**
 * The label of every transaction that is in the snapshot, awaited or rolled back. A signature without an entry has
 * nothing to show. No row is live unless the snapshot and the label have the same revision. An older snapshot lacks
 * updates, and a newer one can hold a late copy that the label does not know. A gap leaves unfinalized rows up to its
 * end in doubt. A transaction that is known to be awaited or rolled back keeps that label in every case.
 */
export function liveTapeLabels(
  snapshot: Pick<LiveTapeSnapshot, "revision" | "rows">,
  freshness: LiveTapeFreshness,
): Readonly<Record<string, LiveTapeRowLabel>> {
  const { label, revision, gapEnd, awaiting, rolledBack } = freshness;
  const current = (label === "live" || label === "partial" || label === "awaiting" || label === "rolled-back")
    && snapshot.revision === revision;
  const isCovered = ({ slot, commitment }: LiveTapeRow): boolean =>
    gapEnd === null || commitment === "finalized" || (typeof gapEnd === "number" && slot > gapEnd);
  // Null-prototype record: no signature can reach Object.prototype.
  const labels: Record<string, LiveTapeRowLabel> = Object.create(null);
  for (const row of snapshot.rows) labels[row.signature] = current && isCovered(row) ? "live" : "stale";
  for (const signature of rolledBack) labels[signature] = "rolled-back";
  for (const signature of awaiting) labels[signature] = "awaiting";
  return Object.freeze(labels);
}

/** The level that proves a transaction's block again. */
export type LiveTapeProof = "confirmed" | "finalized";

interface AbandonedTransaction {
  readonly signature: string;
  /** The rollback abandoned the blocks above this slot, up to the one that held the transaction. */
  readonly above: number;
  readonly slot: number;
  /** Stronger than what the rollback took away. */
  readonly proof: LiveTapeProof;
  /** Not proven again since. */
  readonly open: boolean;
}

/** What the tape remembers about transactions that left it, so that a late copy of one is not called live. */
export interface DepartedTransactions {
  /** A rollback to this slot removed these transactions. */
  rolledBack(tracks: readonly CommitmentTrack[], above: number): void;
  /** The tape gave up a finalized transaction, for newer ones or because its block is too old. */
  finalizedLeft(signature: string): void;
  hasFinalizedLeft(signature: string): boolean;
  /** The proof that a new observation still lacks, if anything speaks against its block. */
  missingProof(track: CommitmentTrack): LiveTapeProof | undefined;
  /** The transaction is in a block that nothing speaks against. */
  proven(signature: string): void;
  /** Signatures not proven since their rollback, from blocks at or above this slot. */
  open(fromSlot: number): string[];
}

export function lacksProof(level: StreamCommitment, proof: LiveTapeProof): boolean {
  return level !== "finalized" && level !== proof;
}

/** Remembers the last `limit` transactions of each kind. */
export function createDepartedTransactions(limit: number): DepartedTransactions {
  let abandoned: readonly AbandonedTransaction[] = [];
  // Null-prototype record: no signature can reach Object.prototype.
  const finalized: Record<string, true> = Object.create(null);
  /** The same signatures, oldest first. */
  const finalizedOrder: string[] = [];

  function close(signatures: Readonly<Record<string, true>>): void {
    if (!abandoned.some(({ open, signature }) => open && signatures[signature] === true)) return;
    abandoned = abandoned.map((each) => (signatures[each.signature] === true ? { ...each, open: false } : each));
  }

  return {
    rolledBack(tracks, above) {
      const again: Record<string, true> = Object.create(null);
      for (const { signature } of tracks) again[signature] = true;
      close(again);
      const added = tracks.map(({ signature, slot, level }): AbandonedTransaction =>
        ({ signature, above, slot, proof: level === "processed" ? "confirmed" : "finalized", open: true }));
      abandoned = [...abandoned, ...added].slice(-limit);
    },

    finalizedLeft(signature) {
      if (finalized[signature] === true) return;
      finalized[signature] = true;
      finalizedOrder.push(signature);
      if (finalizedOrder.length > limit) delete finalized[finalizedOrder.shift()!];
    },

    hasFinalizedLeft(signature) {
      return finalized[signature] === true;
    },

    missingProof({ signature, slot, level }) {
      if (level === "finalized") return undefined;
      // It is final in the block that the tape gave up. Any other block that holds it is on a dead fork.
      let proof: LiveTapeProof | undefined = finalized[signature] === true ? "finalized" : undefined;
      for (const each of abandoned) {
        if (slot > each.slot || (slot <= each.above && signature !== each.signature)) continue;
        if (proof !== "finalized") proof = each.proof;
      }
      return proof !== undefined && lacksProof(level, proof) ? proof : undefined;
    },

    proven(signature) {
      const found: Record<string, true> = Object.create(null);
      found[signature] = true;
      close(found);
    },

    open(fromSlot) {
      return abandoned.filter(({ open, slot }) => open && slot >= fromSlot).map(({ signature }) => signature);
    },
  };
}
