/**
 * Checkpoint recovery inspection for a restarted indexer.
 *
 * Pure and filesystem-free: this module reads no store and keeps nothing. The host loads the
 * checkpoint the usual way (`resumeCursor`, or a store's `read` and then `decodeCheckpoint`) and
 * hands over what that load gave: the checkpoint, null for "never written", or the error it threw.
 *
 * `inspectCheckpointState` says what the next `runBoundedCheckpointedBatch` does with that state
 * under the same bound. "fresh" starts from the configured start. "resumable" and
 * "at-capacity" continue strictly after the checkpoint. "refused" throws before any processing,
 * and the refusal carries the code the batch throws. "unavailable" means the load itself failed,
 * so the state is unknown. A refused or unreadable checkpoint is never reported as fresh: going
 * back to slot 0 is an operator decision. Fields taken from checkpoint content are null when
 * none was loaded, so an unknown count never reads as zero.
 *
 * `summarizeBatchOutcome` counts what one bounded batch did and checks the replay guarantees that
 * its result claims. Every delivered transaction lies after the cursor and is delivered once. The new
 * checkpoint lists exactly the processed signatures of its slot and resumes after the latest one. It
 * mutates nothing it is given.
 *
 * A batch drops a transaction below the cursor slot as processed, but the checkpoint lists only its
 * own slot, so nothing proves it. Hand the summary the batch's input list too, and it reports these
 * older skips as `reconcile`. Without that list they are unknown, and only `skipped` includes them.
 * `runBoundedCheckpointedBatch` makes this summary itself, with the list, and returns it as `outcome`.
 */

import { transactionPosition } from "@bark/stream";
import {
  CHECKPOINT_VERSION,
  CheckpointError,
  CheckpointLimitError,
  MAX_SLOT_SIGNATURES,
  type CheckpointBoundOptions,
  type CheckpointErrorCode,
  type CheckpointLimitErrorCode,
  type CheckpointTransaction,
  type IndexerCheckpoint,
} from "./checkpoint.js";
import type { BoundedCheckpointedBatch } from "./checkpoint-file.js";

/** What the next bounded batch does with the loaded checkpoint state. */
export type CheckpointRecoveryStatus =
  /** No checkpoint was ever written: the batch starts from the configured start. */
  | "fresh"
  /** A valid checkpoint below the bound: the batch continues strictly after it. */
  | "resumable"
  /**
   * A valid checkpoint whose slot lists exactly the bound. The batch still continues after it, but
   * a batch whose latest transaction stays in this slot and adds a signature is refused.
   */
  | "at-capacity"
  /** The batch throws before any processing (see `refusal`). Never a fresh start. */
  | "refused"
  /** The checkpoint load failed with another error, such as EACCES: the state is unknown. */
  | "unavailable";

/** Why the loaded state cannot be resumed. */
export type CheckpointRefusal =
  | {
      /** The stored text was refused by the codec. */
      readonly source: "checkpoint";
      readonly code: Extract<CheckpointErrorCode, "corrupt" | "unsupported-version">;
      readonly message: string;
    }
  | {
      /** The checkpoint or its file is over a size bound. Raising the bound lets the batch continue. */
      readonly source: "limit";
      readonly code: CheckpointLimitErrorCode;
      readonly limit: number;
      readonly actual: number;
      readonly message: string;
    }
  | {
      /** Any other load failure. `code` is the error's string code (for example EACCES) or null. */
      readonly source: "load";
      readonly code: string | null;
      readonly message: string;
    };

export interface CheckpointRecoveryReport {
  readonly status: CheckpointRecoveryStatus;
  /** True for fresh, resumable and at-capacity: the next bounded batch runs. */
  readonly canResume: boolean;
  /** The checkpoint slot; null when none exists or none was loaded. */
  readonly slot: number | null;
  /** The `until` signature for the next RPC page; null when none exists or none was loaded. */
  readonly signature: string | null;
  /** Processed signatures listed for the checkpoint slot: 0 when fresh, null when unknown. */
  readonly signatureCount: number | null;
  /** The bound this report was computed against. */
  readonly maxSlotSignatures: number;
  /** How many more signatures the checkpoint slot can list (never negative); null when unknown. */
  readonly headroom: number | null;
  /** Whether signatureCount >= maxSlotSignatures; null when the count is unknown. */
  readonly atCapacity: boolean | null;
  /** Why the state cannot be resumed; null when it can. */
  readonly refusal: CheckpointRefusal | null;
  /** One plain line for an operator. */
  readonly detail: string;
}

