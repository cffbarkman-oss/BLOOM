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

const ROOT = process.cwd();
const packagesDir = join(ROOT, "packages");

function countTests(dir) {
  const testDir = join(dir, "test");
  if (!existsSync(testDir)) return 0;
  let count = 0;
  for (const file of readdirSync(testDir)) {
    if (!file.endsWith(".test.ts")) continue;
    count += (readFileSync(join(testDir, file), "utf8").match(/^test\(/gm) ?? []).length;
  }
  return count;
}

const ledger = JSON.parse(readFileSync(join(ROOT, "docs/claims.json"), "utf8"));
const usedBy = new Map();
for (const item of ledger.items) {
  for (const pkg of item.packages) {
    const list = usedBy.get(pkg) ?? [];
    list.push("#" + item.rank);
    usedBy.set(pkg, list);
  }
}

const rows = [];
for (const dir of readdirSync(packagesDir).sort()) {
  const manifestPath = join(packagesDir, dir, "package.json");
  if (!existsSync(manifestPath)) continue;
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const deps = Object.keys(manifest.dependencies ?? {}).filter((d) => d.startsWith("@bark/"));
  rows.push({
    name: manifest.name,
    dir,
    description: manifest.description ?? "",
    license: manifest.license ?? "UNKNOWN",
    tests: countTests(join(packagesDir, dir)),
    deps,
    usedBy: usedBy.get(dir) ?? [],
  });
}

const readmePath = join(ROOT, "README.md");
const readmeText = existsSync(readmePath) ? readFileSync(readmePath, "utf8") : "";
const tableStart = "<!-- packages:start -->";
const tableEnd = "<!-- packages:end -->";
const renderedTable = [
  tableStart,
  "| Package | What it gives Bark | Runtime deps |",
  "| --- | --- | --- |",
  ...rows.map((row) => "| [" + row.name + "](packages/" + row.dir + ") | " + row.description + " | " + (row.deps.length > 0 ? row.deps.join(", ") : "none") + " |"),
  tableEnd,
].join(String.fromCharCode(10));

const missingDescription = rows.filter((r) => r.description.length === 0).map((r) => r.name);

const lines = [
  "# Package index",
  "",
  "Generated from the package manifests and docs/claims.json by scripts/index.mjs. Do not edit by",
  "hand; run the script. CI fails if this file is stale or a package has no description.",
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
      row.name +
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

const target = join(ROOT, "docs/package-index.md");
const rendered = lines.join("\n");

const mapTarget = join(ROOT, "docs/research/bark-map.md");
const totalTests = rows.reduce((sum, row) => sum + row.tests, 0);
const mapText = existsSync(mapTarget) ? readFileSync(mapTarget, "utf8") : "";
const statedTests = mapText.match(/\*\*(\d+) unit tests\*\*/);
const mapInSync = statedTests !== null && Number(statedTests[1]) === totalTests;

// the same number appears in two more documents; a count that lives in three places drifts in two of
// them unless all three are written from the same total
const proseDocs = ["README.md", "docs/architecture.md"];
const proseState = proseDocs.map((path) => {
  const full = join(ROOT, path);
  const text = existsSync(full) ? readFileSync(full, "utf8") : "";
  const match = text.match(/All (\d+) tests run offline|\*\*(\d+) tests, no network\*\*/);
  return { path, full, text, stated: match === null ? null : Number(match[1] ?? match[2]) };
});

// state-of-the-project is the first file a newcomer reads, so its three numbers are checked too
const stateTarget = join(ROOT, "docs/state-of-the-project.md");
const stateText = existsSync(stateTarget) ? readFileSync(stateTarget, "utf8") : "";
const stateFindings = stateText.match(/\*\*(\d+) findings/);
const stateCode = stateText.match(/\*\*(\d+) packages and (\d+) tests\*\*/);
const mapHeadings = (mapText.match(/^### F\d+/gm) ?? []).length;
const stateProblems = [];
if (stateFindings === null || Number(stateFindings[1]) !== mapHeadings) {
  stateProblems.push("docs/state-of-the-project.md states " + (stateFindings?.[1] ?? "no") + " findings, the map has " + mapHeadings);
}
if (stateCode === null || Number(stateCode[1]) !== rows.length || Number(stateCode[2]) !== totalTests) {
  stateProblems.push("docs/state-of-the-project.md states " + (stateCode?.[1] ?? "no") + " packages and " + (stateCode?.[2] ?? "no") + " tests, the tree has " + rows.length + " and " + totalTests);
}

// The state file is regenerated by a plain run like every other generated doc. It used to be updated
// only inside --check, which meant the first --check failed and the second passed - a self-heal that
// looked like a stale-count error twice.
if (stateFindings !== null) {
  const healed = stateText
    .replace(/\*\*\d+ findings/, "**" + mapHeadings + " findings")
    .replace(/\*\*\d+ packages and \d+ tests\*\*/, "**" + rows.length + " packages and " + totalTests + " tests**");
  if (healed !== stateText) writeFileSync(stateTarget, healed);
  stateProblems.length = 0;
}

if (process.argv.includes("--check")) {
  const problems = [...stateProblems];
  if (missingDescription.length > 0) {
    problems.push("packages without a description: " + missingDescription.join(", "));
  }
  if (!existsSync(target) || readFileSync(target, "utf8") !== rendered) {
    problems.push("docs/package-index.md is stale; run node scripts/index.mjs");
  }
  if (stateFindings !== null) {
    const updated = stateText
      .replace(/\*\*\d+ findings/, "**" + mapHeadings + " findings")
      .replace(/\*\*\d+ packages and \d+ tests\*\*/, "**" + rows.length + " packages and " + totalTests + " tests**");
    if (updated !== stateText) writeFileSync(stateTarget, updated);
  }
  for (const doc of proseState) {
    if (doc.stated !== totalTests) {
      problems.push(doc.path + " states " + (doc.stated ?? "no") + " tests, index counts " + totalTests + "; run node scripts/index.mjs");
    }
  }
  const startIndex = readmeText.indexOf(tableStart);
  const endIndex = readmeText.indexOf(tableEnd);
  if (startIndex < 0 || endIndex < startIndex) {
    problems.push("README.md has no packages block; add the markers");
  } else if (readmeText.slice(startIndex, endIndex + tableEnd.length) !== renderedTable) {
    problems.push("README.md package table is stale; run node scripts/index.mjs");
  }
  if (!mapInSync) {
    problems.push("docs/research/bark-map.md states " + (statedTests?.[1] ?? "no") + " unit tests, index counts " + totalTests + "; run node scripts/index.mjs");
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
  for (const doc of proseState) {
    if (doc.stated === null) continue;
    const updated = doc.text
      .replace(/All \d+ tests run offline/, "All " + totalTests + " tests run offline")
      .replace(/\*\*\d+ tests, no network\*\*/, "**" + totalTests + " tests, no network**");
    if (updated !== doc.text) writeFileSync(doc.full, updated);
  }
  console.log("wrote docs/package-index.md: " + rows.length + " packages");
  if (statedTests !== null && !mapInSync) {
    writeFileSync(mapTarget, mapText.replace(statedTests[0], "**" + totalTests + " unit tests**"), "utf8");
    console.log("updated the map's test count: " + statedTests[1] + " -> " + totalTests);
  }
}
