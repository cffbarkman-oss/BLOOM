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

import { existsSync, readFileSync, readdirSync } from "node:fs";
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


// the findings index sentence states a count; it said 51 when there were 75
const indexCount = /All (\d+) findings with the chapter/.exec(text);
if (indexCount === null) {
  errors.push("the findings index has no count sentence");
} else if (Number(indexCount[1]) !== findings.length) {
  errors.push("the findings index says " + indexCount[1] + " but there are " + findings.length);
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


// numbers in prose are claims too: count them against the generated artifacts
const indexText = readFileSync(join(ROOT, "docs/package-index.md"), "utf8");
const totals = indexText.match(/\*\*Totals:\*\* (\d+) packages, (\d+) tests/);
const statedTests = text.match(/(\d+) unit tests/);
if (totals === null) {
  errors.push("docs/package-index.md has no totals line to compare against");
} else if (statedTests !== null && Number(statedTests[1]) !== Number(totals[2])) {
  errors.push("the map claims " + statedTests[1] + " unit tests but the index counts " + totals[2]);
}

const e2eGolden = JSON.parse(readFileSync(join(ROOT, "docs/e2e-golden.json"), "utf8"));
const statedSteps = text.match(/(\d+)-step e2e/);
if (statedSteps !== null && Number(statedSteps[1]) !== e2eGolden.steps.length) {
  errors.push("the map claims a " + statedSteps[1] + "-step e2e but the golden file has " + e2eGolden.steps.length);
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


const statedSystem = text.match(/(\d+)-test system suite/);
if (statedSystem !== null) {
  const integrationTests = readdirSync(join(ROOT, "packages/integration/test"))
    .filter((name) => name.endsWith(".test.ts"))
    .reduce((sum, name) => sum + [...readFileSync(join(ROOT, "packages/integration/test", name), "utf8").matchAll(/^test\(/gm)].length, 0);
  if (Number(statedSystem[1]) !== integrationTests) {
    errors.push("the map claims a " + statedSystem[1] + "-test system suite but found " + integrationTests);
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


// the coverage summary counts must equal the table it summarises
const auditAll = [...((text.split("## Coverage audit")[1] ?? "").split("## Appendix A")[0]).matchAll(/^\| ([^|]+?) \| (Deep|Medium|Shallow|Blocked)[^|]*\| ([^|]*?) \|$/gm)].map((m) => m[2]);
const summary = text.match(/Coverage (?:after \d+ rounds|on \d{4}-\d{2}-\d{2}): (\d+) deep, (\d+) medium, (\d+) shallow, (\d+) blocked of (\d+)\./i);
if (summary === null) {
  errors.push("the coverage summary line is missing or unparseable");
} else {
  const actual = {
    deep: auditAll.filter((d) => d === "Deep").length,
    medium: auditAll.filter((d) => d === "Medium").length,
    shallow: auditAll.filter((d) => d === "Shallow").length,
    blocked: auditAll.filter((d) => d === "Blocked").length,
  };
  const claimed = {
    deep: Number(summary[1]), medium: Number(summary[2]), shallow: Number(summary[3]), blocked: Number(summary[4]), total: Number(summary[5]),
  };
  for (const key of ["deep", "medium", "shallow", "blocked"]) {
    if (claimed[key] !== actual[key]) {
      errors.push("coverage summary says " + claimed[key] + " " + key + " but the table has " + actual[key]);
    }
  }
  if (claimed.total !== auditAll.length) {
    errors.push("coverage summary says " + claimed.total + " targets but the table has " + auditAll.length);
  }
}


// Appendix B states counts that its own table contains
const appendix = text.split("## Appendix B")[1] ?? "";
const sourceRows = [...appendix.matchAll(/^\| (\d{3}|0|gated|dead) \| <([^>]+)> \|$/gm)].map((m) => ({ status: m[1], url: m[2] }));
const sourceClaim = text.match(/Every URL cited in this report\. (\d+) unique sources, re-checked (\d{4}-\d{2}-\d{2})[^:]*: (\d+) resolve, (\d+) bot-gated, (\d+) dead/);
if (sourceClaim === null) {
  errors.push("the Appendix B summary line is missing or unparseable");
} else {
  const claimed = {
    total: Number(sourceClaim[1]),
    date: sourceClaim[2],
    resolve: Number(sourceClaim[3]),
    gated: Number(sourceClaim[4]),
    dead: Number(sourceClaim[5]),
  };
  // classify by range, not by the three codes seen so far: a 502 and a 404 are both dead, and
  // counting them as neither made this check fail on its own bookkeeping twice
  const classify = (status) => {
    if (status === "gated") return "gated";
    if (status === "dead") return "dead";
    const code = Number(status);
    if (!Number.isFinite(code) || code === 0) return "dead";
    if (code >= 200 && code < 400) return "resolve";
    if (code === 401 || code === 403 || code === 429) return "gated";
    return "dead";
  };
  const counts = { resolve: 0, gated: 0, dead: 0 };
  for (const row of sourceRows) counts[classify(row.status)] += 1;
  const resolved = counts.resolve;
  const gated = counts.gated;
  const dead = counts.dead;
  if (claimed.total !== sourceRows.length) {
    errors.push("Appendix B claims " + claimed.total + " sources but lists " + sourceRows.length);
  }
  if (claimed.resolve !== resolved) {
    errors.push("Appendix B claims " + claimed.resolve + " resolve but the table has " + resolved);
  }
  if (claimed.gated !== gated) {
    errors.push("Appendix B claims " + claimed.gated + " gated but the table has " + gated);
  }
  if (claimed.dead !== dead) {
    errors.push("Appendix B claims " + claimed.dead + " dead but the table has " + dead);
  }
  for (const row of sourceRows) {
    if (!/^https?:\/\//.test(row.url)) errors.push("Appendix B row is not a URL: " + row.url);
  }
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

const checkOnly = process.argv.includes("--check");
if (errors.length > 0) {
  console.log("map references failed:");
  for (const error of errors) console.log("  - " + error);
  process.exit(1);
}
console.log(
  "map references ok: " + seen.size + " paths exist, " + new Set(findings).size + " findings all indexed",
);
