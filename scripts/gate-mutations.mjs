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
import { registersDriftNoticeOnly, registersMode } from "./counts.mjs";
import { refreshRegisters } from "./registers-refresh.mjs";
import { CASES as early } from "./gate-mutations-early.mjs";
import { CASES as middle } from "./gate-mutations-middle.mjs";
import { CASES as late } from "./gate-mutations-late.mjs";

export const CASES = [...early, ...middle, ...late];
export const DEFAULT_GATES = ["lockfile integrity", "counts", "frontier TODO registry"];
const MAX_OUTPUT = 16 * 1024 * 1024, COPY = constants.COPYFILE_FICLONE;
export const COMMAND_TIMEOUT_MS = 900_000; // per command, every case: fits a full `npm test` on a loaded host

/** The catalogue is evidence only while every aggregate gate has exactly one usable case, in GATES order.
 * This refuses a repeated, unknown, missing or misplaced case, and each case that could be reported as
 * evidence though the gate rejected nothing: no mutation callback, a matcher that accepts a run
 * that prints nothing, or an advisory label on a gate that has to fail. The full run, the guide and the
 * default tests all start here, so a bad catalogue stops them before any copy is made.
 */
export function validateCases(cases = CASES, gates = GATES) {
  const names = cases.map(item => item.gate);
  const expected = gates.map(([name]) => name);
  if (new Set(names).size !== names.length || JSON.stringify(names) !== JSON.stringify(expected)) {
    throw new Error("mutation manifest must match the ordered aggregate exactly: " + manifestProblem(names, expected));
  }
  for (const item of cases) {
    const problem = caseProblem(item);
    if (problem) throw new Error("invalid mutation case: " + item.gate + ": " + problem);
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

/**
 * True when check-all's own index, counts and map gates report package-derived aggregate drift
 * as a notice: a CI push to main or the nightly run (counts.mjs registersDriftNoticeOnly). There, main's
 * aggregates may lag behind its fragments until the next registers refresh lands. The copies run without
 * GITHUB_EVENT_NAME and GITHUB_REF (childEnvironment), so their gates stay strict. Only in that
 * case runMutation renders the copy's aggregates from its fragments before the clean control,
 * so the planted case is the only drift the control and the mutated run meet. Wherever the real
 * gates are strict (pull requests, dispatch and local runs), the copy stays exactly as checked out.
 */
export function copyNeedsRegistersRefresh({ source = process.cwd(), env = process.env, mode } = {}) {
  return registersDriftNoticeOnly({ mode: registersMode({ root: source, env, mode }), env }); // throws on an unknown explicit mode
}

function invoke(command, cwd, settings) {
  const [file, ...args] = command;
  const run = spawnSync(file === "node" ? process.execPath : file, args, {
    cwd, env: settings, encoding: "utf8", timeout: COMMAND_TIMEOUT_MS, maxBuffer: MAX_OUTPUT,
  });
  return {
    status: run.status,
    signal: run.signal, error: run.error && String(run.error.code ?? run.error),
    output: (run.stdout ?? "") + "\n" + (run.stderr ?? ""),
  };
}

/** A nonzero status alone is not evidence: control must succeed and the
 * mutated command must finish with its expected, case-specific diagnostic. */
export function assessMutation(control, mutated, item) {
  const unusable = evidenceProblem(control, mutated, item);
  if (unusable) return { result: "error", reason: unusable };
  const advisory = item.expectedStatus === 0, passed = mutated.status === 0;
  if (passed && !advisory) return { result: "missed", reason: "mutated command passed: the planted violation was not rejected" };
  if (passed !== advisory || !item.expect.test(mutated.output)) {
    return { result: "missed", reason: "exit/diagnostic did not match the planted case" };
  }
  return { result: advisory ? "advisory" : "caught" };
}

export function runMutation(item, { source = process.cwd() } = {}) {
  source = resolve(source);
  const command = item.command ?? GATES.find(([name]) => name === item.gate)?.[1];
  if (!command) throw new Error("gate missing from manifest: " + item.gate);
  const temp = mkdtempSync(join(tmpdir(), "bark-gate-mutation.synthetic."));
  const root = join(temp, "repo"), home = join(temp, "home");
  try {
    mkdirSync(root);
    mkdirSync(home);
    writeFileSync(join(home, ".npmrc"), "update-notifier=false\n"); // npm reads HOME/.npmrc: no registry check for a newer npm
    copyTree(source, root);
    if (copyNeedsRegistersRefresh({ source })) refreshRegisters({ root });
    const settings = childEnvironment(home);
    const control = invoke(command, root, settings);
    if (controlProblem(control)) {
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
    const entry = gateMetadata(metadata, name, command);
    const evidence = item.expectedStatus === 0 ? "Advisory (exit 0)" : "Nonzero exit";
    return "| " + [name, entry.proves, item.description, evidence + "; " + (item.evidence ?? "actual gate command")].map(cell).join(" | ") + " |";
  });
  return [
    "# Repository gate mutation evidence",
    "",
    "Generated from the aggregate manifest, verification metadata and S127 synthetic case catalogue by",
    "`node scripts/gate-mutations.mjs --write-docs`. Do not edit this file by hand.",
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
    "It uses copied files and read-only Git history, strips live/extended options, turns off the npm update check, and removes the copy in a finally block.",
    "No planted violation is written into the working checkout; expected diagnostics are matched, not just exit status.",
    "See the S127 [handoff](handoff/wave4-127-gate-mutation-tests.md) for the full-suite result recorded on 7 Dec 2026.",
    "", ...cadenceGuide(), "", "## Gates and planted violations", "",
    "| Gate | What the gate checks | Synthetic planted violation | Required mutation evidence |",
    "| --- | --- | --- | --- |",
    ...rows, "", ...resolutionRule(), "", ...openGaps(),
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

const filled = value => typeof value === "string" && value.trim() !== "";
/** The gates whose own contract is exit zero with a warning. For any other gate an advisory label would
 * report a mutated run that passed as evidence, so adding a name here needs its own review. */
const ADVISORY_GATES = ["validator"];

/** Names what differs between the case list and the aggregate, once validateCases has found that they differ. */
function manifestProblem(names, expected) {
  const problems = [
    ...names.filter((name, index) => names.indexOf(name) !== index).map(name => "duplicate case: " + name),
    ...names.filter(name => !expected.includes(name)).map(name => "unknown gate: " + name),
    ...expected.filter(name => !names.includes(name)).map(name => "no case for gate: " + name),
  ];
  return problems.join("; ") || "the order differs or the aggregate repeats a gate";
}

/** What makes one catalogue case unusable, or null. */
function caseProblem(item) {
  if (!filled(item.description)) return "missing description";
  if (typeof item.mutate !== "function") return "missing mutation callback";
  const matcher = matcherProblem(item.expect);
  if (matcher) return matcher;
  const advisory = item.expectedStatus === 0;
  if (item.expectedStatus !== undefined && !advisory) return "expectedStatus must be 0 or absent";
  if (advisory !== (item.advisory === true)) return "advisory: true and expectedStatus: 0 must be set together";
  if (advisory && !ADVISORY_GATES.includes(item.gate)) return "only these gates may be advisory: " + ADVISORY_GATES.join(", ");
  if ((advisory || item.command !== undefined) && !filled(item.evidence)) return "missing evidence text";
  return null;
}

/** An expected-failure matcher is evidence only if it can fail. A command that prints nothing still yields
 * the newline invoke() puts between stdout and stderr, so a matcher that accepts that accepts every run. */
function matcherProblem(expect) {
  if (!(expect instanceof RegExp)) return "expected-failure matcher is not a RegExp";
  if (expect.global || expect.sticky) return "expected-failure matcher is stateful (g or y flag)";
  if (expect.test("") || expect.test("\n")) return "expected-failure matcher is empty: it accepts a run that prints nothing";
  return null;
}

/** Why a child run gives no result, or null. A run that was killed or timed out proves nothing, even when its
 * output already holds the expected text. sh and npm report a killed child as exit 128 plus the signal number. */
function unfinished(run) {
  if (run.error) return String(run.error);
  if (run.signal) return String(run.signal);
  if (!Number.isInteger(run.status) || typeof run.output !== "string") return "no exit status or output";
  if (run.status > 128 && run.status <= 128 + 64) return "exit " + run.status + ": killed by signal " + (run.status - 128);
  return null;
}

function controlProblem(control) {
  const cause = unfinished(control) ?? (control.status === 0 ? null : "exit " + control.status);
  return cause && "clean control did not pass (" + cause + ")";
}

/** Why a control and mutated pair supports no verdict at all, or null. The control must also be silent about
 * the planted violation: a diagnostic it already prints does not show what made the mutated run fail. An
 * advisory gate is exempt, because on a host without its toolchain it prints the same warning both times. */
function evidenceProblem(control, mutated, item) {
  const failed = controlProblem(control);
  if (failed) return failed;
  const cut = unfinished(mutated);
  if (cut) return "mutated process did not complete (" + cut + ")";
  const matcher = matcherProblem(item.expect);
  if (matcher) return matcher;
  if (item.expectedStatus !== 0 && item.expect.test(control.output)) return "clean control already prints the expected diagnostic";
  return null;
}

/** The one verification entry for a gate's command. With two, the guide would depend on their order. */
function gateMetadata(metadata, name, command) {
  const matches = metadata.filter(entry => entry.command === command.join(" "));
  if (matches.length !== 1) throw new Error("verification metadata " + (matches.length ? "repeated" : "missing") + " for " + name);
  if (!filled(matches[0].proves)) throw new Error("verification metadata has no proves text for " + name);
  return matches[0];
}

/** The hand-written sections of the generated guide: when the full suite is run
 * and what it leaves open. A gate named in them must exist in the manifest, so a
 * renamed or removed gate fails the guide check instead of leaving a stale line. */
export function gateNumber(name) {
  const position = GATES.map(([gate]) => gate).indexOf(name) + 1;
  if (position === 0) throw new Error("gate guide names an unknown gate: " + name);
  return position;
}
function gateRef(name) {
  return "`" + name + "` (gate " + gateNumber(name) + ")";
}

function cadenceGuide() {
  return [
    "## When to run the full suite",
    "",
    "No CI run starts the full suite automatically. CI and `npm run check` run only the default subset",
    "(" + DEFAULT_GATES.length + " of the " + CASES.length + " cases), inside `npm test`. Run the full suite at two points:",
    "",
    "- **Before every gate-changing merge**, on the head of the pull request, and again if that head moves.",
    "  A pull request is gate-changing when it changes the gate list in `scripts/check-all.mjs`, a script that a",
    "  gate command runs or a module that script imports, a mutation case or this runner",
    "  (`scripts/gate-mutations*.mjs`), or a CI workflow file or its schema (`scripts/ci-workflow-schema.mjs`).",
    "  When the trunk has moved past the branch base, also run it on a throwaway local merge of that head with",
    "  the trunk head, and report both commits (the pull request head and the trunk head).",
    "- **Weekly**, on the trunk head, whether or not a gate changed. A case or its clean control can stop working",
    "  because of a change elsewhere: a moved anchor, a renamed file, a reworded diagnostic, or a new build",
    "  output that the copy lacks. Until the dispatch-only `mutations` lane (open item 1) can be dispatched, a",
    "  weekly host job outside the repository runs the suite on a clean copy of the trunk (owner decision Q27 A,",
    "  11 Dec 2026). No gate checks that job, and the repository keeps none of its logs.",
    "",
    "[Local verification](verification-local.md#repository-gate-negative-controls) has the commands, the",
    "preconditions and what to do with each verdict.",
    "",
    "This cadence is a working rule, not a required check. No workflow or gate in this repository enforces it,",
    "and making it a required check is an owner decision. A run is evidence for one commit on one machine.",
    "Report its final summary line with the commit and the Node version: in the pull request text before a",
    "gate-changing merge, and to the maintainer for the weekly run. The repository keeps no log of runs.",
    "",
    "Keep three states apart for each gate:",
    "",
    "- **Observed.** The gate has a `CAUGHT`, `ADVISORY` or `MISSED` line in a run at that commit. That verdict",
    "  holds for that gate at that commit.",
    "- **Unavailable.** The gate has an `ERROR` line, or the run stopped before reaching it. There is no verdict:",
    "  it is neither a catch nor a miss.",
    "- **Unknown.** No run was made at that commit. A run at another commit does not carry over.",
    "",
    "A run with a `MISSED` or `ERROR` line exits nonzero. Do not report it as passing.",
  ];
}

function resolutionRule() {
  const gate = "unit tests";
  gateNumber(gate);
  return [
    "## Recording a resolved round-four oracle cohort",
    "",
    "Dated owner rule (17 Dec 2026, B4 A): a pull request that fixes round-four oracle disagreements may add a",
    "resolution entry that cites the pull request itself. The checks accept a changed cohort count only when",
    "such an entry matches the change exactly. The frozen round-four rows never change: neither the finding rows",
    "in `docs/audit/R4-FINDINGS.json` nor the counts and id-set pins in `scripts/oracle-diff-round4.mjs`.",
    "A finding row is frozen as a whole. A fixed finding therefore keeps its `status` and every other field.",
    "",
    "Entries live in `docs/audit/R4-ORACLE-RESOLUTIONS.json`, a JSON array rendered with two-space indentation:",
    "",
    "```json",
    "[",
    "  {",
    '    "finding": "R4-ORACLE-001",',
    '    "fromCount": 40,',
    '    "toCount": 0,',
    '    "resolvedBy": "<queue item id>",',
    '    "ruleRef": "owner 2026-12-17 B4 A"',
    "  }",
    "]",
    "```",
    "",
    "To record a fix:",
    "",
    "1. Regenerate the area reports with their scripts and add the entry. `fromCount` is the frozen count",
    "   and `toCount` is the count now. A resolution only removes disagreements, so `toCount` is the lower one.",
    "   Every resolved row stays in its area report with verdict `agree`.",
    "2. Run `node scripts/oracle-diff-round4.mjs`. The index then lists the live rows and the entry, with the",
    "   reviewed rows that agree now as its `resolvedIds`.",
    "3. Commit the entry and the index in one pull request: in one commit, or the entry first. Each subject",
    "   names the cited queue item in a form that the `commit scope` gate accepts: `fix(review-<id>): `,",
    "   `review(<id>): ` or `ci(<id>): `.",
    "4. Run both checks on the last of these commits. An entry or index that is not committed yet fails them.",
    "",
    "`scripts/oracle-diff-round4.mjs --check` and `docs/audit/r4-repros/check-reported-evidence.synthetic.mjs`",
    "apply the rule, and the `" + gate + "` gate runs both. Both count the rows of the area reports,",
    "so a stale index passes neither. They still refuse:",
    "",
    "- a changed count with no entry, or with an entry for other counts;",
    "- a second entry for the same finding;",
    "- an entry for an unknown finding, or for a cohort whose count is still the frozen one;",
    "- a disagreeing row outside the reviewed set, even if the count is right;",
    "- a reviewed row that was deleted or renamed instead of resolved;",
    "- an entry whose commit names another queue item or none;",
    "- a row that disagrees again while a later pull request resolves another one, at the same count;",
    "- any change to a cohort triaged as a documentation ambiguity, because it has no finding to cite.",
    "",
    "The evidence check also reads the finding rows and the values behind two findings. It refuses these as well:",
    "",
    "- any edit to a field of a frozen finding row, even with an entry;",
    "- a live row of `R4-ORACLE-001` without two different `sqrt` values, one from each side;",
    "- a live row of `R4-ORACLE-003` where the implementation has an ideal rate or the oracle has none.",
    "",
    "When a later pull request changes the same cohort again, it replaces the entry. The new one starts at the",
    "frozen count again and cites the later item. That holds even if the change only restores ids that the",
    "earlier pull request once recorded. An entry or index that was committed under a wrong subject is taken",
    "back in one commit, both files together as they are on the base branch, and both are added again in the",
    "next. If a merge of the base branch conflicts in the index, regenerate the index before you commit that",
    "merge.",
  ];
}

function openGaps() {
  const others = ["commit scope", "protected-regions", "audit-status"].map(gateNumber);
  return [
    "## Open items",
    "",
    "Recorded on 10 Dec 2026 by queue item gates-04-mutation-suite-cadence. Every gate in the aggregate has",
    "exactly one case: the manifest check rejects a missing, extra or reordered case, and `npm test` runs that",
    "check. No gate is without a case. What remains open:",
    "",
    "1. **No automatic CI run, and the CI lane needs the workflow on the default branch.** Queue item",
    "   gates-04b-dispatch-lane makes `scripts/ci-workflow-schema.mjs` expect a dispatch-only `mutations` lane",
    "   in `.github/workflows/ci-optional.yml` (job limit 60 minutes; never a required check), with its",
    "   `docs/ci.md` entry and generated `docs/review/attack-surface.md` row. The workflow file itself is",
    "   committed by hand after review, and GitHub dispatches only a workflow on the default branch (`main`):",
    "   the `mutations` lane can be dispatched only once the hand-committed workflow text with it is there;",
    "   when this was written it was not. The other optional lanes are not affected. Until the `mutations`",
    "   lane can be dispatched, the gate-changing run in the cadence above is a local run and the weekly run",
    "   is the host job named there.",
    "2. **" + gateRef("validator") + " has no rejection case.** The gate exits zero when its toolchain is missing,",
    "   so its case can only show the `SKIPPED` line. Nothing planted makes this gate fail.",
    "3. **One case per gate.** The manifest check allows exactly one case for each gate, so a gate with several",
    "   rules has only one of them planted here. Among the rules with no case:",
    "   - " + gateRef("commit scope") + ": a path outside a queue item's declared areas. The runner passes neither",
    "     the areas file nor the CI flag to the copy, so this rule cannot run under the suite as it is.",
    "   - " + gateRef("protected-regions") + ": a change row that is deleted, rewritten, moved or inserted out of",
    "     order; a merge that drops a recorded protected change; an edit inside a named region.",
    "   - " + gateRef("audit-status") + ": a changed frozen status table; a fixed row that cites an unmerged or",
    "     unknown pull request.",
    "   - " + gateRef("secret scan") + ": every shape except the one base58 marker, and a finding that is only in",
    "     the branch history.",
    "   - " + gateRef("verification index") + ": a changed CI workflow. Only a stale generated index is planted.",
    "",
    "   These rules are tested elsewhere, not by a case in this suite: in the selftest gates that run those",
    "   scripts' own test files and, for the workflow, in `scripts/selftest.mjs`. On 10 Dec 2026 other queue",
    "   items were changing gates " + others.slice(0, -1).join(", ") + " and " + others.at(-1) + ", so no case was added for them.",
    "4. **CI commands outside the aggregate.** The case list must equal the aggregate's gate list, so nothing is",
    "   planted against the commands the CI jobs run directly: `npm run typecheck`, the full",
    "   `node scripts/e2e.mjs`, the pre-install `node scripts/lockfile-check.mjs` and the history preflight. The",
    "   dispatch-only lanes are not covered either.",
    "5. **CI-only modes.** Each copy gets a minimal environment, so " + gateRef("perf-budgets") + " runs here",
    "   without its measurement mode (`BARK_PERF_RUN=1`), which CI sets on trunk runs only.",
    "6. **A fixed time limit.** Each clean and mutated command of every case gets " + COMMAND_TIMEOUT_MS / 1000 + " seconds",
    "   (`COMMAND_TIMEOUT_MS`); the aggregate sets no limit per gate. The limit was 240 seconds until the weekly",
    "   host run of 11 Dec 2026, where it killed the clean control of `unit tests` on a loaded host (an `ERROR`,",
    "   not a test failure); it now fits a full `npm test` there. A gate that still exceeds it on a busier host",
    "   is reported as `ERROR`, with no verdict.",
    "7. **No result file.** The runner only prints its verdicts. Its output names neither the commit nor the",
    "   Node version, so whoever runs it has to record them.",
  ];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(); } catch (error) { console.error("gate mutations: " + error.message); process.exitCode = 1; }
}
