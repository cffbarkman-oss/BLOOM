import { isProxy } from "node:util/types";

/**
 * Private-alpha exit criteria A40-A46.
 *
 * Source: docs/bark/product/private-alpha/DRAFT-Q11-Q16.md, section 2.10.
 * Charlie approved that document on 10 Dec 2026.
 *
 * The evaluator reads structural inputs and lists what blocks the exit.
 * Its best verdict is "criteria-met-awaiting-owner".
 * It never says go. Charlie decides, as a dated DECISIONS.md entry (A46).
 * It verifies nothing against the chain, the repo or DECISIONS.md.
 * Unknown and unavailable inputs never count as met.
 * Absence inside an observed section is a recorded fact, so it is unmet.
 */

export const ALPHA_EXIT_CRITERIA = Object.freeze(["A40", "A41", "A42", "A43", "A44", "A45", "A46"] as const);
export type AlphaExitCriterionId = typeof ALPHA_EXIT_CRITERIA[number];

/** There is no "go" member, on purpose (A46). */
export type AlphaExitVerdict = "not-ready" | "criteria-met-awaiting-owner";
export type AlphaExitBlockingStatus = "unmet" | "unknown" | "unavailable";
export type AlphaExitStatus = "met" | AlphaExitBlockingStatus | "owner-decision";

export const ALPHA_EXIT_OWNER_DECISION =
  "Not a go decision. Charlie records the go decision in DECISIONS.md (A46).";
export const ALPHA_EXIT_BASIS = "structural-inputs-not-verified";

/** Rule text, shortened from section 2.10. */
export const ALPHA_EXIT_RULES: Readonly<Record<AlphaExitCriterionId, string>> = Object.freeze({
  A40: "All three waves ran, or Charlie closed the alpha early.",
  A41: "No open S1 or S2 incident. Each has a published record.",
  A42: "Recovery cases ran with participants and ended right.",
  A43: "Every A37 measure has real numbers and an owner target.",
  A44: "Outside audit done. Payments owner, approver and coverage named.",
  A45: "Legal answered for every region and service in scope.",
  A46: "Charlie records the go decision as a dated entry.",
});

/** What a caller knows about one input section. */
export type AlphaExitSection<T> =
  | ({ readonly state: "observed" } & T)
  | { readonly state: "unknown" }
  | { readonly state: "unavailable" };

// A40 ---------------------------------------------------------------------

export type AlphaWaveNumber = 1 | 2 | 3;
export type AlphaWavePhase = "not-opened" | "open" | "ran" | "unknown";

export interface AlphaWaveRecord {
  readonly wave: AlphaWaveNumber;
  readonly state: AlphaWavePhase;
}

export interface AlphaEarlyClose {
  /** "owner" is Charlie. Anybody else cannot close the alpha. */
  readonly decidedBy: "owner" | "other";
  /** The recorded reason. It is checked for content, never echoed. */
  readonly reason: string;
  readonly decidedAt: string;
}

export interface AlphaWavesBody {
  readonly waves: readonly AlphaWaveRecord[];
  /** null: the alpha was not closed early. */
  readonly earlyClose: AlphaEarlyClose | null;
}

// A41 ---------------------------------------------------------------------

export type AlphaIncidentLevel = "S1" | "S2" | "S3" | "S4" | "unknown";
/** Contained is still open. Only fixed closes an incident. */
export type AlphaIncidentStatus = "open" | "contained" | "fixed" | "unknown";
/** Published to participants as in section 3.6 (I25, I26). */
export type AlphaIncidentPublication = "published" | "not-published" | "unknown";

export interface AlphaIncidentRecord {
  readonly id: string;
  /** Level now, after any recorded change (I20). */
  readonly level: AlphaIncidentLevel;
  /** Highest level ever held. A downgrade keeps the record duty. */
  readonly highestLevel: AlphaIncidentLevel;
  readonly status: AlphaIncidentStatus;
  readonly record: AlphaIncidentPublication;
}

/** An observed section is the complete incident log. */
export interface AlphaIncidentsBody {
  readonly incidents: readonly AlphaIncidentRecord[];
}

// A42 ---------------------------------------------------------------------

export const ALPHA_RECOVERY_CASES = Object.freeze(["unknown-outcome", "failed-migration", "claim-too-small"] as const);
export type AlphaRecoveryCase = typeof ALPHA_RECOVERY_CASES[number];

