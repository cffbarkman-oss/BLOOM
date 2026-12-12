#!/usr/bin/env node
/**
 * Print the merged view of every protected change row, the frozen shared
 * file docs/audit/protected-changes.md followed by each fragment in
 * docs/audit/protected-changes.d/ in sorted file-name order, as one table
 * with a Source column. Read-only, for humans and agents. Its output is
 * never committed: a committed index would be a new shared hotspot.
 * Usage: node scripts/protected-changes-index.mjs [--revision <rev>]
 * Without --revision it reads the working tree (prospective fragments
 * included), as the protected-regions gate does.
 */
import { pathToFileURL } from "node:url";
import { parseRegister, readRegister, repoPaths } from "./check-protected.mjs";
import { registerFilesAt, PROTECTED_REGISTER } from "./register-self-row.mjs";

// The rows of a register, in register order, validated by the gate's parser
// (a malformed file or a duplicate row fails here as it fails the gate).
export function indexRows(files) {
  parseRegister(files);
  return files.flatMap(({ path, source }) => {
    const lines = String(source).replace(/\r\n/g, "\n").split("\n");
    const start = lines.indexOf("| Region | New SHA-256 | Commit | Reason | Frontier review |");
    return lines.slice(start + 2).filter(line => line.startsWith("|")).map(line => ({ path, line }));
  });
}

export function formatMergedView(rows) {
  return ["| Source | Region | New SHA-256 | Commit | Reason | Frontier review |",
    "| --- | --- | --- | --- | --- | --- |",
    ...rows.map(({ path, line }) => "| " + path + " " + line)].join("\n") + "\n";
}

function main() {
  try {
    const args = process.argv.slice(2);
    if (!(args.length === 0 || args.length === 2 && args[0] === "--revision" && args[1] && !args[1].startsWith("-"))) {
      throw new Error("usage: protected-changes-index.mjs [--revision <rev>]");
    }
    const root = process.cwd();
    const files = args.length ? registerFilesAt(root, args[1], PROTECTED_REGISTER) : readRegister(root, repoPaths(root));
    process.stdout.write(formatMergedView(indexRows(files)));
  } catch (error) {
    console.error("protected changes index failed: " + error.message);
    process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
