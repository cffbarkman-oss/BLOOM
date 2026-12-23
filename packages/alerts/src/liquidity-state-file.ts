import { constants, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync, type Stats } from "node:fs";
import { basename, dirname, join } from "node:path";
import { LiquidityWatch, type LiquidityWatchOptions } from "./liquidity-watch.js";

/** The entry at `path` without following a link, or undefined when nothing is there. Only a regular
 * file can hold baselines. A pipe must be refused here, because reading one waits for a writer. */
function regularFile(path: string): Stats | undefined {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (info !== undefined && !info.isFile()) throw new Error(info.isSymbolicLink() ? "unresolved symbolic link" : "not a regular file");
  return info;
}

/** The one path every alias of a state file shares, so that all of its writers meet at one lock. */
function canonicalPath(path: string): string {
  let canonical: string;
  try {
    canonical = realpathSync.native(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    // A missing file still needs a common lock across aliases of its parent directory.
    canonical = join(realpathSync.native(dirname(path)), basename(path));
  }
  // Links are resolved by now, so a link still here points at nothing. Do not replace it with a new
  // state file.
  regularFile(canonical);
  return canonical;
}

function unreadable(cause: unknown): Error {
  const reason = (cause as NodeJS.ErrnoException).code ?? (cause as Error).message;
  return new Error("baseline unreadable: state file unreadable (" + reason + "); existing baselines left untouched", { cause });
}

export interface LockedLiquidityStateOptions {
  watchOptions?: LiquidityWatchOptions;
  /** Explicit opt-in to salvage/replace invalid stored data after preserving the original bytes. */
  recovery?: { report: (diagnostic: string) => void };
}

type LoadedState =
  | { status: "missing" | "valid"; watch: LiquidityWatch }
  | { status: "partial" | "unreadable"; watch: LiquidityWatch; reason: string };

function loadState(path: string, options: LiquidityWatchOptions): LoadedState {
  let bytes: Buffer;
  try {
    if (regularFile(path) === undefined) return { status: "missing", watch: new LiquidityWatch(options) };
    bytes = readFileSync(path);
  } catch (error) {
    // I/O failures are not recoverable by treating state as cold: we cannot
    // verify or safely preserve the original contents.
    throw unreadable(error);
  }
  let saved: unknown;
  try {
    saved = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return { status: "unreadable", watch: new LiquidityWatch(options), reason: "state file unreadable (invalid JSON or UTF-8)" };
  }
  const restored = LiquidityWatch.fromJSON(saved, options);
  if (restored.status === "unreadable") return { status: "unreadable", watch: restored.watch, reason: "state file unreadable (expected a baseline object)" };
  if (restored.status === "partial") {
    return { status: "partial", watch: restored.watch, reason: "skipped " + restored.skipped + " invalid state entries" };
  }
  return { status: "valid", watch: restored.watch };
}

/** One writer per state file, from before loading baselines until the last save.
 * A competing writer fails rather than overwriting observations or stealing a lock.
 * A dangling link or a non-regular file at the path is refused before the lock is taken.
 * Unreadable or partial state is rejected unless recovery is explicitly enabled.
 * Call save only after a fresh observation has been accepted, never on a missing reading.
 * A failed save leaves the stored file as it was and may be retried. If the lock was removed
 * meanwhile, or the session is over, save refuses: the file may belong to another writer.
 */
export async function withLockedLiquidityState<T>(
  statePath: string,
  run: (path: string, save: (watch: LiquidityWatch) => void, watch: LiquidityWatch) => Promise<T>,
  options: LockedLiquidityStateOptions = {},
): Promise<T> {
  let path: string;
  try {
    path = canonicalPath(statePath);
  } catch (error) {
    throw unreadable(error);
  }
  const lock = path + ".lock";
  try {
    mkdirSync(lock, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      throw new Error("liquidity state is locked: " + lock + "; retry after the other writer exits");
    }
    throw error;
  }
  let owned: string | undefined;
  try {
    // After a crash an operator may clear the lock by hand, and another writer may take it. A
    // unique directory inside the lock tells this writer's lock from a later one at that path.
    const staging = mkdtempSync(join(lock, "writer-"));
    owned = staging;
    let saves = 0;
    const loaded = loadState(path, options.watchOptions ?? {});
    let needsBackup = loaded.status === "partial" || loaded.status === "unreadable";
    if (loaded.status === "partial" || loaded.status === "unreadable") {
      const diagnostic = "baseline unreadable: " + loaded.reason;
      if (options.recovery === undefined) throw new Error(diagnostic + "; existing baselines left untouched (use --recover-baseline to recover explicitly)");
      options.recovery.report(diagnostic + "; existing baselines left untouched until a fresh observation");
    }
    return await run(path, (watch) => {
      if (lstatSync(staging, { throwIfNoEntry: false }) === undefined) {
        throw new Error("liquidity state lock is no longer held: " + lock + "; existing baselines left untouched");
      }
      let mode: number;
      try {
        mode = (regularFile(path)?.mode ?? 0o666) & 0o777;
      } catch (error) {
        throw unreadable(error);
      }
      // Stage beside the destination, on the same filesystem. Readers see either
      // the previous complete file or the new complete file, never partial JSON.
      // Each save has its own name, so what a failed one left cannot block a retry. The
      // rename starts inside this writer's own directory, so it cannot succeed once the lock is lost.
      saves += 1;
      const staged = join(staging, "state-" + saves + ".json");
      writeFileSync(staged, JSON.stringify(watch.toJSON(), null, 2) + "\n", { flag: "wx", mode });
      if (needsBackup) {
        // Keep a byte-for-byte copy before the atomic replacement. The unique,
        // private directory avoids clobbering any previous recovery archive.
        const archive = mkdtempSync(path + ".unreadable-");
        const backup = join(archive, "state.json");
        try {
          copyFileSync(path, backup, constants.COPYFILE_EXCL);
        } catch {
          rmSync(archive, { recursive: true, force: true });
          throw new Error("baseline unreadable: unable to preserve original baseline; existing baselines left untouched");
        }
        options.recovery?.report("original baseline preserved at " + backup);
        // A retry after a failed rename needs no second copy: the reported one stays.
        needsBackup = false;
      }
      renameSync(staged, path);
    }, loaded.watch);
  } finally {
    // Only the writer that acquired this lock may remove it, with anything still staged in it. A
    // lock without this writer's directory is gone or belongs to someone else.
    if (owned === undefined || lstatSync(owned, { throwIfNoEntry: false }) !== undefined) {
      rmSync(lock, { recursive: true });
    }
  }
}
