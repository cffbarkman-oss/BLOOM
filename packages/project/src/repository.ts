/** Append-only project domain snapshots; no settlement or other financial computation. */
import { appendFileSync, closeSync, fstatSync, ftruncateSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { MAX_REPLAY_REVISIONS, planRevisionReplay } from "./replay-project-revisions.js";
import type { ReplayedRevision, RevisionReplayReason } from "./replay-project-revisions.js";

export interface VersionedRecord<T> {
  readonly revisionId: string;
  readonly id: string;
  readonly version: number;
  readonly recordedAt: string;
  readonly value: T;
}

export interface Repository<T extends { readonly id: string }> {
  /** expectedVersion=0 creates a record; subsequent writes require the current version. */
  append(value: T, expectedVersion: number): VersionedRecord<T>;
  /** Optional: adds revisions that were recorded elsewhere, such as another journal or a
   * backup, with their versions and record times. All of them are stored or none is, and a
   * stored revision never changes. Unchanged repeats are no-ops and batch order is free.
   * Returns one outcome per revision; a refusal throws RevisionReplayError. */
  replayRevisions?(revisions: readonly VersionedRecord<T>[]): readonly ReplayedRevision[];
  get(id: string): VersionedRecord<T> | undefined;
  /** All versions of one id, oldest first. */
  history(id: string): readonly VersionedRecord<T>[];
  /** Latest versions, in first-insertion order of stable ids. */
  all(): readonly VersionedRecord<T>[];
  /** Optional: the stored latest revision itself, deeply frozen, not a copy. While
   * a caller gets the same object, neither the record nor its history changed. A
   * repository that cannot promise this omits it or returns undefined. */
  stored?(id: string): VersionedRecord<T> | undefined;
  /** Optional: grows with every stored revision of any id. While a caller reads the
   * same number, no record and no history changed. A repository that cannot promise
   * this omits it or returns undefined. */
  readonly revision?: number | undefined;
}

export class VersionConflictError extends Error {
  override readonly name = "VersionConflictError";
  constructor(readonly id: string, readonly expectedVersion: number, readonly actualVersion: number) {
    super(`Version conflict for ${id}: expected ${expectedVersion}, current ${actualVersion}`);
  }
}

/** A replayed batch was refused before anything of it was stored. */
export class RevisionReplayError extends Error {
  override readonly name = "RevisionReplayError";
  /** `index` is the position in the batch. An `invalid-revision` has no `revisionId`, an
   * `invalid-batch` has neither. */
  constructor(
    readonly reason: RevisionReplayReason, detail: string,
    readonly index?: number, readonly revisionId?: string, options?: ErrorOptions,
  ) {
    super(`Revision replay refused: ${detail}`, options);
  }
}

type Clock = () => string;
type Encoded = null | string | boolean | number
  | ["bigint", string]
  | ["array", Encoded[]]
  | ["object", [string, Encoded][]];

/**
 * The MIT @bark/runner FileEventStore uses JSONL with decimal strings for bigints. Here
 * tagged containers disambiguate arbitrary nested bigint values from ordinary strings,
 * arrays, or objects. Both repositories accept the same plain data, not class instances,
 * functions, undefined, sparse arrays, or cyclic graphs.
 */
function encode(value: unknown, maxDepth = Infinity, ancestors = new Set<object>()): Encoded {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "bigint") return ["bigint", value.toString()];
  if (typeof value === "number" && Number.isFinite(value) && !Object.is(value, -0)) return value;
  if (typeof value !== "object" || value === null || ancestors.has(value)) {
    throw new Error("Repository values must be finite, acyclic plain data");
  }
  if (ancestors.size >= maxDepth) throw new Error("Repository value is nested too deeply");
  if (Object.getOwnPropertySymbols(value).length !== 0) throw new Error("Symbol properties are not supported");
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      const items: Encoded[] = [];
      if (Object.getOwnPropertyNames(value).length !== value.length + 1) {
        throw new Error("Repository arrays must be dense and contain no extra properties");
      }
      for (let i = 0; i < value.length; i++) {
        const property = Object.getOwnPropertyDescriptor(value, String(i));
        if (!property?.enumerable || !("value" in property)) throw new Error("Invalid array element");
        items.push(encode(property.value, maxDepth, ancestors));
      }
      return ["array", items];
    }
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) throw new Error("Expected a plain object");
    const entries: [string, Encoded][] = [];
    for (const key of Object.getOwnPropertyNames(value)) {
      const property = Object.getOwnPropertyDescriptor(value, key);
      if (!property?.enumerable || !("value" in property)) throw new Error("Invalid object property");
      entries.push([key, encode(property.value, maxDepth, ancestors)]);
    }
    return ["object", entries];
  } finally {
    ancestors.delete(value);
  }
}

