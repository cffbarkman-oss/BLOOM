import {
  ASTRA_SOL_CAPABILITIES, ASTRA_SOL_STATUSES,
  type AstraSolCapability, type AstraSolResponse, type AstraSolStatus,
} from "./astrasol-contract.js";
import {
  ASTRA_SOL_MODEL_CARDS, ASTRA_SOL_SYNTHETIC_MODEL_VERSION, modelCardForAstraSol, validateAstraSolModelCards,
  type AstraSolModelCard,
} from "./astrasol-modelcard.js";
import { copyNeutral, neutralText } from "./evidence.js";

/** Conformance codes for the Bark-owned synthetic AstraSol v1 contract. They describe the
 * envelope and its model-card disclosure, never the quality of an observation, and make
 * no claim about a live AstraSol service (Q09 remains open). */
export const ASTRA_SOL_CONFORMANCE_CODES = Object.freeze([
  "not-a-record",
  "missing-field",
  "unexpected-field",
  "accessor-field",
  "version-not-v1",
  "not-synthetic",
  "capability-unknown",
  "status-unknown",
  "subject-invalid",
  "wording-invalid",
  "unknown-not-null",
  "count-invalid",
  "coverage-inconsistent",
  "confidence-invalid",
  "limitations-invalid",
  "output-kind-invalid",
  "observed-status-missing-metadata",
  "ok-coverage-incomplete",
  "partial-coverage-complete",
  "unavailable-status-with-value",
  "unavailable-status-with-confidence",
  "model-card-missing",
  "model-card-mismatch",
  "model-card-set-invalid",
] as const);
export type AstraSolConformanceCode = typeof ASTRA_SOL_CONFORMANCE_CODES[number];

/** `path` names the field (dotted, array positions as numbers; "" is the whole value).
 * Issues never echo offending wire content: only the place and the rule. */
export interface AstraSolConformanceIssue {
  readonly code: AstraSolConformanceCode;
  readonly path: string;
}

export interface AstraSolConformanceResult {
  readonly conforms: boolean;
  /** Recognised capability, or null when it is missing or not in the v1 vocabulary. */
  readonly capability: AstraSolCapability | null;
  /** Recognised status, or null when it is missing or not one of the five v1 states. */
  readonly status: AstraSolStatus | null;
  /** The registered card this response resolved to, or null when none did resolve. */
  readonly modelCard: AstraSolModelCard | null;
  readonly issues: readonly AstraSolConformanceIssue[];
}

export interface AstraSolCapabilityCoverage {
  readonly capability: AstraSolCapability;
  /** `modelCardForAstraSol(capability, synthetic-v1)` returned a card tagged with this capability. */
  readonly resolved: boolean;
  /** How many cards in the audited set claim this capability at the synthetic version. */
  readonly cardCount: number;
  /** Exactly one audited card exists and it equals the registered card field for field. */
  readonly matchesRegistered: boolean;
}

export interface AstraSolCoverageReport {
  /** True only when the set passes `validateAstraSolModelCards` and every capability is covered once. */
  readonly complete: boolean;
  readonly modelVersion: typeof ASTRA_SOL_SYNTHETIC_MODEL_VERSION;
  readonly cardsValid: boolean;
  /** Cards outside the v1 capability vocabulary or version, or not records at all. */
  readonly strayCards: number;
  readonly capabilities: readonly AstraSolCapabilityCoverage[];
}

const RESPONSE_FIELDS = ["version", "capability", "subject", "synthetic", "status", "provenance", "modelVersion",
  "confidence", "coverage", "limitations", "output"] as const;
const OUTPUT_KINDS: readonly string[] = ["fact", "interpretation", "risk", "prediction"];
const HEURISTIC_LEVELS: readonly string[] = ["low", "medium", "high"];
/** Cards are two levels deep; anything deeper (or cyclic) is not equal to a registered card. */
const MAX_CARD_DEPTH = 4;

