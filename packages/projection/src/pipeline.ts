import { isDeepStrictEqual } from "node:util";
import { MAX_LIMIT } from "@bark/api";
import { PUMP_PROGRAM_ID } from "@bark/pumpfun";
import { PUMPSWAP_PROGRAM_ID } from "@bark/pumpswap";
import { METEORA_DBC_PROGRAM_ID, METEORA_DAMM_V2_PROGRAM_ID } from "@bark/bags";
import { RAYDIUM_LAUNCHLAB_PROGRAM_ID, RAYDIUM_CPMM_PROGRAM_ID } from "@bark/venues";
import { canonicalEventId, compareEvents, dedupe, orderEvents, slotGaps, type EventEnvelope, type SlotRange } from "@bark/stream";
import { evidence, type Evidence } from "@bark/evidence";
import { currentRequestId, newRequestId, withRequestId, type PipelineHealth } from "@bark/telemetry";
import type { ProjectId } from "@bark/project";
import { assertFixtureEvent, assertFixtureMetadata, type Commitment, type EventSource, type FixtureEvent, type FixtureObservation } from "./source.js";
import { createVenueRegistry, decodeVenueInstruction, type VenueDefinition, type VenueRegistry } from "./accounts.js";
import { holderFact, liveHolderFact, readTransactionBalances } from "./holders.js";
import { IncrementalDiscoveryProjection, projectEvents, type Projection } from "./projection.js";
import { discover, summarizeDiscoveryCoverage, type DiscoveryCoverageSummary, type DiscoveryRow } from "./discovery.js";
import { observePipeline, PipelineObserver, type ObservedPipelineTip } from "./pipeline-observer.js";
import { frozen } from "./projection-live-balances.js";
import { liveTradeFromIndexer, type LiveTradeRefusal } from "./indexer-adapter.js";
import {
  decodedFacts, isOver, readMarketBatch, type DecodedTransaction, type LiveMarketPrograms, type LiveMarketsPort,
} from "./multi-market-port.js";
import {
  addChange, assertLive, compareAge, isSlot, joinCopies, joinTrades, liveChain, liveProjectId, liveTrack,
  liveTradeLists, liveTradeView, mergeSlotRanges, readGaps, replayPosition, transactionCopy, type LiveBalanceChange, type LiveChain, type LiveDelivery,
  type LiveHole, type LiveNetwork, type LiveObservation, type LiveProject, type LiveReadModel, type LiveTrackInput, type LiveTradeBatch,
  type LiveTradeLists, type LiveTradeRecord, type LiveTradeView, type LiveTransactionCopy, type LiveTransactionReading,
} from "./projection-live-trade-pipeline.js";

export type ProgramDecoder = "pumpfun" | "pumpswap" | "meteora-dbc" | "meteora-damm-v2" | "raydium-launchlab" | "raydium-cpmm";
export interface ProgramConfig {
  readonly programId: string;
  readonly venue: ProgramDecoder;
  readonly decoder: ProgramDecoder;
  readonly enabled: boolean;
}
export type ProgramRegistry = ReadonlyMap<string, ProgramConfig>;
const reference: readonly ProgramConfig[] = [
  {programId: PUMP_PROGRAM_ID.toString(), venue: "pumpfun", decoder: "pumpfun", enabled: true},
  {programId: PUMPSWAP_PROGRAM_ID.toString(), venue: "pumpswap", decoder: "pumpswap", enabled: true},
  {programId: METEORA_DBC_PROGRAM_ID, venue: "meteora-dbc", decoder: "meteora-dbc", enabled: true},
  {programId: METEORA_DAMM_V2_PROGRAM_ID, venue: "meteora-damm-v2", decoder: "meteora-damm-v2", enabled: true},
  {programId: RAYDIUM_LAUNCHLAB_PROGRAM_ID, venue: "raydium-launchlab", decoder: "raydium-launchlab", enabled: true},
  {programId: RAYDIUM_CPMM_PROGRAM_ID, venue: "raydium-cpmm", decoder: "raydium-cpmm", enabled: true},
];
const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const slot = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const compareText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

/** Only the existing pinned decoder/program pairs are selectable. No dynamic imports or
 * decoder selection based on unrecognized account bytes. Programs omitted from config are unknown. */
export function parseProgramRegistry(config: unknown): ProgramRegistry {
  if (!Array.isArray(config)) throw new Error("Expected program registry array");
  const result = new Map<string, ProgramConfig>();
  for (const row of config) {
    if (!object(row) || typeof row.enabled !== "boolean" || !text(row.programId)) throw new Error("Invalid program registry entry");
    const known = reference.find(item => item.programId === row.programId);
    if (!known || row.venue !== known.venue || row.decoder !== known.decoder || result.has(known.programId)) {
      throw new Error("Unrecognized, mismatched or duplicate program registry entry");
    }
    result.set(known.programId, {...known, enabled: row.enabled});
  }
  return result;
}
export function createProgramRegistry(): ProgramRegistry {
  return parseProgramRegistry(reference);
}
function registryEntries(registry: ProgramRegistry): readonly ProgramConfig[] {
  const entries = [...parseProgramRegistry([...registry.values()]).values()].sort((a, b) => compareText(a.programId, b.programId));
  if (entries.some(entry => registry.get(entry.programId)?.programId !== entry.programId)) throw new Error("Mismatched program registry key");
  return entries;
}

const failureReasons = [
  "invalid-fixture-payload", "venue-source-mismatch", "unsupported-account-decoder",
  "unsupported-trade-decoder", "unsupported-migration-destination", "account-decode-failed",
  "trade-decode-failed", "holder-decode-failed", "unsupported-venue-instruction", "venue-instruction-decode-failed",
  "projection-conflict",
] as const;
export type DecoderFailureReason = typeof failureReasons[number];
export type PipelineRecord =
  | { readonly sourceId: string; readonly event: FixtureEvent; readonly status: "decoded" }
  | { readonly sourceId: string; readonly event: FixtureObservation; readonly status: "quarantined"; readonly reason: DecoderFailureReason }
  | { readonly sourceId: string; readonly event: FixtureObservation; readonly status: "unknown-program" | "disabled-program" };
export interface PipelineCheckpoint {
  readonly sourceId: string;
  readonly chain: string;
  readonly programId: string;
  /** Last processed finalized observation slot of this bounded synthetic snapshot, not a
   * statement about finalized or complete chain history. Unknown slot intervals stay visible. */
  readonly lastFinalizedSlot: number;
}
export interface PipelineWindow extends SlotRange {
  readonly sourceId: string;
  readonly scope: "synthetic-fixture-snapshot";
}
export interface PipelineState {
  readonly version: 1;
  readonly records: readonly PipelineRecord[];
  readonly checkpoints: readonly PipelineCheckpoint[];
  readonly windows: readonly PipelineWindow[];
  /** A data directory is bound to the decoder configuration that classified its durable inputs. */
  readonly programs: readonly ProgramConfig[] | null;
}
export interface PipelineStore {
  /** Return a detached snapshot. Malformed or unreadable durable state must throw. */
  load(): PipelineState;
  /** On success the entire detached snapshot must be durable; failure must throw. Single writer.
   * runPipeline passes a deeply frozen snapshot: copy it before making any change. */
  save(state: PipelineState): void;
}
export function emptyPipelineState(): PipelineState {
  return {version: 1, records: [], checkpoints: [], windows: [], programs: null};
}
const recordPartition = (row: PipelineRecord) => JSON.stringify([row.sourceId, row.event.chain, row.event.commitment]);
const recordKey = (row: PipelineRecord) => JSON.stringify([recordPartition(row), canonicalEventId(row.event)]);
const projectionKey = (event: FixtureObservation) => JSON.stringify([event.chain, event.commitment, canonicalEventId(event)]);

/** Whether two observations of one event agree. An observation timestamp may repeat and a block
 * position may become known later. Neither is a competing event fact. */
function sameFacts(previous: FixtureObservation, current: FixtureObservation): boolean {
  return previous.slot === current.slot && previous.blockTime === current.blockTime &&
    previous.projectId === current.projectId && previous.mint === current.mint &&
    previous.programId === current.programId && previous.pool === current.pool &&
    (previous.transactionIndex === undefined || current.transactionIndex === undefined || previous.transactionIndex === current.transactionIndex) &&
    isDeepStrictEqual(previous.payload, current.payload);
}
/** Standalone stream dedupe uses first-wins. A conflicting finalized observation cannot be
 * silently treated as a retry here, since it might move a checkpoint to the wrong slot. */
function assertCompatibleFinalizedObservation(previous: FixtureObservation, current: FixtureObservation): void {
  if (previous.commitment !== "finalized" || current.commitment !== "finalized") return;
  if (!sameFacts(previous, current)) throw new Error("Conflicting finalized event observation");
}
const checkpointKey = (row: Pick<PipelineCheckpoint, "sourceId"|"chain"|"programId">) => JSON.stringify([row.sourceId, row.chain, row.programId]);
const recordCheckpointKey = (row: PipelineRecord) => checkpointKey({sourceId: row.sourceId, chain: row.event.chain, programId: row.event.programId});
const backingKey = (checkpoint: string, at: number) => JSON.stringify([checkpoint, at]);

type WindowIndex = ReadonlyMap<string, readonly PipelineWindow[]>;
/** Each source's windows, ascending by `from`. Equal starts keep their delivery order. */
function windowsBySource(windows: readonly PipelineWindow[]): WindowIndex {
  const index = new Map<string, PipelineWindow[]>();
  for (const window of windows) {
    const rows = index.get(window.sourceId);
    if (rows) rows.push(window);
    else index.set(window.sourceId, [window]);
  }
  for (const rows of index.values()) rows.sort((a, b) => a.from - b.from);
  return index;
}
/** First position in `0..length` where `reached` holds. It must never turn false again. */
function firstPosition(length: number, reached: (position: number) => boolean): number {
  let low = 0, high = length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (reached(middle)) high = middle;
    else low = middle + 1;
  }
  return low;
}
/** The window that holds a slot, both ends included. Needs canonical (disjoint) windows: only
 * the last one starting at or below the slot can then hold it. */
function windowAt(index: WindowIndex, sourceId: string, at: number): PipelineWindow | undefined {
  const rows = index.get(sourceId) ?? [];
  const candidate = rows[firstPosition(rows.length, position => rows[position]!.from > at) - 1];
  return candidate && at <= candidate.to ? candidate : undefined;
}

/** Snapshots that passed the full check, each with the finalized slots that can back a checkpoint.
 * Only `sealSnapshot` and `sealCheckpoints` add entries, always for deeply frozen data. A mutable
 * state is never remembered, since it can change after its check. */
const sealed = new WeakMap<object, ReadonlySet<string>>();

/** Freeze a detached snapshot all the way down, or return false and change nothing. A Map,
 * Date or typed array in a quarantined payload stays mutable when frozen, so it cannot be sealed.
 * Walks with a set, not recursion: a cloned payload may be cyclic or very deep. */
