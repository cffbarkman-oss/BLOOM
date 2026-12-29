import { createHash, randomUUID } from "node:crypto";
import { CompliancePendingError, requireReconCompliance } from "./recon.js";
import { PRIVACY_STORES } from "./privacy-inventory.js";
import type { PrivacyStoreId, PrivacyStoreDefinition } from "./privacy-inventory.js";

export type PrivacyRequestKind = "export" | "delete";
export type PrivacyRequestStatus = "pending" | "review-required" | "complete";
export type PrivacyStoreStatus = "exported" | "tombstoned" | "purged" |
  "retained-pseudonymous" | "review-required" | "unavailable";
export type PrivacyStoreReason = "store-unavailable" | "retention-unresolved" |
  "trigger-unknown" | "retention-window" | "legal-hold" | "hold-unknown" |
  "protected-store" | "adapter-failed" | "history-required" | "deletion-requested";

export interface PrivacyStoreOutcome {
  readonly storeId: PrivacyStoreId;
  readonly status: PrivacyStoreStatus;
  readonly reason?: PrivacyStoreReason;
}

export interface PrivacyRequestRecord {
  readonly synthetic: true;
  readonly id: string;
  readonly subject: string;
  readonly kind: PrivacyRequestKind;
  readonly status: PrivacyRequestStatus;
  readonly createdAt: bigint;
  readonly updatedAt: bigint;
  readonly stores: readonly PrivacyStoreOutcome[];
}

export type PrivacyJsonScalar = string | boolean | number | null;
export interface PrivacyExportField {
  readonly name: string;
  readonly subject: string;
  /**
   * The trusted adapter must withhold unclassified, composite or shared
   * content, including free text that may identify anyone else. Merely being
   * the author, recipient or owner of a row is not a disclosure decision.
   */
  readonly disclosure: "subject-only" | "withhold";
  readonly value: PrivacyJsonScalar | bigint;
}

export interface PrivacyExportRow {
  readonly fields: readonly PrivacyExportField[];
}

export interface PrivacyRetentionFacts {
  /** Latest applicable approved trigger across the subject's relevant data. */
  readonly triggerAt: bigint | null;
  readonly hold: boolean | "unknown";
}

/**
 * Trusted synthetic adapter boundary. No credentials or external effects.
 * Read methods are side-effect-free; each effect is synchronous and idempotent.
 * Tombstones must be persisted before purging and reapplied before replay reads;
 * returning from an effect means it completed (not just queued).
 * Append-only adapters must preserve original history and detach identifying
 * sidecars from pre-existing opaque subject references.
 */
export interface PrivacyStorePort {
  readonly id: string;
  readonly synthetic: true;
  exportRows(subject: string): readonly PrivacyExportRow[];
  retentionFacts(subject: string): PrivacyRetentionFacts;
  tombstone(subject: string): void;
  purge(subject: string): void;
  /** Stable opaque receipt reference, not a transformation of the subject. */
  pseudonymize(subject: string, receiptRef: string): void;
}

/** Why a disposal kept a request. "request-open" means that it is not complete. */
export type PrivacyDisposalReason = "request-open" | PrivacyRetentionBlock;

/** Counts only. It holds no subject, request id, time or content. */
export interface PrivacyDisposalSummary {
  readonly synthetic: true;
  readonly disposed: number;
  readonly retained: number;
  /** The retained requests by reason. A reason that kept no request is absent. */
  readonly reasons: Readonly<Partial<Record<PrivacyDisposalReason, number>>>;
}

/** Explicit per-store durations in seconds. Unknown/absent is never zero. */
export type PrivacyRetentionConfig = Readonly<Partial<Record<string, bigint | "unresolved">>>;

export interface PrivacyExportStore {
  readonly storeId: PrivacyStoreId;
  readonly rows: readonly Readonly<Record<string, PrivacyJsonScalar>>[];
}

export interface PrivacyExportManifestEntry {
  readonly storeId: PrivacyStoreId;
  readonly rowCount: number;
  readonly sha256: string;
}