type Fields = Readonly<Record<string, unknown>>;
interface Checked<T> { readonly ok: boolean; readonly value: T }
const failed = <T>(value: T): Checked<T> => ({ ok: false, value });
const passed = <T>(value: T): Checked<T> => ({ ok: true, value });

function isPlainObject(value: unknown): value is object {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** Reads own enumerable data properties only. Accessors are reported, never invoked,
 * so checking a response cannot run caller code or change it. */
function checkRecord(value: unknown, keys: readonly string[], path: string,
  issues: AstraSolConformanceIssue[]): Fields | null {
  if (!isPlainObject(value)) {
    issues.push({ code: "not-a-record", path });
    return null;
  }
  const fields: Record<string, unknown> = Object.create(null);
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor) {
      issues.push({ code: "missing-field", path: join(path, key) });
    } else if (!Object.hasOwn(descriptor, "value") || !descriptor.enumerable) {
      issues.push({ code: "accessor-field", path: join(path, key) });
    } else {
      fields[key] = descriptor.value;
    }
  }
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key === "symbol" || !keys.includes(key)) {
      issues.push({ code: "unexpected-field", path: join(path, typeof key === "symbol" ? "[symbol]" : key) });
    }
  }
  // Present fields are still checked, so one call reports every issue.
  return fields;
}

function join(path: string, key: string | number): string {
  return path === "" ? String(key) : `${path}.${key}`;
}

function has(fields: Fields, key: string): boolean {
  return Object.hasOwn(fields, key);
}

function checkWording(fields: Fields, key: string, path: string, issues: AstraSolConformanceIssue[]): Checked<string | null> {
  if (!has(fields, key)) return failed(null);
  const value = fields[key];
  if (typeof value === "string" && neutralText(value)) return passed(value);
  issues.push({ code: "wording-invalid", path: join(path, key) });
  return failed(null);
}

/** A nullable slot is either a valid value or exactly null. `undefined` and blank strings
 * are the usual ways an unknown leaks in as something that is not an explicit null. */
function checkNullableWording(fields: Fields, key: string, path: string,
  issues: AstraSolConformanceIssue[]): Checked<string | null> {
  if (!has(fields, key)) return failed(null);
  const value = fields[key];
  if (value === null) return passed(null);
  if (value === undefined || (typeof value === "string" && value.trim() === "")) {
    issues.push({ code: "unknown-not-null", path: join(path, key) });
    return failed(null);
  }
  return checkWording(fields, key, path, issues);
}

function checkCount(fields: Fields, key: string, path: string, issues: AstraSolConformanceIssue[]): Checked<number | null> {
  if (!has(fields, key)) return failed(null);
  const value = fields[key];
  if (value === null) return passed(null);
  if (value === undefined || (typeof value === "string" && value.trim() === "")) {
    issues.push({ code: "unknown-not-null", path: join(path, key) });
    return failed(null);
  }
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return passed(value);
  issues.push({ code: "count-invalid", path: join(path, key) });
  return failed(null);
}

function checkChoice<T extends string>(fields: Fields, key: string, choices: readonly T[],
  code: AstraSolConformanceCode, issues: AstraSolConformanceIssue[]): T | null {
  if (!has(fields, key)) return null;
  const value = fields[key];
  if (typeof value === "string" && (choices as readonly string[]).includes(value)) return value as T;
  issues.push({ code, path: key });
  return null;
}

function checkSubject(fields: Fields, issues: AstraSolConformanceIssue[]): void {
  if (!has(fields, "subject")) return;
  const value = fields.subject;
  const kind = isPlainObject(value) ? Object.getOwnPropertyDescriptor(value, "kind") : undefined;
  const field = kind && Object.hasOwn(kind, "value")
    ? kind.value === "token" ? "mint" : kind.value === "developer" ? "wallet" : null
    : null;
  if (field === null) {
    issues.push({ code: "subject-invalid", path: "subject" });
    return;
  }
  const subject = checkRecord(value, ["kind", field], "subject", issues);
  if (subject === null || !has(subject, field)) return;
  const identifier = subject[field];
  let ok = typeof identifier === "string";
  // Same identifier policy as the contract parser: format, not letters.
  if (ok) try { copyNeutral({ [field]: identifier }); } catch { ok = false; }
  if (!ok) issues.push({ code: "subject-invalid", path: join("subject", field) });
}

