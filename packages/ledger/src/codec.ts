/** Strict record-envelope codec. Validation is structural, never economic. */
import type {
  AssetIdentity, Evidence, EvidenceReference, LedgerAccount, LedgerRecord, RecordEvidence,
} from "./types.js";
import { parseIntegerJson } from "./integer-json.js";

function object(value: unknown, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (value === null || typeof value !== "object" ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new Error("Expected a plain ledger record object");
  }
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== "string" || (!required.includes(key) && !optional.includes(key)) ||
        !descriptor?.enumerable || !("value" in descriptor)) {
      throw new Error("Unexpected ledger record field: " + String(key));
    }
  }
  for (const key of required) {
    if (!Object.hasOwn(value, key)) throw new Error("Missing ledger record field: " + key);
  }
  return value as Record<string, unknown>;
}

function field(value: unknown, name: string): unknown {
  if (value === null || typeof value !== "object") throw new Error("Expected ledger record object");
  const descriptor = Object.getOwnPropertyDescriptor(value, name);
  if (!descriptor?.enumerable || !("value" in descriptor)) throw new Error("Missing ledger record field: " + name);
  return descriptor.value;
}

function string(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new Error("Expected nonempty ledger record string");
  return value;
}

function timestamp(value: unknown): string {
  const text = string(value);
  const parts = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/.exec(text);
  const date = new Date(text);
  if (!parts || !Number.isFinite(date.valueOf()) ||
      date.toISOString() !== parts[1] + "." + (parts[2] ?? "").padEnd(3, "0") + "Z") {
    throw new Error("Expected UTC ISO-8601 ledger timestamp");
  }
  return text;
}

function integer(value: unknown, serialized: boolean): bigint {
  if (!serialized && typeof value === "bigint") return value;
  if (serialized && typeof value === "string" && /^(0|-?[1-9][0-9]*)$/.test(value)) return BigInt(value);
  throw new Error("Expected exact ledger bigint base units");
}

/**
 * Every bigint of a record is a quantity. A journal entry gets its direction from its two accounts.
 * No record kind has a signed delta. So a minus sign is an error here, never a reversal or a debt.
 */
function quantity(value: unknown, name: string, serialized: boolean): bigint {
  const units = integer(value, serialized);
  if (units < 0n) throw new Error("Expected nonnegative ledger quantity: " + name);
  return units;
}

function asset(value: unknown): AssetIdentity {
  const kind = field(value, "kind");
  if (kind !== "projectToken" && kind !== "chainAsset") throw new Error("Unknown ledger asset kind");
  const raw = object(value, ["kind", "chain", "decimals", kind === "projectToken" ? "projectId" : "assetId"]);
  if (typeof raw.decimals !== "number" || !Number.isSafeInteger(raw.decimals) || raw.decimals < 0 || Object.is(raw.decimals, -0)) {
    throw new Error("Expected nonnegative integer asset decimals");
  }
  const common = { chain: string(raw.chain), decimals: raw.decimals };
  return kind === "projectToken"
    ? { kind, ...common, projectId: string(raw.projectId) }
    : { kind, ...common, assetId: string(raw.assetId) };
}

function account(value: unknown): LedgerAccount {
  const raw = object(value, ["id", "fundClass"]);
  const fundClass = raw.fundClass;
  switch (fundClass) {
    case "user-funds":
    case "restricted-programme-funds":
    case "beneficiary-liabilities":
    case "bark-operating-money":
      return { id: string(raw.id), fundClass };
    default:
      throw new Error("Unknown ledger fund class");
  }
}

function evidenceReference(value: unknown): EvidenceReference {
  const raw = object(value, ["id", "source", "observedAt"]);
  return { id: string(raw.id), source: string(raw.source), observedAt: timestamp(raw.observedAt) };
}

