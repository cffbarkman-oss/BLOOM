#!/usr/bin/env node
/**
 * Generates docs/package-index.md from the packages themselves.
 *
 * The repository is only useful if an engineer can find the right module without reading 2,000
 * lines of research. The index is generated rather than written so it cannot describe a package
 * that no longer exists, and CI fails if it is stale.
 *
 * Conflict-free registers (docs-registers-conflict-free, 15 Dec 2026): each workspace package or
 * app has one generated fragment, docs/registers.d/<directory>.json, holding its README table
 * row, its package-index row, its declared test count and its package-index section. The
 * aggregates (the README package table and docs/package-index.md) are renderings of the
 * fragments. Every run checks every fragment against the source. On main (see registersMode in
 * counts.mjs) the aggregates must equal the rendering, as before. On a pull request branch they
 * stay as on main: a pull request writes only its packages' fragments, and a change to an
 * aggregate's generated part fails. scripts/registers-refresh.mjs renders the aggregates from the
 * fragments on main after merges. See docs/registers.d/README.md.
 *
 * Usage: node scripts/index.mjs [--check] [--mode=pr|main]
 *   Write mode writes the fragments, and in main mode also the aggregates. --mode overrides the
 *   Git-derived mode (registersMode in counts.mjs).
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { FRAGMENT_DIR, countTests, modeFlag, pullRequestPartProblems, registersDriftNoticeOnly, registersMode, updateCounts, workspaceDirectories } from "./counts.mjs";
import { renderPackageSections } from "./package-sections.mjs";
import { readmePath as packageReadmePath } from "./package-readmes.mjs";

const NL = String.fromCharCode(10);
const TABLE_START = "<!-- packages:start -->";
const TABLE_END = "<!-- packages:end -->";
const FRAGMENT_KEYS = ["generatedBy", "package", "path", "tests", "readmeRow", "indexRow", "section"];
const GENERATED_BY = "node scripts/index.mjs from the package source; do not edit by hand";

/** One row per workspace package or app, from its manifest, tests, README location and the ledger. */
export function packageRows(root) {
  const ledger = JSON.parse(readFileSync(join(root, "docs/claims.json"), "utf8"));
  const usedBy = new Map();
  for (const item of ledger.items) {
    for (const pkg of item.packages) {
      const list = usedBy.get(pkg) ?? [];
      list.push("#" + item.rank);
      usedBy.set(pkg, list);
    }
  }
  const { wholePaths } = JSON.parse(readFileSync(join(root, "docs/audit/protected-regions.json"), "utf8"));
  const rows = [];
  for (const path of workspaceDirectories(root)) {
    const dir = path.split("/")[1];
    const manifestPath = join(root, path, "package.json");
    if (!existsSync(manifestPath)) continue;
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    const deps = Object.keys(manifest.dependencies ?? {});
    rows.push({
      manifest,
      path,
      name: manifest.name,
      dir,
      readme: packageReadmePath(root, dir, wholePaths),
      description: manifest.description ?? "",
      license: manifest.license ?? "UNKNOWN",
      tests: countTests(join(root, path)),
      deps,
      usedBy: usedBy.get(dir) ?? [],
    });
  }
  return rows;
}

const frontierRegistry = root => readFileSync(join(root, "docs/frontier-todos.md"), "utf8");

/** The generated facts of each package, in workspace order (packages, then apps; each sorted). */
export function computeFragments(root, rows = packageRows(root)) {
  const registry = frontierRegistry(root);
  const intro = renderPackageSections(root, [], registry).length;
  const files = new Map();
  return rows.map(row => {
    const file = fragmentPath(row.path);
    if (files.has(file)) throw new Error(file + " would hold both " + files.get(file) + " and " + row.path + "; rename one directory");
    files.set(file, row.path);
    return {
      generatedBy: GENERATED_BY,
      package: row.name,
      path: row.path,
      tests: row.tests,
      readmeRow: "| [" + row.name + "](" + (row.readme.startsWith("docs/") ? row.readme : row.path) + ") | " + row.description + " | " + (row.deps.length > 0 ? row.deps.join(", ") : "none") + " |",
      indexRow: "| [" + row.name + "](../" + row.readme + ") | " + row.description + " | " + row.tests + " | " +
        (row.deps.length > 0 ? row.deps.join(", ") : "-") + " | " + (row.usedBy.length > 0 ? row.usedBy.join(", ") : "-") + " |",
      section: renderPackageSections(root, [row], registry).slice(intro),
    };
  });
}

