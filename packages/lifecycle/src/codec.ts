/** Exact structural JSONL codec for the event contract; no evidence verification. */
import { isDeepStrictEqual, types } from "node:util";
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

/** An accessor runs caller code: it can answer differently on each read, or throw a text of its own. */
function hasAccessor(value: object, names: readonly string[]): boolean {
  return names.some(name => {
    const own = Object.getOwnPropertyDescriptor(value, name);
    return own?.get !== undefined || own?.set !== undefined;
  });
}

export function record(
  value: unknown, fields: readonly string[], optional: readonly string[] = [],
): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) {
    return invalid("object");
  }
  const result = value as Record<string, unknown>;
  const names = Object.getOwnPropertyNames(result); // Hidden keys count too.
  if (fields.some(key => !Object.hasOwn(result, key)) ||
      names.some(key => !fields.includes(key) && !optional.includes(key))) {
    return invalid("object keys (" + fields.join(", ") + ")");
  }
  if (hasAccessor(result, names)) return invalid("plain data properties");
  return result;
}

/** Read the property that selects a shape, without running an accessor. record() then checks the shape. */
function discriminant(value: unknown, key: string): unknown {
  if (value === null || typeof value !== "object") return undefined;
  return Object.getOwnPropertyDescriptor(value, key)?.value;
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

/**
 * The entries of a dense array without extra keys, or undefined for anything else.
 * Read by index: an iterator set on the array itself would be caller code.
 */
export function elements(value: unknown): unknown[] | undefined {
  if (!Array.isArray(value)) return undefined;
  // The own names of a dense array are its indexes and "length". A hole is read as undefined below.
  const names = Object.getOwnPropertyNames(value);
  if (names.length !== value.length + 1 || hasAccessor(value, names)) return undefined;
  return Array.from({ length: value.length }, (_, index): unknown => value[index]);
}

function array<T>(value: unknown, parse: (entry: unknown) => T): T[] {
  return (elements(value) ?? invalid("array")).map(entry => parse(entry));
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
  const status = discriminant(value, "status");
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
  const kind = choice(discriminant(value, "kind"), ["projectToken", "chainAsset"] as const);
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

export function amount(value: unknown): Amount {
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
  const { synthetic } = v;
  if (Object.hasOwn(v, "synthetic") && synthetic !== true) return invalid("synthetic marker");
  return {
    type: choice(v.type, LIFECYCLE_EVENT_TYPES),
    launchId: text(v.launchId),
    idempotencyKey: text(v.idempotencyKey),
    evidenceRefs: array(v.evidenceRefs, lifecycleReference),
    step: step(v.step),
    ...(synthetic === true ? { synthetic } : {}),
  };
}

/**
 * One JSON text, or a LifecycleLogError. JSON.stringify alone writes null for a number or array entry
 * it cannot represent, and returns undefined when the whole value has no JSON form. An undefined
 * property is still left out; the event log compares the result with its input and refuses that.
 */
export function encodeJSON(value: unknown): string {
  let encoded: string | undefined;
  try {
    encoded = JSON.stringify(value, function (this: unknown, _key, entry: unknown) {
      if (typeof entry === "bigint") return entry.toString();
      // A boxed number is unwrapped only after this function returns, so unwrap it first.
      const plain = types.isNumberObject(entry) ? Number(entry) : entry;
      if (typeof plain === "number" && !Number.isFinite(plain)) return invalid("finite number");
      if (Array.isArray(this) && (plain === undefined || typeof plain === "function" || typeof plain === "symbol")) {
        return invalid("JSON array entry");
      }
      return plain;
    });
  } catch (error) {
    if (error instanceof LifecycleLogError) throw error;
    // A cycle, unbounded nesting or a failing toJSON. The original message can quote keys and values.
    return invalid("acyclic JSON value");
  }
  return encoded ?? invalid("JSON value");
}

/**
 * A detached copy, taken through the stored JSON form. It throws unless that form holds exactly this value,
 * so nothing is converted on the way: a string passed as an Amount.units bigint is refused.
 */
export function exactCopy<T>(value: T, name: string, parse: (entry: unknown) => T): T {
  const copy = parse(JSON.parse(encodeJSON(value)));
  if (!isDeepStrictEqual(copy, value)) {
    throw new LifecycleLogError(name + " does not match lifecycle data contract");
  }
  return copy;
}

/** Count the object names in a parsed JSON value. Not recursive, so that nesting cannot exhaust the stack. */
function countNames(root: unknown): number {
  let count = 0;
  const open = [root];
  while (open.length > 0) {
    const value = open.pop();
    if (value === null || typeof value !== "object") continue;
    const children: unknown[] = Object.values(value);
    if (!Array.isArray(value)) count += children.length;
    for (const child of children) open.push(child);
  }
  return count;
}

/** The index after a JSON string whose opening quote is just before `start`. */
function afterString(input: string, start: number): number {
  let index = start;
  while (index < input.length && input[index] !== '"') index += input[index] === "\\" ? 2 : 1;
  return index + 1;
}

/**
 * Check JSON text for what its parsed value no longer shows: a number that is not an exact integer,
 * which Number may round to one, and a repeated object name, of which JSON.parse keeps only the last.
 * The range stays with the decoder: every integer beyond the safe range still parses to an unsafe one.
 */
export function checkIntegerLiterals(input: string): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(input);
  } catch {
    return invalid("JSON text"); // The original message quotes the input.
  }
  // All numeric JSON leaves of the lifecycle event and timing-policy contracts are integers.
  // Strings are stepped over by hand: matching a long one exhausts the regular expression stack.
  const tokens = /[":]|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
  let written = 0; // Outside strings, valid JSON has exactly one colon per object name.
  for (let match = tokens.exec(input); match !== null; match = tokens.exec(input)) {
    const [token] = match;
    if (token === ":") {
      written++;
    } else if (token === '"') {
      tokens.lastIndex = afterString(input, tokens.lastIndex);
    } else {
      const [mantissa, exponent = "0"] = token.split(/[eE]/);
      const fractionalPlaces = (mantissa.split(".")[1]?.length ?? 0) - Number(exponent);
      const digits = mantissa.replace(/[-.]/g, "");
      if (fractionalPlaces > 0 && /[1-9]/.test(digits.slice(-fractionalPlaces))) {
        throw new LifecycleLogError("expected an exact integer literal");
      }
    }
  }
  if (written !== countNames(parsed)) return invalid("repeated object name");
}
