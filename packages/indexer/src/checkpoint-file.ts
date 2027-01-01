/**
 * File-backed indexer checkpoint store, plus the two #339 batch fixes.
 *
 * `FileCheckpointStore` keeps one checkpoint in one file. A write goes to a fresh temp file in the
 * same directory first. The temp file is created exclusively and owner-only (0600). It is synced and
 * renamed over the file, then the directory is synced. A crash at any point leaves either the
 * previous complete checkpoint or the new one, never a torn file. Stored text that is not a valid
 * canonical checkpoint is refused with a CheckpointError. It is never read as "no checkpoint": the
 * next run would start over. Only a missing file in an existing directory means "no checkpoint". A
 * symbolic link, a pipe or any other special file at the path is refused, by reads and by writes.
 *
 * `runBoundedCheckpointedBatch` runs the steps of `runCheckpointedBatch` with two more rules. A
 * signature repeated inside one batch reaches the callback once. A repeat that disagrees on slot or
 * position is refused first, and so is a signature the checkpoint lists at another slot. The
 * processed-signature list of the checkpoint slot is bounded. Going over the bound is a named
 * refusal, CheckpointLimitError. It is checked before the callback and on every file read and write.
 * The result also carries every transaction the batch skipped below its cursor slot, so a host sees
 * each hole.
 *
 * Not here: wiring into the runner poll loop, locking between writers (one writer per file, as the
 * checkpoint contract says) and sweeping temp files a crash left behind (they are 0600, uniquely
 * named and never read back).
 */

import { randomBytes } from "node:crypto";
import {
  closeSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
  type Stats,
} from "node:fs";
import { dirname } from "node:path";
import { transactionPosition } from "@bark/stream";
import {
  CheckpointError,
  CheckpointLimitError,
  MAX_SLOT_SIGNATURES,
  advanceCheckpoint,
  decodeCheckpoint,
  decodeTradeCount,
  encodeCheckpoint,
  pendingAfter,
  resumeCursor,
  type CheckpointBoundOptions,
  type CheckpointStore,
  type CheckpointTransaction,
  type CheckpointedBatch,
  type IndexerCheckpoint,
} from "./checkpoint.js";
import { summarizeBatchOutcome, type BatchOutcomeSummary } from "./recovery-report.js";

// The bound belongs to the checkpoint contract. It stays importable from here, where it was first defined.
export { CheckpointLimitError, MAX_SLOT_SIGNATURES, type CheckpointBoundOptions, type CheckpointLimitErrorCode } from "./checkpoint.js";

export interface BoundedCheckpointedBatch<T extends CheckpointTransaction, R> extends CheckpointedBatch<T, R> {
  /** Later copies of a signature already in this batch, dropped before the cursor filter. */
  readonly repeated: number;
}

/** What `runBoundedCheckpointedBatch` returns: the batch, and everything it left below the cursor. */
export interface BoundedBatchResult<T extends CheckpointTransaction, R> extends BoundedCheckpointedBatch<T, R> {
  /**
   * The skipped transactions below the cursor slot, each signature once, in input order. The callback
   * did not get them, nothing shows that an earlier batch processed them, and no later batch delivers
   * them. They are part of `skipped`. Pass them to `recordCheckpointHoles`, or process them.
   */
  readonly olderSkipped: readonly T[];
  /**
   * `summarizeBatchOutcome` for this batch, its input list and the bound it ran under. Its `reconcile`
   * mark is present exactly when `olderSkipped` is not empty.
   */
  readonly outcome: BatchOutcomeSummary;
}

export interface BoundedBatchOptions<T extends CheckpointTransaction> extends CheckpointBoundOptions {
  /**
   * Gets `olderSkipped` when it is not empty. It runs after every refusal, but before the callback and
   * the checkpoint write. Record the transactions durably here. A process that dies after its commit
   * never returns a result, and the next page starts after the new cursor. A returned promise is
   * awaited. A throw or a rejection stops the batch and leaves the store untouched.
   */
  readonly onOlderSkipped?: (older: readonly T[]) => unknown;
}