export interface PrivacyExportBundle {
  readonly synthetic: true;
  readonly schemaVersion: 1;
  readonly manifest: {
    readonly requestId: string;
    readonly createdAt: string;
    readonly expiresAt: string;
    readonly stores: readonly PrivacyExportManifestEntry[];
  };
  readonly manifestSha256: string;
  readonly stores: readonly PrivacyExportStore[];
}

function isSubject(subject: unknown): subject is string {
  return typeof subject === "string" && /^[!-~]{1,256}$/.test(subject);
}
function isTime(time: unknown): time is bigint {
  return typeof time === "bigint" && time >= 0n;
}
function sha256(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value), "utf8").digest("hex");
}
function outcome(storeId: PrivacyStoreId, status: PrivacyStoreStatus,
  reason?: PrivacyStoreReason): PrivacyStoreOutcome {
  return Object.freeze({ storeId, status, ...(reason === undefined ? {} : { reason }) });
}
type PrivacyRetentionBlock = Extract<PrivacyStoreReason, "retention-unresolved" |
  "legal-hold" | "hold-unknown" | "trigger-unknown" | "retention-window">;
/** The one retention rule: the reason to keep data at `now`, or undefined if there is none. */
function retentionBlock({ triggerAt, hold }: PrivacyRetentionFacts, duration: bigint | undefined,
  now: bigint): PrivacyRetentionBlock | undefined {
  if (duration === undefined) return "retention-unresolved";
  if (hold !== false) return hold === true ? "legal-hold" : "hold-unknown";
  if (!isTime(triggerAt) || triggerAt > now) return "trigger-unknown";
  return now < triggerAt + duration ? "retention-window" : undefined;
}
/** Names the receipt reference of one store within one request. */
function refKey(requestId: string, storeId: PrivacyStoreId): string {
  return JSON.stringify([requestId, storeId]);
}
function lexical(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
function jsonScalar(value: unknown): PrivacyJsonScalar {
  if (typeof value === "bigint") return value.toString();
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value) &&
      (!Number.isInteger(value) || Number.isSafeInteger(value))) return value;
  throw new TypeError("invalid privacy scalar");
}

/** Drop foreign and unclassified fields before JSON serialization or hashing. */
function scopedRows(subject: string, rows: readonly PrivacyExportRow[]): PrivacyExportStore["rows"] {
  if (!Array.isArray(rows)) throw new TypeError("invalid privacy rows");
  const result: Readonly<Record<string, PrivacyJsonScalar>>[] = [];
  for (const row of rows) {
    if (!row || !Array.isArray(row.fields)) throw new TypeError("invalid privacy fields");
    const entries = new Map<string, PrivacyJsonScalar>();
    for (const field of row.fields) {
      if (!field || !isSubject(field.subject) ||
          (field.disclosure !== "subject-only" && field.disclosure !== "withhold")) {
        throw new TypeError("invalid privacy scope");
      }
      if (field.subject !== subject || field.disclosure !== "subject-only") continue;
      if (typeof field.name !== "string" || !/^[A-Za-z][A-Za-z0-9_.-]{0,127}$/.test(field.name) ||
          entries.has(field.name)) throw new TypeError("invalid privacy field name");
      entries.set(field.name, jsonScalar(field.value));
    }
    if (entries.size > 0) {
      result.push(Object.freeze(Object.fromEntries([...entries].sort(([a], [b]) => lexical(a, b)))));
    }
  }
  // Stable ordering makes the bytes hashed by a manifest consumer reproducible.
  // Each key is built once, not once per comparison.
  return Object.freeze(result.map(row => ({ row, key: JSON.stringify(row) }))
    .sort((a, b) => lexical(a.key, b.key)).map(({ row }) => row));
}

/**
 * A replayable tombstone index, not a persistence implementation. Only
 * authoritative persisted subject tombstones may seed it. Rebuild derived
 * views with this index in place before admitting or exposing any old rows.
 */
export class PrivacyTombstones {
  readonly #subjects = new Set<string>();

  constructor(initial: readonly string[] = []) {
    for (const subject of initial) this.append(subject);
  }

