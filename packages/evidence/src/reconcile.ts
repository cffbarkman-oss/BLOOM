/**
 * One evidence field as several sources read it.
 *
 * Reduces the readings of one field to a summary per measurement basis, following
 * the risk-state spec (`docs/bark/engineering/risk-states/SPEC.md` section 1.4):
 *
 * - S-7: Bark's own read is primary. When it observed a value, that value is the
 *   summary and every observed reading that differs from it is listed as a
 *   disagreement.
 * - S-8: without a Bark observation, observed readings must all agree.
 *   Otherwise the basis is unknown with reason `sources-disagree`, and every
 *   observed value is kept with its source.
 * - S-9: readings on different bases never disagree. Top 10 versus top 20
 *   holders is one example. Each basis is reduced on its own and the results
 *   stand side by side. There is no field-level summary across bases.
 *
 * The reducer never averages, never rounds, never picks the more favourable value
 * and never picks by time: no observation time, slot or input position decides a
 * summary. Every summary value is the exact value a source reported; only the
 * number `-0` is rewritten, to `0`. Agreement is exact structural equality of
 * plain data, with no coercion. `1` and `1n` differ; strings compare code unit by
 * code unit. Only record key order is ignored.
 * Two Bark reads that differ (for example at two slots) are a disagreement too.
 *
 * Unknown and unavailable readings neither agree nor disagree. They are kept in
 * `readings` and never become a summary value. When nothing on a basis was
 * observed, the basis is unknown if any check ran without an answer, otherwise
 * unavailable. The evidence type carries no per-reading reason, so such a basis
 * has a null reason and each reading keeps its own state.
 *
 * `consensusSummary` explains a reconciled field: the agreed value, or each
 * conflicting value with its sources. It marks every stale or missing reading.
 * Age is shown there and never changes an outcome.
 *
 * Fails closed: malformed input throws instead of being dropped or guessed. Each
 * reading is copied once, provenance included. Only that copy is checked and used.
 * Predictions are refused, as no calibrated prediction producer exists (the bundle
 * drops them too). Pure and deterministic: no network, clock or environment.
 */
import {
  copyNeutral, evidence as buildEvidence, neutralText,
  type Context, type Evidence, type EvidenceState, type NonPredictionKind,
} from "./evidence.js";
import {
  DEFAULT_FRESHNESS_POLICY, parseFreshnessPolicy, withFreshness,
  type FreshEvidence, type Freshness, type FreshnessPolicy,
} from "./freshness.js";

/** Bark's own read, or a named provider (never ground truth, S-11). */
export type ReadingOrigin = "bark-read" | "provider";

/** One source's evidence for the field, on a declared measurement basis. */
export interface SourceReading<T> {
  readonly origin: ReadingOrigin;
  /**
   * What the reading measures: population, size, denominator and scope, in words
   * (say "top 20 token accounts, share of mint supply"). Readings agree or
   * disagree only with readings on the same basis.
   */
  readonly basis: string;
  readonly evidence: Evidence<T>;
}

/** Produced only by this reducer; a source never reports it. */
export type ReconcileReason = "sources-disagree";

interface BasisReadings<T> {
  readonly basis: string;
  /** Fact, interpretation and risk stay distinct: one basis holds one kind. */
  readonly kind: NonPredictionKind;
  /** Every reading on this basis, observed or not, in input order (no precedence). */
  readonly readings: readonly SourceReading<T>[];
}

