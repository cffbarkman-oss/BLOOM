import type { RiskAssessment } from "@bark/market-intel";
import { adaptTokenRisk } from "./adapters/market-intel.js";
import { createEvidenceBundle, type EvidenceBundle } from "./bundle.js";
import { evidence, type Context, type Evidence, type Input } from "./evidence.js";
import {
  developerHistory, historyMaximum, observationContext, projectionEvidence, type DeveloperLaunch, type HistoryProjection,
  type HistoryTrack, type IntelCommitment, type ProjectionObservation, type RecordedLifecycle,
} from "./developer-history.js";
import { parseFreshnessPolicy, withFreshness, DEFAULT_FRESHNESS_POLICY, type FreshnessPolicy, type FreshEvidence } from "./freshness.js";
import { holderDistribution, type HolderDistribution, type HolderDistributionOptions, type HolderDistributionSnapshot } from "./holders.js";

interface IntelTrack extends HistoryTrack {
  readonly holderSnapshot: ProjectionObservation<HolderDistributionSnapshot>;
  readonly curveId: ProjectionObservation<string>;
  readonly curveProgramId: ProjectionObservation<string>;
  readonly poolId: ProjectionObservation<{ readonly chain: string; readonly address: string }>;
  readonly poolProgramId: ProjectionObservation<string>;
  readonly migrationTime: ProjectionObservation<string>;
  readonly swapState: ProjectionObservation<string>;
  readonly poolLinks: readonly { readonly poolId: string; readonly poolProgramId: string;
    readonly status: "linked" | "unlinked"; readonly poolEvidence: ProjectionObservation<unknown>;
    readonly migrationEvidence: ProjectionObservation<unknown> | null }[];
}
export interface IntelProjection extends HistoryProjection {
  readonly projects: ReadonlyMap<string, {readonly id: string; readonly confirmed: IntelTrack; readonly finalized: IntelTrack}>;
}
export interface CapturedRisk {
  readonly input: Input<RiskAssessment>;
  readonly context: Context;
}
export interface CapturedHolderOptions extends HolderDistributionOptions {
  readonly snapshotReference: string;
}
export interface IntelOptions {
  readonly projection: IntelProjection;
  readonly chain: string;
  readonly commitment: IntelCommitment;
  readonly historyMaximum?: number;
  readonly freshnessPolicy?: FreshnessPolicy;
  readonly lifecycle?: ReadonlyMap<string, RecordedLifecycle>;
  /** Subject-keyed captured data, in this reader's chain and commitment. TODO(Q09): provider contracts. */
  readonly risks?: ReadonlyMap<string, CapturedRisk>;
  readonly holders?: ReadonlyMap<string, CapturedHolderOptions>;
}
const unknown = <T>(method: string): Evidence<T> => evidence("fact", method, {state: "unknown"});

function venueEvidence(track: IntelTrack | undefined): Evidence<unknown> {
  if (track === undefined) return unknown("projection.venueFacts");
  const method = "projection.venueFacts";
  const value = {
    curve: projectionEvidence(method, track.curveId, v => v),
    curveProgram: projectionEvidence(method, track.curveProgramId, v => v),
    pool: projectionEvidence(method, track.poolId, v => v.address),
    poolProgram: projectionEvidence(method, track.poolProgramId, v => v),
    stage: projectionEvidence(method, track.stage, v => v),
    migrationTime: projectionEvidence(method, track.migrationTime, v => v),
    swapState: projectionEvidence(method, track.swapState, v => v),
    poolIdentities: track.poolLinks.length === 0 ? unknown(method) : evidence("fact", method, {state: "observed",
      value: track.poolLinks.map(link => ({
        poolId: link.poolId, programId: link.poolProgramId, status: link.status,
        observation: projectionEvidence(method, link.poolEvidence, () => link.poolId),
        migration: link.migrationEvidence === null ? unknown(method)
          : projectionEvidence(method, link.migrationEvidence, () => link.poolId),
      }))}),
  };
  return evidence("fact", method, Object.values(value).some(v => v.state === "observed")
    ? {state: "observed", value} : {state: Object.values(value).some(v => v.state === "unavailable") ? "unavailable" : "unknown"});
}

