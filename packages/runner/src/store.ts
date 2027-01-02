/**
 * A file-backed event store.
 *
 * The point of this class is not persistence - it is *proving the loop* without choosing a
 * database. Once an indexer can write events and a page can read trades back out of them, a
 * Postgres or ClickHouse decision becomes an optimisation instead of a prerequisite.
 *
 * Format: JSONL, one envelope per line, appended in order. Bigints are encoded as decimal strings
 * because JSON has no integer type wide enough for lamports, and a store that silently rounds
 * token amounts is worse than no store.
 *
 * Requires a single writer instance per path. Reopening deduplicates persisted events but does
 * not coordinate overlapping writers. Readers refresh the append-only path without writing to it.
 */

import { appendFileSync, closeSync, constants, fstatSync, mkdirSync, openSync,
  readSync, statSync, type BigIntStats } from "node:fs";
import { dirname } from "node:path";
import { createHash, type Hash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { canonicalEventId, compareEvents, mergeReplayOccurrence, transactionPosition, validateEvent, type EventEnvelope, type EventSource, type TradePayload } from "@bark/stream";
import type { Interval, Trade } from "@bark/chart";
import type { CandleHistoryPage, HistoryPage } from "./history-read.js";
import { MintHistoryIndex } from "./mint-history.js";
export { MAX_HISTORY_ITEMS } from "./history-read.js";
export type { CandleHistoryPage, HistoryPage } from "./history-read.js";
import { TradeObservationIndex } from "./trade-observations.js";
import { PageIdentityMismatch, type PageSubject } from "@bark/tokenpage";
import { createLogger, observabilityMetrics, type Logger, type ObservabilityMetrics } from "@bark/telemetry";
import { appendGapJournal, clearPendingMarker, countDistinct, foldGaps, GapJournalReader, isRecord, isSlot,
  mergeIntervals, readGapJournal, readPendingMarker, replacePendingMarker, unknownIntervals, type HistoryGap,
  type HistoryStatus } from "./history.js";
export type { HistoryGap, HistoryGapReason, HistoryStatus, UnknownInterval } from "./history.js";

export interface AppendResult {
  added: number;
  duplicates: number;
}

/** A gap about fetched work. Without a `signature` it can name all rows of its slot that it stands for, also none. */
export interface FetchGap extends HistoryGap {
  signatures?: readonly string[];
  /**
   * This is no gap of its own. Some list may have had a transaction that no gap names, in any slot from this one to `slot`. Only
   * positions depend on it, and only after a restart. So it stays in the pending marker, out of the journal and all statuses.
   */
  from?: number;
}

/** Non-monetary facts for the legacy discovery routes, derived from the accepted view. */
export interface TradeObservationSummary {
  mint: string;
  trades: number;
  firstTradeAt: number;
  lastTradeAt: number;
  /** Legacy search starts its latest-time comparison at zero, independently of launches. */
  searchLastTradeAt: number;
  creator: string | null;
  sources: string[];
}

/** A mint-local reader's running result over trades that are only ever added. It receives detached
 * copies: it owns them, and nothing it does to them reaches the store or another reader. */
export interface TradeFold {
  add(trades: readonly EventEnvelope[]): void;
}

export interface EventStoreTelemetry {
  logger?: Logger;
  metrics?: ObservabilityMetrics;
}

type StoreOperation = "load" | "recover" | "append" | "decode_failures" | "history_gaps" | "pending_batch" | "clear_pending" | "history_status";
type StoreEvent = "write-failed" | "read-failed" | "poisoned" | "recovered";

/** Identifies a transaction to refetch/redecode, not a trade or an on-chain failure. */
export interface DecodeFailure {
  source: EventSource;
  signature: string;
  slot: number;
  reason: "decode-error";
  attempts: number;
}

function encode(event: EventEnvelope): string {
  const payload = event.payload;
  return JSON.stringify(!isRecord(payload) ? event : {
    ...event,
    payload: {
      ...payload,
      ...(typeof payload.baseSize === "bigint" ? { baseSize: payload.baseSize.toString() } : {}),
      ...(typeof payload.quoteSize === "bigint" ? { quoteSize: payload.quoteSize.toString() } : {}),
    },
  });
}

function envelope(value: unknown): value is EventEnvelope {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.signature !== "string"
    || typeof value.kind !== "string" || typeof value.source !== "string"
    || !isSlot(value.slot) || !isSlot(value.index)
    || (value.transactionIndex !== undefined && !isSlot(value.transactionIndex))
    || typeof value.blockTime !== "number" || !Object.hasOwn(value, "payload")
    || (value.mint !== undefined && typeof value.mint !== "string")
    || (value.pool !== undefined && typeof value.pool !== "string")) return false;
  // validateEvent's typed signature is checked above; it also guards source/kind and all ordinals.
  return validateEvent(value as unknown as EventEnvelope).length === 0;
}

function exactAmount(value: unknown): bigint {
  if (typeof value === "string" && /^-?(0|[1-9]\d*)$/.test(value)) return BigInt(value);
  // Older JSONL may use a numeric amount. Only its safely representable subset is exact.
  if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value);
  throw new Error("invalid stored amount");
}

/** Every parsed or cloned row brings its own copy of the same few addresses. Point a trade at the
 * copies its mint's previous listed trade has, where they are equal; no value changes. */
function shareAddresses(event: EventEnvelope, before: EventEnvelope): void {
  if (event.mint === before.mint) event.mint = before.mint;
  if (event.pool !== undefined && event.pool === before.pool) event.pool = before.pool;
  const payload: unknown = event.payload, known: unknown = before.payload;
  if (isRecord(payload) && isRecord(known) && typeof known.quoteMint === "string" && payload.quoteMint === known.quoteMint) {
    payload.quoteMint = known.quoteMint;
  }
}

function decode(value: unknown): EventEnvelope {
  if (!envelope(value)) throw new Error("invalid persisted envelope");
  const payload = value.payload;
  if (!isRecord(payload)) return value;
  return {
    ...value,
    payload: {
      ...payload,
      ...(payload.baseSize === undefined ? {} : { baseSize: exactAmount(payload.baseSize) }),
      ...(payload.quoteSize === undefined ? {} : { quoteSize: exactAmount(payload.quoteSize) }),
    },
  };
}

// A running reader must not block on unlimited growth. Startup/recovery may scan the
// whole journal, but need only a fixed read buffer and the longest individual row.
const MAX_REFRESH_BYTES = 16 * 1024 * 1024;
const REPLAY_CHUNK_BYTES = 1024 * 1024;
// Anonymous readers choose the mint, so the number of retained per-mint results is fixed.
const MAX_TRADE_FOLDS = 64;
// Below this many trades a full derivation is cheap; nothing is retained.
const MIN_FOLD_TRADES = 256;
type FileStamp = BigIntStats | null;
const CHANGED_DURING_REPLAY = "event store changed during replay; retry recovery";

/** What a structuredClone of a stored value gives, but plain records share their immutable strings
 * and bigints with the original: a fold may retain its copies for as long as the view lives. */
function detached<T>(value: T): T {
  if (typeof value !== "object" || value === null) return value;
  if (Object.getPrototypeOf(value) !== Object.prototype) return structuredClone(value);
  const copy = { ...value };
  for (const key of Object.keys(copy) as (keyof T)[]) {
    if (typeof copy[key] === "object") copy[key] = detached(copy[key]);
  }
  return copy;
}

/** A fold and, per row it has read, what that row held then (see FOLD_FACTS). */
interface KeptFold { create: (mint: string) => TradeFold; fold: TradeFold; facts: unknown[] }
/** Every way a retained row changes shows in one of these: an accepted change replaces the payload
 * object or fills in an ordering field. The other ordering fields make up the row's identity, and
 * nothing in this store edits a payload object in place. */
const FOLD_FACTS = 5;

function sameFacts(rows: readonly EventEnvelope[], mint: string, facts: readonly unknown[]): boolean {
  for (let i = 0, at = 0; at < facts.length; i += 1, at += FOLD_FACTS) {
    const row = rows[i];
    if (row === undefined || row !== facts[at] || row.payload !== facts[at + 1] || row.blockTime !== facts[at + 2]
      || row.slot !== facts[at + 3] || row.transactionIndex !== facts[at + 4]
      || row.mint !== mint || row.kind !== "trade") return false;
  }
  return true;
}

