import { isDeepStrictEqual } from "node:util";
import { canonicalEventId, compareEvents, dedupe, orderEvents } from "@bark/stream";
import { partitionKey, prepareReplay, streamCoverageOf, type StreamCoverage } from "./coverage.js";
import type { CanonicalTokenId, PoolId, ProjectId, Timestamp, EvidenceReference } from "@bark/project";
import type { LaunchStage } from "@bark/lifecycle";
import { assertFixtureEvent, type Commitment, type EventSource, type FixtureEvent } from "./source.js";
import { type Observation, type Observed, observed, unknown, unavailable } from "./observations.js";
import { createVenueRegistry, type VenueRegistry, type VenueDefinition, type CurveFact, type PoolFact, type SwapState, decodeVenueInstruction, migrationDestination, type VenueInstructionIdentity, type DecodedTradeFact } from "./accounts.js";
import { holderFact, type HolderFact } from "./holders.js";

export interface TradeFact {
  readonly id: string;
  readonly blockTime: number;
  /** Occurrence ordering, not a transaction-success assertion. Legacy facts may lack it. */
  readonly signature?: string;
  readonly eventIndex?: number;
  readonly transactionIndex?: number;
  readonly baseSize: bigint;
  readonly quoteSize: bigint;
  /** Raw quote units are denominated only when the trade identifies their mint. */
  readonly quoteMint?: string;
  readonly price: Observation<number>;
  readonly side: Observation<"buy" | "sell">;
  readonly pool: Observation<string>;
  readonly block0Fee: Observation<bigint>;
  readonly extension?: NonNullable<DecodedTradeFact["extension"]>;
  /** Supplied or decoded participant. Absence is unknown. */
  readonly trader?: string;
}

/** Pool existence and successor identity are separate evidence. Native pool
 * mint ordering is not the project's base/quote orientation. */
export interface PoolIdentityEvidence {
  readonly kind: "pool-account" | "pool-initialization";
  readonly poolId: string;
  readonly programId: string;
  readonly slot: number;
  readonly signature: string;
  readonly baseMint: string | null;
  readonly quoteMint: string | null;
  readonly layoutVersion: string | number | null;
  readonly mintOrder?: string;
}
interface SuppliedMigrationIdentity {
  readonly kind: "migration";
  readonly layoutVersion: "synthetic-supplied";
  readonly programId: string; // destination in the legacy synthetic envelope
  readonly slot: number;
  readonly signature: string;
  readonly curveId: string;
  readonly poolId: string;
  readonly baseMint: string;
  readonly quoteMint: null;
  /** Explicit fixture participant only; no authority or effect inferred. */
  readonly actorAddress?: string;
}
export type MigrationIdentityEvidence = VenueInstructionIdentity | SuppliedMigrationIdentity;
export type PoolLink = {
  readonly poolId: string;
  readonly poolProgramId: string;
  readonly poolEvidence: Observed<PoolIdentityEvidence>;
} & (
  | { readonly status: "unlinked"; readonly migrationEvidence: null }
  | { readonly status: "linked"; readonly migrationEvidence: Observed<MigrationIdentityEvidence> }
);