/** docs/registers.d/<directory>.json, named by the package's directory. */
export function fragmentPath(path) {
  return FRAGMENT_DIR + "/" + path.split("/")[1] + ".json";
}

export function serializeFragment(fragment) {
  return JSON.stringify(Object.fromEntries(FRAGMENT_KEYS.map(key => [key, fragment[key]])), null, 2) + NL;
}

const workspaceOrder = (a, b) => {
  const [baseA, dirA] = a.path.split("/");
  const [baseB, dirB] = b.path.split("/");
  const rank = base => base === "packages" ? 0 : 1;
  return rank(baseA) - rank(baseB) || (dirA < dirB ? -1 : dirA > dirB ? 1 : 0);
};

/**
 * Read and validate the committed fragments. Returns { fragments, problems }; fragments are in
 * workspace order. Anything in the directory but this README and well-formed fragments is a problem.
 */
export function readFragments(root) {
  const dir = join(root, FRAGMENT_DIR);
  const problems = [];
  const fragments = [];
  if (!existsSync(dir)) return { fragments, problems: [FRAGMENT_DIR + "/ is missing; run node scripts/index.mjs"] };
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) {
    const path = FRAGMENT_DIR + "/" + entry.name;
    if (entry.name === "README.md" && entry.isFile()) continue;
    if (!entry.isFile() || !/^[a-z0-9][a-z0-9-]*\.json$/.test(entry.name)) {
      problems.push(path + " is not a package fragment (only <directory>.json files and README.md belong here)");
      continue;
    }
    let fragment;
    try {
      fragment = JSON.parse(readFileSync(join(dir, entry.name), "utf8"));
    } catch {
      problems.push(path + " is not valid JSON; run node scripts/index.mjs");
      continue;
    }
    const valid = fragment !== null && typeof fragment === "object" && !Array.isArray(fragment) &&
      JSON.stringify(Object.keys(fragment)) === JSON.stringify(FRAGMENT_KEYS) &&
      typeof fragment.package === "string" && typeof fragment.path === "string" &&
      /^(?:packages|apps)\/[a-z0-9][a-z0-9-]*$/.test(fragment.path) && fragmentPath(fragment.path) === path &&
      Number.isSafeInteger(fragment.tests) && fragment.tests >= 0 &&
      typeof fragment.readmeRow === "string" && typeof fragment.indexRow === "string" &&
      Array.isArray(fragment.section) && fragment.section.every(line => typeof line === "string");
    if (!valid) {
      problems.push(path + " is malformed; run node scripts/index.mjs");
      continue;
    }
    fragments.push(fragment);
  }
  return { fragments: fragments.sort(workspaceOrder), problems };
}

/** The fragments on disk must be exactly the computed ones: none stale, missing or left over. */
export function fragmentProblems(root, computed) {
  const { fragments, problems } = readFragments(root);
  const onDisk = new Map(fragments.map(fragment => [fragment.path, fragment]));
  for (const fragment of computed) {
    const path = fragmentPath(fragment.path);
    const current = onDisk.get(fragment.path);
    if (current === undefined) {
      if (!problems.some(problem => problem.startsWith(path + " "))) problems.push(path + " is missing for " + fragment.path + "; run node scripts/index.mjs");
    } else if (serializeFragment(current) !== serializeFragment(fragment)) {
      problems.push(path + " is stale; run node scripts/index.mjs");
    }
    onDisk.delete(fragment.path);
  }
  for (const path of onDisk.keys()) problems.push(fragmentPath(path) + " has no package with a manifest at " + path + "; run node scripts/index.mjs");
  return problems;
}

/** The README package table (with its markers) and docs/package-index.md, rendered from fragments. */
export function renderAggregates(root, fragments) {
  const readmeTable = [
    TABLE_START,
    "| Package | What it gives Bark | Runtime deps |",
    "| --- | --- | --- |",
    ...fragments.map(fragment => fragment.readmeRow),
    TABLE_END,
  ].join(NL);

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
    "| --- | --- | --- | --- | --- |",
    ...fragments.map(fragment => fragment.indexRow),
    "",
    "**Totals:** " + fragments.length + " packages, " + fragments.reduce((sum, fragment) => sum + fragment.tests, 0) + " tests.",
    "",
    // The section introduction does not depend on any package.
    ...renderPackageSections(root, [], frontierRegistry(root)),
    ...fragments.flatMap(fragment => fragment.section),
  ];
  return { readmeTable, packageIndex: lines.join(NL) };
}

