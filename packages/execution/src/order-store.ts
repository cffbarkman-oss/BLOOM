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
 *
 * Rows written by earlier versions:
 *
 * - **No principal field.** Orders were not bound to an API key before. Such a row is kept and still
 *   reconciled, bound to no key (principal null), so no key can read it through the API. unbound()
 *   lists these rows. Binding one to a key is an operator's decision, made in the file by hand: the
 *   store never chooses a key for a row.
 * - **A chain state with no signature.** Earlier code applied a chain status to an order that was
 *   never signed. Such a row names no transaction, so nothing can be looked up for it, and no state
 *   it could be moved to is known to be true. It is not migrated: the loader refuses it like any
 *   other row it cannot vouch for, the store reports itself incomplete, and the file stays as it is
 *   until the row is repaired by hand.
 * - **A signed order closed on a height or a refusal alone.** Earlier code expired a signed order
 *   when its height passed, and rejected it when a sender refused it. Neither proved that the
 *   signed bytes never reached the chain, so such a row loads held as unknown-pending-reconciliation
 *   (not replaceable), with a history step that says why, and goes back to the poller. The file is
 *   rewritten only on the next save.
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { orderRecordDefect } from "./order-record.js";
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

/**
 * The rule for a row, in memory: the shared record rule, plus state names this version knows. A
 * state is only text on disk, and a caller of save() is not bound by the reconciler's types.
 */
function storable(record: OrderRecord): boolean {
  return orderRecordDefect(record) === null && record.history.every(h => states.has(h.state));
}

function deserialize(raw: SerializedOrder): OrderRecord {
  // The height is the one field whose stored form differs: a decimal string, never a number.
  if (!raw || typeof raw.lastValidBlockHeight !== "string" || !/^\d+$/.test(raw.lastValidBlockHeight)) {
    throw new Error("invalid stored order");
  }
  const record = { ...raw, lastValidBlockHeight: BigInt(raw.lastValidBlockHeight) };
  // Only a row with no principal field at all is the earlier format. It is bound to no key; a
  // principal that is present but not usable is a defect like any other.
  if (!Object.hasOwn(raw, "principal")) record.principal = null;
  if (!storable(record)) throw new Error("invalid stored order");
  // Older versions expired signed and submitted orders on a height observation alone. A signature
  // that exists may have been broadcast, so height never proved that nothing reached the chain.
  if (record.state === "expired" &&
      record.history.some(h => h.state === "signed" || h.state === "submitted" || h.state === "pending")) {
    record.state = "unknown-pending-reconciliation";
    record.history.push({ state: record.state, at: record.updatedAt, note: "legacy expiry requires reconciliation" });
  }
  // Older versions also closed a signed order as rejected when a sender refused it. The refusal
  // proved nothing about the signed bytes either. A rejection with an absence receipt is the
  // finalized release (reconciled-absent) and stands; the reconciler checks that receipt.
  if (record.state === "rejected" && record.absence === undefined && record.history.some(h => h.state === "signed")) {
    record.state = "unknown-pending-reconciliation";
    record.history.push({ state: record.state, at: record.updatedAt, note: "legacy rejection of a signed order requires reconciliation" });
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
    // A row the loader would refuse must never be written: it would make every order unreadable.
    if (!storable(record)) throw new Error("invalid order record");
    // The binding is set when the order is first stored and no later save changes it: not from one
    // key to another, and not from no key to a key.
    const stored = this.records.get(record.requestId);
    if (stored !== undefined && stored.principal !== record.principal) throw new Error("order principal cannot change");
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

  /**
   * The request ids of the orders bound to no key: rows stored before orders carried a principal,
   * and orders registered without one. No key can read these through the API. This is the report
   * of them; nothing here binds one to a key.
   */
  unbound(): string[] {
    if (!this.complete) throw new Error("incomplete order store");
    return [...this.records.values()].filter(record => record.principal === null).map(record => record.requestId).sort();
  }

  size(): number {
    return this.records.size;
  }
}
