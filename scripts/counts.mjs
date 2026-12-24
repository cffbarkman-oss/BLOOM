#!/usr/bin/env node
/**
 * The current counts in the README, map and project summary are derived, not hand-maintained.
 * No test is run here: test counts are source declarations (including TODOs), not pass counts.
 *
 * Conflict-free registers (docs-registers-conflict-free, 15 Dec 2026): the counts that come from
 * the packages (package total, test totals, system suite) are aggregates of the per-package
 * fragments in docs/registers.d/. On a pull request branch they stay as on main and are not
 * checked for currency; a change to them fails, except in a pure refresh. On main they must equal
 * the rendering (a notice on CI push and nightly runs). Every other count is checked in both modes.
 * See docs/registers.d/README.md.
 *
 * Usage: node scripts/counts.mjs --write | --check [--mode=pr|main]
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSourceRows, classifySourceStatus } from "./source-rows.mjs";

export const FRAGMENT_DIR = "docs/registers.d";
// The committed aggregate registers whose package-derived parts are rendered from the fragments.
export const AGGREGATE_REGISTERS = Object.freeze(["README.md", "docs/package-index.md", "docs/architecture.md",
  "docs/state-of-the-project.md", "docs/research/bark-map.md"]);

// The package-derived counts per aggregate file. Each pattern matches exactly once (the
// generator below requires it); the matched text is the generated part.
const PACKAGE_COUNT_PARTS = {
  "README.md": [/All \d+ tests run offline/],
  "docs/architecture.md": [/\*\*\d+ tests, no network\*\*/],
  "docs/state-of-the-project.md": [/\*\*\d+ packages and \d+ tests\*\*/, /npm run typecheck\s+# all \d+ package projects/,
    /npm test\s+# \d+ tests/, /npm run test:system\s+# the seams, \d+ tests/],
  "docs/research/bark-map.md": [/\*\*\d+ unit tests\*\*/, /\d+-test system suite/],
};

function git(root, args) {
  const run = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (run.error) throw new Error("registers: Git is not available");
  return run;
}

/**
 * "pr" or "main". An explicit mode (the --mode=pr|main flag of index.mjs and counts.mjs) wins.
 * Otherwise Git decides. A named branch other than main is "pr"; branch main is "main". A
 * detached HEAD (CI checks out the event commit) is "main" when it is already on the trunk
 * (BARK_BASE_REF, default origin/main: a push to main, a manual or scheduled run of main) and
 * "pr" when it is not (a pull request's merge commit). No readable Git state, or no trunk ref,
 * is "main", the strict default.
 */
