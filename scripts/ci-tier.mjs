#!/usr/bin/env node
/**
 * Two-tier BLOOM CI classifier (ci-07, T3 t296, 13 Dec 2026; research option O3).
 *
 *   node scripts/ci-tier.mjs --base <sha> --head <sha>
 *
 * prints `tier=light` or `tier=heavy` on stdout (the workflow appends that line
 * to `$GITHUB_OUTPUT`) and the reason on stderr. It lists the changed files with
 * `git diff --name-only -z --no-renames <base>...<head>`, with the two Git settings
 * that could hide a changed path overridden. The tier is light only
 * when that list is non-empty and every file is light-eligible (`lightEligible`).
 * Anything else fails closed to heavy: an empty list, a missing or malformed
 * argument, a bad ref, a git failure or output it cannot parse. Classification
 * always exits 0, so a classifier problem costs runner time, never coverage.
 * Renames are listed as a deletion plus an addition (`--no-renames`), so moving a
 * file out of a heavy path into docs/ is still heavy.
 *
 *   node scripts/ci-tier.mjs --result tier=<t> changes=<r> light=<r> build=<r> unit=<r> system=<r> gates=<r>
 *
 * is the `CI result` job: it prints the tier and every job result and exits 1
 * unless the jobs that tier needs succeeded (`evaluateResult`). A call that names
 * a job result but is not exactly this form (`isResultCall`) also exits 1.
 *
 * Pure Node, no dependencies, no network. The bark-queue runner keeps its own
 * copy of the light rules, which may only be stricter (docs/ci-policy.md there).
 */
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Folders whose Markdown is never light: review and audit evidence, frontier
 * registers and anything a protected-change fragment can name. Paths outside
 * docs/ and the repository root (.github/, scripts/, packages/, apps/,
 * programs/, ...) are never light either, whatever their extension. */
export const LIGHT_EXCLUDED_PREFIXES = Object.freeze(["docs/audit/", "docs/review/", "docs/frontier/"]);

/** Every Markdown file under docs/ or at the root that a gate outside
 * `LIGHT_GATES` (scripts/check-all.mjs) reads, by gate. A trailing slash names a
 * folder the gate walks. Derived on 13 Dec 2026 from each gate's script and a
 * traced run of every gate (every file and folder a gate process opened); the
 * proof per entry is in the ci-07 pull request. Each `GATES` name is either in
 * `LIGHT_GATES` or a key here (scripts/ci-tier.synthetic.test.mjs), so a new gate
 * cannot join the heavy tier without deciding which docs it reads. */
export const HEAVY_GATE_DOCS = Object.freeze({
  "test-reporter-pinned selftests": [],
  "frontier-boundary": [],
  "frontier gates": [], // docs/frontier/ only (excluded above)
  "recon-decisions": [],
  "recon-fence-sites": [], // docs/frontier/recon-fences.md (excluded above)
  "recon-fence-sites selftests": [],
  "compliance-sites selftests": [],
  "frontier boundary selftests": [], // docs/frontier/ only
  "supply chain selftests": ["docs/api-changelog.md", "docs/bark/recon-import/combined-gate-scope.md"],
  "recorded fixtures": [],
  "recorded fixture selftests": [],
  "observability SLO selftests": ["docs/runbooks/alerts.md"],
  "program drift selftests": [],
  "perf-budgets selftests": [],
  "perf-budgets": [],
  "i18n catalogues": [],
  "i18n catalogue selftests": [],
  "test hygiene selftests": [],
  "skip record selftests": [],
  "audit-regressions": ["docs/embed-widget.md"],
  "audit regression selftests": [],
  "documentation selftests": ["docs/package-index.md", "docs/recon/", "docs/state-of-the-project.md"],
  "SQL migrations": [],
  "sql-lint selftests": [],
  "privacy map selftests": [],
  // selftest reads every Markdown file only through gate scripts. On a planted
  // mutation any failure is the expected result, so what a doc edit can break
  // is a mutation that no longer changes its target: these are its Markdown
  // targets. README.md is a target too, but both of its mutated strings (the
  // "All <n> tests run offline" sentence and the README package table) are
  // pinned exactly by the light `counts` and `index` gates, so an edit that
  // removes them fails the light tier first. Its final clean rerun uses index,
  // claims, map, verify-index, counts, sources, urls and frontier-todos (all
  // light) and cli-check, routes-doc and migrations-check, whose docs are
  // listed under "cli", "routes doc" and "SQL migrations".
  "selftest": ["docs/frontier-todos.md", "docs/package-index.md", "docs/research/bark-map.md", "docs/routes.md", "docs/serve.md", "docs/state-of-the-project.md"],
  "calibration": [],
  "held-out evaluation": ["docs/eval/"],
  "AstraSol model cards": ["docs/eval/"],
  "system tests": ["docs/evidence/", "docs/recon/"],
  "e2e dry run": [],
  // Unit tests also copy every listed file into a disposable fixture
  // (scripts/gate-mutations.synthetic.test.mjs) and rerun three light gates
  // there (lockfile integrity, counts, frontier TODO registry); the copy does
  // not depend on any doc's content beyond what those gates check. The pretest
  // is the light `index` gate.
  "unit tests": ["docs/api-launchpad.md", "docs/embed-widget.md", "docs/env.md", "docs/eval/", "docs/evidence/", "docs/fixtures/",
    "docs/frontier-todos.md", "docs/gates.md", "docs/lifecycle.md", "docs/oracles/", "docs/recon/", "docs/runbooks/alerts.md"],
  "serve self test": [],
  "cli": ["docs/frontier-todos.md"],
  "review attack surface": ["docs/env.md"],
  "routes doc": ["docs/routes.md", "docs/serve.md"],
  // docs-05e: imports the compiled lifecycle table, which needs the build, then reads only docs/lifecycle.md.
  "lifecycle doc": ["docs/lifecycle.md"],
  "OpenAPI contract": ["docs/api-changelog.md"],
  "api-client-drift": [],
  "api-client-drift selftests": [],
  "api-changelog": ["docs/api-changelog.md"],
  "api-docs selftests": [],
  "validator": [],
});

