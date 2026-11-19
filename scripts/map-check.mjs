#!/usr/bin/env node
/**
 * The map's references, checked.
 *
 * docs/research/bark-map.md names files, packages and scripts constantly - "docs/pnl.md",
 * "packages/runner", "scripts/claims.mjs". Nothing verified those paths exist, so a rename leaves the
 * report describing code that moved, which is the same failure the claim ledger had before its
 * citations were checked.
 *
 * Two checks:
 *   1. every docs/…, packages/… or scripts/… path named in the map exists
 *   2. every finding (### Fnn) appears as a row in the Findings index
 *
 * Usage: node scripts/map-check.mjs [--check]
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const MAP = "docs/research/bark-map.md";
const text = readFileSync(join(ROOT, MAP), "utf8");

const errors = [];
const seen = new Set();

// paths appear in prose, in code fences and in table cells; trailing punctuation is stripped
for (const match of text.matchAll(/(?:^|[\s`'"([])((?:docs|packages|scripts)\/[A-Za-z0-9._/-]+)/gm)) {
  let path = match[1];
  path = path.replace(/[.,;:)\]]+$/, "");
  if (path.endsWith("/")) path = path.slice(0, -1);
  if (seen.has(path)) continue;
  seen.add(path);
  // a path with no extension may be a package directory or a directory reference
  if (!existsSync(join(ROOT, path))) {
    errors.push("missing path: " + path);
  }
}

// findings and their index rows
const findings = [...text.matchAll(/^### (F\d+) — |^### (F\d+) - /gm)].map((m) => m[1] ?? m[2]);
const indexRows = new Set([...text.matchAll(/^\| (F\d+) \|/gm)].map((m) => m[1]));
for (const finding of new Set(findings)) {
  if (!indexRows.has(finding)) errors.push("finding " + finding + " has no row in the Findings index");
}
for (const row of indexRows) {
  if (!findings.includes(row)) errors.push("index row " + row + " has no finding");
}


// the ranked table is a claim about the ledger, so it is checked against it
const ledger = JSON.parse(readFileSync(join(ROOT, "docs/claims.json"), "utf8"));
const byRank = new Map(ledger.items.map((item) => [item.rank, item]));
const rankRows = [...text.matchAll(/^\| (\d+) \| ([^|]+?) \| #(\d+) \| ([^|]+?) \|/gm)].map((m) => ({
  position: Number(m[1]),
  name: m[2].trim(),
  rank: Number(m[3]),
  claimed: m[4].trim(),
}));

const compatible = (claimed, actual) => {
  if (claimed.startsWith("built")) return actual === "built";
  if (claimed === "partial-deploy") return actual === "partial-deploy";
  if (claimed === "partial-code") return actual === "partial-code";
  if (claimed === "partial-human") return actual === "partial-human";
  if (claimed === "partial") return actual.startsWith("partial-");
  return false;
};

if (rankRows.length !== 25) {
  errors.push("the ranked table has " + rankRows.length + " rows, not 25");
}
const positions = new Set();
for (const row of rankRows) {
  if (positions.has(row.position)) errors.push("rank position " + row.position + " appears twice");
  positions.add(row.position);
  const item = byRank.get(row.rank);
  if (item === undefined) {
    errors.push("ranked row " + row.position + " names ledger item #" + row.rank + ", which does not exist");
    continue;
  }
  if (!compatible(row.claimed, item.status)) {
    errors.push(
      "ranked row " + row.position + " (" + row.name + ") says " + row.claimed +
        " but the ledger says " + item.status,
    );
  }
}
for (let position = 1; position <= 25; position += 1) {
  if (!positions.has(position)) errors.push("rank position " + position + " is missing from the table");
}

const checkOnly = process.argv.includes("--check");
if (errors.length > 0) {
  console.log("map references failed:");
  for (const error of errors) console.log("  - " + error);
  process.exit(1);
}
console.log(
  "map references ok: " + seen.size + " paths exist, " + new Set(findings).size + " findings all indexed",
);
