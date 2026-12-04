/**
 * A file-backed event store.
 *
 * The point of this class is not persistence - it is *proving the loop* without choosing a
 * database. Once an indexer can write events and a page can read trades back out of them, a
 * Postgres or ClickHouse decision becomes an optimisation instead of a prerequisite.
 *
 * Format: JSONL, one envelope per line, appended in order. Bigints are encoded as decimal strings
 * because JSON has no integer type wide enough for lamports, and a store that silently rounds
 * token amounts is worse than no store.
 *
 * Requires a single writer instance per path. Reopening deduplicates persisted events but does
 * not coordinate overlapping writers.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { canonicalEventId, compareEvents, mergeReplayOccurrence, validateEvent, type EventEnvelope, type EventSource, type TradePayload } from "@bark/stream";
import type { Trade } from "@bark/chart";
import { appendGapJournal, clearPendingMarker, isRecord, isSlot, readGapJournal, readPendingMarker,
  replacePendingMarker, unknownIntervals, type HistoryGap, type HistoryStatus } from "./history.js";
export type { HistoryGap, HistoryGapReason, HistoryStatus, UnknownInterval } from "./history.js";

export interface AppendResult {
  added: number;
  duplicates: number;
}

/** Identifies a transaction to refetch/redecode, not a trade or an on-chain failure. */
export interface DecodeFailure {
  source: EventSource;
  signature: string;
  slot: number;
  reason: "decode-error";
  attempts: number;
}

function encode(event: EventEnvelope): string {
  const payload = event.payload;
  return JSON.stringify(!isRecord(payload) ? event : {
    ...event,
    payload: {
      ...payload,
      ...(typeof payload.baseSize === "bigint" ? { baseSize: payload.baseSize.toString() } : {}),
      ...(typeof payload.quoteSize === "bigint" ? { quoteSize: payload.quoteSize.toString() } : {}),
    },
  });
}

function envelope(value: unknown): value is EventEnvelope {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.signature !== "string"
    || typeof value.kind !== "string" || typeof value.source !== "string"
    || !isSlot(value.slot) || !isSlot(value.index)
    || (value.transactionIndex !== undefined && !isSlot(value.transactionIndex))
    || typeof value.blockTime !== "number" || !Object.hasOwn(value, "payload")
    || (value.mint !== undefined && typeof value.mint !== "string")
    || (value.pool !== undefined && typeof value.pool !== "string")) return false;
  // validateEvent's typed signature is checked above; it also guards source/kind and all ordinals.
  return validateEvent(value as unknown as EventEnvelope).length === 0;
}

function exactAmount(value: unknown): bigint {
  if (typeof value === "string" && /^-?(0|[1-9]\d*)$/.test(value)) return BigInt(value);
  // Older JSONL may use a numeric amount. Only its safely representable subset is exact.
  if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value);
  throw new Error("invalid stored amount");
}

function decode(value: unknown): EventEnvelope {
  if (!envelope(value)) throw new Error("invalid persisted envelope");
  const payload = value.payload;
  if (!isRecord(payload)) return value;
  return {
    ...value,
    payload: {
      ...payload,
      ...(payload.baseSize === undefined ? {} : { baseSize: exactAmount(payload.baseSize) }),
      ...(payload.quoteSize === undefined ? {} : { quoteSize: exactAmount(payload.quoteSize) }),
    },
  };
}

export class FileEventStore {
  private readonly path: string;
  private events: EventEnvelope[];
  private readonly eventsById: Map<string, EventEnvelope>;
  private writeUncertain = false;
  private malformedRows = 0;
  private malformedExtent = false;
  private readonly problemSlots = new Set<number>();
  private readonly conflictingOccurrences = new Set<string>();
  /**
   * Trades by mint, kept in append order.
   *
   * tradesFor used to scan every event and sort on each call. With a week of indexing that is the
   * difference between a page and a timeout. Sorting the mint's bucket on read also handles
   * out-of-order appends from live ingestion and backfill.
   */
  private readonly tradesByMint: Map<string, EventEnvelope[]>;

  constructor(path: string) {
    this.path = path;
    this.events = [];
    this.eventsById = new Map();
    this.tradesByMint = new Map();
    if (existsSync(path)) {
      const content = readFileSync(path, "utf8");
      this.load(content);
      // Defer tail recovery until the next append so read-only opens remain read-only.
      this.writeUncertain = content.length > 0 && !content.endsWith("\n");
    }
  }

  private index(event: EventEnvelope): void {
    if (event.kind !== "trade" || event.mint === undefined) return;
    const bucket = this.tradesByMint.get(event.mint);
    if (bucket === undefined) {
      this.tradesByMint.set(event.mint, [event]);
    } else {
      bucket.push(event);
    }
  }

