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
import { updateCounts } from "./counts.mjs";

const ROOT = process.cwd();
const MAP = "docs/research/bark-map.md";
const text = readFileSync(join(ROOT, MAP), "utf8");

const errors = updateCounts({ paths: [MAP] });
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
const indexRowList = [...text.matchAll(/^\| (F\d+) \|/gm)].map((m) => m[1]);
const indexRows = new Set(indexRowList);
// a Set hides duplicates, which is exactly the failure a hand-maintained index has: an entry added
// twice reads as one, and a finding deleted twice reads as none
if (new Set(findings).size !== findings.length) {
  const repeated = findings.filter((id, index) => findings.indexOf(id) !== index);
  errors.push("a finding heading is repeated: " + repeated[0]);
}
const repeatedRows = indexRowList.filter((id, index) => indexRowList.indexOf(id) !== index);
if (repeatedRows.length > 0) errors.push("the findings index repeats " + repeatedRows[0]);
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


// The generated index is checked by index.mjs; this standalone gate also makes sure its total
// agrees with the map. Counts themselves are derived from package sources by counts.mjs.
const indexPath = join(ROOT, "docs/package-index.md");
const totals = existsSync(indexPath) ? readFileSync(indexPath, "utf8").match(/\*\*Totals:\*\* (\d+) packages, (\d+) tests/) : null;
const statedTests = text.match(/\*\*(\d+) unit tests\*\*/);
if (totals === null) {
  errors.push("docs/package-index.md has no totals line to compare against");
} else if (statedTests !== null && Number(statedTests[1]) !== Number(totals[2])) {
  errors.push("the map and generated package index disagree on the test total; regenerate with node scripts/index.mjs");
}

