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
 * `records` counts the lines between the two. `sha256` is the digest of
 * `head -n -1 capture.jsonl`, so of every byte before the end line. It finds accidental damage only. Anyone who can edit the file can
 * also write a new end line, so it does not prove who made the capture.
 *
 * A capture without a frame stays readable, but its completeness is reported as unknown.
 */

import { createHash } from "node:crypto";

const START = "capture-start";
const END = "capture-end";
const VERSION = 1;

/**
 * - `complete`: framed, and every record is present, intact and accepted.
 * - `truncated`: the capture stops early. The last record is cut off, or there is no end line at all.
 * - `corrupt`: a line is damaged, refused or out of place, or the end line does not match.
 * - `unframed`: every line was accepted, but there may have been more lines after them.
 */
export type CaptureStatus = "complete" | "truncated" | "corrupt" | "unframed";

export interface CaptureReplay {
  readonly status: CaptureStatus;
  /** Whether the text has a capture start or end line. */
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

/**
 * Hand each record to `read` in file order, then judge the whole capture.
 *
 * `read` returns null to accept a record, or a short reason to refuse it. One refused record makes the capture
 * corrupt. Records arrive before the verdict exists, so a caller must not use what it collected until it has
 * checked the returned status. The result depends on the text and on `read` alone.
 */
export function replayCaptureRecords(
  text: string,
  read: (record: CaptureRecord, line: number) => string | null,
): CaptureReplay {
  if (typeof text !== "string") throw new TypeError("replayCaptureRecords: text must be a string");
  if (typeof read !== "function") throw new TypeError("replayCaptureRecords: read must be a function");
  let line = 0;
  let records = 0;
  let refused = 0;
  let framed = false;
  let started = false;
  let ended = false;
  let damage = "";
  let cut = "";
  const refuse = (cause: string): void => {
    refused += 1;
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
        cut = "line " + line + ": the last record is cut off";
      } else {
        refuse("not JSON");
      }
      continue;
    }
    if (!isObject(record)) {
      refuse("not a JSON object");
    } else if (record.kind === START) {
      const first = !framed && records + refused === 0;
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
      else if (record.records !== records + refused) refuse("the capture end counts a different number of records");
      else if (record.sha256 !== createHash("sha256").update(text.slice(0, from)).digest("hex")) {
        refuse("the capture end has a different digest");
      }
    } else {
      const problem = read(record, line);
      if (problem === null) records += 1;
      else refuse(problem);
    }
  }

  if (damage !== "") return { status: "corrupt", framed, records, refused, reason: damage };
  if (cut !== "") return { status: "truncated", framed, records, refused, reason: cut };
  if (!framed) return { status: "unframed", framed, records, refused, reason: "no capture frame, completeness unknown" };
  if (!ended) return { status: "truncated", framed, records, refused, reason: "no capture end after " + records + " record(s)" };
  return { status: "complete", framed, records, refused, reason: null };
}

/** Writes one framed capture. Append `start` first, then every returned line in call order. */
export interface CaptureWriter {
  /** The first line. */
  readonly start: string;
  /** The line for one record. Throws for a value that would not replay as a record. */
  record(value: object): string;
  /** The last line. Call it only after reading the source to its end. An interrupted run must not have one. */
  end(): string;
}

/**
 * An interrupted capture cannot be resumed, because its digest is lost with the writer. Capture again into a
 * new file: a second start line in the same file is corrupt.
 */
export function createCaptureWriter(): CaptureWriter {
  const start = JSON.stringify({ kind: START, version: VERSION }) + "\n";
  const digest = createHash("sha256").update(start);
  let records = 0;
  let ended = false;
  const requireOpen = (): void => {
    if (ended) throw new Error("capture writer: the capture has ended");
  };
  return {
    start,
    record(value) {
      requireOpen();
      // Check what was written, not the value: toJSON can turn an object into anything.
      const content = JSON.stringify(value) as string | undefined;
      const written: unknown = content === undefined ? undefined : JSON.parse(content);
      if (!isObject(written)) throw new TypeError("capture writer: a record must be a JSON object");
      if (written.kind === START || written.kind === END) {
        throw new TypeError("capture writer: a record must not use a capture frame kind");
      }
      digest.update(content + "\n");
      records += 1;
      return content + "\n";
    },
    end() {
      requireOpen();
      ended = true;
      return JSON.stringify({ kind: END, version: VERSION, records, sha256: digest.digest("hex") }) + "\n";
    },
  };
}