  /** Publish a persisted observation, retaining its first display ID and append position. */
  private publish(event: EventEnvelope): void {
    const id = canonicalEventId(event);
    const previous = this.eventsById.get(id);
    if (previous === undefined) {
      this.events.push(event);
      this.eventsById.set(id, event);
      this.index(event);
      return;
    }
    // The objects are private; updating an indexed occurrence in place also updates its
    // position metadata in the mint bucket. If replay supplies a previously unknown mint,
    // the event becomes indexable for the first time.
    const hadMint = previous.mint !== undefined;
    Object.defineProperties(previous, Object.getOwnPropertyDescriptors(event));
    if (!hadMint) this.index(previous);
  }

  private malformed(value: unknown): void {
    this.malformedRows++;
    if (isRecord(value) && isSlot(value.slot)) this.problemSlots.add(value.slot);
    else this.malformedExtent = true;
  }

  private load(content: string, recovering = false): void {
    // An uncertain append may have committed some complete rows. Rebuild the same validated
    // snapshot as a fresh reader to avoid counting the same corrupt row/conflict twice.
    this.events = [];
    this.eventsById.clear();
    this.tradesByMint.clear();
    this.malformedRows = 0;
    this.malformedExtent = false;
    this.problemSlots.clear();
    this.conflictingOccurrences.clear();
    let conflicts = 0;
    for (const line of content.split("\n")) {
      if (line.trim().length === 0) continue;
      let raw: unknown;
      let event: EventEnvelope;
      try {
        raw = JSON.parse(line);
        event = decode(raw);
      } catch {
        this.malformed(raw);
        continue;
      }
      const id = canonicalEventId(event);
      const previous = this.eventsById.get(id);
      if (previous !== undefined) {
        const merged = mergeReplayOccurrence(previous, event);
        if (merged.conflictFields.length > 0) {
          conflicts++;
          this.conflictingOccurrences.add(id);
          this.problemSlots.add(previous.slot);
          this.problemSlots.add(event.slot);
          continue;
        }
        event = merged.event;
      }
      this.publish(event);
    }
    if (!recovering && conflicts > 0) {
      process.emitWarning(`FileEventStore ignored ${conflicts} conflicting persisted duplicate event(s); kept first occurrence.`);
    }
  }

