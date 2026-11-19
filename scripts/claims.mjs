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

/**
 * Status vocabulary.
 *
 * "partial" conflated two different blockers: code that does not exist yet, and code that exists but
 * cannot run without a credential, a validator or a deployment. Those need different people, so the
 * ledger names them separately.
 */
const STATUSES = new Set(["built", "partial-code", "partial-deploy", "partial-human", "prose", "deferred"]);

const MEANING = {
  built: "code exists, tested, and needs nothing external",
  "partial-code": "needs more engineering",
  "partial-deploy": "needs a credential, validator or deployment",
  "partial-human": "needs human labelling or judgement",
  prose: "specified only",
  deferred: "deliberately not started",
};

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

const counts = {};
for (const row of rows) counts[row.status] = (counts[row.status] ?? 0) + 1;

const lines = [
  "# The claim ledger",
  "",
  "Generated from docs/claims.json by scripts/claims.mjs. Do not edit by hand.",
  "",
  "Every item marked **built** must name a package that exists and contain at least one test;",
  "the CI step fails otherwise. This is the difference between a status report and a claim.",
  "",
  "Partial statuses name **who unblocks them**: partial-code needs engineering, partial-deploy",
  "needs a credential or a running system, partial-human needs a person to label or decide.",
  "",
  "| # | Item | Status | Tests | Evidence |",
  "| --- | --- | --- | --- | --- |"
];
for (const row of rows) {
  lines.push("| " + row.rank + " | " + row.title + " | " + row.status + " | " + (row.tests || "-") + " | " + row.evidence + " |");
}
lines.push("");
const summary = Object.entries(counts)
  .sort((a, b) => a[0].localeCompare(b[0]))
  .map(([status, count]) => count + " " + status)
  .join(", ");
lines.push("**Totals:** " + summary + " of " + rows.length + " ranked items.");
lines.push("");
lines.push("| Status | Meaning | Count |");
lines.push("| --- | --- | --- |");
for (const [status, meaning] of Object.entries(MEANING)) {
  if (counts[status] === undefined) continue;
  lines.push("| " + status + " | " + meaning + " | " + counts[status] + " |");
}
lines.push("");

writeFileSync(join(ROOT, "docs/claims.md"), lines.join("\n"));

if (process.argv.includes("--check")) {
  if (errors.length > 0) {
    console.error("claim ledger failed:");
    for (const error of errors) console.error("  - " + error);
    process.exit(1);
  }
  console.log("claim ledger ok: " + summary + " of " + rows.length);
} else {
  console.log("wrote docs/claims.md: " + counts.built + " built, " + counts.partial + " partial, " + counts.prose + " prose");
  for (const error of errors) console.log("  warning:", error);
}
