/**
 * Commitment promotion per transaction signature.
 *
 * A Solana transaction is reported at three commitment levels: processed (one node saw it in a
 * block, which can still be on a dead fork), confirmed (a supermajority voted on the block) and
 * finalized (the block is rooted). Consumers that act on an event need to know which of these it
 * has reached, and must never see that level move backwards.
 *
 * This module is a pure state machine over typed notices:
 *
 *   status notice   a signature was observed at a level, in a slot, at an observed chain slot
 *   clock notice    the observed chain slot advanced; pending signatures may expire
 *
 * Rules:
 *
 *   - Levels only move up: processed -> confirmed -> finalized. A lower level after a higher one is
 *     refused with a typed `demotion` refusal and the track is left as it was.
 *   - Finalized is terminal. Its slot is fixed; a notice for another slot is refused.
 *   - A signature that is not finalized within `maxUnfinalizedSlots` observed slots of its first
 *     notice becomes `dropped`. Dropped is terminal and explicit: it means "not finalized within the
 *     bound", never "did not execute". A later notice for a dropped signature is refused with
 *     `after-drop`, so the caller has to reconcile it instead of the machine silently reviving it.
 *
 * Nothing here reads the network, signs or moves funds. A notice is only as good as its source;
 * this module orders notices, it does not prove finality on its own.
 */

export type CommitmentLevel = "processed" | "confirmed" | "finalized";

/** A signature observed at a commitment level. */
export interface CommitmentStatusNotice {
  kind: "status";
  signature: string;
  level: CommitmentLevel;
  /** Slot of the block that holds the transaction, as the notice reports it. */
  slot: number;
  /** Chain slot at which the notice was observed: the expiry clock, never wall time. */
  observedSlot: number;
}

/** The observed chain slot advanced; used to expire signatures that never finalize. */
export interface CommitmentClockNotice {
  kind: "clock";
  observedSlot: number;
}

export type CommitmentNotice = CommitmentStatusNotice | CommitmentClockNotice;

export interface CommitmentPolicy {
  /**
   * A signature still unfinalized when the observed slot is more than this many slots past its
   * first notice is dropped. A positive safe integer.
   */
  maxUnfinalizedSlots: number;
}

/** pending: processed or confirmed, still tracked. finalized and dropped are terminal. */
export type CommitmentPhase = "pending" | "finalized" | "dropped";

export interface CommitmentTrack {
  signature: string;
  phase: CommitmentPhase;
  /** Highest level reached. For a dropped track, the level it had when it was dropped. */
  level: CommitmentLevel;
  /** Block slot reported at `level`. */
  slot: number;
  /** Observed chain slot of the first notice; expiry counts from here. */
  firstObservedSlot: number;
  /** Observed chain slot at which the track became finalized or dropped. */
  settledAtSlot?: number;
  /** Set only when dropped. */
  dropReason?: "not-finalized-within-bound";
}

export type CommitmentRefusal =
  | { code: "invalid-notice"; message: string }
  | { code: "demotion"; signature: string; from: CommitmentLevel; to: CommitmentLevel; message: string }
  | { code: "slot-conflict"; signature: string; level: CommitmentLevel; slot: number; noticeSlot: number; message: string }
  | { code: "after-drop"; signature: string; level: CommitmentLevel; droppedAtSlot: number; message: string };

/** tracked: first notice. promoted: level went up. unchanged: duplicate or no-op. dropped: expired. */
export type CommitmentChange = "tracked" | "promoted" | "unchanged" | "dropped";

export type CommitmentStep =
  | { ok: true; track: CommitmentTrack; change: CommitmentChange }
  | { ok: false; refusal: CommitmentRefusal; track: CommitmentTrack | undefined };

const RANK: Readonly<Record<CommitmentLevel, number>> = { processed: 0, confirmed: 1, finalized: 2 };

