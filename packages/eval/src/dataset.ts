import { canonicalEventId, compareEvents, eventId, mergeReplayOccurrence, validateEvent, type EventEnvelope, type EventKind, type EventSource } from "@bark/stream";
import { replayCaptureRecords, type CaptureMark, type CaptureRecord, type CaptureReplay, type CaptureStatus } from "./replay-capture-records.js";
import { isUnitMint, isObservationTime } from "./units.js";
import type { LabelRecord, LabelFile } from "./labelling.js";

/**
 * Join stored launches to human labels.
 *
 * The evaluation harness needs pairs of (observation, label). Both halves already exist in
 * different files, and the join is where a benchmark quietly goes wrong: a token with no trades
 * is not a survivor, and a label naming a token the store never saw is not a data point.
 * So the join refuses to emit a row unless both halves are present, and counts what it dropped.
 */

export interface StoredMint {
  mint: string;
  trades: number;
  lastTradeAt: number | null;
}

export interface DatasetRow {
  mint: string;
  /** Only the two decidable verdicts reach a dataset; "unclear" is not a label. */
  label: "rug" | "survivor";
  trades: number;
  lastTradeAt: number | null;
}

/** Every list is in mint order: by UTF-16 code unit, never by locale. */
export interface DatasetJoin {
  rows: DatasetRow[];
  /** Labels whose mint has no stored trades: a verdict without trade observations. */
  labelsWithoutTrades: string[];
  /** Labels whose mint the store supplied, but only in refused rows (stored twice, malformed or
   * conflicting). Those rows are counted in malformedStoreLines; repair the store, not the label. */
  labelsWithRejectedTrades: string[];
  /** Mints with stored trades but no label: the labelling backlog, in mint order. */
  unlabelledMints: string[];
  /** Labels marked unclear, excluded because a benchmark cannot score a shrug. */
  unclear: number;
  /** Unparseable lines, unknown event kinds, malformed trades and contradictory duplicates. An
   * incomplete framed capture counts as at least one. */
  malformedStoreLines: number;
  /** Conflicting observations of a canonical occurrence, included in malformedStoreLines. */
  conflictingTrades: number;
  /** Rejected imported labels and duplicate/invalid direct label rows. */
  rejectedLabelRows: number;
  /** Whether diagnostics from the label import were supplied alongside the records. */
  labelImportDiagnostics: "provided" | "not-provided";
  /** The store's capture verdict, see StoredMints. */
  capture?: CaptureReplay;
}

export interface StoredMints {
  mints: StoredMint[];
  malformed: number;
  conflictingTrades: number;
  /** Mints named by refused trade lines only, in mint order. Absent when there are none. A framed capture
   * that is not complete refuses all its trades. */
  rejectedMints?: string[];
  /** What the store shows about its own completeness. Absent for a store without a capture frame whose last
   * line is whole: nothing then shows whether lines are missing, and that is unknown, not complete. */
  capture?: CaptureReplay;
}

const SOURCES = new Set<EventSource>(["pumpfun", "pumpswap", "bags", "raydium", "meteora", "bark"]);

const KINDS: readonly EventKind[] = ["trade", "launch", "graduation", "liquidity", "settlement", "fee-claim"];

