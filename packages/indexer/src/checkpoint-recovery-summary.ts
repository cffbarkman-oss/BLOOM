/**
 * Recovery summary over a log of bounded checkpointed batches.
 *
 * One batch only knows the checkpoint it resumed from. It cannot see that the store was rewound
 * before it ran. It also cannot see that its cursor skipped a transaction which no batch committed.
 * `summarizeCheckpointRecovery` reads the attempts in order and checks each against the ones before:
 * - Every stored text decodes to a canonical checkpoint within the bound.
 * - Each attempt starts from the text the attempt before it left. The position never goes back.
 * - The stored text moves only to the exact checkpoint `runBoundedCheckpointedBatch` writes.
 * - No signature is indexed twice. No commit covers a signature that was never indexed.
 *
 * A log that breaks a rule is refused with an error, never summarised. The summary keeps open cases
 * apart: work still to come, holes in the feed and older transactions.
 *
 * Pure: it opens no store and mutates nothing. The host records each attempt and passes the log in.
 */

import {
  CheckpointError,
  advanceCheckpoint,
  decodeCheckpoint,
  encodeCheckpoint,
  pendingAfter,
  type CheckpointTransaction,
  type IndexerCheckpoint,
  type ResumeCursor,
} from "./checkpoint.js";
import { CheckpointLimitError, MAX_SLOT_SIGNATURES, withoutRepeats, type CheckpointBoundOptions } from "./checkpoint-file.js";

/** One `runBoundedCheckpointedBatch` call as the host saw it, whether it returned or threw. */
export interface RecoveryAttempt {
  /** The stored text before the attempt; null when no checkpoint was ever written. */
  readonly before: string | null;
  /** Everything handed to the batch, repeats included. */
  readonly transactions: readonly CheckpointTransaction[];
  /**
   * Signatures the sink finished in this attempt for the first time. A transaction that yields no
   * event counts too. A replay that the sink dropped as already known does not.
   */
  readonly indexed: readonly string[];
  /** The stored text after the attempt. The text decides whether it committed, not the outcome. */
  readonly after: string | null;
}

export type CheckpointRecoveryErrorCode =
  /** The position went back: a lower slot, a dropped signature or a lost checkpoint. */
  | "cursor-regressed"
  /** An attempt starts from another text than the last one left: a second writer or a gap in the log. */
  | "broken-chain"
  /** The stored text moved, but not to the checkpoint this batch writes. */
  | "wrong-commit"
  /** A signature was indexed again after it was already indexed or committed. */
  | "indexed-twice"
  /** A signature was indexed by an attempt that had no such transaction pending. */
  | "not-pending"
  /** A commit covers a signature that no attempt indexed, so resuming would lose it. */
  | "committed-unindexed";

/** A log that breaks a recovery guarantee. `attempt` is its zero-based index in the log. */
export class CheckpointRecoveryError extends Error {
  constructor(readonly code: CheckpointRecoveryErrorCode, readonly attempt: number, message: string) {
    super("attempt " + (attempt + 1) + ": " + message);
    this.name = "CheckpointRecoveryError";
  }
}

/** Where a transaction sits, enough to fetch it again. */
export interface RecoveryPosition {
  readonly slot: number;
  readonly signature: string;
}

export interface CheckpointRecoverySummary {
  /**
   * - "caught-up": nothing this log can judge was lost, and nothing waits for a commit.
   * - "outstanding": some wait for a commit. The next batch delivers them if offered again.
   * - "missed": the cursor passed some that were never indexed. No later batch delivers those.
   */
  readonly status: "caught-up" | "outstanding" | "missed";
  /** Attempts in the log: committed + interrupted + idle. */
  readonly attempts: number;
  /** Attempts that moved the checkpoint. */
  readonly committed: number;
  /** Attempts with pending work that left the checkpoint as it was. */
  readonly interrupted: number;
  /** Attempts with nothing pending. */
  readonly idle: number;
  /** Transactions handed in over all attempts: pending + skipped + repeated. */
  readonly received: number;
  /** Transactions after the cursor, summed over all attempts. */
  readonly pending: number;
  /** Transactions the cursor left out, summed over all attempts. */
  readonly skipped: number;
  /** Later copies of a signature inside one attempt. */
  readonly repeated: number;
  /** Distinct signatures indexed in this log, each exactly once. */
  readonly indexed: number;
  /** How often an indexed signature was pending again. The sink has to drop these by event id. */
  readonly replayed: number;
  /** The cursor the first attempt resumed from. */
  readonly start: ResumeCursor;
  /** The cursor the next attempt resumes from. */
  readonly end: ResumeCursor;
  /** Still after the end cursor and in no commit, by slot and then signature. */
  readonly outstanding: readonly RecoveryPosition[];
  /** Behind the end cursor, never committed and never indexed, by slot and then signature. `recordCheckpointHoles` takes these. */
  readonly missed: readonly RecoveryPosition[];
  /**
   * Distinct transactions older than the start checkpoint. The checkpoint contract treats them as
   * processed. This log holds no evidence for that. They never count as indexed or missed.
   */
  readonly unverified: number;
}

