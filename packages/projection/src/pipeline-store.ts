import { createHash, randomUUID } from "node:crypto";
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync,
  renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { deserialize, serialize } from "node:v8";
import { emptyPipelineState, validatePipelineState, type PipelineState, type PipelineStore } from "./pipeline.js";

const MAGIC = Buffer.from("BARKPIPE1\n", "ascii");
const DIGEST_LENGTH = 32;
const HEADER_LENGTH = MAGIC.length + DIGEST_LENGTH;
const digest = (bytes: Uint8Array): Buffer => createHash("sha256").update(bytes).digest();
const missing = (error: unknown): boolean => (error as NodeJS.ErrnoException | null)?.code === "ENOENT";

function syncDirectory(path: string): void {
  const fd = openSync(path, "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

function ensureDirectory(path: string): void {
  const firstCreated = mkdirSync(path, { recursive: true });
  // A newly-created directory must itself survive a crash, not merely its contents.
  // Sync its ancestor entries through the pre-existing parent before publishing data.
  if (firstCreated !== undefined) {
    const stop = dirname(firstCreated);
    for (let current = path; ; current = dirname(current)) {
      syncDirectory(current);
      if (current === stop) break;
    }
  }
}

/** Local synthetic snapshot store. One writer per data directory, as with runBackfill;
 * no production database, multi-writer fencing or provider trust is established (Q08/Q09).
 * Reads do not create directories or files. The built-in versioned V8 serialization
 * preserves bigint base units and even malformed quarantined payloads without treating
 * strings or JSON numbers as amounts. The checksum detects torn/corrupt snapshots,
 * not intentional tampering. No invalid existing snapshot is treated as empty.
 */
export class FilePipelineStore implements PipelineStore {
  readonly path: string;
  private readonly directory: string;

  constructor(dataDir: string) {
    if (typeof dataDir !== "string" || dataDir.trim() === "") throw new Error("Pipeline data directory is required");
    this.directory = resolve(dataDir);
    this.path = join(this.directory, "pipeline-state.bin");
  }

  load(): PipelineState {
    let bytes: Buffer;
    try { bytes = readFileSync(this.path); } catch (error) {
      if (missing(error)) return emptyPipelineState();
      throw error;
    }
    if (bytes.length <= HEADER_LENGTH || !bytes.subarray(0, MAGIC.length).equals(MAGIC)) {
      throw new Error("Invalid pipeline snapshot header");
    }
    const payload = bytes.subarray(HEADER_LENGTH);
    if (!digest(payload).equals(bytes.subarray(MAGIC.length, HEADER_LENGTH))) {
      throw new Error("Pipeline snapshot checksum mismatch");
    }
    const state: unknown = deserialize(payload);
    validatePipelineState(state);
    return state;
  }

  /** A write is acknowledged only after the new file and its directory entry are
   * synchronized. Each invocation is a whole-snapshot replacement: a crash can leave
   * the previous snapshot or the new one, but not a partially published checkpoint.
   * runPipeline calls this first for events/quarantine, then for checkpoints.
   */
  save(state: PipelineState): void {
    validatePipelineState(state);
    const payload = serialize(state);
    const bytes = Buffer.concat([MAGIC, digest(payload), payload]);
    ensureDirectory(this.directory);
    const temporary = join(this.directory, `.pipeline-state-${randomUUID()}.tmp`);
    const fd = openSync(temporary, "wx", 0o600);
    try {
      try {
        writeFileSync(fd, bytes);
        fsyncSync(fd);
      } finally { closeSync(fd); }
      renameSync(temporary, this.path);
      syncDirectory(this.directory);
    } finally {
      // On success rename removed the temporary filename. On a process crash an
      // orphan temporary file is harmless: load reads only the published snapshot.
      try { unlinkSync(temporary); } catch (error) { if (!missing(error)) throw error; }
    }
  }
}