/** Why a batch needs an operator: it may have lost transactions that no later batch delivers. */
interface ReconcileMark {
  /** Skipped at a slot below the cursor, where no evidence shows that a batch processed them. */
  readonly reason: "skipped-below-cursor";
  /** How many distinct transactions were skipped there. They are part of `skipped`. */
  readonly count: number;
  /** The lowest slot of these transactions. */
  readonly lowestSlot: number;
  /** The highest slot of these transactions, always below the cursor slot. */
  readonly highestSlot: number;
}

/**
 * The checkpoint report after a batch. Here "reconcile" replaces "resumable" and "at-capacity" when
 * the batch left a `reconcile` mark. `canResume` stays true, because the next batch does run. It does
 * not deliver the skipped transactions, so running on alone repairs nothing.
 */
interface ReportAfterBatch extends Omit<CheckpointRecoveryReport, "status"> {
  readonly status: CheckpointRecoveryStatus | "reconcile";
}

/** What one bounded batch did, counted from its result. */
export interface BatchOutcomeSummary {
  /** Transactions handed to the batch: processed + deduplicated + skipped. */
  readonly received: number;
  /** Transactions the callback received, each signature once. */
  readonly processed: number;
  /** Later copies of a signature already in the batch, dropped before the callback. */
  readonly deduplicated: number;
  /** Transactions the cursor left out as covered. `reconcile` counts those that nothing proves covered. */
  readonly skipped: number;
  /** Processed transactions in the cursor's own slot, kept exact by its signature list. */
  readonly sameSlot: number;
  /** Processed transactions in a slot after the cursor's slot; every one of them after a fresh start. */
  readonly advancedSlot: number;
  /** The slot the batch resumed after; null after a fresh start. */
  readonly fromSlot: number | null;
  /** The checkpoint slot after the batch; null only when none exists. */
  readonly toSlot: number | null;
  /** Whether the batch wrote its checkpoint; false exactly when nothing was processed. */
  readonly written: boolean;
  /** The checkpoint after the batch, inspected as the next run will find it. The mark below can change its status. */
  readonly next: ReportAfterBatch;
  /**
   * Present only when the input list was given and holds a transaction below the cursor slot. Without
   * the list, a missing mark means "not checked". The checkpoint does not store the mark. A restarted
   * host reads "resumable" again, so record the mark or act on it.
   */
  readonly reconcile?: ReconcileMark;
}

function boundOf(bounds: CheckpointBoundOptions): number {
  const limit = bounds.maxSlotSignatures ?? MAX_SLOT_SIGNATURES;
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new RangeError("maxSlotSignatures must be a positive safe integer");
  }
  return limit;
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/**
 * A structural check of an in-memory checkpoint. It needs the current version, a nonnegative
 * safe-integer slot, and a dense, sorted, unique, nonempty signature list holding `signature`.
 * The codec's checks are stricter. This one only keeps a hand-built object from passing as a
 * loaded checkpoint.
 */
function checkLoaded(value: unknown, refuse: (why: string) => Error): IndexerCheckpoint {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw refuse("not a checkpoint object");
  const { version, slot, signature, slotSignatures } = value as Record<string, unknown>;
  if (version !== CHECKPOINT_VERSION) throw refuse("version is not " + CHECKPOINT_VERSION);
  if (!isCount(slot)) throw refuse("slot is not a nonnegative safe integer");
  if (typeof signature !== "string" || signature.length === 0) throw refuse("signature is not a nonempty string");
  if (!Array.isArray(slotSignatures) || slotSignatures.length === 0) throw refuse("slotSignatures is not a nonempty array");
  let found = false;
  for (let i = 0; i < slotSignatures.length; i += 1) {
    if (!Object.hasOwn(slotSignatures, i)) throw refuse("slotSignatures has a hole at index " + i);
    const listed: unknown = slotSignatures[i];
    if (typeof listed !== "string" || (i > 0 && !((slotSignatures[i - 1] as string) < listed))) {
      throw refuse("slotSignatures is not sorted, unique text");
    }
    if (listed === signature) found = true;
  }
  if (!found) throw refuse("slotSignatures does not contain signature");
  return value as IndexerCheckpoint;
}

function finish(report: Omit<CheckpointRecoveryReport, "detail">): CheckpointRecoveryReport {
  return Object.freeze({ ...report, detail: detailOf(report) });
}

