import { prepareReplay, type StreamCoverage } from "./coverage.js";
import type { CanonicalTokenId, PoolId, ProjectId, Timestamp, EvidenceReference } from "@bark/project";
import type { LaunchStage } from "@bark/lifecycle";
import type { Commitment, EventSource, FixtureEvent } from "./source.js";
import { type Observation, type Observed, observed, unknown, unavailable } from "./observations.js";
import { createVenueRegistry, type VenueRegistry, type VenueDefinition, type CurveFact, type PoolFact, type SwapState } from "./accounts.js";
import { holderFact, type HolderFact } from "./holders.js";

export interface TradeFact {
  readonly id: string;
  readonly blockTime: number;
  readonly baseSize: bigint;
  readonly quoteSize: bigint;
  readonly price: Observation<number>;
  readonly side: Observation<"buy" | "sell">;
  readonly pool: Observation<string>;
  readonly block0Fee: Observation<bigint>;
}

/** Fields in one independent observation track; no confirmed -> finalized fallback. */
export interface ProjectTrack {
  readonly tokenId: Observation<CanonicalTokenId>;
  readonly stage: Observation<LaunchStage>;
  readonly curveId: Observation<string>;
  readonly curveState: Observation<CurveFact>;
  readonly curveProgramId: Observation<string>;
  readonly poolId: Observation<PoolId>;
  readonly poolState: Observation<PoolFact>;
  readonly poolProgramId: Observation<string>;
  readonly migrationTime: Observation<Timestamp>;
  readonly swapState: Observation<SwapState>;
  readonly createdAtSlot: Observation<bigint>;
  readonly taxExemptCreator: Observation<string>;
  readonly globalBlock0TaxBps: Observation<bigint>;
  readonly globalMinConfigurableCreatorFeeBps: Observation<bigint>;
  readonly holderSnapshotReference: Observation<string>;
  readonly holderSnapshot: Observation<HolderFact>;
  readonly tradeHistory: Observation<readonly Observed<TradeFact>[]>;
  readonly lastObservedActivity: Observation<Timestamp>;
  readonly evidenceReferences: readonly Observed<EvidenceReference>[];
  /** Unsupported observations retained with an explicit reason, not silently treated as facts. */
  readonly unavailableEvents: readonly Observation<string>[];
  /** TODO(Q09): no risk score or safety assertion from observation coverage. */
  readonly risk: Observation<string>;
}

export interface ProjectState {
  readonly id: ProjectId;
  readonly confirmed: ProjectTrack;
  readonly finalized: ProjectTrack;
}
export interface Projection {
  readonly synthetic: true;
  readonly projects: ReadonlyMap<ProjectId, ProjectState>;
  readonly streamCoverage: readonly StreamCoverage[];
}
type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type WorkingTrack = Omit<Mutable<ProjectTrack>, "tradeHistory" | "evidenceReferences" | "unavailableEvents"> & {
  tradeHistory: Observation<Observed<TradeFact>[]>;
  evidenceReferences: Observed<EvidenceReference>[];
  unavailableEvents: Observation<string>[];
};

function emptyTrack(commitment: Commitment): WorkingTrack {
  return {
    tokenId: unknown(commitment), stage: unknown(commitment), curveId: unknown(commitment),
    curveState: unknown(commitment), curveProgramId: unknown(commitment), poolId: unknown(commitment),
    poolState: unknown(commitment), poolProgramId: unknown(commitment), migrationTime: unknown(commitment),
    swapState: unknown(commitment), createdAtSlot: unknown(commitment), taxExemptCreator: unknown(commitment),
    globalBlock0TaxBps: unknown(commitment), globalMinConfigurableCreatorFeeBps: unknown(commitment),
    holderSnapshotReference: unknown(commitment), holderSnapshot: unknown(commitment), tradeHistory: unknown(commitment),
    lastObservedActivity: unknown(commitment), evidenceReferences: [], unavailableEvents: [], risk: unknown(commitment)
  };
}

function sameAddress(previous: Observation<string>, address: string, event: FixtureEvent): void {
  if (previous.status === "observed" && previous.value !== address) {
    throw new Error("Conflicting curve/pool identity in " + event.id);
  }
}
function attachPool(track: WorkingTrack, event: FixtureEvent, address: string): void {
  if (track.poolId.status === "observed" && track.poolId.value.address !== address) {
    throw new Error("Conflicting pool identity in " + event.id);
  }
  sameAddress(track.poolProgramId, event.programId, event);
  track.poolId = observed(event, { chain: event.chain, address });
  track.poolProgramId = observed(event, event.programId);
}
function appendTrade(track: WorkingTrack, event: FixtureEvent, trade: TradeFact): void {
  const previous = track.tradeHistory.status === "observed" ? track.tradeHistory.value : [];
  previous.push(observed(event, trade));
  track.tradeHistory = observed(event, previous, "partial");
  track.lastObservedActivity = observed(event, new Date(event.blockTime * 1000).toISOString(), "partial");
}

function optionalField<T>(event: FixtureEvent, value: T | null | undefined, reason: string): Observation<T> {
  return value === null || value === undefined ? unavailable(event, reason) : observed(event, value);
}

function unsupported(track: WorkingTrack, event: FixtureEvent, reason: string): void {
  track.unavailableEvents.push(unavailable(event, reason));
}

