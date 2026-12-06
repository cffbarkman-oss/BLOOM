/**
 * The indexer event envelope.
 *
 * Every Bark surface is downstream of one stream: the chart needs trades, the execution layer needs
 * settlements, the launch pages need graduations and releases. If each consumer parses chain data
 * itself they will disagree, and the disagreement will be invisible until a user screenshots two
 * pages that contradict each other.
 *
 * So the indexer emits one envelope type with five properties that make it safe to replay:
 *
 *   id        deterministic, so ingestion is idempotent
 *   order     slot, transaction position when known, and event ordinal
 *   source    named, so a decoder bug can be traced to one program
 *   time      blockTime, not wall clock, so history is stable
 *   payload   typed per kind, never a raw blob
 */

export type EventKind = "trade" | "launch" | "graduation" | "liquidity" | "settlement" | "fee-claim";

export type EventSource = "pumpfun" | "pumpswap" | "bags" | "raydium" | "meteora" | "bark";

export interface EventEnvelope<T = unknown> {
  /** signature:source:kind:index - deterministic; signature:index is the legacy format. */
  id: string;
  kind: EventKind;
  source: EventSource;
  slot: number;
  /** Actual transaction position within the block; absent means unknown (including legacy events). */
  transactionIndex?: number;
  /** Event occurrence ordinal within the transaction for this source and kind. */
  index: number;
  /** Unix seconds from the block, never the ingest clock. */
  blockTime: number;
  signature: string;
  mint?: string;
  pool?: string;
  payload: T;
}

export type EventErrorCode =
  | "empty-signature"
  | "negative-slot"
  | "negative-index"
  | "invalid-transaction-index"
  | "invalid-time"
  | "unknown-kind"
  | "unknown-source"
  | "id-mismatch";

export interface EventError {
  code: EventErrorCode;
  message: string;
}

const KINDS: ReadonlySet<string> = new Set<EventKind>([
  "trade",
  "launch",
  "graduation",
  "liquidity",
  "settlement",
  "fee-claim",
]);
const SOURCES: ReadonlySet<string> = new Set<EventSource>([
  "pumpfun",
  "pumpswap",
  "bags",
  "raydium",
  "meteora",
  "bark",
]);

/** The canonical id for an event occurrence. */
export function eventId(signature: string, index: number, source: EventSource, kind: EventKind): string;
/** Legacy id for existing records; new producers must supply source and kind. */
export function eventId(signature: string, index: number): string;
export function eventId(signature: string, index: number, source?: EventSource, kind?: EventKind): string {
  if (source === undefined && kind === undefined) return signature + ":" + index;
  if (source === undefined || kind === undefined) throw new Error("event id needs both source and kind");
  return signature + ":" + source + ":" + kind + ":" + index;
}

