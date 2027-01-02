/**
 * Resumable indexer checkpoint.
 *
 * A restarted indexer has to continue exactly where the last completed batch ended: no slot range
 * skipped, no committed batch delivered twice. This module keeps that position in a store the host
 * injects, so the package still chooses no database, file layout or scheduler.
 *
 * The checkpoint is the last fully processed slot, the latest processed signature in it (the RPC
 * `until` cursor) and every processed signature in that slot. The signature set is what makes resume
 * exact: transaction positions inside a slot are often unknown ("unknown-position"), so a single
 * signature cannot say which same-slot transactions were already done.
 *
 * Contract for the host:
 * - Feed finalized transactions, in batches that continue the chain-order history after the cursor
 *   with no hole (for getSignaturesForAddress: page with `before` back down to `until`, then process
 *   the whole range). A transaction at a slot before the checkpoint slot is treated as processed.
 * - One writer per store. `write` must replace the stored text atomically (write then rename for a
 *   file): a torn write is detected and refused on the next resume, never reset.
 * - The checkpoint is written only after the batch callback has completed. A crash between the
 *   callback and the write re-delivers that whole batch on resume, so the sink must be idempotent by
 *   event id (the runner's file store is: a repeated event id is deduplicated).
 *
 * A checkpoint that fails to decode is refused with a CheckpointError. Starting again from the
 * beginning, or from "now", is an operator decision, never a silent fallback here.
 */

import { createHash } from "node:crypto";
import { canonicalEventId, planBackfill, transactionPosition, validateEvent, type EventEnvelope, type SlotRange } from "@bark/stream";

/** The only checkpoint format this module reads or writes. */
export const CHECKPOINT_VERSION = 1;

export interface IndexerCheckpoint {
  readonly version: typeof CHECKPOINT_VERSION;
  /** The last fully processed slot: the slot of the latest transaction of the last completed batch. */
  readonly slot: number;
  /** The latest processed transaction in `slot`; pass it as `until` to read only newer signatures. */
  readonly signature: string;
  /** Every processed signature in `slot`, sorted by code unit and unique; contains `signature`. */
  readonly slotSignatures: readonly string[];
}

/** Text persistence the host injects (memory, file, key-value row). */
export interface CheckpointStore {
  /** The stored text, or null when no checkpoint was ever written. */
  read(): string | null | Promise<string | null>;
  /** Replace the stored text atomically. */
  write(text: string): void | Promise<void>;
}

/** The transaction fields the checkpoint orders by; `RpcTransaction` satisfies it. */
export interface CheckpointTransaction {
  readonly slot: number;
  readonly signature: string;
  readonly transactionIndex?: number;
}

/** Where a restarted indexer continues: from its configured start, or strictly after a checkpoint. */
export type ResumeCursor =
  | { readonly kind: "start" }
  | { readonly kind: "after"; readonly checkpoint: IndexerCheckpoint };

export type CheckpointErrorCode =
  /** Stored text that is not a well-formed, checksum-matching checkpoint. */
  | "corrupt"
  /** A well-formed record of a version this module does not read. */
  | "unsupported-version"
  /** A transaction whose slot or signature cannot be ordered. */
  | "invalid-transaction"
  /** A transaction at or before the checkpoint passed to advanceCheckpoint. */
  | "not-after-checkpoint";

export class CheckpointError extends Error {
  constructor(readonly code: CheckpointErrorCode, message: string) {
    super(message);
    this.name = "CheckpointError";
  }
}

/**
 * Default bound on `slotSignatures`: 65,536 signatures in one slot. A block's compute-cost limit
 * keeps a real slot far below that. Only a malformed or hostile feed should reach it. At the
 * 128-character signature limit a checkpoint file then stays under about 8.6 MB.
 */
export const MAX_SLOT_SIGNATURES = 65_536;

export interface CheckpointBoundOptions {
  /** Most processed signatures one checkpoint slot may hold; defaults to MAX_SLOT_SIGNATURES. */
  readonly maxSlotSignatures?: number;
}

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

