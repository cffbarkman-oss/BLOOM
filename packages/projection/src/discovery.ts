import { paginate, clampLimit, type Page } from "@bark/api";
import type { ProjectId, Timestamp } from "@bark/project";
import type { Commitment } from "./source.js";
import { unknown, type Observation } from "./observations.js";
import type { Projection, ProjectState, ProjectTrack } from "./projection.js";
import type { StreamCoverage } from "./coverage.js";
import { holderAge, type HolderAge } from "./holders.js";

export type DiscoveryGroup = "new" | "near-graduation" | "graduated" | "unknown";
export interface GroupInterpretation {
  readonly group: DiscoveryGroup;
  readonly reason: string;
  readonly stage: ProjectTrack["stage"];
}
export const DISCOVERY_SORTS = [
  { key: "lastObservedActivity", direction: "desc" },
  { key: "migrationTime", direction: "desc" },
  { key: "stageObservedAt", direction: "desc" },
  { key: "projectId", direction: "asc" },
] as const;
export type DiscoverySortKey = typeof DISCOVERY_SORTS[number]["key"];
export interface DiscoverySortValues {
  readonly lastObservedActivity: Timestamp | null;
  readonly migrationTime: Timestamp | null;
  readonly stageObservedAt: Timestamp | null;
  readonly projectId: ProjectId;
}
export interface DiscoveryRow {
  /** Provenance is retained when a row leaves its page. */
  readonly synthetic: true;
  readonly id: ProjectId;
  readonly commitment: Commitment;
  readonly facts: Omit<ProjectTrack, "risk">;
  readonly interpretation: GroupInterpretation & { readonly holderAge: HolderAge };
  readonly risk: ProjectTrack["risk"];
  readonly streamCoverage: StreamCoverage | null;
  readonly sortKeys: DiscoverySortValues;
}
/** Replay provenance describes the entire page, including when no row matches. */
export interface DiscoveryPage extends Page<DiscoveryRow> {
  readonly synthetic: true;
}
export interface DiscoveryQuery {
  readonly commitment: Commitment;
  readonly groups?: readonly DiscoveryGroup[];
  readonly programIds?: readonly string[];
  readonly chain?: string;
  readonly sort?: DiscoverySortKey;
  readonly limit?: number;
  readonly cursor?: string;
  readonly asOf?: Timestamp;
  readonly holderFreshnessLimitSeconds?: number;
}

function value<T>(observation: Observation<T>): T | null {
  return observation.status === "observed" ? observation.value : null;
}

/** Stage interpretation only. "New" is a group name, not a claim of recentness.
 * TODO(Q09): freshness/confidence policy and near-graduation thresholds.
 */
function group(stage: ProjectTrack["stage"]): GroupInterpretation {
  const observation = value(stage);
  switch (observation) {
    case "published":
    case "curve-trading":
      return {group: "new", reason: "Observed publication or curve-trading stage; launch age not established", stage};
    case "graduation-pending":
    case "migrating":
      return {group: "near-graduation", reason: "Observed graduation-pending or migrating stage", stage};
    case "graduated":
      return {group: "graduated", reason: "Observed migration event linking curve and successor pool", stage};
    default:
      return {group: "unknown", reason: "Insufficient stage evidence for these discovery groups", stage};
  }
}

function row(project: ProjectState, projection: Projection, query: DiscoveryQuery): DiscoveryRow {
  const commitment = query.commitment;
  const { risk, ...facts } = project[commitment];
  const chain = value(facts.tokenId)?.chain;
  return {
    synthetic: projection.synthetic, id: project.id, commitment, facts, risk, interpretation: {...group(facts.stage),
      holderAge: holderAge(facts.holderSnapshot, query.asOf, query.holderFreshnessLimitSeconds)},
    streamCoverage: projection.streamCoverage.find(c => c.chain === chain && c.commitment === commitment) ?? null,
    sortKeys: {projectId: project.id, lastObservedActivity: value(facts.lastObservedActivity),
      migrationTime: value(facts.migrationTime),
      stageObservedAt: facts.stage.status === "observed" ? facts.stage.observedAt : null},
  };
}

const compareText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

function compareRows(a: DiscoveryRow, b: DiscoveryRow, key: DiscoverySortKey): number {
  const left = a.sortKeys[key], right = b.sortKeys[key];
  if (left === null && right !== null) return 1;
  if (left !== null && right === null) return -1;
  if (left !== null && right !== null) {
    const compared = key === "projectId" ? compareText(left, right) : Date.parse(right) - Date.parse(left);
    if (compared !== 0) return compared;
  }
  return compareText(a.id, b.id);
}

/** The same replay, commitment, filters and sort yield stable ID-cursor pages.
 * As in @bark/api, an unknown cursor starts at the first page. A changed replay
 * may change the sort order; no cross-snapshot pagination guarantee is made.
 */
export function discover(projection: Projection, query: DiscoveryQuery): DiscoveryPage {
  if (projection.synthetic !== true) throw new Error("Only explicit synthetic projection provenance is supported");
  const sort = query.sort ?? "lastObservedActivity";
  if (!DISCOVERY_SORTS.some(option => option.key === sort)) throw new Error("Unknown discovery sort");
  if (query.commitment !== "confirmed" && query.commitment !== "finalized") throw new Error("Explicit commitment required");
  // Validate the caller's freshness policy even when there is no row to interpret.
  if (projection.projects.size === 0) {
    holderAge(unknown(query.commitment), query.asOf, query.holderFreshnessLimitSeconds);
  }
  const rows = [...projection.projects.values()].map(project => row(project, projection, query))
    .filter(item => {
      if (query.groups && !query.groups.includes(item.interpretation.group)) return false;
      if (query.chain !== undefined && value(item.facts.tokenId)?.chain !== query.chain) return false;
      if (query.programIds && ![value(item.facts.curveProgramId), value(item.facts.poolProgramId)]
        .some(programId => programId !== null && query.programIds!.includes(programId))) return false;
      return true;
    }).sort((a, b) => compareRows(a, b, sort));
  return { ...paginate(rows, clampLimit(query.limit), query.cursor), synthetic: projection.synthetic };
}
