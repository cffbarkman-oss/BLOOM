import { createHash } from "node:crypto";
import { accessSync, constants, createReadStream, readdirSync, realpathSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { homedir } from "node:os";
const name = "solana-test-validator";
export function candidates(explicit = process.env.BARK_VALIDATOR_BIN,
  cache = join(homedir(), ".cache/bark-agave"), path = process.env.PATH ?? "") {
  const directories = path.split(delimiter).filter(Boolean);
  // CLAUDE-programs-009: an explicit choice is the only candidate. If it is missing, cannot run or
  // fails to start, the run stops with that reason; it never falls back to a cached or PATH
  // validator the operator did not name. A bare name is looked up on PATH like a shell does.
  // Every candidate, named or found, must also have an approved SHA-256 before it runs (select).
  if (explicit) {
    const named = explicit.includes("/") ? [resolve(explicit)] : directories.map(dir => join(dir, explicit));
    for (const file of named) {
      const binary = executable(file);
      if (binary) return [binary];
    }
    return [named[0] ?? explicit]; // Not executable: select() reports it as missing.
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

// CLAUDE-programs-009: the approved localnet validator binaries, by SHA-256. The only one is Agave
// 2.3.13 (src:5466f459), the build every recorded localnet evidence file names (for example
// docs/frontier/F7-DEPLOYMENT.localnet.json:7); owner decision T3 t340, 15 Dec 2026, localnet only.
// Approving another build means changing this reviewed list.
export const approvedValidators: readonly string[] = Object.freeze([
  "d1825e82b9bb65752f6adfe03881077686eaf7b9e153a4530a1496eece744df4",
]);

// "missing": no usable validator binary was found. "blocked": one was found but cannot run a
// session on this host. A run that stops on either exits with `exitCode`, never 0 or 1, so a
// runner can tell an unavailable toolchain from a failed check.
export class ToolchainUnavailable extends Error {
  static readonly exitCode = 2;
  override readonly name: string = "ToolchainUnavailable";
  constructor(readonly reasons: readonly string[], readonly kind: "missing" | "blocked" = "blocked") { super(reasons.join("\n")); }
}
// Every candidate that could be read had a SHA-256 outside the approved list, so none was run, not
// even for its --version probe. The approved validator is missing here.
export class ValidatorNotApproved extends ToolchainUnavailable {
  override readonly name = "ValidatorNotApproved";
  constructor(reasons: readonly string[]) { super(reasons, "missing"); }
}
// Each candidate is hashed before `probe` runs it. One that cannot be read, or whose SHA-256 is not
// in `approved`, is skipped with its reason and never run. The harness always uses the default
// list; tests pass their own. The probe runs the same path afterwards, so a file swapped in between
// is not caught: the paths are the operator's own, and this is localnet only.
export async function select<T>(paths: string[], probe: (binary: string) => Promise<T>,
  approved: readonly string[] = approvedValidators) {
  const reasons = [];
  let blocked = false, probed = false, unapproved = false;
  for (const binary of paths) {
    let sha256: string;
    try { sha256 = await digest(binary); }
    catch (error) {
      reasons.push(binary + ": cannot be read (" + ((error as NodeJS.ErrnoException).code ?? "error") + ")");
      continue;
    }
    if (!approved.includes(sha256)) {
      reasons.push(binary + ": SHA-256 " + sha256 + " is not an approved validator");
      unapproved = true;
      continue;
    }
    probed = true;
    try { return await probe(binary); }
    catch (error) {
      if (!(error instanceof ToolchainUnavailable)) throw error;
      reasons.push(...error.reasons.map(reason => binary + ": " + reason));
      blocked ||= error.kind === "blocked";
    }
  }
  if (unapproved && !probed) throw new ValidatorNotApproved(reasons);
  throw new ToolchainUnavailable(reasons.length ? reasons : ["no executable candidates"], blocked ? "blocked" : "missing");
}
async function digest(file: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}