function fileStamp(path: string): FileStamp {
  try { return statSync(path, { bigint: true }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

function sameIdentity(a: BigIntStats, b: BigIntStats): boolean {
  return a.dev === b.dev && a.ino === b.ino;
}

function sameStamp(a: FileStamp | undefined, b: FileStamp): boolean {
  if (a === undefined) return false;
  return a === null || b === null ? a === b :
    sameIdentity(a, b) && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}

const SNAPSHOT_BATCH_ROWS = 256;

/** Every health check reads the whole gap journal, so evidence about fetched work gets at most this many rows. */
const MAX_FETCH_GAP_ROWS = 1_000;
/** Work that was lost, incomplete or interrupted. The other reasons are about what the store itself has. */
const isFetchGap = ({ reason }: HistoryGap): boolean => reason !== "conflicting-occurrence" && reason !== "decode-error";

/** The transactions that a gap stands for. Undefined if it does not say, or if a file has something else in that place. */
function namesOf({ signature, signatures }: FetchGap): readonly string[] | undefined {
  if (signature !== undefined) return [signature];
  const names: unknown = signatures;
  return Array.isArray(names) && names.every((name) => typeof name === "string") ? names : undefined;
}

/** The marker is written on every poll that leaves something behind, so it holds at most this many ranges. */
const MAX_FORGOTTEN_RANGES = 100;
type ForgottenSlots = FetchGap & { from: number; slot: number };
const isForgotten = (gap: FetchGap): boolean => gap.from !== undefined;

/** As few ranges as possible, oldest first. Over the limit the oldest become one, and it also covers all the slots between them. */
function joinForgotten(gaps: readonly FetchGap[]): ForgottenSlots[] {
  const ranges: ForgottenSlots[] = [];
  // A file can have anything in that place. If it is no slot, nothing at all up to the end is believed.
  const rows = gaps.flatMap(({ source, from, slot, reason }) => slot === null ? [] : [{ source, from: isSlot(from) && from <= slot ? from : 0, slot, reason }]);
  for (const row of rows.sort((a, b) => a.from - b.from)) {
    const last = ranges.at(-1);
    if (last !== undefined && row.from - last.slot <= 1) last.slot = Math.max(last.slot, row.slot);
    else ranges.push(row);
  }
  const extra = ranges.length - MAX_FORGOTTEN_RANGES;
  if (extra > 0) ranges.splice(0, extra + 1, { ...ranges[0]!, slot: ranges[extra]!.slot });
  return ranges;
}

const isPrimitive = (value: unknown): boolean => value === null || typeof value !== "object";

/** True when copying the row and its payload one level each leaves nothing shared with the original. */
function isFlatRow(row: EventEnvelope): boolean {
  const payload = row.payload;
  if (!isRecord(payload) || Object.getPrototypeOf(payload) !== Object.prototype) return false;
  for (const key in payload) if (!isPrimitive(payload[key])) return false;
  for (const key in row) if (key !== "payload" && !isPrimitive(row[key as keyof EventEnvelope])) return false;
  return true;
}

/** The same result as structuredClone(rows). Rows like those the indexer writes hold only primitives and
 * are copied by hand, which is much cheaper. All other rows go through one structuredClone. */
function detachedRows(rows: EventEnvelope[]): EventEnvelope[] {
  const others = rows.filter((row) => !isFlatRow(row));
  const clones = others.length === 0 ? others : structuredClone(others);
  let next = 0;
  return rows.map((row) => row === others[next] ? clones[next++]!
    : { ...row, payload: { ...(row.payload as object) } });
}

function eventView() {
  return {
    events: [] as EventEnvelope[],
    eventsById: new Map<string, EventEnvelope>(),
    // A typed append can retain an invalid envelope; replay-order searches need valid keys.
    readHistory: new MintHistoryIndex(),
    // Both are kept by publish() alone, for the check of a kept index when it is read. `invalid` has the
    // listed rows whose last accepted observation was not valid.
    tradeRewrites: new Map<string, number>(),
    invalid: new Set<EventEnvelope>(),
    // Retain append-order buckets; query sorting also supports historical backfill.
    tradesByMint: new Map<string, EventEnvelope[]>(),
    // Running results over this view's mint buckets, each checked against its rows when read.
    tradeFolds: new Map<string, KeptFold>(),
    // Derived facts of this exact retained view: built on the first discovery read, then kept up
    // to date by publish(), which drops them when a change cannot be followed exactly.
    observations: undefined as TradeObservationIndex | undefined,
    malformedRows: 0,
    malformedExtent: false,
    problemSlots: new Set<number>(),
    conflictingOccurrences: new Set<string>(),
    conflictingRows: 0,
    lastAppendedAt: null as number | null,
    newestEventTime: null as number | null,
    newestSlot: -1,
    /** How many leading `events` were seen to have a transaction position. Only a scan raises it. */
    positionsSeen: 0,
  };
}

type EventView = ReturnType<typeof eventView>;
type Replay = { view: EventView; hash: Hash; unterminated: boolean };
type EventStoreHealth = "ok" | "degraded" | "unknown" | "stale-unknown";

export class FileEventStore {
  private readonly path: string;
  private view = eventView();
  private stamp: FileStamp | undefined;
  // Incremental digest of the verified journal image. Never expose this local integrity state.
  private verifiedHash: Hash | undefined;
  // Set while the current view is exactly what one replay of these bytes built. Only a hint:
  // sameReplay() checks it against verifiedHash and the file itself. Holds no view or rows.
  private replayed: { size: bigint; digest: string; unterminated: boolean } | undefined;
  private stale = false;
  /** Counts in-place enrichments of stored rows, which keep the view, row count, stamp and stale flag. */
  private inPlaceUpdates = 0;
  private writeUncertain = false;
  private readonly logger: Logger;
  private readonly metrics: ObservabilityMetrics;
  private readonly failedWrites = new Set<StoreOperation>();
  private sidecarMalformedRows = 0;
  private readonly decodeFailures: GapJournalReader;
  private readonly historyGaps: GapJournalReader;
  /** What the gap journal says about fetched work, as long as the file still has this stamp. */
  private fetchGaps: { stamp: FileStamp; rows: FetchGap[]; named: Set<string>; unknownExtent: boolean } | undefined;
  /** What the marker of an earlier process said. Undefined until it was looked for. The journal can be too full to take it over. */
  private interrupted: readonly FetchGap[] | undefined;
  /** What the next process has to know about slots, and no row of the journal says. It is in the marker on disk, with what any earlier process left there. */
  private forgotten: readonly ForgottenSlots[] = [];

  constructor(path: string, telemetry: EventStoreTelemetry = {}) {
    this.path = path;
    this.decodeFailures = new GapJournalReader(path + ".decode-failures.jsonl");
    this.historyGaps = new GapJournalReader(path + ".history-gaps.jsonl");
    this.logger = telemetry.logger ?? createLogger("event-store");
    this.metrics = telemetry.metrics ?? observabilityMetrics;
    try {
      const before = fileStamp(path);
      if (before === null) {
        this.stamp = null;
        this.verifiedHash = createHash("sha256");
      } else {
        const replay = this.readReplay(before);
        if (replay !== undefined) {
          this.view = replay.view;
          this.stamp = before;
          this.verifiedHash = replay.hash;
          this.rememberReplay(replay.unterminated);
          // Defer tail recovery until the next append so read-only opens remain read-only.
          this.writeUncertain = replay.unterminated;
          const conflicts = this.view.conflictingRows;
          if (conflicts > 0) {
            process.emitWarning(`FileEventStore ignored ${conflicts} conflicting persisted duplicate event(s); kept first occurrence.`);
          }
        } else {
          // Never publish an unstable startup image as a verified snapshot. Recheck on read.
          this.stale = true;
        }
      }
    } catch (error) {
      this.observe("read-failed", "load");
      throw error;
    }
    if (this.writeUncertain || this.view.malformedRows > 0 || this.view.conflictingOccurrences.size > 0) {
      this.observe("poisoned", "load", {
        malformedRows: this.view.malformedRows, conflicts: this.view.conflictingOccurrences.size,
      });
    }
  }

  /** Refresh only an ordinary append of the same file. Replacement/truncation, an incomplete
   * concurrent append, oversized images and failed observations retain the last known view
   * and report stale-unknown. No writer repair or journal changes occur on this path. */
  private refresh(): void {
    // A local failed write retains acknowledged events until the writer's existing recovery
    // path reconciles complete rows. Readers must not implicitly acknowledge that failed write.
    if (this.failedWrites.has("append") || this.failedWrites.has("recover")) return;
    try {
      const before = fileStamp(this.path);
      if (sameStamp(this.stamp, before)) {
        this.stale = false;
        return;
      }
      if (before === null || !before.isFile() || before.size > BigInt(MAX_REFRESH_BYTES) ||
          (this.stamp != null && (!sameIdentity(this.stamp, before) || before.size <= this.stamp.size))) {
        this.stale = true;
        return;
      }

      // Open and read exactly the bounded number of observed bytes. Checking the descriptor
      // and path both before and after the read avoids blessing a changing or replaced file.
      const fd = openSync(this.path, constants.O_RDONLY | constants.O_NONBLOCK);
      let content: Buffer;
      try {
        if (!sameStamp(before, fstatSync(fd, { bigint: true }))) {
          this.stale = true;
          return;
        }
        content = Buffer.alloc(Number(before.size));
        if (readSync(fd, content, 0, content.length, 0) !== content.length ||
            !sameStamp(before, fstatSync(fd, { bigint: true })) ||
            !sameStamp(before, fileStamp(this.path)) ||
            (content.length > 0 && content.at(-1) !== 10)) {
          this.stale = true;
          return;
        }
      } finally { closeSync(fd); }

      // The existing fixed byte budget also bounds prefix verification. Decode/index only
      // the newly appended complete records when the retained prefix matches exactly.
      const prefixLength = Number(this.stamp?.size ?? 0n);
      const previousHash = this.verifiedHash;
      if (previousHash !== undefined) {
        const observedPrefix = createHash("sha256").update(content.subarray(0, prefixLength)).digest("hex");
        if (previousHash.copy().digest("hex") !== observedPrefix) {
          this.stale = true;
          return;
        }
      }
      if (previousHash !== undefined && !this.writeUncertain) {
        const suffixLines = content.subarray(prefixLength).toString("utf8").split("\n");
        const touchedInvalid = this.touchedInvalidIds(suffixLines);
        if (touchedInvalid.size === 0) {
          const delta = this.parse(suffixLines, this.view);
          this.applyDelta(delta);
        } else {
          this.applyReconciledSuffix(content.subarray(0, prefixLength).toString("utf8").split("\n"), suffixLines, touchedInvalid);
        }
      } else {
        // First observation, lost stamp, or healed unterminated tail: rebuild the bounded
        // candidate. No partial parse is published until the captured image is stable.
        const candidate = this.parse(content.toString("utf8").split("\n"));
        if (this.view.newestEventTime !== null &&
            (candidate.newestEventTime === null || candidate.newestEventTime < this.view.newestEventTime)) {
          this.stale = true;
          return;
        }
        this.view = candidate;
        this.replayed = undefined;
      }
      this.verifiedHash = previousHash === undefined
        ? createHash("sha256").update(content)
        : previousHash.update(content.subarray(prefixLength));
      this.stamp = before;
      this.stale = false;
      this.writeUncertain = false;
      if (this.view.malformedRows > 0 || this.view.conflictingOccurrences.size > 0) {
        this.observe("poisoned", "load", {
          malformedRows: this.view.malformedRows, conflicts: this.view.conflictingOccurrences.size,
        });
      }
    } catch {
      this.stale = true;
      this.observe("read-failed", "load");
    }
  }

  /** Acknowledge an own append/recovery without rereading the journal (single-writer only).
   * A failed stamp probe does not turn an acknowledged disk write into a failed write. */
  private rememberStamp(before: FileStamp, content: string): void {
    try {
      const after = fileStamp(this.path);
      if (after !== null && after.isFile() && (before === null || sameIdentity(before, after)) &&
          after.size === (before?.size ?? 0n) + BigInt(Buffer.byteLength(content))) {
        this.verifiedHash?.update(content);
        this.stamp = after;
        this.stale = false;
        return;
      }
    } catch { /* refresh remains responsible for the changed view */ }
    this.verifiedHash = undefined;
    this.stale = true;
  }

  /** Diagnostics are aggregate, best-effort, and never include paths, rows or exception text. */
  private observe(event: StoreEvent, operation: StoreOperation, counts: Record<string, number> = {}): void {
    try { void Promise.resolve(this.metrics.store("event", event)).catch(() => {}); } catch {}
    try {
      void Promise.resolve(this.logger.log(
        event === "recovered" ? "info" : event === "poisoned" ? "warn" : "error",
        "store." + event.replace("-", "_"), { store: "event", operation, ...counts },
      )).catch(() => {});
    } catch {}
  }

  private attemptWrite(operation: StoreOperation, write: () => void): void {
    try {
      write();
    } catch (error) {
      this.failedWrites.add(operation);
      this.observe("write-failed", operation);
      if (this.writeUncertain) this.observe("poisoned", operation);
      throw error;
    }
    const wasFailed = this.failedWrites.delete(operation);
    if (operation === "recover") {
      this.failedWrites.delete("append");
      this.observe("recovered", operation);
    } else if (wasFailed) {
      this.observe("recovered", operation);
    }
  }

  /** Health of the local observed read/write view, not a chain completeness attestation. */
  private observedHealth(history: HistoryStatus): EventStoreHealth {
    if (this.stale) return "stale-unknown";
    if (this.failedWrites.size > 0) return "degraded";
    if (this.writeUncertain) return "degraded";
    return this.view.malformedRows > 0 || this.view.conflictingOccurrences.size > 0 ||
      history.malformedRows > 0 || history.conflicts > 0 ? "degraded" : "ok";
  }

  healthState(history?: HistoryStatus): EventStoreHealth {
    if (this.failedWrites.size > 0) {
      this.refresh();
      return this.stale ? "stale-unknown" : "degraded";
    }
    try {
      if (history !== undefined) this.refresh();
      return this.observedHealth(history ?? this.historyStatus());
    } catch {
      this.observe("read-failed", "history_status");
      return "degraded";
    }
  }

  /** One refreshed synchronous observation; health never mixes an older count with newer
   * recency or presents a retained stale snapshot as the current durable journal. */
  healthObservation(): { state: EventStoreHealth; history: HistoryStatus | null;
    events: number | null; lastAppendedAt: number | null; newestEventTime: number | null } {
    const history = this.historyStatus();
    const state = this.observedHealth(history);
    if (state === "stale-unknown") {
      return { state, history: null, events: null, lastAppendedAt: null, newestEventTime: null };
    }
    return {
      state, history, events: this.view.events.length,
      lastAppendedAt: this.view.lastAppendedAt, newestEventTime: this.view.newestEventTime,
    };
  }

  private index(event: EventEnvelope, view: EventView): void {
    if (event.kind !== "trade" || event.mint === undefined) return;
    const bucket = view.tradesByMint.get(event.mint);
    if (bucket === undefined) {
      view.tradesByMint.set(event.mint, [event]);
    } else {
      shareAddresses(event, bucket[bucket.length - 1]!);
      bucket.push(event);
    }
  }

  /** Publish a persisted observation, retaining its first display ID and append position. */
  private publish(event: EventEnvelope, view: EventView, valid = true, id = canonicalEventId(event)): void {
    if (valid) {
      view.lastAppendedAt = event.blockTime;
      view.newestEventTime = Math.max(view.newestEventTime ?? event.blockTime, event.blockTime);
    } else {
      // The row is already persisted, so nothing here may throw. An unvalidated value need not even be
      // comparable; leave it to the rebuild on the next discovery read.
      view.observations = undefined;
    }
    if (isSlot(event.slot)) view.newestSlot = Math.max(view.newestSlot, event.slot);
    const previous = view.eventsById.get(id);
    const wasInvalid = previous !== undefined && view.invalid.has(previous);
    if (valid) view.invalid.delete(previous ?? event);
    else view.invalid.add(previous ?? event);
    if (previous === undefined) {
      view.events.push(event);
      view.eventsById.set(id, event);
      this.index(event, view);
      if (view.observations?.add(event, view.events.length - 1) === false) view.observations = undefined;
      return;
    }
    // The objects are private; updating an indexed occurrence in place also updates its
    // position metadata in the mint bucket. Replay may supply a previously absent mint
    // or kind. A stable suffix can also replace a prior malformed typed observation
    // that parse() did not use as merge evidence; clear all fields inherited solely from
    // the rejected observation before copying the valid replacement.
    const previousMint = previous.kind === "trade" ? previous.mint : undefined;
    const observed = view.observations === undefined ? undefined : { ...previous };
    this.inPlaceUpdates++;
    if (valid && wasInvalid) {
      for (const key of Reflect.ownKeys(previous)) delete (previous as unknown as Record<PropertyKey, unknown>)[key];
    }
    Object.defineProperties(previous, Object.getOwnPropertyDescriptors(event));
    if (transactionPosition(previous) === "unknown-position") view.positionsSeen = 0;
    if (observed !== undefined &&
        view.observations?.replace(observed, previous, () => view.events.lastIndexOf(previous)) === false) {
      view.observations = undefined;
    }
    const nextMint = previous.kind === "trade" ? previous.mint : undefined;
    if (previousMint !== nextMint) {
      const bucket = previousMint === undefined ? undefined : view.tradesByMint.get(previousMint);
      if (bucket !== undefined) {
        const index = bucket.indexOf(previous);
        if (index >= 0) bucket.splice(index, 1);
        if (bucket.length === 0) view.tradesByMint.delete(previousMint!);
      }
      this.index(previous, view);
    }
    if (previousMint !== undefined) view.tradeRewrites.set(previousMint, (view.tradeRewrites.get(previousMint) ?? 0) + 1);
  }

  private malformed(value: unknown, view: EventView): void {
    view.malformedRows++;
    if (isRecord(value) && isSlot(value.slot)) view.problemSlots.add(value.slot);
    else view.malformedExtent = true;
  }

  private touchedInvalidIds(lines: readonly string[]): Set<string> {
    const touched = new Set<string>();
    if (this.view.invalid.size === 0) return touched;
    for (const line of lines) {
      if (line.trim().length === 0) continue;
      try {
        const id = canonicalEventId(decode(JSON.parse(line)));
        const prior = this.view.eventsById.get(id);
        if (prior !== undefined && this.view.invalid.has(prior)) touched.add(id);
      } catch { /* malformed lines are counted by parse() */ }
    }
    return touched;
  }

  /** Reconcile only suffix-touched invalid occurrences from the verified prefix without
   * constructing temporary history indexes, preserving suffix append order and untouched rows. */
  private applyReconciledSuffix(prefixLines: readonly string[], suffixLines: readonly string[], touchedInvalid: ReadonlySet<string>): void {
    const reconciledById = new Map<string, EventEnvelope>();
    const hadValidPrefix = new Set<string>();
    for (const line of prefixLines) {
      if (line.trim().length === 0) continue;
      let event: EventEnvelope;
      try {
        event = decode(JSON.parse(line));
        event.signature = event.id.slice(0, event.signature.length);
      } catch { continue; }
      const id = canonicalEventId(event);
      if (!touchedInvalid.has(id)) continue;
      const prev = reconciledById.get(id);
      if (prev !== undefined) {
        const merged = mergeReplayOccurrence(prev, event);
        if (merged.conflictFields.length > 0) continue;
        event = merged.event;
      }
      reconciledById.set(id, event);
      hadValidPrefix.add(id);
    }
    const delta = eventView();
    const stagedById = new Map<string, EventEnvelope>();
    const orderIds: string[] = [];
    const stage = (id: string, event: EventEnvelope): void => {
      if (!stagedById.has(id)) orderIds.push(id);
      stagedById.set(id, event);
    };
    const restoreOnly = new Set<string>();
    const firstAcceptedRejected = new Set<string>();
    let lastAppendedAt: number | null = null;
    for (const line of suffixLines) {
      if (line.trim().length === 0) continue;
      let raw: unknown;
      let event: EventEnvelope;
      try {
        raw = JSON.parse(line);
        event = decode(raw);
        event.signature = event.id.slice(0, event.signature.length);
      } catch {
        this.malformed(raw, delta);
        continue;
      }
      const id = canonicalEventId(event);
      if (touchedInvalid.has(id)) {
        const prev = reconciledById.get(id);
        if (prev !== undefined) {
          const merged = mergeReplayOccurrence(prev, event);
          if (merged.conflictFields.length > 0) {
            delta.conflictingRows++;
            delta.conflictingOccurrences.add(id);
            delta.problemSlots.add(prev.slot);
            delta.problemSlots.add(event.slot);
            restoreOnly.add(id);
            continue;
          }
          event = merged.event;
        }
        reconciledById.set(id, event);
        restoreOnly.delete(id);
        if (!hadValidPrefix.has(id)) firstAcceptedRejected.add(id);
        stage(id, event);
        lastAppendedAt = event.blockTime;
      } else {
        const priorEvent = this.view.eventsById.get(id);
        const previous = stagedById.get(id) ?? (priorEvent !== undefined && envelope(priorEvent) ? priorEvent : undefined);
        if (previous !== undefined) {
          const merged = mergeReplayOccurrence(previous, event);
          if (merged.conflictFields.length > 0) {
            delta.conflictingRows++;
            delta.conflictingOccurrences.add(id);
            delta.problemSlots.add(previous.slot);
            delta.problemSlots.add(event.slot);
            continue;
          }
          event = merged.event;
        }
        stage(id, event);
        lastAppendedAt = event.blockTime;
      }
    }
    for (const id of restoreOnly) {
      const prev = reconciledById.get(id);
      if (prev !== undefined && !stagedById.has(id)) stage(id, prev);
    }
    for (const id of firstAcceptedRejected) {
      const prior = this.view.eventsById.get(id);
      if (prior === undefined) continue;
      this.view.readHistory.remove(prior, false);
      this.view.invalid.delete(prior);
      this.view.eventsById.delete(id);
      const eventIndex = this.view.events.indexOf(prior);
      if (eventIndex >= 0) {
        this.view.events.splice(eventIndex, 1);
        if (this.view.positionsSeen > eventIndex) this.view.positionsSeen = eventIndex;
      }
      if (prior.kind === "trade" && prior.mint !== undefined) {
        const bucket = this.view.tradesByMint.get(prior.mint);
        if (bucket !== undefined) {
          const idx = bucket.indexOf(prior);
          if (idx >= 0) bucket.splice(idx, 1);
          if (bucket.length === 0) this.view.tradesByMint.delete(prior.mint);
        }
        this.view.tradeRewrites.set(prior.mint, (this.view.tradeRewrites.get(prior.mint) ?? 0) + 1);
      }
      this.view.observations = undefined;
    }
    const prevLastAppendedAt = this.view.lastAppendedAt;
    const finalEvents = orderIds.map(id => stagedById.get(id)!);
    this.publishIndexed(finalEvents);
    this.view.lastAppendedAt = lastAppendedAt !== null ? lastAppendedAt : prevLastAppendedAt;
    this.view.malformedRows += delta.malformedRows;
    this.view.malformedExtent ||= delta.malformedExtent;
    this.view.conflictingRows += delta.conflictingRows;
    for (const slot of delta.problemSlots) this.view.problemSlots.add(slot);
    for (const id of delta.conflictingOccurrences) this.view.conflictingOccurrences.add(id);
  }

  private parse(lines: Iterable<string>, prior?: EventView): EventView {
    const view = eventView();
    for (const line of lines) {
      if (line.trim().length === 0) continue;
      let raw: unknown;
      let event: EventEnvelope;
      try {
        raw = JSON.parse(line);
        event = decode(raw);
        // A valid id starts with the signature; do not keep those characters twice.
        event.signature = event.id.slice(0, event.signature.length);
      } catch {
        this.malformed(raw, view);
        continue;
      }
      const id = canonicalEventId(event);
      const priorEvent = prior?.eventsById.get(id);
      const previous = view.eventsById.get(id) ?? (priorEvent !== undefined && envelope(priorEvent) ? priorEvent : undefined);
      if (previous !== undefined) {
        const merged = mergeReplayOccurrence(previous, event);
        if (merged.conflictFields.length > 0) {
          view.conflictingRows++;
          view.conflictingOccurrences.add(id);
          view.problemSlots.add(previous.slot);
          view.problemSlots.add(event.slot);
          continue;
        }
        event = merged.event;
      }
      this.publish(event, view, true, id);
    }
    if (prior === undefined) view.readHistory = new MintHistoryIndex(view);
    return view;
  }

  /** A parsed suffix is staged without modifying the current view; only after parsing succeeds
   * publish its accepted observations and diagnostics, preserving append recency separately. */
  private applyDelta(delta: EventView): void {
    this.publishIndexed(delta.events);
    if (delta.lastAppendedAt !== null) this.view.lastAppendedAt = delta.lastAppendedAt;
    this.view.malformedRows += delta.malformedRows;
    this.view.malformedExtent ||= delta.malformedExtent;
    this.view.conflictingRows += delta.conflictingRows;
    for (const slot of delta.problemSlots) this.view.problemSlots.add(slot);
    for (const id of delta.conflictingOccurrences) this.view.conflictingOccurrences.add(id);
  }

  private publishIndexed(events: readonly EventEnvelope[]): void {
    // An indexed row can read back differently from disk (an invalid typed append is rejected
    // on replay), so from here recovery must parse the journal again.
    this.replayed = undefined;
    const affectedMints = new Set<string>();
    for (const event of events) {
      const valid = envelope(event);
      if (!valid) this.malformed(event, this.view);
      const id = canonicalEventId(event);
      const previous = this.view.eventsById.get(id);
      if (!valid && previous !== undefined && envelope(previous)) continue;
      // Remove before publication mutates replay order in place.
      if (previous !== undefined) {
        const wasValid = !this.view.invalid.has(previous);
        if (wasValid && previous.kind === "trade" && previous.mint !== undefined) affectedMints.add(previous.mint);
        this.view.readHistory.remove(previous, wasValid);
      }
      this.publish(event, this.view, valid, id);
      // Invalid typed appends remain in the existing diagnostics/read view, but cannot
      // enter a replay-order index whose binary searches require valid total-order keys.
      const published = this.view.eventsById.get(id)!;
      const isPublishedValid = valid && envelope(published);
      this.view.readHistory.add(published, isPublishedValid);
      if (isPublishedValid && published.kind === "trade" && published.mint !== undefined) affectedMints.add(published.mint);
    }
    this.view.readHistory.prepare(this.view, affectedMints);
  }

  /** Scan exactly one observed journal generation. Byte-level newline splitting preserves
   * UTF-8 even when a multibyte character spans reads. Carry only the unfinished record,
   * and hash the actual bytes (including malformed records and an unterminated tail).
   * The retained event view itself still scales with accepted events and index entries.
   */
  private readReplay(before: BigIntStats): Replay | undefined {
    if (!before.isFile()) throw Object.assign(new Error("event store is not a regular file"),
      { code: before.isDirectory() ? "EISDIR" : "EINVAL" });
    const fd = openSync(this.path, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      if (!sameStamp(before, fstatSync(fd, { bigint: true }))) return undefined;
      const hash = createHash("sha256");
      let remaining = before.size;
      let unterminated = false;
      function* lines(): Generator<string> {
        const buffer = Buffer.allocUnsafe(REPLAY_CHUNK_BYTES);
        let pending: Buffer[] = [];
        while (remaining > 0n) {
          const bytes = readSync(fd, buffer, 0, Number(remaining < BigInt(buffer.length) ? remaining : BigInt(buffer.length)), null);
          if (bytes === 0) return;
          remaining -= BigInt(bytes);
          const chunk = buffer.subarray(0, bytes);
          hash.update(chunk);
          let start = 0;
          for (let end = chunk.indexOf(10); end >= 0; end = chunk.indexOf(10, start)) {
            if (pending.length === 0) yield chunk.toString("utf8", start, end);
            else {
              pending.push(chunk.subarray(start, end));
              yield Buffer.concat(pending).toString("utf8");
              pending = [];
            }
            start = end + 1;
          }
          // The next read reuses buffer; only an unfinished row needs a surviving copy.
          if (start < bytes) pending.push(Buffer.from(chunk.subarray(start)));
        }
        unterminated = pending.length > 0;
        if (unterminated) yield Buffer.concat(pending).toString("utf8");
      }
      // Stage the view and all diagnostics until the file identity, length and times
      // have been verified again. An unstable scan cannot establish current evidence.
      const view = this.parse(lines());
      if (remaining !== 0n || !sameStamp(before, fstatSync(fd, { bigint: true })) ||
          !sameStamp(before, fileStamp(this.path))) return undefined;
      return { view, hash, unterminated };
    } finally { closeSync(fd); }
  }

  private rememberReplay(unterminated: boolean): void {
    this.replayed = this.stamp == null || this.verifiedHash === undefined ? undefined :
      { size: this.stamp.size, digest: this.verifiedHash.copy().digest("hex"), unterminated };
  }

  /** Keep the current view instead of rebuilding it, only if it came from one replay and the
   * journal still holds the very bytes of that replay: read and hash all of them again, with the
   * same file checks as readReplay(). File times are never enough. Any doubt returns undefined,
   * which means replay in full. A file that changes meanwhile is refused, as in a full replay. */
  private sameReplay(before: BigIntStats): Replay | undefined {
    const known = this.replayed;
    if (known === undefined || !before.isFile() || before.size !== known.size) return undefined;
    // verifiedHash follows every accepted append and refresh by itself. If rows were added
    // without dropping the hint above, the two digests differ.
    if (this.verifiedHash?.copy().digest("hex") !== known.digest) return undefined;
    // chartTrades() hands out these three fields uncopied. A caller cannot change a primitive,
    // but an object (malformed evidence) may no longer be what the journal says.
    const mutable = (value: unknown) => typeof value === "object" && value !== null;
    for (const event of this.view.events) {
      const payload = event.payload as Record<string, unknown> | null;
      if (mutable(payload?.price) || mutable(payload?.quoteMint) || mutable(payload?.quoteDecimals)) return undefined;
    }
    const fd = openSync(this.path, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      if (!sameStamp(before, fstatSync(fd, { bigint: true }))) throw new Error(CHANGED_DURING_REPLAY);
      const hash = createHash("sha256");
      const buffer = Buffer.allocUnsafe(REPLAY_CHUNK_BYTES);
      let remaining = before.size;
      while (remaining > 0n) {
        const bytes = readSync(fd, buffer, 0, Number(remaining < BigInt(buffer.length) ? remaining : BigInt(buffer.length)), null);
        if (bytes === 0) throw new Error(CHANGED_DURING_REPLAY);
        remaining -= BigInt(bytes);
        hash.update(buffer.subarray(0, bytes));
      }
      if (!sameStamp(before, fstatSync(fd, { bigint: true })) || !sameStamp(before, fileStamp(this.path))) {
        throw new Error(CHANGED_DURING_REPLAY);
      }
      if (hash.copy().digest("hex") !== known.digest) return undefined;
      return { view: this.view, hash, unterminated: known.unterminated };
    } finally { closeSync(fd); }
  }

  /** Recover both reopened unterminated tails and uncertain writes in this process. */
  private recoverWrite(): void {
    const before = fileStamp(this.path);
    const replay = before === null
      ? { view: eventView(), hash: createHash("sha256"), unterminated: false }
      : this.sameReplay(before) ?? this.readReplay(before);
    if (replay === undefined || !sameStamp(before, fileStamp(this.path))) {
      throw new Error(CHANGED_DURING_REPLAY);
    }
    // Isolate any incomplete final record before writing more JSONL. Keep recovery pending
    // if this itself fails. Like normal appends, recovery assumes a single writer.
    if (replay.unterminated) appendFileSync(this.path, "\n", "utf8");
    this.view = replay.view;
    this.verifiedHash = replay.hash;
    this.writeUncertain = false;
    if (before === null) {
      this.stamp = null;
      this.stale = false;
    } else {
      this.rememberStamp(before, replay.unterminated ? "\n" : "");
    }
    this.rememberReplay(false);
  }

  /**
   * A replay puts the events of a slot that have a position first, and no stored position ever changes. So a fetched
   * slot gets positions only if each event that the store then has of it stands where this batch, or the list that the batch
   * took its positions from, says. Each event counts by itself: the batch can lack one of several trades of a transaction,
   * or contradict it, and that one then stays without a position. The same holds for each transaction that a gap names in that slot,
   * because an earlier process was shown it: a list without it is not whole. Otherwise the new ones stay unknown. A fetcher cannot
   * tell: it knows neither what an earlier process stored nor what it left behind. Nothing changes for an event that has its position, so that
   * a contradiction is still recorded.
   */
  private comparablePositions(incoming: EventEnvelope[], lists: ReadonlyMap<number, ReadonlyMap<string, number>>): EventEnvelope[] {
    const placed = (event: EventEnvelope | undefined) => event !== undefined && transactionPosition(event) !== "unknown-position";
    const fresh = incoming.filter((event) => placed(event) && !placed(this.view.eventsById.get(canonicalEventId(event))));
    if (fresh.length === 0) return incoming;
    const missed = this.namedByGaps();
    const gains = fresh.filter(({ slot }) => slot <= this.view.newestSlot || missed(slot) !== undefined);
    if (gains.length === 0) return incoming;
    const slots = new Map(gains.map(({ slot }) => [slot, new Map<string, number | "unknown-position">()]));
    const doubtful = new Set<number>();
    /** What append() will make of each event of these slots. */
    const after = new Map<string, EventEnvelope>();
    for (const event of incoming) {
      const batch = slots.get(event.slot);
      if (batch === undefined) continue;
      batch.set(event.signature, transactionPosition(event));
      if (!placed(event)) doubtful.add(event.slot);
      const id = canonicalEventId(event);
      const previous = after.get(id) ?? this.view.eventsById.get(id);
      // A contradiction leaves the previous one as it is.
      after.set(id, previous === undefined ? event : mergeReplayOccurrence(previous, event).event);
    }
    for (const [slot, batch] of slots) {
      const names = missed(slot);
      const counted = (name: string) => typeof batch.get(name) === "number" || lists.get(slot)?.has(name) === true;
      if (names === null || names?.every(counted) === false) doubtful.add(slot);
    }
    // All events, because a late one can stand anywhere. Most batches are newer than the store, and do not get this far.
    for (const event of this.view.events) {
      const batch = slots.get(event.slot);
      if (batch === undefined) continue;
      const stored = transactionPosition(event);
      const now = batch.get(event.signature) ?? lists.get(event.slot)?.get(event.signature);
      if (stored === "unknown-position" ? !placed(after.get(canonicalEventId(event))) : stored !== now) doubtful.add(event.slot);
    }
    const unplaced = new Set(gains.filter(({ slot }) => doubtful.has(slot)));
    return incoming.map((event) => {
      if (!unplaced.has(event)) return event;
      const copy = { ...event };
      delete copy.transactionIndex;
      return copy;
    });
  }

  /** What an earlier process left in the marker: read once, before this one writes its own. */
  private inherit(): readonly FetchGap[] {
    if (this.interrupted === undefined) {
      this.interrupted = readPendingMarker(this.path + ".pending.json").gaps;
      this.forgotten = joinForgotten(this.interrupted.filter(isForgotten));
    }
    return this.interrupted;
  }

  /** By slot, the transactions that gaps about fetched work name. Null: nothing says which ones are missing in that slot. */
  private namedByGaps(): (slot: number) => readonly string[] | null | undefined {
    const interrupted = this.inherit();
    // Not `forgotten`: the fetcher of this process knows its own slots, and which rows of them it still delivers.
    const ranges = joinForgotten(interrupted.filter(isForgotten));
    const bySlot = new Map<number, readonly string[] | null>();
    for (const gap of [...this.journaledFetchGaps(this.path + ".history-gaps.jsonl").rows, ...interrupted]) {
      if (gap.slot === null || isForgotten(gap)) continue;
      const before = bySlot.get(gap.slot);
      const names = before === null ? undefined : namesOf(gap);
      bySlot.set(gap.slot, names === undefined ? null : [...before ?? [], ...names]);
    }
    return (slot) => ranges.some((range) => range.from <= slot && slot <= range.slot) ? null : bySlot.get(slot);
  }

  /** Keep these slots in the marker, beside what it has now. No later process may take a list of such a slot to be complete. */
  private forget(gaps: readonly FetchGap[]): void {
    if (gaps.length === 0) return;
    this.inherit();
    const forgotten = joinForgotten([...this.forgotten, ...gaps]);
    if (isDeepStrictEqual(forgotten, this.forgotten)) return;
    const marker = readPendingMarker(this.path + ".pending.json");
    replacePendingMarker(this.path + ".pending.json", [
      ...marker.gaps.filter((gap) => !isForgotten(gap)),
      // As in recordPendingBatch(): what cannot be read must leave a trace.
      ...marker.malformedRows > 0 ? [{ source: gaps[0]!.source, slot: null, reason: "unpersisted-batch" as const }] : [],
      ...forgotten,
    ]);
    this.forgotten = forgotten;
  }

  /** Appends new occurrences and compatible enrichments. Duplicates count attempts, not rows.
   * Direct typed callers own envelope validity (as the bundled indexer does); malformed imports
   * are rejected before deduplication on load, and malformed typed appends mark history unknown.
   * Conflicts are recorded separately and do not overwrite the prior observation.
   * `lists` marks a fetched batch, and holds its evidence for positions (see comparablePositions). */
  append(incoming: EventEnvelope[], lists?: ReadonlyMap<number, ReadonlyMap<string, number>>): AppendResult {
    if (this.stale && !this.writeUncertain) {
      this.refresh();
      if (this.stale) {
        // If the journal has never existed, a directory at its path is a write
        // obstruction, not a second writer's journal. Preserve the ordinary
        // EISDIR failure and uncertain-write retry path in that case.
        const obstruction = this.stamp === null ? fileStamp(this.path) : null;
        if (!obstruction?.isDirectory()) throw new Error("event store view is stale; reopen before writing");
      }
    }
    if (this.writeUncertain) this.attemptWrite("recover", () => this.recoverWrite());
    const staged = new Map<string, EventEnvelope>();
    const writes: EventEnvelope[] = [];
    const conflicts: HistoryGap[] = [];
    let duplicates = 0;
    let added = 0;
    for (const event of lists === undefined ? incoming : this.comparablePositions(incoming, lists)) {
      const id = canonicalEventId(event);
      const previous = staged.get(id) ?? this.view.eventsById.get(id);
      let next: EventEnvelope;
      if (previous !== undefined) {
        duplicates++;
        const merged = mergeReplayOccurrence(previous, event);
        if (merged.conflictFields.length > 0) {
          for (const slot of new Set([previous.slot, event.slot])) {
            conflicts.push({ source: previous.source, signature: previous.signature,
              slot: isSlot(slot) ? slot : null, reason: "conflicting-occurrence",
              occurrenceId: id, conflictFields: merged.conflictFields });
          }
          continue;
        }
        // Omitted optional fields and explicit undefined have the same JSON representation.
        if (isDeepStrictEqual(merged.event, previous) || encode(merged.event) === encode(previous)) continue;
        next = structuredClone(merged.event);
      } else {
        added++;
        // Never append a new ambiguous legacy ID from a complete legacy envelope producer.
        next = structuredClone(id === event.id ? event : { ...event, id });
      }
      if (previous === undefined || !envelope(previous) || envelope(next)) staged.set(id, next);
      writes.push(next);
    }
    // A failed diagnostic append must fail the operation rather than conceal the conflict.
    this.recordHistoryGaps(conflicts);
    if (conflicts.length > 0) {
      this.observe("poisoned", "history_gaps", { conflicts: new Set(conflicts.map(gap => gap.occurrenceId)).size });
    }
    if (writes.length > 0) {
      this.attemptWrite("append", () => {
        mkdirSync(dirname(this.path), { recursive: true });
        const content = writes.map((event) => encode(event) + "\n").join("");
        this.writeUncertain = true;
        // A second writer is unsupported; never bless evidence of a changed generation just
        // because our append succeeded. Do not alter the existing retry/dedupe semantics.
        let before: FileStamp | undefined;
        try { before = fileStamp(this.path); } catch { /* refresh will verify */ }
        appendFileSync(this.path, content, "utf8");
        this.writeUncertain = false;
        if (before !== undefined && sameStamp(this.stamp, before) && !this.stale) {
          this.rememberStamp(before, content);
        } else {
          this.verifiedHash = undefined;
          this.stale = true;
        }
      });
      const malformedBefore = this.view.malformedRows;
      this.publishIndexed(writes);
      if (this.view.malformedRows > malformedBefore) {
        this.observe("poisoned", "append", { malformedRows: this.view.malformedRows });
      }
    }
    return { added, duplicates };
  }

  /** Preserve compatibility with the original AUD-150 decoder quarantine sidecar. */
  recordDecodeFailures(failures: readonly DecodeFailure[]): void {
    if (failures.length > 0) {
      this.attemptWrite("decode_failures", () => appendGapJournal(this.path + ".decode-failures.jsonl", failures));
    }
  }

  /** `limited`: evidence about fetched work, which shares MAX_FETCH_GAP_ROWS rows for the life of the journal. */
  recordHistoryGaps(gaps: readonly HistoryGap[], limited = false): void {
    if (gaps.length > 0) {
      this.attemptWrite("history_gaps", () => {
        if (limited) this.appendFetchGaps(this.path + ".history-gaps.jsonl", gaps);
        else appendGapJournal(this.path + ".history-gaps.jsonl", gaps);
      });
    }
  }

  /** The name of a fetch gap in the journal. */
  private nameOf(gap: FetchGap): string {
    return JSON.stringify([gap.source, gap.signature ?? null, gap.slot, gap.signature === undefined ? namesOf(gap) ?? null : null]);
  }

  private journaledFetchGaps(path: string): NonNullable<FileEventStore["fetchGaps"]> {
    const stamp = fileStamp(path);
    if (this.fetchGaps !== undefined && sameStamp(this.fetchGaps.stamp, stamp)) return this.fetchGaps;
    const rows: FetchGap[] = readGapJournal(path).gaps.filter(isFetchGap);
    return this.fetchGaps = { stamp, rows, named: new Set(rows.map((gap) => this.nameOf(gap))), unknownExtent: rows.some((gap) => gap.slot === null) };
  }

  /**
   * Name a transaction once per slot, and a slot without a transaction once for each list of rows that it stands for. A row that
   * names neither stands for one more failure, so it is written each time. The last row that fits is such a row: more is missing
   * than the journal names. What counts is read from the file, so neither a restart nor another store starts from zero.
   * If no row has room for a transaction, its slot goes to the pending marker (see forget).
   */
  private appendFetchGaps(path: string, gaps: readonly HistoryGap[]): void {
    const known = this.journaledFetchGaps(path);
    // Set again only by a complete write. After a failed one, the file says how much arrived.
    this.fetchGaps = undefined;
    const fresh: HistoryGap[] = [];
    const unnamed: FetchGap[] = [];
    for (const gap of gaps as readonly FetchGap[]) {
      // A hole in a sparse list says nothing.
      if (gap === undefined) continue;
      if (!isFetchGap(gap)) {
        fresh.push(gap);
        continue;
      }
      if (isForgotten(gap)) {
        unnamed.push(gap);
        continue;
      }
      const name = this.nameOf(gap);
      if (known.named.has(name) && (gap.signature !== undefined || gap.slot !== null)) continue;
      const last = known.rows.length >= MAX_FETCH_GAP_ROWS - 1;
      if (last && gap.slot !== null && namesOf(gap)?.length !== 0) unnamed.push({ source: gap.source, from: gap.slot, slot: gap.slot, reason: "fetch-expired" });
      // A journal from before this limit can be longer, and say nowhere that its extent is unknown.
      if (last && known.rows.length >= MAX_FETCH_GAP_ROWS && known.unknownExtent) continue;
      const row: FetchGap = last ? { source: gap.source, slot: null, reason: "fetch-expired" } : gap;
      fresh.push(row);
      if (!last) known.named.add(name);
      known.rows.push(row);
      known.unknownExtent ||= last || gap.slot === null;
    }
    this.forget(unnamed);
    appendGapJournal(path, fresh);
    this.fetchGaps = { ...known, stamp: fresh.length === 0 ? known.stamp : fileStamp(path) };
  }

  /** Mark fetched work before attempting decode/write. On restart, any prior marker is unknown
   * history, so preserve its diagnostic before atomically replacing it with the new batch. A
   * caller that wrote the prior marker itself and still answers for its rows passes `own`. Ranges
   * of forgotten slots stay in the marker in any case, whoever wrote them. */
  recordPendingBatch(gaps: readonly HistoryGap[], own = false): void {
    if (gaps.length === 0) return;
    const path = this.path + ".pending.json";
    const prior = own ? { gaps: [], malformedRows: 0 } : readPendingMarker(path);
    this.inherit();
    // What this process writes from here on is no news to its own fetcher. What it found is, for as long as it runs.
    if (prior.gaps.length > 0) this.interrupted = prior.gaps;
    const preserved = [...prior.gaps];
    if (prior.malformedRows > 0) preserved.push({
      source: gaps[0]!.source, slot: null, reason: "unpersisted-batch",
    });
    this.recordHistoryGaps(preserved, true);
    this.attemptWrite("pending_batch", () => replacePendingMarker(path, [...gaps, ...this.forgotten]));
  }

  clearPendingBatch(): void {
    this.inherit();
    this.attemptWrite("clear_pending", () => {
      const path = this.path + ".pending.json";
      if (this.forgotten.length > 0) replacePendingMarker(path, this.forgotten);
      else clearPendingMarker(path);
    });
  }

  /** Aggregate-only status: never expose raw signatures/diagnostic payloads to the HTTP surface. */
  historyStatus(additionalGaps: readonly HistoryGap[] = []): HistoryStatus {
    this.refresh();
    const marker = readPendingMarker(this.path + ".pending.json");
    const evidence = [
      ...this.decodeFailures.read(),
      ...this.historyGaps.read(),
      foldGaps([{ gaps: [...marker.gaps, ...additionalGaps].filter((gap) => !isForgotten(gap)), malformedRows: marker.malformedRows }]),
    ];
    const sidecarMalformedRows = evidence.reduce((sum, item) => sum + item.malformedRows, 0);
    if (sidecarMalformedRows > 0 && sidecarMalformedRows !== this.sidecarMalformedRows) {
      this.observe("poisoned", "history_status", { malformedRows: sidecarMalformedRows });
    }
    this.sidecarMalformedRows = sidecarMalformedRows;
    return {
      status: "unknown", finality: "unverified",
      unknownIntervals: evidence.reduce((all, item) => item.intervals.length === 0 ? all : mergeIntervals(all, item.intervals),
        unknownIntervals(this.view.problemSlots)),
      unknownExtent: this.stale || this.view.malformedExtent || evidence.some(item => item.unknownExtent),
      malformedRows: this.view.malformedRows + sidecarMalformedRows,
      conflicts: countDistinct([this.view.conflictingOccurrences, ...evidence.map(item => item.conflicts)]),
      quarantined: countDistinct(evidence.map(item => item.quarantined)),
      orderingUncertain: this.hasUnknownPosition(),
    };
  }

  /** Continue the scan where the last one stopped. "Yes" always names an actual event, and "no"
   * needs every event in the current list to have been looked at. */
  private hasUnknownPosition(): boolean {
    const { events } = this.view;
    while (this.view.positionsSeen < events.length) {
      if (transactionPosition(events[this.view.positionsSeen]!) === "unknown-position") return true;
      this.view.positionsSeen++;
    }
    return false;
  }

  /** Mint-local indication of uncertain ordering among observed trades (not completeness).
   * TODO(frontier: F17) The protected keeper-facing adapter still requires independent
   * acceptance of chronology, denomination and freshness; this diagnostic is not execution evidence. */
  orderingUncertainFor(mint: string): boolean {
    this.refresh();
    return this.view.tradesByMint.get(mint)?.some(event => transactionPosition(event) === "unknown-position") ?? false;
  }

  all(): EventEnvelope[] {
    this.refresh();
    return structuredClone(this.view.events);
  }

  /**
   * A point-in-time, detached snapshot for read-only callers. Copy the envelopes and their
   * payloads as well as the array: TypeScript's readonly array alone cannot protect the index
   * or persisted record from edits by another consumer.
   */
  snapshot(): readonly EventEnvelope[] {
    return this.all();
  }

  /**
   * The rows of snapshot(), in the same order and just as detached, handed over in small batches so
   * that a request that keeps little of a large journal never holds a copy of all of it.
   * The batches are one point in time: a `visit` that lets the view change gets an error, not a mix.
   */
  snapshotBatches(visit: (events: EventEnvelope[]) => void): void {
    this.refresh();
    const { view, stamp, stale, inPlaceUpdates } = this;
    const total = view.events.length;
    for (let start = 0; start < total; start += SNAPSHOT_BATCH_ROWS) {
      visit(detachedRows(view.events.slice(start, start + SNAPSHOT_BATCH_ROWS)));
      if (this.view !== view || view.events.length !== total || this.stamp !== stamp || this.stale !== stale
        || this.inPlaceUpdates !== inPlaceUpdates) {
        throw new Error("event store changed during a batched read");
      }
    }
  }

  /** Detached trade observations for one mint, in index order, not a chronology claim.
   * Keep incomplete/malformed payloads just as the full snapshot does: consumers own
   * evidence validation and ordering. Avoid copying unrelated mints' events. */
  tradeSnapshotFor(mint: string): EventEnvelope[] {
    this.refresh();
    return structuredClone(this.view.tradesByMint.get(mint) ?? []);
  }

  /** One mint's trades in index order, reduced by a fold that is kept for the current view, so a
   * later read adds only the rows appended since. A mint with few or no trades keeps nothing and
   * gives its detached `trades` instead, as tradeSnapshotFor would. Either answer comes from the
   * one refresh made here, so a caller never needs a second journal read for the other.
   *
   * No write path maintains the kept fold. Each read first compares every row the fold has read with
   * the row as it is now, and any difference starts a new fold over all rows. The fold itself only
   * ever sees copies; the originals stay here for that comparison. `create` identifies the reader:
   * pass the same function each time. */
  tradeFoldFor<F extends TradeFold>(mint: string, create: (mint: string) => F):
    { fold: F; trades?: undefined } | { fold?: undefined; trades: EventEnvelope[] } {
    this.refresh();
    const rows = this.view.tradesByMint.get(mint) ?? [];
    const folds = this.view.tradeFolds;
    let kept = folds.get(mint);
    folds.delete(mint); // back in as the most recent, and only once add() has succeeded
    if (rows.length < MIN_FOLD_TRADES) return { trades: structuredClone(rows) };
    if (kept === undefined || kept.create !== create || !sameFacts(rows, mint, kept.facts)) {
      kept = { create, fold: create(mint), facts: [] };
    }
    const seen = kept.facts.length / FOLD_FACTS;
    if (seen < rows.length) {
      const fresh = rows.slice(seen);
      for (const row of fresh) kept.facts.push(row, row.payload, row.blockTime, row.slot, row.transactionIndex);
      kept.fold.add(fresh.map(detached));
    }
    folds.set(mint, kept);
    if (folds.size > MAX_TRADE_FOLDS) folds.delete(folds.keys().next().value!);
    return { fold: kept.fold as F };
  }


  /** Discovery facts of the current observed view. Replacement and recovery publish a fresh view,
   * so the first read after them, as after a start, builds the facts from all its events. As with
   * snapshot(), a rejected refresh keeps the retained facts, not a new view. */
  private tradeObservations(): TradeObservationIndex {
    this.refresh();
    return this.view.observations ??= new TradeObservationIndex(this.view.events);
  }

  /** Detached discovery facts of every mint with a trade. Replay can enrich an older launch, so the
   * original append positions, not replay-time order, determine the last known creator per mint. */
  tradeObservationSummaries(): TradeObservationSummary[] {
    return this.tradeObservations().all();
  }

  /** One detached page of those facts, newest first trade first, after the mint `after` if it is known.
   * `total` counts all mints with a trade. `limit` is a positive integer. */
  newestTradeObservations(limit: number, after?: string): { items: TradeObservationSummary[]; total: number } {
    return this.tradeObservations().newest(limit, after);
  }

  /** The most traded mints whose address contains `query` (all when it is empty), detached.
   * `total` counts all mints with a trade, not the matches. `limit` is a positive integer. */
  searchTradeObservations(query: string, limit: number): { items: TradeObservationSummary[]; total: number } {
    return this.tradeObservations().search(query, limit);
  }

  /** Bounded read-only history windows over indexed positions, not complete snapshots. */
  tradeHistoryPage(mint: string | undefined, limit: number, position?: string): HistoryPage<EventEnvelope> {
    this.refresh();
    const page = this.view.readHistory.tradePage(this.view, mint, limit, position === undefined ? undefined : this.view.eventsById.get(position));
    return { ...page, ...(this.stale ? { stale: true } : {}) };
  }

  markerHistoryPage(mint: string, limit: number, position?: string): HistoryPage<EventEnvelope> {
    this.refresh();
    const page = this.view.readHistory.markerPage(mint, limit, position === undefined ? undefined : this.view.eventsById.get(position));
    return { ...page, ...(this.stale ? { stale: true } : {}) };
  }

  candleHistoryPage(mint: string, interval: Interval, limit: number, position?: string, pageSubject = false): CandleHistoryPage {
    this.refresh();
    const page = this.view.readHistory.candlePage(this.view, mint, interval, limit, position, pageSubject);
    return { ...page, ...(this.stale ? { stale: true } : {}) };
  }

  /** Last distinct event in append order, detached; not the maximum event time. */
  lastEvent(): EventEnvelope | undefined {
    this.refresh();
    const event = this.view.events[this.view.events.length - 1];
    return event === undefined ? undefined : structuredClone(event);
  }

  /** Event time (Unix seconds) on the last accepted persisted row, not the ingest clock.
   * Compatible enrichments and persisted replay rows count; an unwritten duplicate does not. */
  lastAppendedAt(): number | null {
    this.refresh();
    return this.stale ? null : this.view.lastAppendedAt;
  }

  /** Monotonic maximum accepted event time over the append-only journal. */
  newestEventTime(): number | null {
    this.refresh();
    return this.stale ? null : this.view.newestEventTime;
  }

  /** Number of indexed trades for a mint, without building the Trade objects. */
  tradeCountFor(mint: string): number {
    this.refresh();
    return this.view.tradesByMint.get(mint)?.length ?? 0;
  }

  private tradeRowsFor(mint: string): EventEnvelope[] {
    this.refresh();
    const bucket = this.view.tradesByMint.get(mint) ?? [];
    return [...bucket].sort(compareEvents);
  }

  private chartTrades(rows: readonly EventEnvelope[]): Trade[] {
    return rows.map((event) => {
      const payload = event.payload as TradePayload | { price: null };
      if (payload.price === null) throw new Error("trade has an unknown quote price");
      return {
        timestamp: event.blockTime,
        price: payload.price,
        baseSize: payload.baseSize,
        quoteSize: payload.quoteSize,
        ...(payload.quoteMint === undefined ? {} : { quoteMint: payload.quoteMint }),
        ...(payload.quoteDecimals === undefined ? {} : { quoteDecimals: payload.quoteDecimals }),
      };
    });
  }

  /** Trades for one mint in replay order, in the shape the chart contract expects. */
  tradesFor(mint: string): Trade[] {
    return this.chartTrades(this.tradeRowsFor(mint));
  }

  /** A legacy Solana page's series and asserted source subject from the same observed view.
   * Check the rows before converting to chart trades, which no longer carry their mint.
   * A chain declaration on an imported row may not contradict the Solana-only stream.
   */
  pageTradeSeries(mint: string): { subject: PageSubject; trades: Trade[] } {
    const subject = { mint, chain: "solana" };
    const rows = this.tradeRowsFor(mint);
    for (const row of rows) {
      if (row.mint !== mint || ("chain" in row && row.chain !== undefined && row.chain !== subject.chain)) {
        throw new PageIdentityMismatch();
      }
    }
    return { subject, trades: this.chartTrades(rows) };
  }

  size(): number {
    this.refresh();
    return this.view.events.length;
  }
}