export interface AlphaRecoveryDrill {
  readonly recoveryCase: AlphaRecoveryCase;
  /** Only runs with participants count for A42. */
  readonly withParticipants: boolean;
  /** Whether the run ended in the right state, as its drill record says. */
  readonly endState: "right" | "wrong" | "unknown";
  readonly ranAt: string;
}

export interface AlphaRecoveryDrillsBody {
  readonly drills: readonly AlphaRecoveryDrill[];
}

// A43 ---------------------------------------------------------------------

/**
 * The A37 measures, one key per measured thing.
 * Proposal: this split of the A37 bullets is ours.
 * The alpha-metrics README rows M01-M09 carry the same measures.
 */
export const ALPHA_EXIT_MEASURES = Object.freeze([
  "invitations",
  "waitlist",
  "unaided-journey-completion",
  "scenario-answers",
  "return-research-session",
  "defects-by-severity",
  "support-cases",
  "incidents",
] as const);
export type AlphaExitMeasure = typeof ALPHA_EXIT_MEASURES[number];

export interface AlphaMeasureTarget {
  /** "owner" is Charlie. Nobody else sets a target (A38). */
  readonly setBy: "owner" | "other";
  readonly setAt: string;
}

export interface AlphaMeasureRecord {
  readonly measure: AlphaExitMeasure;
  readonly numbers: "real" | "synthetic" | "unknown" | "unavailable";
  readonly target: "no-target-set" | AlphaMeasureTarget;
}

export interface AlphaMetricsBody {
  readonly measures: readonly AlphaMeasureRecord[];
}

// A44 ---------------------------------------------------------------------

export interface AlphaRealFundsBody {
  /** Same-model AI review is never an outside audit. */
  readonly securityAudit: "outside-audit-done" | "outside-audit-not-done" | "same-model-review-only" | "unknown";
  /** Opaque person ids, not names. null: nobody named. */
  readonly paymentsOwner: string | null;
  readonly independentApprover: string | null;
  readonly namedHumanCoverage: "in-place" | "not-in-place" | "unknown";
}

// A45 ---------------------------------------------------------------------

export interface AlphaLegalAnswer {
  readonly scope: "region" | "service";
  readonly id: string;
  readonly answer: "answered" | "pending" | "unknown";
}

export interface AlphaLegalBody {
  /** Regions and services the next milestone covers. */
  readonly regions: readonly string[];
  readonly services: readonly string[];
  readonly answers: readonly AlphaLegalAnswer[];
}

// Inputs and report -------------------------------------------------------

export interface AlphaExitInputs {
  readonly waves: AlphaExitSection<AlphaWavesBody>;
  readonly incidents: AlphaExitSection<AlphaIncidentsBody>;
  readonly recoveryDrills: AlphaExitSection<AlphaRecoveryDrillsBody>;
  readonly metrics: AlphaExitSection<AlphaMetricsBody>;
  readonly realFunds: AlphaExitSection<AlphaRealFundsBody>;
  readonly legal: AlphaExitSection<AlphaLegalBody>;
}

export interface AlphaExitFinding {
  /** "input" marks a problem with the inputs as a whole. */
  readonly criterion: AlphaExitCriterionId | "input";
  readonly status: AlphaExitBlockingStatus;
  readonly reason: string;
}

export interface AlphaExitCriterionResult {
  readonly criterion: AlphaExitCriterionId;
  readonly rule: string;
  readonly status: AlphaExitStatus;
  readonly findings: readonly AlphaExitFinding[];
}

export interface AlphaExitReport {
  readonly verdict: AlphaExitVerdict;
  readonly evaluatedAt: string;
  readonly basis: typeof ALPHA_EXIT_BASIS;
  readonly decision: typeof ALPHA_EXIT_OWNER_DECISION;
  /** A40 to A46 in order. A46 is always "owner-decision". */
  readonly criteria: readonly AlphaExitCriterionResult[];
  /** Every unmet, unknown or unavailable item, in criterion order. */
  readonly blocking: readonly AlphaExitFinding[];
}

// Safe readers.
// Inputs are read as own data properties, so no getter runs.
// Proxies and exotic objects are unreadable.
// Caller text is never echoed.

const MAX_ENTRIES = 10_000;
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;

type Read<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly why: string };
const ok = <T>(value: T): Read<T> => ({ ok: true, value });
const bad = (why: string): Read<never> => ({ ok: false, why });

