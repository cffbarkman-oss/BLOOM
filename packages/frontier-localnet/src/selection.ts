import { accessSync, constants, readdirSync, realpathSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { homedir } from "node:os";

const name = "solana-test-validator";
export function candidates(explicit = process.env.BARK_VALIDATOR_BIN,
  cache = join(homedir(), ".cache/bark-agave"), path = process.env.PATH ?? "") {
  let versions: string[] = [];
  try { versions = readdirSync(cache).sort((a,b) => b.localeCompare(a, "en", {numeric:true})); }
  catch { /* An absent or unreadable cache does not hide PATH candidates. */ }
  const directories = path.split(delimiter).filter(Boolean);
  const preferred = !explicit ? [] : explicit.includes("/") ? [resolve(explicit)] :
    directories.map(dir => join(dir, explicit));
  const paths = [...preferred, ...versions.map(v => join(cache, v, "solana-release/bin", name)),
    ...directories.map(dir => join(dir, name))];
  const binaries = new Set<string>();
  for (const file of paths) {
    try { accessSync(file, constants.X_OK); binaries.add(realpathSync(file)); }
    catch { if (preferred.length === 1 && file === preferred[0]) binaries.add(resolve(file)); }
  }
  return [...binaries];
}

export class ToolchainUnavailable extends Error {
  override readonly name = "ToolchainUnavailable";
  constructor(readonly reasons: readonly string[]) { super(reasons.join("\n")); }
}
export async function select<T>(paths: string[], probe: (binary: string) => Promise<T>) {
  const reasons = [];
  for (const binary of paths) {
    try { return await probe(binary); }
    catch (error) {
      if (!(error instanceof ToolchainUnavailable)) throw error;
      reasons.push(...error.reasons.map(reason => binary + ": " + reason));
    }
  }
  throw new ToolchainUnavailable(reasons.length ? reasons : ["no executable candidates"]);
}