export function registersMode({ root = process.cwd(), env = process.env, mode } = {}) {
  if (mode !== undefined) {
    if (mode !== "pr" && mode !== "main") throw new Error("the registers mode must be pr or main");
    return mode;
  }
  try {
    const branch = git(root, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
    if (branch.status === 0) return branch.stdout.trim() === "main" ? "main" : "pr";
    const trunk = git(root, ["rev-parse", "--verify", "--quiet", "--end-of-options", (env.BARK_BASE_REF ?? "origin/main") + "^{commit}"]);
    if (trunk.status !== 0) return "main";
    const onTrunk = git(root, ["merge-base", "--is-ancestor", "HEAD", trunk.stdout.trim()]);
    return onTrunk.status === 1 ? "pr" : "main";
  } catch {
    return "main";
  }
}

/**
 * On a CI push or nightly schedule run of main (GITHUB_EVENT_NAME=push or schedule, and
 * GITHUB_REF=refs/heads/main), package-derived register drift is a non-failing notice, so a
 * stale register cannot stop npm test in pretest. workflow_dispatch, explicit --mode=main,
 * and registers-refresh --check remain strictly hard-failing.
 */
export function registersDriftNoticeOnly({ mode, env = process.env, explicitMode } = {}) {
  return mode === "main"
    && explicitMode === undefined
    && ["push", "schedule"].includes(env.GITHUB_EVENT_NAME)
    && env.GITHUB_REF === "refs/heads/main";
}

const baseCache = new Map();
/** Drop the pull-request base cache so an in-process registers check sees later Git mutations. */
export function resetRegistersCache() {
  baseCache.clear();
}
/**
 * What a pull request branch changes, against its base (BARK_COMMIT_SCOPE_BASE, BARK_BASE_REF,
 * then origin/main, as the commit scope gate): the merge base, the base tip, and every path the
 * working tree changes against the merge base (tracked and new untracked files).
 */
export function pullRequestBase({ root = process.cwd(), env = process.env } = {}) {
  const name = env.BARK_COMMIT_SCOPE_BASE || env.BARK_BASE_REF || "origin/main";
  const key = root + "\0" + name;
  if (baseCache.has(key)) return baseCache.get(key);
  const commit = (rev) => {
    const run = git(root, ["rev-parse", "--verify", "--quiet", "--end-of-options", rev + "^{commit}"]);
    return run.status === 0 ? run.stdout.trim() : null;
  };
  const tip = commit(name);
  if (tip === null) throw new Error("registers: base " + name + " not found; fetch origin main, set BARK_BASE_REF, or pass --mode=main");
  const merged = git(root, ["merge-base", "--end-of-options", tip, "HEAD"]);
  if (merged.status !== 0) throw new Error("registers: HEAD has no merge base with " + name);
  const mergeBase = merged.stdout.trim();
  const diff = git(root, ["diff", "--name-only", "--no-renames", "-z", mergeBase, "--"]);
  const others = git(root, ["ls-files", "--others", "--exclude-standard", "-z"]);
  if (diff.status !== 0 || others.status !== 0) throw new Error("registers: Git repository read failed");
  const changed = new Set([...diff.stdout.split("\0"), ...others.stdout.split("\0")].filter(Boolean));
  const read = (rev, path) => {
    const run = git(root, ["show", rev + ":" + path]);
    return run.status === 0 ? run.stdout : "";
  };
  const result = { name, tip, mergeBase, changed, read };
  baseCache.set(key, result);
  return result;
}

const partsOf = (text, patterns) => patterns.map(pattern => (text.match(pattern) ?? [""])[0]);
const sameParts = (a, b) => a.length === b.length && a.every((part, index) => part === b[index]);
// One generated package fragment, by the file names index.mjs accepts. The folder's README.md is prose.
const FRAGMENT_PATH = /^docs\/registers\.d\/[a-z0-9][a-z0-9-]*\.json$/;

/**
 * Pull-request-mode rule for one aggregate file: its package-derived parts must be as on the
 * merge base (or as on the base tip, when main moved on). The one exception is a pure refresh
 * pull request: it changes nothing but aggregate registers and package fragments, and leaves
 * this file fully current (`current`). The message says what to restore otherwise.
 */
export function pullRequestPartProblems({ root = process.cwd(), env = process.env, path, text, patterns, current, label }) {
  const base = pullRequestBase({ root, env });
  const now = partsOf(text, patterns);
  if (sameParts(now, partsOf(base.read(base.mergeBase, path), patterns)) ||
      sameParts(now, partsOf(base.read(base.tip, path), patterns))) return [];
  const refreshOnly = [...base.changed].every(changed => AGGREGATE_REGISTERS.includes(changed) || FRAGMENT_PATH.test(changed));
  if (refreshOnly && current) return [];
  return [path + " " + label + ": this pull request changes a generated part, but on pull requests the aggregate registers stay as on " +
    base.name + " and are refreshed nightly on main (node scripts/registers-refresh.mjs). Restore " + path +
    "'s generated parts from " + base.name + " (no per-PR docs/registers.d/*.json commit is needed)"];
}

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

/**
 * Render (and with write: true, write) the generated counts. `mode` defaults to registersMode().
 * `fragments` (the parsed docs/registers.d/ files) replaces the package sources as the input of
 * the package-derived counts; registers-refresh.mjs passes them. With mode "main" every count
 * must be current. With mode "pr" the package-derived counts are kept as they are (and checked
 * against the base instead, see pullRequestPartProblems); every other count is rendered as on main.
 */
export function updateCounts({ root = process.cwd(), write = false, paths, mode, fragments, env = process.env } = {}) {
  try {
    const explicitMode = mode;
    mode ??= registersMode({ root, env });
    const driftNoticeOnly = !write && registersDriftNoticeOnly({ mode, env, explicitMode });
    const read = (path) => readFileSync(join(root, path), "utf8");
    const json = (path) => JSON.parse(read(path));
    let packages, tests, systemTests;
    if (fragments !== undefined) {
      packages = fragments.length;
      tests = fragments.reduce((sum, fragment) => sum + fragment.tests, 0);
      systemTests = fragments.find(fragment => fragment.path === "packages/integration")?.tests ?? 0;
    } else {
      const packageDirs = workspaceDirectories(root).map(path => join(root, path));
      packages = packageDirs.length;
      tests = packageDirs.reduce((sum, dir) => sum + countTests(dir), 0);
      systemTests = countTests(join(root, "packages/integration"));
    }
    const e2eSteps = json("docs/e2e-golden.json").steps.length;
    const mapPath = "docs/research/bark-map.md";
    const mapText = read(mapPath);
    const findings = (mapText.match(/^### F\d+(?: — | - )/gm) ?? []).length;
    const coverageSection = mapText.split("## Coverage audit")[1]?.split("## Appendix A")[0];
    if (coverageSection === undefined) throw new Error("coverage audit section missing");
    const auditRows = [...coverageSection.matchAll(/^\| ([^|]+?) \| (Deep|Medium|Shallow|Blocked)[^|]*\| ([^|]*?) \|$/gm)].map((m) => m[2]);
    if (auditRows.length === 0) throw new Error("coverage audit has no target rows");
    const coverage = (depth) => auditRows.filter((row) => row === depth).length;

    // keepPackageCounts: leave the package-derived counts as they are, but still require each once.
    const renderAll = (keepPackageCounts) => {
      const files = new Map();
      const generate = (path, render) => {
        const original = read(path);
        files.set(path, { original, rendered: render(original) });
      };
      const packageCount = (text, pattern, replacement, label) =>
        replaceCount(text, pattern, keepPackageCounts ? (match) => match : replacement, label);
      generate(mapPath, (text) => {
        text = replaceCount(text, /All \d+ findings with the chapter/, `All ${findings} findings with the chapter`, "findings index count sentence");
        text = packageCount(text, /\*\*\d+ unit tests\*\*/, `**${tests} unit tests**`, "map unit test count");
        text = packageCount(text, /\d+-test system suite/, `${systemTests}-test system suite`, "map system suite count");
        text = replaceCount(text, /\d+-step e2e/, `${e2eSteps}-step e2e`, "map e2e step count");
        text = replaceCount(text,
          /(Coverage (?:after \d+ rounds|on \d{4}-\d{2}-\d{2})): \d+ deep, \d+ medium, \d+ shallow, \d+ blocked of \d+\./i,
          (_match, prefix) => `${prefix}: ${coverage("Deep")} deep, ${coverage("Medium")} medium, ${coverage("Shallow")} shallow, ${coverage("Blocked")} blocked of ${auditRows.length}.`,
          "coverage summary");
        text = renderMatrixSummary(text);
        return renderSourceSummary(text);
      });
      if (paths === undefined || paths.includes("README.md")) generate("README.md", (text) => packageCount(text, /All \d+ tests run offline/, `All ${tests} tests run offline`, "README test count"));
      if (paths === undefined || paths.includes("docs/architecture.md")) generate("docs/architecture.md", (text) => packageCount(text, /\*\*\d+ tests, no network\*\*/, `**${tests} tests, no network**`, "architecture test count"));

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
          text = packageCount(text, /\*\*\d+ packages and \d+ tests\*\*/, `**${packages} packages and ${tests} tests**`, "state package and test counts");
          text = replaceCount(text, /\d+ legacy routes; \d+ launchpad scaffold routes(?: and|,) \d+ marketplace\/listing routes(?:, and \d+ intelligence read routes)?/, `${legacyRoutes} legacy routes; ${launchpadRoutes} launchpad scaffold routes, ${marketRoutes} marketplace/listing routes, and ${intelRoutes} intelligence read routes`, "state route counts");
          text = replaceCount(text, /(`scripts\/e2e\.mjs`, )\d+ steps/, (_match, prefix) => `${prefix}${e2eSteps} steps`, "state read path e2e count");
          text = replaceCount(text, /splits the \d+ ranked items into \*\*\d+ built, \d+ partial-code, \d+ partial-deploy and\n\d+ partial-human\*\*/, `splits the ${claimItems.length} ranked items into **${claims("built")} built, ${claims("partial-code")} partial-code, ${claims("partial-deploy")} partial-deploy and\n${claims("partial-human")} partial-human**`, "state ledger counts");
          text = packageCount(text, /(npm run typecheck\s+# all )\d+ package projects/, (_match, prefix) => `${prefix}${packages} package projects`, "state typecheck package count");
          text = packageCount(text, /(npm test\s+# )\d+ tests/, (_match, prefix) => `${prefix}${tests} tests`, "state test command count");
          text = packageCount(text, /(npm run test:system\s+# the seams, )\d+ tests/, (_match, prefix) => `${prefix}${systemTests} tests`, "state system test command count");
          return replaceCount(text, /(node scripts\/e2e\.mjs\s+# )\d+ steps/, (_match, prefix) => `${prefix}${e2eSteps} steps`, "state e2e command count");
        });
      }
      return files;
    };
    const selected = (files) => [...files].filter(([path]) => paths === undefined || paths.includes(path));
    const full = renderAll(false);
    const files = (mode === "pr" || driftNoticeOnly) ? renderAll(true) : full;
    const changed = selected(files).filter(([, { original, rendered }]) => original !== rendered);
    if (write) {
      // Render and validate all documents before writing any; a malformed template is a failure.
      for (const [path, { rendered }] of changed) writeFileSync(join(root, path), rendered);
      return [];
    }
    const problems = changed.map(([path]) => path + " has stale counts; run node scripts/counts.mjs --write");
    if (driftNoticeOnly) {
      const hardChanged = new Set(changed.map(([path]) => path));
      for (const [path, { original, rendered }] of selected(full)) {
        if (original !== rendered && !hardChanged.has(path)) {
          console.log("registers-drift notice (push to main): " + path + " has stale package-derived counts; run node scripts/registers-refresh.mjs");
        }
      }
    }
    if (mode === "pr") {
      for (const [path, { original, rendered }] of selected(full)) {
        problems.push(...pullRequestPartProblems({ root, env, path, text: original, patterns: PACKAGE_COUNT_PARTS[path],
          current: original === rendered, label: "has stale counts" }));
      }
    }
    return problems;
  } catch (error) {
    return [error.message];
  }
}

// --mode=pr or --mode=main overrides the Git-derived registers mode (registersMode).
export function modeFlag(args) {
  const flags = args.filter(arg => arg.startsWith("--mode"));
  if (flags.length === 0) return { mode: undefined, rest: args };
  const match = flags.length === 1 ? /^--mode=(pr|main)$/.exec(flags[0]) : null;
  if (match === null) throw new Error("--mode=pr or --mode=main, once");
  return { mode: match[1], rest: args.filter(arg => arg !== flags[0]) };
}

/** Same contract as `node scripts/counts.mjs ...`, callable in-process for tests. */
export function runCountsCli({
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
    parsed = { rest: [] };
  }
  const args = parsed.rest;
  if (args.length !== 1 || !["--write", "--check"].includes(args[0])) {
    stderr.write("usage: node scripts/counts.mjs --write | --check [--mode=pr|main]\n");
    return 2;
  }
  const problems = updateCounts({ root, write: args[0] === "--write", mode: parsed.mode, env });
  if (problems.length > 0) {
    stderr.write("counts failed:\n  - " + problems.join("\n  - ") + "\n");
    return 1;
  }
  stdout.write((args[0] === "--write" ? "counts regenerated" : "counts ok: generated counts match the source data") + "\n");
  return 0;
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const code = runCountsCli();
  if (code) process.exitCode = code;
}
