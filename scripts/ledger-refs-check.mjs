#!/usr/bin/env node
/**
 * The final ranking cites ledger items as #N, and its status column must agree with the ledger.
 *
 * docs/claims.json is the machine-checked source of truth for a claim's status. A ranking that says
 * '#24 partial' when the ledger says partial-code is describing an older repo; a ranking that cites
 * #99 is describing a claim that does not exist.
 *
 * Usage: node scripts/ledger-refs-check.mjs
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const NL = String.fromCharCode(10);
const claims = new Map(JSON.parse(readFileSync(join(ROOT, "docs/claims.json"), "utf8")).items.map((claim) => [Number(claim.rank), claim.status]));
const text = readFileSync(join(ROOT, "docs/research/bark-map.md"), "utf8");

const heading = "## Final synthesis: top 25, re-derived against the ledger";
const start = text.indexOf(heading);
if (start < 0) {
  console.log("ledger references failed: the final synthesis section is missing");
  process.exit(1);
}
const body = text.slice(start).split(NL + "## ")[0];
const rows = body.split(NL).filter((line) => /^\| \d+ \|/.test(line));

const problems = [];
let references = 0;
for (const line of rows) {
  const cells = line.replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
  if (cells.length < 5 || !cells[2].startsWith("#")) continue;
  references += 1;
  const id = Number(cells[2].slice(1));
  if (!claims.has(id)) {
    problems.push("row " + cells[0] + " cites " + cells[2] + ", which is not a ledger item");
    continue;
  }
  const stated = cells[3].split(" ")[0].replace(/\($/, "");
  if (stated !== claims.get(id)) {
    problems.push("row " + cells[0] + " says " + cells[2] + " is " + stated + " but the ledger says " + claims.get(id));
  }
}

if (references !== 25) problems.push("the ranking cites " + references + " ledger items, not 25");
if (problems.length > 0) {
  console.log("ledger references failed:");
  for (const problem of problems) console.log("  - " + problem);
  process.exit(1);
}
console.log("ledger references ok: " + references + " citations, all existing, all statuses agreeing");