export type ReconciledBasis<T> = BasisReadings<T> & (
  | {
      readonly state: "observed";
      /** Bark's own read when it observed one, otherwise the value every observed reading reported. */
      readonly value: T;
      readonly reason: null;
      /** Every observed reading equal to `value`: Bark's reads plus every provider that agrees. */
      readonly sources: readonly SourceReading<T>[];
      /** Observed readings that differ from Bark's read (S-7). Empty when no Bark read was observed. */
      readonly disagreements: readonly SourceReading<T>[];
    }
  | {
      readonly state: "unknown";
      readonly value: null;
      readonly reason: ReconcileReason;
      readonly sources: readonly [];
      /** Every observed reading, each value with its source and time (S-8). */
      readonly disagreements: readonly SourceReading<T>[];
    }
  | {
      readonly state: Exclude<EvidenceState, "observed">;
      readonly value: null;
      readonly reason: null;
      readonly sources: readonly [];
      readonly disagreements: readonly [];
    }
);

export interface ReconciledField<T> {
  /** One result per distinct basis, in order of first appearance. Never merged (S-9). */
  readonly bases: readonly ReconciledBasis<T>[];
}

const KINDS: readonly unknown[] = ["fact", "interpretation", "risk"];

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Exact equality of data that `copyNeutral` admits. Record key order is not data. */
function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a !== typeof b) return false;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, i) => sameValue(item, b[i]));
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length &&
    keys.every(key => Object.hasOwn(right, key) && sameValue(left[key], right[key]));
}

/**
 * `0` and `-0` are the same number, and `sameValue` says so. Writing both as `0` keeps
 * input order out of the summary. Null, `0n` and text are left as they are.
 */
function unsignedZero(value: unknown): unknown {
  if (value === 0) return 0;
  if (Array.isArray(value)) return value.map(unsignedZero);
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, unsignedZero(item)]));
}

/**
 * Check the provenance of a copied entry, with the rules that `evidence()` applies when
 * it builds one. Null means not established. An absent field is malformed, never null.
 */
function checkProvenance(name: string, entry: Readonly<Record<string, unknown>>): void {
  const { source, method, coverage, confidence } = entry;
  if (source !== null && typeof source !== "string") throw new TypeError(name + " evidence source must be text or null");
  if (typeof method !== "string") throw new TypeError(name + " evidence method must be text");
  if (!isRecord(coverage)) throw new TypeError(name + " evidence coverage must be an object");
  if (confidence !== null && !isRecord(confidence)) throw new TypeError(name + " evidence confidence must be an object or null");
  try {
    buildEvidence("fact", method, { state: "unknown" }, entry as unknown as Context);
  } catch (error) {
    // Fixed text that names the broken rule, never the rejected value.
    throw new TypeError(name + " evidence: " + (error as Error).message);
  }
}

/**
 * Copy one reading, then check the copy. Every caller field is read once, at any depth.
 * A getter that answers differently the next time cannot change what was checked.
 */
function checkReading<T>(reading: unknown, index: number): SourceReading<T> {
  const name = "reading " + index;
  if (!isRecord(reading)) throw new TypeError(name + " must be an object");
  const { origin, basis, evidence: supplied } = reading;
  if (origin !== "bark-read" && origin !== "provider") throw new TypeError(name + " origin must be bark-read or provider");
  if (typeof basis !== "string" || !neutralText(basis)) throw new TypeError(name + " basis must be neutral non-empty text");
  if (!isRecord(supplied)) throw new TypeError(name + " evidence must be an object");
  // The spread below would disguise a class instance as plain data.
  const prototype: unknown = Object.getPrototypeOf(supplied);
  if (prototype !== Object.prototype && prototype !== null) throw new TypeError(name + " evidence must be plain data");
  const evidence: Readonly<Record<string, unknown>> = { ...supplied };
  const { kind, state, value } = evidence;
  if (kind === "prediction") throw new TypeError(name + " is a prediction; predictions are not reconciled");
  if (!KINDS.includes(kind)) throw new TypeError(name + " evidence kind must be fact, interpretation or risk");
  if (state === "observed") {
    // `evidence()` maps a null observation to unknown; an observed null here is malformed.
    if (value === null || value === undefined) throw new TypeError(name + " is observed without a value");
  } else if (state === "unknown" || state === "unavailable") {
    // A missing value cannot masquerade as an observation.
    if (value !== null) throw new TypeError(name + " is " + state + " but carries a value");
  } else {
    throw new TypeError(name + " evidence state must be observed, unknown or unavailable");
  }
  // Plain data only, screened; later caller mutation cannot reach the result.
  const copy = copyNeutral({ origin, basis, evidence });
  checkProvenance(name, copy.evidence);
  return unsignedZero(copy) as SourceReading<T>;
}

