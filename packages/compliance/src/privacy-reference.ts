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
  #rows: PrivacyExportRow[] = [];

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
    if (this.#disposition === "retain-history") {
      const refs = [...new Set(fields.map(field => field.subject))].map(subject => {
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
    this.#rows.push(Object.freeze({ fields: Object.freeze(fields) }));
  }

  exportRows(subject: string): readonly PrivacyExportRow[] {
    if (this.#tombstones.has(subject)) return [];
    return Object.freeze(this.#rows.filter(row => row.fields.some(field => field.subject === subject)));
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
    this.#rows = this.#rows.map(row => Object.freeze({
      fields: Object.freeze(row.fields.filter(field => field.subject !== subject)),
    })).filter(row => row.fields.length > 0);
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