function freezeSnapshot(root: object): boolean {
  const found = new Set<object>([root]);
  for (const item of found) {
    if (!Array.isArray(item) && Object.getPrototypeOf(item) !== Object.prototype) return false;
    for (const child of Object.values(item)) {
      if (typeof child === "object" && child !== null) found.add(child);
    }
  }
  for (const item of found) Object.freeze(item);
  return true;
}
/** Check a state that this module alone holds. If it can be frozen, later checks of it are free. */
function sealSnapshot(state: PipelineState): PipelineState {
  const backed = checkSnapshot(state);
  if (freezeSnapshot(state)) sealed.set(state, backed);
  return state;
}
/** The same sealed records, windows and programs with new checkpoints: check only those. */
function sealCheckpoints(state: PipelineState, checkpoints: readonly PipelineCheckpoint[]): PipelineState {
  const next: PipelineState = {...state, checkpoints};
  const backed = sealed.get(state);
  if (!backed) return sealSnapshot(next);
  checkCheckpoints(checkpoints, backed);
  if (freezeSnapshot(checkpoints)) sealed.set(Object.freeze(next), backed);
  return next;
}

/** Revalidate the durable schema and the event-before-checkpoint invariant on every restart.
 * Stale checkpoints are valid (crash after records were saved); checkpoints without a durable
 * finalized record at their slot are not. Never silently start an empty stream on corruption.
 * A deeply frozen snapshot that already passed cannot have changed, so it is not walked again. */
export function validatePipelineState(value: unknown): asserts value is PipelineState {
  if (!object(value) || !sealed.has(value)) checkSnapshot(value);
}
/** The full check. Returns the finalized slots that can back a checkpoint. */
function checkSnapshot(value: unknown): ReadonlySet<string> {
  if (!object(value) || value.version !== 1 || !Array.isArray(value.records) ||
      !Array.isArray(value.checkpoints) || !Array.isArray(value.windows) ||
      (value.programs !== null && !Array.isArray(value.programs))) throw new Error("Invalid pipeline state");
  const state = value as unknown as PipelineState;
  if (state.programs === null && (state.records.length || state.checkpoints.length || state.windows.length)) {
    throw new Error("Pipeline state missing its program registry");
  }
  const registry = state.programs === null ? new Map<string, ProgramConfig>() : parseProgramRegistry(state.programs);
  const windowKeys = new Set<string>();
  for (const w of state.windows) {
    if (!object(w) || !text(w.sourceId) || w.scope !== "synthetic-fixture-snapshot" || !slot(w.from) || !slot(w.to) || w.from > w.to) {
      throw new Error("Invalid pipeline window");
    }
    const key = JSON.stringify([w.sourceId, w.from, w.to]);
    if (windowKeys.has(key)) throw new Error("Duplicate pipeline window");
    windowKeys.add(key);
  }
  const examined = windowsBySource(state.windows);
  for (const rows of examined.values()) {
    for (let index = 1; index < rows.length; index++) {
      if (rows[index]!.from - rows[index - 1]!.to <= 1) throw new Error("Noncanonical pipeline windows");
    }
  }
  const keys = new Set<string>();
  const backed = new Set<string>();
  const projected = new Map<string, FixtureObservation>();
  for (const row of state.records) {
    if (!object(row) || !text(row.sourceId)) throw new Error("Invalid pipeline record");
    // The event check starts with the metadata check, so a decoded record needs only the former.
    if (row.status === "decoded") assertFixtureEvent(row.event);
    else assertFixtureMetadata(row.event);
    const entry = registry.get(row.event.programId);
    switch (row.status) {
      case "decoded":
        if (!entry?.enabled) throw new Error("Decoded record without enabled program");
        break;
      case "quarantined":
        if (!entry?.enabled || !failureReasons.includes(row.reason)) throw new Error("Invalid decoder quarantine");
        break;
      case "unknown-program":
        if (entry) throw new Error("Unknown-program record names configured program");
        break;
      case "disabled-program":
        if (!entry || entry.enabled) throw new Error("Disabled-program record lacks disabled program");
        break;
      default: throw new Error("Invalid pipeline record status");
    }
    const key = recordKey(row);
    const shared = projectionKey(row.event);
    const previous = projected.get(shared);
    if (previous) assertCompatibleFinalizedObservation(previous, row.event);
    else projected.set(shared, row.event);
    if (keys.has(key) || !windowAt(examined, row.sourceId, row.event.slot)) {
      throw new Error("Duplicate or unexamined pipeline record");
    }
    keys.add(key);
    if (row.event.commitment === "finalized") backed.add(backingKey(recordCheckpointKey(row), row.event.slot));
  }
  checkCheckpoints(state.checkpoints, backed);
  return backed;
}
function checkCheckpoints(checkpoints: readonly PipelineCheckpoint[], backed: ReadonlySet<string>): void {
  const checkpointKeys = new Set<string>();
  for (const cp of checkpoints) {
    if (!object(cp) || !text(cp.sourceId) || !text(cp.chain) || !text(cp.programId) || !slot(cp.lastFinalizedSlot)) throw new Error("Invalid pipeline checkpoint");
    const key = checkpointKey(cp);
    if (checkpointKeys.has(key) || !backed.has(backingKey(key, cp.lastFinalizedSlot))) throw new Error("Checkpoint lacks durable finalized event");
    checkpointKeys.add(key);
  }
}

function quarantine(sourceId: string, event: FixtureObservation, reason: DecoderFailureReason): PipelineRecord {
  return {sourceId, event, status: "quarantined", reason};
}
/** The event sources that may name each venue's program. */
const venueSources: Readonly<Record<ProgramDecoder, readonly EventEnvelope["source"][]>> = {
  "pumpfun": ["pumpfun"], "pumpswap": ["pumpswap"], "meteora-dbc": ["meteora", "bags"], "meteora-damm-v2": ["meteora", "bags"],
  "raydium-launchlab": ["raydium"], "raydium-cpmm": ["raydium"],
};
function matchingSource(config: ProgramConfig, event: FixtureObservation): boolean {
  return venueSources[config.venue].includes(event.source);
}
/** Decode the supplied account/log with the same existing decoders the projector uses. A
 * deterministic event failure is recorded, not thrown into the persistence/scheduler lane. */
export function decodePipelineEvent(sourceId: string, event: FixtureObservation, registry: ProgramRegistry,
  venue: VenueDefinition | undefined = createVenueRegistry().get(event.programId)): PipelineRecord {
  const entry = registry.get(event.programId);
  // Decide admission before examining any payload, including holder and migration observations.
  if (!entry) return {sourceId, event, status: "unknown-program"};
  if (!entry.enabled) return {sourceId, event, status: "disabled-program"};
  if (!matchingSource(entry, event)) return quarantine(sourceId, event, "venue-source-mismatch");
  try { assertFixtureEvent(event); } catch { return quarantine(sourceId, event, "invalid-fixture-payload"); }
  const payload = event.payload;
  switch (payload.type) {
    case "account": {
      const decode = venue?.accounts[payload.accountKind];
      if (!decode) return quarantine(sourceId, event, "unsupported-account-decoder");
      try {
        if (decode(event, payload).kind !== payload.accountKind ||
            (payload.accountKind === "pool" && event.pool !== undefined && event.pool !== payload.address)) {
          return quarantine(sourceId, event, "account-decode-failed");
        }
      } catch { return quarantine(sourceId, event, "account-decode-failed"); }
      break;
    }
    case "pump-trade":
      if (!venue?.decodeTrade) return quarantine(sourceId, event, "unsupported-trade-decoder");
      try { venue.decodeTrade(event, Buffer.from(payload.dataHex, "hex")); }
      catch { return quarantine(sourceId, event, "trade-decode-failed"); }
      break;
    case "holders":
      try { holderFact(event, payload); } catch { return quarantine(sourceId, event, "holder-decode-failed"); }
      break;
    case "venue-instruction":
      try {
        if (decodeVenueInstruction(event, payload, venue).status === "unsupported") {
          return quarantine(sourceId, event, "unsupported-venue-instruction");
        }
      } catch { return quarantine(sourceId, event, "venue-instruction-decode-failed"); }
      break;
    case "migration":
      if (venue?.role !== "pool") return quarantine(sourceId, event, "unsupported-migration-destination");
      break;
    case "launch": case "stage": case "trade": break; // Explicit supplied facts, not computed prices or outcomes.
  }
  return {sourceId, event, status: "decoded"};
}

/** First durable observation wins per source, chain and commitment. Stream canonicalization
 * upgrades legacy occurrence IDs; orderEvents provides deterministic replay order. */
export function normalizePipelineRecords(input: readonly PipelineRecord[]): PipelineRecord[] {
  const partitions = new Map<string, PipelineRecord[]>();
  for (const row of input) {
    const key = recordPartition(row);
    const bucket = partitions.get(key) ?? [];
    bucket.push(row);
    partitions.set(key, bucket);
  }
  const result: PipelineRecord[] = [];
  for (const key of [...partitions.keys()].sort(compareText)) {
    const bucket = partitions.get(key)!;
    const byId = new Map<string, PipelineRecord>();
    for (const row of bucket) {
      const id = canonicalEventId(row.event);
      if (!byId.has(id)) byId.set(id, row);
    }
    for (const event of orderEvents(dedupe(bucket.map(row => row.event)))) {
      // The spread in @bark/stream's canonicalization preserves fixture metadata.
      const row = byId.get(event.id)!;
      result.push({...row, event} as PipelineRecord);
    }
  }
  return result;
}

export interface CoverageSlotRange extends SlotRange {
  readonly sourceId: string;
  readonly chain: string;
  readonly commitment: Commitment;
}
export interface ProjectCoverage {
  readonly status: "partial";
  /** Requested input scan windows for this source and project; not examined chain blocks. */
  readonly examinedSlotRanges: readonly CoverageSlotRange[];
  /** Actual envelope windows, separate from the requested window boundaries. */
  readonly observedSlotRanges: readonly CoverageSlotRange[];
  readonly gaps: readonly (CoverageSlotRange & { readonly status: "unknown"; readonly reason: "no-observation" | "unexamined-input-range" })[];
  readonly decoderFailures: Readonly<Partial<Record<DecoderFailureReason, number>>>;
  readonly truncatedHolderSnapshots: number;
  readonly unknownPrograms: number;
  readonly disabledPrograms: number;
}
export interface PipelineResult {
  readonly synthetic: true;
  readonly projection: Projection;
  readonly coverage: ReadonlyMap<ProjectId, Evidence<ProjectCoverage>>;
  readonly records: readonly PipelineRecord[];
  readonly checkpoints: readonly PipelineCheckpoint[];
  readonly unknownPrograms: Readonly<Record<string, number>>;
  readonly disabledPrograms: Readonly<Record<string, number>>;
  readonly discovery: { readonly confirmed: readonly DiscoveryRow[]; readonly finalized: readonly DiscoveryRow[] };
  /** TODO(frontier: F4): a synthetic migration link is not authoritative lifecycle finality. */
  readonly lifecycleFinality: null;
}

function countPrograms(records: readonly PipelineRecord[], status: "unknown-program" | "disabled-program"): Readonly<Record<string, number>> {
  const counts = new Map<string, number>();
  for (const row of records) {
    if (row.status === status) counts.set(row.event.programId, (counts.get(row.event.programId) ?? 0) + 1);
  }
  return Object.fromEntries(counts);
}

/** Visibility follows received, identifiable envelope slots, including failed decode inputs;
 * this deliberately is not a count of slots containing successful trades or completed history. */
