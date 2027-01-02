/** Offline replay orchestration. No imports from provider, delivery or money paths. */
import { constants, closeSync, fstatSync, fsyncSync, lstatSync, mkdtempSync, openSync,
  readSync, realpathSync, renameSync, writeFileSync, type BigIntStats } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseProgramRegistry, type ProgramRegistry } from "@bark/projection";
import { planBackfill, type BackfillBatch } from "@bark/stream";
import { canonicalReplayHash, scanReplayJournal, type ReplayJournalScan } from "./replay-journal.js";
import { rebuildModel, readLiveProjection, type ModelPartition, type ModelResult, type PipelineProblem, type ReplayTarget } from "./replay-models.js";

export interface ReplayOptions {
  readonly from: number;
  readonly to: number;
  readonly target: ReplayTarget;
  readonly journal: string;
  readonly liveDir: string;
  readonly scratchParent?: string;
  readonly sourceId: string;
  readonly programs?: string;
  readonly context?: string;
}

interface Scope {
  readonly version: 1;
  readonly synthetic: true;
  readonly target: ReplayTarget;
  readonly from: number;
  readonly to: number;
  readonly sourceId: string;
  readonly programsHash: string;
  readonly contextHash: string | null;
}
export interface ReplaySnapshot extends Scope {
  readonly partitions: readonly ModelPartition[];
}
interface Summary { readonly count: number; readonly hash: string }
interface PartitionDiff {
  readonly key: string;
  readonly rebuilt: Summary | null;
  readonly live: Summary | null;
  readonly status: "equal" | "changed" | "only-rebuilt" | "only-live" | "unknown";
}
export interface ReplayReport {
  readonly version: 1;
  readonly synthetic: true;
  readonly dryRun: true;
  readonly target: ReplayTarget;
  readonly from: number;
  readonly to: number;
  readonly sourceId: string;
  readonly scratchDir: string;
  readonly status: "match" | "different" | "incomplete";
  readonly journal: Omit<ReplayJournalScan, "events"> | null;
  /** Decoder failures and unknown/disabled programs merit review even when
   * all journal observation slots were present. */
  readonly pipelineProblems: readonly PipelineProblem[] | null;
  readonly pipelineBackfill: readonly BackfillBatch[] | null;
  readonly rebuiltCount: number | null;
  readonly liveCount: number | null;
  readonly partitions: readonly PartitionDiff[];
  readonly issues: readonly string[];
  readonly networkReads: 0;
  readonly coverage: "unknown";
  readonly liveModified: false;
}

const defaultPrograms = fileURLToPath(new URL("../../../../config/programs.json", import.meta.url));
const MAX_JSON_BYTES = 128 * 1024 * 1024;
const targets: readonly ReplayTarget[] = ["projection", "search", "views", "notifications"];
const byText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const missing = (error: unknown) => (error as NodeJS.ErrnoException | null)?.code === "ENOENT";
const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
function stamp(path: string): BigIntStats {
  const s = lstatSync(path, {bigint: true});
  if (!s.isFile()) throw new Error("Not a regular snapshot file");
  return s;
}
function sameStamp(a: BigIntStats, b: BigIntStats): boolean {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size &&
    a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}

/** Stable bounded observation of a stopped writer's file. Never treats absence as empty. */
export function readStableFile(path: string, maxBytes: number): Buffer {
  const initial = stamp(path);
  if (initial.size > BigInt(maxBytes)) throw new Error("Snapshot size limit");
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let bytes: Buffer;
  try {
    if (!sameStamp(initial, fstatSync(fd, {bigint: true}))) throw new Error("Snapshot changed");
    bytes = Buffer.alloc(Number(initial.size));
    let count = 0;
    while (count < bytes.length) {
      const next = readSync(fd, bytes, count, bytes.length - count, count);
      if (next === 0) throw new Error("Snapshot truncated");
      count += next;
    }
    if (!sameStamp(initial, fstatSync(fd, {bigint: true})) || !sameStamp(initial, stamp(path))) {
      throw new Error("Snapshot changed");
    }
  } finally { closeSync(fd); }
  return bytes;
}
function readJson(path: string): unknown {
  return JSON.parse(new TextDecoder("utf-8", {fatal: true}).decode(readStableFile(path, MAX_JSON_BYTES)));
}

/** Resolve even an absent live path through its nearest existing ancestor.
 * Reject dangling links and non-directory ancestors rather than guessing. */
function canonicalDirectory(path: string): string {
  const absolute = resolve(path);
  let s;
  try { s = lstatSync(absolute); }
  catch (error) {
    if (!missing(error) || dirname(absolute) === absolute) throw error;
    return join(canonicalDirectory(dirname(absolute)), basename(absolute));
  }
  if (!s.isDirectory() && !s.isSymbolicLink()) throw new Error("Live directory is not a directory");
  const canonical = realpathSync(absolute);
  if (!lstatSync(canonical).isDirectory()) throw new Error("Live directory is not a directory");
  return canonical;
}
function within(parent: string, child: string): boolean {
  const path = relative(parent, child);
  return path === "" || (!isAbsolute(path) && path !== ".." && !path.startsWith(".." + sep));
}

