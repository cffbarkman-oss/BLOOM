import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { Evidence, ProjectId } from "@bark/project";
import type { LifecycleEvent, LifecycleEventType, LoggedLifecycleEvent } from "./events.js";
import {
  checkIntegerLiterals, decodeEvent, elements, encodeJSON, exactCopy, LifecycleLogError, record, timestamp,
} from "./codec.js";
import { LAUNCH_STAGES } from "./states.js";
import type { LaunchStage, LifecycleState } from "./states.js";
import { TRANSITION_TABLE } from "./table.js";
import { explainTransition } from "./transition.js";

export { LifecycleLogError } from "./codec.js";
export type LifecycleClock = () => string;

export interface LifecycleEventLog {
  /** Same launch/key and same event returns the original record; a conflict throws. */
  append(event: LifecycleEvent): LoggedLifecycleEvent;
  /** Detached append-ordered facts, not a reconciled state machine. */
  replay(): readonly LoggedLifecycleEvent[];
  /**
   * What replay holds for one launch, in the same order. It spares a reader that follows a live feed from
   * copying every other launch for each event. Optional: a log without it is read through replay.
   */
  replayLaunch?(launchId: ProjectId): readonly LoggedLifecycleEvent[];
}

/** Stable across clock values, reloads and object-key ordering. No delimiter ambiguity. */
export function lifecycleEventId(event: Pick<LifecycleEvent, "launchId" | "idempotencyKey">): string {
  return createHash("sha256").update(JSON.stringify([event.launchId, event.idempotencyKey])).digest("hex");
}

function snapshot(event: LifecycleEvent): LifecycleEvent {
  return exactCopy(event, "event", decodeEvent);
}

/** One checked record. `parse` reads the event, which holds text amounts on disk and bigints in memory. */
function logged(value: unknown, parse: (event: unknown) => LifecycleEvent): LoggedLifecycleEvent {
  const v = record(value, ["id", "recordedAt", "event"]);
  const event = parse(v.event);
  const id = lifecycleEventId(event);
  if (v.id !== id) throw new LifecycleLogError("incorrect lifecycle event id");
  return { id, recordedAt: timestamp(v.recordedAt), event };
}

function decodeLine(line: string): LoggedLifecycleEvent {
  return logged(JSON.parse(line), event => {
    checkIntegerLiterals(line);
    return decodeEvent(event);
  });
}

export class InMemoryEventLog implements LifecycleEventLog {
  readonly #records: LoggedLifecycleEvent[] = [];
  readonly #byId = new Map<string, LoggedLifecycleEvent>();
  readonly #byLaunch = new Map<ProjectId, LoggedLifecycleEvent[]>();
  readonly #clock: LifecycleClock;
  #appending = false;

  constructor(clock: LifecycleClock) {
    this.#clock = clock;
  }

