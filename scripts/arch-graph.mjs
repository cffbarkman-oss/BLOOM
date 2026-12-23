#!/usr/bin/env node
/** Generate/check the direct workspace package graph inside docs/architecture.md. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { DEPENDENCY_FIELDS, dependencyMap, loadWorkspace } from "./supply-chain-inventory.mjs";

const START = "<!-- workspace-graph:start -->";
const END = "<!-- workspace-graph:end -->";
const DOCUMENT = "docs/architecture.md";
// Every comment that names the block, including misspelled ones.
const MARKER_LIKE = /<!--\s*workspace-graph\b/iu;

const manifestPath = (path) => path === "" ? "package.json" : path + "/package.json";

/** Fail on every dangling @bark reference at once, in an order independent of the input's. */
function assertKnownTargets(manifests, workspaces) {
  const unknown = [];
  // The root container is not a graph node, but its references must resolve too.
  for (const path of [...manifests.keys()].sort()) {
    for (const field of DEPENDENCY_FIELDS) {
      const names = Object.keys(dependencyMap(manifests.get(path), field, manifestPath(path))).sort();
      for (const target of names) {
        if (target.startsWith("@bark/") && !workspaces.has(target)) {
          unknown.push(manifestPath(path) + ": unknown workspace dependency in " + field + ": " + target);
        }
      }
    }
  }
  if (unknown.length > 0) throw new Error(unknown.join("\n"));
}

export function workspaceGraph(root) {
  const { manifests, workspaces } = loadWorkspace(root);
  assertKnownTargets(manifests, workspaces);
  // Sort by package identity, not directory enumeration or JSON property order.
  return [...workspaces.keys()].sort().map((name) => {
    const path = workspaces.get(name);
    const edges = Object.fromEntries(DEPENDENCY_FIELDS.map((field) => [
      field,
      Object.keys(dependencyMap(manifests.get(path), field, manifestPath(path)))
        .filter((target) => workspaces.has(target)).sort(),
    ]));
    return { name, path, edges };
  });
}

export function renderGraph(graph) {
  const packages = new Map(graph.map(({ name, path }) => [name, path]));
  const link = (name) => `[${name}](../${packages.get(name)}/package.json)`;
  const cell = (names) => names.length ? names.map(link).join(", ") : "—";
  return [
    START,
    "",
    "Generated from `packages/*/package.json` and registered `apps/*/package.json` by `node scripts/arch-graph.mjs --write`.",
    "CI checks this graph with `--check`.",
    "Read each row as directed edges from the package on the left to its direct workspace",
    "dependencies on the right; a dash means no edges in that manifest field. All workspace",
    "packages are included, even if they have no edges. The root workspace container and",
    "external dependencies are not nodes; see [development dependencies](dev-dependencies.md)",
    "and [licences](licences.md) for the external inventory. Development edges are distinct from runtime dependencies.",
    "This is a package graph, not a runtime call graph or production-readiness claim.",
    "",
    "| Workspace package | Dependencies | Optional dependencies | Peer dependencies | Dev dependencies |",
    "| --- | --- | --- | --- | --- |",
    ...graph.map(({ name, edges }) => `| ${link(name)} | ${DEPENDENCY_FIELDS.map((field) => cell(edges[field])).join(" | ")} |`),
    "",
    END,
  ].join("\n");
}

/** Line indexes of the only valid marker pair; anything ambiguous is an error, never a guess. */
function blockBounds(lines) {
  const fail = (reason) => {
    throw new Error(DOCUMENT + ": expected exactly one ordered workspace graph block: " + reason);
  };
  const starts = [];
  const ends = [];
  lines.forEach((line, index) => {
    if (line === START) starts.push(index);
    else if (line === END) ends.push(index);
    // An inline, indented or misspelled marker means the block's real extent is unclear.
    else if (MARKER_LIKE.test(line)) fail("malformed marker on line " + (index + 1) + "; each marker must be alone on its line");
  });
  for (const [marker, found] of [[START, starts], [END, ends]]) {
    if (found.length === 0) fail("missing " + marker);
    if (found.length > 1) fail("duplicate " + marker + " on lines " + found.map((index) => index + 1).join(", "));
  }
  if (ends[0] < starts[0]) fail("end marker on line " + (ends[0] + 1) + " precedes start marker on line " + (starts[0] + 1));
  return [starts[0], ends[0]];
}

export function renderArchitecture(original, graph) {
  const lines = original.split("\n");
  const [start, end] = blockBounds(lines);
  return [...lines.slice(0, start), renderGraph(graph), ...lines.slice(end + 1)].join("\n");
}

export function updateArchitecture(root, { write = false } = {}) {
  const path = join(root, DOCUMENT);
  const original = readFileSync(path, "utf8");
  const graph = workspaceGraph(root);
  const rendered = renderArchitecture(original, graph);
  if (original !== rendered) {
    if (!write) throw new Error(DOCUMENT + ": stale workspace graph; run node scripts/arch-graph.mjs --write");
    writeFileSync(path, rendered);
  }
  return graph.length;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length !== 1 || !["--write", "--check"].includes(args[0])) {
    console.error("usage: node scripts/arch-graph.mjs --write | --check");
    process.exitCode = 2;
  } else {
    try {
      const count = updateArchitecture(process.cwd(), { write: args[0] === "--write" });
      console.log("workspace package graph " + (args[0] === "--write" ? "regenerated" : "ok") + ": " + count + " packages");
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
}