/** Fields in one independent observation track; no confirmed -> finalized fallback. */
export interface ProjectTrack {
  /** Explicit synthetic launch record; current fee recipients are not creator attribution. */
  readonly launch: Observation<{ readonly creatorAddress: string; readonly createdAt: number }>;
  readonly tokenId: Observation<CanonicalTokenId>;
  readonly stage: Observation<LaunchStage>;
  readonly curveId: Observation<string>;
  readonly curveState: Observation<CurveFact>;
  readonly curveProgramId: Observation<string>;
  readonly poolId: Observation<PoolId>;
  readonly poolState: Observation<PoolFact>;
  readonly poolProgramId: Observation<string>;
  /** Explicit successor linkage, distinguished from legacy pool-existence fields. */
  readonly poolLinks: readonly PoolLink[];
  readonly migrationObservations: readonly Observed<MigrationIdentityEvidence>[];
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
type WorkingTrack = Omit<Mutable<ProjectTrack>, "tradeHistory" | "evidenceReferences" | "unavailableEvents" | "poolLinks" | "migrationObservations"> & {
  tradeHistory: Observation<Observed<TradeFact>[]>;
  evidenceReferences: Observed<EvidenceReference>[];
  unavailableEvents: Observation<string>[];
  poolLinks: PoolLink[];
  migrationObservations: Observed<MigrationIdentityEvidence>[];
};

function emptyTrack(commitment: Commitment): WorkingTrack {
  return {
    launch: unknown(commitment), tokenId: unknown(commitment), stage: unknown(commitment), curveId: unknown(commitment),
    curveState: unknown(commitment), curveProgramId: unknown(commitment), poolId: unknown(commitment),
    poolState: unknown(commitment), poolProgramId: unknown(commitment), migrationTime: unknown(commitment),
    poolLinks: [], migrationObservations: [], swapState: unknown(commitment), createdAtSlot: unknown(commitment), taxExemptCreator: unknown(commitment),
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
function poolAccountEvidence(event: FixtureEvent, address: string, fact: PoolFact): PoolIdentityEvidence {
  let baseMint: string | null = null, quoteMint: string | null = null, layoutVersion: string | number | null = null;
  let mintOrder = "unknown";
  switch (fact.venue) {
    case "pumpswap": baseMint = fact.baseMint; quoteMint = fact.quoteMint; mintOrder = "base-quote"; break;
    case "meteora-damm-v2": baseMint = fact.tokenAMint; quoteMint = fact.tokenBMint;
      layoutVersion = fact.layoutVersion; mintOrder = "token-a-b"; break;
    case "raydium-cpmm": baseMint = fact.token0Mint; quoteMint = fact.token1Mint; mintOrder = "token-0-1"; break;
  }
  return {kind: "pool-account", poolId: address, programId: event.programId, slot: event.slot, signature: event.signature,
    baseMint, quoteMint, layoutVersion, mintOrder};
}

function samePair(left: Pick<PoolIdentityEvidence, "baseMint" | "quoteMint">, right: Pick<PoolIdentityEvidence, "baseMint" | "quoteMint">): boolean {
  return left.baseMint !== null && left.quoteMint !== null && left.baseMint !== left.quoteMint &&
    ((left.baseMint === right.baseMint && left.quoteMint === right.quoteMint) ||
     (left.baseMint === right.quoteMint && left.quoteMint === right.baseMint));
}
function observePool(track: WorkingTrack, event: FixtureEvent, value: PoolIdentityEvidence): void {
  const entry: PoolLink = {status: "unlinked", poolId: value.poolId, poolProgramId: value.programId,
    poolEvidence: observed(event, value), migrationEvidence: null};
  const index = track.poolLinks.findIndex(pool => pool.poolId === value.poolId && pool.poolProgramId === value.programId);
  if (index === -1) track.poolLinks.push(entry);
  else {
    const prior = track.poolLinks[index]!.poolEvidence.value;
    if (prior.baseMint !== null && value.baseMint !== null && !samePair(prior, value)) {
      throw new Error("Conflicting decoded pool mint pair in " + event.id);
    }
    // Preserve the most recent observed identity, without replacing a known
    // mint pair with an adapter that lacks the pair.
    if (value.baseMint !== null || prior.baseMint === null) track.poolLinks[index] = entry;
  }
}

/** Join only explicitly named route, curve, pool and mint pair on this
 * project/commitment. No mint-only or threshold/status-based inference.
 * Multiple conflicting destinations are unresolved rather than first-wins.
 * A decoded instruction occurrence alone cannot establish execution success. */
function linkObservedPools(track: WorkingTrack): void {
  const curveId = track.curveId;
  const curveProgramId = track.curveProgramId;
  const curveState = track.curveState;
  const raw = track.migrationObservations.filter(entry => {
    const migration = entry.value;
    if (migration.layoutVersion === "synthetic-supplied" || curveId.status !== "observed" ||
        curveProgramId.status !== "observed" || curveState.status !== "observed" ||
        migration.curveId !== curveId.value || migration.programId !== curveProgramId.value) return false;
    const curve = curveState.value;
    if (curve.venue === "meteora-dbc") return migration.baseMint === curve.baseMint;
    if (curve.venue === "raydium-launchlab") return migration.baseMint === curve.baseMint && migration.quoteMint === curve.quoteMint;
    return false;
  });
  const destinations = new Set(raw.map(({value}) => JSON.stringify([migrationDestination(value.programId), value.poolId, value.baseMint, value.quoteMint])));
  track.poolLinks = track.poolLinks.map(pool => {
    // Previous synthetic fixtures supply an explicit pre-normalized link,
    // distinct from instruction-derived evidence; preserve that contract.
    const supplied = track.migrationObservations.find(({value}) => value.layoutVersion === "synthetic-supplied" &&
      value.programId === pool.poolProgramId && value.poolId === pool.poolId);
    const decoded = destinations.size === 1 ? raw.find(({value}) =>
      migrationDestination(value.programId) === pool.poolProgramId && value.poolId === pool.poolId &&
      samePair(pool.poolEvidence.value, value) &&
      (pool.poolEvidence.value.kind === "pool-initialization"
        ? pool.poolEvidence.slot === value.slot && pool.poolEvidence.value.signature === value.signature
        : pool.poolEvidence.slot >= value.slot)) : undefined;
    const migrationEvidence = decoded ?? supplied;
    return migrationEvidence ? {...pool, status: "linked", migrationEvidence} : pool;
  });
  // For instruction-only observations keep the existing generic pool fields
  // available when a unique matching successor is established. Never replace
  // a separately observed pool account or pretend an initialization decoded
  // the pool state. Link evidence is the authoritative read-identity relation.
  const linked = track.poolLinks.filter(pool => pool.status === "linked");
  if (linked.length === 1 && track.poolId.status === "unknown" && track.tokenId.status === "observed") {
    const pool = linked[0]!;
    track.poolId = {...pool.poolEvidence, value: {chain: track.tokenId.value.chain, address: pool.poolId}};
    track.poolProgramId = {...pool.poolEvidence, value: pool.poolProgramId};
  }
}
function appendTrade(track: WorkingTrack, event: FixtureEvent, trade: TradeFact): void {
  const previous = track.tradeHistory.status === "observed" ? track.tradeHistory.value : [];
  previous.push(observed(event, { ...trade, signature: event.signature, eventIndex: event.index,
    ...(event.transactionIndex === undefined ? {} : {transactionIndex: event.transactionIndex}) }));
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
    case "launch": {
      const fact = {creatorAddress: payload.creatorAddress, createdAt: event.blockTime};
      if (track.launch.status === "observed" && (track.launch.value.creatorAddress !== fact.creatorAddress ||
          track.launch.value.createdAt !== fact.createdAt)) throw new Error("Conflicting launch observation");
      track.launch = observed(event, fact);
      break;
    }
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
          track.createdAtSlot = optionalField(event, decoded.block0.createdAtSlot, "Field absent or raw-only in decoded curve layout; F3 pending");
          track.taxExemptCreator = optionalField(event, decoded.block0.taxExemptCreator, "Field absent or raw-only in decoded curve layout; F3 pending");
        }
      } else if (decoded.kind === "pool") {
        if (event.pool !== undefined && event.pool !== payload.address) throw new Error("Pool account/address mismatch");
        attachPool(track, event, payload.address);
        track.poolState = observed(event, decoded.value);
        observePool(track, event, poolAccountEvidence(event, payload.address, decoded.value));
        track.swapState = decoded.swapState !== undefined ? observed(event, decoded.swapState) :
          unavailable(event, decoded.swapStateUnavailable ?? "No swap pause evidence in decoded pool");
      } else {
        track.globalBlock0TaxBps = optionalField(event, decoded.block0TaxBps, "Field absent or raw-only in decoded global layout; F3 pending");
        track.globalMinConfigurableCreatorFeeBps = optionalField(event, decoded.minConfigurableCreatorFeeBps, "Field absent or raw-only in decoded global layout; F3 pending");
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
      track.migrationObservations.push(observed(event, {kind: "migration", layoutVersion: "synthetic-supplied",
        programId: event.programId, slot: event.slot, signature: event.signature,
        curveId: payload.fromCurve, poolId: event.pool!, baseMint: event.mint, quoteMint: null,
        ...(payload.actorAddress === undefined ? {} : {actorAddress: payload.actorAddress})}));
      track.migrationTime = observed(event, new Date(event.blockTime * 1000).toISOString());
      track.stage = observed(event, "graduated");
      break;
    case "venue-instruction": {
      const result = decodeVenueInstruction(event, payload, venue);
      if (result.status === "unsupported") {
        unsupported(track, event, result.reason);
      } else if (result.value.kind === "migration") {
        track.migrationObservations.push(observed(event, result.value));
      } else {
        const {kind: _kind, ...identity} = result.value;
        observePool(track, event, {...identity, kind: "pool-initialization"});
      }
      break;
    }
    case "trade":
      appendTrade(track, event, { id: event.id, blockTime: event.blockTime,
        baseSize: payload.baseSize, quoteSize: payload.quoteSize, block0Fee: unknown(event.commitment),
        ...(payload.quoteMint === undefined ? {} : {quoteMint: payload.quoteMint}),
        ...(payload.trader === undefined ? {} : {trader: payload.trader}),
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
        ...(trade.quoteMint === undefined ? {} : {quoteMint: trade.quoteMint}),
        ...(trade.trader === undefined ? {} : {trader: trade.trader}),
        side: trade.side === undefined ? unknown(event.commitment) : observed(event, trade.side),
        ...(trade.extension === undefined ? {} : {extension: trade.extension}),
        block0Fee: optionalField(event, trade.block0Fee, "Field absent or raw-only in decoded trade layout; F3 pending"),
        pool: event.pool === undefined ? unknown(event.commitment) : observed(event, event.pool) });
      break;
    }
    case "holders":
      track.holderSnapshot = observed(event, holderFact(event, payload), "truncated");
      track.holderSnapshotReference = observed(event, payload.snapshotReference, "truncated");
      break;
  }
}

