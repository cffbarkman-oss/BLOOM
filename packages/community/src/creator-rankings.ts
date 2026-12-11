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

const MAX_PROJECTS = 5_000;
const MAX_GROWTH = BigInt(Number.MAX_SAFE_INTEGER);
const publicIdentity = /^creator:public:[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$(?![\s\S])/;
const referenceId = /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,127}$(?![\s\S])/;
const canonicalToken = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}:[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$(?![\s\S])/;
function shape(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return value !== null && typeof value === "object" &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value)) &&
    Reflect.ownKeys(value).length === keys.length && keys.every(key => {
      const field = Object.getOwnPropertyDescriptor(value, key);
      return field?.enumerable === true && "value" in field;
    });
}
function denseProjects(value: unknown): value is readonly unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype ||
      value.length > MAX_PROJECTS || Reflect.ownKeys(value).length !== value.length + 1) return false;
  for (let i = 0; i < value.length; i++) {
    const field = Object.getOwnPropertyDescriptor(value, String(i));
    if (!field?.enumerable || !("value" in field)) return false;
  }
  return true;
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
function holder(value: unknown, at: number): value is Record<string, unknown> & CreatorHolderObservation {
  return shape(value, ["synthetic", "observed", "status", "coverage", "method", "count", "evidence"]) &&
    labelled(value) && value.status === "observed" && value.coverage === "complete" &&
    value.method === "distinct-nonzero-token-owners" && natural(value.count) &&
    reference(value.evidence) && value.evidence.observedAtMs === at;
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
  holderGrowth: bigint;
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

function compute(snapshot: unknown): CreatorRankingResult {
  if (!shape(snapshot, ["synthetic", "observed", "coverage", "startsAtMs", "endsAtMs", "projects"]) ||
      !labelled(snapshot) || snapshot.coverage !== "complete" ||
      !natural(snapshot.startsAtMs) || !natural(snapshot.endsAtMs) || snapshot.endsAtMs <= snapshot.startsAtMs ||
      !denseProjects(snapshot.projects)) return unavailable();
  const startsAtMs = snapshot.startsAtMs, endsAtMs = snapshot.endsAtMs;
  const projects = new Set<string>(), tokens = new Set<string>();
  const creators = new Map<string, CreatorTotals>();
  const seen = new Map<string, string>();
  let holderSource: string | undefined;
  for (const p of snapshot.projects) {
    if (!shape(p, ["synthetic", "observed", "visibility", "projectId", "creatorPublicId", "canonicalTokenId",
      "launchedAtMs", "launchEvidence", "holdersStart", "holdersEnd", "moderation"]) ||
        !labelled(p) || p.visibility !== "public" ||
        !matches(p.projectId, referenceId) || !matches(p.creatorPublicId, publicIdentity) ||
        !matches(p.canonicalTokenId, canonicalToken) || projects.has(p.projectId) || tokens.has(p.canonicalTokenId) ||
        !natural(p.launchedAtMs) || p.launchedAtMs > endsAtMs ||
        !reference(p.launchEvidence) || p.launchEvidence.observedAtMs < p.launchedAtMs ||
        p.launchEvidence.observedAtMs > endsAtMs ||
        !holder(p.holdersStart, Math.max(startsAtMs, p.launchedAtMs)) || !holder(p.holdersEnd, endsAtMs) ||
        p.holdersStart.evidence.source !== p.holdersEnd.evidence.source ||
        (holderSource !== undefined && p.holdersStart.evidence.source !== holderSource) ||
        (p.launchedAtMs === endsAtMs && p.holdersStart.count !== p.holdersEnd.count) ||
        !moderation(p.moderation, endsAtMs) ||
        !remember(seen, p.launchEvidence, p.projectId, "launch", p.launchedAtMs) ||
        !remember(seen, p.holdersStart.evidence, p.projectId, "holders", p.holdersStart.count) ||
        !remember(seen, p.holdersEnd.evidence, p.projectId, "holders", p.holdersEnd.count) ||
        !remember(seen, p.moderation.evidence, p.projectId, "moderation", p.moderation.value)) return unavailable();
    // Keep one consistent count method/source for all comparisons. A new
    // project needs its own launch-time observation; no inferred zero holders.
    holderSource = p.holdersStart.evidence.source;
    projects.add(p.projectId); tokens.add(p.canonicalTokenId);
    const totals = creators.get(p.creatorPublicId) ?? {
      creatorPublicId: p.creatorPublicId, projectsLaunched: 0, holderGrowth: 0n, restricted: false,
    };
    totals.projectsLaunched++;
    totals.holderGrowth += BigInt(p.holdersEnd.count) - BigInt(p.holdersStart.count);
    totals.restricted ||= p.moderation.value === "active-restriction";
    creators.set(p.creatorPublicId, totals);
  }

  // Any active public restriction excludes that whole creator, rather than
  // silently deleting only its restricted project from a favorable count.
  const eligible = [...creators.values()].filter(c => !c.restricted);
  if (eligible.some(c => c.holderGrowth < -MAX_GROWTH || c.holderGrowth > MAX_GROWTH)) return unavailable();
  eligible.sort((a, b) => b.projectsLaunched - a.projectsLaunched ||
    (a.holderGrowth === b.holderGrowth
      ? (a.creatorPublicId < b.creatorPublicId ? -1 : a.creatorPublicId > b.creatorPublicId ? 1 : 0)
      : a.holderGrowth > b.holderGrowth ? -1 : 1));
  let rank = 0;
  const rows: CreatorRankingRow[] = eligible.map((c, i) => {
    const previous = eligible[i - 1];
    if (!previous || previous.projectsLaunched !== c.projectsLaunched || previous.holderGrowth !== c.holderGrowth) rank = i + 1;
    return { synthetic: true, observed: true, rank, creatorPublicId: c.creatorPublicId, projectsLaunched: c.projectsLaunched,
      holderGrowth: Number(c.holderGrowth), moderationStatus: "no-active-restriction" };
  });
  return { synthetic: true, observed: true, status: "ranked", startsAtMs, endsAtMs, rows };
}

/** Read-only local synthetic projection, never approval for publication or
 * investment advice. Do not derive a complete cohort from the truncated
 * largest-token-account projection, private creator drafts or fee records.
 * TODO(frontier: F14) Approved publication/identity scope, ranking semantics
 * and qualified public observation feeds are required before non-test use. */
export function creatorRankings(snapshot: CreatorRankingSnapshot | null): CreatorRankingResult {
  requireReconCompliance("publication");
  try {
    return compute(snapshot);
  } catch {
    // Bad snapshot (including a hostile object facade) is not an observed
    // cohort. Do not expose raw source/evidence identifiers in an error.
    return unavailable();
  }
}
