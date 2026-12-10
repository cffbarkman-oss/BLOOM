#!/usr/bin/env node
/** S127: offline synthetic negative controls for the actual aggregate gate commands.
 * Full suite: BARK_GATE_MUTATIONS=1 node scripts/gate-mutations.mjs
 * Build and install first. No checkout, Git write, network probe, key or funded action.
 */
import { spawnSync } from "node:child_process";
import { constants, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { GATES } from "./check-all.mjs";
import { CASES as early } from "./gate-mutations-early.mjs";
import { CASES as middle } from "./gate-mutations-middle.mjs";
import { CASES as late } from "./gate-mutations-late.mjs";

export const CASES = [...early, ...middle, ...late];
export const DEFAULT_GATES = ["lockfile integrity", "counts", "frontier TODO registry"];
const MAX_OUTPUT = 16 * 1024 * 1024;
const COPY = constants.COPYFILE_FICLONE;

export function validateCases(cases = CASES, gates = GATES) {
  const names = cases.map(item => item.gate);
  const expected = gates.map(([name]) => name);
  if (new Set(names).size !== names.length || JSON.stringify(names) !== JSON.stringify(expected)) {
    throw new Error("mutation manifest must match the ordered aggregate exactly");
  }
  for (const item of cases) {
    if (typeof item.description !== "string" || !item.description.trim() ||
        typeof item.mutate !== "function" || !(item.expect instanceof RegExp) ||
        item.expect.global || item.expect.sticky ||
        (item.expectedStatus !== undefined && item.expectedStatus !== 0) ||
        (item.expectedStatus === 0 && !item.advisory) ||
        (item.command && !item.evidence)) {
      throw new Error("invalid mutation case: " + item.gate);
    }
  }
}

function readGit(root, args) {
  const run = spawnSync("git", args, {
    cwd: root, encoding: "utf8", maxBuffer: MAX_OUTPUT,
    env: { PATH: process.env.PATH, GIT_OPTIONAL_LOCKS: "0", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_ALLOW_PROTOCOL: "", GIT_NO_LAZY_FETCH: "1" },
  });
  if (run.status !== 0 || run.error) throw new Error("read-only Git inventory failed");
  return run.stdout;
}

/** Copy only versioned/prospective regular files plus installed dependencies and
 * build outputs. No ignored local data, user home, environment file or Git
 * database is copied. Never hard-link mutable files to the checkout. */
function copyTree(source, root) {
  const listed = readGit(source, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]).split("\0").filter(Boolean);
  const paths = [...new Set(listed)];
  for (const path of paths) {
    const src = resolve(source, path);
    const rel = relative(source, src);
    if (isAbsolute(rel) || rel === ".." || rel.startsWith(".." + sep) || rel !== path ||
        !lstatSync(src).isFile()) throw new Error("unsupported mutation-copy path: " + path);
    for (let parent = dirname(src); parent !== source; parent = dirname(parent)) {
      if (!lstatSync(parent).isDirectory()) throw new Error("unsupported mutation-copy parent: " + path);
    }
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(src, target, COPY);
  }
  // These builds are required by the aggregate gate manifest: node_modules and the dist beside every package
  // manifest below the root. Keep workspace links relative so imports resolve exclusively to the copy's packages.
  if (!existsSync(join(source, "node_modules"))) throw new Error("run npm ci and npm run build before gate mutations");
  const outputs = ["node_modules", ...paths.filter(path => /\/package\.json$/.test(path))
    .map(path => dirname(path) + "/dist")];
  for (const path of outputs) {
    const src = join(source, path);
    if (existsSync(src)) cpSync(src, join(root, path), { recursive: true, mode: COPY, verbatimSymlinks: true });
  }
  // npm workspace symlinks may refer to other paths in the copy, never back
  // to the checkout or to a different directory. Reject all escaping links.
  for (const path of outputs) {
    const target = join(root, path);
    if (!existsSync(target)) continue;
    if (!lstatSync(target).isDirectory()) throw new Error("invalid copied output: " + path);
    for (const entry of readdirSync(target, { withFileTypes: true, recursive: true })) {
      if (!entry.isSymbolicLink()) continue;
      const linked = realpathSync(join(entry.parentPath, entry.name));
      const rel = relative(root, linked);
      if (isAbsolute(rel) || rel === ".." || rel.startsWith(".." + sep)) throw new Error("escaping copied dependency link");
    }
  }
  // The repository gate commands use Git only for read-only inventory and base
  // history. This pointer is local to the copy; neither it nor the runner
  // changes the source Git metadata. Optional index locking is disabled.
  const gitDir = readGit(source, ["rev-parse", "--absolute-git-dir"]).trim();
  if (!isAbsolute(gitDir)) throw new Error("Git directory must resolve absolutely");
  writeFileSync(join(root, ".git"), "gitdir: " + gitDir + "\n");
}

