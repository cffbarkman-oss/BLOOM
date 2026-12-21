/**
 * File-backed indexer checkpoint store, plus the two #339 batch fixes.
 *
 * `FileCheckpointStore` keeps one checkpoint in one file. A write goes to a fresh temp file in the
 * same directory first. The temp file is created exclusively and owner-only (0600). It is synced and
 * renamed over the file, then the directory is synced. A crash at any point leaves either the
 * previous complete checkpoint or the new one, never a torn file. Stored text that is not a valid
 * canonical checkpoint is refused with a CheckpointError. It is never read as "no checkpoint": the
 * next run would start over.
 *
 * `runBoundedCheckpointedBatch` runs the steps of `runCheckpointedBatch` with two more rules. A
 * signature repeated inside one batch reaches the callback once. A repeat that disagrees on slot or
 * position is refused first. The processed-signature list of the checkpoint slot is bounded. Going
 * over the bound is a named refusal, CheckpointLimitError. It is checked before the callback and on
 * every file read and write.
 *
 * Not here: wiring into the runner poll loop, locking between writers (one writer per file, as the
 * checkpoint contract says) and sweeping temp files a crash left behind (they are 0600, uniquely
 * named and never read back).
 */

import { randomBytes } from "node:crypto";
import { closeSync, fstatSync, fsyncSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { transactionPosition } from "@bark/stream";
import {
  CheckpointError,
  advanceCheckpoint,
  decodeCheckpoint,
  encodeCheckpoint,
  pendingAfter,
  resumeCursor,
  type CheckpointStore,
  type CheckpointTransaction,
  type CheckpointedBatch,
  type IndexerCheckpoint,
} from "./checkpoint.js";

/**
 * Default bound on `slotSignatures`: 65,536 signatures in one slot. A block's compute-cost limit
 * keeps a real slot far below that. Only a malformed or hostile feed should reach it. At the 128-character signature limit the file then stays under about 8.6 MB.
 */
export const MAX_SLOT_SIGNATURES = 65_536;

export type CheckpointLimitErrorCode =
  /** The checkpoint slot would list more processed signatures than the bound. */
  | "slot-signatures-over-limit"
  /** The checkpoint file is larger than any checkpoint within the bound can be. */
  | "file-over-limit";

/** A refusal because a checkpoint would exceed its configured size. Raise the bound to continue. */
export class CheckpointLimitError extends Error {
  constructor(
    readonly code: CheckpointLimitErrorCode,
    readonly limit: number,
    readonly actual: number,
    message: string,
  ) {
    super(message);
    this.name = "CheckpointLimitError";
  }
}

export interface CheckpointBoundOptions {
  /** Most processed signatures one checkpoint slot may hold; defaults to MAX_SLOT_SIGNATURES. */
  readonly maxSlotSignatures?: number;
}

export interface BoundedCheckpointedBatch<T extends CheckpointTransaction, R> extends CheckpointedBatch<T, R> {
  /** Later copies of a signature already in this batch, dropped before the cursor filter. */
  readonly repeated: number;
}

function boundOf(options: CheckpointBoundOptions): number {
  const limit = options.maxSlotSignatures ?? MAX_SLOT_SIGNATURES;
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new RangeError("maxSlotSignatures must be a positive safe integer");
  }
  return limit;
}

/**
 * The longest canonical checkpoint text with `limit` slot signatures. It counts the keys, the
 * checksum, a 16-digit slot and a 128-character signature. Each listed signature adds its quotes
 * and a comma.
 * Every character of a canonical checkpoint is ASCII, so this is also its size in bytes.
 */
function maxTextLength(limit: number): number {
  return 512 + limit * (128 + 3);
}

function checkBound(checkpoint: IndexerCheckpoint | null, limit: number): void {
  if (checkpoint === null || checkpoint.slotSignatures.length <= limit) return;
  throw new CheckpointLimitError(
    "slot-signatures-over-limit",
    limit,
    checkpoint.slotSignatures.length,
    "slot " + checkpoint.slot + " would list " + checkpoint.slotSignatures.length + " processed signatures; the bound is " + limit,
  );
}

/** One checkpoint in one file, with one writer per file. */
export class FileCheckpointStore implements CheckpointStore {
  readonly path: string;
  readonly maxSlotSignatures: number;

  constructor(path: string, options: CheckpointBoundOptions = {}) {
    if (typeof path !== "string" || path.length === 0) throw new TypeError("checkpoint path must be a nonempty string");
    this.path = path;
    this.maxSlotSignatures = boundOf(options);
  }