function checkConfidence(fields: Fields, issues: AstraSolConformanceIssue[]): Checked<boolean> {
  if (!has(fields, "confidence")) return failed(false);
  const value = fields.confidence;
  if (value === null) return passed(false);
  if (value === undefined) {
    issues.push({ code: "unknown-not-null", path: "confidence" });
    return failed(false);
  }
  const basis = isPlainObject(value) ? Object.getOwnPropertyDescriptor(value, "basis") : undefined;
  const reported = basis && Object.hasOwn(basis, "value") ? basis.value : undefined;
  if (reported !== "source-reported" && reported !== "heuristic") {
    issues.push({ code: "confidence-invalid", path: "confidence" });
    return failed(true);
  }
  const second = reported === "source-reported" ? "score" : "level";
  const before = issues.length;
  const confidence = checkRecord(value, ["basis", second], "confidence", issues);
  if (confidence === null || !has(confidence, second)) return failed(true);
  const detail = confidence[second];
  const ok = reported === "source-reported"
    ? typeof detail === "number" && Number.isFinite(detail) && detail >= 0 && detail <= 1
    : typeof detail === "string" && HEURISTIC_LEVELS.includes(detail);
  if (!ok) issues.push({ code: "confidence-invalid", path: join("confidence", second) });
  return { ok: ok && issues.length === before, value: true };
}

function checkCoverage(fields: Fields, issues: AstraSolConformanceIssue[]): Checked<boolean | null> {
  if (!has(fields, "coverage")) return failed(null);
  const coverage = checkRecord(fields.coverage, ["examined", "total"], "coverage", issues);
  if (coverage === null) return failed(null);
  const examined = checkCount(coverage, "examined", "coverage", issues);
  const total = checkCount(coverage, "total", "coverage", issues);
  if (!examined.ok || !total.ok) return failed(null);
  if (examined.value !== null && total.value !== null && examined.value > total.value) {
    issues.push({ code: "coverage-inconsistent", path: "coverage" });
    return failed(null);
  }
  // Complete only when both counts are known and equal; unknown counts are never complete.
  return passed(examined.value !== null && total.value !== null && examined.value === total.value);
}

function checkLimitations(fields: Fields, issues: AstraSolConformanceIssue[]): void {
  if (!has(fields, "limitations")) return;
  const value = fields.limitations;
  if (!Array.isArray(value) || value.length === 0 || Reflect.ownKeys(value).length !== value.length + 1) {
    issues.push({ code: "limitations-invalid", path: "limitations" });
    return;
  }
  for (let position = 0; position < value.length; position++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(position));
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, "value") ||
        typeof descriptor.value !== "string" || !neutralText(descriptor.value)) {
      issues.push({ code: "limitations-invalid", path: join("limitations", position) });
    }
  }
}

function checkOutput(fields: Fields, issues: AstraSolConformanceIssue[]): Checked<string | null> {
  if (!has(fields, "output")) return failed(null);
  const output = checkRecord(fields.output, ["kind", "value"], "output", issues);
  if (output === null) return failed(null);
  if (has(output, "kind") && (typeof output.kind !== "string" || !OUTPUT_KINDS.includes(output.kind))) {
    issues.push({ code: "output-kind-invalid", path: "output.kind" });
  }
  return checkNullableWording(output, "value", "output", issues);
}