export function reportPipelineCoverage(records: readonly PipelineRecord[], windows: readonly PipelineWindow[] = []): ReadonlyMap<ProjectId, Evidence<ProjectCoverage>> {
  const projects = new Map<ProjectId, PipelineRecord[]>();
  for (const row of records) {
    const bucket = projects.get(row.event.projectId) ?? [];
    bucket.push(row);
    projects.set(row.event.projectId, bucket);
  }
  const requestedBySource = windowsBySource(windows);
  const coverage = new Map<ProjectId, Evidence<ProjectCoverage>>();
  for (const [projectId, rows] of projects) {
    const partitions = new Map<string, PipelineRecord[]>();
    const failures: Partial<Record<DecoderFailureReason, number>> = {};
    let truncated = 0, unknown = 0, disabled = 0, examined = 0, lastObservedAt = -Infinity;
    for (const row of rows) {
      const key = recordPartition(row);
      const bucket = partitions.get(key) ?? [];
      bucket.push(row);
      partitions.set(key, bucket);
      if (row.status === "quarantined") failures[row.reason] = (failures[row.reason] ?? 0) + 1;
      if (row.status === "decoded" && row.event.payload.type === "holders") truncated++;
      if (row.status === "unknown-program") unknown++;
      if (row.status === "disabled-program") disabled++;
      lastObservedAt = Math.max(lastObservedAt, Date.parse(row.event.observedAt) / 1000);
    }
    const examinedSlotRanges: CoverageSlotRange[] = [];
    const observedSlotRanges: CoverageSlotRange[] = [];
    const gaps: (CoverageSlotRange & {status: "unknown"; reason: "no-observation" | "unexamined-input-range"})[] = [];
    for (const bucket of partitions.values()) {
      const events = orderEvents(bucket.map(row => row.event));
      const first = events[0]!;
      const scope = {sourceId: bucket[0]!.sourceId, chain: first.chain, commitment: first.commitment};
      observedSlotRanges.push({...scope, from: first.slot, to: events[events.length - 1]!.slot});
      const requested = requestedBySource.get(scope.sourceId) ?? [];
      // When used standalone without a recorded scan window, only the observed envelope
      // extent is available. A scan window is not evidence of finalized chain completeness.
      const ranges = requested.length ? requested : [{from: first.slot, to: events[events.length - 1]!.slot}];
      let previous: SlotRange | undefined;
      for (const {from, to} of ranges) {
        if (previous && from - previous.to > 1) {
          gaps.push({...scope, from: previous.to + 1, to: from - 1, status: "unknown", reason: "unexamined-input-range"});
        }
        previous = {from, to};
        examinedSlotRanges.push({...scope, from, to});
        // Events are in slot order, so a range is one slice. Caller-supplied windows may overlap.
        const within = events.slice(firstPosition(events.length, position => events[position]!.slot >= from),
          firstPosition(events.length, position => events[position]!.slot > to));
        const addGap = (gap: SlotRange) => gaps.push({...scope, ...gap, status: "unknown" as const, reason: "no-observation" as const});
        if (within.length === 0) { addGap({from, to}); continue; }
        if (within[0]!.slot > from) addGap({from, to: within[0]!.slot - 1});
        for (const gap of slotGaps(within)) addGap(gap);
        const last = within[within.length - 1]!.slot;
        if (last < to) addGap({from: last + 1, to});
      }
      examined += new Set(events.map(event => event.slot)).size;
    }
    coverage.set(projectId, evidence<ProjectCoverage>("fact", "synthetic-project-index-coverage",
      {state: "observed", value: {status: "partial", examinedSlotRanges, observedSlotRanges, gaps, decoderFailures: failures,
        truncatedHolderSnapshots: truncated, unknownPrograms: unknown, disabledPrograms: disabled}},
      {source: "synthetic fixture replay", observedAt: lastObservedAt >= 0 ? lastObservedAt : null, coverage: {examined, total: null}, confidence: null}));
  }
  return coverage;
}

/** `discover` builds and sorts one row per project it is given, on each call. Following its
 * cursor over the whole projection repeats that work for each page. So order the projects once
 * and split them into page-sized projections. Joined, the pages give the same rows and order. */
function discoveryPages(projection: Projection): readonly Projection[] {
  const ordered = [...projection.projects].sort(([a], [b]) => compareText(a, b));
  const pages: Projection[] = [];
  for (let start = 0; start < ordered.length; start += MAX_LIMIT) {
    pages.push({...projection, projects: new Map(ordered.slice(start, start + MAX_LIMIT))});
  }
  return pages.length ? pages : [projection];
}
function allRows(pages: readonly Projection[], commitment: Commitment): readonly DiscoveryRow[] {
  return pages.flatMap(page => discover(page, {commitment, sort: "projectId", limit: MAX_LIMIT}).items);
}

function assertSameRegistry(state: PipelineState, registry: ProgramRegistry): void {
  const entries = registryEntries(registry);
  if (state.programs !== null && JSON.stringify(registryEntries(parseProgramRegistry(state.programs))) !== JSON.stringify(entries)) {
    throw new Error("Program registry differs from durable pipeline registry; use a separate data directory");
  }
}
function checkedState(store: PipelineStore, registry: ProgramRegistry): PipelineState {
  const state = sealSnapshot(structuredClone(store.load()));
  assertSameRegistry(state, registry);
  return state;
}

/** Projects a complete event snapshot. Every implementation gives the result of `projectEvents`. */
type Projector = (events: readonly FixtureEvent[]) => Projection;
const fullProjector = (venues: VenueRegistry): Projector => events => projectEvents({synthetic: true, read: () => events}, venues);
const enabledVenues = (registry: ProgramRegistry): VenueRegistry =>
  new Map([...createVenueRegistry()].filter(([id]) => registry.get(id)?.enabled));

/** The pure, detached read model folds only decoded records. Same decoders used at ingest
 * rebuild immutable observations, never create a trade or graduation from a missing result. */
export function buildPipelineReadModel(state: PipelineState, registry: ProgramRegistry): PipelineResult {
  return readModel(state, registry, fullProjector(enabledVenues(registry)));
}
function readModel(state: PipelineState, registry: ProgramRegistry, project: Projector): PipelineResult {
  validatePipelineState(state);
  assertSameRegistry(state, registry);
  const records = structuredClone(state.records);
  const projection = project(records.flatMap(row => row.status === "decoded" ? [row.event] : []));
  const pages = discoveryPages(projection);
  return {synthetic: true, projection, records, checkpoints: structuredClone(state.checkpoints),
    coverage: reportPipelineCoverage(records, state.windows), unknownPrograms: countPrograms(records, "unknown-program"),
    disabledPrograms: countPrograms(records, "disabled-program"),
    discovery: {confirmed: allRows(pages, "confirmed"), finalized: allRows(pages, "finalized")}, lifecycleFinality: null};
}
export function readPipeline(store: PipelineStore, registry: ProgramRegistry): PipelineResult {
  return buildPipelineReadModel(checkedState(store, registry), registry);
}

export interface PipelineDiscoveryCoverageSummary extends DiscoveryCoverageSummary {
  /** Projects with an unread event at this commitment and no decoded event at all, in ID order. They have
   * no row and `projects` does not count them. While there is one, `coverage` is never "complete". */
  readonly projectsWithoutRow: readonly ProjectId[];
}
/** `summarizeDiscoveryCoverage` for all rows of a pipeline result at one commitment. Quarantined, unknown-program
 * and disabled-program records never reach the projection. Its rows cannot show them. Here such a record,
 * at any slot, keeps its project from being complete. `result.coverage` has the reasons, but for both
 * commitments together. */
export function summarizePipelineDiscoveryCoverage(result: PipelineResult, commitment: Commitment,
  options: { readonly window?: SlotRange } = {}): PipelineDiscoveryCoverageSummary {
  if (result.synthetic !== true) throw new Error("Only explicit synthetic pipeline results are supported");
  if (commitment !== "confirmed" && commitment !== "finalized") throw new Error("Explicit commitment required");
  const unread = new Set<ProjectId>();
  for (const row of result.records) {
    if (row.status !== "decoded" && row.event.commitment === commitment) unread.add(row.event.projectId);
  }
  const summary = summarizeDiscoveryCoverage(result.discovery[commitment], {window: options.window, unread});
  for (const row of summary.rows) unread.delete(row.id);
  const projectsWithoutRow = [...unread].sort(compareText);
  return {...summary, projectsWithoutRow,
    coverage: projectsWithoutRow.length > 0 && summary.coverage === "complete" ? "partial" : summary.coverage};
}

export interface PipelineOptions extends SlotRange {
  /** Stable caller-provided identity of one bounded fixture source, not a provider URL. */
  readonly sourceId: string;
  /** Optional explicitly observed finalized source tip. Absent means slot lag is unknown. */
  readonly observedTip?: ObservedPipelineTip;
  /** Keep the same observer across runs to expose local checkpoint age and state. */
  readonly telemetry?: PipelineObserver;
}

function addWindow(windows: readonly PipelineWindow[], window: PipelineWindow): readonly PipelineWindow[] {
  const ordered = [...windows, window].sort((a, b) => compareText(a.sourceId, b.sourceId) || a.from - b.from || a.to - b.to);
  const merged: PipelineWindow[] = [];
  for (const item of ordered) {
    const previous = merged[merged.length - 1];
    if (previous?.sourceId === item.sourceId && item.from - previous.to <= 1) {
      merged[merged.length - 1] = {...previous, to: Math.max(previous.to, item.to)};
    } else merged.push(item);
  }
  return merged;
}
function advanceCheckpoints(records: readonly PipelineRecord[], existing: readonly PipelineCheckpoint[], windows: readonly PipelineWindow[]): PipelineCheckpoint[] {
  const checkpoints = new Map(existing.map(cp => [checkpointKey(cp), cp]));
  const finalized = new Map<string, PipelineRecord[]>();
  for (const row of records) {
    if (row.event.commitment !== "finalized") continue;
    const key = recordCheckpointKey(row);
    const group = finalized.get(key) ?? [];
    group.push(row);
    finalized.set(key, group);
  }
  const examined = windowsBySource(windows);
  for (const [key, group] of finalized) {
    const first = group[0]!;
    const previous = checkpoints.get(key);
    const anchor = previous?.lastFinalizedSlot ?? group.reduce((minimum, row) => Math.min(minimum, row.event.slot), first.event.slot);
    const window = windowAt(examined, first.sourceId, anchor);
    if (!window) throw new Error("Finalized event lacks an examined source window");
    // A disjoint requested window may contribute durable records, but cannot advance a
    // prior checkpoint across an unexamined interval. A later scan can bridge the interval.
    let last = anchor;
    for (const row of group) if (row.event.slot <= window.to && row.event.slot >= window.from) last = Math.max(last, row.event.slot);
    checkpoints.set(key, {sourceId: first.sourceId, chain: first.event.chain, programId: first.event.programId, lastFinalizedSlot: last});
  }
  return [...checkpoints.values()].sort((a,b) => compareText(checkpointKey(a), checkpointKey(b)));
}

/** The projector reports a contradicted identity only by message, and each of those starts with this
 * word. Any other failure says nothing about an event. It aborts the run and quarantines nothing. */
const isIdentityConflict = (error: unknown): boolean => error instanceof Error && error.message.startsWith("Conflicting ");

