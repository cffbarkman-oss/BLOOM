#!/usr/bin/env node
/**
 * The command reference, generated from the CLI's own usage text.
 *
 * The README described an earlier shape of the project, and no check could notice. This reads the
 * commands out of legacy-args.ts and the isolated command usage blocks, describes each
 * from docs/commands.json, and fails when
 * either list has something the other does not.
 *
 * Usage: node scripts/commands-doc.mjs [--check]
 */

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const NL = String.fromCharCode(10);
const mainPath = join(ROOT, "packages/cli/src/legacy-args.ts");
const projectPath = join(ROOT, "packages/cli/src/project-cmd.ts");
const readPath = join(ROOT, "packages/cli/src/read-cmd.ts");
const replayPath = join(ROOT, "packages/cli/src/replay-cmd.ts");
const backupPath = join(ROOT, "packages/cli/src/backup-cmd.ts");
const operatorPath = join(ROOT, "packages/cli/src/operator-cmd.ts");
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
const readSource = readFileSync(join(ROOT, "packages/cli/src/read-usage.ts"), "utf8") + readFileSync(readPath, "utf8");
const readUsage = usageCommands(readSource, "READ_USAGE");
const replaySource = readFileSync(replayPath, "utf8");
const replayUsage = usageCommands(replaySource, "REPLAY_USAGE");
const backupSource = readFileSync(backupPath, "utf8");
const backupUsage = usageCommands(backupSource, "BACKUP_USAGE");
const operatorSource = readFileSync(operatorPath, "utf8");
const operatorUsage = usageCommands(operatorSource, "OPERATOR_USAGE");
const usage = [...usageCommands(mainSource, "USAGE"), ...projectUsage, ...readUsage, ...replayUsage, ...backupUsage, ...operatorUsage];
const meta = JSON.parse(readFileSync(metaPath, "utf8"));
const problems = [];
const entrySource = readFileSync(entryPath, "utf8");
for (const name of [...projectUsage, ...readUsage, ...replayUsage, ...backupUsage, ...operatorUsage]) {
  if (!entrySource.includes('command === "' + name + '"')) problems.push("isolated command is not dispatched by CLI entry: " + name);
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
const replayModules = new Set(["replay-cmd.ts", "replay.ts", "replay-journal.ts", "replay-models.ts"]);
const backupModules = new Set(["backup-cmd.ts", "backup.ts"]);
const operatorModules = new Set(["operator-cmd.ts", "operator-doctor.ts", "operator-status.ts"]);
const legacySources = readdirSync(join(ROOT, "packages/cli/src"), { recursive: true })
  .filter(name => name.endsWith(".ts") && name !== "project-cmd.ts" && name !== "read-cmd.ts" && name !== "entry.ts" && !replayModules.has(name) && !backupModules.has(name) && !operatorModules.has(name))
  .map(name => readFileSync(join(ROOT, "packages/cli/src", name), "utf8"));
checkGuard("legacy-args.ts", mainSource, legacySources);
checkGuard("project-cmd.ts", projectSource, [projectSource, entrySource]);
checkGuard("replay-cmd.ts", replaySource, [replaySource]);
checkGuard("backup-cmd.ts", backupSource, [backupSource]);
checkGuard("operator-cmd.ts", operatorSource, [operatorSource]);
const operatorGuardFlags = /const known = new Set\(\[([^\]]+)\]\)/.exec(operatorSource)?.[1].match(/--[a-z-]+/g) ?? [];
for (const name of operatorUsage) {
  const flags = new RegExp('"  bark-recon ' + name + ' ([^"]+)"').exec(operatorSource)?.[1].match(/--[a-z-]+/g) ?? [];
  const docFlags = described.get(name)?.flags.flatMap(flag => flag.match(/--[a-z-]+/g) ?? []) ?? [];
  const exits = Object.keys(described.get(name)?.exits ?? {});
  if (JSON.stringify(flags.sort()) !== JSON.stringify(operatorGuardFlags.sort()) ||
      JSON.stringify(flags) !== JSON.stringify(docFlags.sort()) ||
      JSON.stringify(exits.sort()) !== JSON.stringify(["0", "1", "2"])) problems.push(name + " parser/usage/docs contract mismatch");
}
const replayUsageFlags = /"  bark-recon replay ([^"]+)"/.exec(replaySource)?.[1].match(/--[a-z-]+/g) ?? [];
const replayGuardFlags = /const known = new Set\(\[([^\]]+)\]\)/.exec(replaySource)?.[1].match(/--[a-z-]+/g) ?? [];
const replayDocFlags = described.get("replay")?.flags.flatMap(flag => flag.match(/--[a-z-]+/g) ?? []) ?? [];
if (JSON.stringify(replayUsageFlags.sort()) !== JSON.stringify(replayGuardFlags.sort()) ||
    JSON.stringify(replayUsageFlags) !== JSON.stringify(replayDocFlags.sort())) problems.push("replay parser/usage/docs flag mismatch");