function boundOf(bounds: CheckpointBoundOptions): number {
  const limit = bounds.maxSlotSignatures ?? MAX_SLOT_SIGNATURES;
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("maxSlotSignatures must be a positive safe integer");
  return limit;
}

/** Decodes one stored text. The refusal keeps its class and code and gains the place in the log. */
function load(text: string | null, where: string, limit: number): IndexerCheckpoint | null {
  if (text === null) return null;
  let checkpoint: IndexerCheckpoint;
  try {
    checkpoint = decodeCheckpoint(text);
  } catch (error) {
    throw error instanceof CheckpointError ? new CheckpointError(error.code, where + ": " + error.message) : error;
  }
  const count = checkpoint.slotSignatures.length;
  if (count > limit) {
    const message = where + ": slot " + checkpoint.slot + " lists " + count + " processed signatures; the bound is " + limit;
    throw new CheckpointLimitError("slot-signatures-over-limit", limit, count, message);
  }
  return checkpoint;
}

/** Whether resuming from `to` could deliver something `from` already covers. */
function isBehind(from: IndexerCheckpoint | null, to: IndexerCheckpoint | null): boolean {
  if (from === null) return false;
  if (to === null || to.slot < from.slot) return true;
  if (to.slot > from.slot) return false;
  const listed = new Set(to.slotSignatures);
  return from.slotSignatures.some((signature) => !listed.has(signature));
}

function cursorOf(checkpoint: IndexerCheckpoint | null): ResumeCursor {
  return checkpoint === null ? { kind: "start" } : { kind: "after", checkpoint };
}

function placeOf(checkpoint: IndexerCheckpoint | null): string {
  return checkpoint === null ? "no checkpoint" : "slot " + checkpoint.slot + " signature " + checkpoint.signature;
}

/** Reads each field once. A missing list is unknown, and unknown is not the same as empty. */
function readAttempt(value: unknown, index: number): RecoveryAttempt {
  const refused = (why: string) => new TypeError("attempt " + (index + 1) + " " + why);
  if (value === null || typeof value !== "object") throw refused("is not an object");
  const { before, transactions, indexed, after } = value as RecoveryAttempt;
  if (!Array.isArray(transactions)) throw refused("has no transactions list");
  if (!Array.isArray(indexed)) throw refused("has no indexed list");
  return { before, transactions, indexed, after };
}

function inOrder(a: RecoveryPosition, b: RecoveryPosition): number {
  return a.slot - b.slot || (a.signature < b.signature ? -1 : 1);
}

/**
 * Checks a log of batch attempts on one store and totals what they did.
 *
 * The log holds every attempt in order. It begins at the first attempt ever or right after a commit,
 * so nothing was indexed but uncommitted before it. Pass the bound the next batch will run under. A
 * raised bound may follow attempts that a lower one refused.
 *
 * Throws a CheckpointRecoveryError when attempts contradict each other. A stored text that is not a
 * valid checkpoint gets the codec's CheckpointError. So does a transaction that cannot be ordered, or
 * one that the log puts at two slots. A slot list over the bound gets a CheckpointLimitError. An
 * empty log is a TypeError, because it says nothing about the store.
 */