  /**
   * Returns the stored checkpoint text, or null when no file exists. Text that is not a valid
   * checkpoint within the bound is always refused. Other I/O errors are thrown unchanged.
   */
  read(): string | null {
    let fd: number;
    try {
      fd = openSync(this.path, "r");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    const most = maxTextLength(this.maxSlotSignatures);
    let text: string;
    try {
      const info = fstatSync(fd);
      if (!info.isFile()) throw new CheckpointError("corrupt", "checkpoint refused: the checkpoint path is not a regular file");
      if (info.size > most) {
        throw new CheckpointLimitError("file-over-limit", most, info.size, "checkpoint file has " + info.size + " bytes; the bound allows " + most);
      }
      text = readFileSync(fd, "utf8");
    } finally {
      closeSync(fd);
    }
    // The file can grow between fstat and the read; the bound holds for what was actually read.
    if (text.length > most) {
      throw new CheckpointLimitError("file-over-limit", most, text.length, "checkpoint file has " + text.length + " characters; the bound allows " + most);
    }
    checkBound(decodeCheckpoint(text), this.maxSlotSignatures);
    return text;
  }

  /**
   * Replaces the file with `text`, which must be a valid canonical checkpoint within the bound, so
   * this store never writes something it would refuse to read. On failure before the rename the
   * previous file is untouched and the temp file is removed. If only the directory sync fails, the
   * new file is already in place and the error is still thrown.
   */
  write(text: string): void {
    checkBound(decodeCheckpoint(text), this.maxSlotSignatures);
    // A fresh random name each time. An exclusive create of a fixed name would fail forever after
    // one crash. A predictable name could also be pre-placed as a symlink. "wx" never follows or
    // removes whatever already sits at the name.
    const tmp = this.path + "." + randomBytes(12).toString("hex") + ".tmp";
    const fd = openSync(tmp, "wx", 0o600);
    let renamed = false;
    try {
      try {
        writeFileSync(fd, text, "utf8");
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(tmp, this.path);
      renamed = true;
      const directory = openSync(dirname(this.path), "r");
      try {
        fsyncSync(directory);
      } finally {
        closeSync(directory);
      }
    } catch (error) {
      if (!renamed) {
        try {
          unlinkSync(tmp);
        } catch {
          // Report the write failure, not the cleanup: a leftover temp file is 0600 and never read.
        }
      }
      throw error;
    }
  }
}

/**
 * Each signature once: the first copy is kept, in input order. A repeat must agree on the
 * slot and on the transaction position, the two fields the checkpoint orders by; otherwise the
 * input describes one transaction two ways and is refused. Every transaction is validated first.
 */
export function withoutRepeats<T extends CheckpointTransaction>(transactions: readonly T[]): T[] {
  pendingAfter({ kind: "start" }, transactions);
  const first = new Map<string, T>();
  const kept: T[] = [];
  for (const tx of transactions) {
    const seen = first.get(tx.signature);
    if (seen === undefined) {
      first.set(tx.signature, tx);
      kept.push(tx);
    } else if (seen.slot !== tx.slot || transactionPosition(seen) !== transactionPosition(tx)) {
      throw new CheckpointError("invalid-transaction", "one signature appears twice in the batch with a different slot or position");
    }
  }
  return kept;
}

/**
 * `runCheckpointedBatch` with in-batch repeats dropped and the slot-signature bound enforced. Every
 * refusal (corrupt or oversize checkpoint, invalid or conflicting transaction, bound exceeded)
 * happens before the callback runs and leaves the store untouched. The checkpoint is written only
 * after the callback has completed.
 */
export async function runBoundedCheckpointedBatch<T extends CheckpointTransaction, R>(
  store: CheckpointStore,
  transactions: readonly T[],
  handle: (pending: T[]) => R | Promise<R>,
  options: CheckpointBoundOptions = {},
): Promise<BoundedCheckpointedBatch<T, R>> {
  const limit = boundOf(options);
  const cursor = await resumeCursor(store);
  const previous = cursor.kind === "after" ? cursor.checkpoint : null;
  checkBound(previous, limit);
  const once = withoutRepeats(transactions);
  const pending = pendingAfter(cursor, once);
  const next = advanceCheckpoint(previous, pending);
  checkBound(next, limit);
  const result = await handle([...pending]);
  const written = pending.length > 0 && next !== null;
  if (written) await store.write(encodeCheckpoint(next));
  return {
    cursor,
    pending,
    skipped: once.length - pending.length,
    repeated: transactions.length - once.length,
    result,
    checkpoint: next,
    written,
  };
}
