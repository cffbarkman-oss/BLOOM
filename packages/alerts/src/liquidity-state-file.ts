import { lstatSync, mkdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { LiquidityWatch } from "./liquidity-watch.js";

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

/** One writer per state file, from before loading baselines until the last save.
 * A competing writer fails rather than overwriting observations or stealing a lock.
 */
export async function withLockedLiquidityState<T>(
  statePath: string,
  run: (path: string, save: (watch: LiquidityWatch) => void) => Promise<T>,
): Promise<T> {
  const path = canonicalPath(statePath);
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
    return await run(path, (watch) => {
      // Stage beside the destination, on the same filesystem. Readers see either
      // the previous complete file or the new complete file, never partial JSON.
      const staged = join(lock, "state.json");
      const mode = (lstatSync(path, { throwIfNoEntry: false })?.mode ?? 0o666) & 0o777;
      writeFileSync(staged, JSON.stringify(watch.toJSON(), null, 2) + "\n", { flag: "wx", mode });
      renameSync(staged, path);
    });
  } finally {
    // Only the process that successfully acquired this directory may remove it.
    rmSync(lock, { recursive: true });
  }
}
