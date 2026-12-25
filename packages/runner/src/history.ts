/** Read-only coverage evidence. None of these records assert settlement or complete history. */
import { constants as bufferConstants } from "node:buffer";
import { createHash, randomUUID, type Hash } from "node:crypto";
import { appendFileSync, closeSync, constants, fstatSync, mkdirSync, openSync, readFileSync,
  readSync, renameSync, rmSync, writeFileSync, type BigIntStats } from "node:fs";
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

export function foldGaps({ gaps, malformedRows }: { gaps: readonly HistoryGap[]; malformedRows: number }): GapFold {
  const slots = new Set<number>();
  const quarantined = new Set<string>();
  const conflicts = new Set<string>();
  let unknownExtent = malformedRows > 0;
  for (const gap of gaps) {
    if (gap.slot === null) unknownExtent = true;
    else slots.add(gap.slot);
    if (gap.reason === "decode-error") quarantined.add(JSON.stringify([gap.source, gap.signature]));
    if (gap.reason === "conflicting-occurrence") conflicts.add(gap.occurrenceId ?? JSON.stringify([gap.source, gap.signature]));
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

const HASH_CHUNK_BYTES = 1024 * 1024;
// Bound on what one reader keeps between reads. Beyond it, every read parses the whole file.
const MAX_RETAINED_FOLD_BYTES = 64 * 1024 * 1024;

const sameStamp = (a: BigIntStats, b: BigIntStats): boolean => a.dev === b.dev && a.ino === b.ino &&
  a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;

/** File times come from a coarse clock, so a write soon after the recorded one can leave every
 * stat field unchanged. The clock moves at least every 10 ms on Linux, but only every 1 or 2 s on
 * filesystems that store whole seconds. A file time ahead of our clock never counts as settled. */
function hasSettled(stamp: BigIntStats, observedAtMs: number): boolean {
  const windowMs = stamp.ctimeNs % 1_000_000n === 0n ? 2_000 : 100;
  return observedAtMs - Number(stamp.ctimeNs / 1_000_000n) > windowMs;
}

/** Fill `target` from `position`, or report that the file ended first. */
function readExactly(fd: number, target: Buffer, position: number): boolean {
  for (let done = 0; done < target.length;) {
    const bytes = readSync(fd, target, done, target.length - done, position + done);
    if (bytes === 0) return false;
    done += bytes;
  }
  return true;
}

function hashPrefix(fd: number, length: number, hash: Hash): boolean {
  const buffer = Buffer.allocUnsafe(Math.min(length, HASH_CHUNK_BYTES));
  for (let done = 0; done < length;) {
    const chunk = buffer.subarray(0, Math.min(buffer.length, length - done));
    if (!readExactly(fd, chunk, done)) return false;
    hash.update(chunk);
    done += chunk.length;
  }
  return true;
}

function retainedBytes(fold: GapFold): number {
  let bytes = fold.intervals.length * 64;
  for (const set of [fold.quarantined, fold.conflicts]) for (const value of set) bytes += 64 + value.length;
  return bytes;
}

interface KnownJournal {
  stamp: BigIntStats;
  /** The stamp was already old when the bytes were read, so a write that starts later must change
   * it. An append that was under way changes the size. Not seen until the next change: an overwrite
   * of the same size that stalled for longer than the settle window (the kernel sets the times
   * before it copies the data), a store through a memory map, and a disk fault. Nothing in Bark
   * writes a gap journal in those ways; it only appends. */
  settled: boolean;
  /** All rows up to the last newline, and the digest of exactly those bytes. */
  rows: GapFold;
  rowBytes: number;
  digest: string;
  /** A final row without a newline. Another append may still complete or damage it. */
  tail: GapFold;
}

/** Repeated reads of one gap journal, always equal to a fresh `readGapJournal`.
 *
 * Kept rows are evidence only while the file proves them. A settled, unchanged stamp needs no
 * read. In every other case all bytes are read again: rows whose SHA-256 still matches are not
 * parsed twice, and anything else (replaced, truncated, rewritten) is parsed from the start.
 * If the file changes during the read, or cannot be observed, `readGapJournal` decides. */
export class GapJournalReader {
  private readonly path: string;
  private readonly maxRetainedBytes: number;
  private known: KnownJournal | undefined;

  constructor(path: string, maxRetainedBytes = MAX_RETAINED_FOLD_BYTES) {
    this.path = path;
    this.maxRetainedBytes = maxRetainedBytes;
  }

  /** The folds together cover the file. They are the reader's own state: do not edit them. */
  read(): readonly GapFold[] {
    let fd: number | undefined;
    try {
      fd = openSync(this.path, constants.O_RDONLY | constants.O_NONBLOCK);
      const observed = this.observe(fd);
      if (observed !== undefined) return observed;
    } catch (error) {
      this.known = undefined;
      if (fd === undefined && (error as NodeJS.ErrnoException).code === "ENOENT") return [];
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
    return [foldGaps(readGapJournal(this.path))];
  }

  private observe(fd: number): readonly GapFold[] | undefined {
    const startedAt = Date.now();
    const stamp = fstatSync(fd, { bigint: true });
    const known = this.known;
    if (known !== undefined && known.settled && sameStamp(known.stamp, stamp)) return [known.rows, known.tail];
    // A file too long for one string is unreadable evidence; readGapJournal reports it so.
    if (!stamp.isFile() || stamp.size > BigInt(bufferConstants.MAX_STRING_LENGTH)) return undefined;

    const size = Number(stamp.size);
    let hash = createHash("sha256");
    const verified = known !== undefined && known.rowBytes <= size &&
      hashPrefix(fd, known.rowBytes, hash) && hash.copy().digest("hex") === known.digest ? known : undefined;
    if (verified === undefined) hash = createHash("sha256");
    const start = verified?.rowBytes ?? 0;
    const bytes = Buffer.allocUnsafe(size - start);
    if (!readExactly(fd, bytes, start) || !sameStamp(stamp, fstatSync(fd, { bigint: true }))) return undefined;

    // Splitting at a newline byte cannot split a UTF-8 character.
    const end = bytes.lastIndexOf(10) + 1;
    let rows = foldGaps(parseGapRows(bytes.toString("utf8", 0, end)));
    const tail = foldGaps(parseGapRows(bytes.toString("utf8", end)));
    if (verified !== undefined) rows = end === 0 ? verified.rows : extendFold(verified.rows, rows);
    this.known = retainedBytes(rows) > this.maxRetainedBytes ? undefined : {
      stamp, settled: hasSettled(stamp, startedAt), rows, rowBytes: start + end,
      digest: hash.update(bytes.subarray(0, end)).digest("hex"), tail,
    };
    return [rows, tail];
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