// Backup has its own strict required-flag map for each operation. Compare
// its exact subcommand sets and individual required flags with help and docs.
const backupLines = [...backupSource.matchAll(/"  bark-recon backup ([a-z]+)([^"]*)"/g)];
const backupRequired = /const requiredByOperation = \{([^}]+)\} as const;/.exec(backupSource)?.[1] ?? "";
const backupRows = [...backupRequired.matchAll(/^  ([a-z]+): \[([^\]]+)\],$/gm)];
const backupFlags = text => text.match(/--[a-z-]+/g) ?? [];
const sorted = values => JSON.stringify([...values].sort());
const distinctSorted = values => sorted(new Set(values));
if (backupLines.length !== backupRows.length ||
    new Set(backupLines.map(row => row[1])).size !== backupLines.length ||
    new Set(backupRows.map(row => row[1])).size !== backupRows.length ||
    sorted(backupLines.map(row => row[1])) !== sorted(backupRows.map(row => row[1]))) {
  problems.push("backup parser/usage operations mismatch");
}
for (const [, operation, usageFlags] of backupLines) {
  const match = backupRows.find(row => row[1] === operation);
  if (sorted(backupFlags(usageFlags)) !== sorted(backupFlags(match?.[2] ?? ""))) {
    problems.push("backup parser/usage flags mismatch for " + operation);
  }
}
const backupDoc = described.get("backup");
const backupGuard = /const known = new Set\(\[([^\]]+)\]\)/.exec(backupSource)?.[1] ?? "";
const backupUnion = distinctSorted(backupLines.flatMap(row => backupFlags(row[2])));
if (sorted(backupDoc?.subcommands ?? []) !== sorted(backupLines.map(row => row[1])) ||
    backupUnion !== sorted(backupFlags(backupGuard)) ||
    backupUnion !== sorted((backupDoc?.flags ?? []).flatMap(backupFlags)) ||
    sorted(Object.keys(backupDoc?.exits ?? {})) !== sorted(["0", "1", "2"])) {
  problems.push("backup parser/usage/docs contract mismatch");
}
// The new command-specific node:util parser has an explicit allowlist per
// subcommand. Match its schemas to usage, docs, and each JSON harness case.
const readLines = [...readSource.matchAll(/"  bark-recon ([a-z]+) ([a-z]+)([^"]*)"/g)];
const schemaLines = [...readSource.matchAll(/^  "([a-z]+ [a-z]+)": \{ count: \d+, options: (.*) \},$/gm)];
const schemaByName = new Map(schemaLines.map(match => [match[1], match[2]]));
const usagePairs = readLines.map(match => match[1] + " " + match[2]);
const schemaFilename = pair => pair.replace(" ", "-") + ".schema.json";
const jsonPairs = new Set([...harness.matchAll(/args: \["([a-z]+)", "([a-z]+)"[^\]]*\][^}]*jsonKeys/g)]
  .map(match => match[1] + " " + match[2]));
