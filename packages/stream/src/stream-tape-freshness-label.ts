/**
 * Freshness labels for the live trade tape. They tell a page what it may call live.
 *
 * LiveTape.freshness(maxAgeMs) gives the whole tape one label. The first one that is true wins:
 *
 *   empty         no row, and nothing is awaited or rolled back.
 *   stale         the last update is older than maxAgeMs, or its age is unknown.
 *   rolled-back   the block of a transaction was abandoned, and nothing has proven it again.
 *   awaiting      a transaction landed in another block, which has not been read yet.
 *   live          none of these.
 *
 * liveTapeLabels gives each transaction its own label, so a rollback marks only the rows that it affects.
 *
 * An update is new evidence that adds or changes a row. These are not updates, so none of them makes a stale tape
 * live: a clock notice, a repeat, a refused or ignored input, a row that leaves, a copy from an abandoned block, and
 * history (a block more than maxUnfinalizedSlots behind the newest one). The tape cannot tell a quiet market from a
 * dead trade subscription, so both read stale. A page shows ageMs to say how long nothing has changed.
 *
 * A label describes the rows of its own revision only. Under any other label no row is live. It can be a late copy
 * that the label does not list yet. So the host takes the updates and the label in one turn, and sends both in the same
 * message. If it sends them apart, the rows read stale in between. Time passes without an update, so the host does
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
import type { LiveTapeSnapshot } from "./stream-live-tape.js";

export type LiveTapeRowLabel = "live" | "stale" | "awaiting" | "rolled-back";
export type LiveTapeLabel = LiveTapeRowLabel | "empty";

/** Plain JSON data, frozen. */
export interface LiveTapeFreshness {
  readonly label: LiveTapeLabel;
  /** The snapshot revision that this describes. It says nothing about the rows of another one. */
  readonly revision: number;
  /** Milliseconds since the last update. Null when that is unknown: no update yet, or the clock was set back. */
  readonly ageMs: number | null;
  /** The age limit. An age equal to it is not stale. */
  readonly maxAgeMs: number;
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
  /** Not a number when there was no update yet. */
  readonly ageMs: number;
  readonly maxAgeMs: number;
  readonly hasRows: boolean;
  readonly awaiting: readonly string[];
  readonly rolledBack: readonly string[];
}

/** Null for an age that no clock can have given. */
function knownAge(ageMs: number): number | null {
  return Number.isFinite(ageMs) && ageMs >= 0 ? ageMs : null;
}

function isStale(ageMs: number | null, maxAgeMs: number): boolean {
  return ageMs === null || !(ageMs <= maxAgeMs);
}

export function labelLiveTape(facts: LiveTapeFacts): LiveTapeFreshness {
  const { revision, maxAgeMs, hasRows, awaiting, rolledBack } = facts;
  const ageMs = knownAge(facts.ageMs);
  let label: LiveTapeLabel = "live";
  if (!hasRows && awaiting.length === 0 && rolledBack.length === 0) label = "empty";
  else if (isStale(ageMs, maxAgeMs)) label = "stale";
  else if (rolledBack.length > 0) label = "rolled-back";
  else if (awaiting.length > 0) label = "awaiting";
  return Object.freeze({
    label, revision, ageMs, maxAgeMs, awaiting: Object.freeze([...awaiting]), rolledBack: Object.freeze([...rolledBack]),
  });
}

/**
 * The same label after more time without news, for a page that has heard nothing for elapsedMs. A page whose
 * connection died therefore turns stale by itself. A negative or unknown elapsed time leaves the age unknown.
 */
export function ageLiveTapeFreshness(freshness: LiveTapeFreshness, elapsedMs: number): LiveTapeFreshness {
  const { label, revision, ageMs: before, maxAgeMs, awaiting, rolledBack } = freshness;
  const ageMs = before === null || !(elapsedMs >= 0) ? null : knownAge(before + elapsedMs);
  const aged = label !== "empty" && isStale(ageMs, maxAgeMs) ? "stale" : label;
  return Object.freeze({ label: aged, revision, ageMs, maxAgeMs, awaiting, rolledBack });
}

/**
 * The label of every transaction that is in the snapshot, awaited or rolled back. A signature without an entry has
 * nothing to show. No row is live unless the snapshot and the label have the same revision. An older snapshot lacks
 * updates, and a newer one can hold a late copy that the label does not know.
 */
export function liveTapeLabels(
  snapshot: Pick<LiveTapeSnapshot, "revision" | "rows">,
  freshness: LiveTapeFreshness,
): Readonly<Record<string, LiveTapeRowLabel>> {
  const { label, revision, awaiting, rolledBack } = freshness;
  const current = (label === "live" || label === "awaiting" || label === "rolled-back") && snapshot.revision === revision;
  // Null-prototype record: no signature can reach Object.prototype.
  const labels: Record<string, LiveTapeRowLabel> = Object.create(null);
  for (const { signature } of snapshot.rows) labels[signature] = current ? "live" : "stale";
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
