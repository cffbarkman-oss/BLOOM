import type { Context, Evidence, EvidenceBundle, EvidenceState, Coverage, createEvidenceBundle, evidence } from "@bark/evidence";
import type { CanonicalTokenId, ProjectId } from "@bark/project";
import type { CoverageFraction, HolderFact, Observation } from "@bark/projection";
import { assertEvidence, marketCopy } from "./data.js";

/** Composition through the existing MIT evidence implementation; no new provider
 * or runtime dependency. The host injects the two @bark/evidence functions.
 */
export interface EvidenceTools {
  readonly evidence: typeof evidence;
  readonly createEvidenceBundle: typeof createEvidenceBundle;
}

export function fromProjection<T, U>(
  tools: EvidenceTools, method: string, observation: Observation<T>, select: (value: T) => U,
  coverage: Coverage = { examined: null, total: null },
): Evidence<U> {
  const context: Context = {
    source: observation.source,
    observedAt: observation.observedAt === null ? null : Date.parse(observation.observedAt) / 1000,
    coverage,
    confidence: null,
  };
  return tools.evidence("fact", method, observation.status === "observed"
    ? { state: "observed", value: select(observation.value) }
    : { state: observation.status }, context);
}

export interface HolderAccountSnapshot {
  readonly snapshotReference: string;
  readonly population: "token-accounts";
  readonly truncated: true;
  readonly accounts: readonly { readonly address: string; readonly owner: string | null; readonly amount: bigint }[];
  readonly observedSupply: bigint;
}
export interface HolderView {
  readonly projectId: ProjectId;
  /** Capped token accounts, not a census of owners. */
  readonly snapshot: Evidence<HolderAccountSnapshot>;
  readonly totalSupply: Evidence<bigint>;
  readonly supplyCoverage: Evidence<CoverageFraction>;
  /** Independent owner count observation; never inferred from capped account rows. */
  readonly holderCount: Evidence<number>;
}

export function holderView(
  tools: EvidenceTools, projectId: ProjectId, observation: Observation<HolderFact>,
  holderCount: Evidence<number> = tools.evidence("fact", "market.holder-count", { state: "unknown" }),
): HolderView {
  assertEvidence(holderCount, value => Number.isSafeInteger(value) && value >= 0);
  const value = observation.status === "observed" ? observation.value : null;
  const snapshot = fromProjection<HolderFact, HolderAccountSnapshot>(tools, "projection.holders", observation, fact => ({
    snapshotReference: fact.snapshotReference,
    population: "token-accounts",
    truncated: true,
    accounts: fact.accounts.map(account => ({ address: account.address, owner: account.owner ?? null, amount: account.amount })),
    observedSupply: fact.observedSupply,
  }), { examined: value?.coveredAccounts ?? null, total: null });
  const totalSupply = value === null
    ? tools.evidence<bigint>("fact", "projection.holders.total-supply", { state: observation.status === "unavailable" ? "unavailable" : "unknown" })
    : fromProjection(tools, "projection.holders.total-supply", value.totalSupply, units => units);
  const supplyCoverage = value === null
    ? tools.evidence<CoverageFraction>("fact", "projection.holders.supply-coverage", { state: observation.status === "unavailable" ? "unavailable" : "unknown" })
    : fromProjection(tools, "projection.holders.supply-coverage", value.coverageFraction,
      fraction => ({ numerator: fraction.numerator, denominator: fraction.denominator }));
  return marketCopy({ projectId, snapshot, totalSupply, supplyCoverage, holderCount });
}

export interface EvidenceView {
  readonly projectId: ProjectId;
  readonly state: EvidenceState;
  /** No pooled coverage across heterogeneous observations. See the bundle grade for per-field coverage. */
  readonly coverage: Coverage;
  readonly bundle: EvidenceBundle | null;
}

export function evidenceView(
  tools: EvidenceTools, projectId: ProjectId, address: Evidence<CanonicalTokenId>,
  entries: readonly Evidence<unknown>[] | undefined, asOf: number,
): EvidenceView {
  if (!Number.isFinite(asOf) || asOf < 0) throw new TypeError("Invalid evidence view time");
  const coverage = { examined: null, total: null };
  if (address.state !== "observed")
    return marketCopy({ projectId, state: address.state, coverage, bundle: null });
  // No forecasts until upstream validation is established; an absent bundle is
  // represented by a real missing observation, not a zero-sized successful scan.
  const observations = entries?.filter(entry => entry.kind !== "prediction") ?? [];
  for (const entry of observations) assertEvidence(entry, value => value !== null && value !== undefined);
  const bundle = tools.createEvidenceBundle({ kind: "token", mint: address.value.address },
    observations.length ? observations : [tools.evidence("fact", "market.evidence", { state: "unknown" })], asOf);
  const state = bundle.entries.some(entry => entry.state === "observed") ? "observed"
    : bundle.entries.some(entry => entry.state === "unavailable") ? "unavailable" : "unknown";
  return marketCopy({ projectId, state, coverage, bundle });
}
