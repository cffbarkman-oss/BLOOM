/**
 * Capture replay: is this file everything the capture wrote?
 *
 * A capture is JSONL that a writer appends to while it watches a market. When the writer stops early, or the
 * file is cut at a line break, the rest is still well-formed JSONL. A replay then scores fewer trades and
 * reports them as the whole market. Plain JSONL cannot show this. A framed capture can, because it marks both
 * of its ends:
 *
 *   {"kind":"capture-start","version":1}
 *   {"kind":"trade", ...}                         one JSON object per line
 *   {"kind":"capture-end","version":1,"records":1,"sha256":"<64 hex digits>"}
 *
 * `records` counts the records between the two. `sha256` is the digest of
 * `head -n -1 capture.jsonl`, so of every byte before the end line. It finds accidental damage only. Anyone who can edit the file can
 * also write a new end line, so it does not prove who made the capture.
 *
 * A live capture also holds marks. A mark is a line that says what the writer knew at that moment:
 *
 *   {"kind":"capture-window","at":S,...}          a live detection window opened, always the first line after the start
 *   {"kind":"capture-clock","at":T}               the records below arrived at T or later
 *   {"kind":"capture-decision","at":T,"mint":M}   a detector judged M, from the lines above alone
 *   {"kind":"capture-lost","at":T}                the feed stopped
 *   {"kind":"capture-resume","at":T}              the feed is back, and what came in between is missing
 *   {"kind":"capture-dropped","at":T}             an event arrived at T that could not be kept. "blockTime" is its
 *                                                 own time, if it had a usable one
 *   {"kind":"capture-retracted","at":T,"id":I}    the chain dropped event I. Records of it above this line do not count
 *
 * `at` is the arrival clock in Unix seconds, and it never goes back. The last four make a capture partial for good.
 * Marks are not records: the end line does not count them and a record reader never sees them.
 *
 * A capture without a frame stays readable, but its completeness is reported as unknown.
 */

import { createHash, type Hash } from "node:crypto";
import { isObservationTime, isUnitMint } from "./units.js";

const START = "capture-start";
const END = "capture-end";
const VERSION = 1;

/** The size limit of a live capture, and of what a detection replay reads. */
export const MAX_CAPTURE_BYTES = 2 ** 28;
/** Room that records leave free, so that a full capture can still say it was interrupted and then end. */
const SPARE_BYTES = 1_024;
/** Room for the longest end line. */
const END_BYTES = 160;

/** Opens a live detection window. A replay takes its policy from here, so it cannot use another one. */
export interface CaptureWindowMark {
  readonly kind: "capture-window";
  readonly at: number;
  /** How far back a decision looks. */
  readonly windowSeconds: number;
  /** The most events held in memory, over all tokens. */
  readonly maxEvents: number;
  /** The most bytes that the capture may grow to. */
  readonly maxBytes: number;
}

export type CaptureMark =
  | CaptureWindowMark
  | { readonly kind: "capture-decision"; readonly at: number; readonly mint: string }
  | { readonly kind: "capture-dropped"; readonly at: number; readonly blockTime?: number }
  | { readonly kind: "capture-retracted"; readonly at: number; readonly id: string }
  | { readonly kind: "capture-clock" | "capture-lost" | "capture-resume"; readonly at: number };

/** Every mark kind. The text says why a capture with such a mark is partial, null for no reason. */
const MARKS: Readonly<Record<CaptureMark["kind"], string | null>> = {
  "capture-window": null,
  "capture-clock": null,
  "capture-decision": null,
  "capture-lost": "the feed was lost",
  "capture-resume": "the capture was interrupted",
  "capture-dropped": "an event could not be kept",
  "capture-retracted": "an event was rolled back",
};

function isMark(record: CaptureRecord): boolean {
  return typeof record.kind === "string" && Object.hasOwn(MARKS, record.kind);
}

/**
 * - `complete`: framed, and every record is present, intact and accepted.
 * - `partial`: framed and intact, but the capture says that something is missing or that an event was later rolled back.
 * - `truncated`: the capture stops early. The last record is cut off, or there is no end line at all.
 * - `corrupt`: a line is damaged, refused or out of place, or the end line does not match.
 * - `unframed`: every line was accepted, but there may have been more lines after them.
 */
export type CaptureStatus = "complete" | "partial" | "truncated" | "corrupt" | "unframed";