function fold(track: WorkingTrack, event: FixtureEvent, venue: VenueDefinition | undefined): void {
  const payload = event.payload;
  track.tokenId = observed(event, {chain: event.chain, address: event.mint});
  track.evidenceReferences.push(observed(event, { id: event.id, source: event.source, observedAt: event.observedAt }));
  if (!venue && payload.type !== "holders") {
    unsupported(track, event, "Program id not in venue registry");
    return;
  }
  switch (payload.type) {
    case "stage":
      track.stage = observed(event, payload.stage);
      break;
    case "account": {
      const decoded = venue?.accounts[payload.accountKind]?.(event, payload);
      if (decoded === undefined) {
        unsupported(track, event, "No registered decoder for account kind");
        if (payload.accountKind === "curve" && track.curveState.status === "unknown") track.curveState = unavailable(event, "No registered curve decoder");
        if (payload.accountKind === "pool" && track.poolState.status === "unknown") track.poolState = unavailable(event, "No registered pool decoder");
        break;
      }
      if (decoded.kind !== payload.accountKind) throw new Error("Registered decoder returned incorrect account kind");
      if (decoded.kind === "curve") {
        sameAddress(track.curveId, payload.address, event);
        sameAddress(track.curveProgramId, event.programId, event);
        track.curveState = observed(event, decoded.value);
        track.curveId = observed(event, payload.address);
        track.curveProgramId = observed(event, event.programId);
        if (decoded.block0) {
          track.createdAtSlot = optionalField(event, decoded.block0.createdAtSlot, "Field absent from decoded curve layout");
          track.taxExemptCreator = optionalField(event, decoded.block0.taxExemptCreator, "Field absent from decoded curve layout");
        }
      } else if (decoded.kind === "pool") {
        if (event.pool !== undefined && event.pool !== payload.address) throw new Error("Pool account/address mismatch");
        attachPool(track, event, payload.address);
        track.poolState = observed(event, decoded.value);
        track.swapState = decoded.swapState !== undefined ? observed(event, decoded.swapState) :
          unavailable(event, decoded.swapStateUnavailable ?? "No swap pause evidence in decoded pool");
      } else {
        track.globalBlock0TaxBps = optionalField(event, decoded.block0TaxBps, "Field absent from decoded global layout");
        track.globalMinConfigurableCreatorFeeBps = optionalField(event, decoded.minConfigurableCreatorFeeBps, "Field absent from decoded global layout");
      }
      break;
    }
    case "migration":
      if (venue?.role !== "pool") {
        unsupported(track, event, "Migration destination is not a registered pool venue");
        break;
      }
      sameAddress(track.curveId, payload.fromCurve, event);
      track.curveId = observed(event, payload.fromCurve);
      attachPool(track, event, event.pool!);
      track.migrationTime = observed(event, new Date(event.blockTime * 1000).toISOString());
      track.stage = observed(event, "graduated");
      break;
    case "trade":
      appendTrade(track, event, { id: event.id, blockTime: event.blockTime,
        baseSize: payload.baseSize, quoteSize: payload.quoteSize, block0Fee: unknown(event.commitment),
        price: payload.price === undefined ? unknown(event.commitment) : observed(event, payload.price),
        side: payload.side === undefined ? unknown(event.commitment) : observed(event, payload.side),
        pool: event.pool === undefined ? unknown(event.commitment) : observed(event, event.pool) });
      break;
    case "pump-trade": {
      if (!venue?.decodeTrade) {
        unsupported(track, event, "No registered trade log decoder");
        break;
      }
      const trade = venue.decodeTrade(event, Buffer.from(payload.dataHex, "hex"));
      appendTrade(track, event, { id: event.id, blockTime: event.blockTime, baseSize: trade.baseSize,
        quoteSize: trade.quoteSize, price: unknown(event.commitment),
        side: trade.side === undefined ? unknown(event.commitment) : observed(event, trade.side),
        block0Fee: optionalField(event, trade.block0Fee, "Field absent from decoded trade layout"),
        pool: event.pool === undefined ? unknown(event.commitment) : observed(event, event.pool) });
      break;
    }
    case "holders":
      track.holderSnapshot = observed(event, holderFact(event, payload), "truncated");
      track.holderSnapshotReference = observed(event, payload.snapshotReference, "truncated");
      break;
  }
}

/** Rebuild the read model from a detached synthetic event snapshot, never mutate source/storage. */
export function projectEvents(source: EventSource, registry: VenueRegistry = createVenueRegistry()): Projection {
  if (source.synthetic !== true) throw new Error("Only synthetic fixture replay is supported");
  const snapshot = source.read();
  if (!Array.isArray(snapshot)) throw new Error("Expected a fixture event array");
  const input = structuredClone(snapshot);
  const bindings = new Map<ProjectId, string>();
  const projects = new Map<ProjectId, { id: ProjectId; confirmed: WorkingTrack; finalized: WorkingTrack }>();
  const projectsByMint = new Map<string, ProjectId>();
  const { events, streamCoverage } = prepareReplay(input);
  for (const event of events) {
    const key = JSON.stringify([event.chain, event.mint]);
    if ((bindings.has(event.projectId) && bindings.get(event.projectId) !== key) ||
        (projectsByMint.has(key) && projectsByMint.get(key) !== event.projectId)) {
      throw new Error("Conflicting stable project identity: " + event.projectId);
    }
    bindings.set(event.projectId, key);
    projectsByMint.set(key, event.projectId);
    let project = projects.get(event.projectId);
    if (!project) {
      project = {id: event.projectId, confirmed: emptyTrack("confirmed"), finalized: emptyTrack("finalized")};
      projects.set(event.projectId, project);
    }
    fold(project[event.commitment], event, registry.get(event.programId));
  }
  return { synthetic: true, projects, streamCoverage };
}
