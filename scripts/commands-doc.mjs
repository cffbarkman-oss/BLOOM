#!/usr/bin/env node
/**
 * The command reference, generated from the CLI's own usage text.
 *
 * The README described an earlier shape of the project, and no check could notice. This reads the
 * commands out of packages/cli/src/main.ts, describes each from docs/commands.json, and fails when
 * either list has something the other does not.
 *
 * Usage: node scripts/commands-doc.mjs [--check]
 */

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const NL = String.fromCharCode(10);
const mainPath = join(ROOT, "packages/cli/src/main.ts");
const metaPath = join(ROOT, "docs/commands.json");
const targetPath = join(ROOT, "docs/commands.md");

/** Command names as the CLI's usage block prints them. */
function usageCommands(source) {
  const start = source.indexOf("const USAGE = [");
  const end = source.indexOf("].join(", start);
  if (start < 0 || end < 0) throw new Error("could not find the usage block in main.ts");
  const block = source.slice(start, end);
  const names = new Set();
  for (const match of block.matchAll(/bark-recon ([a-z]+)/g)) names.add(match[1]);
  return [...names];
}

const usage = usageCommands(readFileSync(mainPath, "utf8"));
const meta = JSON.parse(readFileSync(metaPath, "utf8"));
const described = new Map(meta.commands.map((command) => [command.name, command]));

const problems = [];
for (const name of usage) {
  if (!described.has(name)) problems.push("the CLI has a command with no description: " + name);
}
for (const command of meta.commands) {
  if (!usage.includes(command.name)) problems.push("described but not in the usage block: " + command.name);
}

const out = [
  "# Commands",
  "",
  "Generated from the CLI usage block and docs/commands.json. Regenerate with node scripts/commands-doc.mjs.",
  "",
  "Exit codes are part of each contract. A command that exits 0 on a wrong answer is a command a",
  "script cannot trust.",
  "",
  "| Command | What it does |",
  "| --- | --- |",
];
for (const command of meta.commands) {
  out.push("| " + command.name + " | " + command.summary + " |");
}

for (const command of meta.commands) {
  out.push(
    "",
    "## " + command.name,
    "",
    "    " + command.example,
    "",
    "**Flags:** " + command.flags.map((flag) => flag).join(" · "),
    "",
    "**Exit codes:** " + Object.entries(command.exits).map(([code, meaning]) => code + " " + meaning).join(" · "),
  );
}

const rendered = out.join(NL) + NL;

if (process.argv.includes("--check")) {
  if (problems.length > 0) {
    console.log("command reference failed:");
    for (const problem of problems) console.log("  - " + problem);
    process.exit(1);
  }
  if (readFileSync(targetPath, "utf8") !== rendered) {
    console.log("docs/commands.md is stale; run node scripts/commands-doc.mjs");
    process.exit(1);
  }
  console.log("command reference ok: " + usage.length + " commands described");
} else {
  if (problems.length > 0) {
    console.log("command reference failed:");
    for (const problem of problems) console.log("  - " + problem);
    process.exit(1);
  }
  writeFileSync(targetPath, rendered);
  console.log("wrote docs/commands.md: " + usage.length + " commands");
}
