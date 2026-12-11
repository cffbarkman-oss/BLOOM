#!/usr/bin/env node
/** Generate/check the direct workspace package graph inside docs/architecture.md. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { DEPENDENCY_FIELDS, dependencyMap, loadWorkspace } from "./supply-chain-inventory.mjs";

const START = "<!-- workspace-graph:start -->";
const END = "<!-- workspace-graph:end -->";
const DOCUMENT = "docs/architecture.md";

export function workspaceGraph(root) {
  const { manifests, workspaces } = loadWorkspace(root);
  // Sort by package identity, not directory enumeration or JSON property order.
  return [...workspaces.keys()].sort().map((name) => {
    const path = workspaces.get(name);
    const manifest = manifests.get(path);
    const edges = Object.fromEntries(DEPENDENCY_FIELDS.map((field) => {
      const names = Object.keys(dependencyMap(manifest, field, path));
      for (const target of names) {
        if (target.startsWith("@bark/") && !workspaces.has(target)) {
          throw new Error(path + ": unknown workspace dependency in " + field + ": " + target);
        }
      }
      return [field, names.filter((target) => workspaces.has(target)).sort()];
    }));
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

export function renderArchitecture(original, graph) {
  const lines = original.split("\n");
  const positions = (marker) => lines.flatMap((line, index) => line === marker ? [index] : []);
  const starts = positions(START);
  const ends = positions(END);
  if (starts.length !== 1 || ends.length !== 1 || ends[0] <= starts[0]) {
    throw new Error(DOCUMENT + ": expected exactly one ordered workspace graph block");
  }
  return [...lines.slice(0, starts[0]), renderGraph(graph), ...lines.slice(ends[0] + 1)].join("\n");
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