/** "extra field", with the name when it is safe. */
function extraField(key: string): string {
  return /^[A-Za-z][A-Za-z0-9]{0,39}$/.test(key) ? `extra field "${key}"` : "extra field";
}

function plainFields(value: unknown): Read<Readonly<Record<string, unknown>>> {
  if (value === null || typeof value !== "object" || Array.isArray(value) || isProxy(value)) return bad("not an object");
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return bad("not an object");
  const out: Record<string, unknown> = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== "string" || !descriptor || !descriptor.enumerable || !("value" in descriptor)) {
      return bad("hidden or getter field");
    }
    out[key] = descriptor.value;
  }
  return ok(out);
}

/** Exactly these fields, no more and no fewer. */
function exact(value: unknown, keys: readonly string[]): Read<Readonly<Record<string, unknown>>> {
  const read = plainFields(value);
  if (!read.ok) return read;
  for (const key of Object.keys(read.value)) if (!keys.includes(key)) return bad(extraField(key));
  for (const key of keys) if (!Object.hasOwn(read.value, key)) return bad(`missing field "${key}"`);
  return read;
}

function plainList(value: unknown): Read<readonly unknown[]> {
  if (!Array.isArray(value) || isProxy(value) || Object.getPrototypeOf(value) !== Array.prototype) return bad("not a list");
  const length = value.length;
  if (length > MAX_ENTRIES) return bad("too many entries");
  if (Reflect.ownKeys(value).length !== length + 1) return bad("holes or extra fields");
  const out: unknown[] = [];
  for (let i = 0; i < length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
    if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) return bad("hidden list entry");
    out.push(descriptor.value);
  }
  return ok(out);
}

function oneOf<T extends string>(value: unknown, choices: readonly T[]): value is T {
  return typeof value === "string" && (choices as readonly string[]).includes(value);
}

function idOf(value: unknown): string | null {
  return typeof value === "string" && ID.test(value) ? value : null;
}

/** Milliseconds for a strict UTC timestamp, else null. */
function instant(value: unknown): number | null {
  if (typeof value !== "string" || !ISO.test(value)) return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  const canonical = value.length === 20 ? `${value.slice(0, 19)}.000Z` : value;
  return new Date(ms).toISOString() === canonical ? ms : null;
}

// Findings ------------------------------------------------------------------

interface Findings {
  readonly criterion: AlphaExitCriterionId;
  readonly list: AlphaExitFinding[];
  add(status: AlphaExitBlockingStatus, reason: string): void;
}

function findings(criterion: AlphaExitCriterionId): Findings {
  const list: AlphaExitFinding[] = [];
  return { criterion, list, add: (status, reason) => { list.push(Object.freeze({ criterion, status, reason })); } };
}

const SECTION_NAMES: Readonly<Record<keyof AlphaExitInputs, string>> = Object.freeze({
  waves: "wave record",
  incidents: "incident log",
  recoveryDrills: "recovery drill record",
  metrics: "measure record",
  realFunds: "real-funds record",
  legal: "legal answer record",
});

/** Body fields of an observed section, or null after a finding. */
function observed(
  value: unknown, section: keyof AlphaExitInputs, keys: readonly string[], f: Findings,
): Readonly<Record<string, unknown>> | null {
  const name = SECTION_NAMES[section];
  if (value === undefined) { f.add("unknown", `The ${name} is missing.`); return null; }
  const head = plainFields(value);
  if (!head.ok) { f.add("unknown", `The ${name} is unreadable (${head.why}).`); return null; }
  const state = head.value.state;
  if (state === "unknown" || state === "unavailable") {
    const read = exact(value, ["state"]);
    if (!read.ok) { f.add("unknown", `The ${name} is unreadable (${read.why}).`); return null; }
    f.add(state, `The ${name} is ${state}.`);
    return null;
  }
  if (state !== "observed") { f.add("unknown", `The ${name} has no known evidence state.`); return null; }
  const read = exact(value, ["state", ...keys]);
  if (!read.ok) { f.add("unknown", `The ${name} is unreadable (${read.why}).`); return null; }
  return read.value;
}

function listField(body: Readonly<Record<string, unknown>>, key: string, name: string, f: Findings): readonly unknown[] | null {
  const read = plainList(body[key]);
  if (!read.ok) { f.add("unknown", `The ${name} list is unreadable (${read.why}).`); return null; }
  return read.value;
}