/** Quarantine, in place, the incoming events that contradict a known curve, pool, launch or mint
 * identity. Without this, a single one of them discards the whole run for all projects.
 *
 * The outcome is that of a sequential rule on top of the saved records. Take the decoded incoming
 * events by project, in ascending order of project ID. Admit a project's events together if they
 * project. If not, admit them one by one in replay order and quarantine each one that conflicts.
 * Saved records are never quarantined here. If they conflict among themselves, the run fails.
 *
 * The identity checks compare events in pairs, so no part of a set that projects can conflict.
 * Bisection can thus find k conflicting projects out of P with about k log P projections. If all n
 * events of a project conflict, it takes up to 2n.
 *
 * Only the first projection, of all incoming events, uses `first`. The later ones try parts of them. */
function isolateIdentityConflicts(saved: readonly PipelineRecord[], incoming: PipelineRecord[], venues: VenueRegistry, first: Projector): void {
  const full = fullProjector(venues);
  const project = (candidates: readonly PipelineRecord[], using = full): void => {
    // Decoded records name only enabled programs. The read model's map of enabled venues
    // therefore gives the same lookups as this full one.
    using(normalizePipelineRecords([...saved, ...candidates]).flatMap(row => row.status === "decoded" ? [row.event] : []));
  };
  const conflicts = (candidates: readonly PipelineRecord[], using = full): boolean => {
    try { project(candidates, using); } catch (error) {
      if (isIdentityConflict(error)) return true;
      throw error;
    }
    return false;
  };
  if (!incoming.some(row => row.status === "decoded") || !conflicts(incoming, first)) return;
  project([]);

  // Replay keeps one copy of an event that several sources report: that of the source sorting first.
  // So an incoming copy with other facts can hide a saved event, and with it a conflict.
  const copies = saved.filter(row => row.status === "decoded")
    .map(row => ({key: projectionKey(row.event), row})).sort((a, b) => compareText(a.key, b.key));
  const hidesSaved = incoming.map(row => {
    const key = projectionKey(row.event);
    for (let i = firstPosition(copies.length, position => copies[position]!.key >= key); copies[i]?.key === key; i++) {
      const copy = copies[i]!.row;
      if (compareText(recordPartition(row), recordPartition(copy)) < 0 && !sameFacts(copy.event, row.event)) return true;
    }
    return false;
  });

  const at = (position: number): PipelineRecord => incoming[position]!;
  const ordered = incoming.flatMap((row, position) => row.status === "decoded" ? [position] : [])
    .sort((a, b) => compareText(at(a).event.projectId, at(b).event.projectId) ||
      compareEvents(at(a).event, at(b).event) || compareText(recordPartition(at(a)), recordPartition(at(b))));
  const projects: number[][] = [];
  for (const position of ordered) {
    const group = projects[projects.length - 1];
    if (group && at(group[0]!).event.projectId === at(position).event.projectId) group.push(position);
    else projects.push([position]);
  }

  let admitted: readonly PipelineRecord[] = [];
  let isolated = 0;
  /** Apply the rule to consecutive units, either whole projects or the single events of one project.
   * `failing` says that `admitted` plus all these units is already known to conflict. */
  const settle = (units: readonly (readonly number[])[], failing: boolean): void => {
    // Projecting together proves every step of the rule, unless a later unit hides a saved event.
    if (!failing && !units.slice(1).some(unit => unit.some(position => hidesSaved[position]))) {
      const candidates = [...admitted, ...units.flatMap(unit => unit.map(at))];
      if (!conflicts(candidates)) { admitted = candidates; return; }
      failing = true;
    }
    if (units.length > 1) {
      const middle = Math.floor(units.length / 2), before = isolated;
      settle(units.slice(0, middle), false);
      // If the first half was admitted whole, the second half completes the set that already failed.
      settle(units.slice(middle), failing && isolated === before);
    } else if (units[0]!.length > 1) {
      settle(units[0]!.map(position => [position]), true);
    } else {
      const position = units[0]![0]!;
      incoming[position] = quarantine(at(position).sourceId, at(position).event, "projection-conflict");
      isolated++;
    }
  };
  settle(projects, true);
}

/** Source -> decode -> normalized durable records -> checkpoint -> projection/discovery. The
 * scope is a detached synthetic snapshot, not proof of a contiguous finalized chain prefix.
 * A retry skips durable event identities (including quarantines); a newly discovered identity
 * below a checkpoint is still processed, rather than silently discarded as an old slot. */
export function runPipeline(source: EventSource<EventEnvelope, true>, store: PipelineStore, registry: ProgramRegistry, options: PipelineOptions): PipelineResult {
  return observedRun(source, store, registry, options);
}
function observedRun(source: EventSource<EventEnvelope, true>, store: PipelineStore, registry: ProgramRegistry, options: PipelineOptions, project?: Projector): PipelineResult {
  const observer = options.telemetry ?? new PipelineObserver();
  return withRequestId(currentRequestId() ?? newRequestId(), () => {
    observePipeline(() => observer.started());
    try {
      const result = processPipeline(source, store, registry, options, observer, project);
      observePipeline(() => observer.completed(result, options));
      return result;
    } catch (error) {
      observePipeline(() => observer.failed());
      throw error;
    }
  });
}

function processPipeline(source: EventSource<EventEnvelope, true>, store: PipelineStore, callerRegistry: ProgramRegistry, options: PipelineOptions, observer: PipelineObserver, shared?: Projector): PipelineResult {
  if (source.synthetic !== true) throw new Error("Only synthetic fixture replay is supported; real-data admission not established");
  if (!text(options.sourceId) || !slot(options.from) || !slot(options.to) || options.from > options.to) throw new Error("Invalid pipeline source or slot range");
  // A caller-owned Map can change during source.read() or store/observer
  // callbacks. Use the same validated, detached registry for the entire run.
  const registry = parseProgramRegistry(registryEntries(callerRegistry));
  const project = shared ?? fullProjector(enabledVenues(registry));
  const state = checkedState(store, registry);
  const snapshot = structuredClone(source.read());
  if (!Array.isArray(snapshot)) throw new Error("Expected a fixture event array");
  observePipeline(() => observer.stage("source", snapshot.length));
  const venues = createVenueRegistry();
  const durable = new Map(state.records.map(row => [recordKey(row), row.event]));
  const incoming: PipelineRecord[] = [];
  let duplicates = 0;
  for (const raw of snapshot) {
    // An invalid outer envelope cannot be attributed to a source/program or slot. Reject it
    // before any write, rather than manufacturing quarantine metadata or a checkpoint.
    assertFixtureMetadata(raw);
    if (raw.slot < options.from || raw.slot > options.to) continue;
    const key = JSON.stringify([JSON.stringify([options.sourceId, raw.chain, raw.commitment]), canonicalEventId(raw)]);
    const previous = durable.get(key);
    if (previous) {
      assertCompatibleFinalizedObservation(previous, raw);
      duplicates++;
      continue; // Covers both the checkpointed prefix and any durable pre-checkpoint suffix.
    }
    incoming.push(decodePipelineEvent(options.sourceId, raw, registry, venues.get(raw.programId)));
    durable.set(key, raw);
  }
  observePipeline(() => observer.stage("deduplicated", duplicates));
  isolateIdentityConflicts(state.records, incoming, venues, project);
  observePipeline(() => {
    // Aggregate the classified inputs once per stage and allowlisted venue,
    // not per program/address or per event. Never log quarantined payloads.
    const counts = new Map<PipelineRecord["status"], Map<ProgramDecoder | "unknown", number>>();
    for (const row of incoming) {
      const venue = reference.find(program => program.programId === row.event.programId)?.venue ?? "unknown";
      const bucket = counts.get(row.status) ?? new Map<ProgramDecoder | "unknown", number>();
      bucket.set(venue, (bucket.get(venue) ?? 0) + 1);
      counts.set(row.status, bucket);
    }
    for (const [stage, byVenue] of counts) {
      for (const [venue, count] of byVenue) observer.stage(stage, count, venue);
    }
  });
  const durableState = sealSnapshot({version: 1, programs: registryEntries(registry),
    windows: addWindow(state.windows, {sourceId: options.sourceId, from: options.from, to: options.to, scope: "synthetic-fixture-snapshot"}),
    records: normalizePipelineRecords([...state.records, ...incoming]), checkpoints: state.checkpoints});
  // Identity conflicts of incoming events are already isolated per event, as quarantined records.
  // Any other projection failure still fails closed here, before a state that the read model could
  // not rebuild is saved.
  readModel(durableState, registry, project);
  store.save(durableState); // AUD-002: records (including quarantine) before any new checkpoint.
  observePipeline(() => observer.stage("persisted", incoming.length));
  const checkpointed = sealCheckpoints(durableState, advanceCheckpoints(durableState.records, durableState.checkpoints, durableState.windows));
  store.save(checkpointed);
  observePipeline(() => {
    const previous = new Map(state.checkpoints.map(cp => [checkpointKey(cp), cp.lastFinalizedSlot]));
    const advanced = checkpointed.checkpoints.filter(cp => previous.get(checkpointKey(cp)) !== cp.lastFinalizedSlot).length;
    observer.checkpointed(advanced, checkpointed.checkpoints.length);
  });
  const result = readModel(checkedState(store, registry), registry, project);
  observePipeline(() => observer.stage("projected", result.records.filter(row => row.status === "decoded").length));
  return result;
}

export type ProjectionSubscriber = (result: PipelineResult) => void;

/** Local, single-writer subscription adapter around the existing durable pipeline.
 * No provider acquisition or concurrent datastore/event-bus decision (Q08/Q09).
 * A subscriber receives a detached, complete replacement snapshot, not a delta.
 * Replay and run are explicit host actions; no import-time I/O or polling.
 *
 * The feed keeps its last projection, so a run or replay folds only the projects that gained
 * events since then. Every result still comes from the snapshot in the store: records that
 * changed or disappeared there cause a full rebuild. Projects in a result are deeply frozen.
 */
export class ProjectionPipelineFeed {
  private readonly subscribers = new Set<ProjectionSubscriber>();
  private readonly registry: ProgramRegistry;
  private publishing = false;
  private lastObserver: PipelineObserver;
  private readonly project: Projector;

  constructor(private readonly store: PipelineStore, registry: ProgramRegistry, private readonly observer = new PipelineObserver()) {
    this.registry = parseProgramRegistry(registryEntries(registry));
    this.lastObserver = observer;
    const discovery = new IncrementalDiscoveryProjection(enabledVenues(this.registry));
    this.project = events => discovery.update({synthetic: true, read: () => events}).projection;
  }

  private read(): PipelineResult { return readModel(checkedState(this.store, this.registry), this.registry, this.project); }

  /** Most recent run observation; replay/publication is not checkpoint advancement. */
  status(): PipelineHealth { return this.lastObserver.status(); }