function decode(value: unknown): unknown {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value) && !Object.is(value, -0)) return value;
  if (!Array.isArray(value) || value.length !== 2) throw new Error("Invalid encoded repository value");
  const [tag, payload]: unknown[] = value;
  if (tag === "bigint" && typeof payload === "string" && /^(0|-?[1-9][0-9]*)$/.test(payload)) {
    return BigInt(payload);
  }
  if (tag === "array" && Array.isArray(payload)) return payload.map(decode);
  if (tag === "object" && Array.isArray(payload)) {
    const entries: [string, unknown][] = [];
    const keys = new Set<string>();
    for (const entry of payload as unknown[]) {
      if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== "string" || keys.has(entry[0])) {
        throw new Error("Invalid encoded object entry");
      }
      keys.add(entry[0]);
      entries.push([entry[0], decode(entry[1])]);
    }
    return Object.fromEntries(entries);
  }
  throw new Error("Invalid encoded repository value");
}

function recordId(value: unknown): string {
  if (typeof value !== "object" || value === null || Array.isArray(value) || !Object.hasOwn(value, "id")) {
    throw new Error("Repository records require an id");
  }
  const id: unknown = (value as { id: unknown }).id;
  if (typeof id !== "string" || id.trim().length === 0) throw new Error("Repository ids must be nonempty strings");
  return id;
}

function revisionId(id: string, version: number): string {
  return JSON.stringify([id, version]);
}

/** UTC ISO-8601 timestamps, full seconds and optional millisecond precision. */
function validTimestamp(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const parts = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/.exec(value);
  if (!parts) return false;
  const date = new Date(value);
  return Number.isFinite(date.valueOf()) && date.toISOString() === `${parts[1]}.${(parts[2] ?? "").padEnd(3, "0")}Z`;
}

/** The generic tagged payload may contain fractional Numbers. Inspect only
 * the outer revision envelope's version token for lost integer precision,
 * and reject repeated envelope fields rather than choosing a last value. */
function checkEnvelopeTokens(line: string): void {
  // Called after JSON syntax validation. Strings (including escapes) are one
  // token so payload data cannot be mistaken for an envelope field.
  const tokens = line.matchAll(/"(?:[^"\\]|\\.)*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|[{}\[\]:,]|true|false|null/g);
  const keys = new Set<string>();
  let depth = 0;
  let expectingKey = false;
  for (const [token] of tokens) {
    if (depth === 1 && expectingKey && token.startsWith('"')) {
      const key = JSON.parse(token) as string;
      if (keys.has(key)) throw new Error("Duplicate revision envelope field");
      keys.add(key);
      expectingKey = false;
      tokens.next(); // colon
      if (key === "version") {
        const version = tokens.next().value?.[0];
        if (!version || !/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(version)) {
          throw new Error("Invalid version token");
        }
        const [mantissa, exponent = "0"] = version.split(/[eE]/);
        const fractionalPlaces = (mantissa.split(".")[1]?.length ?? 0) - Number(exponent);
        if (fractionalPlaces > 0 && /[1-9]/.test(mantissa.replace(/[-.]/g, "").slice(-fractionalPlaces))) {
          throw new Error("Expected exact revision version integer");
        }
      }
      continue;
    }
    if (token === "{" || token === "[") {
      depth++;
      if (depth === 1) expectingKey = true;
    } else if (token === "}" || token === "]") {
      depth--;
    } else if (token === "," && depth === 1) {
      expectingKey = true;
    }
  }
}