/** Whether a timestamp is usable; adds a finding if not. */
function dated(value: unknown, at: number, what: string, f: Findings): boolean {
  const ms = instant(value);
  if (ms === null) { f.add("unknown", `${what}: the date is unreadable.`); return false; }
  if (ms > at) { f.add("unknown", `${what}: dated after the evaluation time.`); return false; }
  return true;
}

// A40 ---------------------------------------------------------------------

const WAVE_STATES = ["not-opened", "open", "ran", "unknown"] as const;
const WAVE_NUMBERS: readonly AlphaWaveNumber[] = [1, 2, 3];

function a40(value: unknown, at: number): Findings {
  const f = findings("A40");
  const body = observed(value, "waves", ["waves", "earlyClose"], f);
  if (!body) return f;

  // An early close by Charlie with a reason meets A40.
  const close = findings("A40");
  if (body.earlyClose !== null) {
    const read = exact(body.earlyClose, ["decidedBy", "reason", "decidedAt"]);
    if (!read.ok) {
      close.add("unknown", `The early close is unreadable (${read.why}).`);
    } else {
      const { decidedBy, reason, decidedAt } = read.value;
      if (!oneOf(decidedBy, ["owner", "other"] as const)) close.add("unknown", "The early close names no known decider.");
      else if (decidedBy !== "owner") close.add("unmet", "The early close was not decided by Charlie.");
      if (typeof reason !== "string" || reason.trim() === "") close.add("unmet", "The early close has no recorded reason.");
      dated(decidedAt, at, "The early close", close);
      if (close.list.length === 0) return f;
    }
  }

  const waves = findings("A40");
  const entries = listField(body, "waves", "wave", waves);
  if (entries) {
    const byWave: (AlphaWavePhase | "conflict" | undefined)[] = [undefined, undefined, undefined, undefined];
    entries.forEach((entry, index) => {
      const read = exact(entry, ["wave", "state"]);
      if (!read.ok) { waves.add("unknown", `Wave entry ${index} is unreadable (${read.why}).`); return; }
      const { wave, state } = read.value;
      if (!WAVE_NUMBERS.includes(wave as AlphaWaveNumber) || !oneOf(state, WAVE_STATES)) {
        waves.add("unknown", `Wave entry ${index} has an unknown field value.`);
        return;
      }
      const n = wave as AlphaWaveNumber;
      byWave[n] = byWave[n] === undefined ? state : "conflict";
    });
    for (const n of WAVE_NUMBERS) {
      const state = byWave[n];
      if (state === undefined) waves.add("unmet", `Wave ${n} has no record of running.`);
      else if (state === "conflict") waves.add("unknown", `Wave ${n} has more than one record.`);
      else if (state === "unknown") waves.add("unknown", `Wave ${n}: whether it ran is unknown.`);
      else if (state !== "ran") waves.add("unmet", `Wave ${n} has not run (${state}).`);
    }
  }
  if (waves.list.length === 0) return f;
  f.list.push(...waves.list, ...close.list);
  return f;
}

// A41 ---------------------------------------------------------------------

const LEVELS = ["S1", "S2", "S3", "S4", "unknown"] as const;
const SEVERE: readonly AlphaIncidentLevel[] = ["S1", "S2"];

