#!/usr/bin/env node
/**
 * The claim ledger.
 *
 * "We shipped 8 of 25" written from memory is a claim. This script turns it into a check: every
 * item marked built must name a package that exists and contain at least one test. Anything else
 * fails CI.
 *
 * Usage: node scripts/claims.mjs [--check]
 *
 * Without --check it writes docs/claims.md and prints the errors as warnings. With --check it writes
 * nothing and exits 1 on any error.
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

function testNames(pkg) {
  const dir = join(ROOT, "packages", pkg, "test");
  if (!existsSync(dir)) return [];
  const names = [];
  for (const file of readdirSync(dir)) {
    if (!file.endsWith(".test.ts")) continue;
    const source = readFileSync(join(dir, file), "utf8");
    for (const match of source.matchAll(/^test\("([^"]+)"/gm)) names.push(match[1]);
  }
  return names;
}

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

/**
 * Every status makes a claim about a package, so every status is checked.
 *
 * "built but untested" was the only rule for twenty rounds, which left the fourteen partial items
 * free to cite a module that had been renamed or a package that had moved. A stale evidence line is
 * a claim that was true once.
 */
const MIN_EVIDENCE_LENGTH = 20;

for (const item of ledger.items) {
  if (!STATUSES.has(item.status)) {
    errors.push("item " + item.rank + ": unknown status " + item.status);
    continue;
  }
  let tests = 0;
  const available = [];
  for (const pkg of item.packages) {
    if (!existsSync(join(ROOT, "packages", pkg))) {
      errors.push("item " + item.rank + ": package " + pkg + " does not exist");
      continue;
    }
    tests += countTests(pkg);
    available.push(...testNames(pkg));
  }
  if (item.status === "built" && item.packages.length > 0 && tests === 0) {
    errors.push("item " + item.rank + " (" + item.title + "): marked built but its packages have no tests");
  }
  if (item.status === "built" && item.packages.length === 0) {
    errors.push("item " + item.rank + " (" + item.title + "): marked built but names no package");
  }

  // every status except prose and deferred claims code exists, so every one cites its test
  if (item.status !== "prose" && item.status !== "deferred") {
    if (!Array.isArray(item.tests) || item.tests.length === 0) {
      errors.push("item " + item.rank + " (" + item.title + "): " + item.status + " but cites no test name");
    } else {
      for (const cited of item.tests) {
        if (!available.includes(cited)) {
          errors.push("item " + item.rank + ": cited test not found in its packages: " + cited);
        }
      }
    }
  }

  // a partial item still claims code exists, so it must name at least one real package
  if (item.status !== "prose" && item.status !== "deferred" && item.packages.length === 0) {
    errors.push("item " + item.rank + " (" + item.title + "): " + item.status + " but names no package");
  }
  if ((item.evidence ?? "").trim().length < MIN_EVIDENCE_LENGTH) {
    errors.push("item " + item.rank + " (" + item.title + "): evidence is too short to be checkable");
  }

  // every path the evidence cites must exist: a renamed module leaves a dangling claim behind
  for (const match of (item.evidence ?? "").matchAll(/\b(packages\/[a-z-]+|docs\/[a-z-]+\.md)\b/g)) {
    if (!existsSync(join(ROOT, match[1]))) {
      errors.push("item " + item.rank + ": evidence cites " + match[1] + ", which does not exist");
    }
  }
  rows.push({ ...item, testCount: tests, tests: item.tests });
}

// ranks are the document's ordering; a gap or a duplicate makes "item 17" ambiguous
const ranks = new Set();
for (const item of ledger.items) {
  if (ranks.has(item.rank)) errors.push("duplicate rank " + item.rank);
  ranks.add(item.rank);
}
for (let rank = 1; rank <= 25; rank += 1) {
  if (!ranks.has(rank)) errors.push("missing rank " + rank);
}

const counts = {};
for (const row of rows) counts[row.status] = (counts[row.status] ?? 0) + 1;

const lines = [
  "# The claim ledger",
  "",
  "Generated from docs/claims.json by scripts/claims.mjs. Do not edit by hand.",
  "",
  "**Every item cites by name the test that justifies it**, and the citation is checked against the",
  "test files: a built item needs its test to pass the claim, a partial item needs one to prove the",
  "code it says exists; every item marked **built** must also name a package that exists and contains",
  "at least one test;",
  "every partial item must name a real package and evidence long enough to check; and any",
  "**packages/...** or **docs/...** path cited in evidence must exist. Ranks must run 1-25 with no",
  "gaps or duplicates.",
  "",
  "Partial statuses name **who unblocks them**: partial-code needs engineering, partial-deploy",
  "needs a credential or a running system, partial-human needs a person to label or decide.",
  "",
  "| # | Item | Status | Tests | Cited test | Evidence |",
  "| --- | --- | --- | --- | --- | --- |"
];
for (const row of rows) {
  const cited = Array.isArray(row.tests) && row.tests.length > 0 ? row.tests[0] : "-";
  lines.push(
    "| " + row.rank + " | " + row.title + " | " + row.status + " | " + (row.testCount || "-") + " | " + cited + " | " + row.evidence + " |",
  );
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

// --check only reads. Its verdict comes from docs/claims.json and the test sources above, never from
// docs/claims.md, so rewriting that file in check mode changed no verdict and left every check run
// with a dirty tree (ci-19). scripts/selftest.mjs pins this.
if (process.argv.includes("--check")) {
  if (errors.length > 0) {
    console.error("claim ledger failed:");
    for (const error of errors) console.error("  - " + error);
    process.exit(1);
  }
  console.log("claim ledger ok: " + summary + " of " + rows.length);
} else {
  writeFileSync(join(ROOT, "docs/claims.md"), lines.join("\n"));
  console.log("wrote docs/claims.md: " + summary + " of " + rows.length);
  for (const error of errors) console.log("  warning:", error);
}