function evidence(value: unknown): RecordEvidence {
  const status = field(value, "status");
  switch (status) {
    case "unknown":
      object(value, ["status"]);
      return { status };
    case "unavailable":
      return { status, reason: string(object(value, ["status", "reason"]).reason) };
    case "observed":
      return { status, reference: evidenceReference(object(value, ["status", "reference"]).reference) };
    default:
      throw new Error("Unknown ledger evidence state");
  }
}

function beneficiary(value: unknown): Evidence<string> {
  const status = field(value, "status");
  switch (status) {
    case "unknown":
      object(value, ["status"]);
      return { status };
    case "unavailable":
      return { status, reason: string(object(value, ["status", "reason"]).reason) };
    case "observed": {
      const raw = object(value, ["status", "value", "evidence"]);
      return { status, value: string(raw.value), evidence: evidenceReference(raw.evidence) };
    }
    default:
      throw new Error("Unknown ledger beneficiary evidence state");
  }
}

/** Returns detached, normalized record shapes without filling in absent data. */
export function parseRecord(value: unknown, serialized: boolean): LedgerRecord {
  const kind = field(value, "kind");
  const required = ["kind", "id", "projectId", "recordedAt", "evidence"];
  const specific = (() => {
    switch (kind) {
      case "journalEntry": return ["debitAccount", "creditAccount", "asset", "amount", "idempotencyKey", "beneficiary"];
      case "entitlement": return ["beneficiaryId", "accrualPeriodId", "asset", "amount", "carriedFraction"];
      case "accrualPeriod": return ["startsAt", "endsAt"];
      case "claimReceipt": return ["claimRequestId", "beneficiaryId", "asset", "amount", "idempotencyKey"];
      default: throw new Error("Unknown ledger record kind");
    }
  })();
  const raw = object(value, [...required, ...specific], ["synthetic"]);
  let synthetic: { synthetic?: true } = {};
  if (Object.hasOwn(raw, "synthetic")) {
    if (raw.synthetic !== true) throw new Error("Synthetic marker, when present, must be true");
    synthetic = { synthetic: true };
  }
  const common = {
    id: string(raw.id), projectId: string(raw.projectId), recordedAt: timestamp(raw.recordedAt),
    evidence: evidence(raw.evidence), ...synthetic,
  };
  switch (kind) {
    case "journalEntry":
      return { kind, ...common, debitAccount: account(raw.debitAccount), creditAccount: account(raw.creditAccount),
        asset: asset(raw.asset), amount: quantity(raw.amount, "amount", serialized), idempotencyKey: string(raw.idempotencyKey),
        beneficiary: beneficiary(raw.beneficiary) };
    case "entitlement":
      return { kind, ...common, beneficiaryId: string(raw.beneficiaryId), accrualPeriodId: string(raw.accrualPeriodId),
        asset: asset(raw.asset), amount: quantity(raw.amount, "amount", serialized),
        carriedFraction: { millionthsOfBaseUnit: quantity(
          object(raw.carriedFraction, ["millionthsOfBaseUnit"]).millionthsOfBaseUnit, "millionthsOfBaseUnit", serialized) } };
    case "accrualPeriod":
      return { kind, ...common, startsAt: timestamp(raw.startsAt), endsAt: timestamp(raw.endsAt) };
    case "claimReceipt":
      return { kind, ...common, claimRequestId: string(raw.claimRequestId), beneficiaryId: string(raw.beneficiaryId),
        asset: asset(raw.asset), amount: quantity(raw.amount, "amount", serialized), idempotencyKey: string(raw.idempotencyKey) };
    default:
      throw new Error("Unknown ledger record kind");
  }
}

export function encodeRecord(record: LedgerRecord): string {
  // parseRecord already confines bigint values to the explicit amount/carry positions.
  return JSON.stringify(record, (name, value: unknown) =>
    typeof value === "bigint" ? quantity(value, name, false).toString() : value);
}

export function decodeRecord(line: string): LedgerRecord {
  return parseRecord(parseIntegerJson(line), true);
}