  /** Immediately replay the readable durable snapshot, then observe successful
   * runs/replays until unsubscribed. A failed initial callback is not registered.
   */
  subscribe(listener: ProjectionSubscriber): () => void {
    if (typeof listener !== "function" || this.subscribers.has(listener) || this.publishing)
      throw new Error("Invalid projection subscription");
    this.publishing = true;
    try {
      listener(this.read());
      this.subscribers.add(listener);
    } finally {
      this.publishing = false;
    }
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      this.subscribers.delete(listener);
    };
  }

  run(source: EventSource<EventEnvelope, true>, options: PipelineOptions): PipelineResult {
    return withRequestId(currentRequestId() ?? newRequestId(), () => this.publish(() => {
      this.lastObserver = options.telemetry ?? this.observer;
      return observedRun(source, this.store, this.registry, {...options, telemetry: this.lastObserver}, this.project);
    }));
  }

  replay(): PipelineResult {
    return this.publish(() => this.read());
  }

  private publish(read: () => PipelineResult): PipelineResult {
    if (this.publishing) throw new Error("Reentrant projection publication");
    this.publishing = true;
    try {
      // If pipeline persistence fails, no subscriber receives a new snapshot.
      const result = read();
      let failed = false;
      for (const listener of [...this.subscribers]) {
        if (!this.subscribers.has(listener)) continue;
        try { listener(structuredClone(result)); }
        catch { failed = true; }
      }
      // Durable pipeline state is already committed. Don't mask subscriber
      // failure as a successful publication; replay can recover the read model.
      if (failed) throw new Error("Durable projection available; subscriber update failed");
      return result;
    } finally {
      this.publishing = false;
    }
  }
}

/** Bounds on what one live feed keeps in memory. Each is a whole number of at least 1. */
export interface LiveProjectionLimits {
  /** A confirmed transaction that is not finalized this many slots later is dropped. A blockhash lasts about as long. */
  readonly maxUnfinalizedSlots: number;
  /** Unfinalized transactions, and separately finalized ones that are remembered to refuse late confirmed copies, and
   * decoded ones that wait for the delivery of their market. */
  readonly maxTransactions: number;
  readonly maxTokens: number;
  /** Trades that each track of a token shows. */
  readonly maxTradesPerToken: number;
  /** Token accounts, empty ones included, that each token keeps. */
  readonly maxAccountsPerToken: number;
  /** Reported slot ranges and, separately, missing transactions. */
  readonly maxGaps: number;
}
export const LIVE_PROJECTION_LIMITS: LiveProjectionLimits = Object.freeze({
  maxUnfinalizedSlots: 150, maxTransactions: 20_000, maxTokens: 1_000, maxTradesPerToken: 200, maxAccountsPerToken: 1_000, maxGaps: 1_000,
});

export interface LiveProjectionOptions {
  /** The cluster that every connected source reads. The source must check it, as `startLiveDevnetFeed` does. */
  readonly network: LiveNetwork;
  /** Programs that may supply trades. Default: every program that Bark has a decoder for. */
  readonly registry?: ProgramRegistry;
  readonly limits?: Partial<LiveProjectionLimits>;
  /** Epoch milliseconds, for the time of a live observation. A replay does not use it. */
  readonly now?: () => number;
  readonly telemetry?: PipelineObserver;
}

/** The two callbacks a live indexer needs. They can be passed on without their object. */
export interface LiveProjectionPort<Transaction, Outcome> {
  /** The given decoder. It also notes the token balances of the transaction for the commit that follows. */
  readonly decode: (transaction: Transaction) => Outcome;
  /** Take one finalized batch. It throws, and changes nothing, if the batch as a whole is not usable. */
  readonly commit: (batch: LiveTradeBatch) => void;
}

export interface LiveProjectionChange {
  /** New and changed tokens. */
  readonly changed: readonly ProjectId[];
  /** Tokens without any observation left, after a rollback, an expiry or a limit. */
  readonly removed: readonly ProjectId[];
}
export type LiveProjectionSubscriber = (model: LiveReadModel, change: LiveProjectionChange) => void;

/** Work done since the start. Unlike the read model, these counts grow with repeated deliveries. */
export interface LiveProjectionCounts {
  /** Transactions with a trade, counted once per delivery. */
  readonly transactions: number;
  /** Deliveries that added nothing, the copies refused below included. */
  readonly repeated: number;
  /** Events that no token shows, by reason. */
  readonly refused: Readonly<Record<LiveTradeRefusal | "failed-transaction", number>>;
  /** Confirmed copies that came after the finalized one. */
  readonly superseded: number;
  /** Confirmed copies dropped because they were not finalized in time or because of `maxTransactions`. */
  readonly expired: number;
  readonly rolledBack: number;
  /** Finalized copies refused because the transaction is final in another slot. */
  readonly contradictory: number;
  /** Copies refused for a token that `maxTokens` pushed out. */
  readonly forgotten: number;
  /** Transactions whose evidence the decoder could not read in full. */
  readonly incomplete: number;
  readonly subscriberFailures: number;
}
export interface LiveProjectionStatus {
  readonly network: LiveNetwork;
  readonly revision: number;
  readonly finalizedSlot: number | null;
  readonly tokens: number;
  readonly unfinalizedTransactions: number;
  readonly counts: LiveProjectionCounts;
}

/** When a trade was first seen, without the trade itself. */
type FirstSeen = Pick<LiveTradeRecord, "id" | "mint" | "observedAt">;

interface LiveToken {
  readonly trades: FinalizedTrades;
  /** Finalized balance changes by token account. */
  readonly accounts: Map<string, readonly LiveBalanceChange[]>;
  /** Unfinalized transactions that trade this token. */
  readonly unfinalized: Set<string>;
  lastSlot: number;
  /** Older trades were dropped, or may have been when the token itself was. */
  tradesDropped: boolean;
  /** The newest slot of an account that was dropped, or -1. Nothing older may add an account: it could be outdated.
   * So once this is set, an account with a balance can be missing. */
  accountFloor: number;
}

/** The finalized trades of one token, by id and also in replay order. `compareEvents` never calls two trades equal, so there is
 * only one such order, whatever came first. A new trade goes to its place in it, and the others stay as they are. */
class FinalizedTrades {
  private readonly byId = new Map<string, LiveTradeRecord>();
  /** Oldest first. */
  private readonly ordered: LiveTradeRecord[] = [];
  /** What the tracks show of them, until one changes. */
  private shown: LiveTradeLists | null = null;

  get size(): number { return this.ordered.length; }
  get(id: string): LiveTradeRecord | undefined { return this.byId.get(id); }

  /** Add a trade, or replace the one with its id. A block position that became known moves it. */
  set(trade: LiveTradeRecord): void {
    this.delete(trade.id);
    this.byId.set(trade.id, trade);
    this.ordered.splice(replayPosition(this.ordered, trade), 0, trade);
    this.shown = null;
  }
  delete(id: string): void {
    const trade = this.byId.get(id);
    if (!trade) return;
    this.byId.delete(id);
    this.ordered.splice(replayPosition(this.ordered, trade), 1);
    this.shown = null;
  }
  /** The first one that a limit drops. It is in the oldest slot, but block positions do not count for it. */
  oldest(): LiveTradeRecord | undefined {
    let oldest = this.ordered[0];
    for (let at = 1; oldest && this.ordered[at]?.slot === oldest.slot; at++) {
      if (compareAge(this.ordered[at]!, oldest) < 0) oldest = this.ordered[at]!;
    }
    return oldest;
  }
  /** The trades of one transaction. Most are new, so the search starts at the newest slot and ends below the slot of the
   * transaction. */
  of({signature, slot}: LiveTransactionCopy): readonly LiveTradeRecord[] {
    const found: LiveTradeRecord[] = [];
    for (let at = this.ordered.length - 1; at >= 0 && this.ordered[at]!.slot >= slot; at--) {
      const trade = this.ordered[at]!;
      if (trade.slot === slot && trade.signature === signature) found.push(trade);
    }
    return found;
  }
  lists(how: Pick<LiveTrackInput, "view" | "isCurve">): LiveTradeLists { return this.shown ??= liveTradeLists(this.ordered, how); }
}

/** A limit was reached: drop to nine tenths of it, so that the next drop takes a while. */
const keepBelow = (limit: number): number => Math.max(1, Math.floor(limit * 0.9));

/** Signatures by slot, with the slots in order. A limit, an expiry or a rollback then reads only the slots that it ends, not
 * the signatures that stay. A signature counts once in each of its slots. */
class SlotIndex {
  /** Every slot that has a signature, ascending. */
  private readonly slots: number[] = [];
  private readonly signatures = new Map<number, Set<string>>();
  private total = 0;

  get oldest(): number | undefined { return this.slots[0]; }
  get newest(): number | undefined { return this.slots[this.slots.length - 1]; }

  add(slot: number, signature: string): void {
    let here = this.signatures.get(slot);
    if (!here) {
      this.signatures.set(slot, here = new Set<string>());
      this.slots.splice(this.after(slot), 0, slot);
    }
    if (here.has(signature)) return;
    here.add(signature);
    this.total++;
  }
  delete(slot: number, signature: string): void {
    const here = this.signatures.get(slot);
    if (!here?.delete(signature)) return;
    this.total--;
    if (here.size === 0) this.take(slot - 1, slot);
  }
  /** Remove the slots after `above` up to `through`. Returns their signatures, each once. */
  take(above: number, through: number): ReadonlySet<string> {
    const taken = new Set<string>(), start = this.after(above);
    for (const slot of this.slots.splice(start, this.after(through) - start)) {
      const here = this.signatures.get(slot)!;
      this.signatures.delete(slot);
      this.total -= here.size;
      for (const signature of here) taken.add(signature);
    }
    return taken;
  }
  countAbove(slot: number): number {
    let count = 0;
    for (let position = this.after(slot); position < this.slots.length; position++) count += this.signatures.get(this.slots[position]!)!.size;
    return count;
  }
  /** Above `limit`, the newest slot that has to go so that at most `keepBelow` of it stay, or else -1. */
  cutoff(limit: number): number {
    if (this.total <= limit) return -1;
    let excess = this.total - keepBelow(limit), position = -1;
    while (excess > 0) excess -= this.signatures.get(this.slots[++position]!)!.size;
    return this.slots[position]!;
  }
  private after(slot: number): number { return firstPosition(this.slots.length, position => this.slots[position]! > slot); }
}

/**
 * Discovery, recent trades and holders of live devnet or localnet tokens, kept up to date by transaction.
 *
 * ```ts
 * const live = new LiveProjectionFeed({ network: "devnet" });
 * const pump = live.connect({ programId: PUMP_PROGRAM_ID.toString(), decode: decodePumpfunTransaction });
 * startLiveDevnetFeed({ cluster: "devnet", indexer: { source: "pumpfun", decode: pump.decode }, commit: pump.commit, ... });
 * discoverLive(live.read(), { commitment: "finalized" });
 * ```
 *
 * `observe` also takes confirmed transactions, and `rollback` removes those of an abandoned fork. `replay` takes
 * stored events.
 *
 * - The same observations give the same read model in any order, repeated or not. Only a limit can make
 *   the order matter. It then decides what is left out, and never makes a shown value wrong.
 * - The transaction is the unit. A finalized copy replaces every confirmed one, also when it has no trade.
 *   Among confirmed copies the newest slot counts, since a transaction can land again on another fork.
 * - After a rollback a transaction can be observed and shown again. So a source must report
 *   a rollback in its own order, after what the abandoned fork delivered and before what replaces it.
 * - A fact is as old as its first observation. A live one has the time of this process, a replayed one its block
 *   time. Of several observations of a trade in one slot the earliest time counts, also when finality comes later or
 *   comes first for the trade of another program. The balances of a transaction are never newer than its trades of that
 *   token, whichever program reported them.
 *
 * The state is in memory only. A new process must pass its stored events to `replay` before the source resumes from
 * a checkpoint. With `observe`, day-old trades would look new after every restart. Stored events have no token
 * balances, so holders stay unknown until new trades.
 */
