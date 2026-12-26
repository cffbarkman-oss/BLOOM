/** Read-only coverage evidence. None of these records assert settlement or complete history. */
import { constants as bufferConstants } from "node:buffer";
import { randomUUID } from "node:crypto";
import { appendFileSync, closeSync, fstatSync, mkdirSync, openSync, readFileSync,
  readSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { EventSource } from "@bark/stream";

export type HistoryGapReason = "unpersisted-batch" | "fetch-unresolved" | "fetch-unavailable"
  | "fetch-expired" | "decode-error" | "conflicting-occurrence";

export interface HistoryGap {
  source: EventSource;
  signature?: string;
  /** Null means the affected extent cannot be determined from available evidence. */
  slot: number | null;
  reason: HistoryGapReason;
  attempts?: number;
  /** Internal audit diagnostic; not exposed in public health. */
  occurrenceId?: string;
  conflictFields?: string[];
}

export interface UnknownInterval {
  from: number;
  to: number;
  status: "unknown";
}

export interface HistoryStatus {
  /** The recent-window store never proves complete chain coverage. */
  status: "unknown";
  /** A stored envelope alone cannot attest the provenance/finality of its observation. */
  finality: "unverified";
  unknownIntervals: UnknownInterval[];
  /** At least one observed problem whose extent is not known. */
  unknownExtent: boolean;
  malformedRows: number;
  /** Count of distinct conflicting canonical occurrence identities. */
  conflicts: number;
  /** Count of distinct source/signature decode quarantines. */
  quarantined: number;
  /** At least one observed event has no known transaction position. */
  orderingUncertain: boolean;
}

export const isSlot = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const reasons = new Set<HistoryGapReason>(["unpersisted-batch", "fetch-unresolved", "fetch-unavailable",
  "fetch-expired", "decode-error", "conflicting-occurrence"]);
const sources = new Set<EventSource>(["pumpfun", "pumpswap", "bags", "raydium", "meteora", "bark"]);
const text = (value: unknown): value is string => typeof value === "string" && value.length > 0;

function isGap(value: unknown): value is HistoryGap {
  return isRecord(value) && sources.has(value.source as EventSource) && reasons.has(value.reason as HistoryGapReason)
    && (value.slot === null || isSlot(value.slot))
    && (value.signature === undefined || text(value.signature))
    && (value.attempts === undefined || isSlot(value.attempts))
    && (value.occurrenceId === undefined || text(value.occurrenceId))
    && (value.conflictFields === undefined || (Array.isArray(value.conflictFields) && value.conflictFields.every(text)))
    && (value.reason !== "decode-error" || (text(value.signature) && value.slot !== null && typeof value.attempts === "number" && value.attempts > 0));
}

export interface GapEvidence {
  gaps: HistoryGap[];
  malformedRows: number;
}

function readOptional(path: string): { content: string | null; unreadable: boolean } {
  try {
    return { content: readFileSync(path, "utf8"), unreadable: false };
  } catch (error) {
    return { content: null, unreadable: (error as NodeJS.ErrnoException).code !== "ENOENT" };
  }
}

/** Read all complete entries independently; a damaged sidecar is never evidence of no gaps. */
export function readGapJournal(path: string): GapEvidence {
  const { content, unreadable } = readOptional(path);
  if (content === null) return { gaps: [], malformedRows: unreadable ? 1 : 0 };
  return parseGapRows(content);
}

function parseGapRows(content: string): GapEvidence {
  const gaps: HistoryGap[] = [];
  let malformedRows = 0;
  for (const line of content.split("\n")) {
    if (line.trim().length === 0) continue;
    try {
      const value: unknown = JSON.parse(line);
      if (!isGap(value)) throw new Error("invalid gap");
      gaps.push(value);
    } catch {
      malformedRows++;
    }
  }
  return { gaps, malformedRows };
}

/** Append-only evidence. A retry may write duplicate records but cannot erase a torn tail. */
export function appendGapJournal(path: string, gaps: readonly HistoryGap[]): void {
  if (gaps.length === 0) return;
  if (!gaps.every(isGap)) throw new Error("invalid history gap evidence");
  mkdirSync(dirname(path), { recursive: true });
  const fd = openSync(path, "a+");
  try {
    const size = fstatSync(fd).size;
    const tail = Buffer.alloc(1);
    const separator = size > 0 && (readSync(fd, tail, 0, 1, size - 1) !== 1 || tail[0] !== 10) ? "\n" : "";
    appendFileSync(fd, separator + gaps.map(gap => JSON.stringify(gap) + "\n").join(""), "utf8");
  } finally {
    closeSync(fd);
  }
}

/** The marker is a single batch snapshot, separate from permanently unknown observations. */
export function readPendingMarker(path: string): GapEvidence {
  const { content, unreadable } = readOptional(path);
  if (content === null) return { gaps: [], malformedRows: unreadable ? 1 : 0 };
  try {
    const parsed: unknown = JSON.parse(content);
    if (!Array.isArray(parsed)) return { gaps: [], malformedRows: 1 };
    const gaps = parsed.filter(isGap);
    return { gaps, malformedRows: parsed.length - gaps.length };
  } catch {
    return { gaps: [], malformedRows: 1 };
  }
}

export function replacePendingMarker(path: string, gaps: readonly HistoryGap[]): void {
  if (!gaps.every(isGap)) throw new Error("invalid pending history gap evidence");
  mkdirSync(dirname(path), { recursive: true });
  const temp = path + "." + randomUUID() + ".tmp";
  try {
    writeFileSync(temp, JSON.stringify(gaps) + "\n", { encoding: "utf8", flag: "wx" });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

export function clearPendingMarker(path: string): void {
  rmSync(path, { force: true });
}

export function unknownIntervals(slots: Iterable<number>): UnknownInterval[] {
  const intervals: UnknownInterval[] = [];
  for (const slot of [...new Set(slots)].sort((a, b) => a - b)) {
    const last = intervals[intervals.length - 1];
    if (last !== undefined && slot - last.to === 1) last.to = slot;
    else intervals.push({ from: slot, to: slot, status: "unknown" });
  }
  return intervals;
}

/** Join two lists of ordered, disjoint, non-adjacent intervals into one such list. The result
 * never shares an object with either input, so a caller may keep or edit it. */
export function mergeIntervals(a: readonly UnknownInterval[], b: readonly UnknownInterval[]): UnknownInterval[] {
  const merged: UnknownInterval[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    const next = j >= b.length || (i < a.length && a[i]!.from <= b[j]!.from) ? a[i++]! : b[j++]!;
    const last = merged[merged.length - 1];
    if (last !== undefined && next.from - last.to <= 1) last.to = Math.max(last.to, next.to);
    else merged.push({ from: next.from, to: next.to, status: "unknown" });
  }
  return merged;
}

/** Gap rows reduced to the facts a history status reports. Row order does not matter to it. */
export interface GapFold {
  intervals: UnknownInterval[];
  unknownExtent: boolean;
  malformedRows: number;
  quarantined: Set<string>;
  conflicts: Set<string>;
}

export function foldGaps(evidence: Iterable<{ gaps: readonly HistoryGap[]; malformedRows: number }>): GapFold {
  const slots = new Set<number>();
  const quarantined = new Set<string>();
  const conflicts = new Set<string>();
  let malformedRows = 0;
  let unknownExtent = false;
  for (const item of evidence) {
    malformedRows += item.malformedRows;
    if (item.malformedRows > 0) unknownExtent = true;
    for (const gap of item.gaps) {
      if (gap.slot === null) unknownExtent = true;
      else slots.add(gap.slot);
      if (gap.reason === "decode-error") quarantined.add(JSON.stringify([gap.source, gap.signature]));
      if (gap.reason === "conflicting-occurrence") conflicts.add(gap.occurrenceId ?? JSON.stringify([gap.source, gap.signature]));
    }
  }
  return { intervals: unknownIntervals(slots), unknownExtent, malformedRows, quarantined, conflicts };
}

/** Size of the union, walking only the smaller sets. */
export function countDistinct(sets: readonly ReadonlySet<string>[]): number {
  const ordered = [...sets].sort((a, b) => b.size - a.size);
  let count = 0;
  ordered.forEach((set, position) => {
    if (position === 0) count = set.size;
    else for (const value of set) if (!ordered.slice(0, position).some(earlier => earlier.has(value))) count++;
  });
  return count;
}

// Bound on the journal bytes one reader keeps. A longer journal is parsed in full on every read.
const MAX_KEPT_BYTES = 64 * 1024 * 1024;
const BLOCK_BYTES = 2 * 1024 * 1024;

/** Fill `target` from `position`, or report that the file ended first. */
function readExactly(fd: number, target: Buffer, position: number): boolean {
  for (let done = 0; done < target.length;) {
    const bytes = readSync(fd, target, done, target.length - done, position + done);
    if (bytes === 0) return false;
    done += bytes;
  }
  return true;
}

/** Compare the file's first bytes with `expected`, every one of them, a block at a time. */
function startsWith(fd: number, expected: Buffer): boolean {
  const buffer = Buffer.allocUnsafe(Math.min(expected.length, BLOCK_BYTES));
  for (let done = 0; done < expected.length;) {
    const block = buffer.subarray(0, Math.min(buffer.length, expected.length - done));
    if (!readExactly(fd, block, done) || !block.equals(expected.subarray(done, done + block.length))) return false;
    done += block.length;
  }
  return true;
}

/** Parse whole rows about a block at a time, so that a long journal never becomes one long string. */
function* parseBlocks(rows: Buffer): Generator<GapEvidence> {
  for (let from = 0; from < rows.length;) {
    const cut = rows.length - from <= BLOCK_BYTES ? rows.length : rows.lastIndexOf(10, from + BLOCK_BYTES) + 1;
    const to = cut > from ? cut : rows.indexOf(10, from) + 1; // one row longer than a block
    yield parseGapRows(rows.toString("utf8", from, to));
    from = to;
  }
}

interface KeptRows {
  /** The first `length` bytes are whole rows, each with its newline. The rest is spare room. */
  buffer: Buffer;
  length: number;
  /** The facts parsed from exactly those bytes. */
  facts: GapFold;
}

/** Repeated reads of one gap journal, always equal to a fresh `readGapJournal`.
 *
 * Every read loads the whole file. Kept facts are used only while the file still starts with
 * exactly the bytes they were parsed from; then only later rows are parsed. Any other content
 * (replaced, truncated, rewritten) is parsed from the start. File times are never trusted, and
 * whatever cannot be read this way is left to `readGapJournal`. */
export class GapJournalReader {
  private readonly path: string;
  private readonly maxKeptBytes: number;
  private kept: KeptRows | undefined;

  constructor(path: string, maxKeptBytes = MAX_KEPT_BYTES) {
    this.path = path;
    this.maxKeptBytes = maxKeptBytes;
  }

  /** The folds together cover the file. They are the reader's own state: do not edit them. */
  read(): readonly GapFold[] {
    const kept = this.kept;
    // Set again only by a complete read, so a failure on the way leaves nothing half updated.
    this.kept = undefined;
    let fd: number | undefined;
    try {
      fd = openSync(this.path, "r");
      const file = fstatSync(fd);
      // A file too long for one string is unreadable evidence; readGapJournal reports it so.
      const readable = file.isFile() && file.size <= bufferConstants.MAX_STRING_LENGTH;
      const folds = readable ? this.observe(fd, file.size, kept) : undefined;
      if (folds !== undefined) return folds;
    } catch (error) {
      if (fd === undefined && (error as NodeJS.ErrnoException).code === "ENOENT") return [];
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
    return [foldGaps([readGapJournal(this.path)])];
  }

  private observe(fd: number, reported: number, kept: KeptRows | undefined): readonly GapFold[] | undefined {
    const known = kept !== undefined && kept.length <= reported && startsWith(fd, kept.buffer.subarray(0, kept.length)) ? kept : undefined;
    const start = known?.length ?? 0;
    let buffer = known?.buffer ?? Buffer.alloc(0);
    let size = start;
    // Read until the file ends, not to its reported size: rows can arrive meanwhile, and a size can be wrong.
    for (;;) {
      const expected = Math.max(size, reported);
      if (buffer.length <= expected) {
        const larger = Buffer.allocUnsafeSlow(expected + (expected >> 3) + 4_096);
        buffer.copy(larger, 0, 0, size);
        buffer = larger;
      }
      const bytes = readSync(fd, buffer, size, buffer.length - size, size);
      if (bytes === 0) break;
      size += bytes;
      if (size > bufferConstants.MAX_STRING_LENGTH) return undefined;
    }
    if (size < reported) return undefined;
    const added = buffer.subarray(start, size);
    // Splitting at a newline byte cannot split a UTF-8 character. A final row without a newline
    // is never kept: another append may still complete or damage it.
    const end = added.lastIndexOf(10) + 1;
    const later = foldGaps(parseBlocks(added.subarray(0, end)));
    const facts = known === undefined ? later : end === 0 ? known.facts : extendFold(known.facts, later);
    const tail = foldGaps([parseGapRows(added.toString("utf8", end))]);
    if (size <= this.maxKeptBytes) this.kept = { buffer, length: start + end, facts };
    return [facts, tail];
  }
}

/** Add later rows of the same journal. The sets of `fold` are extended in place. */
function extendFold(fold: GapFold, more: GapFold): GapFold {
  for (const value of more.quarantined) fold.quarantined.add(value);
  for (const value of more.conflicts) fold.conflicts.add(value);
  return {
    intervals: more.intervals.length === 0 ? fold.intervals : mergeIntervals(fold.intervals, more.intervals),
    unknownExtent: fold.unknownExtent || more.unknownExtent,
    malformedRows: fold.malformedRows + more.malformedRows,
    quarantined: fold.quarantined, conflicts: fold.conflicts,
  };
}
