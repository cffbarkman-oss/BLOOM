import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { LifecycleEvent, LoggedLifecycleEvent } from "./events.js";
import { checkIntegerLiterals, decodeEvent, encodeJSON, LifecycleLogError, record, timestamp } from "./codec.js";

export { LifecycleLogError } from "./codec.js";
export type LifecycleClock = () => string;

export interface LifecycleEventLog {
  /** Same launch/key and same event returns the original record; a conflict throws. */
  append(event: LifecycleEvent): LoggedLifecycleEvent;
  /** Detached append-ordered facts, not a reconciled state machine. */
  replay(): readonly LoggedLifecycleEvent[];
}

/** Stable across clock values, reloads and object-key ordering. No delimiter ambiguity. */
export function lifecycleEventId(event: Pick<LifecycleEvent, "launchId" | "idempotencyKey">): string {
  return createHash("sha256").update(JSON.stringify([event.launchId, event.idempotencyKey])).digest("hex");
}

function snapshot(event: LifecycleEvent): LifecycleEvent {
  const decoded = decodeEvent(JSON.parse(encodeJSON(event)));
  // Prevent lossy or ambiguous conversion (e.g. a string passed as an Amount.units bigint).
  if (!isDeepStrictEqual(decoded, event)) {
    throw new LifecycleLogError("event does not match lifecycle data contract");
  }
  return decoded;
}

function decodeLine(line: string): LoggedLifecycleEvent {
  const v = record(JSON.parse(line), ["id", "recordedAt", "event"]);
  checkIntegerLiterals(line);
  const event = decodeEvent(v.event);
  const id = lifecycleEventId(event);
  if (v.id !== id) throw new LifecycleLogError("incorrect lifecycle event id");
  return { id, recordedAt: timestamp(v.recordedAt), event };
}

export class InMemoryEventLog implements LifecycleEventLog {
  readonly #records: LoggedLifecycleEvent[] = [];
  readonly #byId = new Map<string, LoggedLifecycleEvent>();
  readonly #clock: LifecycleClock;
  #appending = false;

  constructor(clock: LifecycleClock) {
    this.#clock = clock;
  }

  protected remember(entry: LoggedLifecycleEvent): void {
    if (this.#byId.has(entry.id)) throw new LifecycleLogError("duplicate lifecycle event id on replay");
    this.#records.push(entry);
    this.#byId.set(entry.id, entry);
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