function isOrdinal(value: unknown): boolean {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** Accept lightweight rows, but reject malformed *present* optional identity/order fields. */
function exactNonnegativeAmount(value: unknown): boolean {
  return (typeof value === "string" && /^(0|[1-9]\d*)$/.test(value))
    || (typeof value === "number" && Number.isSafeInteger(value) && value >= 0);
}

function validTrade(record: Partial<EventEnvelope>): boolean {
  if (!isUnitMint(record.mint)) return false;
  for (const ordinal of [record.slot, record.index, record.transactionIndex]) {
    if (ordinal !== undefined && !isOrdinal(ordinal)) return false;
  }
  if (record.id !== undefined && !isUnitMint(record.id)) return false;
  if (record.signature !== undefined && !isUnitMint(record.signature)) return false;
  if (record.pool !== undefined && !isUnitMint(record.pool)) return false;
  if (record.source !== undefined && !SOURCES.has(record.source)) return false;
  if (record.id !== undefined && record.signature !== undefined && record.index !== undefined
    && record.source !== undefined
    && record.id !== eventId(record.signature, record.index)
    && record.id !== eventId(record.signature, record.index, record.source, "trade")) return false;
  if (record.payload != null) {
    if (typeof record.payload !== "object" || Array.isArray(record.payload)) return false;
    const payload = record.payload as Record<string, unknown>;
    for (const key of ["baseSize", "quoteSize"]) {
      if (Object.hasOwn(payload, key) && !exactNonnegativeAmount(payload[key])) return false;
    }
  }
  return true;
}

/** The one order of mints here. localeCompare would let the machine's locale and ICU version decide. */
function byCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

type StoredEvent = Partial<EventEnvelope<{ timestamp?: unknown } | null>>;

/** The canonical id of an occurrence. Full occurrence metadata can supply it for a lightweight writer. */
function occurrenceId(record: StoredEvent, kind: EventKind): string | undefined {
  const { id, signature, source, index } = record;
  if (isUnitMint(id)) return canonicalEventId({ ...record, id });
  if (!isUnitMint(signature) || source === undefined || !SOURCES.has(source) || index === undefined || !isOrdinal(index)) return undefined;
  return eventId(signature, index, source, kind);
}

/**
 * Every event that a retracted id can mean. A legacy id (signature:index) names no source and no kind. It then means
 * all events at that index, and they share one transaction, so the chain dropped them together.
 */
function retractedEvents(retracted: string): { kind: EventKind; id: string }[] {
  const at = retracted.lastIndexOf(":");
  const canonical = (source: EventSource, kind: EventKind): string =>
    retracted.slice(0, at) + ":" + source + ":" + kind + retracted.slice(at);
  return KINDS.flatMap((kind) => [retracted, ...[...SOURCES].map((source) => canonical(source, kind))].map((id) => ({ kind, id })));
}

/** A missing field and a null one both mean unknown. The key already holds the kind. */
function knownFields(observation: Record<string, unknown>): EventEnvelope {
  return Object.fromEntries(Object.entries(observation)
    .filter(([name, value]) => name !== "kind" && value != null)) as unknown as EventEnvelope;
}

/**
 * Group a store's JSONL into per-mint trade counts. Replay retains the first accepted occurrence;
 * contradictions are counted as malformed (so protected export also fails closed).
 *
 * A plain store keeps the trades of its good lines and counts the others in `malformed`. A framed capture is
 * all or nothing. Unless it is complete it supplies no mint, because a partial count looks like a quiet market.
 */
export function readStoredMints(text: string): StoredMints {
  const byMint = new Map<string, StoredMint>();
  const refusedMints = new Set<string>();
  const seenEvents = new Map<string, Record<string, unknown>>();
  let conflictingTrades = 0;

  /** Compare an occurrence with the earlier ones of the same id. The event store's own rule applies: a later
   * line may add a field, never change one. */
  const observe = (record: StoredEvent, kind: EventKind, blockTime: unknown): "first" | "repeated" | "conflicting" => {
    const id = occurrenceId(record, kind);
    if (id === undefined) return "first";
    const key = kind + " " + id;
    const observation = { ...record, id, blockTime };
    const known = seenEvents.get(key);
    if (known === undefined) {
      seenEvents.set(key, observation);
      return "first";
    }
    const { event, conflictFields } = mergeReplayOccurrence(knownFields(known), knownFields(observation));
    if (conflictFields.length > 0) return "conflicting";
    // Added fields serve later comparisons only. Counts and times stay as the first occurrence gave them.
    seenEvents.set(key, { ...event });
    return "repeated";
  };

  const read = (record: StoredEvent): string | null => {
    const { kind, mint } = record;
    switch (kind) {
      case "trade": break;
      case "launch":
      case "graduation":
      case "liquidity":
      case "settlement":
      case "fee-claim":
        return observe(record, kind, record.blockTime) === "conflicting" ? "a conflicting duplicate event" : null;
      default:
        return "an unknown event kind";
    }
    if (!isUnitMint(mint)) return "a trade without a usable mint";
    if (!validTrade(record)) {
      refusedMints.add(mint);
      return "a malformed trade";
    }
    // Only an absent or explicitly unknown blockTime permits a fallback; malformed time
    // is not hidden by a valid payload timestamp.
    const at = record.blockTime ?? record.payload?.timestamp ?? null;
    if (at !== null && !isObservationTime(at)) {
      refusedMints.add(mint);
      return "a malformed trade time";
    }
    const occurrence = observe(record, kind, at);
    if (occurrence === "conflicting") {
      conflictingTrades += 1;
      refusedMints.add(mint);
      return "a conflicting duplicate event";
    }
    if (occurrence === "repeated") return null;
    const existing = byMint.get(mint);
    if (existing === undefined) {
      byMint.set(mint, { mint, trades: 1, lastTradeAt: at });
    } else {
      existing.trades += 1;
      if (at !== null && (existing.lastTradeAt === null || at > existing.lastTradeAt)) existing.lastTradeAt = at;
    }
    return null;
  };

  const capture = replayCaptureRecords(text, (record) => {
    // Nesting deeper than the call stack must cost one line, not the whole report.
    try { return read(record as StoredEvent); } catch { return "an unreadable event"; }
  }, (mark) => {
    // The event may return on another fork, with another slot. That is no contradiction. The capture is partial anyway.
    if (mark.kind === "capture-retracted") for (const { kind, id } of retractedEvents(mark.id)) seenEvents.delete(kind + " " + id);
  });
  const refusedCapture = capture.framed && capture.status !== "complete";
  if (refusedCapture) {
    for (const mint of byMint.keys()) refusedMints.add(mint);
    byMint.clear();
  }
  const rejectedMints = [...refusedMints].filter(mint => !byMint.has(mint)).sort(byCodeUnit);
  return {
    mints: [...byMint.values()],
    // A capture cut at a line break has no refused line. It still counts as one, for callers that check only this.
    malformed: refusedCapture ? Math.max(capture.refused, 1) : capture.refused,
    conflictingTrades,
    ...(rejectedMints.length > 0 ? { rejectedMints } : {}),
    ...(capture.framed || capture.status === "truncated" ? { capture } : {}),
  };
}

/** Keep only unambiguous units; duplicate rows are diagnosed rather than counted twice. */
function uniqueUnits<T extends { mint: string }>(rows: readonly T[]): { rows: T[]; duplicateRows: number } {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.mint, (counts.get(row.mint) ?? 0) + 1);
  const unique = rows.filter(row => counts.get(row.mint) === 1);
  return { rows: unique, duplicateRows: rows.length - unique.length };
}

