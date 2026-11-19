/**
 * A file-backed order store.
 *
 * The reconciler keeps orders in memory, which is correct for a process and useless across a
 * restart: an order that existed five seconds ago would 404 after a deploy, and "we lost your order"
 * is the worst sentence a trading product can say.
 *
 * Two decisions worth stating:
 *
 * 1. **The whole file is rewritten on save.** Order counts are small, the file is the source of
 *    truth, and an append-only log would need a compaction story for an uncertain benefit.
 * 2. **Bigints are strings on disk.** block heights exceed 2^53 eventually, and a store that rounds
 *    them is a store that reports the wrong expiry.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { OrderRecord } from "./order-state.js";

export interface OrderPersister {
  save(record: OrderRecord): void;
}

interface SerializedOrder extends Omit<OrderRecord, "lastValidBlockHeight"> {
  lastValidBlockHeight: string;
}

function serialize(record: OrderRecord): SerializedOrder {
  return { ...record, lastValidBlockHeight: record.lastValidBlockHeight.toString() };
}

function deserialize(raw: SerializedOrder): OrderRecord {
  return { ...raw, lastValidBlockHeight: BigInt(raw.lastValidBlockHeight) };
}

export class FileOrderStore implements OrderPersister {
  private readonly path: string;
  private readonly records: Map<string, OrderRecord>;

  constructor(path: string) {
    this.path = path;
    this.records = new Map();
    if (existsSync(path)) this.load();
  }

  private load(): void {
    let parsed: SerializedOrder[];
    try {
      parsed = JSON.parse(readFileSync(this.path, "utf8")) as SerializedOrder[];
    } catch {
      // a torn write must not make the store unusable; an empty store is honest, a crash is not
      return;
    }
    for (const raw of parsed) {
      try {
        const record = deserialize(raw);
        this.records.set(record.requestId, record);
      } catch {
        continue;
      }
    }
  }

  save(record: OrderRecord): void {
    this.records.set(record.requestId, record);
    this.flush();
  }

  private flush(): void {
    mkdirSync(dirname(this.path), { recursive: true });
    const payload = JSON.stringify([...this.records.values()].map(serialize), null, 2);
    // write-then-rename: a crash mid-write leaves the previous file intact
    const temporary = this.path + ".tmp";
    writeFileSync(temporary, payload, "utf8");
    renameSync(temporary, this.path);
  }

  get(requestId: string): OrderRecord | null {
    return this.records.get(requestId) ?? null;
  }

  all(): OrderRecord[] {
    return [...this.records.values()].sort((a, b) => b.createdAt - a.createdAt);
  }

  size(): number {
    return this.records.size;
  }
}
