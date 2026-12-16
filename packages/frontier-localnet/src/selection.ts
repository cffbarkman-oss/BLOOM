import { accessSync, constants, readdirSync, realpathSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { homedir } from "node:os";

const name = "solana-test-validator";
export function candidates(explicit = process.env.BARK_VALIDATOR_BIN,
  cache = join(homedir(), ".cache/bark-agave"), path = process.env.PATH ?? "") {
  const directories = path.split(delimiter).filter(Boolean);
  // CLAUDE-programs-009: an explicit choice is the only candidate. If it is missing, cannot run or
  // fails to start, the run stops with that reason; it never falls back to a cached or PATH
  // validator the operator did not name. A bare name is looked up on PATH like a shell does.
  // The session evidence records the binary's SHA-256, but the repository has no approved
  // validator digest list yet to compare it with, so none is checked here.
  if (explicit) {
    const named = explicit.includes("/") ? [resolve(explicit)] : directories.map(dir => join(dir, explicit));
    for (const file of named) {
      const binary = executable(file);
      if (binary) return [binary];
    }
    return [named[0] ?? explicit]; // Not executable: the probe reports it as missing.
  }
  let versions: string[] = [];
  try { versions = readdirSync(cache).sort((a,b) => b.localeCompare(a, "en", {numeric:true})); }
  catch { /* An absent or unreadable cache does not hide PATH candidates. */ }
  const paths = [...versions.map(v => join(cache, v, "solana-release/bin", name)), ...directories.map(dir => join(dir, name))];
  const binaries = new Set<string>();
  for (const file of paths) {
    const binary = executable(file);
    if (binary) binaries.add(binary);
  }
  return [...binaries];
}
// The real path of an executable file, or undefined.
function executable(file: string) {
  try { accessSync(file, constants.X_OK); return realpathSync(file); }
  catch { return undefined; }
}

// "missing": no usable validator binary was found. "blocked": one was found but cannot run a
// session on this host. A run that stops on either exits with `exitCode`, never 0 or 1, so a
// runner can tell an unavailable toolchain from a failed check.
export class ToolchainUnavailable extends Error {
  static readonly exitCode = 2;
  override readonly name = "ToolchainUnavailable";
  constructor(readonly reasons: readonly string[], readonly kind: "missing" | "blocked" = "blocked") { super(reasons.join("\n")); }
}
export async function select<T>(paths: string[], probe: (binary: string) => Promise<T>) {
  const reasons = [];
  let blocked = false;
  for (const binary of paths) {
    try { return await probe(binary); }
    catch (error) {
      if (!(error instanceof ToolchainUnavailable)) throw error;
      reasons.push(...error.reasons.map(reason => binary + ": " + reason));
      blocked ||= error.kind === "blocked";
    }
  }
  throw new ToolchainUnavailable(reasons.length ? reasons : ["no executable candidates"], blocked ? "blocked" : "missing");
}
