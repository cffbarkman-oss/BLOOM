/** Rebuild only the local, synthetic projection-derived slice of each read model. */
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { buildDiscovery, type DiscoverySource, type LaunchpadEvidence } from "@bark/api";
import {
  FilePipelineStore, assertFixtureMetadata, buildPipelineReadModel, runPipeline,
  type FixtureEvent, type Observation, type PipelineResult, type ProgramRegistry,
} from "@bark/projection";
import { canonicalEventId, type EventEnvelope } from "@bark/stream";
import {
  RANKING_VERSION, SearchIndex, SearchSources, projectedTokenSearchId, type ProjectSearchMetadata, type SearchDocument, type SearchSubject,
} from "@bark/search";
import { NotificationEngine, parseNotificationConfig, parsePreference, projectionNotificationEvent,
  type NotificationEvent } from "@bark/notify";

export type ReplayTarget = "projection" | "search" | "views" | "notifications";
export interface ModelPartition { key: string; rows: readonly unknown[] }
export interface PipelineProblem {
  readonly chain: string;
  readonly programId: string;
  readonly commitment: "confirmed" | "finalized";
  readonly slot: number;
  readonly reason: string;
}
export interface ModelResult {
  partitions: readonly ModelPartition[];
  issues: readonly string[];
  pipelineProblems: readonly PipelineProblem[];
}
export interface RebuildOptions {
  readonly from: number;
  readonly to: number;
  readonly sourceId: string;
  readonly registry: ProgramRegistry;
  /** Fresh private directory owned by the operator's scratch rebuild, never a live store. */
  readonly scratchDir: string;
  /** Detached trusted synthetic host fixture; not an authorization API. */
  readonly context?: unknown;
}
type Scope = Pick<RebuildOptions, "from" | "to" | "sourceId" | "registry">;

const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const key = (...parts: string[]) => JSON.stringify(parts);
class Partitions {
  private readonly entries = new Map<string, unknown[]>();
  add(partition: string, row: unknown): void {
    const rows = this.entries.get(partition) ?? [];
    rows.push(row);
    this.entries.set(partition, rows);
  }
  ensure(partition: string): void {
    if (!this.entries.has(partition)) this.entries.set(partition, []);
  }
  result(issues: readonly string[], result: PipelineResult): ModelResult {
    return {
      partitions: [...this.entries].sort(([a], [b]) => compare(a, b)).map(([key, rows]) => ({key, rows})),
      issues: [...new Set(issues)].sort(compare),
      pipelineProblems: result.records.flatMap(row => row.status === "decoded" ? [] : [{
        chain: row.event.chain, programId: row.event.programId, commitment: row.event.commitment,
        slot: row.event.slot, reason: row.status === "quarantined" ? row.reason : row.status,
      }]).sort((a, b) => a.slot - b.slot || compare(key(a.chain, a.programId, a.commitment, a.reason),
        key(b.chain, b.programId, b.commitment, b.reason))),
    };
  }
}
function pipelineIssues(result: PipelineResult): string[] {
  const issues = new Set<string>();
  for (const row of result.records) {
    if (row.status !== "decoded") issues.add("pipeline-" + row.status);
  }
  return [...issues];
}

/** Include both tracks, accepted/quarantine records, source checkpoints and coverage.
 * These are observed facts, not authoritative balances or economic reconciliation. */
function projectionModel(result: PipelineResult): ModelResult {
  const partitions = new Partitions();
  for (const row of result.records) {
    const event = row.event;
    partitions.add(key("record", row.sourceId, event.chain, event.programId, event.commitment), row);
  }
  for (const checkpoint of result.checkpoints) {
    partitions.add(key("checkpoint", checkpoint.sourceId, checkpoint.chain, checkpoint.programId), checkpoint);
  }
  for (const [id, project] of result.projection.projects) {
    for (const commitment of ["confirmed", "finalized"] as const) {
      partitions.add(key("project", id, commitment), project[commitment]);
    }
  }
  for (const [id, evidence] of result.coverage) partitions.add(key("coverage", id), evidence);
  for (const coverage of result.projection.streamCoverage) {
    partitions.add(key("stream-coverage", coverage.chain, coverage.commitment), coverage);
  }
  partitions.add(key("summary"), { synthetic: true, unknownPrograms: result.unknownPrograms,
    disabledPrograms: result.disabledPrograms, lifecycleFinality: result.lifecycleFinality });
  return partitions.result(pipelineIssues(result), result);
}

function missing(path: string): boolean {
  try { lstatSync(path); return false; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return true;
    throw error;
  }
}

/** Read the actual existing prompt-25 snapshot when it has exactly this source
 * and scan interval. Never reinterpret a cumulative or unrelated snapshot as
 * a live slice; absent state is unknown. No save() on this path. */