export function joinDataset(stored: StoredMints, labels: LabelRecord[] | LabelFile): DatasetJoin {
  const records = Array.isArray(labels) ? labels : labels.records;
  const validLabels = records.filter(label => isUnitMint(label?.mint)
    && (label.verdict === "rug" || label.verdict === "survivor" || label.verdict === "unclear"));
  const units = uniqueUnits(validLabels);
  const validStored = stored.mints.filter(entry => isUnitMint(entry?.mint)
    && Number.isSafeInteger(entry.trades) && entry.trades > 0
    && (entry.lastTradeAt === null || isObservationTime(entry.lastTradeAt)));
  const storedUnits = uniqueUnits(validStored);
  const byMint = new Map(storedUnits.rows.map(entry => [entry.mint, entry]));
  // Read only for mints without a usable row, so naming a kept mint here is harmless.
  const suppliedMints = new Set([...stored.mints.map(entry => entry?.mint), ...(stored.rejectedMints ?? [])]);
  const rows: DatasetRow[] = [];
  const labelsWithoutTrades: string[] = [];
  const labelsWithRejectedTrades: string[] = [];
  const labelledMints = new Set(validLabels.map(label => label.mint));
  let unclear = 0;

  for (const label of units.rows) {
    if (label.verdict === "unclear") {
      unclear += 1;
      continue;
    }
    const observed = byMint.get(label.mint);
    if (observed === undefined) {
      (suppliedMints.has(label.mint) ? labelsWithRejectedTrades : labelsWithoutTrades).push(label.mint);
      continue;
    }
    rows.push({ mint: label.mint, label: label.verdict, trades: observed.trades, lastTradeAt: observed.lastTradeAt });
  }

  const unlabelledMints = storedUnits.rows.map(entry => entry.mint).filter(mint => !labelledMints.has(mint));
  rows.sort((a, b) => byCodeUnit(a.mint, b.mint));
  for (const mints of [labelsWithoutTrades, labelsWithRejectedTrades, unlabelledMints]) mints.sort(byCodeUnit);
  return {
    rows, labelsWithoutTrades, labelsWithRejectedTrades, unlabelledMints, unclear,
    malformedStoreLines: stored.malformed + stored.mints.length - storedUnits.rows.length,
    conflictingTrades: stored.conflictingTrades,
    rejectedLabelRows: records.length - units.rows.length + (Array.isArray(labels) ? 0 : labels.problems.length),
    labelImportDiagnostics: Array.isArray(labels) ? "not-provided" : "provided",
    ...(stored.capture === undefined ? {} : { capture: stored.capture }),
  };
}