function boundOf(options: CheckpointBoundOptions): number {
  const limit = options.maxSlotSignatures ?? MAX_SLOT_SIGNATURES;
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new RangeError("maxSlotSignatures must be a positive safe integer");
  }
  return limit;
}

/**
 * The most text a checkpoint file with `limit` slot signatures may hold. It counts the keys, the
 * checksum, a 16-digit slot and a 128-character signature. Each listed signature adds its quotes
 * and a comma. Every character of a canonical checkpoint is ASCII, so this is also its size in bytes.
 * JSON writes a quote or a backslash as two characters. Base58 has neither, but the codec allows
 * both, so a list within the bound can still be longer than this. `checkFits` refuses it before it
 * is written, because `read` would refuse the file.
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

/** The two size refusals `FileCheckpointStore` makes for `text`, the canonical form of `checkpoint`. */
function checkFits(checkpoint: IndexerCheckpoint, text: string, limit: number): void {
  checkBound(checkpoint, limit);
  const most = maxTextLength(limit);
  if (text.length > most) {
    throw new CheckpointLimitError("file-over-limit", most, text.length, "checkpoint text has " + text.length + " characters; the bound allows " + most);
  }
}

/**
 * The entry at `path` without following a link, or null when nothing was ever written there. Only a
 * regular file can hold a checkpoint:
 * - A symbolic link is refused. A link to nothing would otherwise read as "no checkpoint", and a
 *   write would replace the link and leave its target behind with the old position.
 * - A pipe is refused here, before an open could wait for a writer forever.
 * - A missing directory is an error, not an empty store. An unmounted volume looks like this, and a
 *   run that started over could not commit its checkpoint there anyway.
 */
function entryAt(path: string): Stats | null {
  let entry: Stats;
  try {
    entry = lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    statSync(dirname(path));
    return null;
  }
  if (entry.isSymbolicLink()) throw new CheckpointError("corrupt", "checkpoint refused: the checkpoint path is a symbolic link");
  if (!entry.isFile()) throw new CheckpointError("corrupt", "checkpoint refused: the checkpoint path is not a regular file");
  return entry;
}