export interface CaptureReplay {
  readonly status: CaptureStatus;
  /** Whether the text has a capture start, mark or end line. */
  readonly framed: boolean;
  /** Records that the reader accepted. */
  readonly records: number;
  /** Lines that were damaged or out of place, or that the reader refused. */
  readonly refused: number;
  /** The first cause found. It names a line, never file content. Null only for a complete capture. */
  readonly reason: string | null;
}

export type CaptureRecord = Readonly<Record<string, unknown>>;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Where a capture stands after its last whole line. The reader finds it and the writer goes on from it. */
interface Position {
  /** Records, without marks. */
  records: number;
  /** Lines after the start: records, marks and refused lines. */
  lines: number;
  bytes: number;
  maxBytes: number;
  /** The newest mark's time. */
  clock: number | undefined;
  /** Whether a detection window is open. */
  window: boolean;
}

function markProblem(mark: CaptureRecord, position: Position): string | null {
  const { kind, at } = mark;
  if (!isObservationTime(at)) return "a capture mark without a usable time";
  if (position.clock !== undefined && at < position.clock) return "a capture mark older than the one before it";
  if (kind === "capture-window") {
    if (position.lines > 0) return "a detection window that does not open the capture";
    if (!isObservationTime(mark.windowSeconds)) return "a detection window without a usable length";
    if (!isCount(mark.maxEvents) || !isCount(mark.maxBytes) || mark.maxBytes > MAX_CAPTURE_BYTES) return "a detection window without usable limits";
  } else if (kind === "capture-decision") {
    if (!position.window) return "a decision without a detection window";
    if (!isUnitMint(mark.mint)) return "a decision without a usable mint";
  } else if (kind === "capture-dropped" && mark.blockTime !== undefined && !isObservationTime(mark.blockTime)) {
    return "a dropped event with an unusable time";
  } else if (kind === "capture-retracted" && !isUnitMint(mark.id)) {
    return "a retraction without a usable event id";
  }
  return null;
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

/** Take a valid mark into account. The reader and the writer share this, so they always agree on the clock. */
function passMark(mark: CaptureMark, position: Position): void {
  position.clock = mark.at;
  position.lines += 1;
  if (mark.kind === "capture-window") {
    position.window = true;
    position.maxBytes = mark.maxBytes;
  }
}

type ReadRecord = (record: CaptureRecord, line: number) => string | null;
type ReadMark = (mark: CaptureMark, line: number) => void;

/** Also returns where a writer would continue: `kept` is the text's length without a last line that was cut off. */
function walkCapture(text: string, read: ReadRecord, onMark?: ReadMark): { capture: CaptureReplay; position: Position; kept: number } {
  if (typeof text !== "string") throw new TypeError("replayCaptureRecords: text must be a string");
  if (typeof read !== "function") throw new TypeError("replayCaptureRecords: read must be a function");
  const position: Position = { records: 0, lines: 0, bytes: 0, maxBytes: Number.POSITIVE_INFINITY, clock: undefined, window: false };
  let line = 0;
  let refused = 0;
  let refusedMarks = 0;
  let framed = false;
  let started = false;
  let ended = false;
  let damage = "";
  let cut = "";
  let missing = "";
  let kept = text.length;
  const refuse = (cause: string): void => {
    refused += 1;
    position.lines += 1;
    damage ||= "line " + line + ": " + cause;
  };

  for (let from = 0, next = 0; from < text.length; from = next) {
    const newline = text.indexOf("\n", from);
    next = newline < 0 ? text.length : newline + 1;
    const content = text.slice(from, newline < 0 ? next : newline);
    line += 1;
    if (content.trim().length === 0) continue;
    if (ended) {
      refuse("content after the capture end");
      continue;
    }
    let record: unknown;
    try {
      record = JSON.parse(content);
    } catch {
      // Every record is an object, so what is left of a cut record starts with a brace.
      if (newline < 0 && content.startsWith("{")) {
        refused += 1;
        kept = from;
        cut = "line " + line + ": the last record is cut off";
      } else {
        refuse("not JSON");
      }
      continue;
    }
    if (!isObject(record)) {
      refuse("not a JSON object");
    } else if (record.kind === START) {
      const first = !framed && position.records + refused === 0;
      framed = true;
      if (!first) refuse("a capture start that is not the first line");
      else if (record.version !== VERSION) refuse("an unsupported capture version");
      else started = true;
    } else if (record.kind === END) {
      framed = true;
      // The first end line closes the capture even when it is wrong, so the text is hashed at most once.
      ended = true;
      if (!started) refuse("a capture end without a capture start");
      else if (record.version !== VERSION) refuse("an unsupported capture version");
      else if (record.records !== position.records + refused - refusedMarks) refuse("the capture end counts a different number of records");
      else if (record.sha256 !== createHash("sha256").update(text.slice(0, from)).digest("hex")) {
        refuse("the capture end has a different digest");
      }
    } else if (isMark(record)) {
      framed = true;
      const problem = started ? markProblem(record, position) : "a capture mark without a capture start";
      if (problem !== null) {
        refusedMarks += 1;
        refuse(problem);
        continue;
      }
      const mark = record as unknown as CaptureMark;
      const loss = MARKS[mark.kind];
      if (loss !== null) missing ||= "line " + line + ": " + loss;
      passMark(mark, position);
      onMark?.(mark, line);
    } else {
      const problem = read(record, line);
      if (problem === null) {
        position.records += 1;
        position.lines += 1;
      } else {
        refuse(problem);
      }
    }
  }

  const { records } = position;
  const verdict = (status: CaptureStatus, reason: string | null) =>
    ({ capture: { status, framed, records, refused, reason }, position, kept });
  if (damage !== "") return verdict("corrupt", damage);
  if (cut !== "") return verdict("truncated", cut);
  if (!framed) return verdict("unframed", "no capture frame, completeness unknown");
  if (!ended) return verdict("truncated", "no capture end after " + records + " record(s)");
  if (missing !== "") return verdict("partial", missing);
  return verdict("complete", null);
}

/**
 * Hand each record to `read` in file order, then judge the whole capture.
 *
 * `read` returns null to accept a record, or a short reason to refuse it. One refused record makes the capture
 * corrupt. Records arrive before the verdict exists, so a caller must not use what it collected until it has
 * checked the returned status. The result depends on the text and on `read` alone.
 *
 * `onMark` gets each valid mark, in the same file order. A reader without it still gets the full verdict.
 */
export function replayCaptureRecords(text: string, read: ReadRecord, onMark?: ReadMark): CaptureReplay {
  return walkCapture(text, read, onMark).capture;
}

/**
 * The record that a capture would hold for a value: plain data, read from the value once. Null when the value
 * would not replay as a record. Checks what is written, not the value: toJSON can turn an object into anything.
 */
export function captureRecord(value: unknown): CaptureRecord | null {
  const content = JSON.stringify(value) as string | undefined;
  const written: unknown = content === undefined ? undefined : JSON.parse(content);
  return isObject(written) ? written : null;
}

/** Writes one framed capture. Append `start` first, then every returned text in call order. */
export interface CaptureWriter {
  /** The first line. A resumed writer starts with the lines that mark the interruption. */
  readonly start: string;
  /**
   * The line for one record. Throws for a value that would not replay as a record. With `receivedAt`, a clock
   * mark comes before it if the clock has moved. A call that throws changes nothing, with one exception. A record
   * that does not fit makes the capture full. After that, it refuses any record, decision or clock mark, even a short one.
   */
  record(value: object, receivedAt?: number): string;
  /** The line for one mark. Throws for a mark that would not replay. */
  mark(mark: CaptureMark): string;
  /**
   * The last line. Call it only after reading the source to its end. An interrupted run has to resume first.
   * The record that made the capture full belongs in the next one instead. If more came after it, a mark says so here.
   */
  end(): string;
}

function openWriter(start: string, digest: Hash, position: Position): CaptureWriter {
  let ended = false;
  /** Lines that were turned away because the capture is full. After two or more, `end` says that something is missing. */
  let turnedAway = 0;
  const requireOpen = (): void => {
    if (ended) throw new Error("capture writer: the capture has ended");
  };
  const fits = (content: string, spare: number, maxBytes = position.maxBytes): boolean =>
    position.bytes + Buffer.byteLength(content, "utf8") + spare <= maxBytes;
  const full = (): RangeError => new RangeError("capture writer: the capture is full, so end it and start another one");
  /** Every check comes before this. A refused line never reaches the digest. */
  const append = (content: string): string => {
    digest.update(content);
    position.bytes += Buffer.byteLength(content, "utf8");
    return content;
  };
  const checkedMark = (mark: CaptureMark): CaptureMark => {
    const written = captureRecord(mark);
    if (written === null || !isMark(written)) throw new TypeError("capture writer: not a capture mark");
    const problem = markProblem(written, position);
    if (problem !== null) throw new RangeError("capture writer: " + problem);
    return written as unknown as CaptureMark;
  };
  return {
    start,
    record(value, receivedAt) {
      requireOpen();
      const written = captureRecord(value);
      if (written === null) throw new TypeError("capture writer: a record must be a JSON object");
      if (written.kind === START || written.kind === END || isMark(written)) {
        throw new TypeError("capture writer: a record must not use a capture frame kind");
      }
      const clock = receivedAt === undefined ? null : checkedMark({ kind: "capture-clock", at: receivedAt });
      const moved = clock !== null && clock.at !== position.clock;
      const content = (moved ? JSON.stringify(clock) + "\n" : "") + JSON.stringify(written) + "\n";
      // A shorter record may still fit. Taking it would hide that this one is missing.
      if (turnedAway > 0 || !fits(content, SPARE_BYTES)) {
        turnedAway += 1;
        throw full();
      }
      append(content);
      if (moved) passMark(clock, position);
      position.records += 1;
      position.lines += 1;
      return content;
    },
    mark(mark) {
      requireOpen();
      const checked = checkedMark(mark);
      const maxBytes = checked.kind === "capture-window" ? checked.maxBytes : position.maxBytes;
      const content = JSON.stringify(checked) + "\n";
      // What is missing must still fit into a capture that is full of records.
      const loss = MARKS[checked.kind] !== null;
      if ((turnedAway > 0 && !loss) || !fits(content, loss ? END_BYTES : SPARE_BYTES, maxBytes)) {
        // An event id has no length limit, so a retraction can be too long even for the spare room. Without it,
        // no decision may follow and the capture must not end as complete.
        if (loss) turnedAway += 2;
        throw full();
      }
      append(content);
      passMark(checked, position);
      return content;
    },
    end() {
      requireOpen();
      ended = true;
      const dropped = JSON.stringify({ kind: "capture-dropped", at: position.clock }) + "\n";
      // Without room for this mark, earlier marks have used it up. Each of those makes the capture partial already.
      const loss = turnedAway > 1 && fits(dropped, END_BYTES) ? append(dropped) : "";
      return loss + JSON.stringify({ kind: END, version: VERSION, records: position.records, sha256: digest.digest("hex") }) + "\n";
    },
  };
}

/** An interrupted run continues with `resumeCaptureWriter`. A second start line in the same file is corrupt. */
export function createCaptureWriter(): CaptureWriter {
  const start = JSON.stringify({ kind: START, version: VERSION }) + "\n";
  return openWriter(start, createHash("sha256").update(start), {
    records: 0, lines: 0, bytes: start.length, maxBytes: Number.POSITIVE_INFINITY, clock: undefined, window: false,
  });
}

export interface ResumedCaptureWriter extends CaptureWriter {
  /** First cut the stored capture to this many UTF-8 bytes, then append `start`. It drops a half-written last line. */
  readonly keepBytes: number;
}

/**
 * Continue a framed capture that stopped before its end line. `text` is what was stored, and `read` and
 * `onMark` see it as in `replayCaptureRecords`.
 *
 * The new lines begin with a resume mark at `at`, so the capture stays partial after its end line. Nothing can
 * prove what the source sent while nobody listened. Throws for a capture that has ended, has no start or is corrupt.
 */
export function resumeCaptureWriter(text: string, at: number, read: ReadRecord, onMark?: ReadMark): ResumedCaptureWriter {
  const { capture, position, kept } = walkCapture(text, read, onMark);
  if (capture.status !== "truncated" || !capture.framed) {
    throw new Error("capture writer: only a framed capture without an end line can resume, this one is " + capture.status
      + (capture.reason === null ? "" : " (" + capture.reason + ")"));
  }
  const stored = text.slice(0, kept);
  // A whole last line may only lack its line break.
  const lineBreak = stored.endsWith("\n") ? "" : "\n";
  const keepBytes = Buffer.byteLength(stored, "utf8");
  position.bytes = keepBytes + lineBreak.length;
  const writer = openWriter("", createHash("sha256").update(stored + lineBreak), position);
  return { ...writer, start: lineBreak + writer.mark({ kind: "capture-resume", at }), keepBytes };
}
