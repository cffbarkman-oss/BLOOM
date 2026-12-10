import { createHash } from "node:crypto";
import { constants, closeSync, fstatSync, lstatSync, openSync, readSync, type BigIntStats } from "node:fs";
import { basename } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { assertFixtureMetadata, type FixtureObservation, type Commitment } from "@bark/projection";
import { canonicalEventId, compareEvents, mergeReplayOccurrence, planBackfill, transactionPosition,
  type BackfillBatch, type EventEnvelope, type EventSource, type ReplayConflict, type SlotRange } from "@bark/stream";
import type { HistoryGap } from "@bark/runner";

const compare = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const slot = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const text = (v: unknown): v is string => typeof v === "string" && v.length > 0;

// Stable typed encoding: sort record keys, preserve ordered arrays, distinguish decimal
// bigint amounts from text, and keep absent versus explicit null distinct. No wall clock.
function canonical(value: unknown, depth = 0): unknown[] {
  if (depth > 64) throw new Error("Replay value nesting limit exceeded");
  if (value === null) return ["null"];
  if (value === undefined) return ["undefined"];
  if (typeof value === "bigint") return ["bigint", value.toString()];
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Nonfinite replay value");
    return ["number", Object.is(value, -0) ? "-0" : String(value)];
  }
  if (typeof value === "string" || typeof value === "boolean") return [typeof value, value];
  if (Array.isArray(value)) return ["array", Array.from(value, item => canonical(item, depth + 1))];
  if (value instanceof Map) {
    return ["map", [...value].map(([k, v]) => [canonical(k, depth + 1), canonical(v, depth + 1)])
      .sort((a, b) => compare(JSON.stringify(a[0]), JSON.stringify(b[0])) || compare(JSON.stringify(a[1]), JSON.stringify(b[1])))];
  }
  if (isRecord(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
    return ["record", Object.keys(value).sort(compare).map(k => [k, canonical(value[k], depth + 1)])];
  }
  throw new Error("Unsupported replay value");
}

/** Versioned deterministic content digest, not authentication or a completeness proof. */
export function canonicalReplayHash(value: unknown): string {
  return createHash("sha256").update("bark-replay-v1\n").update(JSON.stringify(canonical(value))).digest("hex");
}

export interface ReplayPartition {
  chain: string;
  programId: string;
  commitment: Commitment;
  source: EventSource;
}
export interface ScopedReplayConflict extends ReplayConflict {
  partition: ReplayPartition;
  incomingPartition: ReplayPartition;
}
export interface JournalPartition extends ReplayPartition {
  count: number;
  hash: string;
  /** Inclusive unobserved slots and diagnosed problems, not evidence a slot contained an event. */
  gaps: SlotRange[];
  /** Null when the existing bounded planner refuses this range. */
  backfill: BackfillBatch[] | null;
}
export interface JournalSidecar {
  kind: "history-gaps" | "decode-failures" | "pending";
  status: "absent" | "read" | "unavailable";
  count: number | null;
  malformed: number;
  /** Source/slot-level evidence only; a runner sidecar lacks program, chain and commitment. */
  evidence: HistoryGap[];
}
export interface ReplayJournalScan {
  events: FixtureObservation[];
  counts: {
    /** Physical journal rows, including invalid or unterminated rows. */
    rows: number;
    /** Distinct accepted occurrences in the requested window. */
    accepted: number;
    /** Exact or timestamp-only retries, across the full journal. */
    duplicates: number;
    /** Compatible enrichment rows, across the full journal. */
    enriched: number;
    malformed: number;
    conflicts: number;
    /** Distinct accepted occurrences outside the requested window. */
    outsideRange: number;
  };
  malformedLines: number[];
  conflicts: ScopedReplayConflict[];
  partitions: JournalPartition[];
  gaps: SlotRange[];
  backfill: BackfillBatch[] | null;
  unknownExtent: boolean;
  sourceHash: string;
  orderingUncertain: boolean;
  sidecars: JournalSidecar[];
  // A local journal cannot attest finalized provider completeness.
  coverage: "unknown";
}

const partition = (event: FixtureObservation): ReplayPartition => ({
  chain: event.chain, programId: event.programId, commitment: event.commitment, source: event.source,
});
const partitionKey = (p: ReplayPartition): string => JSON.stringify([p.chain, p.programId, p.commitment, p.source]);

const MAX_JOURNAL_BYTES = 128 * 1024 * 1024;
const sameStamp = (a: BigIntStats, b: BigIntStats): boolean =>
  a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;

