#!/usr/bin/env node
/**
 * Every ranked list in the map is complete and unambiguous: 25 rows, ranks 1..25 once each.
 *
 * The top-25 exists twice on purpose - the round-1 ranking is kept to show what changed - and two
 * rankings mean two places for a duplicated or missing rank to hide. A list that says 25 and has 24
 * rows is the kind of error a reader forgives and a machine should not.
 *
 * Usage: node scripts/ranks-check.mjs
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const text = readFileSync(join(ROOT, "docs/research/bark-map.md"), "utf8");

function section(startHeading) {
  const start = text.indexOf(startHeading);
  if (start < 0) return null;
  const rest = text.slice(start + startHeading.length);
  const next = rest.indexOf(String.fromCharCode(10) + "## ");
  return next < 0 ? rest : rest.slice(0, next);
}

const sections = [
  ["## 1. Top 25 highest-leverage items for Bark, ranked", "round-1 ranking"],
  ["## Final synthesis: top 25, re-derived against the ledger", "final ranking"],
];

const problems = [];
for (const [heading, label] of sections) {
  const body = section(heading);
  if (body === null) { problems.push("missing section: " + heading); continue; }
  const ranks = [...body.matchAll(/^\| (\d+) \|/gm)].map((match) => Number(match[1]));
  const unique = new Set(ranks);
  if (ranks.length !== 25) problems.push(label + " has " + ranks.length + " ranked rows, not 25");
  if (unique.size !== ranks.length) problems.push(label + " repeats a rank");
  for (let n = 1; n <= 25; n += 1) if (!unique.has(n)) problems.push(label + " is missing rank " + n);
}

if (problems.length > 0) {
  console.log("rank check failed:");
  for (const problem of problems) console.log("  - " + problem);
  process.exit(1);
}
console.log("rank check ok: two rankings, each 25 rows with ranks 1..25");
