#!/usr/bin/env node
/**
 * Every F<n> reference must name a finding that exists.
 *
 * Findings are cited by number across the map itself, the JSON registers and the docs. A renumber or a deleted
 * finding leaves those references pointing at nothing, and nothing else notices. This collects the
 * headings from the map and checks every reference in docs/ against them.
 *
 * Usage: node scripts/findings-refs-check.mjs
 */

import { readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { bloomOwnedTree } from "./forbidden-source-check.mjs";

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (name.endsWith(".md") || name.endsWith(".json")) out.push(path);
  }
  return out;
}

/**
 * Counts the F<n> references in `files` (repository-relative docs, read with `read`) and lists those the
 * map's finding numbers (`known`) do not have.
 *
 * Rule CG-N1 (combined BLOOM + bark-recon tree, see combined-gate-scope.md): the register is bark-recon's
 * research map. A BLOOM-owned file (exact pinned path list, `owned`) numbers its own records, so an F
 * number in it is not a reference into this register and is not resolved against it. The file itself is
 * left exactly as it is.
 */
export function findingReferences(files, read, known, owned = new Map()) {
  const problems = [];
  let references = 0;
  let outside = 0;
  for (const file of files) {
    if (owned.has(file)) {
      outside += 1;
      continue;
    }
    for (const match of read(file).matchAll(/\bF(\d{1,3})\b/g)) {
      references += 1;
      const id = Number(match[1]);
      if (!known.has(id)) problems.push(file + " cites F" + id + ", which the map does not have");
    }
  }
  return { references, outside, problems };
}

function main() {
  const ROOT = process.cwd();
  const map = readFileSync(join(ROOT, "docs/research/bark-map.md"), "utf8");
  const known = new Set([...map.matchAll(/^### F(\d+)/gm)].map((match) => Number(match[1])));
  const files = walk(join(ROOT, "docs")).map((path) => relative(ROOT, path));
  const { references, outside, problems } = findingReferences(
    files, (file) => readFileSync(join(ROOT, file), "utf8"), known, bloomOwnedTree());

  if (problems.length > 0) {
    console.log("finding references failed:");
    for (const problem of problems) console.log("  - " + problem);
    process.exit(1);
  }
  console.log("finding references ok: " + references + " reference(s) across docs, all naming existing findings" +
    (outside ? " (rule CG-N1: " + outside + " BLOOM-owned file(s) out of scope)" : ""));
}

// Run as a script, also through a symlinked path: compare resolved paths, so a
// link never turns the gate into a silent exit 0 that checked nothing.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main();