function reduceBasis<T>(basis: string, kind: NonPredictionKind, readings: readonly SourceReading<T>[]): ReconciledBasis<T> {
  const common = { basis, kind, readings };
  const observed = readings.filter(reading => reading.evidence.state === "observed");
  const bark = observed.filter(reading => reading.origin === "bark-read");
  // Bark's read sets the summary (S-7); without one, every observed reading must agree (S-8).
  const deciding = bark.length > 0 ? bark : observed;
  const first = deciding[0];
  if (first === undefined) {
    // A check that ran without an answer outranks one that could not run.
    const state = readings.some(reading => reading.evidence.state === "unknown") ? "unknown" : "unavailable";
    return { ...common, state, value: null, reason: null, sources: [], disagreements: [] };
  }
  const value = first.evidence.value as T;
  if (deciding.some(reading => !sameValue(reading.evidence.value, value))) {
    return { ...common, state: "unknown", value: null, reason: "sources-disagree", sources: [], disagreements: observed };
  }
  return {
    ...common, state: "observed", value, reason: null,
    sources: observed.filter(reading => sameValue(reading.evidence.value, value)),
    disagreements: observed.filter(reading => !sameValue(reading.evidence.value, value)),
  };
}

/**
 * Reduce every reading of one field. Throws on an empty or malformed list, on a
 * prediction, and on a basis whose readings mix evidence kinds.
 */
export function reconcileField<T>(readings: readonly SourceReading<T>[]): ReconciledField<T> {
  if (!Array.isArray(readings)) throw new TypeError("Readings must be an array");
  if (readings.length === 0) throw new RangeError("A field needs at least one reading to reconcile");
  // A Map iterates in insertion order: bases keep the order of their first reading.
  const groups = new Map<string, { kind: NonPredictionKind; readings: SourceReading<T>[] }>();
  // The length is read once too, so a list that shrinks meanwhile is refused as sparse.
  for (let i = 0, count = readings.length; i < count; i++) {
    if (!Object.hasOwn(readings, i)) throw new TypeError("Readings must be a dense array");
    const reading = checkReading<T>(readings[i], i);
    const kind = reading.evidence.kind as NonPredictionKind;
    const group = groups.get(reading.basis);
    if (group === undefined) groups.set(reading.basis, { kind, readings: [reading] });
    else if (group.kind !== kind) throw new TypeError("reading " + i + " mixes evidence kinds on one basis");
    else group.readings.push(reading);
  }
  const bases: ReconciledBasis<T>[] = [];
  for (const [basis, group] of groups) bases.push(reduceBasis(basis, group.kind, group.readings));
  return copyNeutral({ bases });
}

/** A reading that carries its age at the summary's read time, as `evidence.freshness`. */
export interface ConsensusReading<T> extends SourceReading<T> {
  readonly evidence: FreshEvidence<T>;
}

/** One value that conflicts, with every reading that reported it. */
export interface ConflictingValue<T> {
  readonly value: T;
  readonly readings: readonly ConsensusReading<T>[];
}

/**
 * One basis of a field. Every reading is in exactly one place: `agreeing`, `conflicts`
 * or `missing`.
 *
 * - `agreed`: no observed reading differs from `value`. A lone reading agrees with itself,
 *   so count the sources in `agreeing` before calling a value corroborated.
 * - `bark-read-disputed`: `value` is Bark's own read (S-7), and a provider reports another.
 * - `sources-disagree`: there is no value; `conflicts` holds every observed reading (S-8).
 * - `not-observed`: there is no value, and `missing` holds every reading.
 */