export function readLiveProjection(liveDir: string, options: Scope): ModelResult {
  const store = new FilePipelineStore(liveDir);
  const before = lstatSync(store.path, {bigint: true});
  if (!before.isFile()) throw new Error("Live projection is not a regular snapshot");
  const state = store.load();
  const after = lstatSync(store.path, {bigint: true});
  if (!after.isFile() || before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size ||
      before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) {
    throw new Error("Live projection changed during read");
  }
  if (state.windows.length !== 1 || state.windows[0]?.sourceId !== options.sourceId ||
      state.windows[0].from !== options.from || state.windows[0].to !== options.to) {
    throw new Error("Live projection has a different source or checkpoint range");
  }
  return projectionModel(buildPipelineReadModel(state, options.registry));
}

function wireObservation<T>(value: Observation<T>): LaunchpadEvidence<T> {
  if (value.status === "observed") return {state: "observed", value: value.value, source: value.source,
    observedAt: value.observedAt, coverage: value.coverage};
  if (value.status === "unavailable") return {state: "unavailable", value: null, source: value.source,
    observedAt: value.observedAt, coverage: "unknown"};
  return {state: "unknown", value: null, source: null, observedAt: null, coverage: "unknown"};
}

/** Reuse R1 discovery's closed read mapper; never supply fabricated drafts,
 * financial views, lifecycle finality, or claims. No synthetic observation
 * becomes live/account authority. This export is a private offline artifact,
 * not an HTTP read or a grant. */
function viewsModel(result: PipelineResult): ModelResult {
  const partitions = new Partitions();
  for (const commitment of ["confirmed", "finalized"] as const) {
    let observedAt: string | null = null;
    for (const row of result.records) {
      if (row.event.commitment === commitment &&
          (observedAt === null || Date.parse(row.event.observedAt) > Date.parse(observedAt))) {
        observedAt = row.event.observedAt;
      }
    }
    const source: DiscoverySource | null = observedAt === null ? null : {
      synthetic: result.synthetic,
      evidence: {
        state: "observed", source: "synthetic replay", observedAt, coverage: "partial",
        value: { synthetic: result.synthetic, items: result.discovery[commitment].map(row => {
          const f = row.facts;
          return { synthetic: row.synthetic, id: row.id, commitment, facts: {
            stage: wireObservation(f.stage), tokenId: wireObservation(f.tokenId),
            curveId: wireObservation(f.curveId), curveProgramId: wireObservation(f.curveProgramId),
            poolId: wireObservation(f.poolId), poolProgramId: wireObservation(f.poolProgramId),
            migrationTime: wireObservation(f.migrationTime), lastObservedActivity: wireObservation(f.lastObservedActivity),
          }, interpretation: { group: row.interpretation.group } };
        }) },
      },
    };
    partitions.add(key("R1-01", commitment), {...buildDiscovery("demo", source, commitment), synthetic: true});
  }
  return partitions.result(pipelineIssues(result), result);
}

function exactRecord(value: unknown, names: readonly string[]): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value) ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) ||
      Object.keys(value).length !== names.length || !names.every(name => Object.hasOwn(value, name))) {
    throw new Error("Invalid replay context fields");
  }
  return value as Record<string, unknown>;
}
function requireSynthetic(value: Record<string, unknown>): void {
  // TODO(frontier: F14): Q05 real-purpose recovery, current audience, consent and retention
  // authority are unapproved; only the explicit offline synthetic fixture context enters.
  if (value.synthetic !== true) throw new Error("Synthetic replay context required");
}
function array(value: unknown): readonly unknown[] {
  if (!Array.isArray(value)) throw new Error("Invalid replay context list");
  return Array.from(value);
}
function text(value: unknown, empty = false): string {
  if (typeof value !== "string" || (!empty && !value.trim()) || Buffer.from(value, "utf8").toString("utf8") !== value) {
    throw new Error("Invalid replay context text");
  }
  return value;
}
function flag(value: unknown): boolean {
  if (typeof value !== "boolean") throw new Error("Explicit replay discovery decision required");
  return value;
}
function id(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/.test(value)) {
    throw new Error("Invalid replay context identifier");
  }
  return value;
}

interface SearchProject {
  projectId: string;
  chain: string;
  tokenAddress: string;
  creatorId: string;
  identity: ProjectSearchMetadata["project"]["identity"];
  projectPublic: boolean;
  tokenPublic: boolean;
}
function searchContext(raw: unknown): ReadonlyMap<string, SearchProject> {
  const context = exactRecord(raw, ["synthetic", "projects"]);
  requireSynthetic(context);
  const projects = new Map<string, SearchProject>();
  for (const item of array(context.projects)) {
    const row = exactRecord(item, ["projectId", "chain", "tokenAddress", "creatorId", "identity", "projectPublic", "tokenPublic"]);
    const identity = exactRecord(row.identity, ["name", "symbol", "description"]);
    const project: SearchProject = {
      projectId: id(row.projectId), chain: text(row.chain), tokenAddress: text(row.tokenAddress), creatorId: id(row.creatorId),
      identity: { name: text(identity.name), symbol: text(identity.symbol, true), description: text(identity.description, true) },
      projectPublic: flag(row.projectPublic), tokenPublic: flag(row.tokenPublic),
    };
    if (projects.has(project.projectId)) throw new Error("Duplicate replay search project");
    projects.set(project.projectId, project);
  }
  return projects;
}