  /** Recover both reopened unterminated tails and uncertain writes in this process. */
  private recoverWrite(): void {
    let content: string;
    try {
      content = readFileSync(this.path, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      content = "";
    }
    // Isolate any incomplete final record before writing more JSONL. Keep recovery pending
    // if this itself fails. Like normal appends, recovery assumes a single writer.
    if (content.length > 0 && !content.endsWith("\n")) {
      appendFileSync(this.path, "\n", "utf8");
    }
    this.load(content, true);
    this.writeUncertain = false;
  }

  /** Appends new occurrences and compatible enrichments. Duplicates count attempts, not rows.
   * Direct typed callers own envelope validity (as the bundled indexer does); malformed imports
   * are rejected before deduplication on load, and malformed typed appends mark history unknown.
   * Conflicts are recorded separately and do not overwrite the prior observation. */
  append(incoming: EventEnvelope[]): AppendResult {
    if (this.writeUncertain) this.recoverWrite();
    const staged = new Map<string, EventEnvelope>();
    const writes: EventEnvelope[] = [];
    const conflicts: HistoryGap[] = [];
    let duplicates = 0;
    let added = 0;
    for (const event of incoming) {
      const id = canonicalEventId(event);
      const previous = staged.get(id) ?? this.eventsById.get(id);
      let next: EventEnvelope;
      if (previous !== undefined) {
        duplicates++;
        const merged = mergeReplayOccurrence(previous, event);
        if (merged.conflictFields.length > 0) {
          for (const slot of new Set([previous.slot, event.slot])) {
            conflicts.push({ source: previous.source, signature: previous.signature,
              slot: isSlot(slot) ? slot : null, reason: "conflicting-occurrence",
              occurrenceId: id, conflictFields: merged.conflictFields });
          }
          continue;
        }
        // Omitted optional fields and explicit undefined have the same JSON representation.
        if (isDeepStrictEqual(merged.event, previous) || encode(merged.event) === encode(previous)) continue;
        next = structuredClone(merged.event);
      } else {
        added++;
        // Never append a new ambiguous legacy ID from a complete legacy envelope producer.
        next = structuredClone(id === event.id ? event : { ...event, id });
      }
      staged.set(id, next);
      writes.push(next);
    }
    // A failed diagnostic append must fail the operation rather than conceal the conflict.
    this.recordHistoryGaps(conflicts);
    if (writes.length > 0) {
      mkdirSync(dirname(this.path), { recursive: true });
      const content = writes.map((event) => encode(event) + "\n").join("");
      this.writeUncertain = true;
      appendFileSync(this.path, content, "utf8");
      this.writeUncertain = false;
      for (const event of writes) {
        if (!envelope(event)) this.malformed(event);
        this.publish(event);
      }
    }
    return { added, duplicates };
  }

  /** Preserve compatibility with the original AUD-150 decoder quarantine sidecar. */
  recordDecodeFailures(failures: readonly DecodeFailure[]): void {
    appendGapJournal(this.path + ".decode-failures.jsonl", failures);
  }

  recordHistoryGaps(gaps: readonly HistoryGap[]): void {
    appendGapJournal(this.path + ".history-gaps.jsonl", gaps);
  }

  /** Mark fetched work before attempting decode/write. On restart, any prior marker is unknown
   * history, so preserve its diagnostic before atomically replacing it with the new batch. */
  recordPendingBatch(gaps: readonly HistoryGap[]): void {
    if (gaps.length === 0) return;
    const path = this.path + ".pending.json";
    const prior = readPendingMarker(path);
    const preserved = [...prior.gaps];
    if (prior.malformedRows > 0) preserved.push({
      source: gaps[0]!.source, slot: null, reason: "unpersisted-batch",
    });
    this.recordHistoryGaps(preserved);
    replacePendingMarker(path, gaps);
  }

  clearPendingBatch(): void {
    clearPendingMarker(this.path + ".pending.json");
  }

  /** Aggregate-only status: never expose raw signatures/diagnostic payloads to the HTTP surface. */
  historyStatus(additionalGaps: readonly HistoryGap[] = []): HistoryStatus {
    const slots = new Set(this.problemSlots);
    const conflicts = new Set(this.conflictingOccurrences);
    const quarantined = new Set<string>();
    let malformedRows = this.malformedRows;
    let unknownExtent = this.malformedExtent;
    const evidence = [
      readGapJournal(this.path + ".decode-failures.jsonl"),
      readGapJournal(this.path + ".history-gaps.jsonl"),
      readPendingMarker(this.path + ".pending.json"),
      { gaps: additionalGaps, malformedRows: 0 },
    ];
    for (const item of evidence) {
      malformedRows += item.malformedRows;
      if (item.malformedRows > 0) unknownExtent = true;
      for (const gap of item.gaps) {
        if (gap.slot === null) unknownExtent = true;
        else slots.add(gap.slot);
        if (gap.reason === "decode-error") quarantined.add(JSON.stringify([gap.source, gap.signature]));
        if (gap.reason === "conflicting-occurrence") conflicts.add(gap.occurrenceId ?? JSON.stringify([gap.source, gap.signature]));
      }
    }
    return {
      status: "unknown", finality: "unverified",
      unknownIntervals: unknownIntervals(slots), unknownExtent, malformedRows,
      conflicts: conflicts.size, quarantined: quarantined.size,
      orderingUncertain: this.events.some(event => !isSlot(event.transactionIndex)),
    };
  }

  /** Mint-local indication of uncertain ordering among observed trades (not completeness). */
  orderingUncertainFor(mint: string): boolean {
    return this.tradesByMint.get(mint)?.some(event => !isSlot(event.transactionIndex)) ?? false;
  }

  all(): EventEnvelope[] {
    return structuredClone(this.events);
  }

  /**
   * A point-in-time, detached snapshot for read-only callers. Copy the envelopes and their
   * payloads as well as the array: TypeScript's readonly array alone cannot protect the index
   * or persisted record from edits by another consumer.
   */
  snapshot(): readonly EventEnvelope[] {
    return this.all();
  }

  /** A detached most recent event, or undefined, without copying the array. */
  lastEvent(): EventEnvelope | undefined {
    const event = this.events[this.events.length - 1];
    return event === undefined ? undefined : structuredClone(event);
  }

  /** Number of indexed trades for a mint, without building the Trade objects. */
  tradeCountFor(mint: string): number {
    return this.tradesByMint.get(mint)?.length ?? 0;
  }

  /** Trades for one mint in replay order, in the shape the chart contract expects. */
  tradesFor(mint: string): Trade[] {
    const bucket = this.tradesByMint.get(mint) ?? [];
    return [...bucket]
      .sort(compareEvents)
      .map((event) => {
        const payload = event.payload as TradePayload;
        return {
          timestamp: event.blockTime,
          price: payload.price,
          baseSize: payload.baseSize,
          quoteSize: payload.quoteSize,
          ...(payload.quoteMint === undefined ? {} : { quoteMint: payload.quoteMint }),
        };
      });
  }

  size(): number {
    return this.events.length;
  }
}