function isOrdinal(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

type EventIdentity = Pick<EventEnvelope, "id"> & Partial<Pick<EventEnvelope, "signature" | "index" | "source" | "kind">>;

/** Upgrades a legacy occurrence's id only when its full identity is known. */
export function canonicalEventId(event: EventIdentity): string {
  const { id, signature, index, source, kind } = event;
  if (typeof signature === "string" && signature.length > 0 && isOrdinal(index)
    && source !== undefined && SOURCES.has(source) && kind !== undefined && KINDS.has(kind)
    && id === eventId(signature, index)) {
    return eventId(signature, index, source, kind);
  }
  return id;
}

export function validateEvent(event: EventEnvelope): EventError[] {
  const errors: EventError[] = [];
  if (event.signature.length === 0) {
    errors.push({ code: "empty-signature", message: "an event needs a signature" });
  }
  if (!isOrdinal(event.slot)) {
    errors.push({ code: "negative-slot", message: "slot must be a nonnegative safe integer" });
  }
  if (!isOrdinal(event.index)) {
    errors.push({ code: "negative-index", message: "event ordinal must be a nonnegative safe integer" });
  }
  if (event.transactionIndex !== undefined && !isOrdinal(event.transactionIndex)) {
    errors.push({ code: "invalid-transaction-index", message: "transaction index must be a nonnegative safe integer" });
  }
  if (!Number.isFinite(event.blockTime) || event.blockTime <= 0) {
    errors.push({ code: "invalid-time", message: "blockTime must be a positive unix timestamp" });
  }
  if (!KINDS.has(event.kind)) {
    errors.push({ code: "unknown-kind", message: "unknown event kind: " + String(event.kind) });
  }
  if (!SOURCES.has(event.source)) {
    errors.push({ code: "unknown-source", message: "unknown event source: " + String(event.source) });
  }
  if (event.id !== eventId(event.signature, event.index)
    && !(SOURCES.has(event.source) && KINDS.has(event.kind)
      && event.id === eventId(event.signature, event.index, event.source, event.kind))) {
    errors.push({
      code: "id-mismatch",
      message: "id must equal signature:source:kind:index (or legacy signature:index), got " + event.id,
    });
  }
  return errors;
}

/** Throws unless every event is valid, so a bad batch never reaches storage. */
export function assertEvents(events: EventEnvelope[]): void {
  for (const event of events) {
    const errors = validateEvent(event);
    if (errors.length > 0) {
      throw new Error(
        "invalid event " + event.id + " - " + errors.map((e) => e.code + ": " + e.message).join("; "),
      );
    }
  }
}

/**
 * Removes duplicate ids, keeping the first occurrence.
 *
 * Ingestion retries on failure, so duplicates are normal; they must be free, not an error. Keeping
 * the first rather than the last is deliberate: a replay should never overwrite an event that was
 * already stored and possibly already consumed.
 */
export function dedupe(events: EventEnvelope[]): EventEnvelope[] {
  const seen = new Set<string>();
  const unique: EventEnvelope[] = [];
  for (const event of events) {
    const id = canonicalEventId(event);
    if (seen.has(id)) continue;
    seen.add(id);
    unique.push(id === event.id ? event : { ...event, id });
  }
  return unique;
}

/** Ordering metadata, also accepted from lightweight backfill records. */
export type EventOrderKey = EventIdentity & Pick<EventEnvelope, "slot" | "transactionIndex">;

/** A missing or malformed transaction index supplies no block-position evidence.
 * The occurrence index is local to its transaction and must never stand in for it.
 * On the legacy wire, unknown-position is represented by an absent transactionIndex. */
export function transactionPosition(event: { transactionIndex?: number }): number | "unknown-position" {
  return isOrdinal(event.transactionIndex) ? event.transactionIndex : "unknown-position";
}

function occurrenceKey(event: EventOrderKey): { signature: string; index: number } {
  if (event.signature !== undefined && isOrdinal(event.index)) {
    return { signature: event.signature, index: event.index };
  }
  // Lightweight backfill records may contain only an id. Recover its transaction signature and
  // numeric event ordinal from either format, not a transaction position.
  const qualified = /^(.+):([^:]+):([^:]+):(0|[1-9]\d*)$/.exec(event.id);
  const match = /^(.+):(0|[1-9]\d*)$/.exec(event.id);
  const ordinal = Number(match?.[2]);
  const signature = qualified !== null && SOURCES.has(qualified[2]) && KINDS.has(qualified[3])
    ? qualified[1] : match?.[1];
  return {
    signature: event.signature ?? (signature !== undefined && isOrdinal(ordinal) ? signature : event.id),
    index: isOrdinal(event.index) ? event.index : isOrdinal(ordinal) ? ordinal : 0,
  };
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Shared replay order: slot, actual transaction position, then occurrence within a transaction.
 * Unknown transaction positions sort after known positions, using signature and numeric event
 * ordinal for deterministic replay only. This fallback is not evidence of chain chronology.
 */
export function compareEvents(a: EventOrderKey, b: EventOrderKey): number {
  if (a.slot !== b.slot) return a.slot - b.slot;
  const aPosition = transactionPosition(a);
  const bPosition = transactionPosition(b);
  if (aPosition !== bPosition) {
    if (aPosition === "unknown-position") return 1;
    if (bPosition === "unknown-position") return -1;
    return aPosition < bPosition ? -1 : 1;
  }
  const aOccurrence = occurrenceKey(a);
  const bOccurrence = occurrenceKey(b);
  return compareText(aOccurrence.signature, bOccurrence.signature)
    || aOccurrence.index - bOccurrence.index
    || compareText(canonicalEventId(a), canonicalEventId(b));
}

/** Returns a replay-ordered copy without mutating delivery order. */
export function orderEvents<T extends EventEnvelope>(events: T[]): T[] {
  return [...events].sort(compareEvents);
}

/** Slots missing from a replay window, which usually means a gap in the stream, not a quiet chain. */
export function slotGaps(events: EventEnvelope[]): Array<{ from: number; to: number }> {
  const slots = [...new Set(events.map((e) => e.slot))].sort((a, b) => a - b);
  const gaps: Array<{ from: number; to: number }> = [];
  for (let i = 1; i < slots.length; i += 1) {
    const previous = slots[i - 1]!;
    const current = slots[i]!;
    if (current - previous > 1) {
      gaps.push({ from: previous + 1, to: current - 1 });
    }
  }
  return gaps;
}
