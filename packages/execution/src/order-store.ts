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

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { OrderRecord } from "./order-state.js";

export interface OrderPersister {
  readonly complete?: boolean;
  all?(): OrderRecord[];
  save(record: OrderRecord): void;
}

interface SerializedOrder extends Omit<OrderRecord, "lastValidBlockHeight"> {
  lastValidBlockHeight: string;
}

function serialize(record: OrderRecord): SerializedOrder {
  return { ...record, lastValidBlockHeight: record.lastValidBlockHeight.toString() };
}

const states = new Set(["quoted", "signed", "submitted", "pending", "unknown-pending-reconciliation",
  "landed", "failed", "expired", "rejected"]);

function deserialize(raw: SerializedOrder): OrderRecord {
  if (!raw || typeof raw.requestId !== "string" || !raw.requestId ||
      typeof raw.lastValidBlockHeight !== "string" || !/^\d+$/.test(raw.lastValidBlockHeight) ||
      !Number.isSafeInteger(raw.createdAt) || !Number.isSafeInteger(raw.updatedAt) ||
      !(raw.signature === null || typeof raw.signature === "string") ||
      !(raw.slot === null || (Number.isSafeInteger(raw.slot) && raw.slot >= 0)) ||
      (raw.replaceable !== undefined && raw.replaceable !== false) ||
      !Array.isArray(raw.history) || !raw.history.length ||
      !raw.history.every(h => h && states.has(h.state) && Number.isSafeInteger(h.at) &&
        (h.note === undefined || typeof h.note === "string")) ||
      raw.history.at(-1)?.state !== raw.state) throw new Error("invalid stored order");
  const record = { ...raw, lastValidBlockHeight: BigInt(raw.lastValidBlockHeight) };
  // Older versions expired submitted orders on a height observation alone.
  if (record.state === "expired" && record.history.some(h => h.state === "submitted" || h.state === "pending")) {
    record.state = "unknown-pending-reconciliation";
    record.history.push({ state: record.state, at: record.updatedAt, note: "legacy expiry requires reconciliation" });
  }
  if (record.state === "unknown-pending-reconciliation") record.replaceable = false;
  return record;
}

export class FileOrderStore implements OrderPersister {
  private readonly path: string;
  private readonly records: Map<string, OrderRecord>;

  private intact = true;
  get complete(): boolean { return this.intact; }

  constructor(path: string) {
    this.path = path;
    this.records = new Map();
    try {
      this.load();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }

  private load(): void {
    const bytes = readFileSync(this.path, "utf8");
    let parsed: unknown;
    try {
      parsed = JSON.parse(bytes);
    } catch {
      this.intact = false;
      return;
    }
    if (!Array.isArray(parsed)) {
      this.intact = false;
      return;
    }
    for (const raw of parsed) {
      try {
        const record = deserialize(raw);
        if (this.records.has(record.requestId)) throw new Error("duplicate order");
        this.records.set(record.requestId, record);
      } catch {
        this.intact = false;
      }
    }
  }

  save(record: OrderRecord): void {
    if (!this.complete) throw new Error("incomplete order store");
    const next = new Map(this.records);
    const copy = structuredClone(record);
    next.set(copy.requestId, copy);
    this.flush(next);
    this.records.set(copy.requestId, copy);
  }

  private flush(next: Map<string, OrderRecord>): void {
    mkdirSync(dirname(this.path), { recursive: true });
    const payload = JSON.stringify([...next.values()].map(serialize), null, 2);
    // write-then-rename: a crash mid-write leaves the previous file intact
    const temporary = this.path + ".tmp";
    writeFileSync(temporary, payload, "utf8");
    renameSync(temporary, this.path);
  }

  get(requestId: string): OrderRecord | null {
    if (!this.complete) throw new Error("incomplete order store");
    return structuredClone(this.records.get(requestId) ?? null);
  }

  all(): OrderRecord[] {
    if (!this.complete) throw new Error("incomplete order store");
    return structuredClone([...this.records.values()]).sort((a, b) => b.createdAt - a.createdAt);
  }

  size(): number {
    return this.records.size;
  }
}