/** Replace the marked README block; null when the markers are missing. */
export function withReadmeTable(readmeText, readmeTable) {
  const start = readmeText.indexOf(TABLE_START);
  const end = readmeText.indexOf(TABLE_END);
  if (start < 0 || end < start) return null;
  return readmeText.slice(0, start) + readmeTable + readmeText.slice(end + TABLE_END.length);
}

const readmeBlock = text => {
  const start = text.indexOf(TABLE_START);
  const end = text.indexOf(TABLE_END);
  return start < 0 || end < start ? "" : text.slice(start, end + TABLE_END.length);
};

/** Write the aggregates when they differ; returns the paths written. */
export function writeAggregates(root, aggregates) {
  const written = [];
  const target = join(root, "docs/package-index.md");
  if (!existsSync(target) || readFileSync(target, "utf8") !== aggregates.packageIndex) {
    writeFileSync(target, aggregates.packageIndex);
    written.push("docs/package-index.md");
  }
  const readmePath = join(root, "README.md");
  const readmeText = existsSync(readmePath) ? readFileSync(readmePath, "utf8") : "";
  const updated = withReadmeTable(readmeText, aggregates.readmeTable);
  if (updated !== null && updated !== readmeText) {
    writeFileSync(readmePath, updated);
    written.push("README.md");
  }
  return written;
}

/** Write per-package fragments to docs/registers.d/, removing any left-over *.json files. */
export function writeFragments(root, computed) {
  mkdirSync(join(root, FRAGMENT_DIR), { recursive: true });
  const written = [];
  const wanted = new Set();
  for (const fragment of computed) {
    const path = fragmentPath(fragment.path);
    wanted.add(path);
    const full = join(root, path);
    const text = serializeFragment(fragment);
    if (!existsSync(full) || readFileSync(full, "utf8") !== text) {
      writeFileSync(full, text);
      written.push(path);
    }
  }
  for (const entry of readdirSync(join(root, FRAGMENT_DIR))) {
    const path = FRAGMENT_DIR + "/" + entry;
    if (entry.endsWith(".json") && !wanted.has(path)) {
      rmSync(join(root, path));
      written.push(path);
    }
  }
  return written;
}

/** Problems of the two index aggregates in main mode: each must equal the rendering. */
export function aggregateProblems(root, aggregates) {
  const problems = [];
  const target = join(root, "docs/package-index.md");
  if (!existsSync(target) || readFileSync(target, "utf8") !== aggregates.packageIndex) {
    problems.push("docs/package-index.md is stale; run node scripts/index.mjs (on main) or node scripts/registers-refresh.mjs");
  }
  const readmePath = join(root, "README.md");
  const readmeText = existsSync(readmePath) ? readFileSync(readmePath, "utf8") : "";
  const updated = withReadmeTable(readmeText, aggregates.readmeTable);
  if (updated === null) problems.push("README.md has no packages block; add the markers");
  else if (updated !== readmeText) problems.push("README.md package table is stale; run node scripts/index.mjs (on main) or node scripts/registers-refresh.mjs");
  return problems;
}

/** Pull request mode: the index aggregates' generated parts stay as on the base. */
function pullRequestIndexProblems(root, aggregates, env = process.env) {
  const read = path => existsSync(join(root, path)) ? readFileSync(join(root, path), "utf8") : "";
  const readme = read("README.md");
  const index = read("docs/package-index.md");
  const problems = [];
  if (withReadmeTable(readme, aggregates.readmeTable) === null) problems.push("README.md has no packages block; add the markers");
  problems.push(...pullRequestPartProblems({ root, env, path: "docs/package-index.md", text: index, patterns: [/^[\s\S]*$/],
    current: index === aggregates.packageIndex, label: "is stale" }));
  problems.push(...pullRequestPartProblems({ root, env, path: "README.md", text: readme,
    patterns: [new RegExp(TABLE_START + "[\\s\\S]*?" + TABLE_END)],
    current: readmeBlock(readme) === aggregates.readmeTable, label: "package table is stale" }));
  return problems;
}

