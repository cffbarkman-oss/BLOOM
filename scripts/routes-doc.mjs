#!/usr/bin/env node
/**
 * The HTTP route reference, generated from the route table.
 *
 * docs/serve.md hand-listed endpoints, and nothing checked the list against @bark/api's ROUTES. This
 * generates docs/routes.md from the table and fails two ways: the generated file is stale, or
 * docs/serve.md mentions a path the table does not have.
 *
 * Usage: node scripts/routes-doc.mjs [--check]
 */

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = process.cwd();
const NL = String.fromCharCode(10);
const { ROUTES } = await import(pathToFileURL(join(ROOT, "packages/api/dist/src/routes.js")).href);

const problems = [];
for (const route of ROUTES) {
  if (typeof route.description !== "string" || route.description.length < 8) problems.push(route.method + " " + route.path + " has no description");
}

// every path serve.md mentions must exist in the table
const serve = readFileSync(join(ROOT, "docs/serve.md"), "utf8");
const known = new Set(ROUTES.map((route) => route.path));
for (const match of serve.matchAll(/\b(GET|POST) (\/[A-Za-z0-9:._/-]+)/g)) {
  const path = match[2].replace(/[.,)]+$/, "");
  if (!known.has(path)) problems.push("docs/serve.md mentions " + match[1] + " " + path + " but the route table does not have it");
}

const lines = [
  "# Routes",
  "",
  "Generated from the route table in @bark/api. Regenerate with node scripts/routes-doc.mjs.",
  "",
  "| Method | Path | Auth | Rate limit | Type | What it does |",
  "| --- | --- | --- | --- | --- | --- |",
];
for (const route of ROUTES) {
  const limit = route.rateLimit.max + " / " + route.rateLimit.windowSeconds + "s";
  lines.push("| " + route.method + " | " + route.path + " | " + route.auth + " | " + limit + " | " + (route.responseType ?? "json") + " | " + route.description + " |");
}
lines.push("");

const rendered = lines.join(NL);

if (process.argv.includes("--check")) {
  if (problems.length > 0) {
    console.log("route reference failed:");
    for (const problem of problems) console.log("  - " + problem);
    process.exit(1);
  }
  if (readFileSync(join(ROOT, "docs/routes.md"), "utf8") !== rendered) {
    console.log("docs/routes.md is stale; run node scripts/routes-doc.mjs");
    process.exit(1);
  }
  console.log("route reference ok: " + ROUTES.length + " routes described");
} else {
  if (problems.length > 0) {
    console.log("route reference failed:");
    for (const problem of problems) console.log("  - " + problem);
    process.exit(1);
  }
  writeFileSync(join(ROOT, "docs/routes.md"), rendered);
  console.log("wrote docs/routes.md: " + ROUTES.length + " routes");
}