function detailOf(report: Omit<CheckpointRecoveryReport, "detail">): string {
  const { refusal, slot, signatureCount, maxSlotSignatures: most, headroom } = report;
  switch (report.status) {
    case "fresh":
      return "No checkpoint was ever written, so the next batch starts from the configured start.";
    case "resumable":
      return "Resume after slot " + slot + ": " + signatureCount + " of " + most + " slot signatures listed, " + headroom + " more fit.";
    case "at-capacity":
      return "Resume after slot " + slot + ": its list is full at " + most + " signatures, so the next batch must reach a later slot.";
    case "refused":
      return "The next batch is refused (" + refusal!.code + ") and does not fall back to slot 0: " + refusal!.message;
    case "unavailable":
      return "The checkpoint could not be loaded, so its state is unknown and nothing resumes: " + refusal!.message;
  }
}

/**
 * Inspects a loaded checkpoint state against the slot-signature bound (default MAX_SLOT_SIGNATURES).
 * A batch on a FileCheckpointStore runs under the lower of its own bound and the store's, so pass that.
 * Pass what loading gave: the checkpoint, null when none was written, or the error the load threw.
 * A batch-input refusal (invalid-transaction, not-after-checkpoint) says nothing about the stored
 * checkpoint, so it gets a TypeError here. A CheckpointLimitError reads as a load refusal;
 * only pass one that the load threw. Throws a RangeError for an invalid bound, and a TypeError
 * for anything that is not a structurally valid checkpoint, null or an Error.
 */
export function inspectCheckpointState(
  loaded: IndexerCheckpoint | null | Error,
  bounds: CheckpointBoundOptions = {},
): CheckpointRecoveryReport {
  const most = boundOf(bounds);
  // Without a loaded checkpoint its content is unknown: null, never zero.
  const unloaded = { canResume: false, slot: null, signature: null, signatureCount: null, maxSlotSignatures: most, headroom: null, atCapacity: null };
  if (loaded === null) {
    return finish({ status: "fresh", canResume: true, slot: null, signature: null, signatureCount: 0, maxSlotSignatures: most, headroom: most, atCapacity: false, refusal: null });
  }
  if (loaded instanceof CheckpointLimitError) {
    const { code, limit, actual, message } = loaded;
    return finish({ ...unloaded, status: "refused", refusal: Object.freeze({ source: "limit", code, limit, actual, message }) });
  }
  if (loaded instanceof CheckpointError) {
    const { code, message } = loaded;
    if (code !== "corrupt" && code !== "unsupported-version") {
      throw new TypeError("a " + code + " refusal comes from a batch's input, not from loading a checkpoint");
    }
    return finish({ ...unloaded, status: "refused", refusal: Object.freeze({ source: "checkpoint", code, message }) });
  }
  if (loaded instanceof Error) {
    const code = (loaded as NodeJS.ErrnoException).code;
    const refusal = Object.freeze({ source: "load" as const, code: typeof code === "string" ? code : null, message: loaded.message });
    return finish({ ...unloaded, status: "unavailable", refusal });
  }
  const checkpoint = checkLoaded(loaded, (why) => new TypeError("not a loaded checkpoint: " + why));
  const { slot, signature } = checkpoint;
  const count = checkpoint.slotSignatures.length;
  const known = { slot, signature, signatureCount: count, maxSlotSignatures: most, headroom: Math.max(0, most - count), atCapacity: count >= most };
  if (count > most) {
    // The same refusal runBoundedCheckpointedBatch throws for this checkpoint before its callback.
    const message = "slot " + slot + " would list " + count + " processed signatures; the bound is " + most;
    const refusal = Object.freeze({ source: "limit" as const, code: "slot-signatures-over-limit" as const, limit: most, actual: count, message });
    return finish({ ...known, status: "refused", canResume: false, refusal });
  }
  return finish({ ...known, status: count === most ? "at-capacity" : "resumable", canResume: true, refusal: null });
}

/**
 * Whether `a` comes after `b` in one slot: known positions in order, then unknown positions by
 * signature. This restates the checkpoint's own rule instead of calling it, so that the summary
 * does not check a result with the code that produced it.
 */
function isLaterInSlot(a: CheckpointTransaction, b: CheckpointTransaction): boolean {
  const known = transactionPosition(a);
  const other = transactionPosition(b);
  if (known === other) return a.signature > b.signature;
  if (known === "unknown-position") return true;
  return other !== "unknown-position" && known > other;
}

