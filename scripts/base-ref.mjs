// Shared, read-only resolution of the baseline used by the offline gates.
import { spawnSync } from "node:child_process";

export class BaseRefNotFoundError extends Error {
  constructor(name) {
    super("base ref " + name + " not found: run git fetch origin main or set BARK_BASE_REF");
  }
}

export function resolveBaseRef(env = process.env, run = spawnSync) {
  const name = env.BARK_BASE_REF ?? "origin/main";
  // Resolve a single commit instead of incorporating an arbitrary revision
  // expression into subsequent range or object lookups.
  const result = run("git", ["rev-parse", "--verify", "--quiet", "--end-of-options", name + "^{commit}"], { encoding: "utf8" });
  if (result.error || result.status !== 0) {
    if (!result.error && result.status === 1) throw new BaseRefNotFoundError(name);
    throw new Error("Git repository read failed");
  }
  const commit = result.stdout.trim();
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit)) throw new Error("Invalid Git commit ID");
  return { name, commit };
}
