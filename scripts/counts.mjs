#!/usr/bin/env node
/**
 * The current counts in the README, map and project summary are derived, not hand-maintained.
 * No test is run here: test counts are source declarations (including TODOs), not pass counts.
 *
 * Usage: node scripts/counts.mjs --write | --check
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSourceRows, classifySourceStatus } from "./source-rows.mjs";

// Shared with the package index so the per-package rows and the prose use the same convention.
export function workspaceDirectories(root) {
  return ["packages", "apps"].filter(base => existsSync(join(root, base))).flatMap(base =>
    readdirSync(join(root, base)).sort().map(dir => join(base, dir))
      .filter(path => existsSync(join(root, path, "package.json"))));
}

export function countTests(packageDir) {
  const testDir = join(packageDir, "test");
  if (!existsSync(testDir)) return 0;
  return readdirSync(testDir).filter((file) => file.endsWith(".test.ts"))
    .reduce((sum, file) => sum + (readFileSync(join(testDir, file), "utf8")
      .match(/^test(?:\.(?:todo|skip|only))?\(/gm) ?? []).length, 0);
}

function replaceCount(text, pattern, replacement, label) {
  const matches = [...text.matchAll(new RegExp(pattern.source, pattern.flags + "g"))];
  if (matches.length !== 1) throw new Error("expected exactly one " + label + ", found " + matches.length);
  return text.replace(pattern, replacement);
}

function renderSourceSummary(mapText) {
  const rows = parseSourceRows(mapText);
  const counts = { resolve: 0, gated: 0, dead: 0 };
  for (const row of rows) counts[classifySourceStatus(row.status)] += 1;
  return replaceCount(mapText, /Every URL cited in this report\. \d+ unique sources, last-checked dates in the table: \d+ resolve, \d+ bot-gated, \d+ dead/,
    `Every URL cited in this report. ${rows.length} unique sources, last-checked dates in the table: ${counts.resolve} resolve, ${counts.gated} bot-gated, ${counts.dead} dead`,
    "Appendix B count sentence");
}

// Called by the standalone offline source gate as well as the all-docs count generator.
export function sourceSummaryProblems(mapText) {
  try {
    return renderSourceSummary(mapText) === mapText ? [] : ["Appendix B counts are stale; run node scripts/counts.mjs --write"];
  } catch (error) {
    return [error.message];
  }
}

function renderMatrixSummary(mapText) {
  const start = mapText.indexOf("## 2. Capability matrix");
  if (start < 0) throw new Error("matrix section missing");
  const tableStart = mapText.indexOf("| Capability |", start);
  if (tableStart < 0) throw new Error("matrix header row missing");
  const block = [];
  for (const line of mapText.slice(tableStart).split("\n")) {
    if (!line.startsWith("|")) break;
    block.push(line);
  }
  if (block.length < 3) throw new Error("matrix table missing");
  const competitors = block[0].split("|").slice(1, -1).length - 2;
  const capabilities = block.length - 2;
  const count = { V: 0, "?": 0, "-": 0, "n/a": 0 };
  for (const line of block.slice(2)) {
    const cells = line.split("|").slice(2, -2).map((value) => value.trim());
    if (cells.length !== competitors) throw new Error("matrix row length does not match the header");
    for (const cell of cells) {
      if (cell.startsWith("V")) count.V += 1;
      else if (cell.startsWith("?")) count["?"] += 1;
      else if (cell.startsWith("-")) count["-"] += 1;
      else if (cell === "n/a") count["n/a"] += 1;
      else throw new Error("matrix cell uses a symbol the distribution does not count: " + cell);
    }
  }
  return replaceCount(mapText,
    /Across \d+ competitors and \d+ capabilities: \d+ cells, \d+ documented \(V\), \d+ unobservable \(\?\), \d+ absent \(-\), \d+ n\/a\. The unobservable count is the honest part: \d+ cells/,
    `Across ${competitors} competitors and ${capabilities} capabilities: ${competitors * capabilities} cells, ${count.V} documented (V), ${count["?"]} unobservable (?), ${count["-"]} absent (-), ${count["n/a"]} n/a. The unobservable count is the honest part: ${count["?"]} cells`,
    "matrix distribution sentence");
}

export function matrixSummaryProblems(mapText) {
  try {
    return renderMatrixSummary(mapText) === mapText ? [] : ["matrix distribution is stale; run node scripts/counts.mjs --write"];
  } catch (error) {
    return [error.message];
  }
}

export function updateCounts({ root = process.cwd(), write = false, paths } = {}) {
  try {
    const files = new Map();
    const read = (path) => readFileSync(join(root, path), "utf8");
    const json = (path) => JSON.parse(read(path));
    const generate = (path, render) => {
      const original = read(path);
      files.set(path, { original, rendered: render(original) });
    };
    const packageDirs = workspaceDirectories(root).map(path => join(root, path));
    const packages = packageDirs.length;
    const tests = packageDirs.reduce((sum, dir) => sum + countTests(dir), 0);
    const systemTests = countTests(join(root, "packages/integration"));
    const e2eSteps = json("docs/e2e-golden.json").steps.length;
    const mapPath = "docs/research/bark-map.md";
    const mapText = read(mapPath);
    const findings = (mapText.match(/^### F\d+(?: — | - )/gm) ?? []).length;
    const coverageSection = mapText.split("## Coverage audit")[1]?.split("## Appendix A")[0];
    if (coverageSection === undefined) throw new Error("coverage audit section missing");
    const auditRows = [...coverageSection.matchAll(/^\| ([^|]+?) \| (Deep|Medium|Shallow|Blocked)[^|]*\| ([^|]*?) \|$/gm)].map((m) => m[2]);
    if (auditRows.length === 0) throw new Error("coverage audit has no target rows");
    const coverage = (depth) => auditRows.filter((row) => row === depth).length;

    generate(mapPath, (text) => {
      text = replaceCount(text, /All \d+ findings with the chapter/, `All ${findings} findings with the chapter`, "findings index count sentence");
      text = replaceCount(text, /\*\*\d+ unit tests\*\*/, `**${tests} unit tests**`, "map unit test count");
      text = replaceCount(text, /\d+-test system suite/, `${systemTests}-test system suite`, "map system suite count");
      text = replaceCount(text, /\d+-step e2e/, `${e2eSteps}-step e2e`, "map e2e step count");
      text = replaceCount(text,
        /(Coverage (?:after \d+ rounds|on \d{4}-\d{2}-\d{2})): \d+ deep, \d+ medium, \d+ shallow, \d+ blocked of \d+\./i,
        (_match, prefix) => `${prefix}: ${coverage("Deep")} deep, ${coverage("Medium")} medium, ${coverage("Shallow")} shallow, ${coverage("Blocked")} blocked of ${auditRows.length}.`,
        "coverage summary");
      text = renderMatrixSummary(text);
      return renderSourceSummary(text);
    });
    if (paths === undefined || paths.includes("README.md")) generate("README.md", (text) => replaceCount(text, /All \d+ tests run offline/, `All ${tests} tests run offline`, "README test count"));
    if (paths === undefined || paths.includes("docs/architecture.md")) generate("docs/architecture.md", (text) => replaceCount(text, /\*\*\d+ tests, no network\*\*/, `**${tests} tests, no network**`, "architecture test count"));

    if (paths === undefined || paths.includes("docs/state-of-the-project.md")) {
      // Count the rendered map's actual lines, not the length of a previous snapshot.
      const renderedMap = files.get(mapPath).rendered;
      const mapLines = renderedMap.split("\n").length - (renderedMap.endsWith("\n") ? 1 : 0);
      const claimItems = json("docs/claims.json").items;
      const claims = (status) => claimItems.filter((item) => item.status === status).length;
      const routePaths = Object.keys(json("docs/surfaces.json").routes);
      const launchpadRoutes = routePaths.filter((path) => path.startsWith("/launchpad/")).length;
      const marketRoutes = routePaths.filter((path) => path.startsWith("/market/") || path.startsWith("/v1/market/")).length;
      const intelRoutes = routePaths.filter((path) => path.startsWith("/intel/")).length;
      const legacyRoutes = routePaths.length - launchpadRoutes - marketRoutes - intelRoutes;
      generate("docs/state-of-the-project.md", (text) => {
        text = replaceCount(text, /\*\*\d+ findings, [\d,]+ lines/, `**${findings} findings, ${mapLines.toLocaleString("en-US")} lines`, "state findings and map lines");
        text = replaceCount(text, /coverage audit of all \d+ targets/, `coverage audit of all ${auditRows.length} targets`, "state coverage count");
        text = replaceCount(text, /\*\*\d+ packages and \d+ tests\*\*/, `**${packages} packages and ${tests} tests**`, "state package and test counts");
        text = replaceCount(text, /\d+ legacy routes; \d+ launchpad scaffold routes(?: and|,) \d+ marketplace\/listing routes(?:, and \d+ intelligence read routes)?/, `${legacyRoutes} legacy routes; ${launchpadRoutes} launchpad scaffold routes, ${marketRoutes} marketplace/listing routes, and ${intelRoutes} intelligence read routes`, "state route counts");
        text = replaceCount(text, /(`scripts\/e2e\.mjs`, )\d+ steps/, (_match, prefix) => `${prefix}${e2eSteps} steps`, "state read path e2e count");
        text = replaceCount(text, /splits the \d+ ranked items into \*\*\d+ built, \d+ partial-code, \d+ partial-deploy and\n\d+ partial-human\*\*/, `splits the ${claimItems.length} ranked items into **${claims("built")} built, ${claims("partial-code")} partial-code, ${claims("partial-deploy")} partial-deploy and\n${claims("partial-human")} partial-human**`, "state ledger counts");
        text = replaceCount(text, /(npm run typecheck\s+# all )\d+ package projects/, (_match, prefix) => `${prefix}${packages} package projects`, "state typecheck package count");
        text = replaceCount(text, /(npm test\s+# )\d+ tests/, (_match, prefix) => `${prefix}${tests} tests`, "state test command count");
        text = replaceCount(text, /(npm run test:system\s+# the seams, )\d+ tests/, (_match, prefix) => `${prefix}${systemTests} tests`, "state system test command count");
        return replaceCount(text, /(node scripts\/e2e\.mjs\s+# )\d+ steps/, (_match, prefix) => `${prefix}${e2eSteps} steps`, "state e2e command count");
      });

    }
    const changed = [...files].filter(([path, { original, rendered }]) =>
      (paths === undefined || paths.includes(path)) && original !== rendered);
    if (write) {
      // Render and validate all documents before writing any; a malformed template is a failure.
      for (const [path, { rendered }] of changed) writeFileSync(join(root, path), rendered);
      return [];
    }
    return changed.map(([path]) => path + " has stale counts; run node scripts/counts.mjs --write");
  } catch (error) {
    return [error.message];
  }
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const mode = process.argv.slice(2);
  if (mode.length !== 1 || !["--write", "--check"].includes(mode[0])) {
    console.error("usage: node scripts/counts.mjs --write | --check");
    process.exitCode = 2;
  } else {
    const problems = updateCounts({ write: mode[0] === "--write" });
    if (problems.length > 0) {
      console.error("counts failed:\n  - " + problems.join("\n  - "));
      process.exitCode = 1;
    } else {
      console.log(mode[0] === "--write" ? "counts regenerated" : "counts ok: generated counts match the source data");
    }
  }
}