/** The fields of one revision, and no others. */
function envelopeFields(raw: unknown): Record<string, unknown> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error("Invalid revision envelope");
  const keys = ["id", "version", "revisionId", "recordedAt", "value"];
  if (Object.keys(raw).length !== keys.length || !keys.every(key => Object.hasOwn(raw, key))) {
    throw new Error("Invalid revision envelope fields");
  }
  return raw as Record<string, unknown>;
}

/** The rules every revision meets, whether it comes from a journal line or a replayed batch. */
function checkedRevision<T>(fields: Record<string, unknown>, value: unknown): VersionedRecord<T> {
  const { id, version, revisionId: revision, recordedAt } = fields;
  if (typeof id !== "string" || recordId(value) !== id || typeof version !== "number" ||
      !Number.isSafeInteger(version) || version <= 0 || revision !== revisionId(id, version) || !validTimestamp(recordedAt)) {
    throw new Error("Invalid revision envelope");
  }
  // The repository validates the storage envelope, not a caller's generic domain schema.
  return { id, version, revisionId: revision, recordedAt, value: value as T };
}

/** Decode one persisted revision using the repository codec; no file or network access. */
export function decodeFileRepositoryRecord<T extends { readonly id: string }>(line: string): VersionedRecord<T> {
  const fields = envelopeFields(JSON.parse(line));
  checkEnvelopeTokens(line);
  return checkedRevision(fields, decode(fields.value));
}

/** Nesting allowed in a replayed revision. Reads copy with structuredClone, which fails
 * near 1500 levels for want of stack space. A single deeper value would make all() throw from
 * then on. */
const MAX_REPLAY_DEPTH = 200;

/** Detached, checked copies of a caller's batch. Each revision is read once, by the same
 * round trip as an appended value, so getters, class instances and lossy values are refused. */
function receiveRevisions<T>(batch: unknown): VersionedRecord<T>[] {
  if (!Array.isArray(batch)) throw new RevisionReplayError("invalid-batch", "expected an array of revisions");
  const { length } = batch;
  if (length > MAX_REPLAY_REVISIONS) {
    throw new RevisionReplayError("invalid-batch", `${length} revisions exceed the limit of ${MAX_REPLAY_REVISIONS}`);
  }
  return Array.from({ length }, (_, index) => {
    try {
      const fields = envelopeFields(decode(encode(batch[index], MAX_REPLAY_DEPTH)));
      return checkedRevision<T>(fields, fields.value);
    } catch (cause) {
      throw new RevisionReplayError("invalid-revision", `no valid revision at index ${index}`, index, undefined, { cause });
    }
  });
}

/** `decode` builds plain trees, so freezing every object makes a revision immutable.
 * An object is frozen after its children: a frozen one needs no second visit. */
const deeplyFrozen = new WeakSet<object>();

function deepFreeze<V>(value: V): V {
  if (typeof value !== "object" || value === null || deeplyFrozen.has(value)) return value;
  for (const item of Object.values(value)) deepFreeze(item);
  Object.freeze(value);
  deeplyFrozen.add(value);
  return value;
}

/** True for an object that the constructor below made. A proxy or a copy of one is not. */
let constructedHere: (value: object) => boolean;

