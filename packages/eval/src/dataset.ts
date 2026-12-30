import { canonicalEventId, eventId, mergeReplayOccurrence, type EventEnvelope, type EventKind, type EventSource } from "@bark/stream";
import { replayCaptureRecords, type CaptureReplay, type CaptureStatus } from "./replay-capture-records.js";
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
  return capture?.status === "truncated" || capture?.status === "corrupt" ? capture : undefined;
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

