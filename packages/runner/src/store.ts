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
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import type { EventEnvelope } from "@bark/stream";
import type { Trade } from "@bark/chart";

export interface AppendResult {
  added: number;
  duplicates: number;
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
  private ids: Set<string>;
  /**
   * Trades by mint, kept in append order.
   *
   * tradesFor used to scan every event and sort on each call. With a week of indexing that is the
   * difference between a page and a timeout, and the fix costs one map because appends are already
   * ordered by slot.
   */
  private readonly tradesByMint: Map<string, EventEnvelope[]>;

  constructor(path: string) {
    this.path = path;
    this.events = [];
    this.ids = new Set();
    this.tradesByMint = new Map();
    if (existsSync(path)) {
      this.load();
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

  private load(): void {
    const content = readFileSync(this.path, "utf8");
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
      this.events.push(event);
      this.ids.add(event.id);
      this.index(event);
    }
  }

  /** Appends events idempotently; duplicates are counted, not written. */
  append(incoming: EventEnvelope[]): AppendResult {
    const fresh: EventEnvelope[] = [];
    let duplicates = 0;
    for (const event of incoming) {
      if (this.ids.has(event.id)) {
        duplicates += 1;
        continue;
      }
      this.ids.add(event.id);
      fresh.push(event);
    }
    if (fresh.length > 0) {
      mkdirSync(dirname(this.path), { recursive: true });
      appendFileSync(this.path, fresh.map((event) => encode(event) + "\n").join(""), "utf8");
      this.events.push(...fresh);
      for (const event of fresh) this.index(event);
    }
    return { added: fresh.length, duplicates };
  }

  all(): EventEnvelope[] {
    return [...this.events];
  }

  /**
   * The internal array, for read-only callers.
   *
   * all() copies, which is correct and O(n) per call; the server calls it on every request. This
   * exists so a read path can avoid the copy, and it is documented as read-only because an array
   * handed out by a store that does not copy is an invitation.
   */
  snapshot(): readonly EventEnvelope[] {
    return this.events;
  }

  /** The most recent event, or undefined, without copying the array. */
  lastEvent(): EventEnvelope | undefined {
    return this.events[this.events.length - 1];
  }

  /** Number of indexed trades for a mint, without building the Trade objects. */
  tradeCountFor(mint: string): number {
    return this.tradesByMint.get(mint)?.length ?? 0;
  }

  /** Trades for one mint, oldest first, in the shape the chart contract expects. */
  tradesFor(mint: string): Trade[] {
    const bucket = this.tradesByMint.get(mint) ?? [];
    return [...bucket]
      .sort((a, b) => (a.slot === b.slot ? a.index - b.index : a.slot - b.slot))
      .map((event) => {
        const payload = event.payload as { price: number; baseSize: bigint; quoteSize: bigint };
        return {
          timestamp: event.blockTime,
          price: payload.price,
          baseSize: payload.baseSize,
          quoteSize: payload.quoteSize,
        };
      });
  }

  size(): number {
    return this.events.length;
  }
}
