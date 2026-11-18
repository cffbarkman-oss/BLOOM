#!/usr/bin/env node
/**
 * The claim ledger.
 *
 * "We shipped 8 of 25" written from memory is a claim. This script turns it into a check: every
 * item marked built must name a package that exists and contain at least one test. Anything else
 * fails CI.
 *
 * Usage: node scripts/claims.mjs [--check]
 */

import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const ledger = JSON.parse(readFileSync(join(ROOT, "docs/claims.json"), "utf8"));

const STATUSES = new Set(["built", "partial", "prose", "deferred"]);

function countTests(pkg) {
  const dir = join(ROOT, "packages", pkg, "test");
  if (!existsSync(dir)) return 0;
  let count = 0;
  for (const file of readdirSync(dir)) {
    if (!file.endsWith(".test.ts")) continue;
    const source = readFileSync(join(dir, file), "utf8");
    count += (source.match(/^test\(/gm) ?? []).length;
  }
  return count;
}

const errors = [];
const rows = [];

for (const item of ledger.items) {
  if (!STATUSES.has(item.status)) {
    errors.push("item " + item.rank + ": unknown status " + item.status);
    continue;
  }
  let tests = 0;
  for (const pkg of item.packages) {
    if (!existsSync(join(ROOT, "packages", pkg))) {
      errors.push("item " + item.rank + ": package " + pkg + " does not exist");
      continue;
    }
    tests += countTests(pkg);
  }
  if (item.status === "built" && item.packages.length > 0 && tests === 0) {
    errors.push("item " + item.rank + " (" + item.title + "): marked built but its packages have no tests");
  }
  if (item.status === "built" && item.packages.length === 0) {
    errors.push("item " + item.rank + " (" + item.title + "): marked built but names no package");
  }
  rows.push({ ...item, tests });
}

const counts = { built: 0, partial: 0, prose: 0, deferred: 0 };
for (const row of rows) counts[row.status] += 1;

const lines = [
  "# The claim ledger",
  "",
  "Generated from docs/claims.json by scripts/claims.mjs. Do not edit by hand.",
  "",
  "Every item marked **built** must name a package that exists and contain at least one test;",
  "the CI step fails otherwise. This is the difference between a status report and a claim.",
  "",
  "| # | Item | Status | Tests | Evidence |",
  "| --- | --- | --- | --- | --- |"
];
for (const row of rows) {
  lines.push("| " + row.rank + " | " + row.title + " | " + row.status + " | " + (row.tests || "-") + " | " + row.evidence + " |");
}
lines.push("");
lines.push("**Totals:** " + counts.built + " built, " + counts.partial + " partial, " + counts.prose + " prose, " + counts.deferred + " deferred of " + rows.length + " ranked items.");
lines.push("");

writeFileSync(join(ROOT, "docs/claims.md"), lines.join("\n"));

if (process.argv.includes("--check")) {
  if (errors.length > 0) {
    console.error("claim ledger failed:");
    for (const error of errors) console.error("  - " + error);
    process.exit(1);
  }
  console.log("claim ledger ok: " + counts.built + " built, " + counts.partial + " partial, " + counts.prose + " prose of " + rows.length);
} else {
  console.log("wrote docs/claims.md: " + counts.built + " built, " + counts.partial + " partial, " + counts.prose + " prose");
  for (const error of errors) console.log("  warning:", error);
}