  append(subject: string): void {
    if (!isSubject(subject)) throw new TypeError("invalid privacy subject");
    this.#subjects.add(subject);
  }

  has(subject: string): boolean {
    return this.#subjects.has(subject);
  }

  snapshot(): readonly string[] {
    return Object.freeze([...this.#subjects].sort(lexical));
  }
}

export interface PrivacyRequestsOptions {
  readonly synthetic: true;
  readonly adapters: readonly PrivacyStorePort[];
  readonly retention: PrivacyRetentionConfig;
}

/**
 * In-process reference queue/job; no default deployment or adapter wiring.
 * TODO(frontier: F14): Q05 approval of export, deletion, hold, lawful retention
 * and disclosure per store is missing. Q08 durable queue, replay fence, backup
 * disposal and actual store adapters remain unqualified. Never wire this
 * synthetic reference to real user data or claim physical erasure.
 */
export class PrivacyRequests {
  readonly synthetic = true;
  readonly #adapters = new Map<PrivacyStoreId, PrivacyStorePort>();
  readonly #retention = new Map<string, bigint>();
  readonly #records = new Map<string, PrivacyRequestRecord>();
  /**
   * Request ids per subject, oldest first. Only create() adds one and only
   * disposeExpired() removes one, each together with its record. An update
   * keeps the id, so an entry cannot go stale.
   */
  readonly #subjectRequests = new Map<string, string[]>();
  readonly #bundles = new Map<string, PrivacyExportBundle>();
  readonly #active = new Map<string, string>();
  readonly #retentionRefs = new Map<string, string>();
  #lastTime = 0n;

  constructor(options: PrivacyRequestsOptions) {
    if (options.synthetic !== true) throw new TypeError("synthetic privacy service only");
    // An adapter list cannot redefine the completeness denominator.
    for (const adapter of options.adapters) {
      const def = PRIVACY_STORES.find(store => store.id === adapter.id);
      if (!def || def.id === "privacy-requests" ||
          adapter.synthetic !== true || this.#adapters.has(def.id)) {
        throw new TypeError("invalid privacy adapter inventory");
      }
      this.#adapters.set(def.id, adapter);
    }
    for (const def of PRIVACY_STORES) {
      const duration = Object.hasOwn(options.retention, def.retentionKey)
        ? options.retention[def.retentionKey] : undefined;
      if (isTime(duration)) this.#retention.set(def.retentionKey, duration);
    }
  }

  /** Refuses an invalid time and one before the last observed time. Moves nothing. */
  #checkTime(now: bigint): void {
    if (!isTime(now) || now < this.#lastTime) throw new RangeError("privacy clock unavailable");
  }

  /** Moves the clock and drops expired bundles. A call with an unknown id must not get here. */
  #observe(now: bigint): void {
    this.#checkTime(now);
    this.#lastTime = now;
    for (const [id, bundle] of this.#bundles) {
      if (now >= BigInt(bundle.manifest.expiresAt)) this.#bundles.delete(id);
    }
  }

  create(subject: string, kind: PrivacyRequestKind, now: bigint): PrivacyRequestRecord {
    requireReconCompliance("privacy");
    if (!isSubject(subject) || (kind !== "export" && kind !== "delete")) {
      throw new TypeError("invalid privacy request");
    }
    this.#observe(now);
    const activeKey = JSON.stringify([subject, kind]);
    const currentId = this.#active.get(activeKey);
    const current = currentId === undefined ? undefined : this.#records.get(currentId);
    if (current && (current.status !== "complete" || kind === "delete")) return current;
    const record: PrivacyRequestRecord = Object.freeze({
      synthetic: true, id: randomUUID(), subject, kind, status: "pending",
      createdAt: now, updatedAt: now, stores: Object.freeze([]),
    });
    this.#records.set(record.id, record);
    const requests = this.#subjectRequests.get(subject);
    if (requests) requests.push(record.id);
    else this.#subjectRequests.set(subject, [record.id]);
    this.#active.set(activeKey, record.id);
    if (kind === "delete") this.#withdrawBundles(subject);
    return record;
  }

  get(subject: string, id: string): PrivacyRequestRecord | null {
    const record = this.#records.get(id);
    return record?.subject === subject ? record : null;
  }

  /** Trusted admin orchestration only; no payload or bundle read. */
  getAdmin(id: string): PrivacyRequestRecord | null {
    return this.#records.get(id) ?? null;
  }

  /**
   * An id of another subject is as unknown here as one never issued.
   * Both answer null without moving the clock, so neither shows that it exists.
   */
  bundle(subject: string, id: string, now: bigint): PrivacyExportBundle | null {
    requireReconCompliance("privacy");
    if (!isTime(now) || now < this.#lastTime) return null;
    const record = this.get(subject, id);
    if (record === null) return null;
    this.#observe(now);
    return record.kind === "export" ? this.#bundles.get(id) ?? null : null;
  }

  /**
   * Trusted worker: no requester-submitted subject, rule, clock or adapter.
   * An invalid or earlier time is refused for every id. An unknown id then
   * answers null without moving the clock.
   */
  run(id: string, now: bigint): PrivacyRequestRecord | null {
    requireReconCompliance("privacy");
    this.#checkTime(now);
    const record = this.#records.get(id);
    if (!record) return null;
    this.#observe(now);
    if (record.status === "complete") return record;
    return record.kind === "export" ? this.#runExport(record, now) : this.#runDelete(record, now);
  }

  /**
   * Explicit disposal by a trusted admin, never a step of run(). The facts are
   * the outcome of the review that this store's disposition asks for. They go
   * through the same rule and configured window as every other store. A request
   * counts from its completion if that is later than the trigger, so it never
   * goes before its own bundle expires.
   *
   * An open request stays, whatever the facts say. It is only counted, like a
   * status read. A deletion request never completes here. So it stays, and with
   * it the export interlock. All expired requests leave in one step, and only
   * after every check has passed.
   */
  disposeExpired(subject: string, facts: PrivacyRetentionFacts, now: bigint): PrivacyDisposalSummary {
    if (!isSubject(subject)) throw new TypeError("invalid privacy subject");
    this.#checkTime(now);
    const { triggerAt, hold } = facts;
    const duration = this.#retention.get("retention.privacy-requests.seconds");
    const requests = this.#subjectRequests.get(subject) ?? [];
    const expired: PrivacyRequestRecord[] = [];
    const reasons: Partial<Record<PrivacyDisposalReason, number>> = {};
    for (const id of requests) {
      const record = this.#records.get(id)!;
      // A finished request only replays: run() checks the compliance approval,
      // moves the clock and changes nothing in the request. A subclass with a
      // stricter run() thereby guards disposal as well.
      const reason = record.status !== "complete" || this.run(id, now)?.status !== "complete" ? "request-open"
        : retentionBlock({ hold, triggerAt: isTime(triggerAt) && triggerAt < record.updatedAt
          ? record.updatedAt : triggerAt }, duration, now);
      if (reason === undefined) expired.push(record);
      else reasons[reason] = (reasons[reason] ?? 0) + 1;
    }
    // No other code runs from here on, so nobody sees a request half removed.
    for (const { id, kind } of expired) {
      const activeKey = JSON.stringify([subject, kind]);
      if (this.#active.get(activeKey) === id) this.#active.delete(activeKey);
      this.#bundles.delete(id);
      this.#records.delete(id);
    }
    const retained = requests.filter(id => this.#records.has(id));
    if (retained.length > 0) this.#subjectRequests.set(subject, retained);
    else this.#subjectRequests.delete(subject);
    return Object.freeze({ synthetic: true, disposed: expired.length, retained: retained.length,
      reasons: Object.freeze(reasons) });
  }

  #adapter(def: PrivacyStoreDefinition): PrivacyStorePort | undefined {
    const adapter = this.#adapters.get(def.id);
    return adapter?.id === def.id && adapter.synthetic === true ? adapter : undefined;
  }

  #update(record: PrivacyRequestRecord, now: bigint, complete: boolean,
    stores: PrivacyStoreOutcome[]): PrivacyRequestRecord {
    const updated: PrivacyRequestRecord = Object.freeze({ ...record, updatedAt: now,
      status: complete ? "complete" : "review-required", stores: Object.freeze(stores) });
    this.#records.set(record.id, updated);
    return updated;
  }

  #runExport(record: PrivacyRequestRecord, now: bigint): PrivacyRequestRecord {
    // Do not rebuild a potentially stale bundle from a retained journal once
    // deletion is requested. This conservative synthetic interlock doesn't
    // decide the actual access-vs-deletion rights process (Q05).
    if (this.#active.has(JSON.stringify([record.subject, "delete"]))) {
      return this.#update(record, now, false, PRIVACY_STORES.map(
        def => outcome(def.id, "review-required", "deletion-requested")));
    }
    const stores: PrivacyStoreOutcome[] = [];
    const payload: PrivacyExportStore[] = [];
    for (const def of PRIVACY_STORES) {
      const adapter = this.#adapter(def);
      if (!adapter && def.id !== "privacy-requests") {
        stores.push(outcome(def.id, "unavailable", "store-unavailable"));
      } else if (!this.#retention.has(def.retentionKey)) {
        stores.push(outcome(def.id, "review-required", "retention-unresolved"));
      } else if (def.id === "privacy-requests" && this.#retention.get(def.retentionKey) === 0n) {
        stores.push(outcome(def.id, "review-required", "retention-window"));
      } else {
        try {
          requireReconCompliance("privacy");
          const rows = scopedRows(record.subject, def.id === "privacy-requests"
            ? this.#ownRows(record.subject) : adapter!.exportRows(record.subject));
          requireReconCompliance("privacy");
          payload.push(Object.freeze({ storeId: def.id, rows }));
          stores.push(outcome(def.id, "exported"));
        } catch (error) {
          if (error instanceof CompliancePendingError) throw error;
          stores.push(outcome(def.id, "unavailable", "adapter-failed"));
        }
      }
    }
    const duration = this.#retention.get("retention.privacy-requests.seconds");
    // No partial export can masquerade as a complete bundle. Do not retain
    // collected payloads of an unresolved job.
    if (payload.length !== PRIVACY_STORES.length || duration === undefined) {
      return this.#update(record, now, false, stores);
    }
    const manifest = Object.freeze({
      requestId: record.id, createdAt: now.toString(), expiresAt: (now + duration).toString(),
      stores: Object.freeze(payload.map(store => Object.freeze({
        storeId: store.storeId, rowCount: store.rows.length, sha256: sha256(store.rows),
      }))),
    });
    const bundle: PrivacyExportBundle = Object.freeze({
      synthetic: true, schemaVersion: 1, manifest, manifestSha256: sha256(manifest),
      stores: Object.freeze(payload),
    });
    requireReconCompliance("privacy");
    this.#bundles.set(record.id, bundle);
    return this.#update(record, now, true, stores);
  }

