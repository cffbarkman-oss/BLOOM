import { requireReconCompliance } from "@bark/compliance";

/** Trusted local fixture references only. A synthetic observation never proves
 * actual launch, holder, identity or moderation facts. */
export interface CreatorRankingEvidence {
  readonly synthetic: true;
  readonly observed: true;
  readonly source: string;
  readonly id: string;
  readonly observedAtMs: number;
}
export interface CreatorHolderObservation {
  readonly synthetic: true;
  readonly observed: true;
  readonly status: "observed";
  readonly coverage: "complete" | "partial" | "truncated";
  readonly method: "distinct-nonzero-token-owners";
  readonly count: number;
  readonly evidence: CreatorRankingEvidence;
}
export interface CreatorRankingMissingObservation {
  readonly synthetic: true;
  readonly status: "unknown" | "unavailable";
}
export interface CreatorRankingModerationObservation {
  readonly synthetic: true;
  readonly observed: true;
  readonly status: "observed";
  /** Observed status at the snapshot boundary, not an endorsement or finding
   * that a creator/project is safe. A report alone is not a restriction. */
  readonly value: "no-active-restriction" | "active-restriction";
  readonly evidence: CreatorRankingEvidence;
}
export interface CreatorRankingProject {
  readonly synthetic: true;
  readonly observed: true;
  /** All facts in this row must be authorized public by the trusted host.
   * Neither a private draft nor a wallet association supplies visibility. */
  readonly visibility: "public";
  readonly projectId: string;
  /** Host-issued public identity, not a creator principal or wallet address. */
  readonly creatorPublicId: string;
  /** Canonical chain + token identity to reject duplicate project aliases. */
  readonly canonicalTokenId: string;
  readonly launchedAtMs: number;
  readonly launchEvidence: CreatorRankingEvidence;
  readonly holdersStart: CreatorHolderObservation | CreatorRankingMissingObservation;
  readonly holdersEnd: CreatorHolderObservation | CreatorRankingMissingObservation;
  readonly moderation: CreatorRankingModerationObservation | CreatorRankingMissingObservation;
}
export interface CreatorRankingSnapshot {
  readonly synthetic: true;
  readonly observed: true;
  /** Complete refers only to this host-observed public launched-project
   * cohort, including restricted public rows, not all projects on a chain. */
  readonly coverage: "complete" | "partial" | "unknown";
  readonly startsAtMs: number;
  readonly endsAtMs: number;
  readonly projects: readonly CreatorRankingProject[];
}
export type CreatorRankingSource = () => CreatorRankingSnapshot | null;

export interface CreatorRankingRow {
  readonly synthetic: true;
  readonly observed: true;
  readonly rank: number;
  readonly creatorPublicId: string;
  /** Observed public launched projects in the declared cohort through its end. */
  readonly projectsLaunched: number;
  /** Sum of per-project owner-count changes, not unique people across projects. */
  readonly holderGrowth: number;
  readonly moderationStatus: "no-active-restriction";
}
export interface CreatorRankingResult {
  /** Lane labels only; unavailable is not an observed empty cohort. */
  readonly synthetic: true;
  readonly observed: true;
  readonly status: "ranked" | "unavailable";
  readonly startsAtMs: number | null;
  readonly endsAtMs: number | null;
  readonly rows: readonly CreatorRankingRow[];
}

export interface CreatorRankingOptions {
  /** Off unless exactly true. It never changes the scoring rule: it only lets
   * an oversized cohort or a missing holder count give a labelled partial
   * result, where the default gives none. */
  readonly partial?: boolean;
}
/** One creator in a partial result. Synthetic and observed are lane labels; the
 * row's own state is its status:
 * - ranked: the same rank that complete counts would give;
 * - provisional: missing data can still move this rank;
 * - unknown: a holder count is missing, so there is no growth and no rank. */
