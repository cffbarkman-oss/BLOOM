import { modelCardFor, type ModelCard } from "./modelcard.js";
import type { AstraSolDisclosure } from "./astrasol.js";

/** Unix seconds throughout this package. Null metadata means not established. */
export type EvidenceKind = "fact" | "interpretation" | "risk" | "prediction";
export type EvidenceState = "unknown" | "unavailable" | "observed";
export type Input<T> =
  | { readonly state: "unknown" | "unavailable" }
  | { readonly state: "observed"; readonly value: T };
export interface Coverage {
  readonly examined: number | null;
  readonly total: number | null;
}

/** Confidence describes a claim or heuristic, never an event probability. */
export type Confidence =
  | { readonly basis: "source-reported"; readonly score: number }
  | { readonly basis: "heuristic"; readonly level: "low" | "medium" | "high" };

export interface Provenance {
  readonly source: string | null;
  readonly observedAt: number | null;
  readonly method: string;
  readonly coverage: Coverage;
  readonly confidence: Confidence | null;
}

type Missing = { readonly state: "unknown" | "unavailable"; readonly value: null };
type Present<T> = { readonly state: "observed"; readonly value: T };
export type NonPredictionKind = Exclude<EvidenceKind, "prediction">;

/** A missing value cannot masquerade as an observation; prediction metadata is mandatory. */
export type Evidence<T> = Readonly<Provenance> & { readonly modelCard: ModelCard | null; readonly astrasol?: AstraSolDisclosure } & (
  | ({ readonly kind: NonPredictionKind } & (Missing | Present<T>))
  | ({ readonly kind: "prediction" } & (Missing | (Present<T> & {
      readonly horizonSeconds: number;
      readonly calibrationReference: string;
    })))
);

export const UNKNOWN_COVERAGE: Coverage = Object.freeze({ examined: null, total: null });
export const UNKNOWN_PROVENANCE: Omit<Provenance, "method"> = Object.freeze({
  source: null, observedAt: null, coverage: UNKNOWN_COVERAGE, confidence: null,
});

/** A lexical backstop, not a semantic classifier. Never echo rejected input.
 * It screens wording that Bark or a source authors. Identifiers are not wording:
 * see `passes` below. */
const FORBIDDEN = /safe|clean|trusted|scam/i;
/** Draws nothing: zero-width characters, soft hyphen, variation selectors, blank
 * fillers. Emoji and Persian need some of them, so they are dropped only while
 * matching. The text itself stays as supplied. A caller's own format check, such
 * as a market address, still sees every character. */
const INVISIBLE = /[\p{Default_Ignorable_Code_Point}\u2800]/gu;
/** Breaks or reorders the text around it: C0 and C1 controls, line and paragraph
 * separators, bidirectional controls. No wording needs one, so none is admitted. */
const DISRUPTIVE = /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u;
export function neutralText(text: string): boolean {
  const seen = text.normalize("NFKC").replace(INVISIBLE, "");
  return seen.trim().length > 0 && !FORBIDDEN.test(seen) && !DISRUPTIVE.test(text);
}

/** Base58 account addresses (32 to 44 characters) and transaction signatures
 * (64 to 88). The alphabet spells the listed terms by chance (about one address
 * in nine thousand) and an address can be ground to spell one on purpose, so the
 * letters inside such a run say nothing. */
const CHAIN_REFERENCE = /^(?:[1-9A-HJ-NP-Za-km-z]{32,44}|[1-9A-HJ-NP-Za-km-z]{64,88})$/;
/** Fields that carry an identifier chosen outside Bark (mint, wallet or token
 * account, pool, program, project). An array under one of them is a list of such
 * identifiers. Any other field is wording. */
const IDENTIFIER_FIELD = /^(?:address|owner|mint|wallet|wallets|funders|creatorAddress|candidateMint|projectId|poolId|programId|snapshotReference)$/;
/** Identifier format: one unbroken ASCII token. No spaces, controls or markup. */
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
/** A value that is nothing but a listed term is a word, not an identifier. */
const BARE_TERM = /^(?:safe|clean|trusted|scam)$/i;

/** Identifiers are validated by format and passed through unchanged; the listed
 * terms are never matched inside them. Everything else is wording and keeps the
 * full screen, so this only ever admits more than `neutralText` does. */
function passes(text: string, identifier: boolean): boolean {
  return CHAIN_REFERENCE.test(text) || (identifier && IDENTIFIER.test(text) && !BARE_TERM.test(text)) || neutralText(text);
}