/** A load that raced a replacement. The state is unknown, so this is neither "corrupt" nor "none". */
function changedWhileOpening(): Error {
  return new Error("the checkpoint file was replaced or removed while it was being opened; load it again");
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
   * Returns the stored checkpoint text, or null when the directory exists and holds no such file.
   * Text that is not a valid checkpoint within the bound is always refused. So is a path that is not
   * a regular file. Other I/O errors are thrown unchanged. A file replaced or removed while it is
   * being opened is an error too.
   */
  read(): string | null {
    const entry = entryAt(this.path);
    if (entry === null) return null;
    let fd: number;
    try {
      fd = openSync(this.path, "r");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") throw changedWhileOpening();
      throw error;
    }
    const most = maxTextLength(this.maxSlotSignatures);
    let text: string;
    try {
      const info = fstatSync(fd);
      // The open follows links, so what it opened must be the file that was just checked.
      if (info.dev !== entry.dev || info.ino !== entry.ino) throw changedWhileOpening();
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
    this.check(text);
    return text;
  }

  /** Throws for text that this file must not hold. */
  protected check(text: string): void {
    checkFits(decodeCheckpoint(text), text, this.maxSlotSignatures);
  }

  /**
   * Replaces the file with `text`, which must be a valid canonical checkpoint within the bound, so
   * this store never writes something it would refuse to read. A path that is not a regular file is
   * refused before anything is created. On failure before the rename the previous file is untouched
   * and the temp file is removed. If only the directory sync fails, the new file is already in place
   * and the error is still thrown.
   */
  write(text: string): void {
    this.check(text);
    // A link placed here after this check is replaced by the rename, never followed.
    entryAt(this.path);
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

/** One trade count in one file, for `createTradeCounter`, as safe as a checkpoint and under the same size bound. */
export class FileTradeCountStore extends FileCheckpointStore {
  protected override check(text: string): void {
    decodeTradeCount(text);
    const most = maxTextLength(this.maxSlotSignatures);
    if (text.length > most) {
      throw new CheckpointLimitError("file-over-limit", most, text.length, "trade count text has " + text.length + " characters; the bound allows " + most);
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

/** Whether `signature` is in `sorted`, a checkpoint's list in code-unit order. Binary search. */
function lists(sorted: readonly string[], signature: string): boolean {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (sorted[middle]! < signature) low = middle + 1;
    else high = middle;
  }
  return sorted[low] === signature;
}

/**
 * Refuses a signature the checkpoint lists for its slot when the batch puts it at another slot. It
 * is the same contradiction `withoutRepeats` refuses inside one batch. The slot alone would sort a
 * later copy after the checkpoint, and the callback would get a processed transaction again.
 */
function checkAgainstCovered(previous: IndexerCheckpoint, transactions: readonly CheckpointTransaction[]): void {
  for (const tx of transactions) {
    if (tx.slot !== previous.slot && lists(previous.slotSignatures, tx.signature)) {
      throw new CheckpointError(
        "invalid-transaction",
        "signature " + tx.signature + " is processed at slot " + previous.slot + " in the checkpoint but at slot " + tx.slot + " in the batch",
      );
    }
  }
}

/**
 * `runCheckpointedBatch` with in-batch repeats dropped and the slot-signature bound enforced. Every
 * refusal (corrupt or oversize checkpoint, invalid or conflicting transaction, bound exceeded)
 * happens before the callback runs and leaves the store untouched. That includes the bound a
 * FileCheckpointStore was made with. If only its write refused, after the callback, every run would
 * deliver the same batch again. The checkpoint is written only after the callback has completed. The
 * counts describe the batch as it was handed in, even if the caller's array changes meanwhile.
 *
 * A transaction below the cursor slot is still not delivered, and the checkpoint still advances past
 * it. The result carries it in `olderSkipped`, and `outcome` marks the batch for reconciliation.
 */
export async function runBoundedCheckpointedBatch<T extends CheckpointTransaction, R>(
  store: CheckpointStore,
  transactions: readonly T[],
  handle: (pending: T[]) => R | Promise<R>,
  options: BoundedBatchOptions<T> = {},
): Promise<BoundedBatchResult<T, R>> {
  const limit = boundOf(options);
  const cursor = await resumeCursor(store);
  const previous = cursor.kind === "after" ? cursor.checkpoint : null;
  checkBound(previous, limit);
  const once = withoutRepeats(transactions);
  if (previous !== null) checkAgainstCovered(previous, once);
  const pending = pendingAfter(cursor, once);
  const next = advanceCheckpoint(previous, pending);
  checkBound(next, limit);
  // Encoded and counted before the callback: a checkpoint that cannot be stored is refused before
  // any side effect, and a callback that fills or drains the caller's array changes no count.
  let text: string | null = null;
  if (pending.length > 0 && next !== null) {
    text = encodeCheckpoint(next);
    if (store instanceof FileCheckpointStore) checkFits(next, text, store.maxSlotSignatures);
  }
  const skipped = once.length - pending.length;
  const repeated = transactions.length - once.length;
  const batch = { cursor, pending, skipped, repeated, checkpoint: next, written: text !== null };
  const olderSkipped = Object.freeze(previous === null ? [] : once.filter((tx) => tx.slot < previous.slot));
  // Also before the callback, which may change the transactions it gets. On a FileCheckpointStore
  // the lower of the two bounds holds.
  const maxSlotSignatures = store instanceof FileCheckpointStore ? Math.min(limit, store.maxSlotSignatures) : limit;
  const outcome = summarizeBatchOutcome({ ...batch, result: undefined }, { maxSlotSignatures }, transactions);
  if (olderSkipped.length > 0) await options.onOlderSkipped?.(olderSkipped);
  const result = await handle([...pending]);
  if (text !== null) await store.write(text);
  return { ...batch, result, olderSkipped, outcome };
}
