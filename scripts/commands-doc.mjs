#!/usr/bin/env node
/**
 * The command reference, generated from the CLI's own usage text.
 *
 * The README described an earlier shape of the project, and no check could notice. This reads the
 * commands out of the legacy main.ts and read-only project-cmd.ts usage blocks, describes each
 * from docs/commands.json, and fails when
 * either list has something the other does not.
 *
 * Usage: node scripts/commands-doc.mjs [--check]
 */

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const NL = String.fromCharCode(10);
const mainPath = join(ROOT, "packages/cli/src/main.ts");
const projectPath = join(ROOT, "packages/cli/src/project-cmd.ts");
const entryPath = join(ROOT, "packages/cli/src/entry.ts");
const metaPath = join(ROOT, "docs/commands.json");
const targetPath = join(ROOT, "docs/commands.md");

/** Command names as the CLI's usage block prints them. */
function usageCommands(source, usageName) {
  const start = source.indexOf("const " + usageName + " = [");
  const end = source.indexOf("].join(", start);
  if (start < 0 || end < 0) throw new Error("could not find usage block " + usageName);
  const block = source.slice(start, end);
  const names = new Set();
  for (const match of block.matchAll(/bark-recon ([a-z]+(?:-[a-z]+)*)\b/g)) names.add(match[1]);
  return [...names];
}

const mainSource = readFileSync(mainPath, "utf8");
const projectSource = readFileSync(projectPath, "utf8");
const projectUsage = usageCommands(projectSource, "PROJECT_USAGE");
const usage = [...usageCommands(mainSource, "USAGE"), ...projectUsage];
const meta = JSON.parse(readFileSync(metaPath, "utf8"));
const problems = [];
const entrySource = readFileSync(entryPath, "utf8");
for (const name of projectUsage) {
  if (!entrySource.includes('command === "' + name + '"')) problems.push("project command is not dispatched by CLI entry: " + name);
}
for (const name of usage.filter((name, i) => usage.indexOf(name) !== i)) problems.push("duplicate CLI usage command: " + name);
const described = new Map(meta.commands.map((command) => [command.name, command]));
const commandNames = meta.commands.map((command) => command.name);
for (const name of commandNames.filter((value, index, all) => all.indexOf(value) !== index)) {
  problems.push("docs/commands.json repeats the command " + name);
}

for (const name of usage) {
  if (!described.has(name)) problems.push("the CLI has a command with no description: " + name);
}
for (const command of meta.commands) {
  if (!usage.includes(command.name)) problems.push("described but not in the usage block: " + command.name);
}

// JSON coverage is declared, not assumed: a --json command is either shape-checked in the CLI
// harness or it says why it cannot be, and the two lists must agree
const harness = readFileSync(join(ROOT, "scripts/cli-check.mjs"), "utf8");
const shapedWithJson = new Set();
for (const match of harness.matchAll(/args: \["([a-z]+(?:-[a-z]+)*)"[^\]]*\][^}]*jsonKeys/g)) shapedWithJson.add(match[1]);

for (const command of meta.commands) {
  const declaresJson = command.flags.some((flag) => flag.includes("--json"));
  if (!declaresJson) continue;
  const coverage = command.json;
  if (coverage === undefined) {
    problems.push(command.name + " declares --json but does not say whether its shape is checked");
    continue;
  }
  if (coverage.covered === true && !shapedWithJson.has(command.name)) {
    problems.push(command.name + " claims a checked JSON shape but the harness has no jsonKeys case for it");
  }
  if (coverage.covered === false) {
    if (typeof coverage.why !== "string" || coverage.why.length < 10) {
      problems.push(command.name + " declares unchecked JSON without a reason");
    }
    if (shapedWithJson.has(command.name)) {
      problems.push(command.name + " is marked unchecked but the harness checks its shape");
    }
  }
}

// Each disjoint command parser has a hand-written guard. Keep the prior legacy guard strict;
// do not add project-only flags to the protected legacy parser.
function checkGuard(name, guardedSource, sources) {
  const guardMatch = /const known = new Set\(\[([^\]]+)\]\)/.exec(guardedSource);
  if (guardMatch === null) {
    problems.push(name + " has no known-flag guard to check");
    return;
  }
  const guarded = new Set([...guardMatch[1].matchAll(/"(--[a-z-]+)"/g)].map((match) => match[1]));
  const used = new Set();
  for (const source of sources) {
    for (const match of source.matchAll(/"(--[a-z-]+)"/g)) {
      if (match[1] !== "--" && match[1] !== "--help") used.add(match[1]);
    }
  }
  for (const flag of used) if (!guarded.has(flag)) problems.push(name + " guard does not know " + flag);
  for (const flag of guarded) if (!used.has(flag)) problems.push(name + " guard knows " + flag + " but no source uses it");
}
const legacySources = readdirSync(join(ROOT, "packages/cli/src"))
  .filter(name => name.endsWith(".ts") && name !== "project-cmd.ts" && name !== "entry.ts")
  .map(name => readFileSync(join(ROOT, "packages/cli/src", name), "utf8"));
checkGuard("main.ts", mainSource, legacySources);
checkGuard("project-cmd.ts", projectSource, [projectSource, entrySource]);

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
    ...(command.json !== undefined ? ["**JSON shape:** " + (command.json.covered ? "checked in the CLI harness" : "not checked: " + command.json.why)] : []),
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
