import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

/** Every workspace import must be a declared dependency of the package that imports it. */
test("no package imports a workspace package it does not declare", () => {
  const root = process.cwd();
  const packagesDir = join(root, "packages");
  const missing: string[] = [];
  let scanned = 0;
  for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = join(packagesDir, entry.name);
    const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
      name?: string;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const declared = new Set([
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.devDependencies ?? {}),
    ]);
    const srcDir = join(dir, "src");
    let files: string[];
    try {
      files = readdirSync(srcDir, { recursive: true }) as string[];
    } catch {
      continue;
    }
    for (const file of files) {
      if (!String(file).endsWith(".ts")) continue;
      const text = readFileSync(join(srcDir, String(file)), "utf8");
      for (const match of text.matchAll(/from\s+"(@bark\/[a-z0-9-]+)"/g)) {
        const dependency = match[1]!;
        if (dependency === manifest.name) continue;
        if (!declared.has(dependency)) missing.push(entry.name + " imports " + dependency + " (" + file + ")");
        scanned += 1;
      }
    }
  }
  assert.ok(scanned > 50, "expected to scan the workspace imports, scanned " + scanned);
  assert.deepEqual(missing, [], "undeclared workspace imports: " + missing.join("; "));
});
test("a declared workspace dependency names the version the workspace actually holds", () => {
  const root = process.cwd();
  const packagesDir = join(root, "packages");
  const versions = new Map<string, string>();
  const manifests: Array<{ name: string; dependencies?: Record<string, string> }> = [];
  for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const manifest = JSON.parse(readFileSync(join(packagesDir, entry.name, "package.json"), "utf8")) as {
      name: string;
      version: string;
      dependencies?: Record<string, string>;
    };
    versions.set(manifest.name, manifest.version);
    manifests.push(manifest);
  }
  const mismatched: string[] = [];
  for (const manifest of manifests) {
    for (const [dependency, declared] of Object.entries(manifest.dependencies ?? {})) {
      if (!dependency.startsWith("@bark/")) continue;
      const actual = versions.get(dependency);
      if (actual === undefined) mismatched.push(manifest.name + " depends on unknown " + dependency);
      else if (actual !== declared) mismatched.push(manifest.name + " declares " + dependency + "@" + declared + ", workspace has " + actual);
    }
  }
  assert.deepEqual(mismatched, [], mismatched.join("; "));
});
test("the workspace runtime dependency graph has no cycle", () => {
  const root = process.cwd();
  const packagesDir = join(root, "packages");
  const graph = new Map<string, string[]>();
  for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const manifest = JSON.parse(readFileSync(join(packagesDir, entry.name, "package.json"), "utf8")) as {
      name: string;
      dependencies?: Record<string, string>;
    };
    const edges = Object.keys(manifest.dependencies ?? {}).filter((dependency) => dependency.startsWith("@bark/"));
    graph.set(manifest.name, edges);
  }
  const state = new Map<string, "visiting" | "done">();
  const stack: string[] = [];
  const cycles: string[] = [];
  const visit = (node: string): void => {
    const mark = state.get(node);
    if (mark === "done") return;
    if (mark === "visiting") {
      const at = stack.indexOf(node);
      cycles.push([...stack.slice(at), node].join(" -> "));
      return;
    }
    state.set(node, "visiting");
    stack.push(node);
    for (const next of graph.get(node) ?? []) visit(next);
    stack.pop();
    state.set(node, "done");
  };
  for (const node of graph.keys()) visit(node);
  assert.deepEqual(cycles, [], cycles.join("; "));
  assert.ok(graph.size >= 30, "expected the workspace graph, found " + graph.size + " packages");
});