export interface CheckpointedBatch<T extends CheckpointTransaction, R> {
  /** The cursor the batch resumed from. */
  readonly cursor: ResumeCursor;
  /** Transactions after the cursor, in input order; the batch callback received exactly these. */
  readonly pending: readonly T[];
  /** Transactions at or before the cursor, left out because a committed batch already covered them. */
  readonly skipped: number;
  /** What the batch callback returned. */
  readonly result: R;
  /** The checkpoint after the batch; null only when none exists and nothing was pending. */
  readonly checkpoint: IndexerCheckpoint | null;
  /** True when the store was written; false when nothing was pending (an idempotent re-run). */
  readonly written: boolean;
}

const SIGNATURE = /^[\x21-\x7e]{1,128}$/u;
const KEYS = ["version", "slot", "signature", "slotSignatures", "sha256"] as const;

function isSlot(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isSignature(value: unknown): value is string {
  return typeof value === "string" && SIGNATURE.test(value);
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function body(checkpoint: IndexerCheckpoint): string {
  return JSON.stringify({
    version: checkpoint.version,
    slot: checkpoint.slot,
    signature: checkpoint.signature,
    slotSignatures: checkpoint.slotSignatures,
  });
}

function digest(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** A well-formed version this module does not handle: a safe integer other than CHECKPOINT_VERSION. */
function isOtherVersion(version: unknown): boolean {
  return typeof version === "number" && Number.isSafeInteger(version) && version !== CHECKPOINT_VERSION;
}

/**
 * Checks the slot, signature and slotSignatures fields and returns them as a fresh record, or the
 * reason they are refused. Every field and every slotSignatures element is read exactly once, and
 * only the array's own elements count, so a hole is refused even when a prototype supplies a value
 * for it. The returned copy holds exactly the values that passed; encoding hashes and writes that
 * copy, so a getter, an array `toJSON` or a later mutation of the caller's object cannot put
 * different signatures into the stored text. The version is the caller's to check first.
 */
function checkShape(fields: object): IndexerCheckpoint | string {
  const { slot, signature, slotSignatures: all } = fields as Record<string, unknown>;
  if (!isSlot(slot)) return "slot is not a nonnegative safe integer";
  if (!isSignature(signature)) return "signature is not 1-128 printable ASCII characters";
  if (!Array.isArray(all)) return "slotSignatures is not a nonempty array";
  const length = all.length;
  if (length === 0) return "slotSignatures is not a nonempty array";
  const copy: string[] = [];
  for (let i = 0; i < length; i += 1) {
    if (!Object.hasOwn(all, i)) return "slotSignatures is sparse: index " + i + " is a hole";
    const value: unknown = all[i];
    if (!isSignature(value)) return "slotSignatures holds an invalid signature";
    if (i > 0 && compareText(copy[i - 1]!, value) >= 0) return "slotSignatures is not sorted and unique";
    copy.push(value);
  }
  if (!copy.includes(signature)) return "slotSignatures does not contain signature";
  return { version: CHECKPOINT_VERSION, slot, signature, slotSignatures: Object.freeze(copy) };
}

/**
 * Canonical text with a SHA-256 checksum over the fields, so a flipped digit is refused, not resumed.
 * A value that is not a checkpoint object (null, a primitive, an array, a function) or a missing or
 * malformed version is refused as corrupt; a safe-integer version other than CHECKPOINT_VERSION is
 * refused as unsupported, the same split decodeCheckpoint makes.
 */
export function encodeCheckpoint(checkpoint: IndexerCheckpoint): string {
  const refused = (why: string) => new CheckpointError("corrupt", "refusing to write checkpoint: " + why);
  const value: unknown = checkpoint;
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw refused("it is not an object");
  const version = (value as Record<string, unknown>).version;
  if (isOtherVersion(version)) {
    throw new CheckpointError("unsupported-version", "only checkpoint version " + CHECKPOINT_VERSION + " is written");
  }
  if (version !== CHECKPOINT_VERSION) throw refused("missing or invalid version");
  const fields = checkShape(value);
  if (typeof fields === "string") throw refused(fields);
  const text = body(fields);
  return text.slice(0, -1) + ",\"sha256\":\"" + digest(text) + "\"}";
}

/** Reads stored text back; anything but the exact canonical form of a valid checkpoint is refused. */
export function decodeCheckpoint(text: unknown): IndexerCheckpoint {
  const corrupt = (why: string) => new CheckpointError("corrupt", "checkpoint refused: " + why);
  if (typeof text !== "string") throw corrupt("stored value is not text");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw corrupt("not valid JSON");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw corrupt("not an object");
  const record = parsed as Record<string, unknown>;
  const version = record.version;
  if (isOtherVersion(version)) {
    throw new CheckpointError("unsupported-version", "checkpoint version " + version + " is not readable here");
  }
  if (version !== CHECKPOINT_VERSION) throw corrupt("missing or invalid version");
  const keys = Object.keys(record);
  if (keys.length !== KEYS.length || KEYS.some((key) => !Object.hasOwn(record, key))) throw corrupt("unexpected fields");
  const checkpoint = checkShape(record);
  if (typeof checkpoint === "string") throw corrupt(checkpoint);
  if (record.sha256 !== digest(body(checkpoint))) throw corrupt("checksum mismatch");
  if (encodeCheckpoint(checkpoint) !== text) throw corrupt("not in canonical form");
  return checkpoint;
}

/** Loads the cursor to resume from. A corrupt checkpoint throws; it is never treated as "start". */
export async function resumeCursor(store: CheckpointStore): Promise<ResumeCursor> {
  const text = await store.read();
  if (text === null) return { kind: "start" };
  return { kind: "after", checkpoint: decodeCheckpoint(text) };
}

function checkTransaction(tx: CheckpointTransaction): void {
  if (!isSlot(tx?.slot) || !isSignature(tx?.signature)) {
    throw new CheckpointError("invalid-transaction", "a transaction needs a nonnegative safe-integer slot and a 1-128 character signature");
  }
}

/** True when every element is text and strictly greater than the one before it. A hole reads as undefined and fails. */
function isAscendingText(list: readonly unknown[]): boolean {
  let before: string | undefined;
  for (let i = 0; i < list.length; i += 1) {
    const value = list[i];
    if (typeof value !== "string" || (before !== undefined && compareText(before, value) >= 0)) return false;
    before = value;
  }
  return true;
}

/**
 * Answers `covered.includes(signature)`, by binary search where that is safe.
 * A decoded checkpoint always holds a sorted, unique list, but a caller may pass a checkpoint built
 * by hand. Binary search on a list that is out of order, or that has a hole, can give a wrong answer,
 * and a wrong "covered" drops a transaction for good. So the order is checked here, not assumed, and
 * any other list keeps the linear scan. The check reads the whole list: build one lookup per call.
 */
function coveredLookup(covered: readonly string[]): (signature: string) => boolean {
  if (!Array.isArray(covered) || !isAscendingText(covered)) return (signature) => covered.includes(signature);
  return (signature) => {
    let low = 0;
    let high = covered.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      const order = compareText(covered[middle]!, signature);
      if (order === 0) return true;
      if (order < 0) low = middle + 1;
      else high = middle;
    }
    return false;
  };
}

/**
 * The "strictly after this checkpoint" test, shared by all transactions of one call. The signature
 * list is not read until a transaction in the checkpoint's own slot needs it, so a batch of newer
 * slots pays nothing for it.
 */
function strictlyAfter(checkpoint: IndexerCheckpoint): (tx: CheckpointTransaction) => boolean {
  let isCovered: ((signature: string) => boolean) | undefined;
  return (tx) => {
    if (tx.slot !== checkpoint.slot) return tx.slot > checkpoint.slot;
    isCovered ??= coveredLookup(checkpoint.slotSignatures);
    return !isCovered(tx.signature);
  };
}

/** The transactions strictly after the cursor, in input order. Throws on a transaction it cannot order. */
export function pendingAfter<T extends CheckpointTransaction>(cursor: ResumeCursor, transactions: readonly T[]): T[] {
  for (const tx of transactions) checkTransaction(tx);
  if (cursor.kind === "start") return [...transactions];
  return transactions.filter(strictlyAfter(cursor.checkpoint));
}

/**
 * Later-in-replay order inside one slot: known positions first by position, unknown positions after
 * them by signature, as @bark/stream's compareEvents does. This picks the `until` signature
 * deterministically; it is not evidence of chain chronology, and the signature set keeps resume exact.
 */
function laterInSlot(a: CheckpointTransaction, b: CheckpointTransaction): boolean {
  const aPosition = transactionPosition(a);
  const bPosition = transactionPosition(b);
  if (aPosition !== bPosition) {
    if (aPosition === "unknown-position") return true;
    if (bPosition === "unknown-position") return false;
    return aPosition > bPosition;
  }
  return compareText(a.signature, b.signature) > 0;
}

/**
 * The checkpoint after a completed batch. Every processed transaction must be after `previous`;
 * an empty batch returns `previous` unchanged. Pure: it reads and writes no store.
 */
export function advanceCheckpoint(
  previous: IndexerCheckpoint | null,
  processed: readonly CheckpointTransaction[],
): IndexerCheckpoint | null {
  let latest: CheckpointTransaction | undefined;
  const slotOf = new Map<string, number>();
  const isAfter = previous === null ? null : strictlyAfter(previous);
  for (const tx of processed) {
    checkTransaction(tx);
    if (isAfter !== null && !isAfter(tx)) {
      throw new CheckpointError("not-after-checkpoint", "slot " + tx.slot + " transaction is already covered by the checkpoint");
    }
    const seenSlot = slotOf.get(tx.signature);
    if (seenSlot !== undefined && seenSlot !== tx.slot) {
      throw new CheckpointError("invalid-transaction", "one signature appears at two slots in the batch");
    }
    slotOf.set(tx.signature, tx.slot);
    if (latest === undefined || tx.slot > latest.slot || (tx.slot === latest.slot && laterInSlot(tx, latest))) latest = tx;
  }
  if (latest === undefined) return previous;
  const slot = latest.slot;
  const inSlot = new Set(previous !== null && previous.slot === slot ? previous.slotSignatures : []);
  for (const tx of processed) if (tx.slot === slot) inSlot.add(tx.signature);
  return {
    version: CHECKPOINT_VERSION,
    slot,
    signature: latest.signature,
    slotSignatures: Object.freeze([...inSlot].sort(compareText)),
  };
}

/**
 * Resume, process and commit one batch: load the cursor (a corrupt checkpoint throws before any
 * processing), hand the callback only the transactions after it, and write the next checkpoint once
 * the callback has completed. A throwing callback leaves the stored checkpoint untouched, so the
 * same batch is offered again on the next run. A batch with nothing pending writes nothing.
 */
export async function runCheckpointedBatch<T extends CheckpointTransaction, R>(
  store: CheckpointStore,
  transactions: readonly T[],
  handle: (pending: T[]) => R | Promise<R>,
): Promise<CheckpointedBatch<T, R>> {
  const cursor = await resumeCursor(store);
  const previous = cursor.kind === "after" ? cursor.checkpoint : null;
  const pending = pendingAfter(cursor, transactions);
  // Computed before the callback so an unorderable batch is refused before any side effect.
  const next = advanceCheckpoint(previous, pending);
  const result = await handle([...pending]);
  const written = pending.length > 0 && next !== null;
  if (written) await store.write(encodeCheckpoint(next));
  return { cursor, pending, skipped: transactions.length - pending.length, result, checkpoint: next, written };
}

/**
 * How many distinct trades one feed has delivered, with the ids and open gaps that stop a repeat from ever
 * counting again. It is one text with one checksum, so a crash keeps all of it or none.
 */
export interface TradeCount {
  readonly version: typeof CHECKPOINT_VERSION;
  readonly network: "devnet" | "localnet";
  readonly address: string;
  readonly trades: number;
  /** The lowest slot that a batch, a gap or a trade has named. Null before the first. */
  readonly fromSlot: number | null;
  /** The feed has passed every slot up to this one. Null before its first whole slot. It never goes back. */
  readonly throughSlot: number | null;
  /** True once a trade can be missing for good: evidence was cut off, or the ids that could tell were given up. */
  readonly partial: boolean;
  /** Slots that may hold missing trades, sorted. Ids counted there are never given up. So a replay settles them. */
  readonly gaps: readonly SlotRange[];
  /** From this slot on, and inside `gaps`, a trade that is not in `counted` was never counted. */
  readonly floorSlot: number;
  /** The trades seen last, each with its event id and the slot it was counted in. The oldest sighting comes first. */
  readonly counted: readonly { readonly id: string; readonly slot: number }[];
}

/** What one delivery says, already read from the caller's objects. `missing` is a `slotUnion`. */
export interface TradeDelivery {
  readonly trades: TradeCount["counted"];
  readonly missing: readonly SlotRange[];
  /** What the live feed passes with it. Null for a late delivery and for a replay. */
  readonly passed: { readonly from: number; readonly through: number } | null;
  /** The slots that a replay has read again in full. Null for a live delivery. */
  readonly replayed: SlotRange | null;
  /** Whether a transaction came without all its evidence. A replay then closes no gap. */
  readonly partial: boolean;
}

/** "undecided": new or a repeat, and nothing here can tell. It is not counted. The count is partial from then on. */
export type TradeOutcome = "counted" | "repeated" | "undecided";

/** The elements of an array itself, each read once. A hole is undefined, whatever its prototype holds. */
export function ownElements(list: unknown): unknown[] {
  if (!Array.isArray(list)) throw new CheckpointError("invalid-transaction", "a delivery needs a list, not " + typeof list);
  return Array.from({ length: list.length }, (_, at): unknown => (Object.hasOwn(list, at) ? list[at] : undefined));
}

/** The trades among some events, each field read once. Other kinds are left out. One malformed event refuses all. */
export function tradesIn(events: unknown): { readonly event: EventEnvelope; readonly trade: TradeCount["counted"][number] }[] {
  return ownElements(events).flatMap((given) => {
    const { id, kind, source, slot, index, blockTime, signature } = (given ?? {}) as EventEnvelope;
    const copy = { id, kind, source, slot, index, blockTime, signature, payload: null };
    const errors = isSignature(signature) ? validateEvent(copy).map((error) => error.code) : ["no signature"];
    if (errors.length > 0) throw new CheckpointError("invalid-transaction", "an event of the delivery is refused: " + errors.join(", "));
    return kind === "trade" ? [{ event: given as EventEnvelope, trade: { id: canonicalEventId(copy), slot } }] : [];
  });
}

/** The sorted union of slot ranges, as fresh copies. Each end is read once. Throws for a range that is not one. */
export function slotUnion(ranges: readonly SlotRange[]): SlotRange[] {
  return planBackfill([...ranges], { maxSlotsPerBatch: Number.MAX_SAFE_INTEGER }).map(({ from, to }) => ({ from, to }));
}

/** The parts of `range` outside `holes`, in order. */
function cut(range: SlotRange, holes: readonly SlotRange[]): SlotRange[] {
  return holes.reduce((parts, hole) => parts.flatMap(({ from, to }) =>
    [{ from, to: Math.min(to, hole.from - 1) }, { from: Math.max(from, hole.to + 1), to }].filter((part) => part.from <= part.to)), [range]);
}

/**
 * The trade count after one delivery, and what became of each of its trades, in order. It refuses a delivery whole. A trade
 * counts only when `previous` proves that it is new. `limit` bounds the ids and gaps of the record: the id seen
 * longest ago goes first, but none inside a gap and none of this delivery.
 */
export function advanceTradeCount(
  previous: TradeCount, delivery: TradeDelivery, limit: number,
): { readonly next: TradeCount; readonly outcomes: readonly TradeOutcome[] } {
  const { trades, passed, replayed } = delivery;
  let { floorSlot } = previous;
  const refused = (why: string) => new CheckpointError("invalid-transaction", "the delivery is refused: " + why);
  if (replayed !== null && replayed.from < (previous.fromSlot ?? Infinity)) throw refused("the replay starts below the count");
  // What is open already stays as it is. A new gap opens only where all counted ids are held.
  const added = delivery.missing.flatMap((range) => cut(range, previous.gaps));
  const open = slotUnion([...previous.gaps, ...added.flatMap((range) => cut(range, [{ from: 0, to: floorSlot - 1 }]))]);
  const isIn = (slot: number, ranges: readonly SlotRange[]) => ranges.some(({ from, to }) => slot >= from && slot <= to);
  const slotOf = new Map(previous.counted.map(({ id, slot }) => [id, slot]));
  const seen = new Set<string>();
  const outcomes = trades.map(({ id, slot }): TradeOutcome => {
    if (replayed !== null && !isIn(slot, [replayed])) throw refused("a trade at slot " + slot + " is outside the replay");
    const before = slotOf.get(id);
    if (before !== undefined && before !== slot) throw refused("one trade is at slot " + before + " and at slot " + slot);
    if (before === undefined && slot < previous.floorSlot && !isIn(slot, open)) return "undecided";
    // Set again to make it the newest: after a crash, this delivery is the one that comes again.
    slotOf.delete(id);
    slotOf.set(id, slot);
    seen.add(id);
    return before === undefined ? "counted" : "repeated";
  });

  const gaps = replayed === null || delivery.partial ? open : open.flatMap((range) => cut(range, [replayed]));
  for (const [id, slot] of slotOf) {
    if (slotOf.size + gaps.length <= limit) break;
    if (seen.has(id) || isIn(slot, gaps)) continue;
    slotOf.delete(id);
    floorSlot = Math.max(floorSlot, slot + 1);
  }
  if (slotOf.size + gaps.length > limit) throw new RangeError("the trade count needs room for more than " + limit + " ids and gaps");
  const lost = outcomes.includes("undecided") || added.some((range) => range.from < previous.floorSlot) || (replayed === null && delivery.partial);
  const named = [previous.fromSlot, passed?.from, added[0]?.from, ...trades.map(({ slot }) => slot)];
  const fromSlot = named.reduce<number | null>((lowest, slot) => (slot == null || (lowest !== null && lowest <= slot) ? lowest : slot), null);
  const through = Math.max(previous.throughSlot ?? -1, passed?.through ?? -1);
  return { outcomes, next: {
    ...previous, gaps, floorSlot, partial: previous.partial || lost, fromSlot, throughSlot: through < (fromSlot ?? 0) ? null : through,
    trades: previous.trades + outcomes.filter((outcome) => outcome === "counted").length,
    counted: Array.from(slotOf, ([id, slot]) => ({ id, slot })),
  } };
}

/** A copy with each field read once and in canonical order. Throws when a field is wrong. */
function checkTradeCount(value: TradeCount): TradeCount {
  const { version, network, address, trades, fromSlot, throughSlot, partial, gaps, floorSlot, counted } = value;
  if (isOtherVersion(version)) throw new CheckpointError("unsupported-version", "trade count version " + version + " is not readable here");
  const ids = ownElements(counted).map((entry) => (({ id, slot }) => ({ id, slot }))(entry as TradeCount["counted"][number]));
  const isSound = version === CHECKPOINT_VERSION && (network === "devnet" || network === "localnet") && isSignature(address)
    && [trades, fromSlot === null ? 0 : fromSlot, throughSlot === null ? 0 : throughSlot, floorSlot].every(isSlot) && typeof partial === "boolean"
    && ids.every(({ id, slot }) => typeof id === "string" && id.length > 0 && isSlot(slot)) && new Set(ids.map(({ id }) => id)).size === ids.length && trades >= ids.length;
  if (!isSound) throw new CheckpointError("corrupt", "trade count refused: a field is missing or malformed");
  return { version, network, address, trades, fromSlot, throughSlot, partial, gaps: slotUnion(ownElements(gaps) as SlotRange[]), floorSlot, counted: ids };
}

/** Canonical text of a trade count with a SHA-256 checksum, as `encodeCheckpoint` makes for a checkpoint. */
export function encodeTradeCount(count: TradeCount): string {
  const text = JSON.stringify(checkTradeCount(count));
  return text.slice(0, -1) + ",\"sha256\":\"" + digest(text) + "\"}";
}

/** Reads the text back. Text that is not the canonical form of a sound trade count is refused. It never reads as a fresh start. */
export function decodeTradeCount(text: unknown): TradeCount {
  try {
    const count = checkTradeCount(JSON.parse(text as string) as TradeCount);
    if (encodeTradeCount(count) === text) return count;
  } catch (error) {
    if (error instanceof CheckpointError && error.code === "unsupported-version") throw error;
  }
  throw new CheckpointError("corrupt", "trade count refused: not the canonical text of a sound trade count");
}
