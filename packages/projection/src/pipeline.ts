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
import { holderFact } from "./holders.js";
import { IncrementalDiscoveryProjection, projectEvents, type Projection } from "./projection.js";
import { discover, summarizeDiscoveryCoverage, type DiscoveryCoverageSummary, type DiscoveryRow } from "./discovery.js";
import { observePipeline, PipelineObserver, type ObservedPipelineTip } from "./pipeline-observer.js";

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
function matchingSource(config: ProgramConfig, event: FixtureObservation): boolean {
  switch (config.venue) {
    case "pumpfun": return event.source === "pumpfun";
    case "pumpswap": return event.source === "pumpswap";
    case "meteora-dbc": case "meteora-damm-v2": return event.source === "meteora" || event.source === "bags";
    case "raydium-launchlab": case "raydium-cpmm": return event.source === "raydium";
  }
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