function a41(value: unknown): Findings {
  const f = findings("A41");
  const body = observed(value, "incidents", ["incidents"], f);
  if (!body) return f;
  const entries = listField(body, "incidents", "incident", f);
  if (!entries) return f;

  // Null-prototype lookups keep repeat checks linear on long lists.
  const seen: Record<string, boolean> = Object.create(null);
  const repeated: string[] = [];
  entries.forEach((entry, index) => {
    const read = exact(entry, ["id", "level", "highestLevel", "status", "record"]);
    const id = read.ok ? idOf(read.value.id) : null;
    const label = id === null ? `Incident entry ${index}` : `Incident ${id}`;
    if (!read.ok) { f.add("unknown", `${label} is unreadable (${read.why}).`); return; }
    const { level, highestLevel, status, record } = read.value;
    if (id === null || !oneOf(level, LEVELS) || !oneOf(highestLevel, LEVELS) ||
        !oneOf(status, ["open", "contained", "fixed", "unknown"] as const) ||
        !oneOf(record, ["published", "not-published", "unknown"] as const)) {
      f.add("unknown", `${label} has an unknown field value.`);
      return;
    }
    if (seen[id] !== undefined) {
      if (!seen[id]) repeated.push(id);
      seen[id] = true;
      return;
    }
    seen[id] = false;
    if (level !== "unknown" && highestLevel !== "unknown" && highestLevel > level) {
      f.add("unknown", `${label}: highest level is below its current level.`);
      return;
    }

    // Open check, on the current level (A41 first sentence).
    if (status !== "fixed") {
      if (SEVERE.includes(level)) {
        if (status === "unknown") f.add("unknown", `${label} (${level}): whether it is fixed is unknown.`);
        else f.add("unmet", `${label} (${level}) is ${status}, not fixed.`);
      } else if (level === "unknown") {
        f.add("unknown", `${label}: level unknown and not known fixed.`);
      }
    }

    // Record check, on the highest level held (A41 second sentence, I20).
    const severe = SEVERE.includes(highestLevel) || SEVERE.includes(level);
    const maybe = !severe && highestLevel === "unknown";
    if (record === "published") return;
    if (severe) {
      if (record === "unknown") f.add("unknown", `${label}: whether its record is published is unknown.`);
      else f.add("unmet", `${label} reached S1 or S2 without a published record.`);
    } else if (maybe) {
      f.add("unknown", `${label}: highest level unknown, record not known published.`);
    }
  });
  for (const id of repeated) f.add("unknown", `Incident ${id} has more than one entry.`);
  return f;
}

// A42 ---------------------------------------------------------------------

function a42(value: unknown, at: number): Findings {
  const f = findings("A42");
  const body = observed(value, "recoveryDrills", ["drills"], f);
  if (!body) return f;
  const entries = listField(body, "drills", "drill", f);
  if (!entries) return f;

  const latest: Record<AlphaRecoveryCase, { ms: number; ends: string[] } | undefined> = {
    "unknown-outcome": undefined, "failed-migration": undefined, "claim-too-small": undefined,
  };
  entries.forEach((entry, index) => {
    const read = exact(entry, ["recoveryCase", "withParticipants", "endState", "ranAt"]);
    if (!read.ok) { f.add("unknown", `Drill entry ${index} is unreadable (${read.why}).`); return; }
    const { recoveryCase, withParticipants, endState, ranAt } = read.value;
    if (!oneOf(recoveryCase, ALPHA_RECOVERY_CASES) || typeof withParticipants !== "boolean" ||
        !oneOf(endState, ["right", "wrong", "unknown"] as const)) {
      f.add("unknown", `Drill entry ${index} has an unknown field value.`);
      return;
    }
    if (!dated(ranAt, at, `Drill entry ${index}`, f) || !withParticipants) return;
    const ms = instant(ranAt)!;
    const current = latest[recoveryCase];
    if (current === undefined || ms > current.ms) latest[recoveryCase] = { ms, ends: [endState] };
    else if (ms === current.ms) current.ends.push(endState);
  });

  for (const recoveryCase of ALPHA_RECOVERY_CASES) {
    const run = latest[recoveryCase];
    if (run === undefined) { f.add("unmet", `Recovery case ${recoveryCase} has not run with participants.`); continue; }
    const ends = run.ends.filter((end, i) => run.ends.indexOf(end) === i);
    if (ends.length > 1) f.add("unknown", `Recovery case ${recoveryCase}: latest runs disagree.`);
    else if (ends[0] === "unknown") f.add("unknown", `Recovery case ${recoveryCase}: latest end state unknown.`);
    else if (ends[0] === "wrong") f.add("unmet", `Recovery case ${recoveryCase}: latest run ended wrong.`);
  }
  return f;
}

// A43 ---------------------------------------------------------------------