export class InMemoryRepository<T extends { readonly id: string }> implements Repository<T> {
  private readonly versions = new Map<string, VersionedRecord<T>[]>();
  private revisions = 0;
  /** Only a mark. Construction alone adds it, and only this class body can look for it. */
  #constructed(): void {}
  static { constructedHere = value => #constructed in value; }

  constructor(private readonly clock: Clock) {}

  append(value: T, expectedVersion: number): VersionedRecord<T> {
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) throw new Error("Invalid expected version");
    // The encode/decode round trip validates the plain-data contract and isolates caller references.
    const snapshot = decode(encode(value)) as T;
    const id = recordId(snapshot);
    const current = this.versions.get(id)?.length ?? 0;
    if (expectedVersion !== current) throw new VersionConflictError(id, expectedVersion, current);
    const version = current + 1;
    if (!Number.isSafeInteger(version)) throw new Error("Repository version overflow");
    const recordedAt = this.clock();
    if (!validTimestamp(recordedAt)) throw new Error("Clock must return a valid UTC ISO-8601 timestamp");
    // The injected clock is caller code and can synchronously append another revision.
    // Recheck before persisting so an intervening write cannot leave duplicate versions.
    const actualVersion = this.versions.get(id)?.length ?? 0;
    if (expectedVersion !== actualVersion) throw new VersionConflictError(id, expectedVersion, actualVersion);
    const record: VersionedRecord<T> = { id, version, revisionId: revisionId(id, version), recordedAt, value: snapshot };
    // Copy before storing: a value too deep to copy must fail without leaving a revision behind.
    const copy = structuredClone(record);
    // Persist first: a failed disk append must not move the in-memory version forward.
    this.persist(record);
    this.replay(record);
    return copy;
  }

  replayRevisions(revisions: readonly VersionedRecord<T>[]): readonly ReplayedRevision[] {
    // Reading the batch can run caller code, which may append here. So the whole batch is
    // copied before the plan looks at any stored version.
    const received = receiveRevisions<T>(revisions);
    const plan = planRevisionReplay(received, id => this.versions.get(id) ?? []);
    if (plan.refusal !== undefined) {
      const { reason, detail, index, revisionId } = plan.refusal;
      throw new RevisionReplayError(reason, detail, index, revisionId);
    }
    if (plan.additions.length > 0) this.persistAll(plan.additions);
    for (const record of plan.additions) this.replay(record);
    return plan.outcomes;
  }

  /** Number of ids, straight from the stored records. */
  get size(): number { return this.versions.size; }

  protected persist(_record: VersionedRecord<T>): void {}

  /** Persists one replayed batch. A durable store must override this, so that a failure
   * leaves nothing behind. */
  protected persistAll(records: readonly VersionedRecord<T>[]): void {
    for (const record of records) this.persist(record);
  }

  protected replay(record: VersionedRecord<T>): void {
    const history = this.versions.get(record.id) ?? [];
    if (record.version !== history.length + 1) throw new Error(`Noncontiguous version for ${record.id}`);
    history.push(record);
    this.versions.set(record.id, history);
    this.revisions++;
  }

  get(id: string): VersionedRecord<T> | undefined {
    const record = this.versions.get(id)?.at(-1);
    return record === undefined ? undefined : structuredClone(record);
  }

  history(id: string): readonly VersionedRecord<T>[] {
    return structuredClone(this.versions.get(id) ?? []);
  }

  /** Freezes on the first call, so stores that never ask do no extra work. */
  stored(id: string): VersionedRecord<T> | undefined {
    // A host that replaces a read decides what is current; `versions` does not.
    if (this.get !== InMemoryRepository.prototype.get || this.history !== InMemoryRepository.prototype.history) return undefined;
    return deepFreeze(this.versions.get(id)?.at(-1));
  }

  /** Withheld, like `stored`, once a host has replaced one of the three reads. */
  get revision(): number | undefined {
    const { get, history, all } = InMemoryRepository.prototype;
    return this.get === get && this.history === history && this.all === all ? this.revisions : undefined;
  }

