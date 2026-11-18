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
 *   order     slot plus intra-slot index, so replay is total
 *   source    named, so a decoder bug can be traced to one program
 *   time      blockTime, not wall clock, so history is stable
 *   payload   typed per kind, never a raw blob
 */

export type EventKind = "trade" | "launch" | "graduation" | "liquidity" | "settlement" | "fee-claim";

export type EventSource = "pumpfun" | "pumpswap" | "bags" | "raydium" | "meteora" | "bark";

export interface EventEnvelope<T = unknown> {
  /** signature:index - deterministic and unique per on-chain event. */
  id: string;
  kind: EventKind;
  source: EventSource;
  slot: number;
  /** Transaction index within the slot; orders events that share a slot. */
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
  | "invalid-time"
  | "unknown-kind"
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

/** The canonical id for an event. Two different events can never share one. */
export function eventId(signature: string, index: number): string {
  return signature + ":" + index;
}

export function validateEvent(event: EventEnvelope): EventError[] {
  const errors: EventError[] = [];
  if (event.signature.length === 0) {
    errors.push({ code: "empty-signature", message: "an event needs a signature" });
  }
  if (event.slot < 0) {
    errors.push({ code: "negative-slot", message: "slot cannot be negative" });
  }
  if (event.index < 0) {
    errors.push({ code: "negative-index", message: "transaction index cannot be negative" });
  }
  if (!Number.isFinite(event.blockTime) || event.blockTime <= 0) {
    errors.push({ code: "invalid-time", message: "blockTime must be a positive unix timestamp" });
  }
  if (!KINDS.has(event.kind)) {
    errors.push({ code: "unknown-kind", message: "unknown event kind: " + String(event.kind) });
  }
  if (event.id !== eventId(event.signature, event.index)) {
    errors.push({
      code: "id-mismatch",
      message: "id must equal signature:index, got " + event.id,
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
    if (seen.has(event.id)) continue;
    seen.add(event.id);
    unique.push(event);
  }
  return unique;
}

/**
 * Orders events for replay: by slot, then by transaction index.
 *
 * Stable within a transaction because the index is part of the id; equal ids cannot occur after
 * dedupe, so this comparison is total.
 */
export function orderEvents(events: EventEnvelope[]): EventEnvelope[] {
  return [...events].sort((a, b) => (a.slot === b.slot ? a.index - b.index : a.slot - b.slot));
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
