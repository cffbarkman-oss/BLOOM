#!/usr/bin/env node
/**
 * Generates docs/package-index.md from the packages themselves.
 *
 * The repository is only useful if an engineer can find the right module without reading 2,000
 * lines of research. The index is generated rather than written so it cannot describe a package
 * that no longer exists, and CI fails if it is stale.
 *
 * Usage: node scripts/index.mjs [--check]
 */

import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { countTests, updateCounts } from "./counts.mjs";
import { renderPackageSections } from "./package-sections.mjs";
import { readmePath as packageReadmePath } from "./package-readmes.mjs";

const ROOT = process.cwd();
const packagesDir = join(ROOT, "packages");

const ledger = JSON.parse(readFileSync(join(ROOT, "docs/claims.json"), "utf8"));
const usedBy = new Map();
for (const item of ledger.items) {
  for (const pkg of item.packages) {
    const list = usedBy.get(pkg) ?? [];
    list.push("#" + item.rank);
    usedBy.set(pkg, list);
  }
}

const { wholePaths } = JSON.parse(readFileSync(join(ROOT, "docs/audit/protected-regions.json"), "utf8"));
const rows = [];
for (const dir of readdirSync(packagesDir).sort()) {
  const manifestPath = join(packagesDir, dir, "package.json");
  if (!existsSync(manifestPath)) continue;
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const deps = Object.keys(manifest.dependencies ?? {}).filter((d) => d.startsWith("@bark/"));
  rows.push({
    manifest,
    name: manifest.name,
    dir,
    readme: packageReadmePath(ROOT, dir, wholePaths),
    description: manifest.description ?? "",
    license: manifest.license ?? "UNKNOWN",
    tests: countTests(join(packagesDir, dir)),
    deps,
    usedBy: usedBy.get(dir) ?? [],
  });
}

const checkOnly = process.argv.includes("--check");
const countProblems = updateCounts({ write: !checkOnly });
if (!checkOnly && countProblems.length > 0) {
  console.error("counts failed:\n  - " + countProblems.join("\n  - "));
  process.exit(1);
}

const readmePath = join(ROOT, "README.md");
const readmeText = existsSync(readmePath) ? readFileSync(readmePath, "utf8") : "";
const tableStart = "<!-- packages:start -->";
const tableEnd = "<!-- packages:end -->";
const renderedTable = [
  tableStart,
  "| Package | What it gives Bark | Runtime deps |",
  "| --- | --- | --- |",
  ...rows.map((row) => "| [" + row.name + "](" + (row.readme.startsWith("docs/") ? row.readme : "packages/" + row.dir) + ") | " + row.description + " | " + (row.deps.length > 0 ? row.deps.join(", ") : "none") + " |"),
  tableEnd,
].join(String.fromCharCode(10));

const missingDescription = rows.filter((r) => r.description.length === 0).map((r) => r.name);

const lines = [
  "# Package index",
  "",
  "Generated from the package manifests, source exports, docs/claims.json and docs/frontier-todos.md",
  "by scripts/index.mjs. Do not edit by hand; run the script. CI fails if this file is stale or",
  "a package has no description.",
  "",
  "Package names link to individual READMEs. Whole-path protected packages use companion",
  "READMEs under docs/packages/ to preserve the protection seals; the package READMEs gate",
  "checks coverage and required sections for both locations.",
  "",
  "## Where to start",
  "",
  "| If you are building... | Use |",
  "| --- | --- |",
  "| a decoder for a Solana program | @bark/solana, then a venue package (pumpfun, pumpswap, bags) |",
  "| a launchpad | @bark/launch (config, fees, reserve, migration, claims, routes) |",
  "| payouts, cashback or referrals | @bark/rewards |",
  "| order state and settlement | @bark/execution |",
  "| a chart | @bark/chart for the data contract, lightweight-charts for rendering |",
  "| an indexer | @bark/stream for the envelope, @bark/solana for decoding |",
  "| a token page | @bark/tokenpage for the view-model |",
  "| an HTTP client or server | @bark/api for the route table and pagination |",
  "| honeypot checks | @bark/simulate |",
  "| latency measurement | @bark/telemetry |",
  "| wallet or market intelligence | @bark/market-intel, @bark/venues |",
  "| detector evaluation | @bark/eval |",
  "| an embeddable widget | @bark/embed |",
  "",
  "## Packages",
  "",
  "| Package | Purpose | Tests | Depends on | Backs ranked items |",
  "| --- | --- | --- | --- | --- |"
];

for (const row of rows) {
  lines.push(
    "| " +
      "[" + row.name + "](../" + row.readme + ")" +
      " | " +
      row.description +
      " | " +
      row.tests +
      " | " +
      (row.deps.length > 0 ? row.deps.join(", ") : "-") +
      " | " +
      (row.usedBy.length > 0 ? row.usedBy.join(", ") : "-") +
      " |"
  );
}

lines.push("");
lines.push("**Totals:** " + rows.length + " packages, " + rows.reduce((s, r) => s + r.tests, 0) + " tests.");
lines.push("");

lines.push(...renderPackageSections(ROOT, rows, readFileSync(join(ROOT, "docs/frontier-todos.md"), "utf8")));

const target = join(ROOT, "docs/package-index.md");
const rendered = lines.join("\n");

if (checkOnly) {
  const problems = [...countProblems];
  if (missingDescription.length > 0) {
    problems.push("packages without a description: " + missingDescription.join(", "));
  }
  if (!existsSync(target) || readFileSync(target, "utf8") !== rendered) {
    problems.push("docs/package-index.md is stale; run node scripts/index.mjs");
  }
  const startIndex = readmeText.indexOf(tableStart);
  const endIndex = readmeText.indexOf(tableEnd);
  if (startIndex < 0 || endIndex < startIndex) {
    problems.push("README.md has no packages block; add the markers");
  } else if (readmeText.slice(startIndex, endIndex + tableEnd.length) !== renderedTable) {
    problems.push("README.md package table is stale; run node scripts/index.mjs");
  }
  if (problems.length > 0) {
    console.error("package index failed:");
    for (const problem of problems) console.error("  - " + problem);
    process.exit(1);
  }
  console.log("package index ok: " + rows.length + " packages");
} else {
  writeFileSync(target, rendered);
  const readmeStart = readmeText.indexOf(tableStart);
  const readmeEnd = readmeText.indexOf(tableEnd);
  if (readmeStart >= 0 && readmeEnd > readmeStart) {
    const updatedReadme = readmeText.slice(0, readmeStart) + renderedTable + readmeText.slice(readmeEnd + tableEnd.length);
    if (updatedReadme !== readmeText) writeFileSync(readmePath, updatedReadme);
    console.log("updated README package table: " + rows.length + " packages");
  }
  console.log("wrote docs/package-index.md: " + rows.length + " packages");
}