  #withdrawBundles(subject: string): void {
    for (const id of this.#subjectRequests.get(subject) ?? []) this.#bundles.delete(id);
  }

  #ownRows(subject: string): readonly PrivacyExportRow[] {
    return (this.#subjectRequests.get(subject) ?? []).flatMap(id => {
      const record = this.#records.get(id)!;
      const row = (entries: readonly (readonly [string, PrivacyJsonScalar | bigint])[]): PrivacyExportRow => ({
        fields: entries.map(([name, value]) => ({ name, value, subject, disclosure: "subject-only" })),
      });
      return [
        row([["requestId", record.id], ["kind", record.kind], ["status", record.status],
          ["createdAt", record.createdAt], ["updatedAt", record.updatedAt]]),
        ...record.stores.map(store => row([
          ["requestId", record.id], ["storeId", store.storeId], ["status", store.status],
          ...(store.reason === undefined ? [] : [["reason", store.reason]] as const),
        ])),
      ];
    });
  }

  /**
   * All three exits of #runDelete save here. A store this run did not reach
   * keeps its earlier outcome, and has none if no run reached it. A receipt
   * reference is dropped only after its outcome is saved: until then every
   * retry sends the same one.
   */
  #saveDelete(record: PrivacyRequestRecord, now: bigint, complete: boolean,
    reached: readonly PrivacyStoreOutcome[]): PrivacyRequestRecord {
    const saved = this.#update(record, now, complete, PRIVACY_STORES.flatMap(def =>
      reached.find(store => store.storeId === def.id) ??
      record.stores.find(store => store.storeId === def.id) ?? []));
    for (const store of saved.stores) {
      if (store.status === "retained-pseudonymous") {
        this.#retentionRefs.delete(refKey(record.id, store.storeId));
      }
    }
    return saved;
  }

  #runDelete(record: PrivacyRequestRecord, now: bigint): PrivacyRequestRecord {
    const stores: PrivacyStoreOutcome[] = [];
    for (const def of PRIVACY_STORES) {
      // Successful completed effects are preserved across worker retries.
      const previous = record.stores.find(store => store.storeId === def.id);
      if (previous?.status === "purged" || previous?.status === "retained-pseudonymous") {
        stores.push(previous);
        continue;
      }
      const blocked = (reason: PrivacyStoreReason, status: "review-required" | "unavailable" = "review-required") =>
        outcome(def.id, previous?.status === "tombstoned" ? "tombstoned" : status, reason);
      if (def.id === "privacy-requests") {
        // Actual queue records (including owner/restore references) cannot
        // be erased or represented as pseudonymized by an external adapter.
        stores.push(blocked("retention-unresolved"));
        continue;
      }
      const adapter = this.#adapter(def);
      if (!adapter) {
        stores.push(blocked("store-unavailable", "unavailable"));
        continue;
      }
      if (def.disposition === "review-required") {
        stores.push(blocked(def.id === "auth-keys" || def.id === "auth-bindings"
          ? "protected-store" : "retention-unresolved"));
        continue;
      }
      const duration = this.#retention.get(def.retentionKey);
      if (duration === undefined) {
        stores.push(blocked("retention-unresolved"));
        continue;
      }
      let tombstoned = previous?.status === "tombstoned";
      try {
        requireReconCompliance("privacy");
        const kept = retentionBlock(adapter.retentionFacts(record.subject), duration, now);
        if (kept !== undefined) {
          stores.push(blocked(kept));
          continue;
        }
        requireReconCompliance("privacy");
        adapter.tombstone(record.subject);
        tombstoned = true;
        // Stale export copies must not survive an approved deletion step.
        this.#withdrawBundles(record.subject);
        if (def.disposition === "retain-history") {
          // Stable across retries of this request/store; avoid subject hashes
          // which would be dictionary-reversible or globally linkable.
          const key = refKey(record.id, def.id);
          const ref = this.#retentionRefs.get(key) ?? randomUUID();
          this.#retentionRefs.set(key, ref);
          requireReconCompliance("privacy");
          adapter.pseudonymize(record.subject, ref);
          stores.push(outcome(def.id, "retained-pseudonymous", "history-required"));
        } else {
          requireReconCompliance("privacy");
          adapter.purge(record.subject);
          stores.push(outcome(def.id, "purged"));
        }
      } catch (error) {
        if (error instanceof CompliancePendingError) {
          this.#withdrawBundles(record.subject);
          // The run still fails, but a retry must not repeat a finished effect.
          // Without a written tombstone this store counts as not reached.
          if (tombstoned) stores.push(outcome(def.id, "tombstoned"));
          this.#saveDelete(record, now, false, stores);
          throw error;
        }
        // Tombstone may have committed before an adapter failed: never expose
        // stale exports or assert that destruction was completed.
        this.#withdrawBundles(record.subject);
        stores.push(outcome(def.id, tombstoned ? "tombstoned" : "unavailable", "adapter-failed"));
      }
    }
    try {
      requireReconCompliance("privacy");
    } catch (error) {
      this.#saveDelete(record, now, false, stores);
      throw error;
    }
    return this.#saveDelete(record, now, stores.every(
      s => s.status === "purged" || s.status === "retained-pseudonymous"), stores);
  }
}
