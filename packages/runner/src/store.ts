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

import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync } from "node:fs";
import { dirname } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { canonicalEventId, compareEvents, type EventEnvelope, type EventSource, type TradePayload } from "@bark/stream";
import type { Trade } from "@bark/chart";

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

interface SerializedEvent extends Omit<EventEnvelope, "payload"> {
  payload: unknown;
}

function encode(event: EventEnvelope): string {
  const payload = event.payload as { price?: number; baseSize?: bigint; quoteSize?: bigint } | undefined;
  const serialized: SerializedEvent = {
    ...event,
    payload:
      payload === undefined
        ? event.payload
        : {
            ...payload,
            ...(typeof payload.baseSize === "bigint" ? { baseSize: payload.baseSize.toString() } : {}),
            ...(typeof payload.quoteSize === "bigint" ? { quoteSize: payload.quoteSize.toString() } : {}),
          },
  };
  return JSON.stringify(serialized);
}

function decode(line: string): EventEnvelope {
  const parsed = JSON.parse(line) as SerializedEvent;
  const payload = parsed.payload as { baseSize?: string; quoteSize?: string } | undefined;
  return {
    ...parsed,
    payload:
      payload === undefined
        ? parsed.payload
        : {
            ...payload,
            ...(payload.baseSize !== undefined ? { baseSize: BigInt(payload.baseSize) } : {}),
            ...(payload.quoteSize !== undefined ? { quoteSize: BigInt(payload.quoteSize) } : {}),
          },
  } as EventEnvelope;
}

export class FileEventStore {
  private readonly path: string;
  private events: EventEnvelope[];
  private readonly eventsById: Map<string, EventEnvelope>;
  private writeUncertain = false;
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

  private load(content: string, recovering = false): void {
    let conflicts = 0;
    for (const line of content.split("\n")) {
      if (line.trim().length === 0) continue;
      let event: EventEnvelope;
      try {
        event = decode(line);
      } catch {
        // a torn final line is normal when a process died mid-append; skip it rather than
        // refusing to load the store at all
        continue;
      }
      // Old rows retain their published IDs (including pagination cursors), but their
      // identity keys must match qualified IDs on replay.
      const id = canonicalEventId(event);
      const previous = this.eventsById.get(id);
      if (previous !== undefined) {
        // On reopen both rows came from disk. During recovery, the previous event may still
        // have its pre-serialization representation, so only report conflicts on reopen.
        if (!recovering && !isDeepStrictEqual({ ...previous, id }, { ...event, id })) conflicts += 1;
        continue;
      }
      this.events.push(event);
      this.eventsById.set(id, event);
      this.index(event);
    }
    if (conflicts > 0) {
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

  /** Appends events idempotently; duplicates are counted, not written. */
  append(incoming: EventEnvelope[]): AppendResult {
    if (this.writeUncertain) this.recoverWrite();
    const fresh: EventEnvelope[] = [];
    const staged = new Set<string>();
    let duplicates = 0;
    for (const event of incoming) {
      const id = canonicalEventId(event);
      if (this.eventsById.has(id) || staged.has(id)) {
        duplicates += 1;
        continue;
      }
      staged.add(id);
      // Never append a new ambiguous legacy ID, even from a legacy envelope producer.
      fresh.push(structuredClone(id === event.id ? event : { ...event, id }));
    }
    if (fresh.length > 0) {
      mkdirSync(dirname(this.path), { recursive: true });
      const content = fresh.map((event) => encode(event) + "\n").join("");
      this.writeUncertain = true;
      appendFileSync(this.path, content, "utf8");
      this.writeUncertain = false;
      for (const event of fresh) this.eventsById.set(event.id, event);
      this.events.push(...fresh);
      for (const event of fresh) this.index(event);
    }
    return { added: fresh.length, duplicates };
  }

  /** Append-only gap evidence, separate from the event stream. After an uncertain write a retry
   * may duplicate a diagnostic. Isolate any torn final record so subsequent lines are recoverable;
   * readers can ignore incomplete lines and deduplicate by source and signature. */
  recordDecodeFailures(failures: readonly DecodeFailure[]): void {
    if (failures.length === 0) return;
    const path = this.path + ".decode-failures.jsonl";
    mkdirSync(dirname(path), { recursive: true });
    const fd = openSync(path, "a+");
    try {
      const size = fstatSync(fd).size;
      const tail = Buffer.alloc(1);
      const separator = size > 0 && (readSync(fd, tail, 0, 1, size - 1) !== 1 || tail[0] !== 10) ? "\n" : "";
      appendFileSync(fd, separator + failures.map((failure) => JSON.stringify(failure) + "\n").join(""), "utf8");
    } finally {
      closeSync(fd);
    }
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
