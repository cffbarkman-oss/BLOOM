/**
 * Pre-flight health check for the next indexer batch, and the repair of holes below its cursor.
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
 * The audit is pure: it opens no store, changes no input and has no clock. It is async because
 * resumeCursor is. `runCheckedCheckpointedBatch` runs it first and stops the batch when it refuses.
 *
 * A hole is a transaction below the cursor slot that nothing proves processed. The normal batch never
 * delivers it. `recordCheckpointHoles` keeps holes in a separate store that the host injects. The
 * checkpoint format does not change. `recoverCheckpointHoles` fetches their slots again and clears a
 * hole only after the host's callback has processed its whole slot.
 */

import type { SlotRange } from "@bark/stream";
import { runBoundedCheckpointedBatch, withoutRepeats, type BoundedBatchResult } from "./checkpoint-file.js";
import {
  CheckpointError,
  MAX_SLOT_SIGNATURES,
  advanceCheckpoint,
  decodeCheckpoint,
  encodeCheckpoint,
  pendingAfter,
  resumeCursor,
  type CheckpointBoundOptions,
  type CheckpointErrorCode,
  type CheckpointStore,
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

/** The pre-batch check refused. The batch did not run: nothing was processed and nothing was written. */
export class CheckpointHealthError extends Error {
  constructor(readonly code: CheckpointHealthCode, readonly health: CheckpointHealth, detail: string) {
    super("the pre-batch check stopped the batch (" + code + "): " + detail);
    this.name = "CheckpointHealthError";
  }
}

export interface CheckedBatchOptions extends CheckpointBoundOptions {
  /**
   * The latest checkpoint the host knows was committed: `checkpoint` of its last batch, or null when it
   * knows that none was. A host that does not know must say undefined. A restored checkpoint then goes
   * unnoticed, and `health.lineage` reads "not-checked".
   */
  readonly lastCommitted: IndexerCheckpoint | null | undefined;
}

export interface CheckedBatchResult<T extends CheckpointTransaction, R> extends BoundedBatchResult<T, R> {
  /** The report the batch passed. Its `overlap` and `lineage` say what the check could not see. */
  readonly health: CheckpointHealth;
}

/**
 * `runBoundedCheckpointedBatch` behind the health check. Any refusal is thrown as a
 * CheckpointHealthError before the callback runs, and the store stays untouched. Its `code` is
 * "cursor-regression" for a restored checkpoint and "slot-regression" for a transaction below the
 * cursor slot. The batch alone lets both pass. An error from reading the store is thrown unchanged.
 */
export async function runCheckedCheckpointedBatch<T extends CheckpointTransaction, R>(
  store: CheckpointStore,
  transactions: readonly T[],
  handle: (pending: T[]) => R | Promise<R>,
  options: CheckedBatchOptions,
): Promise<CheckedBatchResult<T, R>> {
  const { lastCommitted, maxSlotSignatures } = options;
  const bounds = maxSlotSignatures === undefined ? {} : { maxSlotSignatures };
  // Copied before the first await, so the batch runs on exactly the list that was checked.
  const delivered = Array.isArray(transactions) ? [...transactions] : transactions;
  const stored = await store.read();
  const health = await summarizeIndexerCheckpointHealth({ stored, transactions: delivered, lastCommitted, ...bounds });
  if (health.refusal !== null) throw new CheckpointHealthError(health.refusal.code, health, health.refusal.detail);
  // The batch resumes from the checked text, even if a second read would return another one.
  // The derived object keeps its class, so a FileCheckpointStore still applies its own bound.
  const checked: CheckpointStore = Object.create(store, {
    read: { value: () => stored },
    write: { value: (text: string) => store.write(text) },
  });
  return { ...(await runBoundedCheckpointedBatch(checked, delivered, handle, bounds)), health };
}

/** A transaction below the cursor slot that nothing proves processed. No later batch delivers it. */
export interface CheckpointHole {
  readonly slot: number;
  readonly signature: string;
}

/**
 * Persistence for the open holes. The host injects it, like the CheckpointStore. The holes are plain
 * JSON data. One writer per store: never record and recover on it at the same time.
 */
export interface HoleStore {
  /** The stored holes, or null when none were ever written. */
  read(): readonly CheckpointHole[] | null | Promise<readonly CheckpointHole[] | null>;
  /** Replace the stored holes atomically. */
  write(holes: readonly CheckpointHole[]): void | Promise<void>;
}

/** Fresh copies that hold only the slot and the signature, each signature once. Throws on bad data. */
function holesOf(list: readonly CheckpointTransaction[]): CheckpointHole[] {
  const copies = Array.from(list, (entry) => Object.freeze({ slot: entry?.slot, signature: entry?.signature }));
  return withoutRepeats(copies);
}

/** Reads the open holes. Damaged data is refused: reading it as "no holes" would lose them. */
async function openHoles(store: HoleStore): Promise<CheckpointHole[]> {
  const stored: unknown = await store.read();
  if (stored === null) return [];
  if (!Array.isArray(stored)) throw new CheckpointError("corrupt", "stored holes refused: not a list");
  try {
    return holesOf(stored);
  } catch (error) {
    throw new CheckpointError("corrupt", "stored holes refused: " + refusalFrom("stored", error).detail);
  }
}

/**
 * Adds transactions to the open holes, for example `olderSkipped` of a batch, and returns all open
 * holes. One that is already open is not added again. Leave out what the sink is known to hold: the
 * checkpoint cannot tell a lost transaction from an old one that a feed page repeats. A signature
 * at two different slots is refused, and then nothing is written.
 */
export async function recordCheckpointHoles(
  store: HoleStore,
  found: readonly CheckpointTransaction[],
): Promise<readonly CheckpointHole[]> {
  const added = holesOf(found);
  const open = await openHoles(store);
  const all = holesOf([...open, ...added]);
  if (all.length > open.length) await store.write(Object.freeze(all));
  return Object.freeze(all);
}

/**
 * The injected data source: every finalized transaction in the slot range, both ends included. It is
 * called like the provider of `runBackfill` in @bark/stream. It must throw when it cannot read the
 * whole range. A reply that lacks a recorded hole is refused. Any other gap in it stays invisible.
 */
export type HoleSource<T extends CheckpointTransaction> = (range: SlotRange) => readonly T[] | Promise<readonly T[]>;

export interface HoleRecoveryOptions {
  /** Most slots in one fetch; defaults to 500. A lower value splits a range that keeps failing. */
  readonly maxSlotsPerFetch?: number;
  /** Most fetches in one call, failed ones included; defaults to 16. */
  readonly maxFetches?: number;
}

export interface HoleRecoveryFailure {
  readonly range: SlotRange;
  /**
   * - "fetch-failed": the source threw. `cause` is what it threw.
   * - "reply-invalid": the reply is no list of transactions in the range, or it contradicts itself or a hole.
   * - "reply-incomplete": the reply lacks a hole, so its slot was not read in full.
   */
  readonly reason: "fetch-failed" | "reply-invalid" | "reply-incomplete";
  /** The holes that stay open because of this failure. */
  readonly holes: readonly CheckpointHole[];
  /** One plain line. It never repeats the text of `cause`. */
  readonly detail: string;
  /** Only for "fetch-failed". It can name an endpoint, so redact it before logging. */
  readonly cause?: unknown;
}

export interface HoleRecovery {
  /** Fetches made, failed ones included. */
  readonly fetches: number;
  /** Transactions the callback received. */
  readonly delivered: number;
  /** Holes cleared by this call, each after its slot was processed. */
  readonly recovered: readonly CheckpointHole[];
  readonly failures: readonly HoleRecoveryFailure[];
  /** Holes still open: failed, or not tried within `maxFetches`. Empty means that all are repaired. */
  readonly open: readonly CheckpointHole[];
}

function positive(name: string, value: number): number {
  if (!Number.isSafeInteger(value) || value < 1) throw new RangeError(name + " must be a positive safe integer");
  return value;
}

/** The transactions of the reply, each one once, or the reason why the reply is refused. */
function checkReply<T extends CheckpointTransaction>(reply: unknown, range: SlotRange, slotOf: ReadonlyMap<string, number>): T[] | string {
  if (!Array.isArray(reply)) return "the reply is not a list of transactions";
  let once: T[];
  try {
    once = withoutRepeats(reply as T[]);
  } catch (error) {
    return refusalFrom("batch", error).detail;
  }
  for (const { slot, signature } of once) {
    if (slot < range.from || slot > range.to) return "the reply holds a transaction at slot " + slot + ", outside the range";
    const recorded = slotOf.get(signature);
    if (recorded !== undefined && recorded !== slot) return "a hole recorded at slot " + recorded + " came back at slot " + slot;
  }
  return once;
}

/**
 * Fetches the slots that hold open holes, hands their transactions to `handle` and clears the holes.
 *
 * Only slots with a hole are fetched. Neighbouring ones share a fetch, and both options bound the work
 * of one call. A slot is handed over whole or not at all: the reply must hold every hole recorded in
 * it. Its holes are cleared once `handle` has completed. Then the next fetch starts, so a later failure
 * never repeats a cleared slot.
 *
 * A failed fetch or a refused reply is reported, its holes stay open, and the other holes go on. When
 * the budget ends first, failed holes move behind the ones not tried yet. So a range that always
 * fails cannot block the rest. An error from `handle` or the store is thrown at once.
 *
 * `handle` can be the sink of the normal batch. It needs the same idempotence by event id. A slot
 * can hold transactions that were processed before, next to the lost one. A crash between `handle` and
 * the write delivers that range again.
 */
export async function recoverCheckpointHoles<T extends CheckpointTransaction>(
  store: HoleStore,
  source: HoleSource<T>,
  handle: (transactions: T[]) => unknown,
  options: HoleRecoveryOptions = {},
): Promise<HoleRecovery> {
  const maxSlots = positive("maxSlotsPerFetch", options.maxSlotsPerFetch ?? 500);
  const maxFetches = positive("maxFetches", options.maxFetches ?? 16);
  let open = await openHoles(store);
  let untried = open;
  const slotOf = new Map(open.map((hole) => [hole.signature, hole.slot]));
  const failed = new Set<string>();
  const failures: HoleRecoveryFailure[] = [];
  const recovered: CheckpointHole[] = [];
  let fetches = 0;
  let delivered = 0;

  while (untried.length > 0 && fetches < maxFetches) {
    const slots = new Set(untried.map((hole) => hole.slot));
    // Grows both ways, because a feed often lists its holes newest first.
    let from = untried[0]!.slot;
    let to = from;
    while (to - from + 1 < maxSlots && slots.has(to + 1)) to += 1;
    while (to - from + 1 < maxSlots && slots.has(from - 1)) from -= 1;
    const range = Object.freeze({ from, to });
    const wanted = untried.filter((hole) => hole.slot >= from && hole.slot <= to);
    untried = untried.filter((hole) => hole.slot < from || hole.slot > to);
    const fail = (failure: Omit<HoleRecoveryFailure, "range">): void => {
      for (const hole of failure.holes) failed.add(hole.signature);
      failures.push(Object.freeze({ range, ...failure, holes: Object.freeze([...failure.holes]) }));
    };

    fetches += 1;
    let reply: unknown;
    try {
      reply = await source({ from, to });
    } catch (cause) {
      fail({ reason: "fetch-failed", holes: wanted, detail: "the source could not read the range", cause });
      continue;
    }
    const transactions = checkReply<T>(reply, range, slotOf);
    if (typeof transactions === "string") {
      fail({ reason: "reply-invalid", holes: wanted, detail: transactions });
      continue;
    }
    const found = new Set(transactions.map((tx) => tx.signature));
    const lacking = wanted.filter((hole) => !found.has(hole.signature));
    const partial = new Set(lacking.map((hole) => hole.slot));
    if (lacking.length > 0) {
      const detail = "the reply lacks " + lacking.length + " of " + wanted.length + " recorded holes";
      fail({ reason: "reply-incomplete", holes: wanted.filter((hole) => partial.has(hole.slot)), detail });
    }
    const repaired = wanted.filter((hole) => !partial.has(hole.slot));
    if (repaired.length === 0) continue;

    const whole = transactions.filter((tx) => !partial.has(tx.slot));
    delivered += whole.length;
    await handle(whole);
    // Read again: a hole recorded while the slot was fetched or processed must not be overwritten.
    const cleared = new Set(repaired.map((hole) => hole.signature));
    open = (await openHoles(store)).filter((hole) => !cleared.has(hole.signature));
    await store.write(Object.freeze([...open]));
    for (const hole of repaired) recovered.push(hole);
  }

  if (failed.size > 0 && untried.length > 0) {
    const now = await openHoles(store);
    open = [...now.filter((hole) => !failed.has(hole.signature)), ...now.filter((hole) => failed.has(hole.signature))];
    await store.write(Object.freeze([...open]));
  }
  return Object.freeze({
    fetches,
    delivered,
    recovered: Object.freeze(recovered),
    failures: Object.freeze(failures),
    open: Object.freeze(open),
  });
}