function checkedOptions(options: ReplayOptions): void {
  if (![options.from, options.to].every(slot => Number.isSafeInteger(slot) && slot >= 0) ||
      options.to < options.from || !targets.includes(options.target) ||
      ![options.sourceId, options.journal, options.liveDir].every(s => typeof s === "string" && s.trim() !== "") ||
      (options.context !== undefined && (typeof options.context !== "string" || !options.context.trim())) ||
      (options.programs !== undefined && (typeof options.programs !== "string" || !options.programs.trim())) ||
      (options.scratchParent !== undefined && (typeof options.scratchParent !== "string" || !options.scratchParent.trim()))) {
    throw new Error("Invalid replay options");
  }
}

/** Normalize exact bigint observations to decimal wire strings, without rounding.
 * Object keys are ordered for stable artifacts; array order retains model semantics. */
function wireValue(value: unknown, depth = 0): unknown {
  if (depth > 60) throw new Error("Replay snapshot nesting limit");
  if (typeof value === "bigint") return value.toString();
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return Object.is(value, -0) ? 0 : value;
  if (Array.isArray(value)) return Array.from(value, item => wireValue(item, depth + 1));
  if (record(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
    return Object.fromEntries(Object.keys(value).sort(byText)
      .filter(key => value[key] !== undefined).map(key => [key, wireValue(value[key], depth + 1)]));
  }
  throw new Error("Unsupported replay snapshot value");
}

function normalizedPartitions(partitions: readonly ModelPartition[]): ModelPartition[] {
  if (!Array.isArray(partitions)) throw new Error("Invalid partitions");
  const seen = new Set<string>();
  return Array.from(partitions, part => {
    if (!record(part) || Object.keys(part).some(key => key !== "key" && key !== "rows") ||
        typeof part.key !== "string" || !part.key || !Array.isArray(part.rows) || seen.has(part.key)) {
      throw new Error("Invalid model partition");
    }
    seen.add(part.key);
    const rows = Array.from(part.rows, row => wireValue(row));
    // Validate the entire partition before publishing any comparison outcome.
    canonicalReplayHash(rows);
    return {key: part.key, rows};
  }).sort((a, b) => byText(a.key, b.key));
}

/** A baseline is a detached, scope-bound host export, not a trusted journal or
 * permission grant. Compare full rows, never caller-supplied hashes/counts. */
function modelScope(options: Pick<ReplayOptions, "target" | "from" | "to" | "sourceId">,
  registry: ProgramRegistry, context: unknown): Scope {
  return {version: 1, synthetic: true, target: options.target, from: options.from, to: options.to,
    sourceId: options.sourceId, programsHash: canonicalReplayHash([...registry.values()].sort((a, b) => byText(a.programId, b.programId))),
    contextHash: context === undefined ? null : canonicalReplayHash(context)};
}

/** Host-side export encoding for a detached, independently observed synthetic
 * model snapshot. Does not read or write any file or authorize disclosure. */
export function makeReplaySnapshot(options: Pick<ReplayOptions, "target" | "from" | "to" | "sourceId">,
  registry: ProgramRegistry, context: unknown, partitions: readonly ModelPartition[]): ReplaySnapshot {
  return {...modelScope(options, registry, context), partitions: normalizedPartitions(partitions)};
}

function readSnapshot(path: string, scope: Scope): ModelPartition[] {
  const raw = readJson(path);
  if (!record(raw) || Object.keys(raw).length !== Object.keys(scope).length + 1 ||
      Object.entries(scope).some(([key, value]) => raw[key] !== value) || !Array.isArray(raw.partitions)) {
    throw new Error("Snapshot scope mismatch");
  }
  return normalizedPartitions(raw.partitions as unknown as ModelPartition[]);
}

function atomicJson(directory: string, name: string, value: unknown): void {
  // Private, brand-new directory owned by this invocation. Never overwrite
  // an operator path, never publish via a partially written target filename.
  const temporary = join(directory, "." + name + ".tmp");
  const bytes = JSON.stringify(value, (_key, item: unknown) => typeof item === "bigint" ? item.toString() : item) + "\n";
  if (Buffer.byteLength(bytes) > MAX_JSON_BYTES) throw new Error("Snapshot output size limit");
  const fd = openSync(temporary, "wx", 0o600);
  try { writeFileSync(fd, bytes, "utf8"); fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(temporary, join(directory, name));
  const dirfd = openSync(directory, "r");
  try { fsyncSync(dirfd); } finally { closeSync(dirfd); }
}
function compare(rebuilt: readonly ModelPartition[] | null, live: readonly ModelPartition[] | null): PartitionDiff[] {
  const summarize = (parts: readonly ModelPartition[] | null) =>
    new Map(parts?.map(p => [p.key, {count: p.rows.length, hash: canonicalReplayHash(p.rows)}]));
  const left = summarize(rebuilt), right = summarize(live);
  return [...new Set([...left.keys(), ...right.keys()])].sort(byText).map(key => {
    const a = left.get(key) ?? null, b = right.get(key) ?? null;
    const status = rebuilt === null || live === null ? "unknown" : a === null ? "only-live" :
      b === null ? "only-rebuilt" : a.count === b.count && a.hash === b.hash ? "equal" : "changed";
    return {key, rebuilt: a, live: b, status};
  });
}
const count = (parts: readonly ModelPartition[] | null) => parts === null ? null :
  parts.reduce((total, partition) => total + partition.rows.length, 0);

/** Only dry runs exist. Any future promotion must use a separately qualified
 * explicit atomic adoption protocol (Q08); no live path is ever opened for write.
 * Real-data recovery and scratch retention need approved Q05 policy.
 */
export function replay(options: ReplayOptions): ReplayReport {
  checkedOptions(options);
  const liveDir = canonicalDirectory(options.liveDir);
  const parent = realpathSync(options.scratchParent ?? tmpdir());
  if (!lstatSync(parent).isDirectory() || within(liveDir, parent)) {
    throw new Error("Scratch parent must be outside the live directory");
  }
  const scratchDir = mkdtempSync(join(parent, "bark-replay-"));
  const issues: string[] = [];
  let evidence: ReplayReport["journal"] = null;
  let rebuilt: ModelPartition[] | null = null;
  let live: ModelPartition[] | null = null;
  let pipelineProblems: readonly PipelineProblem[] | null = null;
  let pipelineBackfill: readonly BackfillBatch[] | null = null;
  try {
    const {events, ...diagnostics} = scanReplayJournal(options.journal, options.from, options.to);
    evidence = diagnostics;
    if (diagnostics.counts.malformed > 0 || diagnostics.unknownExtent) issues.push("journal-malformed-or-unknown-extent");
    if (diagnostics.conflicts.length > 0) issues.push("journal-conflicts");
    if (diagnostics.gaps.length > 0 || diagnostics.partitions.some(p => p.gaps.length > 0)) issues.push("journal-observation-gaps");
    if (diagnostics.backfill === null || diagnostics.partitions.some(p => p.backfill === null)) issues.push("backfill-plan-unavailable");

    const registry = parseProgramRegistry(readJson(options.programs ?? defaultPrograms));
    const contextPath = options.context;
    let context: unknown;
    if (contextPath !== undefined) {
      if (!basename(contextPath).includes(".synthetic.") || !basename(realpathSync(contextPath)).includes(".synthetic.")) {
        throw new Error("Synthetic context filename required");
      }
      context = readJson(contextPath);
      if (!record(context) || context.synthetic !== true) throw new Error("Synthetic context required");
    }
    const scope = modelScope(options, registry, context);
    const modelOptions = {...options, registry, scratchDir, context};
    const model = rebuildModel(options.target, events, modelOptions);
    issues.push(...model.issues);
    pipelineProblems = model.pipelineProblems;
    try { pipelineBackfill = planBackfill(pipelineProblems.map(p => ({from: p.slot, to: p.slot}))); }
    catch { issues.push("pipeline-backfill-plan-unavailable"); }
    const snapshot = makeReplaySnapshot(options, registry, context, model.partitions);
    rebuilt = snapshot.partitions.slice();
    atomicJson(scratchDir, "replay-" + options.target + ".json", snapshot);

    try {
      if (options.target === "projection") {
        const native = join(liveDir, "pipeline-state.bin");
        const before = stamp(native);
        if (before.size > BigInt(MAX_JSON_BYTES)) throw new Error("Live snapshot size limit");
        const baseline: ModelResult = readLiveProjection(liveDir, modelOptions);
        if (!sameStamp(before, stamp(native))) throw new Error("Live projection changed");
        live = normalizedPartitions(baseline.partitions);
        issues.push(...baseline.issues.map(issue => "live:" + issue));
      } else {
        live = readSnapshot(join(liveDir, "replay-" + options.target + ".json"), scope);
      }
    } catch {
      issues.push("live-baseline-unavailable-or-scope-mismatch");
    }
  } catch {
    // The local model/loggers may contain input details. Keep operator reports
    // bounded to diagnostic codes rather than echoing arbitrary exception text.
    issues.push("rebuild-unavailable");
  }
  const partitions = compare(rebuilt, live);
  const report: ReplayReport = {
    version: 1, synthetic: true, dryRun: true, target: options.target, from: options.from, to: options.to,
    sourceId: options.sourceId, scratchDir, status: issues.length || rebuilt === null || live === null ? "incomplete" :
      partitions.some(p => p.status !== "equal") ? "different" : "match",
    journal: evidence, pipelineProblems, pipelineBackfill, rebuiltCount: count(rebuilt), liveCount: count(live), partitions, issues: [...new Set(issues)],
    networkReads: 0, coverage: "unknown", liveModified: false,
  };
  // Completion marker is last; a killed process leaves an inspectable, but
  // unpublished scratch generation. Never resume or adopt an orphan implicitly.
  atomicJson(scratchDir, "report.json", report);
  return report;
}
