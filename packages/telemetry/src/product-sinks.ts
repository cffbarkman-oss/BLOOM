import { closeSync, constants, fstatSync, openSync, writeSync } from "node:fs";
import { type ProductAnalyticsRecord, storableProductAnalyticsRecord } from "./product-events.js";

/** Internal post-ingestion port. The caller must enforce current consent first.
 * A normal return acknowledges a local append only, not durable or exactly-once storage. */
export interface ProductAnalyticsSink {
  append(record: ProductAnalyticsRecord): true;
}

/** Built-in sinks store only what this returns, also when a host skips the pipeline. */
function checkedRecord(record: unknown): ProductAnalyticsRecord {
  try {
    const checked = storableProductAnalyticsRecord(record);
    if (checked !== null) return checked;
  } catch { /* Never expose validation diagnostics or caller-controlled errors. */ }
  throw new Error("invalid product analytics record");
}

/** Local synthetic sink. Keep canonical immutable records, not caller objects. */
export class InMemoryProductAnalyticsSink implements ProductAnalyticsSink {
  readonly #records: ProductAnalyticsRecord[] = [];

  append(record: ProductAnalyticsRecord): true {
    this.#records.push(checkedRecord(record));
    return true;
  }

  snapshot(): readonly ProductAnalyticsRecord[] {
    return Object.freeze(this.#records.slice());
  }
}

/**
 * Local synthetic JSONL sink for a host-configured path in a trusted private
 * directory, with one writer. Refuse symlinks, hard-linked or non-regular
 * files, and files with group/other access. No directory creation, readback,
 * rotation, durability or recovery policy is implied.
 */
export class FileProductAnalyticsSink implements ProductAnalyticsSink {
  readonly #path: string;
  #failed = false;

  constructor(path: string) {
    this.#path = path;
  }

  append(record: ProductAnalyticsRecord): true {
    // Independently validate even direct calls into a built-in sink. Never
    // stringify an unchecked caller object or include its fields in errors.
    const checked = checkedRecord(record);
    if (this.#failed) throw new Error("product analytics sink unavailable");
    const line = JSON.stringify(checked) + "\n";
    try {
      const fd = openSync(this.#path,
        constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT |
        constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
      try {
        const stat = fstatSync(fd);
        if (!stat.isFile() || stat.nlink !== 1 || (stat.mode & 0o077) !== 0 ||
            (typeof process.geteuid === "function" && stat.uid !== process.geteuid())) {
          throw new Error("unsafe product analytics file");
        }
        if (writeSync(fd, line, null, "utf8") !== Buffer.byteLength(line, "utf8")) {
          throw new Error("incomplete product analytics append");
        }
      } finally {
        closeSync(fd);
      }
    } catch {
      // An I/O failure may have left a partial line. Do not try to recover or
      // append again through this instance; require explicit host review.
      this.#failed = true;
      throw new Error("product analytics sink unavailable");
    }
    return true;
  }
}