/**
 * Counts what one `runBoundedCheckpointedBatch` result did and re-checks the replay guarantees it
 * claims. Each processed transaction must lie after the cursor, and no signature may appear twice
 * or be one the cursor lists, at any slot. A fresh start has nothing to skip.
 * After a nonempty batch the checkpoint sits at the latest processed slot and lists exactly the
 * processed signatures of that slot, plus the cursor's own when the slot did not move. Its `until`
 * signature is the latest processed one there. An empty batch leaves the cursor's checkpoint in
 * place, unwritten. A result that breaks any of these throws a RangeError instead of being counted.
 *
 * Out of order means a delivery behind the cursor, or a checkpoint that does not resume after the
 * latest delivery. The order of `pending` itself is free: it is the caller's input order, often newest
 * first from RPC, and the checkpoint does not depend on it. `bounds` is the bound the next run will use.
 *
 * `transactions` is the list the batch was handed, repeats included. The result alone cannot tell an
 * older skip from an ordinary overlap, so pass the list to get `reconcile`. It must be the same list.
 * One with other counts, signatures or slots throws a RangeError too. A live buffer that grew is one.
 * A batch without older skips gives the same summary with and without it.
 */
export function summarizeBatchOutcome<T extends CheckpointTransaction, R>(
  batch: BoundedCheckpointedBatch<T, R>,
  bounds: CheckpointBoundOptions = {},
  transactions?: readonly CheckpointTransaction[],
): BatchOutcomeSummary {
  boundOf(bounds);
  const broken = (why: string) => new RangeError("not a consistent bounded batch result: " + why);
  if (batch === null || typeof batch !== "object") throw broken("not an object");
  const { cursor, pending, skipped, repeated, checkpoint, written } = batch;
  if (!Array.isArray(pending)) throw broken("pending is not an array");
  if (!isCount(skipped) || !isCount(repeated)) throw broken("skipped and repeated must be nonnegative safe integers");
  if (typeof written !== "boolean") throw broken("written is not a boolean");
  const received = pending.length + skipped + repeated;
  if (!Number.isSafeInteger(received)) throw broken("the counts add up past the safe integer range");

  let from: IndexerCheckpoint | null;
  if (cursor?.kind === "start") from = null;
  else if (cursor?.kind === "after") from = checkLoaded(cursor.checkpoint, (why) => broken("cursor checkpoint: " + why));
  else throw broken("cursor is neither start nor after");
  if (from === null && skipped > 0) throw broken("a fresh start skipped " + skipped + " transactions, but nothing covers them");
  const next = checkpoint === null ? null : checkLoaded(checkpoint, (why) => broken("checkpoint: " + why));

  const covered = new Set(from === null ? [] : from.slotSignatures);
  const delivered = new Map<string, number>();
  let sameSlot = 0;
  let until: CheckpointTransaction | null = null;
  for (const tx of pending as readonly unknown[]) {
    const { slot, signature } = (tx ?? {}) as Partial<CheckpointTransaction>;
    if (!isCount(slot) || typeof signature !== "string" || signature.length === 0) {
      throw broken("a processed transaction has no valid slot and signature");
    }
    if (delivered.has(signature)) throw broken("signature " + signature + " was processed twice");
    delivered.set(signature, slot);
    if (from !== null && (slot < from.slot || covered.has(signature))) {
      throw broken("signature " + signature + " at slot " + slot + " was already covered by the cursor");
    }
    if (from !== null && slot === from.slot) sameSlot += 1;
    const delivery = tx as CheckpointTransaction;
    if (until === null || slot > until.slot || (slot === until.slot && isLaterInSlot(delivery, until))) until = delivery;
  }

  if (until === null) {
    if (written) throw broken("an empty batch wrote a checkpoint");
    if (!sameCheckpoint(from, next)) throw broken("an empty batch moved the checkpoint");
  } else {
    const latest = until.slot;
    if (!written || next === null) throw broken("a nonempty batch did not write its checkpoint");
    if (next.slot !== latest) throw broken("the checkpoint slot " + next.slot + " is not the latest processed slot " + latest);
    // Exact set equality: each expected signature is listed and the list holds nothing else.
    const listed = new Set(next.slotSignatures);
    let expected = 0;
    if (from !== null && from.slot === latest) {
      if (from.slotSignatures.some((kept) => !listed.has(kept))) throw broken("the checkpoint dropped a signature the cursor listed");
      expected = from.slotSignatures.length;
    }
    for (const tx of pending) {
      if (tx.slot !== latest) continue;
      expected += 1;
      if (!listed.has(tx.signature)) throw broken("signature " + tx.signature + " is missing from the checkpoint");
    }
    if (next.slotSignatures.length !== expected) {
      throw broken("the checkpoint lists " + next.slotSignatures.length + " signatures for slot " + latest + ", not " + expected);
    }
    if (next.signature !== until.signature) {
      throw broken("the checkpoint resumes after " + next.signature + ", not after the latest processed signature " + until.signature);
    }
  }

  const report = inspectCheckpointState(next, bounds);
  let reconcile: ReconcileMark | null = null;
  if (transactions !== undefined) {
    if (!Array.isArray(transactions)) throw broken("the input list is not an array");
    if (transactions.length !== received) {
      throw broken("the input list holds " + transactions.length + " transactions, but the batch received " + received);
    }
    reconcile = findOlderSkips(transactions, from, covered, delivered, skipped, broken);
  }
  return Object.freeze({
    received,
    processed: pending.length,
    deduplicated: repeated,
    skipped,
    sameSlot,
    advancedSlot: pending.length - sameSlot,
    fromSlot: from === null ? null : from.slot,
    toSlot: next === null ? null : next.slot,
    written,
    next: reconcile === null || from === null ? report : withMark(report, reconcile, from.slot),
    ...(reconcile === null ? {} : { reconcile }),
  });
}