const sharedFlags = (name) => {
  const line = new RegExp("const " + name + " = \\{([^\\n]+)").exec(readSource)?.[1] ?? "";
  return [...line.matchAll(/(?:"([a-z-]+)"|([a-z-]+)): \{ type: "(?:string|boolean)"/g)]
    .map(match => "--" + (match[1] ?? match[2])).filter(flag => flag !== "--help");
};
const same = (a, b) => JSON.stringify([...new Set(a)].sort()) === JSON.stringify([...new Set(b)].sort());
if (!readSource.includes('from "node:util"') || !/parseArgs\(\{[^}]*strict: true/.test(readSource)) {
  problems.push("read-cmd.ts must use strict node:util parseArgs");
}
if (!same(usagePairs, schemaByName.keys()) || usagePairs.length !== new Set(usagePairs).size ||
    schemaLines.length !== schemaByName.size) problems.push("read-only usage and parser subcommands differ");
// Every subcommand must publish a stable, independently addressable output
// schema. Workspace read-command tests validate actual payloads against them.
const schemaDirectory = join(ROOT, "docs/cli-schemas");
const expectedSchemas = ["common.schema.json", ...usagePairs.map(schemaFilename)];
try {
  const schemaFiles = readdirSync(schemaDirectory).filter(file => file.endsWith(".schema.json"));
  if (!same(schemaFiles, expectedSchemas)) problems.push("CLI output schema inventory differs from read subcommands");
  for (const filename of expectedSchemas) {
    const schema = JSON.parse(readFileSync(join(schemaDirectory, filename), "utf8"));
    if (schema.$schema !== "https://json-schema.org/draft/2020-12/schema" || typeof schema.title !== "string") {
      problems.push("Invalid CLI output schema metadata: " + filename);
    }
  }
} catch {
  problems.push("Missing or malformed CLI output schema");
}
for (const [, command, subcommand, flags] of readLines) {
  const pair = command + " " + subcommand;
  const schema = schemaByName.get(pair) ?? "";
  const parserFlags = [...sharedFlags("outputOptions"), ...(schema.includes("dataOptions") ? sharedFlags("dataOptions") : []),
    ...[...schema.matchAll(/(?:"([a-z-]+)"|([a-z-]+)): \{ type: "(?:string|boolean)"/g)].map(match => "--" + (match[1] ?? match[2]))];
  if (!same(parserFlags, flags.match(/--[a-z-]+/g) ?? [])) problems.push(pair + " parser/usage flag mismatch");
  if (!jsonPairs.has(pair)) problems.push(pair + " lacks a JSON shape case");
}
for (const name of readUsage) {
  const command = described.get(name);
  if (!command) continue;
  const lines = readLines.filter(match => match[1] === name);
  if (!same(command.subcommands ?? [], lines.map(match => match[2]))) problems.push(name + " docs subcommands differ from usage");
  if (!same(command.flags.flatMap(flag => flag.match(/--[a-z-]+/g) ?? []),
    lines.flatMap(match => match[3].match(/--[a-z-]+/g) ?? []))) problems.push(name + " docs flags differ from usage");
  if (!same(Object.keys(command.exits), ["0", "2", "3", "4"])) problems.push(name + " read exit codes differ from contract");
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
    ...(command.examples ?? []).map(example => "    " + example),
    "",
    "**Flags:** " + command.flags.map((flag) => flag).join(" · "),
    "",
    "**Exit codes:** " + Object.entries(command.exits).map(([code, meaning]) => code + " " + meaning).join(" · "),
    ...(command.json !== undefined ? ["**JSON shape:** " + (command.json.covered ? "checked in the CLI harness" : "not checked: " + command.json.why)] : []),
    ...(readUsage.includes(command.name) ? [
      "**JSON schemas (v1):** " + usagePairs.filter(pair => pair.startsWith(command.name + " "))
        .map(pair => "[" + pair + "](cli-schemas/" + schemaFilename(pair) + ")").join(" · "),
      "See the [read CLI schema contract](cli-schemas/README.md) for output scope and exit conventions.",
    ] : []),
    ...(command.notes ? ["", command.notes] : []),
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
