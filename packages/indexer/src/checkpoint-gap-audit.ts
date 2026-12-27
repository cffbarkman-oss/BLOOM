/**
 * Pre-flight health check for the next indexer batch.
 *
 * `summarizeIndexerCheckpointHealth` takes what an indexer holds before it processes anything: the
 * stored checkpoint text and the transactions its feed delivered. It walks the steps of
 * `runBoundedCheckpointedBatch` (resumeCursor, withoutRepeats, pendingAfter, advanceCheckpoint) with
 * no store and no callback. The report holds the counts and the checkpoint that batch would end on.
 *
 * It also refuses two things that the batch itself lets pass:
 * - A transaction below the cursor slot. The batch drops it as processed. The checkpoint lists only
 *   the signatures of its own slot, so nothing here proves that it was.
 * - A stored checkpoint behind the last committed one, such as a restored backup. The batch would
 *   resume from it and deliver committed transactions a second time.
 *
 * Bad evidence is a "refused" report, not an exception, and the first failed check ends the audit.
 * A field that no check reached is null, so an unknown count never reads as zero.
 *
 * "consistent" does not mean complete. A batch cannot show a transaction that the feed left out.
 * `overlap` says what is known about the seam between the cursor and the batch.
 *
 * Pure: it opens no store, changes no input and has no clock. It is async because resumeCursor is.
 */

import { MAX_SLOT_SIGNATURES, withoutRepeats, type CheckpointBoundOptions } from "./checkpoint-file.js";
import {
  CheckpointError,
  advanceCheckpoint,
  decodeCheckpoint,
  encodeCheckpoint,
  pendingAfter,
  resumeCursor,
  type CheckpointErrorCode,
  type CheckpointTransaction,
  type IndexerCheckpoint,
  type ResumeCursor,
} from "./checkpoint.js";

export interface CheckpointHealthInput extends CheckpointBoundOptions {
  /** The stored text the next batch resumes from; null when no checkpoint was ever written. */
  readonly stored: string | null;
  /** Everything the feed delivered for the next batch, before any filter. */
  readonly transactions: readonly CheckpointTransaction[];
  /**
   * The latest checkpoint the host knows was committed, for example `checkpoint` in the last batch
   * result. Null when it knows that none was. Leave it out when the host does not know.
   */
  readonly lastCommitted?: IndexerCheckpoint | null;
}

/** The input a refusal is about. "next" is the checkpoint the batch would end on. */
export type CheckpointHealthSource = "stored" | "last-committed" | "batch" | "next";

export type CheckpointHealthCode =
  /** The package's own refusal: corrupt, unsupported-version or invalid-transaction. */
  | CheckpointErrorCode
  /** A checkpoint slot lists more signatures than the bound. */
  | "slot-signatures-over-limit"
  /** The stored checkpoint is not at or after the last committed one. */
  | "cursor-regression"
  /** The batch goes back to a slot below the cursor. */
  | "slot-regression"
  /** There is no transaction list. An unknown batch is not an empty one. */
  | "batch-missing";

export interface CheckpointHealthRefusal {
  readonly source: CheckpointHealthSource;
  readonly code: CheckpointHealthCode;
  readonly detail: string;
}

/** How the delivered transactions divide: delivered = repeated + covered + below + pending. */
export interface CheckpointHealthCounts {
  readonly delivered: number;
  /** Later copies of a signature inside the batch, stripped first. */
  readonly repeated: number;
  /** Transactions that the cursor slot already lists. */
  readonly covered: number;
  /** Transactions below the cursor slot. Any of these makes the report "refused". */
  readonly below: number;
  /** Transactions after the cursor: what the batch callback would receive. */
  readonly pending: number;
}

export interface CheckpointHealth {
  /** "consistent" when every check passed. Read `overlap` too before calling the feed complete. */
  readonly status: "consistent" | "refused";
  /** The first failed check; null exactly when the status is "consistent". */
  readonly refusal: CheckpointHealthRefusal | null;
  /** Where the batch resumes. Null when the stored text was refused, which is not a fresh start. */
  readonly cursor: ResumeCursor | null;
  /**
   * The stored checkpoint against the last committed one. "not-checked" when the host gave none or
   * one of the two is invalid. "ahead" is normal after a crash between a commit and its record.
   */
  readonly lineage: "not-checked" | "unchanged" | "ahead" | "behind";
  /**
   * The seam between cursor and batch:
   * - "no-cursor": a fresh start, so there is nothing to join.
   * - "observed": the batch holds a transaction that the cursor lists, so the feed reached back to it.
   * - "unknown": it holds none. Transactions between the two may be missing.
   */
  readonly overlap: "no-cursor" | "observed" | "unknown";
  /** Null until the batch passed validation. */
  readonly counts: CheckpointHealthCounts | null;
  /**
   * Length of the last signature list held against the bound: the stored one, then the one the batch
   * ends on. It is 0 without a checkpoint, and null when the stored text was refused.
   */
  readonly slotSignatures: number | null;
  readonly maxSlotSignatures: number;
  /** The checkpoint after the batch. Null when refused, or when a fresh start had no transactions. */
  readonly next: IndexerCheckpoint | null;
}

/** Turns the package's own refusal into a report entry. Any other error is a bug and is rethrown. */
function refusalFrom(source: CheckpointHealthSource, error: unknown): CheckpointHealthRefusal {
  if (!(error instanceof CheckpointError)) throw error;
  return { source, code: error.code, detail: error.message };
}