  all(): readonly VersionedRecord<T>[] {
    return structuredClone([...this.versions.values()].map(history => history[history.length - 1]));
  }
}

/** A local, single-writer JSONL store (TODO(Q08): no production database choice). */
export class FileRepository<T extends { readonly id: string }> extends InMemoryRepository<T> {
  private readonly path: string;
  /** Size of the journal that this instance has read and written. */
  private journalBytes = 0;
  private writeFailed = false;

  constructor(path: string, clock: Clock) {
    super(clock);
    // Replay and all future appends must refer to the same journal even if cwd changes.
    this.path = resolve(path);
    let content: string;
    try {
      const bytes = readFileSync(this.path);
      this.journalBytes = bytes.length;
      content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    // Refuse a torn or malformed log rather than presenting an incomplete history as fact.
    if (content.length === 0) return;
    if (!content.endsWith("\n")) throw new Error("Incomplete repository log");
    for (const [i, line] of content.slice(0, -1).split("\n").entries()) {
      try {
        this.replay(decodeFileRepositoryRecord<T>(line));
      } catch (error) {
        throw new Error(`Invalid repository log at line ${i + 1}`, { cause: error });
      }
    }
  }

  protected override persist(record: VersionedRecord<T>): void {
    this.persistAll([record]);
  }

  /** Adds all lines in one write, or puts back the journal's previous bytes. A crash inside
   * that write can still leave the start of a batch. A torn line is refused on open; if only
   * whole lines remain, replaying the same batch adds the missing revisions. */
  protected override persistAll(records: readonly VersionedRecord<T>[]): void {
    if (this.writeFailed) throw new Error("Repository write failed previously; reopen and validate the log");
    const lines = records.map(record => JSON.stringify({ ...record, value: encode(record.value) }) + "\n").join("");
    try {
      mkdirSync(dirname(this.path), { recursive: true });
      const file = openSync(this.path, "a", 0o600);
      try {
        // Behind revisions that this instance has not read, these versions could be duplicates and
        // make the whole log unreadable.
        if (fstatSync(file).size !== this.journalBytes) {
          throw new Error("Repository log changed since this instance read it; reopen and validate the log");
        }
        appendWhole(file, lines, this.journalBytes);
      } finally {
        closeSync(file);
      }
    } catch (error) {
      // The journal may differ from what this instance read; do not write behind it.
      this.writeFailed = true;
      throw error;
    }
    this.journalBytes += Buffer.byteLength(lines);
  }
}

const { get, history, all, stored } = InMemoryRepository.prototype;
/** The reads that `stored` and `revision` speak for, as this file defines them. */
const ownReads = { get, history, all, stored };

/** True only for a repository whose `stored` and `revision` promises are Bark's own: made by one of
 * the two classes here, not a subclass, with no read replaced. Ask again before each use, because a
 * host can replace a read later. Never throws, and never runs code of the object it is given. */
export function keepsRevisions(repository: unknown): boolean {
  if (typeof repository !== "object" || repository === null || !constructedHere(repository)) return false;
  const prototype = Object.getPrototypeOf(repository) as typeof ownReads;
  if (prototype !== InMemoryRepository.prototype && prototype !== FileRepository.prototype) return false;
  return !Object.hasOwn(repository, "revision") && (Object.keys(ownReads) as (keyof typeof ownReads)[]).every(name => {
    const own = Object.getOwnPropertyDescriptor(repository, name);
    return (own === undefined ? prototype[name] : own.value) === ownReads[name];
  });
}

/** A failed write can have left some of the lines, whole or torn. Cut them off again. */
function appendWhole(file: number, lines: string, previousBytes: number): void {
  try {
    appendFileSync(file, lines, "utf8");
  } catch (error) {
    try {
      ftruncateSync(file, previousBytes);
    } catch (undoError) {
      throw new AggregateError([error, undoError], "Repository write failed and could not be undone; validate the log");
    }
    throw error;
  }
}
