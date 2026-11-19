/**
 * A file-backed label store.
 *
 * @bark/labels validates and resolves labels but persists nothing, which made item 13 a
 * half-feature: every label lived only as long as the process. This is the smallest store that
 * fixes that, following the same pattern as the event store - JSONL, append-only, torn lines
 * tolerated - because a second storage idiom in one repository is a second thing to get wrong.
 *
 * Validation happens on write, not on read: a label without a source must never reach the file.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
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

export class FileLabelStore {
  private readonly path: string;
  private records: LabelRecord[];
  private keys: Set<string>;

  constructor(path: string) {
    this.path = path;
    this.records = [];
    this.keys = new Set();
    if (existsSync(path)) this.load();
  }

  private load(): void {
    const content = readFileSync(this.path, "utf8");
    for (const line of content.split("\n")) {
      if (line.trim().length === 0) continue;
      let record: LabelRecord;
      try {
        record = JSON.parse(line) as LabelRecord;
      } catch {
        continue; // a torn final line is a crash artifact, not a reason to refuse the store
      }
      this.records.push(record);
      this.keys.add(keyOf(record));
    }
  }

  /** Validates and appends; rejects rather than storing an unsourced claim. */
  add(incoming: LabelRecord[], now?: number): AddResult {
    const accepted: LabelRecord[] = [];
    const rejected: LabelError[] = [];
    let duplicates = 0;

    for (const record of incoming) {
      const errors = validateLabel(record, now);
      if (errors.length > 0) {
        rejected.push(...errors);
        continue;
      }
      const key = keyOf(record);
      if (this.keys.has(key)) {
        duplicates += 1;
        continue;
      }
      this.keys.add(key);
      accepted.push(record);
    }

    if (accepted.length > 0) {
      mkdirSync(dirname(this.path), { recursive: true });
      appendFileSync(this.path, accepted.map((record) => JSON.stringify(record) + "\n").join(""), "utf8");
      this.records.push(...accepted);
    }
    return { added: accepted.length, duplicates, rejected };
  }

  all(): LabelRecord[] {
    return [...this.records];
  }

  size(): number {
    return this.records.length;
  }

  /** Resolves one address with the same rules as the in-memory API. */
  resolveFor(address: string, now: number, ttlSeconds?: number): Resolution {
    return resolve(this.records, address, now, ttlSeconds);
  }
}