function overLimit(source: CheckpointHealthSource, checkpoint: IndexerCheckpoint, limit: number): CheckpointHealthRefusal {
  const detail = "slot " + checkpoint.slot + " would list " + checkpoint.slotSignatures.length + " processed signatures; the bound is " + limit;
  return { source, code: "slot-signatures-over-limit", detail };
}

function placeOf(checkpoint: IndexerCheckpoint | null): string {
  return checkpoint === null ? "no checkpoint" : "slot " + checkpoint.slot + " with " + checkpoint.slotSignatures.length + " signatures";
}

/**
 * Whether `found` can be the committed checkpoint `known` or a later one. Every batch that moves a
 * checkpoint inside its slot adds a signature and keeps the others. So a lost signature, or another
 * `until` signature over the same list, is not progress and counts as behind.
 */
function lineageOf(known: IndexerCheckpoint | null, found: IndexerCheckpoint | null): "unchanged" | "ahead" | "behind" {
  if (known === null) return found === null ? "unchanged" : "ahead";
  if (found === null || found.slot < known.slot) return "behind";
  if (found.slot > known.slot) return "ahead";
  const listed = new Set(found.slotSignatures);
  if (!known.slotSignatures.every((signature) => listed.has(signature))) return "behind";
  if (listed.size > known.slotSignatures.length) return "ahead";
  return found.signature === known.signature ? "unchanged" : "behind";
}

/**
 * Reports what the next `runBoundedCheckpointedBatch` would do with this checkpoint and batch, under
 * the same bound, and whether both can be trusted. Rejects only for a bound that is not a positive
 * safe integer, with the RangeError the batch throws for it.
 */
export async function summarizeIndexerCheckpointHealth(input: CheckpointHealthInput): Promise<CheckpointHealth> {
  const { stored, transactions, lastCommitted } = input;
  const limit = input.maxSlotSignatures ?? MAX_SLOT_SIGNATURES;
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("maxSlotSignatures must be a positive safe integer");
  // Copied before the first await: a feed still filling its list must not change the counts.
  const delivered = Array.isArray(transactions) ? [...transactions] : null;

  let known: Omit<CheckpointHealth, "status" | "refusal"> = {
    cursor: null, lineage: "not-checked", overlap: "unknown", counts: null, slotSignatures: null, maxSlotSignatures: limit, next: null,
  };
  const refused = (refusal: CheckpointHealthRefusal): CheckpointHealth =>
    Object.freeze({ status: "refused", refusal: Object.freeze(refusal), ...known });

  // The stored checkpoint, by the package's own resume path.
  let cursor: ResumeCursor;
  try {
    cursor = await resumeCursor({
      read: () => stored,
      write: () => {
        throw new Error("the checkpoint audit never writes");
      },
    });
  } catch (error) {
    return refused(refusalFrom("stored", error));
  }
  const from = cursor.kind === "after" ? cursor.checkpoint : null;
  known = { ...known, cursor, overlap: from === null ? "no-cursor" : "unknown", slotSignatures: from === null ? 0 : from.slotSignatures.length };

  if (lastCommitted !== undefined) {
    let last: IndexerCheckpoint | null;
    try {
      // The codec checks a hand-held object the way it checks stored text, version included.
      last = lastCommitted === null ? null : decodeCheckpoint(encodeCheckpoint(lastCommitted));
    } catch (error) {
      return refused(refusalFrom("last-committed", error));
    }
    const lineage = lineageOf(last, from);
    known = { ...known, lineage };
    if (lineage === "behind") {
      const detail = "the store holds " + placeOf(from) + ", which does not continue the last commit, " + placeOf(last);
      return refused({ source: "stored", code: "cursor-regression", detail });
    }
  }
  if (from !== null && from.slotSignatures.length > limit) return refused(overLimit("stored", from, limit));

  // The batch, divided the way the runner divides it.
  if (delivered === null) return refused({ source: "batch", code: "batch-missing", detail: "the batch is not a list of transactions" });
  let once: CheckpointTransaction[];
  try {
    once = withoutRepeats(delivered);
  } catch (error) {
    return refused(refusalFrom("batch", error));
  }
  let below = 0;
  if (from !== null) {
    const listed = new Set(from.slotSignatures);
    // By slot alone, a later copy would count as new work and run a second time.
    const moved = once.find((tx) => tx.slot !== from.slot && listed.has(tx.signature));
    if (moved !== undefined) {
      const detail = "a signature the checkpoint lists at slot " + from.slot + " is at slot " + moved.slot + " in the batch";
      return refused({ source: "batch", code: "invalid-transaction", detail });
    }
    below = once.filter((tx) => tx.slot < from.slot).length;
  }
  const pending = pendingAfter(cursor, once);
  const covered = once.length - below - pending.length;
  known = {
    ...known,
    overlap: covered > 0 ? "observed" : known.overlap,
    counts: Object.freeze({ delivered: delivered.length, repeated: delivered.length - once.length, covered, below, pending: pending.length }),
  };
  if (from !== null && below > 0) {
    const detail = below + " of " + once.length + " transactions are below the cursor slot " + from.slot + ", with no evidence that they were processed";
    return refused({ source: "batch", code: "slot-regression", detail });
  }

  const next = advanceCheckpoint(from, pending);
  known = { ...known, slotSignatures: next === null ? 0 : next.slotSignatures.length };
  if (next !== null && next.slotSignatures.length > limit) return refused(overLimit("next", next, limit));
  return Object.freeze({ status: "consistent", refusal: null, ...known, next });
}