function isOrdinal(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isLevel(value: unknown): value is CommitmentLevel {
  return value === "processed" || value === "confirmed" || value === "finalized";
}

function checkPolicy(policy: CommitmentPolicy): void {
  const bound = policy.maxUnfinalizedSlots;
  if (!Number.isSafeInteger(bound) || bound <= 0) {
    throw new RangeError("maxUnfinalizedSlots must be a positive safe integer, got " + String(bound));
  }
}

function noticeProblem(notice: CommitmentStatusNotice): string | undefined {
  if (typeof notice.signature !== "string" || notice.signature.length === 0) return "a status notice needs a signature";
  if (!isLevel(notice.level)) return "unknown commitment level: " + String(notice.level);
  if (!isOrdinal(notice.slot)) return "slot must be a nonnegative safe integer";
  if (!isOrdinal(notice.observedSlot)) return "observedSlot must be a nonnegative safe integer";
  return undefined;
}

function invalid(message: string, track: CommitmentTrack | undefined): CommitmentStep {
  return { ok: false, refusal: { code: "invalid-notice", message }, track };
}

function expired(track: CommitmentTrack, observedSlot: number, policy: CommitmentPolicy): boolean {
  return track.phase === "pending" && observedSlot - track.firstObservedSlot > policy.maxUnfinalizedSlots;
}

function drop(track: CommitmentTrack, observedSlot: number): CommitmentTrack {
  return { ...track, phase: "dropped", settledAtSlot: observedSlot, dropReason: "not-finalized-within-bound" };
}

/**
 * Applies one status notice to one signature's track (undefined when the signature is new).
 * Never mutates its input. A refusal returns the track unchanged.
 */
export function stepCommitment(
  track: CommitmentTrack | undefined,
  notice: CommitmentStatusNotice,
  policy: CommitmentPolicy,
): CommitmentStep {
  checkPolicy(policy);
  const problem = noticeProblem(notice);
  if (problem !== undefined) return invalid(problem, track);
  const { signature, level, slot, observedSlot } = notice;

  if (track === undefined) {
    const first: CommitmentTrack = level === "finalized"
      ? { signature, phase: "finalized", level, slot, firstObservedSlot: observedSlot, settledAtSlot: observedSlot }
      : { signature, phase: "pending", level, slot, firstObservedSlot: observedSlot };
    return { ok: true, track: first, change: "tracked" };
  }
  if (track.signature !== signature) {
    return invalid("notice for " + signature + " applied to the track of " + track.signature, track);
  }
  if (track.phase === "dropped") {
    return {
      ok: false,
      track,
      refusal: {
        code: "after-drop",
        signature,
        level,
        droppedAtSlot: track.settledAtSlot ?? observedSlot,
        message: "signature was dropped unfinalized; a later " + level + " notice needs reconciliation",
      },
    };
  }
  if (RANK[level] < RANK[track.level]) {
    return {
      ok: false,
      track,
      refusal: {
        code: "demotion",
        signature,
        from: track.level,
        to: level,
        message: "commitment never moves down: " + track.level + " -> " + level,
      },
    };
  }
  // A processed block can sit on a dead fork, so promotion out of processed may move the slot.
  // Confirmed and finalized slots are fixed.
  const slotMayMove = level !== track.level && track.level === "processed";
  if (slot !== track.slot && !slotMayMove) {
    return {
      ok: false,
      track,
      refusal: {
        code: "slot-conflict",
        signature,
        level: track.level,
        slot: track.slot,
        noticeSlot: slot,
        message: "a " + level + " notice reports slot " + slot + " but the " + track.level
          + " track holds slot " + track.slot,
      },
    };
  }

  if (level === track.level) {
    return expired(track, observedSlot, policy)
      ? { ok: true, track: drop(track, observedSlot), change: "dropped" }
      : { ok: true, track, change: "unchanged" };
  }
  if (level === "finalized") {
    return { ok: true, track: { ...track, phase: "finalized", level, slot, settledAtSlot: observedSlot }, change: "promoted" };
  }
  const promoted: CommitmentTrack = { ...track, level, slot };
  return expired(promoted, observedSlot, policy)
    ? { ok: true, track: drop(promoted, observedSlot), change: "dropped" }
    : { ok: true, track: promoted, change: "promoted" };
}

/** Drops a pending track whose bound has passed at `observedSlot`; anything else is unchanged. */
export function expireCommitment(track: CommitmentTrack, observedSlot: number, policy: CommitmentPolicy): CommitmentStep {
  checkPolicy(policy);
  if (!isOrdinal(observedSlot)) return invalid("observedSlot must be a nonnegative safe integer", track);
  return expired(track, observedSlot, policy)
    ? { ok: true, track: drop(track, observedSlot), change: "dropped" }
    : { ok: true, track, change: "unchanged" };
}

/** Tracks keyed by signature. */
export type CommitmentBook = Readonly<Record<string, CommitmentTrack>>;

export interface CommitmentBookStep {
  /** The input book when nothing changed, otherwise a new book; the input is never mutated. */
  book: CommitmentBook;
  changes: Array<{ signature: string; change: Exclude<CommitmentChange, "unchanged">; track: CommitmentTrack }>;
  refusals: CommitmentRefusal[];
}

/** Applies one notice to every signature it concerns. */
export function applyCommitmentNotice(book: CommitmentBook, notice: CommitmentNotice, policy: CommitmentPolicy): CommitmentBookStep {
  checkPolicy(policy);
  const changes: CommitmentBookStep["changes"] = [];
  const refusals: CommitmentRefusal[] = [];
  const results: Array<[string, CommitmentStep]> = [];

  if (notice.kind === "status") {
    const signature = notice.signature;
    const current = typeof signature === "string" && Object.hasOwn(book, signature) ? book[signature] : undefined;
    results.push([signature, stepCommitment(current, notice, policy)]);
  } else if (notice.kind === "clock") {
    if (!isOrdinal(notice.observedSlot)) {
      return { book, changes, refusals: [{ code: "invalid-notice", message: "observedSlot must be a nonnegative safe integer" }] };
    }
    for (const signature of Object.keys(book).sort()) {
      results.push([signature, expireCommitment(book[signature]!, notice.observedSlot, policy)]);
    }
  } else {
    return { book, changes, refusals: [{ code: "invalid-notice", message: "unknown notice kind" }] };
  }

  let next: Record<string, CommitmentTrack> | undefined;
  for (const [signature, step] of results) {
    if (!step.ok) {
      refusals.push(step.refusal);
      continue;
    }
    if (step.change === "unchanged") continue;
    next ??= Object.assign(Object.create(null) as Record<string, CommitmentTrack>, book);
    next[signature] = step.track;
    changes.push({ signature, change: step.change, track: step.track });
  }
  return { book: next ?? book, changes, refusals };
}
