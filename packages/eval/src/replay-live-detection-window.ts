/**
 * Live token-risk detection whose replay gives the same results.
 *
 * A live detector judges a token on what has arrived. Events arrive late, twice or not at all, and processes
 * restart. A backtest that sorts the finished history hands the detector events that it did not have yet, so it
 * reports results that nobody could have acted on.
 *
 * Here the capture itself says what was known. Each event is appended when it arrives, and each decision leaves
 * a mark. A decision may use only the lines above its mark. The live run and the replay pass the same lines
 * through the same window (`createEventWindow`), so they hand the detector the same events.
 *
 *   const live = startLiveDetection({ windowSeconds: 300, maxEvents: 50_000, maxBytes: 64_000_000 }, now(), detect);
 *   append(live.start);
 *   append(live.observe(event, now()).text);           // for each event that arrives
 *   append(live.retract(event.id, now()));             // for each event in `removed` of applyRollback (@bark/stream)
 *   const { detection, text } = live.decide(mint, now());
 *   append(text);                                      // store it before anyone acts on the detection
 *   append(live.end());                                // only when the capture is meant to stop
 *
 *   replayLiveDetection(readFile(), detect).detections // equal to the live ones, in the same order
 *
 * Rules for the caller:
 * - Append every returned text, in call order. A skipped one makes the finished capture corrupt.
 * - Times are Unix seconds from one clock that never goes back. An older time throws and changes nothing.
 * - Call `lost` when the feed drops and `resume` after it is back again. A feed that goes quiet without an
 *   error looks like a quiet market here.
 * - After a rollback, call `retract` for every removed event before the events of the new fork arrive. After a restart,
 *   do it again for a rollback whose texts may not have been stored. A second retraction changes no decision.
 * - The detector is a plain function of its window: no clock, no provider and no memory of its own.
 *
 * A hole stays a hole. Nothing here fills it in, and a late event does not close it. Each decision whose window
 * touches a hole says so, and the capture stays partial. A rolled-back event is no hole, because it is known to be
 * gone. Later decisions leave it out and earlier ones keep it, since they were made with it. Its line stays in the
 * file, which makes the capture partial as well. `readStoredMints` reads the same file, so `label export` accepts a
 * complete live capture. It refuses a partial one, and one with contradictory copies of an event.
 */

import { createEventWindow, type DetectionWindow, type EventWindow, type WindowOutcome } from "./dataset.js";
import {
  MAX_CAPTURE_BYTES, captureRecord, createCaptureWriter, replayCaptureRecords, resumeCaptureWriter,
  type CaptureMark, type CaptureRecord, type CaptureReplay, type CaptureWindowMark, type CaptureWriter,
} from "./replay-capture-records.js";
import { isObservationTime, isUnitMint } from "./units.js";

/** Limits of one live capture. They are stored in it, so a resumed run and a replay use the same ones. */
export type DetectionPolicy = Pick<CaptureWindowMark, "windowSeconds" | "maxEvents" | "maxBytes">;

/** Judges one token. It must be synchronous and depend on the window alone. */
export type Detector<R> = (window: DetectionWindow) => R;

/** One decision: what the detector said, and what it had to go on. */
export interface Detection<R> extends Omit<DetectionWindow, "events"> {
  /** How many events the detector was given. */
  readonly events: number;
  readonly result: R;
}

export interface ObservedEvent {
  /** `refused`: the event was unusable, and the capture now says that one is missing. */
  readonly status: WindowOutcome | "refused";
  /** Why the event was refused, otherwise null. */
  readonly reason: string | null;
  /** Append this to the capture. */
  readonly text: string;
}

/**
 * A call that throws has changed nothing, with one exception. An event that does not fit makes the capture full for
 * good, and from then on `observe` and `decide` throw a RangeError. End the capture then, and start the next one with
 * that same event. The event belongs there. If more events are offered to the full capture, it ends as partial. The
 * same goes for a mark of a loss or a retraction that does not fit.
 */
export interface LiveDetection<R> {
  /** Append this before any other text. */
  readonly start: string;
  /** An event arrived at `at`. Bad provider data is refused and recorded as missing. It does not throw. */
  observe(event: object, at: number): ObservedEvent;
  /** Judge one token on everything that arrived until now. */
  decide(mint: string, at: number): { readonly detection: Detection<R>; readonly text: string };
  /** The feed stopped. Every decision is partial until `resume`, and after it for as long as the hole is in the window. */
  lost(at: number): string;
  /** The feed is back. Without an earlier `lost`, the hole starts at the last time in the capture. */
  resume(at: number): string;
  /**
   * The chain dropped this event, so no later decision uses it. It may be observed again, with the slot of another
   * fork. An id that the window does not hold changes no decision. It is recorded all the same, because the capture may
   * hold an event that the window has already let go. The capture then ends as partial.
   */
  retract(id: string, at: number): string;
  /** The last line of the capture. In a full one, a mark for the events that it turned away may come first. */
  end(): string;
}

export interface ResumedLiveDetection<R> extends LiveDetection<R> {
  /** First cut the stored capture to this many UTF-8 bytes, then append `start`. It drops a half-written last line. */
  readonly keepBytes: number;
}

export interface DetectionReplay<R> {
  readonly capture: CaptureReplay;
  /** Every recorded decision, in order. Empty for a truncated or corrupt capture, and for a capture without decisions. */
  readonly detections: readonly Detection<R>[];
}