function a43(value: unknown, at: number): Findings {
  const f = findings("A43");
  const body = observed(value, "metrics", ["measures"], f);
  if (!body) return f;
  const entries = listField(body, "measures", "measure", f);
  if (!entries) return f;

  const found: AlphaExitMeasure[] = [];
  const repeated: AlphaExitMeasure[] = [];
  const parsed: { measure: AlphaExitMeasure; numbers: string; target: unknown }[] = [];
  entries.forEach((entry, index) => {
    const read = exact(entry, ["measure", "numbers", "target"]);
    if (!read.ok) { f.add("unknown", `Measure entry ${index} is unreadable (${read.why}).`); return; }
    const { measure, numbers, target } = read.value;
    if (!oneOf(measure, ALPHA_EXIT_MEASURES) ||
        !oneOf(numbers, ["real", "synthetic", "unknown", "unavailable"] as const)) {
      f.add("unknown", `Measure entry ${index} has an unknown field value.`);
      return;
    }
    if (found.includes(measure)) { if (!repeated.includes(measure)) repeated.push(measure); return; }
    found.push(measure);
    parsed.push({ measure, numbers, target });
  });

  for (const measure of ALPHA_EXIT_MEASURES) {
    if (repeated.includes(measure)) { f.add("unknown", `Measure ${measure} has more than one entry.`); continue; }
    const row = parsed.find(item => item.measure === measure);
    if (row === undefined) { f.add("unmet", `Measure ${measure} has no record.`); continue; }
    if (row.numbers === "synthetic") f.add("unmet", `Measure ${measure} has synthetic numbers only.`);
    else if (row.numbers === "unknown") f.add("unknown", `Measure ${measure}: its numbers are unknown.`);
    else if (row.numbers === "unavailable") f.add("unavailable", `Measure ${measure}: its numbers are unavailable.`);

    if (row.target === "no-target-set") { f.add("unmet", `Measure ${measure}: no target set.`); continue; }
    const target = exact(row.target, ["setBy", "setAt"]);
    if (!target.ok) { f.add("unknown", `Measure ${measure} target unreadable (${target.why}).`); continue; }
    const { setBy, setAt } = target.value;
    if (!oneOf(setBy, ["owner", "other"] as const)) f.add("unknown", `Measure ${measure}: target setter unknown.`);
    else if (setBy !== "owner") f.add("unmet", `Measure ${measure}: target not set by Charlie.`);
    dated(setAt, at, `Measure ${measure} target`, f);
  }
  return f;
}

// A44 ---------------------------------------------------------------------

function person(value: unknown, role: string, f: Findings): string | null {
  if (value === null) { f.add("unmet", `No ${role} is named.`); return null; }
  const id = idOf(value);
  if (id === null) f.add("unknown", `The ${role} id is unreadable.`);
  return id;
}

function a44(value: unknown): Findings {
  const f = findings("A44");
  const body = observed(value, "realFunds",
    ["securityAudit", "paymentsOwner", "independentApprover", "namedHumanCoverage"], f);
  if (!body) return f;

  const audit = body.securityAudit;
  if (audit === "same-model-review-only") f.add("unmet", "Same-model review is not an outside audit.");
  else if (audit === "outside-audit-not-done") f.add("unmet", "The outside security audit is not done.");
  else if (audit !== "outside-audit-done") f.add("unknown", "Whether the outside audit is done is unknown.");

  const owner = person(body.paymentsOwner, "payments owner", f);
  const approver = person(body.independentApprover, "independent approver", f);
  if (owner !== null && approver !== null && owner.toLowerCase() === approver.toLowerCase()) {
    f.add("unmet", "The approver is the payments owner, so not independent.");
  }

  const coverage = body.namedHumanCoverage;
  if (coverage === "not-in-place") f.add("unmet", "Named human coverage is not in place.");
  else if (coverage !== "in-place") f.add("unknown", "Whether named human coverage is in place is unknown.");
  return f;
}

// A45 ---------------------------------------------------------------------

function scopeIds(body: Readonly<Record<string, unknown>>, key: "regions" | "services", f: Findings): string[] | null {
  const entries = listField(body, key, key === "regions" ? "region" : "service", f);
  if (!entries) return null;
  const ids: string[] = [];
  const listed: Record<string, true> = Object.create(null);
  for (const [index, entry] of entries.entries()) {
    const id = idOf(entry);
    if (id === null) { f.add("unknown", `The ${key} list entry ${index} is unreadable.`); return null; }
    if (listed[id] === undefined) { listed[id] = true; ids.push(id); }
  }
  if (ids.length === 0) { f.add("unknown", `The next milestone lists no ${key}.`); return null; }
  return ids;
}