/** Copy plain data only, rejecting listed terms in wording and preventing mutation leaks. */
export function copyNeutral<T>(value: T): T {
  if (typeof value === "string") {
    if (!passes(value, false)) throw new TypeError("Text omitted by evidence policy");
    return value;
  }
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "bigint" || typeof value === "boolean" || value === null) return value;
  if (Array.isArray(value)) {
    // A missing array element is not a supplied null observation.
    const items = [];
    for (let i = 0; i < value.length; i++) {
      if (!Object.hasOwn(value, i)) throw new TypeError("Evidence requires dense arrays");
      items.push(copyNeutral(value[i]));
    }
    return Object.freeze(items) as T;
  }
  if (typeof value === "object" && value !== null &&
      (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
    return Object.freeze(Object.fromEntries(Object.entries(value).map(([key, item]) => {
      // A record keyed by account address is keyed by an identifier, not by wording.
      if (!passes(key, false)) throw new TypeError("Field omitted by evidence policy");
      return [key, IDENTIFIER_FIELD.test(key) ? copyIdentifier(item) : copyNeutral(item)];
    }))) as T;
  }
  throw new TypeError("Evidence requires finite plain data");
}

/** The value of an identifier field: one identifier, or a dense list of them.
 * Only strings take the field's meaning; a nested record names its own fields. */
function copyIdentifier(value: unknown): unknown {
  if (typeof value === "string") {
    if (!passes(value, true)) throw new TypeError("Text omitted by evidence policy");
    return value;
  }
  if (!Array.isArray(value)) return copyNeutral(value);
  return Object.freeze(Array.from(value, (item: unknown, i) => {
    if (!Object.hasOwn(value, i)) throw new TypeError("Evidence requires dense arrays");
    return typeof item === "string" ? copyIdentifier(item) : copyNeutral(item);
  }));
}

export function coverage(examined: number | null, total: number | null): Coverage {
  for (const count of [examined, total]) {
    if (count !== null && (!Number.isSafeInteger(count) || count < 0)) throw new RangeError("Invalid coverage count");
  }
  if (examined !== null && total !== null && examined > total) throw new RangeError("Examined exceeds total");
  return Object.freeze({ examined, total });
}

/** True only when a known, non-empty population was examined in full.
 * Zero of zero is a valid count pair, but an empty check is never a full check. */
export function isComplete(value: Coverage): boolean {
  return value.examined !== null && value.total !== null && value.total > 0 && value.examined === value.total;
}

export type Context = Omit<Provenance, "method">;
function metadata(method: string, context: Context): Provenance {
  const confidence = context.confidence;
  if (confidence !== null) {
    if (confidence.basis === "source-reported") {
      if (!Number.isFinite(confidence.score) || confidence.score < 0 || confidence.score > 1)
        throw new RangeError("Invalid source confidence");
    } else if (confidence.basis !== "heuristic" ||
      (confidence.level !== "low" && confidence.level !== "medium" && confidence.level !== "high")) {
      throw new TypeError("Invalid confidence basis or level");
    }
  }
  if (context.observedAt !== null &&
      (!Number.isFinite(context.observedAt) || context.observedAt < 0)) throw new RangeError("Invalid observation time");
  return {
    source: context.source !== null && neutralText(context.source) ? context.source : null,
    observedAt: context.observedAt,
    method: neutralText(method) ? method : "method not disclosed",
    coverage: coverage(context.coverage.examined, context.coverage.total),
    confidence: confidence === null ? null : copyNeutral(confidence),
  };
}

/** All current adapters emit observations only; no calibrated prediction producer exists. */
export function evidence<T>(
  kind: NonPredictionKind, method: string, input: Input<T>, context: Context = UNKNOWN_PROVENANCE,
): Evidence<T> {
  const base = { ...metadata(method, context), modelCard: modelCardFor(method) };
  if (input.state !== "observed") {
    return Object.freeze({ ...base, kind, state: input.state, value: null, confidence: null });
  }
  try {
    if (input.value === null || input.value === undefined) {
      return Object.freeze({ ...base, kind, state: "unknown", value: null, confidence: null });
    }
    return Object.freeze({ ...base, kind, state: "observed", value: copyNeutral(input.value) });
  } catch {
    return Object.freeze({ ...base, kind, state: "unavailable", value: null, confidence: null });
  }
}

export function mapInput<A, B>(input: Input<A>, project: (value: A) => B | null): Input<B> {
  if (input.state !== "observed") return { state: input.state };
  const value = project(input.value);
  return value === null ? { state: "unknown" } : { state: "observed", value };
}
