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
import { resolve, validateLabel, type LabelError, type LabelRecord, type Resolution } from "./labels.js";

export interface AddResult {
  added: number;
  duplicates: number;
  rejected: LabelError[];
}

/** Identity of a label record: the same claim observed twice is one label. */
function keyOf(record: LabelRecord): string {
  return [record.address, record.label, record.source, record.observedAt].join("|");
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
  private keys: Set<string>;
  private problems: string[] = [];
  private writeUncertain = false;

  constructor(path: string) {
    this.path = path;
    this.records = [];
    this.keys = new Set();
    this.refresh();
  }

  private load(content: string): void {
    // Replace the in-memory view on every rescan, including the diagnostics.
    this.records = [];
    this.keys = new Set();
    this.problems = [];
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
      if (this.keys.has(key)) continue;
      this.records.push(record);
      this.keys.add(key);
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
    if (!this.writeUncertain) this.load(this.readContent());
  }

  /** Refresh across handles and recover both reopened tails and uncertain writes. */
  private recoverWrite(): void {
    const content = this.readContent();
    // Isolate any incomplete final record before writing more JSONL. Keep recovery pending
    // if this itself fails. Like normal appends, recovery is synchronous.
    if (content.length > 0 && !content.endsWith("\n")) {
      appendFileSync(this.path, "\n", "utf8");
    }
    this.load(content);
    this.writeUncertain = false;
  }

  /** Validates and appends; rejects rather than storing an unsourced claim. */
  add(incoming: LabelRecord[], now?: number): AddResult {
    this.writeUncertain = true;
    this.recoverWrite();
    const accepted: LabelRecord[] = [];
    const staged = new Set<string>();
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
      if (this.keys.has(key) || staged.has(key)) {
        duplicates += 1;
        continue;
      }
      staged.add(key);
      // All public label fields are primitives; retain a snapshot, not the caller's object.
      accepted.push({ ...record });
    }

    if (accepted.length > 0) {
      mkdirSync(dirname(this.path), { recursive: true });
      const content = accepted.map((record) => JSON.stringify(record) + "\n").join("");
      this.writeUncertain = true;
      appendFileSync(this.path, content, "utf8");
      this.writeUncertain = false;
      for (const key of staged) this.keys.add(key);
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

  /** Resolves one address with the same rules as the in-memory API. */
  resolveFor(address: string, now: number, ttlSeconds?: number): Resolution {
    return resolve(this.all(), address, now, ttlSeconds);
  }
}
