/** Read-only coverage evidence. None of these records assert settlement or complete history. */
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
  const gaps: HistoryGap[] = [];
  let malformedRows = unreadable ? 1 : 0;
  for (const line of content?.split("\n") ?? []) {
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