export class LiveProjectionFeed {
  readonly synthetic = false as const;
  private readonly network: LiveNetwork;
  private readonly chain: LiveChain;
  private readonly registry: ProgramRegistry;
  private readonly limits: LiveProjectionLimits;
  private readonly now: () => number;
  private readonly observer: PipelineObserver | undefined;
  private readonly curves: ReadonlySet<string>;

  private readonly tokens = new Map<string, LiveToken>();
  /** Confirmed copies by signature, newest slot first. */
  private readonly unfinalized = new Map<string, readonly LiveTransactionCopy[]>();
  /** The slot of every copy in `unfinalized`. */
  private readonly unfinalizedSlots = new SlotIndex();
  /** The slot of each recently finalized transaction, and the programs that have delivered it: true if its reply was read too. */
  private readonly finalized = new Map<string, { readonly slot: number; readonly programs: Map<string, boolean> }>();
  /** The slot of every transaction in `finalized`. */
  private readonly finalizedSlots = new SlotIndex();
  /** For the transactions in `finalized`: the confirmed trades that were seen in that slot, by id. One delivery is about one
   * program but ends the confirmed copies of all. So the finalized trade of another program can still come. */
  private readonly firstSeen = new Map<string, Map<string, FirstSeen>>();
  private readonly projects = new Map<string, LiveProject>();
  /** The keys of `projects`, ascending. Only a token that joins or leaves changes them. */
  private readonly order: string[] = [];
  /** Records never change, so a token with one new trade reuses the views of all its others. */
  private readonly views = new WeakMap<LiveTradeRecord, LiveTradeView>();
  private readonly touched = new Set<string>();
  private gaps: readonly SlotRange[] = [];
  /** Missing transactions by signature, with the slot that each program named. One program cannot deliver for another. */
  private readonly missing = new Map<string, Map<string, number>>();
  private finalizedWindow: SlotRange | null = null;
  private finalizedSlot = -1;
  /** Confirmed copies at or below this slot are too old. */
  private horizon = -1;
  /** The newest slot of a token that was pushed out. Nothing older may bring a token back. */
  private tokenFloor = -1;
  private revision = 0;
  private stale = false;

  private readonly subscribers = new Set<LiveProjectionSubscriber>();
  private busy = false;
  private readonly counts = {
    transactions: 0, repeated: 0, superseded: 0, expired: 0, rolledBack: 0, contradictory: 0, forgotten: 0, incomplete: 0, subscriberFailures: 0,
    refused: {"invalid-event": 0, "unsupported-kind": 0, "venue-source-mismatch": 0, "failed-transaction": 0},
  };

  constructor(options: LiveProjectionOptions) {
    this.chain = liveChain(options.network);
    this.network = options.network;
    this.registry = parseProgramRegistry(registryEntries(options.registry ?? createProgramRegistry()));
    this.curves = new Set([...createVenueRegistry().values()].filter(venue => venue.role === "curve").map(venue => venue.programId));
    this.limits = {...LIVE_PROJECTION_LIMITS, ...options.limits};
    for (const [name, limit] of Object.entries(this.limits)) {
      if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("Live projection limit must be a positive whole number: " + name);
    }
    this.now = options.now ?? Date.now;
    this.observer = options.telemetry;
  }

  /** Callbacks for one finalized source of one program, in the form `startLiveDevnetFeed` of @bark/indexer takes. */
  connect<Transaction, Outcome>(source: { readonly programId: string; readonly decode: (transaction: Transaction) => Outcome }):
  LiveProjectionPort<Transaction, Outcome> {
    const {programId, decode} = source;
    this.program(programId);
    const readings: LiveReadings = new Map();
    return {
      decode: transaction => {
        assertLive(transaction, "transaction");
        const outcome = decode(transaction);
        if (readings.size < this.limits.maxTransactions) noteReading(readings, transaction);
        return outcome;
      },
      commit: batch => {
        assertLive(batch, "batch");
        this.accept("finalized", [deliveryOf(programId, batch, readings)], false);
        readings.clear();
      },
    };
  }

  /**
   * Callbacks for one `startMultiMarketFeed` of @bark/indexer, in either order of that feed.
   *
   * ```ts
   * const markets = live.connectMarkets({ pumpfun: { programId: PUMP_PROGRAM_ID.toString(), decode: decodePumpfunTransaction } });
   * startMultiMarketFeed({ cluster: "devnet", indexers: markets.indexers, commit: markets.commit, ... });
   * ```
   *
   * The token balances of a transaction stay until its own market delivers it. Above `maxTransactions` the oldest ones go, and
   * then nobody knows what those trades left in an account. `unreadTrades` counts them.
   */
  connectMarkets<Programs extends LiveMarketPrograms>(programs: Programs): LiveMarketsPort<Programs> {
    const lanes = Object.entries(programs as LiveMarketPrograms).map(([source, {programId, decode}]) =>
      ({source: source as EventEnvelope["source"], programId, decode: decode as (transaction: unknown) => unknown}));
    if (lanes.length === 0 || new Set(lanes.map(lane => lane.programId)).size < lanes.length) throw new Error("Live markets need programs, each with one source");
    if (lanes.some(({source, programId}) => !venueSources[this.program(programId).venue].includes(source))) throw new Error("Live program does not have this source");
    const waiting = new Map<string, DecodedTransaction>(); // The oldest first.
    const keyOf = (source: string, signature: string) => source + " " + signature;
    return {
      indexers: Object.fromEntries(lanes.map(({source, decode}) => [source, {decode: (transaction: unknown) => {
        assertLive(transaction, "transaction");
        const outcome = decode(transaction), reading = readTransactionBalances(transaction), facts = decodedFacts(transaction, outcome);
        if (!reading || !facts) return outcome;
        const {signature, slot} = reading, key = keyOf(source, signature), previous = waiting.get(key);
        if (previous) waiting.delete(key);
        else if (waiting.size >= this.limits.maxTransactions) waiting.delete(waiting.keys().next().value!);
        waiting.set(key, {source, signature, slot, ...facts, replies: withReading(previous?.replies ?? [], reading)});
        return outcome;
      }}])) as unknown as LiveMarketsPort<Programs>["indexers"],
      commit: batch => {
        const {through, shares} = readMarketBatch(batch, lanes);
        const deliveries = shares.map(({source, passed, ...share}) => {
          const said = {through, passed: new Map(passed), sold: new Set(share.events.map(event => event.signature)),
            missing: new Set(share.holes.map(hole => hole.signature))};
          // A listing can lack a trade without a word. So a passed slot ends its wait only if the trade came before, with its reply.
          const over = [...waiting.values()].filter(decoded => decoded.source === source && isOver(decoded, said)
            && (decoded.isEmpty || said.sold.has(decoded.signature) || this.finalized.get(decoded.signature)?.programs.get(share.programId)));
          return {...share, over, arrived: over.filter(({signature, isEmpty}) => isEmpty || said.sold.has(signature)),
            replies: (signature: string) => waiting.get(keyOf(source, signature))?.replies ?? []};
        });
        this.accept("finalized", deliveries, false);
        for (const {source, signature} of deliveries.flatMap(delivery => delivery.over)) waiting.delete(keyOf(source, signature));
      },
    };
  }

  /** Take new confirmed or finalized observations of one program. They count as seen now, so events from a durable
   * store belong in `replay`. It throws, and changes nothing, if the observation as a whole is not usable. */
  observe(observation: LiveObservation): void { this.take(observation, false); }

  /**
   * Take stored observations of one program again, in the form and with the checks of `observe`.
   *
   * A stored event does not say when it first arrived. Its block time stands in for that, because nobody can have seen
   * it earlier. So a replayed fact can look older than it is but never newer. It does not matter when the replay
   * runs. A block time ahead of the reader's clock is kept. The age is then unknown, not zero.
   */
  replay(observation: LiveObservation): void { this.take(observation, true); }

  private take(observation: LiveObservation, replayed: boolean): void {
    assertLive(observation, "observation");
    const {transactions = []} = observation;
    if (!Array.isArray(transactions)) throw new TypeError("Live transactions must be an array");
    const readings: LiveReadings = new Map();
    for (const transaction of transactions as readonly unknown[]) {
      assertLive(transaction, "transaction");
      noteReading(readings, transaction);
    }
    const {programId, commitment} = observation;
    this.accept(commitment, [deliveryOf(programId, observation, readings)], replayed);
  }

  /** The cluster has finalized this slot. Without this notice, only finalized trades show how far finality is. On
   * a quiet program, a confirmed transaction that never finalizes would then stay. */
  finalizedThrough(slot: number): void {
    if (!isSlot(slot)) throw new RangeError("Finalized slot must be a nonnegative safe integer");
    this.publish(() => this.advance(slot));
  }

  /** Remove the confirmed transactions above `slot`, which stays valid itself. Finalized ones cannot be rolled back. They
   * stay, and the result counts the recent ones that contradict the notice. */
  rollback(notice: { readonly slot: number }): { readonly removed: number; readonly finalizedAboveSlot: number } {
    const {slot} = notice;
    if (!isSlot(slot)) throw new RangeError("Rollback slot must be a nonnegative safe integer");
    let removed = 0;
    this.publish(() => {
      removed = this.drop(slot, Infinity);
      this.counts.rolledBack += removed;
    });
    return {removed, finalizedAboveSlot: this.finalizedSlots.countAbove(slot)};
  }

  /** The current read model. Its projects are frozen and shared; the map belongs to the caller. */
  read(): LiveReadModel {
    const {network, chain, revision, finalizedWindow, unfinalizedSlots} = this;
    const oldest = Math.min(finalizedWindow?.from ?? Infinity, unfinalizedSlots.oldest ?? Infinity);
    const newest = Math.max(finalizedWindow?.to ?? -1, unfinalizedSlots.newest ?? -1);
    const gaps = mergeSlotRanges([...this.gaps, ...[...this.missing.values()].flatMap(slotsOf)], Infinity);
    const coverage = {chain, coverage: "partial", gaps, missingTransactions: this.missing.size} as const;
    const projects = new Map<ProjectId, LiveProject>();
    for (const mint of this.order) {
      const project = this.projects.get(mint)!;
      projects.set(project.id, project);
    }
    return {synthetic: false, network, chain, revision, finalizedSlot: this.finalizedSlot < 0 ? null : this.finalizedSlot,
      projects,
      streamCoverage: [{...coverage, commitment: "confirmed", window: newest < 0 ? null : {from: oldest, to: newest}},
        {...coverage, commitment: "finalized", window: finalizedWindow && {...finalizedWindow}}]};
  }

  /** Hear the current model at once and then every new one. If the first call throws, the listener is not added. What it
   * throws later is only counted: the observation is stored already, so its source must not deliver it again. A
   * listener may read the feed but not change it. */
  subscribe(listener: LiveProjectionSubscriber): () => void {
    if (typeof listener !== "function" || this.subscribers.has(listener)) throw new Error("Invalid projection subscription");
    this.exclusively(() => {
      const model = this.read();
      listener(model, {changed: [...model.projects.keys()], removed: []});
      this.subscribers.add(listener);
    });
    return () => { this.subscribers.delete(listener); };
  }

