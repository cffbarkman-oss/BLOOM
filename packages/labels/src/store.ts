/**
 * A file-backed label store.
 *
 * @bark/labels validates and resolves labels but persists nothing, which made item 13 a
 * half-feature: every label lived only as long as the process. This is the smallest store that
 * fixes that, following the same pattern as the event store - JSONL, append-only, torn lines
 * tolerated - because a second storage idiom in one repository is a second thing to get wrong.
 *
 * Validation happens on write and on read: imported labels must also carry provenance.
 */

import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { createLogger, observabilityMetrics, type Logger, type ObservabilityMetrics } from "@bark/telemetry";
import {
  gateCreatorLabel,
  isNetworkBoundCreatorLabel,
  type CreatorEvidenceReading,
  type CreatorLabelTrust,
  type CreatorSubject,
} from "./gate-creator-label-trust.js";
import { resolve, validateLabel, type LabelCoverage, type LabelError, type LabelRecord, type Resolution } from "./labels.js";

export interface AddResult {
  added: number;
  duplicates: number;
  rejected: LabelError[];
}

export interface LabelStoreTelemetry {
  logger?: Logger;
  metrics?: ObservabilityMetrics;
}

type StoreOperation = "load" | "recover" | "append";
type StoreEvent = "write-failed" | "read-failed" | "poisoned" | "recovered";

/**
 * Identity of a label record: the same claim observed twice is one label.
 *
 * In a creator label bound to a network, the token belongs to the claim. An imported row that copies
 * the other four fields but points elsewhere is then another claim. It cannot take the place of the
 * genuine label and have that one refused as `conflicting-claim`.
 */
function keyOf(record: LabelRecord): string {
  const claim: unknown[] = [record.address, record.label, record.source, record.observedAt];
  if (isNetworkBoundCreatorLabel(record)) claim.push(record.evidence);
  return JSON.stringify(claim);
}

function sameClaim(a: LabelRecord, b: LabelRecord): boolean {
  return a.kind === b.kind && a.confidence === b.confidence && a.evidence === b.evidence;
}

const KINDS: ReadonlySet<unknown> = new Set<LabelRecord["kind"]>([
  "exchange", "creator", "fund", "bot", "team", "personal", "contract", "behavior",
]);

/** Check the current unversioned row format before passing untrusted data to validateLabel. */
function isLabelRecord(value: unknown): value is LabelRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return !Object.hasOwn(row, "version") && !Object.hasOwn(row, "schemaVersion") &&
    typeof row.address === "string" &&
    typeof row.label === "string" &&
    KINDS.has(row.kind) &&
    typeof row.source === "string" &&
    typeof row.confidence === "number" &&
    typeof row.observedAt === "number" && Number.isFinite(row.observedAt) &&
    (row.evidence === undefined || typeof row.evidence === "string");
}

/**
 * Several handles may use the same file in one process. Each synchronous add refreshes,
 * deduplicates and appends before another handle can enter; queries refresh too.
 * Concurrent writes from other processes are not supported.
 */
export class FileLabelStore {
  private readonly path: string;
  private records: LabelRecord[];
  private keys: Map<string, LabelRecord>;
  private duplicateRows = 0;
  private problems: string[] = [];
  private writeUncertain = false;
  private readonly logger: Logger;
  private readonly metrics: ObservabilityMetrics;
  private readonly failedWrites = new Set<StoreOperation>();
  private observedRejectedRows = 0;
  private observedUnterminatedTail = false;

  constructor(path: string, telemetry: LabelStoreTelemetry = {}) {
    this.path = path;
    this.logger = telemetry.logger ?? createLogger("label-store");
    this.metrics = telemetry.metrics ?? observabilityMetrics;
    this.records = [];
    this.keys = new Map();
    this.refresh();
  }

