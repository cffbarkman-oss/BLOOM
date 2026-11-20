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
import { join } from "node:path";

const ROOT = process.cwd();
const NL = String.fromCharCode(10);
const text = readFileSync(join(ROOT, "docs/research/bark-map.md"), "utf8");
const start = text.indexOf("## 2. Capability matrix");
if (start < 0) { console.log("matrix check failed: section missing"); process.exit(1); }

const tableStart = text.indexOf("| Capability |", start);
if (tableStart < 0) { console.log("matrix check failed: header row missing"); process.exit(1); }
const block = [];
for (const line of text.slice(tableStart).split(NL)) {
  if (!line.startsWith("|")) break;
  block.push(line);
}
if (block.length < 3) { console.log("matrix check failed: table missing"); process.exit(1); }

const header = block[0].split("|").slice(1, -1).map((cell) => cell.trim());
const competitors = header.length - 2;
let capabilities = 0;
const counts = { V: 0, "?": 0, "-": 0, "n/a": 0, other: 0 };
for (const line of block.slice(2)) {
  capabilities += 1;
  for (const cell of line.split("|").slice(2, -2).map((value) => value.trim())) {
    if (cell.startsWith("V")) counts.V += 1;
    else if (cell.startsWith("?")) counts["?"] += 1;
    else if (cell.startsWith("-")) counts["-"] += 1;
    else if (cell === "n/a") counts["n/a"] += 1;
    else counts.other += 1;
  }
}

const pattern = /Across (\d+) competitors and (\d+) capabilities: (\d+) cells, (\d+) documented \(V\), (\d+) unobservable \(\?\), (\d+) absent \(-\), (\d+) n\/a/;
const stated = pattern.exec(text);
const problems = [];
if (stated === null) {
  problems.push("no distribution line");
} else {
  const cells = capabilities * competitors;
  const expected = [competitors, capabilities, cells, counts.V, counts["?"], counts["-"], counts["n/a"]];
  const given = stated.slice(1, 8).map(Number);
  const names = ["competitors", "capabilities", "cells", "documented", "unobservable", "absent", "n/a"];
  for (let index = 0; index < expected.length; index += 1) {
    if (given[index] !== expected[index]) problems.push(names[index] + " stated " + given[index] + " but the cells give " + expected[index]);
  }
}
if (counts.other > 0) problems.push(counts.other + " cell(s) use a symbol the distribution does not count");

if (problems.length > 0) {
  console.log("matrix check failed:");
  for (const problem of problems) console.log("  - " + problem);
  process.exit(1);
}
console.log("matrix check ok: " + capabilities + " capabilities x " + competitors + " competitors, distribution agrees");
