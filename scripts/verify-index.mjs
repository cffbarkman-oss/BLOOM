#!/usr/bin/env node
/**
 * The verification index, generated from CI.
 *
 * CI runs the aggregate gate runner, not a second copy of its list. Expand the workflow entry
 * point using the runner’s exported gate manifest; docs/verification.json describes those checks.
 *
 * Neither file is allowed to drift: a CI step with no description fails the check, and a described
 * command that CI no longer runs fails it too. A generated artifact is compared, never trusted.
 *
 * Usage: node scripts/verify-index.mjs [--check]
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GATES } from "./check-all.mjs";
import { mergeCommand, shardCommand, validateWorkflowSchema } from "./ci-workflow-schema.mjs";
import { UNIT_GATE, UNIT_SHARDS, planGates } from "./gate-shards.mjs";

const ROOT = process.cwd();
const WORKFLOW = join(ROOT, ".github/workflows/ci.yml");
const OPTIONAL = join(ROOT, ".github/workflows/ci-optional.yml");
const META = join(ROOT, "docs/verification.json");
const TARGET = join(ROOT, "docs/verification.md");
const NL = String.fromCharCode(10);

// Verify each job against the parsed workflow schema. Documentation includes
// the unique mandatory direct commands, not the dispatch-only network lanes.
// Shared prerequisites intentionally run independently on each job and Node.
const problems = [];
let prerequisites = [];
try {
  const mandatory = validateWorkflowSchema("automatic", readFileSync(WORKFLOW, "utf8"));
  validateWorkflowSchema("optional", readFileSync(OPTIONAL, "utf8"));
  const jobCommands = ["build", "unit", "system", "shards", "gates"].flatMap(name =>
    mandatory.jobs[name].steps.flatMap(step => step.run ? [step.run] : []));
  // The aggregate entry point is expanded below. Only schema-approved repeated
  // prerequisites can appear here; unknown/duplicate job commands fail above.
  prerequisites = [...new Set(jobCommands)].filter(command => command !== shardCommand && command !== mergeCommand);
} catch (error) {
  problems.push("CI workflow schema: " + error.message);
}
const gateCommands = GATES.map(([, args]) => args.join(" "));
const commands = [...prerequisites, ...gateCommands];
const meta = JSON.parse(readFileSync(META, "utf8"));
const described = new Map(meta.entries.map((entry) => [entry.command, entry]));

const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
if (manifest.scripts.check !== "node scripts/check-all.mjs") {
  problems.push("npm run check does not invoke the documented local gate runner");
}
if (new Set(GATES.map(([name]) => name)).size !== GATES.length) problems.push("local gate names are not unique");
// ci-30: CI runs the manifest in shards. Together they must hold every gate once, and the unit suite once per part.
for (const perf of [false, true]) {
  const placed = Object.values(planGates(perf)).flat();
  for (const [name] of GATES) {
    if (placed.filter(value => value === name).length !== (name === UNIT_GATE ? UNIT_SHARDS : 1)) {
      problems.push("the CI shards do not run this gate exactly once: " + name);
    }
  }
}
// The manual network source probe must never be an aggregate gate.
const sources = commands.filter((command) => command.includes("sources-check.mjs") || command.includes("check:sources"));
if (sources.length !== 1 || sources[0] !== "node scripts/sources-check.mjs --offline") {
  problems.push("CI and local checks must use only the offline source gate");
}

// the verification document claims which gates are timed; derive that from the timing script itself
const timingsSource = readFileSync(join(ROOT, "scripts/gate-timings.mjs"), "utf8");
const gatesBlock = timingsSource.split("const gates = [")[1]?.split("];")[0] ?? "";
const timed = [...gatesBlock.matchAll(/\["([a-z0-9-]+)", \[([^\]]+)\]\]/g)].map((match) => ({
  name: match[1],
  command: "node " + match[2].split(",").map((part) => part.trim().replace(/^"|"$/g, "")).join(" "),
}));
if (timed.length === 0) problems.push("gate-timings.mjs declares no gates");
for (const gate of timed) {
  if (!described.has(gate.command)) problems.push("gate-timings times an undescribed command: " + gate.command);
  if (!existsSync(join(ROOT, gate.command.split(" ")[1]))) problems.push("gate-timings times a script that does not exist: " + gate.command);
}
// Only the explicit workspace and system suites intentionally overlap the
// aggregate. The schema pins each job’s sequence. Retain each suite once in
// the documented direct phase and once in the manifest, rejecting other overlap.
const intentionalOverlap = ["npm test", "npm run test:system"];
for (const command of intentionalOverlap) {
  if (gateCommands.filter(value => value === command).length !== 1) {
    problems.push("The aggregate must retain exactly one " + command + " gate");
  }
}
for (const command of [...new Set(commands.filter((value, index, all) => all.indexOf(value) !== index))]) {
  if (intentionalOverlap.includes(command) && prerequisites.filter(value => value === command).length === 1 && gateCommands.filter(value => value === command).length === 1) continue;
  problems.push("The expanded CI list runs a command twice: " + command);
}
for (const command of commands) {
  if (!described.has(command)) problems.push("CI runs a command with no description: " + command);
}
for (const entry of meta.entries) {
  if (!commands.includes(entry.command)) problems.push("described but no longer run by CI: " + entry.command);
}

const rows = commands.map((command) => {
  const entry = described.get(command);
  return { command, proves: entry?.proves ?? "(undescribed)", fails: entry?.fails ?? "(undescribed)" };
});

const out = ["# What a green build proves", "",
  "Generated from the validated mandatory workflow, scripts/check-all.mjs and docs/verification.json. Build/typecheck, workspace tests and system/e2e are three independent jobs, each with a Node 22 and a Node 24 leg; the aggregate runs on parallel shard machines (scripts/gate-shards.mjs) and a gates leg per Node version judges their results; which legs do the work depends on the run (see docs/ci.md). On a full run (a push to main, a manual dispatch such as the nightly run, or a pull request labelled full-ci) all eight legs work, on Node 22 and Node 24, and the shards run the advisory synthetic perf measurement. On a light run (any other pull request) only build (22) and gates (22) work, without the perf measurement: gates (22) covers the workspace, system and offline e2e dry-run suites through the aggregate, and the other six legs skip every step and report success. Each leg that works fetches main, checks out the event commit with full history, checks the lockfile before installation, installs from the lockfile using the npm cache and builds locally. Shared prerequisites are listed once below. The aggregate command is expanded, including its deliberate repetitions of workspace and system tests. Advisory synthetic perf, SBOM, status, audit and gate summary reports are retained as artifacts from the shards and gates legs that work, so a light run keeps only the Node 22 set and its perf report records not-run. Dispatch-only jobs are validated but not required checks; see docs/ci.md. Regenerate with node scripts/verify-index.mjs.", "",
  "A passing build does not mean everything works. On a full run it means these " + rows.length + " documented command checks completed across the required jobs on Node 22 and on Node 24. On a light run it means they completed once, on Node 22, in build (22) and gates (22); it says nothing about Node 24, the direct unit and system jobs or the perf measurement. docs/unverified.json names the five things that remain unverified.", "",
  "| # | Command | Proves | Fails when |", "| --- | --- | --- | --- |"];
rows.forEach((row, index) => {
  out.push("| " + (index + 1) + " | " + row.command + " | " + row.proves + " | " + row.fails + " |");
});
out.push("", "## Order matters", "", "Install and compile failures stop a job before running its suites. Jobs execute independently and all required checks must pass: the direct suites exercise behaviour and offline composition, and the aggregate retains its full fail-closed gate sequence. On a full run neither Node version nor another job can substitute for a missing required check. On a light run the six legs that do no work report success only to say they were not needed; a failure that only Node 24 or a direct job would show first appears on the next full run.", "", "The " + timed.length + " fast gates are timed by node scripts/gate-timings.mjs, and the other " + (commands.length - timed.length) + " CI commands are not - the slowest timed gate is usually the CLI harness. Durations are not committed, because they describe one machine.", "");

const rendered = out.join(NL) + NL;

if (process.argv.includes("--check")) {
  if (problems.length > 0) {
    console.log("verification index failed:");
    for (const problem of problems) console.log("  - " + problem);
    process.exit(1);
  }
  if (readFileSync(TARGET, "utf8") !== rendered) {
    console.log("docs/verification.md is stale; run node scripts/verify-index.mjs");
    process.exit(1);
  }
  console.log("verification index ok: " + rows.length + " gates described and run");
} else {
  if (problems.length > 0) {
    console.log("verification index failed:");
    for (const problem of problems) console.log("  - " + problem);
    process.exit(1);
  }
  writeFileSync(TARGET, rendered);
  console.log("wrote docs/verification.md: " + rows.length + " gates");
}
