#!/usr/bin/env node
/**
 * The capability matrix's distribution line must match its cells.
 *
 * The line states how many cells are documented, unobservable, absent and not-applicable. A summary
 * nobody recomputes is decoration, and this one carries the matrix's honesty claim: 42 cells public
 * sources do not answer. If a cell is edited, the sentence has to be edited with it.
 *
 * Usage: node scripts/matrix-check.mjs
 */

import { readFileSync } from "node:fs";
import { matrixSummaryProblems } from "./counts.mjs";

const text = readFileSync("docs/research/bark-map.md", "utf8");
const problems = matrixSummaryProblems(text);
if (problems.length > 0) {
  console.log("matrix check failed:");
  for (const problem of problems) console.log("  - " + problem);
  process.exit(1);
}
console.log("matrix check ok: distribution agrees");
