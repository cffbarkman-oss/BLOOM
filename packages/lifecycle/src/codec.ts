/** Exact structural JSONL codec for the event contract; no evidence verification. */
import type { Amount, AssetIdentity, Evidence, EvidenceReference } from "@bark/project";
import { EVIDENCE_PURPOSES, LIFECYCLE_EVENT_TYPES } from "./events.js";
import type { LifecycleEvent, LifecycleEvidenceReference } from "./events.js";
import { LAUNCH_STAGES, REVIEW_ACTIONS } from "./states.js";
import type { AmountReceipt, LifecycleStepRecord, OwnershipRecord } from "./states.js";

export class LifecycleLogError extends Error {
  override readonly name = "LifecycleLogError";
}

function invalid(field: string): never {
  throw new LifecycleLogError("invalid lifecycle log field: " + field);
}

export function record(
  value: unknown, fields: readonly string[], optional: readonly string[] = [],
): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) {
    return invalid("object");
  }
  const result = value as Record<string, unknown>;
  if (fields.some(key => !Object.hasOwn(result, key)) ||
      Object.keys(result).some(key => !fields.includes(key) && !optional.includes(key))) {
    return invalid("object keys (" + fields.join(", ") + ")");
  }
  return result;
}

export function text(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) return invalid("nonempty string");
  return value;
}

export function timestamp(value: unknown): string {
  const result = text(value);
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})(?![\s\S])/.exec(result);
  if (!parts || !Number.isFinite(Date.parse(result))) return invalid("timestamp");
  const [, y, m, d, h] = parts;
  const year = Number(y), month = Number(m), day = Number(d), hour = Number(h);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const monthDays = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (month < 1 || month > 12 || day < 1 || day > monthDays[month - 1] || hour > 23) {
    return invalid("timestamp calendar date");
  }
  return result;
}

function choice<T extends string>(value: unknown, options: readonly T[]): T {
  const selected = options.find(option => option === value);
  if (selected === undefined) return invalid("enum (" + options.join(", ") + ")");
  return selected;
}

function array<T>(value: unknown, parse: (entry: unknown) => T): T[] {
  if (!Array.isArray(value)) return invalid("array");
  return Array.from(value, parse);
}

function reference(value: unknown): EvidenceReference {
  const v = record(value, ["id", "source", "observedAt"]);
  return { id: text(v.id), source: text(v.source), observedAt: timestamp(v.observedAt) };
}

function lifecycleReference(value: unknown): LifecycleEvidenceReference {
  const v = record(value, ["id", "source", "observedAt", "purpose"]);
  return {
    id: text(v.id), source: text(v.source), observedAt: timestamp(v.observedAt),
    purpose: choice(v.purpose, EVIDENCE_PURPOSES),
  };
}

export function evidence<T>(value: unknown, parse: (entry: unknown) => T): Evidence<T> {
  if (value === null || typeof value !== "object" || !Object.hasOwn(value, "status")) {
    return invalid("evidence");
  }
  const status = (value as Record<string, unknown>).status;
  switch (status) {
    case "unknown":
      record(value, ["status"]);
      return { status };
    case "unavailable": {
      const v = record(value, ["status", "reason"]);
      return { status, reason: text(v.reason) };
    }
    case "observed": {
      const v = record(value, ["status", "value", "evidence"]);
      return { status, value: parse(v.value), evidence: reference(v.evidence) };
    }
    default:
      return invalid("evidence status");
  }
}

function assetIdentity(value: unknown): AssetIdentity {
  if (value === null || typeof value !== "object" || !Object.hasOwn(value, "kind")) {
    return invalid("asset kind");
  }
  const kind = choice((value as Record<string, unknown>).kind, ["projectToken", "chainAsset"] as const);
  const identityKey = kind === "projectToken" ? "projectId" : "assetId";
  const v = record(value, ["kind", identityKey, "chain", "decimals"]);
  const decimals = v.decimals;
  if (typeof decimals !== "number" || !Number.isSafeInteger(decimals) || decimals < 0) {
    return invalid("asset decimals");
  }
  const chain = text(v.chain);
  return kind === "projectToken"
    ? { kind, projectId: text(v.projectId), chain, decimals }
    : { kind, assetId: text(v.assetId), chain, decimals };
}