/** A detached, explicitly synthetic read snapshot; no data fetching, inference of
 * wallet-to-person identity, or authority for economic effects. TODO(Q05/Q09). */
export class IntelReader {
  readonly #options: IntelOptions;
  readonly #policy: FreshnessPolicy;
  readonly historyMaximum: number;
  readonly chain: string;
  readonly commitment: IntelCommitment;
  constructor(options: IntelOptions) {
    // TODO(frontier: F14): public or provider-backed developer attribution requires Q05/Q09 review.
    // Fail closed: this reader only accepts explicitly synthetic projections.
    if (options.projection.synthetic !== true || !options.chain.trim() ||
        (options.commitment !== "confirmed" && options.commitment !== "finalized"))
      throw new TypeError("Invalid synthetic intelligence scope");
    this.#options = structuredClone(options);
    this.#policy = parseFreshnessPolicy(options.freshnessPolicy ?? DEFAULT_FRESHNESS_POLICY);
    this.historyMaximum = historyMaximum(options.historyMaximum);
    this.chain = options.chain;
    this.commitment = options.commitment;
  }

  #track(mint: string): IntelTrack | undefined {
    const matches = [...this.#options.projection.projects.values()].map(p => p[this.commitment])
      .filter(t => t.tokenId.status === "observed" && t.tokenId.value.chain === this.chain && t.tokenId.value.address === mint);
    if (matches.length > 1) throw new Error("Ambiguous token projection");
    return matches[0];
  }

  history(address: string, asOf: number): FreshEvidence<readonly DeveloperLaunch[]> {
    return withFreshness(developerHistory(this.#options.projection, address,
      {chain: this.chain, commitment: this.commitment, before: asOf, maximum: this.historyMaximum}, this.#options.lifecycle), asOf, this.#policy);
  }

  holders(mint: string, asOf: number): FreshEvidence<HolderDistribution> {
    return withFreshness(this.#holders(mint), asOf, this.#policy);
  }

  #holders(mint: string): Evidence<HolderDistribution> {
    const snapshot = this.#track(mint)?.holderSnapshot;
    if (snapshot === undefined) return unknown("projection.holderDistribution");
    const supplied = this.#options.holders?.get(mint);
    try {
      return holderDistribution(snapshot, snapshot.status === "observed" &&
        supplied?.snapshotReference === snapshot.value.snapshotReference ? supplied : undefined);
    } catch {
      // Reject an inconsistent observation, not the rest of the token evidence.
      return evidence("fact", "projection.holderDistribution", {state: "unavailable"}, observationContext(snapshot));
    }
  }

  token(mint: string, asOf: number, methods?: readonly string[]): EvidenceBundle {
    const track = this.#track(mint);
    const launch = track?.launch;
    const history = launch?.status === "observed"
      ? developerHistory(this.#options.projection, launch.value.creatorAddress,
        {chain: this.chain, commitment: this.commitment, before: Math.min(launch.value.createdAt, asOf),
          maximum: this.historyMaximum, currentMint: mint}, this.#options.lifecycle)
      : evidence("fact", "projection.developerHistory", {state: launch?.status ?? "unknown"});
    const risk = this.#options.risks?.get(mint);
    const holder = this.#holders(mint);
    // Projection snapshots are capped at 20 by default. A future larger supplied
    // snapshot does not turn one bundle entry into an unbounded account listing.
    const holderEntry = holder.state === "observed" ? {...holder, value: {
      ...holder.value, accounts: holder.value.accounts.slice(0, 20),
      displayedAccountRows: Math.min(20, holder.value.accounts.length),
    }} : holder;
    return createEvidenceBundle({kind: "token", mint}, [
      adaptTokenRisk(risk?.input ?? {state: "unknown"}, risk?.context),
      holderEntry, history, venueEvidence(track),
    ].filter(entry => methods === undefined || methods.includes(entry.method))
      .map(entry => withFreshness<unknown>(entry, asOf, this.#policy)), asOf);
  }
}