/** The verdict when the capture is known to be unusable, not merely unproven. */
function brokenCapture(capture: CaptureReplay | undefined): CaptureReplay | undefined {
  return capture === undefined || capture.status === "complete" || capture.status === "unframed" ? undefined : capture;
}

function describeCapture(capture: CaptureReplay | undefined): string {
  if (capture === undefined || capture.status === "unframed") return "not framed, completeness unknown";
  return capture.status + ", " + (capture.reason ?? capture.records + " record(s)");
}

export function renderJoin(join: DatasetJoin, storePath: string, labelsPath: string): string {
  const NL = String.fromCharCode(10);
  const broken = brokenCapture(join.capture);
  const lines = [
    "dataset " + storePath + " + " + labelsPath,
    "",
    "  rows            " + join.rows.length + " (rug " + join.rows.filter((row) => row.label === "rug").length +
      ", survivor " + join.rows.filter((row) => row.label === "survivor").length + ")",
    "  labels w/o data " + join.labelsWithoutTrades.length,
    ...(join.labelsWithRejectedTrades.length > 0 ? ["  labels w/ rejected data " + join.labelsWithRejectedTrades.length] : []),
    "  unlabelled      " + join.unlabelledMints.length,
    "  unclear         " + join.unclear,
    "  store capture   " + describeCapture(join.capture),
    "  malformed store " + join.malformedStoreLines + " line(s)",
  ];
  lines.push("  conflicting trades " + join.conflictingTrades,
    "  rejected labels " + join.rejectedLabelRows
      + (join.labelImportDiagnostics === "not-provided" ? " (supplied rows only; upstream import count unavailable)" : ""));
  if (join.malformedStoreLines > 0 || join.rejectedLabelRows > 0 || join.labelsWithoutTrades.length > 0
    || join.labelsWithRejectedTrades.length > 0 || broken !== undefined) {
    lines.push("  partial data: rejected or unmatched evidence");
  }
  const listLabels = (reason: string, mints: readonly string[]): void => {
    if (mints.length === 0) return;
    lines.push("", "  " + reason + ":");
    for (const mint of mints.slice(0, 5)) lines.push("    " + mint);
    if (mints.length > 5) lines.push("    ... and " + (mints.length - 5) + " more");
  };
  listLabels("a label naming a mint the store never saw is not a data point; neither is a label without stored trades", join.labelsWithoutTrades);
  listLabels(broken?.framed === true
    ? "labelled mints that the store holds only in a " + broken.status + " capture"
    : "labelled mints that the store holds only in rejected rows (duplicate, malformed or conflicting)", join.labelsWithRejectedTrades);
  return lines.join(NL);
}