function amount(value: unknown): Amount {
  const v = record(value, ["asset", "units"]);
  const units = text(v.units);
  if (!/^(0|-?[1-9][0-9]*)(?![\s\S])/.test(units)) return invalid("base units");
  return { asset: assetIdentity(v.asset), units: BigInt(units) };
}

function receipt(value: unknown): AmountReceipt {
  const v = record(value, ["receiptId", "accountId", "amount"]);
  return { receiptId: text(v.receiptId), accountId: text(v.accountId), amount: amount(v.amount) };
}

function ownership(value: unknown): OwnershipRecord {
  const v = record(value, ["asset", "ownerId", "control"]);
  return { asset: assetIdentity(v.asset), ownerId: text(v.ownerId), control: evidence(v.control, text) };
}

function step(value: unknown): LifecycleStepRecord {
  const v = record(value, [
    "stepId", "actualStage", "confirmation", "finality", "ownership",
    "amountsSpent", "unusedReserves", "receipts", "permittedNextActions",
  ]);
  const receipts = record(v.receipts, ["sourceDebit", "inTransit", "destinationSpendability"]);
  return {
    stepId: text(v.stepId),
    actualStage: evidence(v.actualStage, entry => choice(entry, LAUNCH_STAGES)),
    confirmation: evidence(v.confirmation, entry => choice(entry, ["confirmed"] as const)),
    finality: evidence(v.finality, entry => choice(entry, ["finalized"] as const)),
    ownership: evidence(v.ownership, entry => array(entry, ownership)),
    amountsSpent: evidence(v.amountsSpent, entry => array(entry, amount)),
    unusedReserves: evidence(v.unusedReserves, entry => array(entry, amount)),
    receipts: {
      sourceDebit: evidence(receipts.sourceDebit, receipt),
      inTransit: evidence(receipts.inTransit, receipt),
      destinationSpendability: evidence(receipts.destinationSpendability, receipt),
    },
    permittedNextActions: evidence(v.permittedNextActions, entry => array(entry, item => choice(item, REVIEW_ACTIONS))),
  };
}

/** Decode only the declared bigint amount fields. Reference IDs stay strings. */
export function decodeEvent(value: unknown): LifecycleEvent {
  const v = record(value, ["type", "launchId", "idempotencyKey", "evidenceRefs", "step"], ["synthetic"]);
  if (Object.hasOwn(v, "synthetic") && v.synthetic !== true) return invalid("synthetic marker");
  return {
    type: choice(v.type, LIFECYCLE_EVENT_TYPES),
    launchId: text(v.launchId),
    idempotencyKey: text(v.idempotencyKey),
    evidenceRefs: array(v.evidenceRefs, lifecycleReference),
    step: step(v.step),
    ...(v.synthetic === true ? { synthetic: true } : {}),
  };
}

export function encodeJSON(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) => typeof entry === "bigint" ? entry.toString() : entry);
}

/** Check numeric tokens after JSON syntax validation, before trusting rounded Number values. */
export function checkIntegerLiterals(input: string): void {
  // All numeric JSON leaves of the lifecycle event and timing-policy contracts are integers.
  // As in the curve config loader, skip complete JSON strings, including escaped characters.
  const tokens = /"(?:[^"\\]|\\.)*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
  for (const [token] of input.matchAll(tokens)) {
    if (token.startsWith('"')) continue;
    const [mantissa, exponent = "0"] = token.split(/[eE]/);
    const fractionalPlaces = (mantissa.split(".")[1]?.length ?? 0) - Number(exponent);
    const digits = mantissa.replace(/[-.]/g, "");
    if (fractionalPlaces > 0 && /[1-9]/.test(digits.slice(-fractionalPlaces))) {
      throw new LifecycleLogError("expected an exact integer literal");
    }
  }
}
