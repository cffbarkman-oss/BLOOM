#!/usr/bin/env node
/**
 * The serve flag reference, generated from the script's own parsing.
 *
 * serve has flags that the README does not list and the CLI reference cannot see. This reads every
 * arg() call and --flag literal out of the launcher and its pure argument parser, requires each of them to be described in
 * docs/serve-flags.json, and requires every described flag to still be parsed. The table is compared,
 * never hand-edited.
 *
 * Usage: node scripts/serve-doc.mjs [--check]
 */

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const NL = String.fromCharCode(10);
const source = ["scripts/serve.mjs", "scripts/serve-args.mjs"].map(path => readFileSync(join(ROOT, path), "utf8")).join(NL);
const meta = JSON.parse(readFileSync(join(ROOT, "docs/serve-flags.json"), "utf8"));

const actual = new Set([
  ...[...source.matchAll(/arg\("([a-z-]+)"/g)].map((match) => "--" + match[1]),
  ...[...source.matchAll(/"--([a-z-]+)"/g)].map((match) => "--" + match[1]).filter((flag) => flag !== "--"),
]);
const described = new Set(meta.flags.map((entry) => entry.flag));

const problems = [];
for (const flag of actual) if (!described.has(flag)) problems.push("serve parses a flag with no description: " + flag);
for (const flag of described) if (!actual.has(flag)) problems.push("documented but no longer parsed: " + flag);
for (const entry of meta.flags) {
  if (typeof entry.why !== "string" || entry.why.length < 12) problems.push(entry.flag + " has no reason");
  if (typeof entry.default !== "string") problems.push(entry.flag + " has no stated default");
}

const out = [
  "# Serve flags",
  "",
  "Generated from the serve launcher, its argument parser and docs/serve-flags.json. Regenerate with node scripts/serve-doc.mjs.",
  "",
  "| Flag | Takes | Default | What it does |",
  "| --- | --- | --- | --- |",
];
for (const entry of meta.flags) out.push("| " + entry.flag + " | " + entry.takes + " | " + entry.default + " | " + entry.why + " |");
out.push("");

const rendered = out.join(NL);
if (process.argv.includes("--check")) {
  if (problems.length > 0) {
    console.log("serve flag reference failed:");
    for (const problem of problems) console.log("  - " + problem);
    process.exit(1);
  }
  if (readFileSync(join(ROOT, "docs/serve-flags.md"), "utf8") !== rendered) {
    console.log("docs/serve-flags.md is stale; run node scripts/serve-doc.mjs");
    process.exit(1);
  }
  console.log("serve flag reference ok: " + described.size + " flags described");
} else {
  if (problems.length > 0) {
    console.log("serve flag reference failed:");
    for (const problem of problems) console.log("  - " + problem);
    process.exit(1);
  }
  writeFileSync(join(ROOT, "docs/serve-flags.md"), rendered);
  console.log("wrote docs/serve-flags.md: " + described.size + " flags");
}