/** Capture the documents actually supplied through SearchSources to the normal
 * SearchIndex insertion path. Source-derived rows are checked again through
 * the normal current-view audience before writing the private scratch export.
 * No relaxation of the index's private/invisible row restrictions. */
class ReplaySearchIndex extends SearchIndex {
  readonly captured = new Map<string, SearchDocument>();
  override upsert(doc: SearchDocument): void {
    super.upsert(doc);
    if (doc.visibility === "public" && doc.state === "visible") {
      this.captured.set(key(doc.kind, doc.id), structuredClone(doc));
    }
  }
  override remove(kind: SearchDocument["kind"], id: string): void {
    super.remove(kind, id);
    this.captured.delete(key(kind, id));
  }
}
function searchModel(result: PipelineResult, raw: unknown): ModelResult {
  const context = searchContext(raw);
  const issues = pipelineIssues(result);
  const bindings = new Map<string, ProjectSearchMetadata>();
  for (const [projectId, project] of result.projection.projects) {
    const token = project.finalized.tokenId;
    // A confirmed-only project is intentionally not in this model.
    if (token.status !== "observed" || token.commitment !== "finalized") continue;
    const row = context.get(projectId);
    if (!row || row.chain !== token.value.chain || row.tokenAddress !== token.value.address) {
      issues.push(row === undefined ? "search-project-context-missing" : "search-project-context-mismatch");
      continue;
    }
    bindings.set(projectId, {
      synthetic: true, project: { id: projectId, creatorId: row.creatorId, chain: row.chain, identity: row.identity,
        tokenId: { status: "observed", value: token.value, evidence: token.evidence } },
      origin: {status: "unknown"}, verification: {status: "unknown"},
    });
  }
  const allowed = (subject: SearchSubject): boolean => {
    const projectId = subject.projectId;
    if (projectId === null || !bindings.has(projectId)) return false;
    const row = context.get(projectId)!;
    if (subject.ownerId !== row.creatorId || !row.projectPublic) return false;
    return (subject.kind === "project" && subject.id === projectId) || (subject.kind === "token" && row.tokenPublic);
  };
  const index = new ReplaySearchIndex();
  const sources = new SearchSources(index, {
    synthetic: true, projection: () => result.projection,
    project: projectId => bindings.get(projectId) ?? null,
    discovery: subject => allowed(subject) ? {state: "visible", visibility: "public"} : null,
    canView: subject => allowed(subject),
    ownerIdentity: () => null,
    // No social/messaging permissions or journals are synthesized for the projection slice.
    social: {
      listedProfile: () => null, listedPost: () => null, ownerOf: () => null,
      relationshipForMessaging: () => { throw new Error("Social replay not supplied"); },
    },
    messaging: {
      room: () => { throw new Error("Messaging replay not supplied"); }, memberships: () => [],
      eligibility: () => { throw new Error("Messaging replay not supplied"); },
    },
  });
  for (const projectId of bindings.keys()) {
    sources.refreshProject(projectId);
    const row = context.get(projectId)!;
    if (row.projectPublic && (!index.captured.has(key("project", projectId)) ||
        (row.tokenPublic && !index.captured.has(key("token", projectedTokenSearchId(projectId, {
          chain: row.chain, address: row.tokenAddress,
        })))))) issues.push("search-public-document-unavailable");
  }
  const audience = sources.audience(null);
  const partitions = new Partitions();
  partitions.add(key("search-version"), {rankingVersion: RANKING_VERSION});
  partitions.ensure(key("search", "project"));
  partitions.ensure(key("search", "token"));
  for (const doc of index.captured.values()) {
    if (audience.canView(doc) !== true) { issues.push("search-current-view-mismatch"); continue; }
    partitions.add(key("search", doc.kind), doc);
  }
  return partitions.result(issues, result);
}