  status(): LiveProjectionStatus {
    return {network: this.network, revision: this.revision, finalizedSlot: this.finalizedSlot < 0 ? null : this.finalizedSlot,
      tokens: this.projects.size, unfinalizedTransactions: this.unfinalized.size, counts: structuredClone(this.counts)};
  }

  private program(programId: string): ProgramConfig {
    const entry = this.registry.get(programId);
    if (!entry?.enabled) throw new Error("Unknown or disabled live program");
    return entry;
  }

  /** Read every delivery in full first. Only then change anything, and tell the subscribers once. */
  private accept(commitment: Commitment, deliveries: readonly LiveDelivery[], replayed: boolean): void {
    if (commitment !== "confirmed" && commitment !== "finalized") throw new RangeError("Live observations need an explicit commitment");
    // A replay needs no clock: each of its trades brings its own time below.
    const observedAt = replayed ? 0 : this.now();
    if (Number.isNaN(new Date(observedAt).getTime())) throw new RangeError("Live projection clock is not a valid time");
    const changes = deliveries.map(delivery => this.readDelivery(delivery, commitment, observedAt, replayed));
    this.publish(() => {
      const newest = Math.max(...changes.map(change => change()));
      // Not before all of them: finality ends confirmed copies, and those still tell when a trade was first seen.
      if (commitment === "finalized") this.advance(newest);
      this.limitTransactions();
      this.limitTokens();
    });
  }
  /** Read the delivery of one program. The result makes the change and returns the newest slot with a trade, or else -1. */
  private readDelivery({programId, events, ranges, holes, incomplete, replies: repliesTo, arrived}: LiveDelivery, commitment: Commitment,
    observedAt: number, replayed: boolean): () => number {
    const {venue} = this.program(programId);
    const binding = {programId, sources: venueSources[venue], commitment, observedAt};
    const refused: (keyof LiveProjectionCounts["refused"])[] = [];
    const copies = new Map<string, LiveTransactionCopy>();
    let read = 0;
    for (const event of events) {
      const found = liveTradeFromIndexer(event, binding);
      if (typeof found === "string") refused.push(found);
      else {
        // Block times are in seconds. The adapter has checked that this one is a valid date in milliseconds.
        const trade = replayed ? {...found, observedAt: found.blockTime * 1000} : found;
        const replies = repliesTo(trade.signature);
        if (replies.some(reply => reply.failed)) { refused.push("failed-transaction"); continue; }
        read++;
        // Joining also settles an event or a transaction that one delivery holds twice.
        const key = JSON.stringify([trade.signature, trade.slot]);
        for (const reply of replies.length > 0 ? replies : [undefined]) {
          const copy = transactionCopy(trade, reply), previous = copies.get(key);
          copies.set(key, previous ? joinCopies(previous, copy) : copy);
        }
      }
    }
    return () => {
      for (const reason of refused) this.counts.refused[reason]++;
      this.counts.incomplete += incomplete;
      let repeated = 0;
      for (const copy of copies.values()) {
        this.counts.transactions++;
        if (!(commitment === "finalized" ? this.settle(copy) : this.confirm(copy))) repeated++;
      }
      this.counts.repeated += repeated;
      this.report(programId, ranges, holes);
      if (commitment === "finalized") {
        // A transaction without any trade was delivered too. It is no longer missing, and its confirmed copies do not
        // count any more. They came from a fork that lost, or the source of another program will deliver the trade.
        // One that a gap names is still missing: its reply can have come without the logs.
        const missing = new Set(holes.map(hole => hole.signature));
        for (const {signature, slot} of arrived) {
          if (missing.has(signature)) continue;
          this.deliver(signature, slot, programId, true);
          this.forget(signature, () => true);
        }
      }
      if (this.observer) {
        const observer = this.observer;
        observePipeline(() => observer.stage("decoded", read, venue));
        observePipeline(() => observer.stage("quarantined", events.length - read, venue));
        observePipeline(() => observer.stage("deduplicated", repeated, venue));
      }
      return [...copies.values()].reduce((newest, copy) => Math.max(newest, copy.slot), -1);
    };
  }

  private token(mint: string, slot: number): LiveToken | null {
    let token = this.tokens.get(mint);
    if (!token) {
      if (slot <= this.tokenFloor) return null;
      // Once tokens were pushed out, this one may have been here before, with more trades and with newer balances
      // than an old transaction would now bring.
      token = {trades: new FinalizedTrades(), accounts: new Map(), unfinalized: new Set(), lastSlot: slot, tradesDropped: this.tokenFloor >= 0,
        accountFloor: this.tokenFloor};
      this.tokens.set(mint, token);
    }
    token.lastSlot = Math.max(token.lastSlot, slot);
    return token;
  }

  /** Keep a confirmed copy. Returns whether it changed anything. */
  private confirm(copy: LiveTransactionCopy): boolean {
    // The trades say it as well, for as long as they are kept, after the signature itself was let go.
    if (this.finalized.has(copy.signature) || copy.trades.some(trade => this.tokens.get(trade.mint)?.trades.get(trade.id))) {
      this.counts.superseded++;
      const before = this.seenBefore(copy);
      this.remember(copy);
      return this.backdate(copy, before);
    }
    if (copy.slot <= this.horizon) { this.counts.expired++; return false; }
    const copies = this.unfinalized.get(copy.signature) ?? [];
    const previous = copies.find(other => other.slot === copy.slot);
    const combined = previous ? joinCopies(previous, copy) : copy;
    if (combined === previous) return false;
    const joined = datedChanges(combined);
    let known = false;
    for (const mint of mintsOf(joined)) {
      const token = this.token(mint, copy.slot);
      if (!token) continue;
      known = true;
      token.unfinalized.add(copy.signature);
    }
    if (!known) { this.counts.forgotten++; return false; }
    this.unfinalized.set(copy.signature, [...copies.filter(other => other !== previous), joined].sort((a, b) => b.slot - a.slot));
    this.unfinalizedSlots.add(copy.slot, copy.signature);
    this.touch([joined, ...copies]);
    return true;
  }

  /** Fold a finalized copy into its tokens. Returns whether it changed anything. */
  private settle(delivered: LiveTransactionCopy): boolean {
    const slot = this.finalized.get(delivered.signature)?.slot;
    if (slot !== undefined && slot !== delivered.slot) { this.counts.contradictory++; return false; }
    this.deliver(delivered.signature, delivered.slot, delivered.trades[0]!.programId);
    const before = this.seenBefore(delivered);
    const backdated = this.backdate(delivered, before);
    const copy = sinceFirstSeen(delivered, before);
    const {finalizedWindow} = this;
    if (!finalizedWindow || copy.slot < finalizedWindow.from || copy.slot > finalizedWindow.to) {
      this.finalizedWindow = {from: Math.min(finalizedWindow?.from ?? copy.slot, copy.slot), to: Math.max(finalizedWindow?.to ?? copy.slot, copy.slot)};
      this.stale = true;
    }
    let changed = this.forget(copy.signature, () => true) > 0 || backdated;
    let known = false;
    for (const mint of mintsOf(copy)) {
      const token = this.token(mint, copy.slot);
      if (!token) continue;
      known = true;
      let updated = false;
      for (const trade of copy.trades) {
        if (trade.mint === mint && this.addTrade(token, trade)) updated = true;
      }
      for (const change of copy.changes ?? []) {
        if (change.mint === mint && addToAccounts(token.accounts, change, token.accountFloor)) updated = true;
      }
      this.limitAccounts(token);
      if (updated) { this.touched.add(mint); changed = true; }
    }
    if (!known) this.counts.forgotten++;
    return changed;
  }

  /** Keep the times of a confirmed copy before it goes. A copy from another slot has nothing to say. */
  private remember({signature, slot, trades}: LiveTransactionCopy): void {
    if (this.finalized.get(signature)?.slot !== slot) return;
    const times = this.firstSeen.get(signature) ?? new Map<string, FirstSeen>();
    for (const {id, mint, observedAt} of trades) {
      if (observedAt < (times.get(id)?.observedAt ?? Infinity)) times.set(id, {id, mint, observedAt});
    }
    this.firstSeen.set(signature, times);
  }
  /** What is known of when the trades of a finalized transaction were seen, for the tokens of this copy and from any program. */
  private seenBefore(copy: LiveTransactionCopy): readonly FirstSeen[] {
    const seen: FirstSeen[] = [];
    for (const mint of mintsOf(copy)) seen.push(...this.tokens.get(mint)?.trades.of(copy) ?? []);
    for (const first of this.firstSeen.get(copy.signature)?.values() ?? []) seen.push(first);
    return seen;
  }
  /** Finalized trades that this copy saw earlier take its time, and so do the balances of the same transaction. A replay
   * that comes after the live copy needs this. Returns whether it changed anything. */
  private backdate({signature, slot, trades}: LiveTransactionCopy, before: readonly FirstSeen[]): boolean {
    let changed = false;
    for (const {id, mint, observedAt} of trades) {
      const token = this.tokens.get(mint), settled = token?.trades.get(id);
      const isLate = (record: LiveTradeRecord | LiveBalanceChange) =>
        record.signature === signature && record.slot === slot && record.observedAt > observedAt;
      // Balances have the earliest time known before. Without a later one, there is nothing to look for.
      if (!token || !before.some(seen => seen.mint === mint && seen.observedAt > observedAt)) continue;
      let updated = false;
      if (settled && isLate(settled)) {
        token.trades.set({...settled, observedAt});
        updated = true;
      }
      for (const [address, history] of token.accounts) {
        if (!history.some(isLate)) continue;
        token.accounts.set(address, history.map(change => isLate(change) ? {...change, observedAt} : change));
        updated = true;
      }
      if (!updated) continue;
      this.touched.add(mint);
      changed = true;
    }
    return changed;
  }

  /** A program has delivered a finalized transaction, with or without trades. Its confirmed copies are about to go. */
  private deliver(signature: string, slot: number, programId: string, isRead = false): void {
    const final = this.finalized.get(signature) ?? {slot, programs: new Map<string, boolean>()};
    final.programs.set(programId, isRead || final.programs.get(programId) === true);
    this.finalized.set(signature, final);
    this.finalizedSlots.add(final.slot, signature);
    for (const copy of this.unfinalized.get(signature) ?? []) this.remember(copy);
    const named = this.missing.get(signature);
    if (!named?.delete(programId)) return;
    if (named.size === 0) this.missing.delete(signature);
    this.stale = true;
  }

