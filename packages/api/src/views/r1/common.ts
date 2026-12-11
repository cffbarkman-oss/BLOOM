import type { LaunchpadEvidence, LaunchpadMode } from "../../launchpad.js";
import { launchpadEvidence, mode as modeSchema } from "../../wire-launchpad.js";
import { array, choices, literal, nullable, obj, str, type WireSchema } from "../../wire-schema.js";

/** Screen states are presentation facts, not authorization. Freshness remains orthogonal. */
export const R1_STATES = ["loading", "empty", "partial", "stale", "blocked", "error", "frontier-pending", "observed"] as const;
export type R1State = typeof R1_STATES[number];
export type R1Screen = "R1-01" | "R1-02" | "R1-03" | "R1-04" | "R1-05" | "R1-06" | "R1-07" | "R1-08" | "R1-09" | "R1-10";
export type Pending<F extends string> = { readonly status: "frontier-pending"; readonly item: F };
export const pending = <F extends string>(item: F): Pending<F> => ({ status: "frontier-pending", item });
export type Unavailable = { readonly status: "unavailable"; readonly reason: string };
/** Callers provide only fixed, reviewed explanations, never transport/exception text. */
export const unavailable = (reason: string): Unavailable => ({ status: "unavailable", reason });
export const pendingSchema = (item: string): WireSchema => obj({ status: literal("frontier-pending"), item: literal(item) });
export const unavailableSchema = obj({ status: literal("unavailable"), reason: str });

/** Shape of selected evidence from existing launchpad readers, without an account identifier. */
export interface R1Source<T> {
  readonly synthetic?: true;
  readonly evidence: LaunchpadEvidence<T>;
}

export interface R1Envelope<S extends R1Screen, D> {
  readonly screen: S;
  readonly mode: LaunchpadMode;
  readonly synthetic?: true;
  readonly state: R1State;
  readonly freshness: "not-established" | "stale";
  readonly action: "blocked";
  readonly data: D | null;
}

/** No freshness rules have been qualified. Never use the composition time as an observation time. */
export function r1Envelope<S extends R1Screen, D>(
  screen: S, mode: LaunchpadMode, state: R1State, data: D | null, synthetic?: true,
): R1Envelope<S, D> {
  return { screen, mode, ...(synthetic === true ? { synthetic } : {}), state,
    freshness: state === "stale" ? "stale" : "not-established", action: "blocked", data };
}

export function r1EnvelopeSchema(screen: R1Screen, data: WireSchema, requireData = false): WireSchema {
  return obj({ screen: literal(screen), mode: modeSchema, synthetic: literal(true),
    state: choices(...R1_STATES), freshness: choices("not-established", "stale"),
    action: literal("blocked"), data: requireData ? data : nullable(data) });
}

export const disclosureRegions = Object.freeze(["identity", "warnings", "authority", "fees"] as const);
export const disclosureRegionsSchema = array(choices(...disclosureRegions));

export function r1SourceSchema(value: WireSchema): WireSchema {
  return obj({ synthetic: literal(true), evidence: launchpadEvidence(value) }, ["synthetic"]);
}

export function unknownEvidence<T>(): LaunchpadEvidence<T> {
  return { state: "unknown", value: null, source: null, observedAt: null, coverage: "unknown" };
}
export function unknownSource<T>(): R1Source<T> {
  return { evidence: unknownEvidence() };
}

/** Project evidence records use UTC ISO-8601, with optional millisecond precision.
 * Check calendar validity without rounding, coercion or rewriting the original source time.
 */
function isObservationTime(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const parts = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/.exec(value);
  if (!parts) return false;
  const date = new Date(value);
  return Number.isFinite(date.valueOf()) && date.toISOString() === `${parts[1]}.${(parts[2] ?? "").padEnd(3, "0")}Z`;
}
export function unavailableEvidence<T>(source: LaunchpadEvidence<unknown>): LaunchpadEvidence<T> {
  return { state: "unavailable", value: null,
    source: typeof source.source === "string" && source.source.trim() !== "" ? source.source : null,
    observedAt: isObservationTime(source.observedAt) ? source.observedAt : null, coverage: "unknown" };
}

/** Construct only documented wire fields. Preserve valid original source, time and coverage. */
export function mapEvidence<T, U>(source: LaunchpadEvidence<T>, map: (value: T) => U): LaunchpadEvidence<U> {
  switch (source.state) {
    case "unknown":
      return unknownEvidence();
    case "unavailable":
      return unavailableEvidence(source);
    case "observed":
      if (!isObservationTime(source.observedAt) || typeof source.source !== "string" || source.source.trim() === "" ||
          !["observed", "partial", "truncated", "unknown"].includes(source.coverage)) return unavailableEvidence(source);
      return { state: "observed", value: map(source.value), source: source.source, observedAt: source.observedAt, coverage: source.coverage };
    default:
      throw new Error("unsupported evidence state");
  }
}

export function mapSource<T, U>(source: R1Source<T> | null | undefined, map: (value: T) => U): R1Source<U> {
  return source == null ? unknownSource<U>() : {
    ...(source.synthetic === true ? { synthetic: true as const } : {}),
    evidence: mapEvidence(source.evidence, map),
  };
}

/** Empty means a returned observed collection, never a missing observation. */
export function sourceState<T>(source: R1Source<T>, empty?: (value: T) => boolean,
  partial?: (value: T) => boolean): R1State {
  const evidence = source.evidence;
  if (evidence.state !== "observed") return "partial";
  if (evidence.coverage === "partial" || evidence.coverage === "truncated") return "partial";
  if (empty?.(evidence.value)) return "empty";
  if (evidence.coverage !== "observed" || partial?.(evidence.value)) return "partial";
  return "observed";
}

/** Preserve observations of known labels; unsupported observed labels are unavailable, not new authority. */
export function knownLabel<const L extends string>(source: LaunchpadEvidence<string>, allowed: readonly L[]): LaunchpadEvidence<L> {
  if (source.state === "observed" && !(allowed as readonly string[]).includes(source.value)) {
    return unavailableEvidence(source);
  }
  return mapEvidence(source, value => value as L);
}