function requireInputs(detect: unknown, text = ""): void {
  if (typeof detect !== "function") throw new TypeError("live detection: the detector must be a function");
  if (text.length > MAX_CAPTURE_BYTES) throw new RangeError("live detection: the capture is larger than " + MAX_CAPTURE_BYTES + " bytes");
}

function judge<R>(window: DetectionWindow, detect: Detector<R>): Detection<R> {
  const { events, ...known } = window;
  return Object.freeze({ ...known, events: events.length, result: detect(window) });
}

/** Rebuild the window from stored lines. `onDecision` sees it as it was at each decision. */
function followCapture(onDecision?: (window: DetectionWindow) => void) {
  let events: EventWindow | undefined;
  let clock = 0;
  return {
    window: () => events,
    read(record: CaptureRecord): string | null {
      // Without a detection window there is no decision, and so nothing to rebuild.
      if (events === undefined) return null;
      const checked = events.check(record, clock);
      if (typeof checked === "string") return checked;
      events.add(checked);
      return null;
    },
    mark(mark: CaptureMark): void {
      if (mark.kind === "capture-window") events = createEventWindow(mark);
      else if (mark.kind === "capture-decision" && events !== undefined) onDecision?.(events.read(mark.mint, mark.at));
      events?.mark(mark);
      clock = mark.at;
    },
  };
}

function openLive<R>(writer: CaptureWriter, events: EventWindow, detect: Detector<R>, start: string): LiveDetection<R> {
  let judging = false;
  const requireReady = (at: unknown): void => {
    // An event that arrives inside a decision would stand above its mark, as if the decision had used it.
    if (judging) throw new Error("live detection: a detector must not change the capture");
    if (typeof at !== "number") throw new TypeError("live detection: a time must be a number of Unix seconds");
  };
  const mark = (value: CaptureMark): string => {
    requireReady(value.at);
    const text = writer.mark(value);
    events.mark(value);
    return text;
  };
  return {
    start,
    observe(event, at) {
      requireReady(at);
      let record: CaptureRecord | null;
      try {
        record = captureRecord(event);
      } catch {
        // A cycle, a bigint or a getter that throws: the provider's data, not the caller's mistake.
        record = null;
      }
      const checked = record === null ? "not a JSON object" : events.check(record, at);
      if (record === null || typeof checked === "string") {
        // A later decision can miss this event at its own time, not only at its arrival.
        const blockTime = record?.blockTime;
        const text = mark({ kind: "capture-dropped", at, ...(isObservationTime(blockTime) ? { blockTime } : {}) });
        return { status: "refused", reason: String(checked), text };
      }
      const text = writer.record(record, at);
      events.mark({ kind: "capture-clock", at });
      return { status: events.add(checked), reason: null, text };
    },
    decide(mint, at) {
      requireReady(at);
      judging = true;
      let detection: Detection<R>;
      try {
        detection = judge(events.read(mint, at), detect);
      } finally {
        judging = false;
      }
      return { detection, text: mark({ kind: "capture-decision", at, mint }) };
    },
    lost: (at) => mark({ kind: "capture-lost", at }),
    resume: (at) => mark({ kind: "capture-resume", at }),
    retract(id, at) {
      // Checked before it is written: an object that only turns into an id as JSON would not match in the live window.
      if (!isUnitMint(id)) throw new TypeError("live detection: a retraction needs a usable event id");
      return mark({ kind: "capture-retracted", at, id });
    },
    end() {
      requireReady(0);
      return writer.end();
    },
  };
}

/** Begin a live capture in a new file. Decisions are partial until a whole window has passed since `at`. */
export function startLiveDetection<R>(policy: DetectionPolicy, at: number, detect: Detector<R>): LiveDetection<R> {
  requireInputs(detect);
  const { windowSeconds, maxEvents, maxBytes } = policy;
  const opening = captureRecord({ kind: "capture-window", at, windowSeconds, maxEvents, maxBytes }) as unknown as CaptureWindowMark;
  const writer = createCaptureWriter();
  const text = writer.start + writer.mark(opening);
  return openLive(writer, createEventWindow(opening), detect, text);
}

/**
 * Go on after a crash or a restart, from the text that was stored. The window is rebuilt from it, and the time
 * since its last mark becomes a hole. Throws when the capture has ended, is corrupt or holds no detection window.
 */
export function resumeLiveDetection<R>(text: string, at: number, detect: Detector<R>): ResumedLiveDetection<R> {
  requireInputs(detect, text);
  const capture = followCapture();
  const writer = resumeCaptureWriter(text, at, capture.read, capture.mark);
  const events = capture.window();
  if (events === undefined) throw new Error("live detection: this capture has no detection window");
  events.mark({ kind: "capture-resume", at });
  return { ...openLive(writer, events, detect, writer.start), keepBytes: writer.keepBytes };
}

/**
 * Judge every recorded decision again, on exactly what the live run had then.
 *
 * With the same detector the results equal the live ones. Another detector is judged on the same evidence. An
 * error from the detector reaches the caller.
 */
export function replayLiveDetection<R>(text: string, detect: Detector<R>): DetectionReplay<R> {
  requireInputs(detect, text);
  const found: Detection<R>[] = [];
  const steps = followCapture((window) => { found.push(judge(window, detect)); });
  const capture = replayCaptureRecords(text, steps.read, steps.mark);
  return { capture, detections: capture.status === "complete" || capture.status === "partial" ? found : [] };
}