function childEnvironment(home) {
  // Do not inherit live/localnet/long-suite opt-ins, credentials, NODE_OPTIONS,
  // or output paths outside the disposable directory.
  const settings = {
    PATH: process.env.PATH,
    HOME: home,
    BARK_BASE_REF: process.env.BARK_BASE_REF,
    BARK_COMMIT_SCOPE_BASE: process.env.BARK_COMMIT_SCOPE_BASE,
    BARK_COMMIT_SCOPE_AUTHORIZATION_FILE: process.env.BARK_COMMIT_SCOPE_AUTHORIZATION_FILE,
    GIT_OPTIONAL_LOCKS: "0",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_ALLOW_PROTOCOL: "",
    GIT_NO_LAZY_FETCH: "1",
  };
  return Object.fromEntries(Object.entries(settings).filter(([, value]) => value !== undefined));
}

function invoke(command, cwd, settings) {
  const [file, ...args] = command;
  const run = spawnSync(file === "node" ? process.execPath : file, args, {
    cwd, env: settings, encoding: "utf8", timeout: 240_000, maxBuffer: MAX_OUTPUT,
  });
  return {
    status: run.status,
    error: run.error?.code ?? run.signal,
    output: (run.stdout ?? "") + "\n" + (run.stderr ?? ""),
  };
}

/** A nonzero status alone is not evidence: control must succeed and the
 * mutated command must finish with its expected, case-specific diagnostic. */
export function assessMutation(control, mutated, item) {
  if (control.error || control.status !== 0) return { result: "error", reason: "clean control did not pass" };
  if (mutated.error || mutated.status === null) return { result: "error", reason: "mutated process did not complete" };
  const statusMatches = item.expectedStatus === 0 ? mutated.status === 0 : mutated.status !== 0;
  if (!statusMatches || !item.expect.test(mutated.output)) {
    return { result: "missed", reason: "exit/diagnostic did not match the planted case" };
  }
  return { result: item.expectedStatus === 0 ? "advisory" : "caught" };
}

