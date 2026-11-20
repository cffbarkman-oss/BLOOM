#!/usr/bin/env node
/**
 * The verification index, generated from CI.
 *
 * Fourteen gates, and no document said what each one proves. The workflow is the authority for what
 * runs and in what order; docs/verification.json says what each command proves and how it fails.
 *
 * Neither file is allowed to drift: a CI step with no description fails the check, and a described
 * command that CI no longer runs fails it too. A generated artifact is compared, never trusted.
 *
 * Usage: node scripts/verify-index.mjs [--check]
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const WORKFLOW = join(ROOT, ".github/workflows/ci.yml");
const META = join(ROOT, "docs/verification.json");
const TARGET = join(ROOT, "docs/verification.md");
const NL = String.fromCharCode(10);

function ciCommands(workflow) {
  const commands = [];
  for (const line of workflow.split(NL)) {
    const match = line.match(/^\s+- run: (.+)$/);
    if (match !== null) commands.push(match[1].trim());
  }
  return commands;
}

const commands = ciCommands(readFileSync(WORKFLOW, "utf8"));
const meta = JSON.parse(readFileSync(META, "utf8"));
const described = new Map(meta.entries.map((entry) => [entry.command, entry]));

const problems = [];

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
// a step pasted twice runs twice and hides nothing; it just makes the gate count a lie
for (const command of [...new Set(commands.filter((value, index, all) => all.indexOf(value) !== index))]) {
  problems.push("CI runs a command twice: " + command);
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
  "Generated from .github/workflows/ci.yml and docs/verification.json. Regenerate with node scripts/verify-index.mjs; the check fails if either list changes without the other.", "",
  "A passing build does not mean everything works. It means these " + rows.length + " things hold, and docs/unverified.json names the five that do not.", "",
  "| # | Command | Proves | Fails when |", "| --- | --- | --- | --- |"];
rows.forEach((row, index) => {
  out.push("| " + (index + 1) + " | " + row.command + " | " + row.proves + " | " + row.fails + " |");
});
out.push("", "## Order matters", "", "Early steps fail fast and generally; later ones are specific. A build that fails at npm test has already been told that the type system, the ledgers and the map agree, and that some behaviour changed.", "", "The " + timed.length + " fast gates are timed by node scripts/gate-timings.mjs, and the other " + (commands.length - timed.length) + " CI commands are not - the slowest timed gate is usually the CLI harness. Durations are not committed, because they describe one machine.", "");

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