export type ConsensusBasis<T> = {
  readonly basis: string;
  readonly kind: NonPredictionKind;
  /** Readings without a value, each still marked unknown or unavailable. */
  readonly missing: readonly ConsensusReading<T>[];
} & (
  | {
      readonly outcome: "agreed" | "bark-read-disputed";
      readonly state: "observed";
      readonly value: T;
      /** Fresh if any agreeing reading is fresh, stale if all are stale, otherwise unknown. */
      readonly valueFreshness: Freshness["state"];
      readonly agreeing: readonly ConsensusReading<T>[];
      /** Empty when agreed. */
      readonly conflicts: readonly ConflictingValue<T>[];
    }
  | {
      readonly outcome: "sources-disagree" | "not-observed";
      readonly state: Exclude<EvidenceState, "observed">;
      readonly value: null;
      readonly valueFreshness: null;
      readonly agreeing: readonly [];
      /** Empty when nothing was observed. */
      readonly conflicts: readonly ConflictingValue<T>[];
    }
);

export interface ConsensusSummary<T> {
  /** Unix seconds on the caller's clock, or null when the caller has none. */
  readonly asOf: number | null;
  /** One result per basis, in the order of the field. Never merged (S-9). */
  readonly bases: readonly ConsensusBasis<T>[];
}

function summarizeBasis<T>(reduced: ReconciledBasis<T>, asOf: number | null, policy: FreshnessPolicy): ConsensusBasis<T> {
  const aged = (reading: SourceReading<T>): ConsensusReading<T> =>
    ({ ...reading, evidence: withFreshness(reading.evidence, asOf, policy) });
  const conflicts: { value: T; readings: ConsensusReading<T>[] }[] = [];
  for (const reading of reduced.disagreements) {
    const value = reading.evidence.value as T;
    const known = conflicts.find(conflict => sameValue(conflict.value, value));
    if (known === undefined) conflicts.push({ value, readings: [aged(reading)] });
    else known.readings.push(aged(reading));
  }
  const common = {
    basis: reduced.basis, kind: reduced.kind, conflicts,
    missing: reduced.readings.filter(reading => reading.evidence.state !== "observed").map(aged),
  };
  if (reduced.state !== "observed") {
    const outcome = reduced.reason ?? "not-observed";
    return { ...common, outcome, state: reduced.state, value: null, valueFreshness: null, agreeing: [] };
  }
  const agreeing = reduced.sources.map(aged);
  const ages = agreeing.map(reading => reading.evidence.freshness.state);
  return {
    ...common, outcome: conflicts.length === 0 ? "agreed" : "bark-read-disputed", state: "observed", value: reduced.value,
    valueFreshness: ages.includes("fresh") ? "fresh" : ages.includes("unknown") ? "unknown" : "stale", agreeing,
  };
}

/**
 * Explain one reconciled field: what its sources agree on, or who reported what.
 *
 * The readings are the evidence, so they are reduced again here. The other parts of
 * `field` are not used, so an edited value or an emptied list has no effect. Limits come
 * from `policy`, by evidence method. Without a limit or a read time, the age state is
 * unknown, never fresh. The same holds for a missing or future observation time. A stale
 * reading still counts. A fresh one never outvotes it (no pick by time).
 *
 * Throws on a field without readings, on a malformed reading, policy or read time.
 */
export function consensusSummary<T>(
  field: ReconciledField<T>, asOf: number | null, policy: FreshnessPolicy = DEFAULT_FRESHNESS_POLICY,
): ConsensusSummary<T> {
  const limits = parseFreshnessPolicy(policy);
  // The spreads turn a hole into an undefined reading, which is then refused.
  const { bases } = reconcileField([...field.bases].flatMap(basis => [...basis.readings]));
  return copyNeutral({ asOf, bases: bases.map(basis => summarizeBasis(basis, asOf, limits)) });
}