  /** Remove the matching confirmed copies of one transaction. Returns how many there were. */
  private forget(signature: string, matches: (copy: LiveTransactionCopy) => boolean): number {
    const copies = this.unfinalized.get(signature);
    if (!copies) return 0;
    const kept = copies.filter(copy => !matches(copy));
    if (kept.length === copies.length) return 0;
    // After a `drop` these are gone from the index already.
    for (const copy of copies) if (matches(copy)) this.unfinalizedSlots.delete(copy.slot, signature);
    this.touch(copies);
    if (kept.length > 0) this.unfinalized.set(signature, kept);
    else this.unfinalized.delete(signature);
    const mints = new Set(kept.flatMap(mintsOf));
    for (const mint of copies.flatMap(mintsOf)) if (!mints.has(mint)) this.tokens.get(mint)?.unfinalized.delete(signature);
    return copies.length - kept.length;
  }
  /** Remove the confirmed copies of every slot after `above` and up to `through`. Returns how many there were. */
  private drop(above: number, through: number): number {
    let dropped = 0;
    for (const signature of this.unfinalizedSlots.take(above, through)) {
      dropped += this.forget(signature, copy => copy.slot > above && copy.slot <= through);
    }
    return dropped;
  }
  private touch(copies: readonly LiveTransactionCopy[]): void {
    for (const mint of copies.flatMap(mintsOf)) this.touched.add(mint);
    this.stale = true; // The window of the confirmed stream can move without a visible trade.
  }

  private advance(slot: number): void {
    if (slot <= this.finalizedSlot) return;
    this.finalizedSlot = slot;
    this.stale = true;
    this.expire(slot - this.limits.maxUnfinalizedSlots);
    // One transaction can land on two forks a blockhash lifetime apart. Remember it for that long as well.
    const oldest = this.horizon - this.limits.maxUnfinalizedSlots;
    this.letGo(oldest);
  }
  /** Stop remembering the finalized transactions up to this slot. */
  private letGo(slot: number): void {
    for (const signature of this.finalizedSlots.take(-1, slot)) {
      this.finalized.delete(signature);
      this.firstSeen.delete(signature);
    }
  }
  private expire(horizon: number): void {
    if (horizon <= this.horizon) return;
    this.horizon = horizon;
    this.counts.expired += this.drop(-1, horizon);
  }

  private report(programId: string, ranges: readonly SlotRange[], holes: readonly LiveHole[]): void {
    let added = [...ranges];
    for (const {signature, slot} of holes) {
      const named = this.missing.get(signature) ?? new Map<string, number>();
      if (this.finalized.get(signature)?.programs.has(programId) || named.has(programId)) continue;
      this.missing.set(signature, named.set(programId, slot));
      this.stale = true;
    }
    if (this.missing.size > this.limits.maxGaps) {
      // Too many to wait for one by one. Their slots stay reported.
      const oldest = [...this.missing].sort(([, a], [, b]) => Math.min(...a.values()) - Math.min(...b.values()))
        .slice(0, this.missing.size - keepBelow(this.limits.maxGaps));
      for (const [signature] of oldest) this.missing.delete(signature);
      added = [...added, ...oldest.flatMap(([, named]) => slotsOf(named))];
    }
    if (added.length === 0) return;
    const merged = mergeSlotRanges([...this.gaps, ...added], this.limits.maxGaps);
    if (!isDeepStrictEqual(merged, this.gaps)) this.stale = true;
    this.gaps = merged;
  }

  private limitTransactions(): void {
    const {maxTransactions} = this.limits;
    this.expire(this.unfinalizedSlots.cutoff(maxTransactions));
    const oldest = this.finalizedSlots.cutoff(maxTransactions);
    if (oldest < 0) return;
    // Without these, a late confirmed copy would look new.
    this.expire(oldest);
    this.letGo(oldest);
  }
  /** Keep a finalized trade among the newest ones. Returns whether it changed anything. */
  private addTrade(token: LiveToken, trade: LiveTradeRecord): boolean {
    const {trades} = token;
    const previous = trades.get(trade.id);
    if (previous) {
      const joined = joinTrades(previous, trade);
      if (joined === previous) return false;
      trades.set(joined);
      return true;
    }
    const oldest = trades.size >= this.limits.maxTradesPerToken ? trades.oldest() : undefined;
    if (oldest) {
      const first = !token.tradesDropped;
      token.tradesDropped = true;
      if (compareAge(trade, oldest) < 0) return first;
      trades.delete(oldest.id);
    }
    trades.set(trade);
    return true;
  }
  /** Empty accounts go first, then small ones. */
  private limitAccounts(token: LiveToken): void {
    const {maxAccountsPerToken} = this.limits;
    if (token.accounts.size <= maxAccountsPerToken) return;
    const rows = [...token.accounts].map(([address, history]) => {
      const slot = Math.max(...history.map(change => change.slot));
      const amount = history.reduce((most, {slot: at, after}) => at === slot && after > most ? after : most, 0n);
      return {address, slot, amount};
    }).sort((a, b) => a.amount === b.amount ? a.slot - b.slot || compareText(a.address, b.address) : a.amount < b.amount ? -1 : 1);
    for (const {address, slot} of rows.slice(0, rows.length - keepBelow(maxAccountsPerToken))) {
      token.accounts.delete(address);
      token.accountFloor = Math.max(token.accountFloor, slot);
    }
  }
  private limitTokens(): void {
    const {maxTokens} = this.limits;
    if (this.tokens.size <= maxTokens) return;
    const oldest = [...this.tokens].sort(([a, left], [b, right]) => left.lastSlot - right.lastSlot || compareText(a, b));
    for (const [mint, token] of oldest.slice(0, this.tokens.size - keepBelow(maxTokens))) {
      this.tokens.delete(mint);
      this.tokenFloor = Math.max(this.tokenFloor, token.lastSlot);
      this.touched.add(mint);
    }
  }

  private view(record: LiveTradeRecord): LiveTradeView {
    let view = this.views.get(record);
    if (!view) this.views.set(record, view = frozen(liveTradeView(record)));
    return view;
  }
  private project(mint: string, token: LiveToken): LiveProject | null {
    const overlay = [...token.unfinalized].flatMap(signature => this.unfinalized.get(signature)?.[0] ?? []);
    const confirmedTrades = overlay.flatMap(copy => copy.trades).filter(trade => trade.mint === mint);
    if (token.trades.size + confirmedTrades.length === 0) return null;
    const accounts = new Map(token.accounts);
    for (const change of overlay.flatMap(copy => copy.changes ?? [])) if (change.mint === mint) addToAccounts(accounts, change, token.accountFloor);
    const shown = {isCurve: (programId: string) => this.curves.has(programId), view: (record: LiveTradeRecord) => this.view(record)};
    const ordered = token.trades.lists(shown);
    const track = (commitment: Commitment, trades: readonly LiveTradeRecord[], balances: LiveToken["accounts"]) => liveTrack({
      ...shown, chain: this.chain, mint, commitment, ordered, trades, maxTrades: this.limits.maxTradesPerToken, tradesDropped: token.tradesDropped,
      holders: unreadTrades => liveHolderFact([...balances.values()], {commitment, truncated: token.accountFloor >= 0, unreadTrades}),
    });
    return frozen({synthetic: false, id: liveProjectId(this.chain, mint), network: this.network,
      confirmed: track("confirmed", confirmedTrades, accounts), finalized: track("finalized", [], token.accounts)});
  }

  /** Nothing may change the feed while it changes already or while a subscriber reads. */
  private exclusively(action: () => void): void {
    if (this.busy) throw new Error("Reentrant projection publication");
    this.busy = true;
    try { action(); } finally { this.busy = false; }
  }
  /** Change the state, rebuild the touched tokens and tell the subscribers. */
  private publish(change: () => void): void {
    this.exclusively(() => {
      change();
      const changed: ProjectId[] = [], removed: ProjectId[] = [];
      for (const mint of [...this.touched].sort(compareText)) {
        const token = this.tokens.get(mint);
        if (token && token.trades.size === 0 && token.unfinalized.size === 0) this.tokens.delete(mint);
        const project = token ? this.project(mint, token) : null;
        const position = firstPosition(this.order.length, at => this.order[at]! >= mint);
        if (project) {
          if (!this.projects.has(mint)) this.order.splice(position, 0, mint);
          this.projects.set(mint, project);
          changed.push(project.id);
        } else if (this.projects.delete(mint)) {
          this.order.splice(position, 1);
          removed.push(liveProjectId(this.chain, mint));
        }
      }
      this.touched.clear();
      if (changed.length === 0 && removed.length === 0 && !this.stale) return;
      this.stale = false;
      this.revision++;
      for (const listener of [...this.subscribers]) {
        if (!this.subscribers.has(listener)) continue;
        try { listener(this.read(), {changed: [...changed], removed: [...removed]}); }
        catch { this.counts.subscriberFailures++; }
      }
    });
  }
}

/** What the replies to one delivery say, by signature. Equal replies are kept once. */
type LiveReadings = Map<string, readonly LiveTransactionReading[]>;
function noteReading(readings: LiveReadings, transaction: unknown): void {
  const reading = readTransactionBalances(transaction);
  if (reading) readings.set(reading.signature, withReading(readings.get(reading.signature) ?? [], reading));
}
const withReading = (replies: readonly LiveTransactionReading[], reading: LiveTransactionReading): readonly LiveTransactionReading[] =>
  replies.some(reply => isDeepStrictEqual(reply, reading)) ? replies : [...replies, reading];

/** One batch of one program as a delivery. The gaps of a multi-market batch are elsewhere, so it is refused here. */
function deliveryOf(programId: string, batch: LiveTradeBatch, readings: LiveReadings): LiveDelivery {
  if ("markets" in batch) throw new TypeError("A multi-market batch holds its gaps per market: use connectMarkets for it");
  const {events, gaps = [], incomplete} = batch;
  if (!Array.isArray(events)) throw new TypeError("Live events must be an array");
  return {programId, events, ...readGaps(gaps, incomplete), replies: signature => readings.get(signature) ?? [],
    arrived: [...readings].map(([signature, replies]) => ({signature, slot: replies[0]!.slot}))};
}
/** Each slot of a missing transaction as a range. */
const slotsOf = (named: ReadonlyMap<string, number>): readonly SlotRange[] => [...named.values()].map(at => ({from: at, to: at}));

const mintsOf = (copy: LiveTransactionCopy): readonly string[] => [...new Set(copy.trades.map(trade => trade.mint))];

/** The copy with no balance newer than the trades of the same token, its own and those seen before. An earlier copy can
 * have had no balances. */
function datedChanges(copy: LiveTransactionCopy, before: readonly FirstSeen[] = []): LiveTransactionCopy {
  const seen = [...copy.trades, ...before];
  return {...copy, changes: copy.changes && copy.changes.map(change => ({...change, observedAt: seen
    .reduce((first, trade) => trade.mint === change.mint ? Math.min(first, trade.observedAt) : first, change.observedAt)}))};
}
/** The copy with trades and balances that are as old as their first observations. */
function sinceFirstSeen(copy: LiveTransactionCopy, before: readonly FirstSeen[]): LiveTransactionCopy {
  return datedChanges({...copy, trades: copy.trades.map(trade => ({...trade, observedAt: before
    .reduce((first, seen) => seen.id === trade.id ? Math.min(first, seen.observedAt) : first, trade.observedAt)}))}, before);
}

/** Add one change to its account. Returns whether it changed anything. */
function addToAccounts(accounts: Map<string, readonly LiveBalanceChange[]>, change: LiveBalanceChange, floor: number): boolean {
  const history = accounts.get(change.address);
  if (!history && change.slot <= floor) return false;
  const next = addChange(history ?? [], change);
  if (next === history) return false;
  accounts.set(change.address, next);
  return true;
}