export function summarizeCheckpointRecovery(
  attempts: readonly RecoveryAttempt[],
  bounds: CheckpointBoundOptions = {},
): CheckpointRecoverySummary {
  const limit = boundOf(bounds);
  if (!Array.isArray(attempts) || attempts.length === 0) throw new TypeError("a recovery log needs at least one attempt");

  let first: IndexerCheckpoint | null = null;
  // The stored text and its checkpoint as the attempts so far left them.
  let text: string | null = null;
  let current: IndexerCheckpoint | null = null;
  const slotOf = new Map<string, number>();
  const covered = new Set<string>();
  const done = new Set<string>();
  const count = { committed: 0, interrupted: 0, idle: 0, received: 0, pending: 0, skipped: 0, repeated: 0, replayed: 0 };

  for (let i = 0; i < attempts.length; i += 1) {
    const { before, transactions, indexed, after } = readAttempt(attempts[i], i);
    const broken = (code: CheckpointRecoveryErrorCode, why: string) => new CheckpointRecoveryError(code, i, why);
    const label = "attempt " + (i + 1);

    if (i === 0) {
      first = load(before, label + " start", limit);
      text = before;
      current = first;
      if (first !== null) {
        for (const signature of first.slotSignatures) {
          slotOf.set(signature, first.slot);
          covered.add(signature);
        }
      }
    } else if (before !== text) {
      const found = load(before, label + " start", limit);
      const code = isBehind(current, found) ? "cursor-regressed" : "broken-chain";
      throw broken(code, "it starts from " + placeOf(found) + ", but the attempt before it left " + placeOf(current));
    }

    const once = withoutRepeats(transactions);
    for (const { signature, slot } of once) {
      const known = slotOf.get(signature);
      if (known !== undefined && known !== slot) {
        throw new CheckpointError("invalid-transaction", label + ": signature " + signature + " is at slot " + slot + " here but at slot " + known + " earlier");
      }
      slotOf.set(signature, slot);
    }
    const pending = pendingAfter(cursorOf(current), once);
    const offered = new Set(pending.map((tx) => tx.signature));
    count.received += transactions.length;
    count.repeated += transactions.length - once.length;
    count.skipped += once.length - pending.length;
    count.pending += pending.length;
    for (const signature of offered) if (done.has(signature)) count.replayed += 1;

    for (const signature of indexed) {
      if (done.has(signature) || covered.has(signature)) throw broken("indexed-twice", "signature " + String(signature) + " was already indexed");
      if (!offered.has(signature)) throw broken("not-pending", "signature " + String(signature) + " was indexed but not pending");
      done.add(signature);
    }

    if (after === text) {
      count[pending.length === 0 ? "idle" : "interrupted"] += 1;
      continue;
    }
    const next = load(after, label + " end", limit);
    if (isBehind(current, next)) throw broken("cursor-regressed", "it moved the checkpoint from " + placeOf(current) + " back to " + placeOf(next));
    const expected = advanceCheckpoint(current, pending);
    if (expected === null || encodeCheckpoint(expected) !== after) {
      throw broken("wrong-commit", "it stored " + placeOf(next) + ", but its batch ends at " + placeOf(expected));
    }
    for (const signature of offered) {
      if (!done.has(signature)) throw broken("committed-unindexed", "signature " + signature + " was committed but never indexed");
      covered.add(signature);
    }
    text = after;
    current = next;
    count.committed += 1;
  }

  const outstanding: RecoveryPosition[] = [];
  const missed: RecoveryPosition[] = [];
  let unverified = 0;
  for (const [signature, slot] of slotOf) {
    if (covered.has(signature)) continue;
    if (first !== null && slot < first.slot) unverified += 1;
    // `covered` holds the whole signature list of the current slot, so this one is still pending.
    else if (current === null || slot >= current.slot) outstanding.push(Object.freeze({ slot, signature }));
    else if (!done.has(signature)) missed.push(Object.freeze({ slot, signature }));
  }

  return Object.freeze({
    status: missed.length > 0 ? "missed" : outstanding.length > 0 ? "outstanding" : "caught-up",
    attempts: attempts.length,
    ...count,
    indexed: done.size,
    start: cursorOf(first),
    end: cursorOf(current),
    outstanding: Object.freeze(outstanding.sort(inOrder)),
    missed: Object.freeze(missed.sort(inOrder)),
    unverified,
  });
}
