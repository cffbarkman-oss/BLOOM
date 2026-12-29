// This is a synthetic reference for testing privacy adapter invariants, not an
// implementation against Bark financial, account, content or audit stores.
import { randomUUID } from "node:crypto";
import { PRIVACY_STORES } from "./privacy-inventory.js";
import type { PrivacyStoreId } from "./privacy-inventory.js";
import { PrivacyTombstones } from "./privacy.js";
import type { PrivacyExportRow, PrivacyRetentionFacts, PrivacyStorePort } from "./privacy.js";

export type SyntheticPrivacyHistoryEntry =
  | { readonly kind: "record"; readonly recordRef: string; readonly subjectRefs: readonly string[] }
  | { readonly kind: "retained"; readonly receiptRef: string; readonly subjectRef: string;
      readonly reason: "history-required" };

/**
 * Small reference showing the required separation between personal sidecars
 * and immutable history. Opaque refs are sampled independently of the real
 * subject, assigned before appending history, and remain unchanged on removal.
 * They are pseudonyms, not anonymous data. No financial values or operations.
 */
export class SyntheticPrivacyStore implements PrivacyStorePort {
  readonly synthetic = true;
  readonly #disposition;
  readonly #tombstones: PrivacyTombstones;
  readonly #subjectRefs = new Map<string, string>();
  readonly #facts = new Map<string, PrivacyRetentionFacts>();
  readonly #history: SyntheticPrivacyHistoryEntry[] = [];
  /** Stored rows by an id that only goes up and is never used twice. */
  readonly #rows = new Map<number, PrivacyExportRow>();
  /**
   * The ids of the rows that name each subject, oldest first. A row leaves
   * only with its last subject, so no entry of another subject goes stale.
   */
  readonly #subjectRows = new Map<string, number[]>();
  #nextRow = 0;

  constructor(readonly id: PrivacyStoreId, tombstones = new PrivacyTombstones()) {
    const def = PRIVACY_STORES.find(store => store.id === id);
    if (!def || id === "privacy-requests") throw new TypeError("invalid synthetic privacy store");
    this.#disposition = def.disposition;
    this.#tombstones = tombstones;
  }

  /** Fixture insertion needs explicit synthetic retention facts, not defaults. */
  setFacts(subject: string, facts: PrivacyRetentionFacts): void {
    this.#facts.set(subject, Object.freeze({ ...facts }));
  }

  append(row: PrivacyExportRow): void {
    // Restored/late rows cannot repopulate a tombstoned personal sidecar.
    const fields = row.fields.filter(field => !this.#tombstones.has(field.subject))
      .map(field => Object.freeze({ ...field }));
    if (fields.length === 0) return;
    const subjects = [...new Set(fields.map(field => field.subject))];
    if (this.#disposition === "retain-history") {
      const refs = subjects.map(subject => {
        let ref = this.#subjectRefs.get(subject);
        if (ref === undefined) {
          ref = randomUUID();
          this.#subjectRefs.set(subject, ref);
        }
        return ref;
      });
      this.#history.push(Object.freeze({
        kind: "record", recordRef: randomUUID(), subjectRefs: Object.freeze(refs),
      }));
    }
    const rowId = this.#nextRow++;
    this.#rows.set(rowId, Object.freeze({ fields: Object.freeze(fields) }));
    for (const subject of subjects) {
      const rowIds = this.#subjectRows.get(subject);
      if (rowIds) rowIds.push(rowId);
      else this.#subjectRows.set(subject, [rowId]);
    }
  }

  exportRows(subject: string): readonly PrivacyExportRow[] {
    if (this.#tombstones.has(subject)) return [];
    return Object.freeze((this.#subjectRows.get(subject) ?? []).map(rowId => this.#rows.get(rowId)!));
  }

  retentionFacts(subject: string): PrivacyRetentionFacts {
    return this.#facts.get(subject) ?? { triggerAt: null, hold: "unknown" };
  }

  tombstone(subject: string): void {
    if (this.#disposition === "review-required") throw new Error("store requires review");
    this.#tombstones.append(subject);
  }

  #dropSidecar(subject: string): void {
    if (!this.#tombstones.has(subject)) throw new Error("tombstone required");
    for (const rowId of this.#subjectRows.get(subject) ?? []) {
      const fields = this.#rows.get(rowId)!.fields.filter(field => field.subject !== subject);
      if (fields.length > 0) this.#rows.set(rowId, Object.freeze({ fields: Object.freeze(fields) }));
      else this.#rows.delete(rowId);
    }
    this.#subjectRows.delete(subject);
  }

  purge(subject: string): void {
    if (this.#disposition !== "purge") throw new Error("store cannot be purged");
    this.#dropSidecar(subject);
  }

  pseudonymize(subject: string, receiptRef: string): void {
    if (this.#disposition !== "retain-history") throw new Error("store cannot retain history");
    this.#dropSidecar(subject);
    const subjectRef = this.#subjectRefs.get(subject);
    if (subjectRef !== undefined) {
      this.#history.push(Object.freeze({
        kind: "retained", receiptRef, subjectRef, reason: "history-required",
      }));
      this.#subjectRefs.delete(subject);
    }
  }

  retainedHistory(): readonly SyntheticPrivacyHistoryEntry[] {
    return Object.freeze([...this.#history]);
  }

  tombstoneSnapshot(): readonly string[] {
    return this.#tombstones.snapshot();
  }
}