export type CreatorRankingPartialRow = {
  readonly synthetic: true;
  readonly observed: true;
  readonly creatorPublicId: string;
  /** Launches read for this creator. More can exist if the input was truncated. */
  readonly projectsLaunched: number;
  /** Unknown if the input was truncated: an unread launch can be restricted. */
  readonly moderationStatus: "no-active-restriction" | "unknown";
} & ({
  readonly status: "ranked" | "provisional";
  readonly rank: number;
  /** Change over the launches read. */
  readonly holderGrowth: number;
} | {
  readonly status: "unknown";
  readonly rank: null;
  readonly holderGrowth: null;
});
export interface CreatorRankingPartialResult {
  readonly synthetic: true;
  readonly observed: true;
  readonly status: "partial";
  readonly startsAtMs: number;
  readonly endsAtMs: number;
  /** Launches read, in the host's order, including those of hidden creators. */
  readonly projectsRead: number;
  /** True if the host supplied more launches than were read. */
  readonly truncated: boolean;
  /** Most launches first. Unknown rows come last among equal launch counts. */
  readonly rows: readonly CreatorRankingPartialRow[];
}

const MAX_PROJECTS = 5_000;
/** The widest accepted record, a project, has this many fields. */
const MAX_FIELDS = 11;
const MAX_GROWTH = BigInt(Number.MAX_SAFE_INTEGER);
const publicIdentity = /^creator:public:[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$(?![\s\S])/;
const referenceId = /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,127}$(?![\s\S])/;
const canonicalToken = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}:[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$(?![\s\S])/;
/** Copies a plain record's own data fields, reading each one once, so a check and
 * a later use cannot see two values. Anything else becomes undefined, and an
 * accessor is never invoked. */
function ownData(value: unknown, depth: number): unknown {
  if (value === null || typeof value !== "object") return value;
  const keys = Reflect.ownKeys(value);
  if (keys.length > MAX_FIELDS || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return undefined;
  const copy = Object.create(null) as Record<PropertyKey, unknown>;
  for (const key of keys) {
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (!field?.enumerable || !Object.hasOwn(field, "value")) return undefined;
    copy[key] = depth > 0 ? ownData(field.value, depth - 1) : field.value;
  }
  return copy;
}
/** Expects a copy made by ownData. */
function shape(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return value !== null && typeof value === "object" &&
    Reflect.ownKeys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}
/** Copies at most MAX_PROJECTS launches by index, never through the array's own
 * iterator. An oversized array is refused unless a partial result is allowed. */
function readProjects(value: unknown, partial: boolean): { projects: unknown[]; truncated: boolean } | null {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return null;
  const length: unknown = value.length;
  if (!natural(length)) return null;
  const truncated = length > MAX_PROJECTS;
  // Listing the keys of an oversized array would cost as much as reading it all.
  if (truncated ? !partial : Reflect.ownKeys(value).length !== length + 1) return null;
  const projects: unknown[] = [];
  // "Truncated" needs proof: the first launch past the limit must exist.
  for (let i = 0; i < Math.min(length, MAX_PROJECTS + 1); i++) {
    const field = Object.getOwnPropertyDescriptor(value, String(i));
    if (!field?.enumerable || !Object.hasOwn(field, "value")) return null;
    if (i < MAX_PROJECTS) projects.push(ownData(field.value, 2));
  }
  return { projects, truncated };
}
function natural(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && !Object.is(value, -0) && value >= 0;
}
function matches(value: unknown, pattern: RegExp): value is string {
  return typeof value === "string" && pattern.test(value);
}
function labelled(value: Record<string, unknown>): boolean {
  return value.synthetic === true && value.observed === true;
}
function reference(value: unknown): value is Record<string, unknown> & CreatorRankingEvidence {
  return shape(value, ["synthetic", "observed", "source", "id", "observedAtMs"]) && labelled(value) &&
    matches(value.source, referenceId) && matches(value.id, referenceId) && natural(value.observedAtMs);
}
/** Only a partial result accepts a cut-off count, and then only as unknown. */
function holder(value: unknown, at: number, partial: boolean): value is Record<string, unknown> & CreatorHolderObservation {
  return shape(value, ["synthetic", "observed", "status", "coverage", "method", "count", "evidence"]) &&
    labelled(value) && value.status === "observed" && (value.coverage === "complete" ||
      (partial && (value.coverage === "partial" || value.coverage === "truncated"))) &&
    value.method === "distinct-nonzero-token-owners" && natural(value.count) &&
    reference(value.evidence) && value.evidence.observedAtMs === at;
}
function missing(value: unknown): value is Record<string, unknown> & CreatorRankingMissingObservation {
  return shape(value, ["synthetic", "status"]) && value.synthetic === true &&
    (value.status === "unknown" || value.status === "unavailable");
}
function moderation(value: unknown, at: number): value is Record<string, unknown> & CreatorRankingModerationObservation {
  return shape(value, ["synthetic", "observed", "status", "value", "evidence"]) && labelled(value) &&
    value.status === "observed" && (value.value === "no-active-restriction" || value.value === "active-restriction") &&
    reference(value.evidence) && value.evidence.observedAtMs === at;
}
function unavailable(): CreatorRankingResult {
  return { synthetic: true, observed: true, status: "unavailable", startsAtMs: null, endsAtMs: null, rows: [] };
}
interface CreatorTotals {
  readonly creatorPublicId: string;
  projectsLaunched: number;
  /** Null once any of this creator's holder counts is missing. */
  holderGrowth: bigint | null;
  restricted: boolean;
}

/** References identify a fact within one source. Two different facts may
 * not reuse that identity. A launch at the exact end boundary can have
 * one identical holder observation for both start and end. */
function remember(
  seen: Map<string, string>, evidence: CreatorRankingEvidence, projectId: string,
  claim: "launch" | "holders" | "moderation", value: number | string,
): boolean {
  const key = JSON.stringify([evidence.source, evidence.id]);
  const fact = JSON.stringify([projectId, claim, evidence.observedAtMs, value]);
  const prior = seen.get(key);
  if (prior !== undefined && prior !== fact) return false;
  seen.set(key, fact);
  return true;
}

function compute(input: unknown, partial: boolean): CreatorRankingResult | CreatorRankingPartialResult {
  const snapshot = ownData(input, 0);
  if (!shape(snapshot, ["synthetic", "observed", "coverage", "startsAtMs", "endsAtMs", "projects"]) ||
      !labelled(snapshot) || snapshot.coverage !== "complete" ||
      !natural(snapshot.startsAtMs) || !natural(snapshot.endsAtMs) || snapshot.endsAtMs <= snapshot.startsAtMs) return unavailable();
  const read = readProjects(snapshot.projects, partial);
  if (read === null) return unavailable();
  const startsAtMs = snapshot.startsAtMs, endsAtMs = snapshot.endsAtMs;
  const projects = new Set<string>(), tokens = new Set<string>();
  const creators = new Map<string, CreatorTotals>();
  const seen = new Map<string, string>();
  let holderSource: string | undefined;
  for (const p of read.projects) {
    if (!shape(p, ["synthetic", "observed", "visibility", "projectId", "creatorPublicId", "canonicalTokenId",
      "launchedAtMs", "launchEvidence", "holdersStart", "holdersEnd", "moderation"]) ||
        !labelled(p) || p.visibility !== "public" ||
        !matches(p.projectId, referenceId) || !matches(p.creatorPublicId, publicIdentity) ||
        !matches(p.canonicalTokenId, canonicalToken) || projects.has(p.projectId) || tokens.has(p.canonicalTokenId) ||
        !natural(p.launchedAtMs) || p.launchedAtMs > endsAtMs ||
        !reference(p.launchEvidence) || p.launchEvidence.observedAtMs < p.launchedAtMs ||
        p.launchEvidence.observedAtMs > endsAtMs ||
        !moderation(p.moderation, endsAtMs) ||
        !remember(seen, p.launchEvidence, p.projectId, "launch", p.launchedAtMs) ||
        !remember(seen, p.moderation.evidence, p.projectId, "moderation", p.moderation.value)) return unavailable();
    // Keep one consistent count method/source for all comparisons. A new
    // project needs its own launch-time observation; no inferred zero holders.
    let growth = 0n, counted = true;
    for (const side of ["holdersStart", "holdersEnd"] as const) {
      const fact = p[side], at = side === "holdersEnd" ? endsAtMs : Math.max(startsAtMs, p.launchedAtMs);
      if (partial && missing(fact)) { counted = false; continue; }
      if (!holder(fact, at, partial)) return unavailable();
      const complete = fact.coverage === "complete";
      if (fact.evidence.source !== (holderSource ??= fact.evidence.source) ||
          !remember(seen, fact.evidence, p.projectId, "holders", complete ? fact.count : fact.coverage + ":" + fact.count))
        return unavailable();
      counted &&= complete;
      growth += side === "holdersEnd" ? BigInt(fact.count) : -BigInt(fact.count);
    }
    if (counted && p.launchedAtMs === endsAtMs && growth !== 0n) return unavailable();
    projects.add(p.projectId); tokens.add(p.canonicalTokenId);
    const totals = creators.get(p.creatorPublicId) ?? {
      creatorPublicId: p.creatorPublicId, projectsLaunched: 0, holderGrowth: 0n, restricted: false,
    };
    totals.projectsLaunched++;
    // A sum with one unknown part is unknown, never the sum of the other parts.
    totals.holderGrowth = counted && totals.holderGrowth !== null ? totals.holderGrowth + growth : null;
    totals.restricted ||= p.moderation.value === "active-restriction";
    creators.set(p.creatorPublicId, totals);
  }

  // Any active public restriction excludes that whole creator, rather than
  // silently deleting only its restricted project from a favorable count.
  const eligible = [...creators.values()].filter(c => !c.restricted);
  if (eligible.some(c => c.holderGrowth !== null &&
      (c.holderGrowth < -MAX_GROWTH || c.holderGrowth > MAX_GROWTH))) return unavailable();
  // Launches decide first, so an unknown growth still counts as ahead of every
  // creator with fewer launches. Among equal launches it goes last.
  eligible.sort((a, b) => b.projectsLaunched - a.projectsLaunched ||
    (a.holderGrowth === b.holderGrowth
      ? (a.creatorPublicId < b.creatorPublicId ? -1 : a.creatorPublicId > b.creatorPublicId ? 1 : 0)
      : b.holderGrowth === null || (a.holderGrowth !== null && a.holderGrowth > b.holderGrowth) ? -1 : 1));
  let rank = 0;
  const rows = eligible.map((c, i) => {
    const previous = eligible[i - 1];
    if (!previous || previous.projectsLaunched !== c.projectsLaunched || previous.holderGrowth !== c.holderGrowth) rank = i + 1;
    const row = { synthetic: true, observed: true, rank, creatorPublicId: c.creatorPublicId,
      projectsLaunched: c.projectsLaunched } as const;
    const moderationStatus = "no-active-restriction" as const;
    return c.holderGrowth === null ? { ...row, rank: null, holderGrowth: null, moderationStatus }
      : { ...row, holderGrowth: Number(c.holderGrowth), moderationStatus };
  });
  // A missing count of a hidden creator moves no row, so that ranking is whole.
  const known = rows.filter(row => row.holderGrowth !== null);
  const { truncated } = read;
  if (!truncated && known.length === rows.length)
    return { synthetic: true, observed: true, status: "ranked", startsAtMs, endsAtMs, rows: known };

  const open = new Set(rows.filter(row => row.holderGrowth === null).map(row => row.projectsLaunched));
  return { synthetic: true, observed: true, status: "partial", startsAtMs, endsAtMs,
    projectsRead: read.projects.length, truncated,
    rows: rows.map(row => {
      const moderationStatus = truncated ? "unknown" : row.moderationStatus;
      if (row.holderGrowth === null) return { ...row, status: "unknown", moderationStatus };
      const status = truncated || open.has(row.projectsLaunched) ? "provisional" : "ranked";
      return { ...row, status, moderationStatus };
    }) };
}

/** Read-only local synthetic projection, never approval for publication or
 * investment advice. Do not derive a complete cohort from the truncated
 * largest-token-account projection, private creator drafts or fee records.
 * TODO(frontier: F14) Approved publication/identity scope, ranking semantics
 * and qualified public observation feeds are required before non-test use.
 *
 * With `partial: true`, a cohort over the limit is ranked on its first 5,000
 * launches, and a missing holder count makes its creator's row unknown instead
 * of refusing the cohort. Both give status "partial". All other faults, and a
 * cohort its host calls incomplete, stay unavailable. Inputs that rank without
 * the option give the same result with it. */
export function creatorRankings(snapshot: CreatorRankingSnapshot | null): CreatorRankingResult;
export function creatorRankings(
  snapshot: CreatorRankingSnapshot | null, options: CreatorRankingOptions,
): CreatorRankingResult | CreatorRankingPartialResult;
export function creatorRankings(
  snapshot: CreatorRankingSnapshot | null, options?: CreatorRankingOptions,
): CreatorRankingResult | CreatorRankingPartialResult {
  requireReconCompliance("publication");
  try {
    return compute(snapshot, options?.partial === true);
  } catch {
    // Bad snapshot (including a hostile object facade) is not an observed
    // cohort. Do not expose raw source/evidence identifiers in an error.
    return unavailable();
  }
}