function a45(value: unknown): Findings {
  const f = findings("A45");
  const body = observed(value, "legal", ["regions", "services", "answers"], f);
  if (!body) return f;
  const regions = scopeIds(body, "regions", f);
  const services = scopeIds(body, "services", f);
  const entries = listField(body, "answers", "answer", f);
  if (!entries) return f;

  // Answer per "scope id" key; null marks a repeated key.
  const answers: Record<string, string | null> = Object.create(null);
  entries.forEach((entry, index) => {
    const read = exact(entry, ["scope", "id", "answer"]);
    if (!read.ok) { f.add("unknown", `Legal answer entry ${index} is unreadable (${read.why}).`); return; }
    const { scope, id, answer } = read.value;
    const name = idOf(id);
    if (!oneOf(scope, ["region", "service"] as const) || name === null ||
        !oneOf(answer, ["answered", "pending", "unknown"] as const)) {
      f.add("unknown", `Legal answer entry ${index} has an unknown field value.`);
      return;
    }
    const key = `${scope} ${name}`;
    answers[key] = answers[key] === undefined ? answer : null;
  });

  const check = (scope: "region" | "service", ids: readonly string[] | null): void => {
    for (const id of ids ?? []) {
      const key = `${scope} ${id}`;
      const answer = answers[key];
      if (answer === null) f.add("unknown", `Legal answer for ${key} has more than one entry.`);
      else if (answer === undefined) f.add("unmet", `Legal has not answered for ${key}.`);
      else if (answer === "pending") f.add("unmet", `Legal answer for ${key} is pending.`);
      else if (answer === "unknown") f.add("unknown", `Legal answer for ${key} is unknown.`);
    }
  };
  check("region", regions);
  check("service", services);
  return f;
}

// Evaluator -----------------------------------------------------------------

const RANK: Readonly<Record<AlphaExitBlockingStatus, number>> = Object.freeze({ unmet: 3, unknown: 2, unavailable: 1 });

function statusOf(findings: readonly AlphaExitFinding[]): AlphaExitStatus {
  let worst: AlphaExitBlockingStatus | null = null;
  for (const finding of findings) if (worst === null || RANK[finding.status] > RANK[worst]) worst = finding.status;
  return worst ?? "met";
}

const INPUT_KEYS: readonly (keyof AlphaExitInputs)[] =
  ["waves", "incidents", "recoveryDrills", "metrics", "realFunds", "legal"];

/**
 * Lists every unmet, unknown or unavailable exit criterion.
 * The verdict is "criteria-met-awaiting-owner" only with nothing blocking.
 * It is never a go. That decision is Charlie's (A46).
 * `evaluatedAt` is the caller's clock. Later-dated records count as unknown.
 */
export function evaluateAlphaExitReadiness(inputs: AlphaExitInputs, options: { readonly evaluatedAt: string }): AlphaExitReport {
  const evaluatedAt = options?.evaluatedAt;
  const at = instant(evaluatedAt);
  if (at === null) throw new RangeError("evaluatedAt must be a UTC timestamp");

  const inputFindings: AlphaExitFinding[] = [];
  const top = plainFields(inputs);
  const field = (key: keyof AlphaExitInputs): unknown =>
    top.ok && Object.hasOwn(top.value, key) ? top.value[key] : undefined;
  if (!top.ok) {
    inputFindings.push(Object.freeze({ criterion: "input", status: "unknown", reason: `The inputs are unreadable (${top.why}).` }));
  } else {
    for (const key of Object.keys(top.value)) {
      if (!(INPUT_KEYS as readonly string[]).includes(key)) {
        inputFindings.push(Object.freeze({ criterion: "input", status: "unknown",
          reason: `The inputs have an ${extraField(key)}.` }));
      }
    }
  }

  const sections: Findings[] = [
    a40(field("waves"), at),
    a41(field("incidents")),
    a42(field("recoveryDrills"), at),
    a43(field("metrics"), at),
    a44(field("realFunds")),
    a45(field("legal")),
  ];
  const criteria: AlphaExitCriterionResult[] = sections.map(section => Object.freeze({
    criterion: section.criterion,
    rule: ALPHA_EXIT_RULES[section.criterion],
    status: statusOf(section.list),
    findings: Object.freeze([...section.list]),
  }));
  criteria.push(Object.freeze({
    criterion: "A46", rule: ALPHA_EXIT_RULES.A46, status: "owner-decision", findings: Object.freeze([]),
  }));

  const blocking = Object.freeze([...inputFindings, ...criteria.flatMap(row => row.findings)]);
  return Object.freeze({
    verdict: blocking.length === 0 ? "criteria-met-awaiting-owner" : "not-ready",
    evaluatedAt: evaluatedAt as string,
    basis: ALPHA_EXIT_BASIS,
    decision: ALPHA_EXIT_OWNER_DECISION,
    criteria: Object.freeze(criteria),
    blocking,
  });
}