export function runMutation(item, { source = process.cwd() } = {}) {
  source = resolve(source);
  const command = item.command ?? GATES.find(([name]) => name === item.gate)?.[1];
  if (!command) throw new Error("gate missing from manifest: " + item.gate);
  const temp = mkdtempSync(join(tmpdir(), "bark-gate-mutation.synthetic."));
  const root = join(temp, "repo");
  const home = join(temp, "home");
  try {
    mkdirSync(root);
    mkdirSync(home);
    copyTree(source, root);
    const settings = childEnvironment(home);
    const control = invoke(command, root, settings);
    if (control.error || control.status !== 0) {
      return { gate: item.gate, ...assessMutation(control, {}, item), controlStatus: control.status,
        diagnostic: control.output.split("\n").slice(-12).join("\n") };
    }
    item.mutate(root, settings);
    const mutated = invoke(command, root, { ...settings, ...item.env?.(root) });
    const verdict = assessMutation(control, mutated, item);
    return { gate: item.gate, ...verdict, controlStatus: control.status, mutationStatus: mutated.status,
      ...(verdict.result === "missed" || verdict.result === "error" ?
        { diagnostic: mutated.output.split("\n").slice(-12).join("\n") } : {}) };
  } catch (error) {
    return { gate: item.gate, result: "error", reason: error.message };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

const cell = value => String(value).replaceAll("|", "\\|").replaceAll("\n", " ");
export function renderGateGuide(root = process.cwd()) {
  validateCases();
  const metadata = JSON.parse(readFileSync(join(root, "docs/verification.json"), "utf8")).entries;
  const rows = GATES.map(([name, command], index) => {
    const item = CASES[index];
    const entry = metadata.find(candidate => candidate.command === command.join(" "));
    if (!entry) throw new Error("verification metadata missing for " + name);
    const evidence = item.expectedStatus === 0 ? "Advisory (exit 0)" : "Nonzero exit";
    return "| " + [name, entry.proves, item.description, evidence + "; " + (item.evidence ?? "actual gate command")].map(cell).join(" | ") + " |";
  });
  return [
    "# Repository gate mutation evidence",
    "",
    "Generated from the aggregate manifest, verification metadata and S127 synthetic case catalogue by",
    "`node scripts/gate-mutations.mjs --write-docs`. Do not edit this table by hand.",
    "",
    "These are repository checks, not the independent frontier release gates G1–G11.",
    "A successful clean command followed by a case-specific rejection in a fresh disposable copy",
    "provides one negative control; it does not prove completeness, authorization, or production readiness.",
    "The validator preflight is deliberately advisory and must not be reported as a failing gate.",
    "",
    "After `npm ci && npm run build`, run the full offline suite:",
    "",
    "```sh",
    "BARK_GATE_MUTATIONS=1 node scripts/gate-mutations.mjs",
    "```",
    "",
    "The full suite is opt-in because it runs every clean and mutated command, including the unit and system suites.",
    "The default `npm test` subset runs " + DEFAULT_GATES.map(name => "`" + name + "`").join(", ") +
      " plus manifest, guide and verdict assertions.",
    "Each case runs the real gate unless a narrower evidence path is explicitly identified.",
    "Selftest-group mutations verify assertion-failure propagation, not a second independent audit of every assertion.",
    "The runner distinguishes caught, missed, infrastructure errors and advisory evidence; a miss/error exits nonzero.",
    "It uses copied files and read-only Git history, strips live/extended options, and removes the copy in a finally block.",
    "No planted violation is written into the working checkout; expected diagnostics are matched, not just exit status.",
    "See the S127 [handoff](handoff/wave4-127-gate-mutation-tests.md) for the measured full-suite results.",
    "",
    "| Gate | What the gate checks | Synthetic planted violation | Required mutation evidence |",
    "| --- | --- | --- | --- |",
    ...rows,
    "",
  ].join("\n");
}

function main() {
  validateCases();
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === "--write-docs") {
    writeFileSync("docs/gates.md", renderGateGuide());
    return;
  }
  if (args.length === 1 && args[0] === "--check") {
    if (readFileSync("docs/gates.md", "utf8") !== renderGateGuide()) throw new Error("docs/gates.md is stale");
    return;
  }
  if (process.env.BARK_GATE_MUTATIONS !== "1") {
    throw new Error("full gate mutations require BARK_GATE_MUTATIONS=1");
  }
  // A named single case is useful for targeted diagnosis without rerunning all suites.
  const selected = args.length === 0 ? CASES :
    args.length === 2 && args[0] === "--gate" ? CASES.filter(item => item.gate === args[1]) : [];
  if (!selected.length) throw new Error("usage: BARK_GATE_MUTATIONS=1 node scripts/gate-mutations.mjs [--gate <name>]");
  const results = [];
  for (const item of selected) {
    const verdict = runMutation(item);
    results.push(verdict);
    console.log(verdict.result.toUpperCase() + " " + verdict.gate +
      " (control=" + (verdict.controlStatus ?? "unknown") + ", mutant=" + (verdict.mutationStatus ?? "unknown") + ")");
    if (verdict.reason) console.error("  " + verdict.reason + (verdict.diagnostic ? "\n" + verdict.diagnostic : ""));
  }
  const count = kind => results.filter(row => row.result === kind).length;
  console.log("synthetic gate mutations: " + count("caught") + " caught, " + count("advisory") +
    " advisory, " + count("missed") + " missed, " + count("error") + " errors (" + results.length + " cases)");
  if (count("missed") || count("error")) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(); } catch (error) { console.error("gate mutations: " + error.message); process.exitCode = 1; }
}
