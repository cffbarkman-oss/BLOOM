import { constants, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { LiquidityWatch, type LiquidityWatchOptions } from "./liquidity-watch.js";

function canonicalPath(path: string): string {
  try {
    return realpathSync.native(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    // A missing file still needs a common lock across aliases of its parent directory.
    // Do not replace a dangling symlink with a new state file.
    if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) throw error;
    return join(realpathSync.native(dirname(path)), basename(path));
  }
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
    const info = lstatSync(path, { throwIfNoEntry: false });
    if (info === undefined) return { status: "missing", watch: new LiquidityWatch(options) };
    if (!info.isFile()) throw new Error("not a regular file");
    bytes = readFileSync(path);
  } catch {
    // I/O failures are not recoverable by treating state as cold: we cannot
    // verify or safely preserve the original contents.
    throw new Error("baseline unreadable: state file unreadable; existing baselines left untouched");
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
 * Unreadable or partial state is rejected unless recovery is explicitly enabled.
 * Call save only after a fresh observation has been accepted, never on a missing reading.
 */
export async function withLockedLiquidityState<T>(
  statePath: string,
  run: (path: string, save: (watch: LiquidityWatch) => void, watch: LiquidityWatch) => Promise<T>,
  options: LockedLiquidityStateOptions = {},
): Promise<T> {
  let path: string;
  try {
    path = canonicalPath(statePath);
  } catch {
    throw new Error("baseline unreadable: state file unreadable; existing baselines left untouched");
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
  try {
    const loaded = loadState(path, options.watchOptions ?? {});
    let needsBackup = loaded.status === "partial" || loaded.status === "unreadable";
    if (loaded.status === "partial" || loaded.status === "unreadable") {
      const diagnostic = "baseline unreadable: " + loaded.reason;
      if (options.recovery === undefined) throw new Error(diagnostic + "; existing baselines left untouched (use --recover-baseline to recover explicitly)");
      options.recovery.report(diagnostic + "; existing baselines left untouched until a fresh observation");
    }
    return await run(path, (watch) => {
      // Stage beside the destination, on the same filesystem. Readers see either
      // the previous complete file or the new complete file, never partial JSON.
      const staged = join(lock, "state.json");
      const mode = (lstatSync(path, { throwIfNoEntry: false })?.mode ?? 0o666) & 0o777;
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
      }
      renameSync(staged, path);
      needsBackup = false;
    }, loaded.watch);
  } finally {
    // Only the process that successfully acquired this directory may remove it.
    rmSync(lock, { recursive: true });
  }
}