  /** No paths, addresses, label text, evidence or original exceptions enter diagnostics. */
  private observe(event: StoreEvent, operation: StoreOperation, counts: Record<string, number> = {}): void {
    try { void Promise.resolve(this.metrics.store("label", event)).catch(() => {}); } catch {}
    try {
      void Promise.resolve(this.logger.log(
        event === "recovered" ? "info" : event === "poisoned" ? "warn" : "error",
        "store." + event.replace("-", "_"), { store: "label", operation, ...counts },
      )).catch(() => {});
    } catch {}
  }

  private observeProblems(operation: StoreOperation, unterminated: boolean): void {
    if ((this.problems.length > 0 && this.problems.length !== this.observedRejectedRows) ||
        (unterminated && !this.observedUnterminatedTail)) {
      this.observe("poisoned", operation, { rejectedRows: this.problems.length });
    }
    this.observedRejectedRows = this.problems.length;
    this.observedUnterminatedTail = unterminated;
  }

  private attemptWrite(operation: StoreOperation, write: () => void | boolean, reconciling = false): void {
    try {
      if (write() === true) reconciling = true;
    } catch (error) {
      this.failedWrites.add(operation);
      this.observe("write-failed", operation);
      if (this.writeUncertain) this.observe("poisoned", operation);
      throw error;
    }
    const wasFailed = this.failedWrites.delete(operation);
    if (operation === "recover" && reconciling) this.failedWrites.delete("append");
    if (wasFailed || reconciling) this.observe("recovered", operation);
  }

  /** Health is local persistence/readability, never a claim that a wallet is unlabelled. */
  healthState(): "ok" | "degraded" | "unknown" {
    try {
      this.refresh();
      return this.problems.length > 0 || this.writeUncertain || this.observedUnterminatedTail || this.failedWrites.size > 0
        ? "degraded" : "ok";
    } catch {
      return "degraded";
    }
  }

  private load(content: string): void {
    // Replace the in-memory view on every rescan, including the diagnostics.
    this.records = [];
    this.keys = new Map();
    this.problems = [];
    this.duplicateRows = 0;
    for (const [index, line] of content.split("\n").entries()) {
      if (line.trim().length === 0) continue;
      let record: unknown;
      try {
        record = JSON.parse(line);
      } catch {
        this.problems.push("line " + (index + 1) + ": not JSON");
        continue; // a torn final line is a crash artifact, not a reason to refuse the store
      }
      if (!isLabelRecord(record)) {
        this.problems.push("line " + (index + 1) + ": invalid or unsupported label schema");
        continue;
      }
      // Like add without a clock, validate structural provenance independently of wall time.
      const errors = validateLabel(record);
      if (errors.length > 0) {
        this.problems.push("line " + (index + 1) + ": " + errors.map((error) => error.code).join(", "));
        continue;
      }
      const key = keyOf(record);
      const prior = this.keys.get(key);
      if (prior !== undefined) {
        if (sameClaim(prior, record)) this.duplicateRows += 1;
        else this.problems.push("line " + (index + 1) + ": conflicting-claim");
        continue;
      }
      this.records.push(record);
      this.keys.set(key, record);
    }
  }

