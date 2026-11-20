#!/usr/bin/env node
/**
 * The build plan's [done] items must cite a path that exists.
 *
 * A plan that marks work done is making a claim; a claim with no path is a memory. This reads
 * docs/research/bark-map.md, finds every item marked [done], and fails when one cites nothing or
 * cites something the repository does not contain.
 *
 * Usage: node scripts/plan-check.mjs
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const map = readFileSync(join(ROOT, "docs/research/bark-map.md"), "utf8");

const done = map.split(String.fromCharCode(10)).filter((line) => /\[done\]/.test(line) && /^\s*(\d+\.|-)\s/.test(line));
const problems = [];
for (const line of done) {
  const cited = [...line.matchAll(/(packages|scripts|docs)\/[A-Za-z0-9._/-]+/g)].map((match) => match[0].replace(/[.,)]+$/, ""));
  if (cited.length === 0) {
    problems.push("a done item cites no path: " + line.trim().slice(0, 90));
    continue;
  }
  const missing = cited.filter((path) => !existsSync(join(ROOT, path)));
  if (missing.length > 0) problems.push("a done item cites a path that does not exist: " + missing.join(", "));
}

if (problems.length > 0) {
  console.log("plan check failed:");
  for (const problem of problems) console.log("  - " + problem);
  process.exit(1);
}
console.log("plan check ok: " + done.length + " done item(s), all citing existing paths");
