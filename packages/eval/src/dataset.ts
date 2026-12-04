import { canonicalEventId, type EventEnvelope } from "@bark/stream";
import type { LabelRecord } from "./labelling.js";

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

export interface DatasetJoin {
  rows: DatasetRow[];
  /** Labels whose mint has no stored trades: a verdict without trade observations. */
  labelsWithoutTrades: string[];
  /** Mints with stored trades but no label: the labelling backlog, in mint order. */
  unlabelledMints: string[];
  /** Labels marked unclear, excluded because a benchmark cannot score a shrug. */
  unclear: number;
  /** Unparseable lines, unknown event kinds, and trades without a mint. */
  malformedStoreLines: number;
}

/** Group a store's JSONL into per-mint trade counts. */
export function readStoredMints(text: string): { mints: StoredMint[]; malformed: number } {
  const byMint = new Map<string, StoredMint>();
  const seenTradeIds = new Set<string>();
  let malformed = 0;
  for (const line of text.split(String.fromCharCode(10))) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    try {
      const record = JSON.parse(trimmed) as Partial<EventEnvelope<{ timestamp?: unknown } | null>>;
      switch (record.kind) {
        case "trade": break;
        case "launch":
        case "graduation":
        case "liquidity":
        case "settlement":
        case "fee-claim":
          continue;
        default:
          malformed += 1;
          continue;
      }
      const mint = typeof record.mint === "string" ? record.mint : null;
      if (mint === null) {
        malformed += 1;
        continue;
      }
      // Replay the first occurrence, including legacy IDs that identify the same trade.
      // Lightweight trade records without an ID cannot be safely deduplicated.
      if (typeof record.id === "string" && record.id.length > 0) {
        const id = canonicalEventId({ ...record, id: record.id });
        if (seenTradeIds.has(id)) continue;
        seenTradeIds.add(id);
      }
      // the envelope carries the block time; payload.timestamp is only a fallback for other writers
      const timestamp = typeof record.blockTime === "number" ? record.blockTime : record.payload?.timestamp;
      const at = typeof timestamp === "number" && Number.isFinite(timestamp) ? timestamp : null;
      const existing = byMint.get(mint);
      if (existing === undefined) {
        byMint.set(mint, { mint, trades: 1, lastTradeAt: at });
      } else {
        existing.trades += 1;
        if (at !== null && (existing.lastTradeAt === null || at > existing.lastTradeAt)) existing.lastTradeAt = at;
      }
    } catch {
      malformed += 1;
    }
  }
  return { mints: [...byMint.values()], malformed };
}

export function joinDataset(stored: { mints: StoredMint[]; malformed: number }, labels: LabelRecord[]): DatasetJoin {
  const byMint = new Map(stored.mints.map((entry) => [entry.mint, entry]));
  const rows: DatasetRow[] = [];
  const labelsWithoutTrades: string[] = [];
  const labelledMints = new Set<string>();
  let unclear = 0;

  for (const label of labels) {
    if (label.verdict === "unclear") {
      unclear += 1;
      continue;
    }
    const observed = byMint.get(label.mint);
    if (observed === undefined || observed.trades === 0) {
      labelsWithoutTrades.push(label.mint);
      continue;
    }
    labelledMints.add(label.mint);
    rows.push({ mint: label.mint, label: label.verdict, trades: observed.trades, lastTradeAt: observed.lastTradeAt });
  }

  const unlabelledMints = stored.mints.map((entry) => entry.mint).filter((mint) => !labelledMints.has(mint)).sort();
  rows.sort((a, b) => a.mint.localeCompare(b.mint));
  return { rows, labelsWithoutTrades, unlabelledMints, unclear, malformedStoreLines: stored.malformed };
}

export function renderJoin(join: DatasetJoin, storePath: string, labelsPath: string): string {
  const NL = String.fromCharCode(10);
  const lines = [
    "dataset " + storePath + " + " + labelsPath,
    "",
    "  rows            " + join.rows.length + " (rug " + join.rows.filter((row) => row.label === "rug").length +
      ", survivor " + join.rows.filter((row) => row.label === "survivor").length + ")",
    "  labels w/o data " + join.labelsWithoutTrades.length,
    "  unlabelled      " + join.unlabelledMints.length,
    "  unclear         " + join.unclear,
    "  malformed store " + join.malformedStoreLines + " line(s)",
  ];
  if (join.labelsWithoutTrades.length > 0) {
    lines.push("", "  a label naming a mint the store never saw is not a data point; neither is a label without stored trades:");
    for (const mint of join.labelsWithoutTrades.slice(0, 5)) lines.push("    " + mint);
    if (join.labelsWithoutTrades.length > 5) lines.push("    ... and " + (join.labelsWithoutTrades.length - 5) + " more");
  }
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
}

function isDatasetRow(value: unknown): value is DatasetRow {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return typeof row.mint === "string" && row.mint.trim().length > 0 &&
    (row.label === "rug" || row.label === "survivor") &&
    typeof row.trades === "number" && Number.isSafeInteger(row.trades) && row.trades > 0 &&
    (row.lastTradeAt === null || (typeof row.lastTradeAt === "number" && Number.isFinite(row.lastTradeAt)));
}

/**
 * Is this dataset usable for scoring yet?
 *
 * The thresholds are deliberately conservative and stated: a 70/30 temporal split over 40 rows
 * leaves 12 in the test half, which is the smallest size at which a pre-registered F1 rule can
 * fail honestly rather than by luck. Smaller files are not errors - they are earlier.
 */
export function auditDataset(input: readonly unknown[], minimum = 40): DatasetAudit {
  const rows = input.filter(isDatasetRow);
  const malformed = input.length - rows.length;
  const rug = rows.filter((row) => row.label === "rug").length;
  const survivor = rows.filter((row) => row.label === "survivor").length;
  const missingTimestamps = rows.filter((row) => row.lastTradeAt === null).length;
  const blockers: string[] = [];
  if (malformed > 0) {
    blockers.push(malformed + " malformed row(s): expected a nonempty mint, rug or survivor label, positive safe integer trades and finite or null lastTradeAt");
  }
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

export function renderAudit(audit: DatasetAudit, path: string): string {
  const NL = String.fromCharCode(10);
  const lines = [
    "dataset audit " + path,
    "",
    "  rows       " + audit.rows,
    "  classes    rug " + audit.rug + ", survivor " + audit.survivor,
    "  timestamps " + (audit.rows - audit.missingTimestamps) + " of " + audit.rows + " present",
  ];
  if (audit.blockers.length === 0) {
    lines.push("", "  ready: nothing blocks scoring this file");
  } else {
    lines.push("", "  not ready:");
    for (const blocker of audit.blockers) lines.push("    - " + blocker);
  }
  return lines.join(NL);
}