/** The exact files and folders `HEAVY_GATE_DOCS` excludes from the light tier. */
export const HEAVY_READ_DOCS = Object.freeze(Object.values(HEAVY_GATE_DOCS).flat()
  .filter((entry, at, all) => all.indexOf(entry) === at).sort());

/** True when a change to this one path may take the light tier. */
export function lightEligible(path) {
  if (typeof path !== "string" || path.length === 0 || path.length > 4096) return false;
  // Plain relative paths only; git quotes or escapes anything unusual.
  if (!/^[A-Za-z0-9._/-]+$/u.test(path) || path.startsWith("/") || path.split("/").some(part => part === "" || part === "." || part === "..")) return false;
  if (!path.endsWith(".md")) return false;
  if (path.includes("/") && !path.startsWith("docs/")) return false;
  // Compared without case: docs/Audit/x.md is docs/audit/x.md on a case-insensitive checkout.
  const folded = path.toLowerCase();
  if (LIGHT_EXCLUDED_PREFIXES.some(prefix => folded.startsWith(prefix))) return false;
  if (folded.includes("protected-changes")) return false;
  return !HEAVY_READ_DOCS.some(entry => entry.endsWith("/") ? folded.startsWith(entry.toLowerCase()) : folded === entry.toLowerCase());
}

/** The tier for a changed-file list: light only when it is non-empty and every file is light-eligible. */
export function classify(files) {
  if (!Array.isArray(files) || files.length === 0) return { tier: "heavy", reason: "no changed files listed" };
  // Array.from turns a hole into undefined; filter alone would skip it and call the list light.
  const heavy = Array.from(files).filter(file => !lightEligible(file));
  if (heavy.length > 0) {
    return { tier: "heavy", reason: heavy.length + " of " + files.length + " changed files are not light-eligible, first: " + JSON.stringify(heavy[0]) };
  }
  return { tier: "light", reason: files.length + " changed files, all light-eligible Markdown" };
}

const REF = /^[0-9A-Za-z][0-9A-Za-z._/-]{0,199}$/u;

/** In a partial clone Git downloads a missing object from the promisor remote on its own. Here a missing
 * object must fail (heavy) instead. An option, not `GIT_NO_LAZY_FETCH`: a Git too old for it stops with
 * an error, where it would ignore the variable and fetch. The protocol default is a second barrier. */
const OFFLINE = Object.freeze(["--no-lazy-fetch", "-c", "protocol.allow=never"]);

/** The changed files of `<base>...<head>`, NUL-separated so no name is quoted. Throws on any problem. */
export function changedFiles(base, head, { git = (args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 }) } = {}) {
  for (const ref of [base, head]) {
    if (typeof ref !== "string" || !REF.test(ref) || ref.includes("..")) throw new Error("malformed ref " + JSON.stringify(ref));
  }
  // `diff.relative` would drop every path outside the current folder, and a `.gitmodules`
  // entry with `ignore = all` would drop a moved submodule pointer.
  const output = git([...OFFLINE, "diff", "--name-only", "-z", "--no-renames", "--no-relative", "--ignore-submodules=none", base + "..." + head, "--"]);
  if (typeof output !== "string") throw new Error("git diff gave no text output");
  if (output === "") return [];
  if (!output.endsWith("\0")) throw new Error("git diff output is not NUL-terminated");
  const files = output.slice(0, -1).split("\0");
  if (files.some(file => file === "" || /\p{Cc}/u.test(file))) throw new Error("git diff output could not be parsed");
  return files;
}