export interface DatasetAudit {
  /** Only schema-valid rows contribute to the counts. */
  rows: number;
  rug: number;
  survivor: number;
  /** Rows without a lastTradeAt: a feature that cannot be computed is not a feature. */
  missingTimestamps: number;
  /** What stops this file from being scored, in the order a labeller should fix them. */
  blockers: string[];
  /** The status of the store's capture. Absent when no capture was judged: completeness is then unknown. */
  capture?: CaptureStatus;
}

function isDatasetRow(value: unknown): value is DatasetRow {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return isUnitMint(row.mint) &&
    (row.label === "rug" || row.label === "survivor") &&
    typeof row.trades === "number" && Number.isSafeInteger(row.trades) && row.trades > 0 &&
    (row.lastTradeAt === null || isObservationTime(row.lastTradeAt));
}

/**
 * Is this dataset usable for scoring yet?
 *
 * The thresholds are deliberately conservative and stated: a 70/30 temporal split over 40 rows
 * leaves 12 in the test half, which is the smallest size at which a pre-registered F1 rule can
 * fail honestly rather than by luck. Smaller files are not errors - they are earlier.
 *
 * minimum must be a non-negative safe integer. Every comparison with NaN is false, so a NaN minimum would
 * drop the row-count blocker and report a short file as ready; any other value throws RangeError.
 */
export function auditDataset(input: readonly unknown[], minimum = 40): DatasetAudit {
  if (!isOrdinal(minimum)) throw new RangeError("auditDataset: minimum must be a non-negative safe integer");
  const valid = input.filter(isDatasetRow);
  const malformed = input.length - valid.length;
  const { rows, duplicateRows } = uniqueUnits(valid);
  const rug = rows.filter((row) => row.label === "rug").length;
  const survivor = rows.filter((row) => row.label === "survivor").length;
  const missingTimestamps = rows.filter((row) => row.lastTradeAt === null).length;
  const blockers: string[] = [];
  if (malformed > 0) {
    blockers.push(malformed + " malformed row(s): expected a nonempty mint, rug or survivor label, positive safe integer trades and positive finite or null lastTradeAt");
  }
  if (duplicateRows > 0) blockers.push(duplicateRows + " duplicate unit row(s): use one observation per mint");
  if (rows.length < minimum) {
    blockers.push("only " + rows.length + " of " + minimum + " rows: label " + (minimum - rows.length) + " more");
  }
  if (rug < 10) blockers.push("only " + rug + " rug rows: a precision estimate needs at least 10");
  if (survivor < 10) blockers.push("only " + survivor + " survivor rows: a recall estimate needs at least 10");
  if (missingTimestamps > 0) {
    blockers.push(missingTimestamps + " row(s) have no lastTradeAt: record timestamps in the store before scoring");
  }
  return { rows: rows.length, rug, survivor, missingTimestamps, blockers };
}

/** Readiness of a join must include rejected source rows, not just the surviving projection. */
export function auditJoinedDataset(join: DatasetJoin, minimum = 40): DatasetAudit {
  const audit = auditDataset(join.rows, minimum);
  const sourceBlockers: string[] = [];
  const broken = brokenCapture(join.capture);
  if (broken !== undefined) sourceBlockers.push("store capture " + broken.status + ": " + broken.reason);
  if (join.malformedStoreLines > 0) sourceBlockers.push(join.malformedStoreLines + " rejected store row(s)");
  if (join.rejectedLabelRows > 0) sourceBlockers.push(join.rejectedLabelRows + " rejected label row(s)");
  // TODO(frontier: F16) The protected CLI export must pass the parsed LabelFile, not discard diagnostics.
  if (join.labelImportDiagnostics === "not-provided") sourceBlockers.push("label import diagnostics unavailable");
  if (join.labelsWithoutTrades.length > 0) sourceBlockers.push(join.labelsWithoutTrades.length + " labels without observations");
  if (join.labelsWithRejectedTrades.length > 0) sourceBlockers.push(join.labelsWithRejectedTrades.length + " labels with only rejected observations");
  return {
    ...audit,
    blockers: [...sourceBlockers, ...audit.blockers],
    ...(join.capture === undefined ? {} : { capture: join.capture.status }),
  };
}

