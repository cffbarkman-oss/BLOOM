#!/usr/bin/env node
/**
 * Render the committed aggregate registers from the per-package fragments in docs/registers.d/:
 * the README package table and test count, docs/package-index.md, and the package-derived counts
 * in docs/architecture.md, docs/state-of-the-project.md and docs/research/bark-map.md. The other
 * generated counts in those files are rendered from their own sources, as by counts.mjs.
 *
 * Pull request branches no longer commit these aggregates (docs/registers.d/README.md). After
 * merges, main's aggregates go stale until a refresh: a docs queue item runs this script on a
 * branch from main and commits only its output, `ci(docs-registers-refresh): ...`, through a pull
 * request. This script reads the fragments only; `node scripts/index.mjs --check` checks the
 * fragments against the source.
 *
 * Usage: node scripts/registers-refresh.mjs [--check]
 *   --check  exit 1 when an aggregate differs from the rendering of the fragments (no writes)
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { aggregateProblems, readFragments, renderAggregates, writeAggregates } from "./index.mjs";
import { AGGREGATE_REGISTERS, updateCounts } from "./counts.mjs";

/** Returns the problems (check) or the written paths (write); throws on unusable fragments. */
export function refreshRegisters({ root = process.cwd(), check = false } = {}) {
  const { fragments, problems } = readFragments(root);
  if (problems.length > 0) throw new Error(problems.join("; "));
  if (fragments.length === 0) throw new Error("no fragments in docs/registers.d/; run node scripts/index.mjs");
  const aggregates = renderAggregates(root, fragments);
  if (check) {
    return [...aggregateProblems(root, aggregates), ...updateCounts({ root, mode: "main", fragments })];
  }
  const before = new Map(AGGREGATE_REGISTERS.map(path => [path, readFileSync(join(root, path), "utf8")]));
  writeAggregates(root, aggregates);
  const countProblems = updateCounts({ root, write: true, mode: "main", fragments });
  if (countProblems.length > 0) throw new Error(countProblems.join("; "));
  return AGGREGATE_REGISTERS.filter(path => readFileSync(join(root, path), "utf8") !== before.get(path));
}

function main() {
  const args = process.argv.slice(2);
  if (!(args.length === 0 || (args.length === 1 && args[0] === "--check"))) {
    console.error("usage: node scripts/registers-refresh.mjs [--check]");
    process.exitCode = 2;
    return;
  }
  try {
    if (args[0] === "--check") {
      const problems = refreshRegisters({ check: true });
      if (problems.length > 0) {
        console.error("registers refresh check failed:\n  - " + problems.join("\n  - "));
        process.exitCode = 1;
        return;
      }
      console.log("registers ok: the aggregate registers equal the rendering of docs/registers.d/");
      return;
    }
    const written = refreshRegisters();
    console.log(written.length === 0 ? "registers already current; nothing written" : "refreshed " + written.join(", "));
  } catch (error) {
    console.error("registers refresh failed: " + error.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main();
