/** Private simulated records export and reporting. Never a live accounting or settlement input. */
import type { PaperLedgerSnapshot, PaperReceipt } from "./ledger.js";
import { paperPerformance, type PaperPerformanceInput, type PaperPnlReader } from "./performance.js";
import type { PaperRecords } from "./records.js";
import {
  PAPER_QUOTE_ASSET, type PaperAccount, type PaperAccountId, type PaperPerformance, type PaperResult,
} from "./types.js";
import { checkAccount } from "./validation.js";

const simulator = "reference-naive" as const;
const notice = "PAPER — simulated; no real funds, no cash value" as const;
export type PaperExportFormat = "json" | "csv";

export interface PaperRecordExport extends PaperResult {
  readonly simulator: typeof simulator;
  readonly accountId: PaperAccountId;
  readonly format: PaperExportFormat;
  readonly content: string;
}

function retirement(snapshot: PaperLedgerSnapshot) {
  if (snapshot.status === "active") return null;
  const reset = snapshot.receipts.at(-1);
  if (reset?.kind !== "reset") throw new Error("Missing paper reset receipt");
  return { retiredAtMs: reset.atMs, nextAccountId: reset.nextAccountId };
}

/** Creator identity is a private host binding, not an export field. Apply the
 * same projection to the account nested inside a founding allocation. */
function exportAccount(account: PaperAccount): Omit<PaperAccount, "creatorId"> {
  return {
    mode: account.mode, disclosure: account.disclosure, id: account.id,
    openedAtMs: account.openedAtMs, resetFrom: account.resetFrom, quoteAsset: account.quoteAsset,
  };
}

function exportReceipt(receipt: PaperReceipt) {
  const base = {
    mode: receipt.mode, disclosure: receipt.disclosure, id: receipt.id,
    accountId: receipt.accountId, atMs: receipt.atMs,
  };
  switch (receipt.kind) {
    case "founding-allocation":
      return { ...base, kind: receipt.kind, account: exportAccount(receipt.account), quoteUnits: receipt.quoteUnits };
    case "order-recorded": return { ...base, kind: receipt.kind, order: receipt.order };
    case "fill-recorded": return { ...base, kind: receipt.kind, fill: receipt.fill };
    case "reset": return { ...base, kind: receipt.kind, nextAccountId: receipt.nextAccountId };
  }
}

function exportSnapshot(snapshot: PaperLedgerSnapshot) {
  return {
    mode: snapshot.mode, disclosure: snapshot.disclosure, account: exportAccount(snapshot.account),
    status: snapshot.status, balance: snapshot.balance, orders: snapshot.orders, fills: snapshot.fills,
    receipts: snapshot.receipts.map(exportReceipt),
  };
}

/** Quote according to RFC 4180. Text values are JSON string literals, so an
 * arbitrary identifier is reversible and never starts a spreadsheet formula.
 * All bigint values remain exact decimal strings, not numeric conversions. */
function csvCell(value: string): string {
  return '"' + value.replaceAll('"', '""') + '"';
}

/** Lossless long-form CSV over the JSON document. Paths are JSON Pointers;
 * container rows preserve even empty objects/arrays, scalar types distinguish
 * decimal bigint strings from ordinary text. Import value as TEXT to prevent
 * spreadsheet applications silently rounding long decimal strings. */
function exportCsv(document: object): string {
  const rows: string[] = ["path,type,value"];
  function row(path: string, type: string, value = "") {
    rows.push([path, type, value].map(csvCell).join(","));
  }
  function visit(path: string, value: unknown): void {
    if (value === null) return row(path, "null");
    if (Array.isArray(value)) {
      row(path, "array");
      value.forEach((item, index) => visit(path + "/" + index, item));
      return;
    }
    switch (typeof value) {
      case "object":
        row(path, "object");
        for (const [key, item] of Object.entries(value)) {
          visit(path + "/" + key.replaceAll("~", "~0").replaceAll("/", "~1"), item);
        }
        return;
      case "bigint": return row(path, "bigint", value.toString(10));
      case "string": return row(path, "string", JSON.stringify(value));
      case "number":
      case "boolean": return row(path, typeof value, String(value));
      default: throw new TypeError("Unsupported paper export value");
    }
  }
  visit("", document);
  return rows.join("\r\n") + "\r\n";
}

