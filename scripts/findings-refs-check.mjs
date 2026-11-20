#!/usr/bin/env node
/**
 * Every F<n> reference must name a finding that exists.
 *
 * Findings are cited by number across the JSON registers and the docs. A renumber or a deleted
 * finding leaves those references pointing at nothing, and nothing else notices. This collects the
 * headings from the map and checks every reference in docs/ against them.
 *
 * Usage: node scripts/findings-refs-check.mjs
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const map = readFileSync(join(ROOT, "docs/research/bark-map.md"), "utf8");
const known = new Set([...map.matchAll(/^### F(\d+)/gm)].map((match) => Number(match[1])));

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (name.endsWith(".md") || name.endsWith(".json")) out.push(path);
  }
  return out;
}

const problems = [];
let references = 0;
for (const path of walk(join(ROOT, "docs"))) {
  if (path.endsWith("bark-map.md")) continue;
  const text = readFileSync(path, "utf8");
  for (const match of text.matchAll(/\bF(\d{1,3})\b/g)) {
    references += 1;
    const id = Number(match[1]);
    if (!known.has(id)) problems.push(path.replace(ROOT + "/", "") + " cites F" + id + ", which the map does not have");
  }
}

if (problems.length > 0) {
  console.log("finding references failed:");
  for (const problem of problems) console.log("  - " + problem);
  process.exit(1);
}
console.log("finding references ok: " + references + " reference(s) across docs, all naming existing findings");