const MAX_NOTIFICATION_TIME = 253402041599;
function time(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > MAX_NOTIFICATION_TIME) {
    throw new Error("Invalid replay notification clock");
  }
  return value;
}
interface Audience {
  sourceEventId: string;
  projectId: string;
  chain: string;
  recipientIds: readonly string[];
  ingestedAt: number;
}
function notificationsModel(result: PipelineResult, raw: unknown): ModelResult {
  const context = exactRecord(raw, ["synthetic", "asOf", "config", "preferences", "audiences"]);
  requireSynthetic(context);
  const asOf = time(context.asOf);
  const config = parseNotificationConfig(context.config);
  const engine = new NotificationEngine(config);
  const recipients = new Set<string>();
  const preferences = new Set<string>();
  for (const item of array(context.preferences)) {
    const row = exactRecord(item, ["userId", "preference"]);
    const userId = id(row.userId), preference = parsePreference(row.preference);
    const preferenceId = key(userId, preference.category, preference.channel);
    if (preferences.has(preferenceId)) throw new Error("Duplicate replay notification preference");
    preferences.add(preferenceId);
    engine.setPreference(userId, preference);
  }

  const audiences = new Map<string, Audience>();
  for (const item of array(context.audiences)) {
    const row = exactRecord(item, ["sourceEventId", "projectId", "chain", "recipientIds", "ingestedAt"]);
    const audience: Audience = { sourceEventId: text(row.sourceEventId), projectId: id(row.projectId),
      chain: text(row.chain), ingestedAt: time(row.ingestedAt), recipientIds: array(row.recipientIds).map(id) };
    const audienceId = key(audience.chain, audience.sourceEventId);
    if (audiences.has(audienceId)) throw new Error("Duplicate replay notification audience");
    if (audience.ingestedAt > asOf || new Set(audience.recipientIds).size !== audience.recipientIds.length ||
        audience.recipientIds.length > config.maxEntries) throw new Error("Invalid replay notification audience");
    audiences.set(audienceId, audience);
  }
  const issues = pipelineIssues(result);
  const eligible = new Map<string, FixtureEvent>();
  for (const row of result.records) {
    if (row.status !== "decoded") continue;
    const record = row.event;
    if (record.commitment !== "finalized" || (record.payload.type !== "launch" && record.payload.type !== "stage")) continue;
    eligible.set(key(record.chain, canonicalEventId(record)), record);
  }
  for (const occurrence of eligible.keys()) {
    if (!audiences.has(occurrence)) issues.push("notification-audience-missing");
  }
  const events: { event: NotificationEvent; ingestedAt: number }[] = [];
  for (const [occurrence, audience] of audiences) {
    const record = eligible.get(occurrence);
    // Context can cover a wider source window; unrelated entries cannot grant anything.
    if (record === undefined) continue;
    if (audience.projectId !== record.projectId || audience.ingestedAt < record.blockTime) {
      issues.push("notification-audience-mismatch");
      continue;
    }
    for (const recipient of audience.recipientIds) recipients.add(recipient);
    // Explicit empty audience means denied; no event or recipient is inferred.
    if (audience.recipientIds.length === 0) continue;
    const event = projectionNotificationEvent(record, {synthetic: true, ...audience});
    if (event === null) { issues.push("notification-source-unavailable"); continue; }
    events.push({event, ingestedAt: audience.ingestedAt});
  }
  // Stable sort preserves the explicit host audience order for equal ingest
  // times; neither chain block time nor current wall clock is used as ingest time.
  events.sort((a, b) => a.ingestedAt - b.ingestedAt);
  for (const {event, ingestedAt} of events) engine.ingest(event, ingestedAt);

  const partitions = new Partitions();
  partitions.ensure(key("notification-outbox-disabled"));
  for (const recipient of [...recipients].sort(compare)) {
    const partition = key("notification-inbox", recipient);
    partitions.ensure(partition);
    for (const item of engine.listInbox(recipient, asOf)) partitions.add(partition, item);
  }
  for (const item of engine.listOutbox(asOf)) partitions.add(key("notification-outbox-disabled"), item);
  return partitions.result(issues, result);
}

export function rebuildModel(target: ReplayTarget, events: readonly EventEnvelope[], options: RebuildOptions): ModelResult {
  const scratch = lstatSync(options.scratchDir);
  if (!scratch.isDirectory() || scratch.isSymbolicLink() || !missing(join(options.scratchDir, "pipeline-state.bin"))) {
    throw new Error("Fresh scratch directory required");
  }
  // Validate the slice before any save; a source mismatch is not an empty result.
  if (!Array.isArray(events)) throw new Error("Expected replay events");
  for (const event of events) {
    assertFixtureMetadata(event);
    if (event.slot < options.from || event.slot > options.to) throw new Error("Replay event outside requested range");
  }
  const store = new FilePipelineStore(options.scratchDir);
  const result = runPipeline({synthetic: true, read: () => structuredClone(events)}, store, options.registry, options);
  switch (target) {
    case "projection": return projectionModel(result);
    case "views": return viewsModel(result);
    case "search": return searchModel(result, options.context);
    case "notifications": return notificationsModel(result, options.context);
    default: throw new Error("Invalid replay target");
  }
}