/** Export the account's own local records, not a public feed. For a retired
 * account use its immutable archived snapshot and terminal history. No
 * inferred market data or mark-to-market values are exported. */
export function exportPaperRecords(
  records: PaperRecords, accountId: PaperAccountId, format: PaperExportFormat,
): PaperRecordExport {
  if (format !== "json" && format !== "csv") throw new TypeError("Unsupported paper export format");
  const archive = records.archive(accountId);
  const snapshot = archive?.snapshot ?? records.snapshot(accountId);
  if (snapshot.status === "retired" && archive === undefined) throw new Error("Missing paper archive");
  const result = { mode: "paper" as const, simulator, disclosure: snapshot.disclosure, accountId };
  const document = {
    schemaVersion: 1, notice, ...result,
    archive: retirement(snapshot), snapshot: exportSnapshot(snapshot), records: archive?.records ?? records.allRecords(accountId),
  };
  const content = format === "json"
    ? JSON.stringify(document, (_key, value: unknown) => typeof value === "bigint" ? value.toString(10) : value)
    : exportCsv(document);
  return { ...result, format, content };
}

/** Equity, external flows and marks remain trusted, separately supplied paper
 * observations; fill history is sourced only from this local record store. */
export type PaperRecordsPerformanceInput = Omit<PaperPerformanceInput,
  "mode" | "disclosure" | "accountId" | "quoteAsset" | "fillHistory">;
export type PaperRecordsPerformance = PaperPerformance & { readonly simulator: typeof simulator };

export function paperRecordsPerformance(
  records: PaperRecords, accountId: PaperAccountId, input: PaperRecordsPerformanceInput, pnl: PaperPnlReader,
): PaperRecordsPerformance {
  // A foreign context or caller-supplied history must not be relabelled paper
  // or silently replaced by the recorded facts through object spreading.
  if (input === null || typeof input !== "object" ||
      ["mode", "simulator", "disclosure", "accountId", "quoteAsset", "fillHistory"].some(key => key in input)) {
    throw new TypeError("Unexpected paper report context or fill history");
  }
  const snapshot = records.snapshot(accountId);
  const retired = retirement(snapshot);
  if (retired !== null && input.endsAtMs > retired.retiredAtMs) {
    throw new TypeError("Paper reporting window extends beyond retirement");
  }
  const report = paperPerformance(snapshot.account, {
    mode: "paper", disclosure: snapshot.disclosure, accountId, quoteAsset: PAPER_QUOTE_ASSET,
    startsAtMs: input.startsAtMs, endsAtMs: input.endsAtMs,
    fillHistory: { status: "observed", value: snapshot.fills.filter(fill => fill.filledAtMs <= input.endsAtMs) },
    marks: input.marks, startingEquity: input.startingEquity, endingEquity: input.endingEquity,
    externalFlows: input.externalFlows,
  }, pnl);
  return { ...report, simulator };
}

export interface PaperCompetitionResult extends PaperResult {
  readonly simulator: typeof simulator;
  readonly accountId: PaperAccountId;
  readonly status: "unavailable";
  readonly reason: "owner-decision";
}

/** No rows, scoring, standings, contests, qualification, prizes or rewards. */
export interface PaperCompetitionPort {
  describe(account: PaperAccount): PaperCompetitionResult;
}

/** TODO(frontier: F14) F14-18: public paper competitions and leaderboards
 * require an explicit policy decision and review; Q12 is not that approval. */
export class UnavailablePaperCompetitions implements PaperCompetitionPort {
  describe(account: PaperAccount): PaperCompetitionResult {
    return {
      mode: "paper", simulator, disclosure: checkAccount(account),
      accountId: account.id, status: "unavailable", reason: "owner-decision",
    };
  }
}