export function renderAudit(audit: DatasetAudit, path: string): string {
  const NL = String.fromCharCode(10);
  const lines = [
    "dataset audit " + path,
    "",
    "  rows       " + audit.rows,
    "  classes    rug " + audit.rug + ", survivor " + audit.survivor,
    "  timestamps " + (audit.rows - audit.missingTimestamps) + " of " + audit.rows + " present",
    "  capture    " + (audit.capture === undefined || audit.capture === "unframed" ? "completeness unknown" : audit.capture),
  ];
  if (audit.blockers.length === 0) {
    lines.push("", "  ready: nothing blocks scoring this file");
  } else {
    lines.push("", "  not ready:");
    for (const blocker of audit.blockers) lines.push("    - " + blocker);
  }
  return lines.join(NL);
}

/**
 * A range of event times, both ends included, in which a detection window may lack events. Nobody knows the event
 * times of what a lost feed would have sent. The same goes for an event without a usable time. Their arrival times
 * stand in.
 */
export interface WindowGap {
  /**
   * - `not-started`: the capture began inside the window.
   * - `missed`: the capture says that it was interrupted, lost its feed or could not keep an event. For such an
   *   event the range reaches from its arrival to its own time, but never further ahead than an event may be.
   * - `evicted`: the window held too many events and gave up the oldest.
   */
  readonly cause: "not-started" | "missed" | "evicted";
  readonly from: number;
  readonly to: number;
}

/** What was known about one token at one moment. It is frozen: a live window keeps using the same events. */
export interface DetectionWindow {
  readonly mint: string;
  /** Every event time in the window is after `from` and not after `at`. */
  readonly from: number;
  readonly at: number;
  /** Each event once, in shared replay order. Copies are merged, and null fields are left out as unknown. */
  readonly events: readonly EventEnvelope[];
  /** Known holes. Empty does not prove that a silent provider sent everything. */
  readonly gaps: readonly WindowGap[];
  /** Events of this token that are left out, because their copies contradict each other. */
  readonly conflicting: number;
  /** Whether `gaps` or `conflicting` name anything. */
  readonly partial: boolean;
}

/**
 * - `added`: a new event that a decision can use from its event time on.
 * - `unattributed`: a new event that names no token. No decision uses it unless a copy names one.
 * - `repeated`: a copy of a known event. It may have added fields.
 * - `conflicting`: a copy that contradicts the known one. No decision uses either of them.
 * - `late`: the event is too old for a later decision, or for a window that was full.
 */
export type WindowOutcome = "added" | "unattributed" | "repeated" | "conflicting" | "late";

/** The events that the next decisions can use. Memory only, bounded by time and by count. */
export interface EventWindow {
  /** The event in the form that the window holds, or why it is unusable. Changes nothing. */
  check(record: CaptureRecord, at: number): EventEnvelope | string;
  /** Takes what `check` returned. */
  add(event: EventEnvelope): WindowOutcome;
  /** Moves the clock, notes what the mark says is missing and forgets an event that it says was rolled back. */
  mark(mark: CaptureMark): void;
  /** Throws for a time before the newest mark: the window already holds later data. */
  read(mint: string, at: number): DetectionWindow;
}

interface HeldEvent {
  readonly id: string;
  /** Its event time. Contradictory copies can name two, so these are the earliest and the latest. */
  since: number;
  time: number;
  /** Null once two copies contradict each other. */
  event: EventEnvelope | null;
  readonly mints: Set<string>;
}