  private readContent(): string {
    try {
      return readFileSync(this.path, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return "";
    }
  }

  private refresh(): void {
    // A failed append must not advance this handle's acknowledged view before recovery.
    if (!this.writeUncertain) {
      try {
        const content = this.readContent();
        this.load(content);
        this.observeProblems("load", content.length > 0 && !content.endsWith("\n"));
      } catch (error) {
        this.observe("read-failed", "load");
        throw error;
      }
    }
  }

  /** Refresh across handles and recover both reopened tails and uncertain writes. */
  private recoverWrite(): boolean {
    const content = this.readContent();
    // Isolate any incomplete final record before writing more JSONL. Keep recovery pending
    // if this itself fails. Like normal appends, recovery is synchronous.
    const unterminated = content.length > 0 && !content.endsWith("\n");
    if (unterminated) {
      appendFileSync(this.path, "\n", "utf8");
    }
    this.load(content);
    this.writeUncertain = false;
    this.observeProblems("recover", unterminated);
    this.observedUnterminatedTail = false;
    return unterminated;
  }

  /** Validates and appends; rejects rather than storing an unsourced claim. */
  add(incoming: LabelRecord[], now?: number): AddResult {
    const reconciling = this.writeUncertain || this.observedUnterminatedTail;
    this.writeUncertain = true;
    this.attemptWrite("recover", () => this.recoverWrite(), reconciling);
    const accepted: LabelRecord[] = [];
    const staged = new Map<string, LabelRecord>();
    const rejected: LabelError[] = [];
    let duplicates = 0;

    for (const record of incoming) {
      if (!isLabelRecord(record)) {
        rejected.push({ code: "invalid-schema", message: "invalid or unsupported label schema" });
        continue;
      }
      const errors = validateLabel(record, now);
      if (errors.length > 0) {
        rejected.push(...errors);
        continue;
      }
      const key = keyOf(record);
      const prior = this.keys.get(key) ?? staged.get(key);
      if (prior !== undefined) {
        if (sameClaim(prior, record)) duplicates += 1;
        else rejected.push({ code: "conflicting-claim", message: "claim differs from the first accepted observation" });
        continue;
      }
      // All public label fields are primitives; retain a snapshot, not the caller's object.
      const snapshot = { ...record };
      staged.set(key, snapshot);
      accepted.push(snapshot);
    }

    if (accepted.length > 0) {
      this.attemptWrite("append", () => {
        mkdirSync(dirname(this.path), { recursive: true });
        const content = accepted.map((record) => JSON.stringify(record) + "\n").join("");
        this.writeUncertain = true;
        appendFileSync(this.path, content, "utf8");
        this.writeUncertain = false;
      });
      for (const [key, record] of staged) this.keys.set(key, record);
      this.records.push(...accepted);
    }
    return { added: accepted.length, duplicates, rejected };
  }

  all(): LabelRecord[] {
    this.refresh();
    return this.records.map((record) => ({ ...record }));
  }

  /** Line-numbered reasons for rejecting rows during the most recent load or recovery. */
  loadProblems(): string[] {
    this.refresh();
    return [...this.problems];
  }

  size(): number {
    this.refresh();
    return this.records.length;
  }

  private coverage(): LabelCoverage {
    return {
      status: this.problems.length > 0 || this.writeUncertain ? "partial" : "no-rejections",
      acceptedRows: this.records.length,
      rejectedRows: this.problems.length,
      duplicateRows: this.duplicateRows,
    };
  }

  /**
   * Who created `subject`, for a reader that shows a creator identity. The rules and the errors are
   * those of `gateCreatorLabel`, applied to every stored label; `coverage` is that of `resolveFor`.
   *
   * No stored row can make itself verified: that takes `evidence`, which never comes from this file.
   * The query writes nothing. Labels behind a revoked, expired or conflicting answer remain in
   * the stored history. A file that cannot be read throws.
   */
  resolveCreator(
    subject: CreatorSubject,
    evidence: CreatorEvidenceReading,
    now: number,
    ttlSeconds?: number,
  ): CreatorLabelTrust & { readonly coverage: Readonly<LabelCoverage> } {
    this.refresh();
    const trust = gateCreatorLabel(this.records, subject, evidence, now, ttlSeconds);
    return Object.freeze({ ...trust, coverage: Object.freeze(this.coverage()) });
  }

  /**
   * Resolves one address with the same rules as the in-memory API, exposing import coverage.
   * `best` is a claim, not a verified identity; `resolveCreator` answers who created a token.
   */
  resolveFor(address: string, now: number, ttlSeconds?: number): Resolution {
    return { ...resolve(this.all(), address, now, ttlSeconds), coverage: this.coverage() };
  }
}
