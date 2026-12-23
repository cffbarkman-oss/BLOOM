#!/usr/bin/env node
/**
 * Render the committed per-package fragments (docs/registers.d/*.json) and aggregate registers
 * from the package sources: the README package table and test count, docs/package-index.md, and
 * the package-derived counts in docs/architecture.md, docs/state-of-the-project.md and
 * docs/research/bark-map.md.
 *
 * Zero-Waste (22 Dec 2026): PR branches compute fragments in memory during --check and do not
 * commit per-PR docs/registers.d/*.json updates. Nightly refresh (.github/workflows/registers-refresh.yml)
 * runs this script once per night with [skip ci] to keep fragments and aggregate registers current on main.
 *
 * Usage: node scripts/registers-refresh.mjs [--check]
 *   --check  exit 1 when any fragment or aggregate differs from package sources (no writes)
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { aggregateProblems, computeFragments, fragmentProblems, renderAggregates, writeAggregates, writeFragments } from "./index.mjs";
import { AGGREGATE_REGISTERS, updateCounts } from "./counts.mjs";

/** Returns the problems (check) or the written paths (write). */
export function refreshRegisters({ root = process.cwd(), check = false } = {}) {
  const fragments = computeFragments(root);
  if (fragments.length === 0) throw new Error("no workspace packages found");
  const aggregates = renderAggregates(root, fragments);
  if (check) {
    return [...fragmentProblems(root, fragments), ...aggregateProblems(root, aggregates), ...updateCounts({ root, mode: "main", fragments })];
  }
  const writtenFragments = writeFragments(root, fragments);
  const before = new Map(AGGREGATE_REGISTERS.map(path => [path, readFileSync(join(root, path), "utf8")]));
  writeAggregates(root, aggregates);
  const countProblems = updateCounts({ root, write: true, mode: "main", fragments });
  if (countProblems.length > 0) throw new Error(countProblems.join("; "));
  const writtenAggregates = AGGREGATE_REGISTERS.filter(path => readFileSync(join(root, path), "utf8") !== before.get(path));
  return [...writtenFragments, ...writtenAggregates];
}

/** Same contract as `node scripts/registers-refresh.mjs ...`, callable in-process for tests. */
export function runRefreshCli({
  root = process.cwd(),
  argv = process.argv.slice(2),
  stdout = process.stdout,
  stderr = process.stderr,
} = {}) {
  if (!(argv.length === 0 || (argv.length === 1 && argv[0] === "--check"))) {
    stderr.write("usage: node scripts/registers-refresh.mjs [--check]\n");
    return 2;
  }
  try {
    if (argv[0] === "--check") {
      const problems = refreshRegisters({ root, check: true });
      if (problems.length > 0) {
        stderr.write("registers refresh check failed:\n  - " + problems.join("\n  - ") + "\n");
        return 1;
      }
      stdout.write("registers ok: fragments and aggregate registers match the package sources\n");
      return 0;
    }
    const written = refreshRegisters({ root });
    stdout.write((written.length === 0 ? "registers already current; nothing written" : "refreshed " + written.join(", ")) + "\n");
    return 0;
  } catch (error) {
    stderr.write("registers refresh failed: " + error.message + "\n");
    return 1;
  }
}

function main() {
  const code = runRefreshCli();
  if (code) process.exitCode = code;
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main();