function readSnapshot(source: EventSource): readonly FixtureEvent[] {
  if (source.synthetic !== true) throw new Error("Only synthetic fixture replay is supported");
  const snapshot = source.read();
  if (!Array.isArray(snapshot)) throw new Error("Expected a fixture event array");
  return snapshot;
}

/** Rebuild the read model from a detached synthetic event snapshot, never mutate source/storage. */
export function projectEvents(source: EventSource, registry: VenueRegistry = createVenueRegistry()): Projection {
  const { events, streamCoverage } = prepareReplay(structuredClone(readSnapshot(source)));
  return { synthetic: true, projects: foldProjects(events, registry), streamCoverage };
}

type WorkingProject = { id: ProjectId; confirmed: WorkingTrack; finalized: WorkingTrack };
const tokenKey = (event: FixtureEvent) => JSON.stringify([event.chain, event.mint]);

/** Fold deduplicated events in replay order. The projects come out in the order of their first event. */
function foldProjects(events: readonly FixtureEvent[], registry: VenueRegistry): Map<ProjectId, WorkingProject> {
  const bindings = new Map<ProjectId, string>();
  const projects = new Map<ProjectId, WorkingProject>();
  const projectsByMint = new Map<string, ProjectId>();
  for (const event of events) {
    const key = tokenKey(event);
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
  for (const project of projects.values()) {
    linkObservedPools(project.confirmed);
    linkObservedPools(project.finalized);
  }
  return projects;
}

/** Why an update folded every project. It names what comparing two snapshots shows, not the cause.
 * - `first-projection`: there was nothing to compare with.
 * - `reorganisation`: a known event changed its slot, block time or transaction position.
 * - `removal`: a known event is gone.
 * - `unknown-change`: anything else, such as other facts for a known event or another delivery order. */
export type ProjectionRebuildReason = "first-projection" | "reorganisation" | "removal" | "unknown-change";
export type ProjectionUpdate = {
  /** Equal to `projectEvents` over the same snapshot. The projects are deeply frozen, because later
   * updates share those that gained nothing. The map and the coverage list belong to the caller. */
  readonly projection: Projection;
  /** The projects folded in this update, in ascending order of ID. */
  readonly reprojected: readonly ProjectId[];
} & (
  | { readonly mode: "incremental"; readonly rebuildReason: null }
  | { readonly mode: "full"; readonly rebuildReason: ProjectionRebuildReason }
);

interface ReplayedPartition {
  readonly events: readonly FixtureEvent[];
  readonly coverage: StreamCoverage;
}
interface ReplayedProject {
  readonly events: readonly FixtureEvent[];
  readonly token: string;
  readonly project: ProjectState;
}
/** What the next update is compared with. It never leaves this module and is replaced, not edited. */
interface Replayed {
  /** Detached events in delivery order, repeats included. */
  readonly input: readonly FixtureEvent[];
  /** The event that counts for each ID of a partition: the first one delivered. */
  readonly counted: ReadonlyMap<string, FixtureEvent>;
  /** By partition key, ascending. Events are deduplicated and in replay order, here and per project. */
  readonly partitions: ReadonlyMap<string, ReplayedPartition>;
  /** In the order of their first event. */
  readonly projects: ReadonlyMap<ProjectId, ReplayedProject>;
}

const compareText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
/** The order of `prepareReplay`. One ID in two partitions ties. Then the partition key decides. */
const compareReplay = (a: FixtureEvent, b: FixtureEvent) => compareEvents(a, b) || compareText(partitionKey(a), partitionKey(b));
const countedKey = (event: FixtureEvent) => JSON.stringify([event.chain, event.commitment, canonicalEventId(event)]);

function grouped<K>(events: readonly FixtureEvent[], keyOf: (event: FixtureEvent) => K): Map<K, FixtureEvent[]> {
  const groups = new Map<K, FixtureEvent[]>();
  for (const event of events) {
    const key = keyOf(event), group = groups.get(key);
    if (group) group.push(event);
    else groups.set(key, [event]);
  }
  return groups;
}
function countedEvents(input: readonly FixtureEvent[]): Map<string, FixtureEvent> {
  const counted = new Map<string, FixtureEvent>();
  for (const event of input) {
    const key = countedKey(event);
    if (!counted.has(key)) counted.set(key, event);
  }
  return counted;
}

/** Copy plain data all the way down and freeze the copy. A venue decoder may return an object it keeps,
 * so the original is neither frozen nor shared. Other objects cannot be made safe to share: refuse them. */
function frozenCopy<T>(value: T): T {
  if (typeof value === "function") throw new TypeError("Only plain projection data can be kept");
  if (typeof value !== "object" || value === null) return value;
  const list = Array.isArray(value);
  if (!list && Object.getPrototypeOf(value) !== Object.prototype) throw new TypeError("Only plain projection data can be kept");
  const copy = (list ? [...value] : {...value}) as Record<string, unknown>;
  for (const key of Object.keys(copy)) copy[key] = frozenCopy(copy[key]);
  return Object.freeze(copy) as T;
}
const keptPartition = (events: readonly FixtureEvent[], coverage: StreamCoverage): ReplayedPartition =>
  ({events, coverage: frozenCopy(coverage)});
const keptProject = (events: readonly FixtureEvent[], project: ProjectState): ReplayedProject =>
  ({events, token: tokenKey(events[0]!), project: frozenCopy(project)});

function replayAll(input: readonly FixtureEvent[], counted: ReadonlyMap<string, FixtureEvent>,
  { events, streamCoverage }: ReturnType<typeof prepareReplay>, folded: ReadonlyMap<ProjectId, ProjectState>): Replayed {
  const byPartition = grouped(events, partitionKey), byProject = grouped(events, event => event.projectId);
  return {input, counted,
    partitions: new Map(streamCoverage.map(coverage => {
      const key = partitionKey(coverage);
      return [key, keptPartition(byPartition.get(key)!, coverage)];
    })),
    projects: new Map([...folded].map(([id, project]) => [id, keptProject(byProject.get(id)!, project)]))};
}

/** Add the new events of a snapshot to a kept replay and fold only their projects. Null when the
 * snapshot is not just the kept one plus new events. Null too when a new event displaces one that counted. */
function extendReplay(kept: Replayed, snapshot: readonly FixtureEvent[], registry: VenueRegistry):
  { readonly replayed: Replayed; readonly reprojected: readonly ProjectId[] } | null {
  const input: FixtureEvent[] = [];
  /** Where each new event stands, and how many kept events were delivered before it. */
  const added: { readonly at: number; readonly after: number }[] = [];
  let matched = 0;
  for (const event of snapshot) {
    const known = kept.input[matched];
    if (known !== undefined && isDeepStrictEqual(known, event)) {
      input.push(known);
      matched++;
    } else {
      added.push({at: input.length, after: matched});
      input.push(event);
    }
  }
  if (matched < kept.input.length) return null;
  if (added.length === 0) return {replayed: kept, reprojected: []};

  const detached = structuredClone(added.map(({at}) => input[at]!));
  const counted = new Map(kept.counted);
  const fresh: FixtureEvent[] = [];
  let delivered: Map<FixtureEvent, number> | undefined;
  for (const [position, {at, after}] of added.entries()) {
    const event = detached[position]!;
    assertFixtureEvent(event);
    input[at] = event;
    const key = countedKey(event), previous = counted.get(key);
    if (previous === undefined) {
      counted.set(key, event);
      fresh.push(...dedupe([event]) as FixtureEvent[]); // Gives a legacy ID its canonical form.
      continue;
    }
    if (delivered === undefined) {
      delivered = new Map();
      for (const [index, item] of kept.input.entries()) if (!delivered.has(item)) delivered.set(item, index);
    }
    // The first copy counts. If this one comes before the kept copy, the kept one stops counting.
    if ((delivered.get(previous) ?? -1) >= after) return null;
  }

  const partitions = new Map(kept.partitions);
  for (const [key, events] of grouped(fresh, partitionKey)) {
    const ordered = orderEvents([...partitions.get(key)?.events ?? [], ...events]);
    partitions.set(key, keptPartition(ordered, streamCoverageOf(ordered)));
  }
  const projects = new Map(kept.projects);
  const touched = grouped(fresh, event => event.projectId);
  for (const [id, events] of touched) {
    const ordered = [...projects.get(id)?.events ?? [], ...events].sort(compareReplay);
    projects.set(id, keptProject(ordered, foldProjects(ordered, registry).get(id)!));
  }
  // Two projects that claim one mint conflict. The full rebuild names the right one.
  if (new Set([...projects.values()].map(({token}) => token)).size !== projects.size) return null;
  return {
    replayed: {input, counted,
      partitions: new Map([...partitions].sort(([a], [b]) => compareText(a, b))),
      projects: new Map([...projects].sort(([, a], [, b]) => compareReplay(a.events[0]!, b.events[0]!)))},
    reprojected: [...touched.keys()].sort(compareText),
  };
}

function rebuildReason(before: ReadonlyMap<string, FixtureEvent>, after: ReadonlyMap<string, FixtureEvent>): ProjectionRebuildReason {
  let removed = false;
  for (const [key, known] of before) {
    const event = after.get(key);
    if (event === undefined) removed = true;
    else if (event.slot !== known.slot || event.blockTime !== known.blockTime ||
      // A position that only becomes known, or is no longer reported, does not move the event.
      (event.transactionIndex !== undefined && known.transactionIndex !== undefined &&
        event.transactionIndex !== known.transactionIndex)) return "reorganisation";
  }
  return removed ? "removal" : "unknown-change";
}

/** The same projection as `projectEvents`, kept up to date over growing snapshots of one synthetic source.
 *
 * Each update takes the complete snapshot, not a claim about what changed, and compares it with the
 * last one. If that only gained events, just their projects are folded again, each from all of its events.
 * Late events and new repeats are fine. A reorganisation, a removal or any change this cannot explain
 * folds every project. A refused snapshot throws what `projectEvents` throws. The next update then still
 * starts from the last accepted one.
 *
 * It keeps the last snapshot and its projection in memory. Use one per source. */
export class IncrementalDiscoveryProjection {
  private readonly registry: VenueRegistry;
  private kept: Replayed | null = null;
  private reasonWithoutKept: ProjectionRebuildReason = "first-projection";

  /** The registry is copied: kept projects stay true only to the decoders that made them. */
  constructor(registry: VenueRegistry = createVenueRegistry()) {
    this.registry = new Map([...registry].map(([id, venue]) => [id, {...venue, accounts: {...venue.accounts}}]));
  }

  update(source: EventSource): ProjectionUpdate {
    const snapshot = readSnapshot(source);
    if (this.kept !== null) {
      let extended: ReturnType<typeof extendReplay> = null;
      try { extended = extendReplay(this.kept, snapshot, this.registry); }
      catch { /* The rebuild below meets the same bad event, and reports the first one in replay order. */ }
      if (extended !== null) {
        this.kept = extended.replayed;
        return {projection: keptProjection(this.kept), mode: "incremental", rebuildReason: null, reprojected: extended.reprojected};
      }
    }
    return this.rebuild(snapshot);
  }

  private rebuild(snapshot: readonly FixtureEvent[]): ProjectionUpdate {
    const input = structuredClone(snapshot);
    const prepared = prepareReplay(input);
    const folded = foldProjects(prepared.events, this.registry);
    const counted = countedEvents(input);
    const reason = this.kept === null ? this.reasonWithoutKept : rebuildReason(this.kept.counted, counted);
    let projection: Projection = {synthetic: true, projects: folded, streamCoverage: prepared.streamCoverage};
    try {
      this.kept = replayAll(input, counted, prepared, folded);
      projection = keptProjection(this.kept);
    } catch {
      // A custom decoder returned something that cannot be shared. Hand out this rebuild and keep nothing.
      this.kept = null;
      this.reasonWithoutKept = "unknown-change";
    }
    return {projection, mode: "full", rebuildReason: reason, reprojected: [...folded.keys()].sort(compareText)};
  }
}

function keptProjection({ projects, partitions }: Replayed): Projection {
  return {synthetic: true, projects: new Map([...projects].map(([id, {project}]) => [id, project])),
    streamCoverage: [...partitions.values()].map(({coverage}) => coverage)};
}