function samePlainData(left: unknown, right: unknown, depth: number): boolean {
  if (left === right) return true;
  if (depth > MAX_CARD_DEPTH || left === null || right === null || typeof left !== "object" || typeof right !== "object" ||
      Array.isArray(left) !== Array.isArray(right)) return false;
  const leftKeys = Reflect.ownKeys(left);
  const rightKeys = Reflect.ownKeys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  for (const key of leftKeys) {
    const a = Object.getOwnPropertyDescriptor(left, key);
    const b = Object.getOwnPropertyDescriptor(right, key);
    if (!a || !b || !Object.hasOwn(a, "value") || !Object.hasOwn(b, "value") ||
        !samePlainData(a.value, b.value, depth + 1)) return false;
  }
  return true;
}

function ownData(value: unknown, key: string): unknown {
  if (value === null || typeof value !== "object") return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor && Object.hasOwn(descriptor, "value") ? descriptor.value : undefined;
}

/** Cards in `cards` that claim this capability at this model version (data properties only). */
function selectCards(cards: unknown, capability: string, modelVersion: string): readonly unknown[] {
  const found: unknown[] = [];
  if (!Array.isArray(cards)) return found;
  for (let position = 0; position < cards.length; position++) {
    const card = ownData(cards, String(position));
    if (ownData(card, "capability") === capability && ownData(card, "modelVersion") === modelVersion) found.push(card);
  }
  return found;
}

/** The card must resolve through `modelCardForAstraSol` (no fallback to another version or
 * capability), carry the same tags, and equal the one card the audited set holds for it. */
function checkModelCard(capability: AstraSolCapability, modelVersion: string, cards: unknown,
  issues: AstraSolConformanceIssue[]): AstraSolModelCard | null {
  const registered = modelCardForAstraSol(capability, modelVersion);
  if (registered === null) {
    issues.push({ code: "model-card-missing", path: "modelVersion" });
    return null;
  }
  const supplied = selectCards(cards, capability, modelVersion);
  if (registered.capability !== capability || registered.modelVersion !== modelVersion || registered.synthetic !== true ||
      supplied.length !== 1 || !samePlainData(supplied[0], registered, 0)) {
    issues.push({ code: "model-card-mismatch", path: "modelVersion" });
    return null;
  }
  return registered;
}

/**
 * Checks one response against the synthetic AstraSol v1 contract and its model card.
 * The declared type is the contract shape, but the value is treated as untrusted wire data:
 * every deviation becomes a structured issue instead of an exception, the response is never
 * mutated, and accessors are never invoked. `cards` defaults to the registered set; a
 * different set lets a host or gate prove the cards it ships match the registry.
 *
 * Status rules mirror `parseAstraSolResponse`: `ok` and `partial` need a known source,
 * observation time and output value (`ok` with complete known coverage, `partial` without);
 * `degraded`, `stale` and `error` carry no output value and no confidence.
 */