// every rank the build plan routes must exist, and nothing in the blocked list may be built
const planSection = text.split("## 4. Build plan")[1]?.split("## 5.")[0] ?? "";
const planRanks = new Set([...planSection.matchAll(/#(\d+)/g)].map((m) => Number(m[1])));
for (const rank of planRanks) {
  if (!byRank.has(rank)) errors.push("the build plan routes #" + rank + ", which is not a ledger item");
}
const blockedRows = [...planSection.matchAll(/^\| ([^|]*#\d+[^|]*) \|/gm)].map((m) => m[1]);
for (const row of blockedRows) {
  for (const match of row.matchAll(/#(\d+)/g)) {
    const item = byRank.get(Number(match[1]));
    if (item !== undefined && item.status === "built") {
      errors.push("the build plan lists #" + item.rank + " (" + item.title + ") as blocked, but the ledger says built");
    }
  }
}


// the capability matrix: every column is an audited target, every cell a known symbol
const matrixSection = text.indexOf("## 2. Capability matrix");
const matrixStart = matrixSection < 0 ? -1 : text.indexOf("| Capability |", matrixSection);
if (matrixStart < 0) {
  errors.push("the capability matrix header is missing");
} else {
  const matrixBlock = [];
  for (const line of text.slice(matrixStart).split("\n")) {
    if (!line.startsWith("|")) break;
    matrixBlock.push(line);
  }
  if (matrixBlock.length < 20) errors.push("the capability matrix has " + matrixBlock.length + " rows; expected at least 20");
  const header = matrixBlock[0].split("|").slice(1, -1).map((cell) => cell.trim());
  const columns = header.slice(1, -1); // last column is Bark
  const auditSection = text.split("## Coverage audit")[1]?.split("## Appendix A")[0] ?? "";
  for (const column of columns) {
    if (!auditSection.includes(column)) {
      errors.push("matrix column '" + column + "' does not appear in the coverage audit");
    }
  }
  // a cell is a state, or a state with a parenthetical qualifier; anything else is a typo
  const allowed = (cell) =>
    /^(V|O|\?|-|—|n\/a|deferred)$/.test(cell) ||
    /^(V|O|-) \(.*\)$/.test(cell) ||
    /^(BUILT( \(.*\))?|partial( \(.*\))?|not built)$/.test(cell);
  for (const line of matrixBlock.slice(2)) {
    const cells = line.split("|").slice(1, -1).map((cell) => cell.trim());
    if (cells.length !== header.length) {
      errors.push("matrix row '" + (cells[0] ?? "?") + "' has " + cells.length + " cells, header has " + header.length);
      continue;
    }
    for (const cell of cells.slice(1)) {
      if (!allowed(cell)) errors.push("matrix cell '" + cell + "' in row '" + cells[0] + "' is not a known symbol");
    }
  }
}


// the coverage audit's depth labels are claims about the findings behind them
const auditRows = [...((text.split("## Coverage audit")[1] ?? "").split("## Appendix A")[0]).matchAll(/^\| ([^|]+?) \| (Deep|Medium|Shallow|Blocked) - [^|]*\| ([^|]+?) \|$/gm)].map((m) => ({
  target: m[1].trim(),
  depth: m[2],
  cites: [...m[3].matchAll(/F\d+/g)].map((c) => c[0]),
}));
for (const row of auditRows) {
  const known = row.cites.filter((cite) => findings.includes(cite));
  if (row.cites.length === 0 && row.depth !== "Blocked") {
    errors.push("audit row '" + row.target + "' cites no finding");
  }
  for (const cite of row.cites) {
    if (!findings.includes(cite)) errors.push("audit row '" + row.target + "' cites " + cite + ", which is not a finding");
  }
  // depth itself is judgement; what a row cites, and whether it cites anything, is fact
  if (row.cites.length === 0 && row.depth !== "Blocked") {
    errors.push("audit row '" + row.target + "' is " + row.depth + " but cites no finding; either cite one or call it Blocked");
  }
}
if (auditRows.length < 25) {
  errors.push("the coverage audit has " + auditRows.length + " rows; the brief names 29 targets");
}


// the open-questions table: answered rows must point at a finding that exists
const questionsSection = text.split("## 5. Open questions")[1]?.split("## Final synthesis")[0] ?? "";
const questionRows = [...questionsSection.matchAll(/^\| ([^|]+?) \| ([^|]+?) \| ([^|]+?) \|$/gm)].map((m) => ({
  question: m[1].trim(),
  status: m[2].trim().replace(/\*\*/g, ""),
  answer: m[3].trim(),
}));
const statusVocabulary = /^(Answered.*|Partly answered|Framed, not decided|Still open)$/;
for (const row of questionRows) {
  if (row.question === "Question from round 1" || row.question === "---" || row.status === "---") continue;
  if (!statusVocabulary.test(row.status)) {
    errors.push("open question '" + row.question + "' has an unknown status: " + row.status);
  }
  const cites = [...row.answer.matchAll(/F\d+/g)].map((c) => c[0]);
  for (const cite of cites) {
    if (!findings.includes(cite)) {
      errors.push("open question '" + row.question + "' cites " + cite + ", which is not a finding");
    }
  }
  if (row.status.startsWith("Answered") && cites.length === 0) {
    errors.push("open question '" + row.question + "' is answered but cites no finding");
  }
}
if (questionRows.length < 10) {
  errors.push("the open-questions table has only " + questionRows.length + " rows");
}


// every gap is an argument, and an argument without evidence is an opinion
const gapsSection = text.split("## 3. Gaps no competitor")[1]?.split("## 4. Build plan")[0] ?? "";
const gapBlocks = gapsSection.split(/^\d+\. /m).slice(1);
if (gapBlocks.length < 4) {
  errors.push("the gaps section has " + gapBlocks.length + " numbered gaps; expected at least four");
}
gapBlocks.forEach((block, index) => {
  const cites = [...block.matchAll(/F\d+/g)].map((c) => c[0]);
  const title = block.split("**")[1] ?? block.slice(0, 40);
  if (cites.length === 0) {
    errors.push("gap " + (index + 1) + " ('" + title.trim() + "') cites no finding");
  }
  for (const cite of cites) {
    if (!findings.includes(cite)) {
      errors.push("gap " + (index + 1) + " cites " + cite + ", which is not a finding");
    }
  }
});

if (errors.length > 0) {
  console.log("map references failed:");
  for (const error of errors) console.log("  - " + error);
  process.exit(1);
}
console.log(
  "map references ok: " + seen.size + " paths exist, " + new Set(findings).size + " findings all indexed",
);
