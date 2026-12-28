import { array, choices, decimal, literal, nullable, num, obj, ref, str, union, nil, type WireRoute, type WireSchema } from "../../wire-schema.js";
import { r2Envelope, r2EnvelopeSchema, r2ModeQuery, unavailable, unavailableSchema, pending, pendingSchema,
  type R2Mode, type R2State } from "./common.js";

/** TODO(Q14): host flags cover only the synthetic read capability, never delivery or public distribution. */
export interface R2Flags {
  readonly watchlistAlerts?: boolean;
  readonly embed?: boolean;
}
export const R2_DEFAULT_FLAGS = Object.freeze({ watchlistAlerts: false, embed: false });

/** Research observations keep their source fields separate from presentation state. */
export interface ConditionalEvidence<T> {
  readonly state: "observed" | "unknown" | "unavailable";
  readonly value: T | null;
  readonly source: string | null;
  readonly observedAt: string | null;
  readonly confidence: null | { readonly basis: "source-reported"; readonly score: number }
    | { readonly basis: "heuristic"; readonly level: "low" | "medium" | "high" };
  readonly coverage: { readonly examined: string | null; readonly total: string | null };
  readonly method: string;
  readonly kind: "fact";
  readonly modelCard: null;
}
/** Sources report Unix seconds, often with milliseconds as a fraction; the wire carries whole seconds.
 * The sign is checked after flooring, so a time just before the epoch becomes -1 and is refused.
 * Truncation would turn it into an observation at 0. Rounding could claim a time later than the source did.
 * Returns null for anything that is not a usable time, including values past the safe-integer range. */
function wholeSeconds(observedAt: unknown): number | null {
  if (typeof observedAt !== "number") return null;
  const seconds = Math.floor(observedAt);
  return Number.isSafeInteger(seconds) && seconds >= 0 ? seconds : null;
}
export function conditionalEvidence<T, U>(source: (Omit<ConditionalEvidence<T>, "kind" | "modelCard" | "observedAt" | "coverage"> & { readonly kind: string; readonly observedAt: number | null; readonly coverage: { readonly examined: number | null; readonly total: number | null } }) | undefined, method: string,
  select: (value: T) => U): ConditionalEvidence<U> {
  const observedAt = wholeSeconds(source?.observedAt);
  if (source?.state !== "observed" || source.kind !== "fact" || source.value === null || typeof source.source !== "string" || !source.source.trim() ||
      observedAt === null) {
    return { state: source === undefined || source.state === "unknown" ? "unknown" : "unavailable", value: null,
      source: null, observedAt: null, confidence: null, coverage: { examined: null, total: null }, method, kind: "fact", modelCard: null };
  }
  const { examined, total } = source.coverage;
  const count = (n: number | null) => n === null || Number.isSafeInteger(n) && n >= 0;
  if (!count(examined) || !count(total) || examined !== null && total !== null && examined > total)
    throw new TypeError("invalid observation coverage");
  const confidence = source.confidence === null ? null : source.confidence.basis === "source-reported"
    ? { basis: source.confidence.basis, score: source.confidence.score }
    : { basis: source.confidence.basis, level: source.confidence.level };
  if (confidence?.basis === "source-reported" && (!Number.isFinite(confidence.score) || confidence.score < 0 || confidence.score > 1))
    throw new TypeError("invalid observation confidence");
  if (confidence?.basis === "heuristic" && !["low", "medium", "high"].includes(confidence.level))
    throw new TypeError("invalid observation confidence");
  return { state: "observed", value: select(source.value), source: source.source, observedAt: BigInt(observedAt).toString(),
    confidence, coverage: { examined: examined === null ? null : BigInt(examined).toString(), total: total === null ? null : BigInt(total).toString() }, method: source.method, kind: "fact", modelCard: null };
}