/**
 * Finds the skipped transactions below the cursor slot in the batch's input list. Every signature in
 * it must be delivered at the same slot, listed by the cursor for its slot, or below that slot. Every
 * delivered one must be in it, and the skip count must match. Another list could hide a hole, so it is
 * refused.
 */
function findOlderSkips(
  transactions: readonly unknown[],
  from: IndexerCheckpoint | null,
  covered: ReadonlySet<string>,
  delivered: ReadonlyMap<string, number>,
  skipped: number,
  refuse: (why: string) => Error,
): ReconcileMark | null {
  const slotOf = new Map<string, number>();
  let processed = 0;
  let count = 0;
  let lowestSlot = Number.MAX_SAFE_INTEGER;
  let highestSlot = 0;
  for (const tx of transactions) {
    const { slot, signature } = (tx ?? {}) as Partial<CheckpointTransaction>;
    if (!isCount(slot) || typeof signature !== "string" || signature.length === 0) {
      throw refuse("an input list transaction has no valid slot and signature");
    }
    const seen = slotOf.get(signature) ?? delivered.get(signature);
    if (seen !== undefined && seen !== slot) throw refuse("signature " + signature + " is at slot " + seen + " and at slot " + slot);
    if (slotOf.has(signature)) continue;
    slotOf.set(signature, slot);
    if (delivered.has(signature)) {
      processed += 1;
      continue;
    }
    // The cursor covers a listed signature at its own slot, and an unlisted one only below it.
    const older = from !== null && slot < from.slot;
    if (from === null || slot > from.slot || covered.has(signature) === older) {
      throw refuse("signature " + signature + " at slot " + slot + " was neither processed nor covered");
    }
    if (!older) continue;
    count += 1;
    lowestSlot = Math.min(lowestSlot, slot);
    highestSlot = Math.max(highestSlot, slot);
  }
  if (processed !== delivered.size) throw refuse("the input list lacks a processed transaction");
  const left = slotOf.size - processed;
  if (left !== skipped) throw refuse("the input list has " + left + " skipped transactions, but the batch result has " + skipped);
  return count === 0 ? null : Object.freeze({ reason: "skipped-below-cursor", count, lowestSlot, highestSlot });
}

/** Marks the report for reconciliation. A refused one keeps its status: that already stops the host. */
function withMark(report: CheckpointRecoveryReport, mark: ReconcileMark, cursorSlot: number): ReportAfterBatch {
  if (!report.canResume) return report;
  const detail = "Reconcile first: the batch skipped transactions below cursor slot " + cursorSlot + ", from slot " + mark.lowestSlot
    + " to slot " + mark.highestSlot + ": " + mark.count + ". Nothing shows that they were processed, and the next batch will not deliver them. ";
  return Object.freeze({ ...report, status: "reconcile", detail: detail + report.detail });
}

/** Equal checkpoints by value; both null counts as equal. */
function sameCheckpoint(a: IndexerCheckpoint | null, b: IndexerCheckpoint | null): boolean {
  if (a === null || b === null) return a === b;
  return a.slot === b.slot && a.signature === b.signature && a.slotSignatures.length === b.slotSignatures.length
    && a.slotSignatures.every((kept, i) => b.slotSignatures[i] === kept);
}