function writeLine(stream, text) {
  stream.write(text + NL);
}

/** Same contract as `node scripts/index.mjs ...`, callable in-process for tests. */
export function runIndexCli({
  root = process.cwd(),
  argv = process.argv.slice(2),
  env = process.env,
  stdout = process.stdout,
  stderr = process.stderr,
} = {}) {
  let parsed;
  try {
    parsed = modeFlag(argv);
  } catch {
    parsed = { rest: ["--invalid"] };
  }
  if (parsed.rest.length > 1 || (parsed.rest.length === 1 && parsed.rest[0] !== "--check")) {
    writeLine(stderr, "usage: node scripts/index.mjs [--check] [--mode=pr|main]");
    return 2;
  }
  const checkOnly = parsed.rest.length === 1;
  const explicitMode = parsed.mode;
  const mode = registersMode({ root, env, mode: explicitMode });
  const driftNoticeOnly = checkOnly && registersDriftNoticeOnly({ mode, env, explicitMode });
  const rows = packageRows(root);
  const computed = computeFragments(root, rows);
  const countProblems = updateCounts({ root, write: !checkOnly, mode: explicitMode, env });
  if (!checkOnly && countProblems.length > 0) {
    writeLine(stderr, "counts failed:\n  - " + countProblems.join("\n  - "));
    return 1;
  }
  const aggregates = renderAggregates(root, computed);

  if (checkOnly) {
    const problems = [...countProblems];
    const missingDescription = rows.filter((r) => r.description.length === 0).map((r) => r.name);
    if (missingDescription.length > 0) {
      problems.push("packages without a description: " + missingDescription.join(", "));
    }
    if (mode === "main") {
      const fragProblems = fragmentProblems(root, computed);
      const aggProblems = aggregateProblems(root, aggregates);
      if (driftNoticeOnly) {
        for (const problem of fragProblems) {
          if (problem.includes("is not valid JSON") || problem.includes("is malformed") || problem.includes("is not a package fragment")) {
            problems.push(problem);
          } else {
            writeLine(stdout, "registers-drift notice (push to main): " + problem);
          }
        }
        for (const problem of aggProblems) {
          if (problem.includes("has no packages block")) {
            problems.push(problem);
          } else {
            writeLine(stdout, "registers-drift notice (push to main): " + problem);
          }
        }
      } else {
        problems.push(...fragProblems, ...aggProblems);
      }
    } else {
      // Zero-Waste (22 Dec 2026): PR --check computes fragments in memory; no per-PR docs/registers.d/*.json commits required.
      problems.push(...pullRequestIndexProblems(root, aggregates, env));
    }
    if (problems.length > 0) {
      writeLine(stderr, "package index failed (" + mode + " mode):");
      for (const problem of problems) writeLine(stderr, "  - " + problem);
      return 1;
    }
    writeLine(stdout, "package index ok (" + mode + " mode): " + rows.length + " packages");
    return 0;
  }

  mkdirSync(join(root, FRAGMENT_DIR), { recursive: true });
  const wanted = new Set();
  for (const fragment of computed) {
    const path = fragmentPath(fragment.path);
    wanted.add(path);
    const full = join(root, path);
    const text = serializeFragment(fragment);
    if (!existsSync(full) || readFileSync(full, "utf8") !== text) {
      writeFileSync(full, text);
      writeLine(stdout, "wrote " + path);
    }
  }
  for (const entry of readdirSync(join(root, FRAGMENT_DIR))) {
    const path = FRAGMENT_DIR + "/" + entry;
    if (entry.endsWith(".json") && !wanted.has(path)) {
      rmSync(join(root, path));
      writeLine(stdout, "removed " + path + " (no package)");
    }
  }
  if (mode === "main") {
    for (const path of writeAggregates(root, aggregates)) writeLine(stdout, "wrote " + path);
    writeLine(stdout, "package index written: " + rows.length + " packages");
  } else {
    writeLine(stdout, "pull request branch: wrote the fragments only (" + rows.length + " packages); the aggregate registers are refreshed on main after the merge");
  }
  return 0;
}

function main() {
  const code = runIndexCli();
  if (code) process.exit(code);
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main();