export function checkAstraSolConformance(response: AstraSolResponse,
  cards: unknown = ASTRA_SOL_MODEL_CARDS): AstraSolConformanceResult {
  const issues: AstraSolConformanceIssue[] = [];
  if (!validateAstraSolModelCards(cards)) issues.push({ code: "model-card-set-invalid", path: "" });
  const fields = checkRecord(response as unknown, RESPONSE_FIELDS, "", issues);
  if (fields === null) return summarizeConformance(null, null, null, issues);

  if (has(fields, "version") && fields.version !== "v1") issues.push({ code: "version-not-v1", path: "version" });
  if (has(fields, "synthetic") && fields.synthetic !== true) issues.push({ code: "not-synthetic", path: "synthetic" });
  const capability = checkChoice(fields, "capability", ASTRA_SOL_CAPABILITIES, "capability-unknown", issues);
  checkSubject(fields, issues);
  const status = checkChoice(fields, "status", ASTRA_SOL_STATUSES, "status-unknown", issues);

  const provenance = has(fields, "provenance")
    ? checkRecord(fields.provenance, ["source", "method", "observedAt"], "provenance", issues) : null;
  const source = provenance ? checkNullableWording(provenance, "source", "provenance", issues) : failed(null);
  if (provenance) checkWording(provenance, "method", "provenance", issues);
  const observedAt = provenance ? checkCount(provenance, "observedAt", "provenance", issues) : failed(null);

  const modelVersion = checkWording(fields, "modelVersion", "", issues);
  const confidence = checkConfidence(fields, issues);
  const complete = checkCoverage(fields, issues);
  checkLimitations(fields, issues);
  const value = checkOutput(fields, issues);

  if (status === "ok" || status === "partial") {
    if (source.ok && source.value === null) issues.push({ code: "observed-status-missing-metadata", path: "provenance.source" });
    if (observedAt.ok && observedAt.value === null) issues.push({ code: "observed-status-missing-metadata", path: "provenance.observedAt" });
    if (value.ok && value.value === null) issues.push({ code: "observed-status-missing-metadata", path: "output.value" });
    if (complete.ok && status === "ok" && complete.value !== true) issues.push({ code: "ok-coverage-incomplete", path: "coverage" });
    if (complete.ok && status === "partial" && complete.value === true) issues.push({ code: "partial-coverage-complete", path: "coverage" });
  } else if (status !== null) {
    // Unavailable states cannot convey an apparently current observation or confidence.
    if (value.ok && value.value !== null) issues.push({ code: "unavailable-status-with-value", path: "output.value" });
    if (confidence.value) issues.push({ code: "unavailable-status-with-confidence", path: "confidence" });
  }

  const modelCard = capability !== null && modelVersion.ok && modelVersion.value !== null
    ? checkModelCard(capability, modelVersion.value, cards, issues) : null;
  return summarizeConformance(capability, status, modelCard, issues);
}

function summarizeConformance(capability: AstraSolCapability | null, status: AstraSolStatus | null,
  modelCard: AstraSolModelCard | null, issues: readonly AstraSolConformanceIssue[]): AstraSolConformanceResult {
  return Object.freeze({
    conforms: issues.length === 0,
    capability,
    status,
    modelCard,
    issues: Object.freeze(issues.map(issue => Object.freeze({ code: issue.code, path: issue.path }))),
  });
}

/**
 * Audits that every v1 capability has exactly one disclosed card: each must resolve through
 * `modelCardForAstraSol` at the synthetic version, and the audited set (the registered set by
 * default) must pass `validateAstraSolModelCards` and hold that same card exactly once.
 * This checks the disclosure record, not the quality of any model.
 */
export function auditAstraSolCapabilityCoverage(cards: unknown = ASTRA_SOL_MODEL_CARDS): AstraSolCoverageReport {
  const cardsValid = validateAstraSolModelCards(cards);
  const capabilities = ASTRA_SOL_CAPABILITIES.map(capability => {
    const registered = modelCardForAstraSol(capability, ASTRA_SOL_SYNTHETIC_MODEL_VERSION);
    const resolved = registered !== null && registered.capability === capability &&
      registered.modelVersion === ASTRA_SOL_SYNTHETIC_MODEL_VERSION;
    const supplied = selectCards(cards, capability, ASTRA_SOL_SYNTHETIC_MODEL_VERSION);
    return Object.freeze({
      capability,
      resolved,
      cardCount: supplied.length,
      matchesRegistered: resolved && supplied.length === 1 && samePlainData(supplied[0], registered, 0),
    });
  });
  let strayCards = 0;
  const length = Array.isArray(cards) ? cards.length : 0;
  for (let position = 0; position < length; position++) {
    const card = ownData(cards, String(position));
    const capability = ownData(card, "capability");
    if (!isPlainObject(card) || ownData(card, "modelVersion") !== ASTRA_SOL_SYNTHETIC_MODEL_VERSION ||
        typeof capability !== "string" || !(ASTRA_SOL_CAPABILITIES as readonly string[]).includes(capability)) strayCards++;
  }
  return Object.freeze({
    complete: cardsValid && strayCards === 0 && capabilities.every(entry => entry.matchesRegistered),
    modelVersion: ASTRA_SOL_SYNTHETIC_MODEL_VERSION,
    cardsValid,
    strayCards,
    capabilities: Object.freeze(capabilities),
  });
}
