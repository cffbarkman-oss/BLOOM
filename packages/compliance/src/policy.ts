import { types } from "node:util";
import type { EligibilityMatrix, EligibilityRow } from "./types.js";

const loaded = new WeakSet<EligibilityMatrix>();

/**
 * Parsed JSON records only: exact own data fields, no accessor or inherited values.
 * The own keys and the listed names are compared as sets, so a repeated name counts once.
 */
export function exactRecord(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || types.isProxy(value) || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  // Check both directions by name. Equal counts would let a repeated name hide an unlisted field.
  return Reflect.ownKeys(value).every(key => typeof key === "string" && keys.includes(key)) && keys.every(key => {
    const field = Object.getOwnPropertyDescriptor(value, key);
    // `in` would also find a planted Object.prototype.value and pass an accessor.
    return field !== undefined && field.enumerable && Object.hasOwn(field, "value");
  });
}

/** Explicit fictitious IDs; real countries, ages and verification schemes are not inputs. */
export function syntheticRef(value: unknown): value is string {
  return typeof value === "string" && value === value.trim()
    && /^synthetic-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

function digest(value: unknown): value is string {
  return typeof value === "string" && value.length === 64 && /^[a-f0-9]{64}$/.test(value) && !/^0+$/.test(value);
}

function seconds(value: unknown): bigint {
  if (typeof value !== "string" || value !== value.trim() || !/^(0|[1-9][0-9]*)$/.test(value)) {
    throw new Error("invalid canonical matrix integer");
  }
  return BigInt(value);
}

function row(input: unknown): EligibilityRow {
  if (!exactRecord(input, ["service", "country", "ageTier", "verificationLevel", "disposition"])
      || !syntheticRef(input.service) || !syntheticRef(input.country)
      || !syntheticRef(input.ageTier) || !syntheticRef(input.verificationLevel)
      || (input.disposition !== "permit" && input.disposition !== "deny" && input.disposition !== "review-required")) {
    throw new Error("invalid synthetic matrix row");
  }
  return Object.freeze({
    service: input.service, country: input.country, ageTier: input.ageTier,
    verificationLevel: input.verificationLevel, disposition: input.disposition,
  });
}

function decode(input: unknown): EligibilityMatrix {
  if (!exactRecord(input, ["schemaVersion", "id", "synthetic", "generation", "effectiveAt",
    "expiresAt", "sourceDocumentHash", "approval", "rows"])
      || input.schemaVersion !== 1 || input.synthetic !== true || !syntheticRef(input.id)
      || !digest(input.sourceDocumentHash) || types.isProxy(input.rows) || !Array.isArray(input.rows)) {
    throw new Error("invalid synthetic matrix schema");
  }
  const approval = input.approval;
  if (!exactRecord(approval, ["approvedBy", "documentHash", "ownerApprovalRef"])
      || approval.approvedBy !== "counsel" || approval.documentHash !== input.sourceDocumentHash
      || !syntheticRef(approval.ownerApprovalRef)) {
    throw new Error("matrix-unapproved");
  }
  const generation = seconds(input.generation);
  const effectiveAt = seconds(input.effectiveAt);
  const expiresAt = seconds(input.expiresAt);
  if (generation === 0n || effectiveAt >= expiresAt) throw new Error("invalid matrix interval or generation");

  // Reject ambiguous rows instead of picking the first or last match. This
  // schema cannot express the full approved restrictive intersection in F14.
  const rows: EligibilityRow[] = [];
  const scopes = new Set<string>();
  const entries: unknown[] = input.rows;
  if (Object.getPrototypeOf(entries) !== Array.prototype || Reflect.ownKeys(entries).length !== entries.length + 1) {
    throw new Error("invalid matrix row array");
  }
  for (let i = 0; i < entries.length; i++) {
    const field = Object.getOwnPropertyDescriptor(entries, String(i));
    if (!field || !field.enumerable || !Object.hasOwn(field, "value")) throw new Error("invalid matrix row array");
    const decoded = row(field.value);
    const key = JSON.stringify([decoded.service, decoded.country, decoded.ageTier, decoded.verificationLevel]);
    if (scopes.has(key)) throw new Error("duplicate matrix scope");
    scopes.add(key);
    rows.push(decoded);
  }
  return Object.freeze({
    schemaVersion: 1, id: input.id, synthetic: true, generation, effectiveAt, expiresAt,
    sourceDocumentHash: input.sourceDocumentHash,
    approval: Object.freeze({
      approvedBy: "counsel", documentHash: input.sourceDocumentHash, ownerApprovalRef: approval.ownerApprovalRef,
    }),
    rows: Object.freeze(rows),
  });
}

/**
 * Decode an already-parsed synthetic JSON fixture. Dates and generation are
 * canonical decimal strings on input and bigint in the detached immutable result.
 * No raw JSON parsing, approval authentication, policy activation or real policy
 * store here. A valid shape is not evidence of counsel or owner approval.
 */
export function loadEligibilityMatrix(input: unknown): EligibilityMatrix {
  const matrix = decode(input);
  loaded.add(matrix);
  return matrix;
}

/** A structural copy or type assertion is not a loaded policy. */
export function isLoadedMatrix(value: unknown): value is EligibilityMatrix {
  return typeof value === "object" && value !== null && loaded.has(value as EligibilityMatrix);
}