  protected remember(entry: LoggedLifecycleEvent): void {
    if (this.#byId.has(entry.id)) throw new LifecycleLogError("duplicate lifecycle event id on replay");
    this.#records.push(entry);
    this.#byId.set(entry.id, entry);
    const { launchId } = entry.event;
    const launch = this.#byLaunch.get(launchId);
    if (launch === undefined) this.#byLaunch.set(launchId, [entry]);
    else launch.push(entry);
  }

  protected persist(_entry: LoggedLifecycleEvent): void {
    // In-memory store has no side effects beyond remember.
  }

  append(event: LifecycleEvent): LoggedLifecycleEvent {
    // An injected clock or persistence implementation can accidentally call append recursively.
    // Reject that before any nested persistence, rather than racing the idempotency check.
    if (this.#appending) throw new LifecycleLogError("recursive lifecycle log append");
    this.#appending = true;
    try {
      const facts = snapshot(event);
      const id = lifecycleEventId(facts);
      const existing = this.#byId.get(id);
      if (existing !== undefined) {
        if (!isDeepStrictEqual(existing.event, facts)) {
          throw new LifecycleLogError("conflicting reuse of lifecycle idempotency key");
        }
        return structuredClone(existing);
      }
      const entry: LoggedLifecycleEvent = { id, recordedAt: timestamp(this.#clock()), event: facts };
      this.persist(entry);
      this.remember(entry);
      return structuredClone(entry);
    } finally {
      this.#appending = false;
    }
  }

  replay(): readonly LoggedLifecycleEvent[] {
    return structuredClone(this.#records);
  }

  replayLaunch(launchId: ProjectId): readonly LoggedLifecycleEvent[] {
    return structuredClone(this.#byLaunch.get(launchId) ?? []);
  }
}

/**
 * Single-writer JSONL scaffold (TODO(Q08): production persistence/concurrency).
 * No rewrite, repair, truncation or silent dropping of evidence. If an append
 * fails, stop writes on this instance; a later reopen must parse the whole file.
 * No fsync, inter-process locking or financial atomicity is promised.
 */
export class FileEventLog extends InMemoryEventLog {
  readonly #path: string;
  #writeFailed = false;

  constructor(path: string, clock: LifecycleClock) {
    super(clock);
    this.#path = resolve(path);
    let bytes: Buffer;
    try {
      bytes = readFileSync(this.#path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    let content: string;
    try {
      content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch (error) {
      throw new LifecycleLogError("invalid UTF-8 in lifecycle log", { cause: error });
    }
    if (content === "") return;
    if (!content.endsWith("\n")) throw new LifecycleLogError("incomplete lifecycle log line");
    for (const [index, line] of content.slice(0, -1).split("\n").entries()) {
      try {
        this.remember(decodeLine(line));
      } catch (error) {
        throw new LifecycleLogError("invalid lifecycle log line " + (index + 1), { cause: error });
      }
    }
  }

  protected override persist(entry: LoggedLifecycleEvent): void {
    if (this.#writeFailed) throw new LifecycleLogError("lifecycle log writes stopped after a failed append");
    try {
      mkdirSync(dirname(this.#path), { recursive: true });
      appendFileSync(this.#path, encodeJSON(entry) + "\n", { encoding: "utf8", mode: 0o600 });
    } catch (error) {
      this.#writeFailed = true;
      throw new LifecycleLogError("lifecycle log append failed", { cause: error });
    }
  }
}

/**
 * What one recorded event did to the timeline.
 * - followed: the graph has the edge. That is membership only, not a passed guard.
 * - refused: the graph has no such edge here, or the record repeats an earlier one.
 * - inconsistent: the record contradicts the timeline or an earlier record.
 */
export type LifecycleTimelineEntry = {
  /** Index of the record in the supplied list. */
  readonly position: number;
  readonly id: string;
  readonly recordedAt: string;
  readonly type: LifecycleEventType;
  readonly from: LifecycleState;
  /** Equal to `from` when the event did not move the launch. */
  readonly to: LifecycleState;
  /** The stage that this event reports, exactly as supplied. */
  readonly observedStage: Evidence<LaunchStage>;
  readonly synthetic?: true;
} & (
  | { readonly outcome: "followed" }
  | { readonly outcome: "refused" | "inconsistent"; readonly reason: string }
);

export interface LifecycleTimeline {
  readonly launchId: ProjectId;
  /** Only the candidate graph was followed. No guard approved a step and no evidence was verified. */
  readonly basis: "graph-only";
  /** Empty has no event at all. Disputed has a refused, inconsistent or unreadable record. */
  readonly status: "empty" | "consistent" | "disputed";
  /** Where the recorded events lead. Unknown until one of them moves the launch. It is never "draft" by default. */
  readonly currentState: LifecycleState | "unknown";
  /** The stage reported by the newest event that moved the launch. Never derived from `currentState`. */
  readonly currentStage: Evidence<LaunchStage>;
  /** The readable events of this launch, oldest first. */
  readonly entries: readonly LifecycleTimelineEntry[];
  /** Records without a readable event. Their launch is not known, so it could be this one. */
  readonly unreadable: readonly { readonly position: number; readonly reason: string }[];
  /**
   * True when the recorded times changed the supplied order. A replayed log is in append order,
   * so there it means that the clock went back.
   */
  readonly reordered: boolean;
  /** Present when any entry is synthetic. */
  readonly synthetic?: true;
}

/** Whole seconds, then the digits after the point. Date.parse alone drops everything below a millisecond. */
function instant(recordedAt: string): readonly [seconds: number, fraction: string] {
  const [point = "", digits = ""] = /\.(\d+)/.exec(recordedAt) ?? [];
  let end = digits.length;
  while (digits[end - 1] === "0") end--;
  return [Date.parse(recordedAt.replace(point, "")), digits.slice(0, end)];
}

/**
 * Summarize what the records say about one launch. Read-only: nothing is appended, repaired or approved.
 * Events are ordered by recorded time, and equal times keep the supplied order. For a replayed log pass
 * "supplied": it is in append order already, and a clock that was set back would shuffle it.
 * Each launch starts at draft.
 * An id that no record carries gives an empty timeline.
 * A contradictory event never moves a launch to a further stage. A contradictory incomplete, departure,
 * failure or reconciliation report still counts: dropping it would show the launch as healthier than reported.
 * A repeated or reused key never moves the launch.
 */
export function summarizeLifecycleTimeline(
  launchId: ProjectId, records: readonly LoggedLifecycleEvent[], order: "recorded-time" | "supplied" = "recorded-time",
): LifecycleTimeline {
  const supplied = elements(records);
  if (supplied === undefined) throw new LifecycleLogError("expected a list of lifecycle log records");

  const unreadable: { position: number; reason: string }[] = [];
  const readable = supplied.flatMap((value, position) => {
    try {
      const entry = logged(value, event => snapshot(event as LifecycleEvent));
      if (entry.event.launchId !== launchId) return [];
      const [seconds, fraction] = instant(entry.recordedAt);
      return [{ ...entry, position, seconds, fraction }];
    } catch (error) {
      // Other errors come from caller code, such as a proxy, and can quote anything.
      unreadable.push({ position, reason: error instanceof LifecycleLogError ? error.message : "unreadable record" });
      return [];
    }
  });
  const ordered = order === "supplied" ? readable : [...readable].sort((a, b) =>
    a.seconds - b.seconds || (a.fraction < b.fraction ? -1 : a.fraction > b.fraction ? 1 : a.position - b.position));

  let state: LifecycleState = "draft";
  let stage: LaunchStage = "draft"; // The last launch stage on the way to `state`.
  let currentStage: Evidence<LaunchStage> | undefined; // Undefined until an event moves the launch.
  const seen = new Map<string, LifecycleEvent>();
  const entries = ordered.map(({ id, recordedAt, event, position }): LifecycleTimelineEntry => {
    const { type, step: { actualStage: observedStage }, synthetic } = event;
    const from = state;
    const close = (outcome: { outcome: "followed" } | { outcome: "refused" | "inconsistent"; reason: string }) =>
      ({ position, id, recordedAt, type, from, to: state, observedStage, ...(synthetic ? { synthetic } : {}), ...outcome });

    const earlier = seen.get(id);
    if (earlier !== undefined) {
      return close(isDeepStrictEqual(earlier, event)
        ? { outcome: "refused", reason: "repeats an earlier record" }
        : { outcome: "inconsistent", reason: "reuses the idempotency key of an earlier record for other facts" });
    }
    seen.set(id, event);

    const edge = TRANSITION_TABLE.find(row => row.from === from && row.event === type);
    if (edge === undefined) return close({ outcome: "refused", reason: explainTransition(from, event).reason });
    const next = LAUNCH_STAGES.find(known => known === edge.to);
    const expected = next ?? stage;
    const contradicts = observedStage.status === "observed" && observedStage.value !== expected;
    if (!contradicts || next === undefined) {
      state = edge.to;
      stage = expected;
      currentStage = observedStage;
    }
    return close(contradicts
      ? {
        outcome: "inconsistent",
        reason: "reports stage " + observedStage.value + ", but " +
          (next === undefined ? "the launch last reached " : type + " leads to ") + expected,
      }
      : { outcome: "followed" });
  });

  const disputed = unreadable.length > 0 || entries.some(entry => entry.outcome !== "followed");
  return {
    launchId,
    basis: "graph-only",
    status: disputed ? "disputed" : entries.length === 0 ? "empty" : "consistent",
    currentState: currentStage === undefined ? "unknown" : state,
    currentStage: currentStage ?? { status: "unknown" },
    entries,
    unreadable,
    reordered: ordered.some((entry, index) => entry !== readable[index]),
    ...(entries.some(entry => entry.synthetic) ? { synthetic: true } : {}),
  };
}