/** Real payloads are almost flat. The limit keeps every recursive walk far away from the end of the stack. */
const MAX_NESTING = 32;
/** Every decision lists its holes, so the list stays short. */
const MAX_GAPS = 20;

/** A frozen copy with sorted keys. So it does not matter which copy came first. */
function settled(value: unknown, depth = MAX_NESTING): unknown {
  if (typeof value !== "object" || value === null) return value;
  if (depth === 0) throw new RangeError("nested too deeply");
  if (Array.isArray(value)) return Object.freeze(value.map((item) => settled(item, depth - 1)));
  const fields = Object.entries(value).sort(([a], [b]) => byCodeUnit(a, b));
  return Object.freeze(Object.fromEntries(fields.map(([name, item]) => [name, settled(item, depth - 1)])));
}

/**
 * The window that a live detector and its replay share. Both feed it the same lines in the same order, so both
 * read the same events. Within a decision the order of arrival does not matter: events are merged and sorted.
 *
 * An event that `check` accepts is also valid for `readStoredMints`.
 */
export function createEventWindow(policy: { readonly at: number; readonly windowSeconds: number; readonly maxEvents: number }): EventWindow {
  const { at: startedAt, windowSeconds, maxEvents } = policy;
  const byId = new Map<string, HeldEvent>();
  const byMint = new Map<string, Set<HeldEvent>>();
  /** Every held event, oldest first, from `first` on. Released ones leave in blocks: one at a time would move the whole list. */
  const order: HeldEvent[] = [];
  let first = 0;
  const gaps: { from: number; to: number }[] = [];
  let clock = startedAt;
  let lostAt: number | null = null;
  /** The newest event given up for space. Nothing up to it may come back. */
  let evicted: { readonly time: number; readonly id: string } | null = null;

  const compare = (a: { time: number; id: string }, b: { time: number; id: string }): number =>
    a.time - b.time || byCodeUnit(a.id, b.id);
  /** Where an event is, or belongs, in `order`. */
  const place = (event: { time: number; id: string }): number => {
    let low = first;
    let high = order.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (compare(order[middle]!, event) < 0) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  const attribute = (held: HeldEvent, mint: string | undefined): void => {
    if (mint === undefined) return;
    held.mints.add(mint);
    const known = byMint.get(mint);
    if (known === undefined) byMint.set(mint, new Set([held]));
    else known.add(held);
  };
  /** The caller also takes the event out of `order`. */
  const forget = (held: HeldEvent): void => {
    byId.delete(held.id);
    for (const mint of held.mints) {
      const known = byMint.get(mint)!;
      known.delete(held);
      if (known.size === 0) byMint.delete(mint);
    }
  };
  /** Forget the oldest `count` events. */
  const release = (count: number): void => {
    for (let left = count; left > 0; left -= 1, first += 1) forget(order[first]!);
    if (first * 2 >= order.length) {
      order.splice(0, first);
      first = 0;
    }
  };
  /** Notes a hole. Every hole starts at or before the clock, so the list stays in order and without overlaps. */
  const missed = (from: number, to: number): void => {
    let start = from;
    let end = to;
    while (gaps.length > 0 && gaps.at(-1)!.to >= start) {
      const known = gaps.pop()!;
      start = Math.min(start, known.from);
      end = Math.max(end, known.to);
    }
    gaps.push({ from: start, to: end });
    // Too many holes to list: the two oldest become one that covers both.
    if (gaps.length > MAX_GAPS) gaps.splice(0, 2, { from: gaps[0]!.from, to: gaps[1]!.to });
  };

  return {
    check(record, at) {
      const event = record as unknown as EventEnvelope;
      if (!isUnitMint(event.signature)) return "an event without a usable signature";
      const [error] = validateEvent(event);
      if (error !== undefined) return "an invalid event: " + error.code;
      if (event.mint != null && !isUnitMint(event.mint)) return "an event without a usable mint";
      if (event.kind === "trade" && !validTrade(event)) return "a malformed trade";
      // Without this limit, a few far-future events would fill the window for good.
      if (!isObservationTime(event.blockTime) || event.blockTime > at + windowSeconds) return "an event time too far ahead of its arrival";
      try {
        return settled({ ...knownFields(record), kind: event.kind, id: canonicalEventId(event) }) as EventEnvelope;
      } catch {
        return "an event nested too deeply";
      }
    },

    add(event) {
      const { id, blockTime: time, mint } = event;
      if (time <= clock - windowSeconds || (evicted !== null && compare({ time, id }, evicted) <= 0)) return "late";
      const held = byId.get(id);
      if (held === undefined) {
        const added: HeldEvent = { id, since: time, time, event, mints: new Set() };
        byId.set(id, added);
        attribute(added, mint);
        order.splice(place(added), 0, added);
        const outcome = mint === undefined ? "unattributed" : "added";
        if (order.length - first <= maxEvents) return outcome;
        const { time: oldest, id: oldestId } = order[first]!;
        evicted = { time: oldest, id: oldestId };
        release(1);
        return oldestId === id ? "late" : outcome;
      }
      if (held.event !== null) {
        const merged = mergeReplayOccurrence(held.event, event);
        if (merged.conflictFields.length === 0) {
          held.event = settled(merged.event) as EventEnvelope;
          attribute(held, mint);
          return "repeated";
        }
      }
      // Which copy is right is unknown, so the choice must not depend on which one came first.
      held.event = null;
      held.since = Math.min(held.since, time);
      attribute(held, mint);
      if (time > held.time) {
        order.splice(place(held), 1);
        held.time = time;
        order.splice(place(held), 0, held);
      }
      return "conflicting";
    },

    mark(mark) {
      const { at } = mark;
      if (mark.kind === "capture-lost") lostAt ??= at;
      else if (mark.kind === "capture-dropped") {
        const time = mark.blockTime ?? at;
        // Without this limit, a single absurd time would keep all later decisions partial.
        missed(Math.min(at, time), Math.min(Math.max(at, time), at + windowSeconds));
      } else if (mark.kind === "capture-resume") {
        missed(lostAt ?? clock, at);
        lostAt = null;
      } else if (mark.kind === "capture-retracted") {
        // This is no hole: the event is known to be gone. If it returns, `add` takes it as a new one.
        for (const { id } of retractedEvents(mark.id)) {
          const held = byId.get(id);
          if (held === undefined) continue;
          order.splice(place(held), 1);
          forget(held);
        }
      }
      clock = at;
      const start = clock - windowSeconds;
      let expired = 0;
      while (first + expired < order.length && order[first + expired]!.time <= start) expired += 1;
      if (expired > 0) release(expired);
      while (gaps.length > 0 && gaps[0]!.to <= start) gaps.shift();
    },

    read(mint, at) {
      if (!isUnitMint(mint)) throw new TypeError("detection window: a decision needs a usable mint");
      if (!isObservationTime(at) || at < clock) throw new RangeError("detection window: a decision cannot be older than the data it would use");
      const from = at - windowSeconds;
      const events: EventEnvelope[] = [];
      let conflicting = 0;
      for (const { since, time, event } of byMint.get(mint) ?? []) {
        if (time <= from || since > at) continue;
        if (event === null) conflicting += 1;
        else events.push(event);
      }
      const holes: WindowGap[] = [];
      const hole = (cause: WindowGap["cause"], since: number, to: number): void => {
        if (to > from) holes.push(Object.freeze({ cause, from: Math.max(since, from), to: Math.min(to, at) }));
      };
      hole("not-started", from, startedAt);
      for (const gap of gaps) hole("missed", gap.from, gap.to);
      if (lostAt !== null) hole("missed", lostAt, at);
      if (evicted !== null) hole("evicted", from, evicted.time);
      return Object.freeze({
        mint, from, at, events: Object.freeze(events.sort(compareEvents)), gaps: Object.freeze(holes), conflicting,
        partial: holes.length > 0 || conflicting > 0,
      });
    },
  };
}