export interface WatchedProject {
  readonly projectId: string;
  readonly name: ConditionalEvidence<string>;
  readonly address: ConditionalEvidence<{ readonly chain: string; readonly address: string }>;
  readonly listingStatus: ConditionalEvidence<"listed" | "pending" | "refused" | "delisted">;
}
export interface WatchedList {
  readonly id: string;
  readonly projects: readonly WatchedProject[];
  readonly coverage: "partial" | "observed";
}
export function buildWatchlist(mode: R2Mode, state: R2State, lists: readonly WatchedList[] | null,
  coverage: "partial" | "observed" | "unknown") {
  // TODO(frontier: F14): approved alert scope, privacy, collection and notification transport.
  return r2Envelope("R2-04", mode, state, {
    lists, coverage, alertRules: unavailable("alert rules are not configured"),
    dryRun: unavailable("no stored dry-run results"), delivery: pending("F14"),
    disclosure: "Watching does not place orders. Rule matched is not notification delivered.",
  });
}

function conditionalEvidenceSchema(value: WireSchema): WireSchema {
  const metadata = { kind: literal("fact"), source: nullable(str), observedAt: nullable(decimal),
    confidence: nullable(ref("ResearchConfidence")), coverage: obj({ examined: nullable(decimal), total: nullable(decimal) }),
    method: str, modelCard: nil };
  return union(obj({ ...metadata, state: literal("observed"), value }),
    obj({ ...metadata, state: choices("unknown", "unavailable"), value: nil, confidence: nil }));
}
const watchedProjectSchema = obj({ projectId: str, name: conditionalEvidenceSchema(str),
  address: conditionalEvidenceSchema(obj({ chain: str, address: str })),
  listingStatus: conditionalEvidenceSchema(choices("listed", "pending", "refused", "delisted")) });
const watchedListSchema = obj({ id: str, projects: array(watchedProjectSchema), coverage: choices("observed", "partial") });
const watchlistSchema = r2EnvelopeSchema("R2-04", obj({
  lists: nullable(array(watchedListSchema)), coverage: choices("observed", "partial", "unknown"),
  alertRules: unavailableSchema, dryRun: unavailableSchema, delivery: pendingSchema("F14"), disclosure: str,
}));

/** Minimal chart observations with no inferred amounts, markers or schedule values. */
export interface EmbedPoint {
  readonly time: string;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
}
export interface EmbedChart {
  readonly interval: "1m" | "5m" | "15m" | "1h" | "4h" | "1d";
  readonly candles: readonly EmbedPoint[];
}
export interface EmbedData {
  readonly identity: ConditionalEvidence<{ readonly chain: string; readonly address: string }>;
  readonly chart: ConditionalEvidence<EmbedChart>;
  readonly chartCoverage: "partial" | "unknown";
}
export function buildEmbed(state: R2State, authorized: boolean, observations: EmbedData | null) {
  // TODO(frontier: F14): no deployed public frame or signature/partner policy until reviewed.
  return r2Envelope("R2-11", "demo", authorized ? state : "blocked", {
    distribution: pending("F14"), publicRelease: "not-approved" as const,
    observations: authorized ? observations : null,
    disclosure: "Synthetic chart observations may be incomplete; no account or trading actions.",
  });
}

const embedSchema = r2EnvelopeSchema("R2-11", obj({
  distribution: pendingSchema("F14"), publicRelease: literal("not-approved"),
  observations: nullable(obj({ identity: conditionalEvidenceSchema(obj({ chain: str, address: str })),
    chart: conditionalEvidenceSchema(obj({ interval: choices("1m", "5m", "15m", "1h", "4h", "1d"),
      candles: array(obj({ time: decimal, open: num, high: num, low: num, close: num })) })),
    chartCoverage: choices("partial", "unknown") })), disclosure: str,
}), literal("demo"));
export const conditionalSchemas = { R2Watchlist: watchlistSchema, R2Embed: embedSchema };
export const conditionalWire: Record<string, WireRoute> = {
  "/v1/views/r2/watchlist": { query: r2ModeQuery, response: ref("R2Watchlist") },
  "/v1/views/r2/embed/:projectId": { query: { mode: { schema: literal("demo"), required: true } }, response: ref("R2Embed") },
};