function fileStamp(path: string): BigIntStats | null {
  try { return lstatSync(path, {bigint: true}); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

/** Bound reads to a regular-file snapshot; reject changes/replacement, symlinks
 * and special files. Multi-file consistent observation requires a quiescent writer. */
function stableRead(path: string, stamp: BigIntStats): Buffer {
  if (!stamp.isFile() || stamp.size > BigInt(MAX_JOURNAL_BYTES)) throw new Error("Replay input is not a bounded regular file");
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  try {
    if (!sameStamp(stamp, fstatSync(fd, {bigint: true}))) throw new Error("Replay input changed");
    const bytes = Buffer.alloc(Number(stamp.size));
    for (let offset = 0; offset < bytes.length;) {
      const n = readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (n === 0) throw new Error("Replay input changed");
      offset += n;
    }
    const after = fileStamp(path);
    if (!sameStamp(stamp, fstatSync(fd, {bigint: true})) || after === null || !sameStamp(stamp, after)) {
      throw new Error("Replay input changed");
    }
    return bytes;
  } finally { closeSync(fd); }
}

function* lines(bytes: Buffer): Iterable<{line: number; bytes: Buffer; complete: boolean}> {
  let from = 0, line = 1;
  while (from < bytes.length) {
    const next = bytes.indexOf(10, from);
    if (next === -1) {
      yield {line, bytes: bytes.subarray(from), complete: false};
      break;
    }
    yield {line, bytes: bytes.subarray(from, next), complete: true};
    from = next + 1;
    line++;
  }
}

function json(bytes: Buffer): unknown {
  // Unlike Buffer.toString(), reject invalid UTF-8 instead of changing text.
  return JSON.parse(new TextDecoder("utf-8", {fatal: true}).decode(bytes));
}

function fixture(value: unknown): FixtureObservation {
  if (!isRecord(value) || value.synthetic !== true || !Object.hasOwn(value, "payload")) {
    throw new Error("Expected synthetic event envelope");
  }
  if (isRecord(value.payload)) {
    // Journal codec of FileEventStore, with exact legacy integer support only.
    // Retain malformed payloads for pipeline quarantine; unrepresentable amounts
    // must fail before identity merge (numeric rounding may already have occurred).
    for (const key of ["baseSize", "quoteSize"]) {
      const raw = value.payload[key];
      if (raw === undefined) continue;
      if (typeof raw === "string" && /^-?(0|[1-9][0-9]*)$/.test(raw) && raw !== "-0") {
        value.payload[key] = BigInt(raw);
      } else if (typeof raw === "number" && Number.isSafeInteger(raw) && !Object.is(raw, -0)) {
        value.payload[key] = BigInt(raw);
      } else throw new Error("Invalid stored amount");
    }
  }
  const event = value as unknown as EventEnvelope;
  assertFixtureMetadata(event);
  return {...event, id: canonicalEventId(event)} as FixtureObservation;
}

const GAP_REASONS = new Set<HistoryGap["reason"]>([
  "unpersisted-batch", "fetch-unresolved", "fetch-unavailable", "fetch-expired", "decode-error", "conflicting-occurrence",
]);
const SOURCES = new Set<EventSource>(["pumpfun", "pumpswap", "bags", "raydium", "meteora", "bark"]);
function gap(value: unknown): HistoryGap {
  if (!isRecord(value) || !SOURCES.has(value.source as EventSource) || !GAP_REASONS.has(value.reason as HistoryGap["reason"]) ||
      (value.slot !== null && !slot(value.slot)) ||
      (value.signature !== undefined && !text(value.signature)) ||
      (value.attempts !== undefined && !slot(value.attempts)) ||
      (value.occurrenceId !== undefined && !text(value.occurrenceId)) ||
      (value.conflictFields !== undefined && (!Array.isArray(value.conflictFields) || !value.conflictFields.every(text))) ||
      (value.reason === "decode-error" && (!text(value.signature) || value.slot === null || !slot(value.attempts) || value.attempts === 0))) {
    throw new Error("Invalid runner gap evidence");
  }
  // Do not propagate arbitrary sidecar extensions or payloads.
  const v = value as unknown as HistoryGap;
  return {source: v.source, slot: v.slot, reason: v.reason,
    ...(v.signature === undefined ? {} : {signature: v.signature}),
    ...(v.attempts === undefined ? {} : {attempts: v.attempts}),
    ...(v.occurrenceId === undefined ? {} : {occurrenceId: v.occurrenceId}),
    ...(v.conflictFields === undefined ? {} : {conflictFields: v.conflictFields})};
}

function readSidecar(path: string, kind: JournalSidecar["kind"], stamp: BigIntStats | null): JournalSidecar {
  if (stamp === null) return {kind, status: "absent", count: null, malformed: 0, evidence: []};
  let bytes: Buffer;
  try { bytes = stableRead(path, stamp); }
  catch { return {kind, status: "unavailable", count: null, malformed: 0, evidence: []}; }
  const evidence: HistoryGap[] = [];
  let malformed = 0;
  const add = (value: unknown) => {
    try { evidence.push(gap(value)); }
    catch { malformed++; }
  };
  if (kind === "pending") {
    try {
      const parsed = json(bytes);
      if (!Array.isArray(parsed)) throw new Error("Invalid pending marker");
      parsed.forEach(add);
    } catch { malformed++; }
  } else {
    for (const line of lines(bytes)) {
      try {
        if (!line.complete) throw new Error("Unterminated gap record");
        add(json(line.bytes));
      } catch { malformed++; }
    }
  }
  return {kind, status: "read", count: evidence.length, malformed, evidence};
}

function inWindow(at: number, from: number, to: number): boolean { return at >= from && at <= to; }

function unionRanges(input: SlotRange[]): SlotRange[] {
  const result: SlotRange[] = [];
  for (const range of input.sort((a, b) => a.from - b.from || a.to - b.to)) {
    const last = result.at(-1);
    if (last !== undefined && range.from - last.to <= 1) last.to = Math.max(last.to, range.to);
    else result.push({...range});
  }
  return result;
}

function missingSlots(events: readonly FixtureObservation[], from: number, to: number): SlotRange[] {
  const result: SlotRange[] = [];
  const slots = [...new Set(events.map(event => event.slot))].sort((a,b) => a - b);
  let cursor = from;
  for (const seen of slots) {
    if (seen > cursor) result.push({from: cursor, to: seen - 1});
    if (seen === to) return result; // Never compute MAX_SAFE_INTEGER + 1.
    cursor = seen + 1;
  }
  result.push({from: cursor, to});
  return result;
}

const SLOTS_PER_BATCH = 500;
function plan(gaps: SlotRange[], budget = 100_000): BackfillBatch[] | null {
  let batches = 0;
  for (const gap of gaps) {
    const slots = gap.to - gap.from + 1;
    if (!Number.isSafeInteger(slots)) return null;
    batches += Math.ceil(slots / SLOTS_PER_BATCH);
    if (batches > budget) return null;
  }
  try { return planBackfill(gaps, {maxSlotsPerBatch: SLOTS_PER_BATCH}); }
  catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return null; // Keep ranges available for manual partitioning; don't present an empty plan.
  }
}

/** Read the entire synthetic JSONL before selecting an inclusive checkpoint interval,
 * so an occurrence conflicting across the interval boundary is not silently accepted.
 * No journal repair, acknowledgement, RPC request or live-store write occurs. */
export function scanReplayJournal(path: string, from: number, to: number): ReplayJournalScan {
  if (!slot(from) || !slot(to) || from > to) throw new Error("Invalid replay interval");
  if (!basename(path).endsWith(".synthetic.jsonl")) throw new Error("Replay requires a .synthetic.jsonl journal");
  const suffixes = [
    {kind: "history-gaps", suffix: ".history-gaps.jsonl"},
    {kind: "decode-failures", suffix: ".decode-failures.jsonl"},
    {kind: "pending", suffix: ".pending.json"},
  ] as const;
  const stamp = fileStamp(path);
  if (stamp === null) throw new Error("Replay journal unavailable");
  const sidecarStamps = suffixes.map(({suffix}) => {
    try { return fileStamp(path + suffix); }
    catch { return undefined; }
  });
  const bytes = stableRead(path, stamp);
  const sidecars = suffixes.map(({kind, suffix}, i): JournalSidecar => {
    const before = sidecarStamps[i];
    if (before === undefined) return {kind, status: "unavailable", count: null, malformed: 0, evidence: []};
    const result = readSidecar(path + suffix, kind, before);
    // Detect appearance/removal/replacement while the journal was read.
    try {
      const after = fileStamp(path + suffix);
      if (before === null ? after !== null : after === null || !sameStamp(before, after)) {
        return {kind, status: "unavailable", count: null, malformed: 0, evidence: []};
      }
    } catch { return {kind, status: "unavailable", count: null, malformed: 0, evidence: []}; }
    return result;
  });
  const after = fileStamp(path);
  if (after === null || !sameStamp(stamp, after)) throw new Error("Replay input changed");

  const counts: ReplayJournalScan["counts"] = {rows: 0, accepted: 0, duplicates: 0, enriched: 0, malformed: 0, conflicts: 0, outsideRange: 0};
  const malformedLines: number[] = [];
  const malformedSlots = new Set<number>();
  const occurrences = new Map<string, FixtureObservation>();
  const partitionFacts = new Map<string, ReplayPartition>();
  const conflicts: ScopedReplayConflict[] = [];
  for (const line of lines(bytes)) {
    counts.rows++;
    let raw: unknown;
    let incoming: FixtureObservation;
    try {
      if (!line.complete) throw new Error("Unterminated journal row");
      raw = json(line.bytes);
      incoming = fixture(raw);
      // Reject nonfinite values at row admission rather than while hashing.
      canonicalReplayHash(incoming);
    } catch {
      counts.malformed++;
      malformedLines.push(line.line);
      if (isRecord(raw) && slot(raw.slot)) malformedSlots.add(raw.slot);
      continue;
    }
    const p = partition(incoming);
    partitionFacts.set(partitionKey(p), p);
    // Same occurrence on separate commitment tracks or chains is not a retry.
    // Do not put programId into this key: a changed program for the same occurrence
    // is contradictory, not a second legitimate occurrence.
    const key = JSON.stringify([incoming.chain, incoming.commitment, incoming.id]);
    const first = occurrences.get(key);
    if (first === undefined) { occurrences.set(key, incoming); continue; }
    // Prompt 25 accepts repeated observation timestamps. First timestamp wins.
    const merged = mergeReplayOccurrence(first, {...incoming, observedAt: first.observedAt});
    if (merged.conflictFields.length > 0) {
      counts.conflicts++;
      conflicts.push({id: first.id, fields: merged.conflictFields, firstSlot: first.slot, incomingSlot: incoming.slot,
        partition: partition(first), incomingPartition: p});
    } else if (isDeepStrictEqual(first, merged.event)) counts.duplicates++;
    else {
      counts.enriched++;
      occurrences.set(key, merged.event);
    }
  }
  const events = [...occurrences.values()].filter(event => inWindow(event.slot, from, to))
    .sort((a,b) => compareEvents(a,b) || compare(partitionKey(partition(a)), partitionKey(partition(b))));
  counts.accepted = events.length;
  counts.outsideRange = occurrences.size - events.length;
  const problemSlots = (slots: Iterable<number>): SlotRange[] => [...slots].filter(at => inWindow(at, from, to)).map(at => ({from: at, to: at}));
  const sidecarEvidence = sidecars.flatMap(s => s.evidence);
  const byPartition = new Map<string, FixtureObservation[]>();
  for (const event of events) {
    const key = partitionKey(partition(event));
    const bucket = byPartition.get(key) ?? [];
    bucket.push(event);
    byPartition.set(key, bucket);
  }
  const conflictSlots = new Map<string, number[]>();
  for (const conflict of conflicts) {
    for (const [p, at] of [[conflict.partition, conflict.firstSlot], [conflict.incomingPartition, conflict.incomingSlot]] as const) {
      const key = partitionKey(p);
      const prior = conflictSlots.get(key) ?? [];
      prior.push(at);
      conflictSlots.set(key, prior);
    }
  }
  const sidecarSlots = new Map<EventSource, number[]>();
  for (const evidence of sidecarEvidence) {
    if (evidence.slot === null) continue;
    const prior = sidecarSlots.get(evidence.source) ?? [];
    prior.push(evidence.slot);
    sidecarSlots.set(evidence.source, prior);
  }
  let remainingBatches = 100_000;
  const partitions = [...partitionFacts].sort(([a], [b]) => compare(a,b)).map(([key, p]): JournalPartition => {
    const bucket = byPartition.get(key) ?? [];
    const problem = [...malformedSlots, ...(conflictSlots.get(key) ?? []), ...(sidecarSlots.get(p.source) ?? [])];
    const gaps = unionRanges([...missingSlots(bucket, from, to), ...problemSlots(problem)]);
    const backfill = plan(gaps, remainingBatches);
    if (backfill !== null) remainingBatches -= backfill.length;
    return {...p, count: bucket.length, hash: canonicalReplayHash(bucket), gaps, backfill};
  });
  const gaps = unionRanges([...partitions.flatMap(p => p.gaps),
    ...(partitions.length === 0 ? [{from,to}] : []),
    ...problemSlots(sidecarEvidence.flatMap(g => g.slot === null ? [] : [g.slot])),
    ...problemSlots(malformedSlots)]);
  return {
    events, counts, partitions, conflicts, malformedLines, gaps, backfill: plan(gaps), sidecars,
    unknownExtent: counts.malformed > 0 || partitions.length === 0 ||
      sidecars.some(s => s.status === "unavailable" || s.malformed > 0 || s.evidence.some(g => g.slot === null)),
    sourceHash: createHash("sha256").update(bytes).digest("hex"),
    orderingUncertain: events.some(event => transactionPosition(event) === "unknown-position"),
    coverage: "unknown",
  };
}