/** Parse `--base <sha> --head <sha>` and classify; every problem fails closed to heavy. */
export function classifyRange(args, options = {}) {
  if (!Array.isArray(args) || args.length !== 4 || args[0] !== "--base" || args[2] !== "--head") {
    return { tier: "heavy", reason: "usage: node scripts/ci-tier.mjs --base <sha> --head <sha>" };
  }
  try {
    return classify(changedFiles(args[1], args[3], options));
  } catch (error) {
    return { tier: "heavy", reason: "cannot list changed files: " + String(error?.message ?? error).split("\n")[0] };
  }
}

export const RESULT_JOBS = Object.freeze(["changes", "light", "build", "unit", "system", "shards", "gates"]);
/** The jobs each tier needs to have succeeded (T3 t296). */
export const REQUIRED_BY_TIER = Object.freeze({
  light: Object.freeze(["changes", "light"]),
  heavy: Object.freeze(["changes", "build", "shards", "gates"]),
  full: Object.freeze(["changes", "build", "system", "shards", "gates", "unit"]),
});

/** The values GitHub gives `needs.<job>.result`. */
const JOB_RESULTS = Object.freeze(["success", "failure", "cancelled", "skipped"]);

/** `CI result`: pass only when the tier is known, every job it needs succeeded, every other job
 * reported a known result and no job failed or was cancelled. */
export function evaluateResult(args) {
  const given = Object.create(null);
  const problems = [];
  if (!Array.isArray(args)) problems.push("no argument list given");
  for (const arg of Array.isArray(args) ? args : []) {
    const match = typeof arg === "string" ? /^([a-z]+)=([a-z]*)$/u.exec(arg) : null;
    if (!match || (match[1] !== "tier" && !RESULT_JOBS.includes(match[1])) || match[1] in given) {
      problems.push("unexpected argument " + JSON.stringify(arg));
      continue;
    }
    given[match[1]] = match[2];
  }
  const tier = given.tier ?? "";
  const lines = ["tier: " + (tier || "(none)")];
  for (const job of RESULT_JOBS) {
    const result = given[job];
    lines.push(job + ": " + (result || "(none)"));
    if (result === undefined) problems.push("no result given for " + job);
    else if (result === "failure" || result === "cancelled") problems.push(job + " " + result);
    else if (!JOB_RESULTS.includes(result)) problems.push(job + " has the unknown result " + JSON.stringify(result));
  }
  const required = Object.hasOwn(REQUIRED_BY_TIER, tier) ? REQUIRED_BY_TIER[tier] : null;
  if (required === null) problems.push("unknown tier " + JSON.stringify(tier));
  else for (const job of required) if (given[job] !== "success") problems.push(job + " is required for the " + tier + " tier but is " + (given[job] || "missing"));
  return { ok: problems.length === 0, lines, problems: problems.filter((problem, at) => problems.indexOf(problem) === at) };
}

/** True when the call asks for a `CI result`. Classification exits 0 on any problem, so a result call
 * with a missing, misspelt or misplaced `--result` must not fall through to it and pass the check.
 * A call that starts with a classification option stays a classification call. */
export function isResultCall(args) {
  if (args[0] === "--base" || args[0] === "--head") return false;
  return args.some(arg => /^--result(?:=|$)/u.test(arg) || ["tier", ...RESULT_JOBS].some(key => arg.startsWith(key + "=")));
}

function main(args) {
  if (isResultCall(args)) {
    // Only a leading `--result` is dropped; anywhere else it is an unexpected argument.
    const { ok, lines, problems } = evaluateResult(args[0] === "--result" ? args.slice(1) : args);
    if (args[0] !== "--result") problems.unshift("--result must be the first argument");
    for (const line of lines) process.stdout.write(line + "\n");
    for (const problem of problems) process.stderr.write("CI result: " + problem + "\n");
    const pass = ok && problems.length === 0;
    process.stdout.write(pass ? "CI result: pass\n" : "CI result: FAIL\n");
    return pass ? 0 : 1;
  }
  const { tier, reason } = classifyRange(args);
  process.stderr.write("ci-tier: " + tier + ": " + reason + "\n");
  process.stdout.write("tier=" + tier + "\n");
  return 0;
}

/** True when Node was started with this file. Real paths, because through a symlinked checkout
 * a plain comparison is false and `--result` would do nothing and exit 0. */
function startedDirectly() {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (startedDirectly()) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch {
    // An unexpected classifier fault still fails closed; a result fault fails the check.
    if (isResultCall(process.argv.slice(2))) { console.error("CI result: evaluator fault"); process.exitCode = 1; }
    else { console.error("ci-tier: heavy: classifier fault"); console.log("tier=heavy"); process.exitCode = 0; }
  }
}
