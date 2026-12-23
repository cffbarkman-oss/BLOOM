import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs, { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { renderArchitecture, updateArchitecture, workspaceGraph } from "./arch-graph.mjs";

const START = "<!-- workspace-graph:start -->";
const END = "<!-- workspace-graph:end -->";
const script = fileURLToPath(new URL("./arch-graph.mjs", import.meta.url));
const architecture = [
  "# Synthetic architecture", "", "<!-- workspace-graph:start -->", "",
  "<!-- workspace-graph:end -->", "", "Historical notes", "",
].join("\n");

function withWorkspace(body) {
  const root = mkdtempSync(join(tmpdir(), "bark-arch-graph.synthetic."));
  const writeManifest = (path, manifest) => {
    mkdirSync(join(root, path), { recursive: true });
    // Temporary manifest names are required by the npm workspace layout.
    writeFileSync(join(root, path, "package.json"), JSON.stringify({ synthetic: true, version: "1.0.0", ...manifest }));
  };
  try {
    writeManifest("", { name: "synthetic-root", workspaces: ["packages/*"] });
    writeManifest("packages/one", { name: "@bark/zebra", dependencies: { "@bark/elephant": "1.0.0", "@bark/ant": "1.0.0" },
      optionalDependencies: { "@bark/ant": "1.0.0" }, peerDependencies: { "@bark/elephant": "1.0.0" },
      devDependencies: { "external-test-tool": "1.0.0", "@bark/elephant": "1.0.0" } });
    writeManifest("packages/two", { name: "@bark/ant" });
    writeManifest("packages/three", { name: "@bark/elephant" });
    mkdirSync(join(root, "docs"));
    writeFileSync(join(root, "docs/architecture.md"), architecture);
    body(root, writeManifest);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("graph includes isolated workspace nodes, sorted direct edges and separate dependency fields", () => withWorkspace((root) => {
  const graph = workspaceGraph(root);
  assert.deepEqual(graph.map(({ name }) => name), ["@bark/ant", "@bark/elephant", "@bark/zebra"]);
  assert.deepEqual(graph[0].edges, { dependencies: [], optionalDependencies: [], peerDependencies: [], devDependencies: [] });
  assert.deepEqual(graph[2].edges, {
    dependencies: ["@bark/ant", "@bark/elephant"], optionalDependencies: ["@bark/ant"],
    peerDependencies: ["@bark/elephant"], devDependencies: ["@bark/elephant"],
  });
  const rendered = renderArchitecture(architecture, graph);
  assert.ok(rendered.includes("| [@bark/ant](../packages/two/package.json) | — | — | — | — |"));
  assert.ok(rendered.includes("| [@bark/zebra](../packages/one/package.json) | [@bark/ant](../packages/two/package.json), [@bark/elephant](../packages/three/package.json) | [@bark/ant](../packages/two/package.json) | [@bark/elephant](../packages/three/package.json) | [@bark/elephant](../packages/three/package.json) |"));
  assert.ok(!rendered.includes("external-test-tool"));
}));

test("stale graph fails the offline check and regeneration preserves historical sections", () => withWorkspace((root, writeManifest) => {
  const path = join(root, "docs/architecture.md");
  assert.throws(() => updateArchitecture(root), /stale workspace graph/);
  assert.equal(readFileSync(path, "utf8"), architecture);
  assert.equal(updateArchitecture(root, { write: true }), 3);
  assert.equal(updateArchitecture(root), 3);
  const generated = readFileSync(path, "utf8");
  assert.ok(generated.startsWith("# Synthetic architecture\n\n"));
  assert.ok(generated.endsWith("\n\nHistorical notes\n"));
  updateArchitecture(root, { write: true });
  assert.equal(readFileSync(path, "utf8"), generated);
  writeManifest("packages/four", { name: "@bark/new", dependencies: { "@bark/ant": "1.0.0" } });
  assert.throws(() => updateArchitecture(root), /stale workspace graph/);
  assert.equal(updateArchitecture(root, { write: true }), 4);
  assert.equal(updateArchitecture(root), 4);
  writeManifest("packages/four", { name: "@bark/new" });
  assert.throws(() => updateArchitecture(root), /stale workspace graph/);
}));

test("invalid graph block markers are rejected without deleting historical text", () => withWorkspace((root) => {
  const path = join(root, "docs/architecture.md");
  for (const malformed of [
    architecture.replace("<!-- workspace-graph:start -->", ""),
    architecture.replace("<!-- workspace-graph:end -->", ""),
    architecture + "<!-- workspace-graph:start -->\n",
    "<!-- workspace-graph:end -->\nHistorical notes\n<!-- workspace-graph:start -->\n",
  ]) {
    writeFileSync(path, malformed);
    assert.throws(() => updateArchitecture(root, { write: true }), /exactly one ordered workspace graph block/);
    assert.equal(readFileSync(path, "utf8"), malformed);
  }
}));

test("missing internal dependency targets fail closed", () => withWorkspace((root, writeManifest) => {
  writeManifest("packages/two", { name: "@bark/ant", devDependencies: { "@bark/absent": "1.0.0" } });
  assert.throws(() => updateArchitecture(root, { write: true }), /unknown workspace dependency.*@bark\/absent/);
  assert.equal(readFileSync(join(root, "docs/architecture.md"), "utf8"), architecture);
}));

test("duplicate workspace package names are rejected rather than collapsed into a single node", () => withWorkspace((root, writeManifest) => {
  writeManifest("packages/four", { name: "@bark/ant" });
  assert.throws(() => updateArchitecture(root, { write: true }), /duplicate package name/);
}));

test("graph and rendering ignore directory enumeration and manifest key order", (t) => withWorkspace((root) => {
  const expected = workspaceGraph(root);
  const reversed = (value) => Object.fromEntries(Object.entries(value).reverse()
    .map(([key, child]) => [key, child !== null && typeof child === "object" ? reversed(child) : child]));
  const path = join(root, "packages/one/package.json");
  const manifest = JSON.parse(readFileSync(path, "utf8"));
  writeFileSync(path, JSON.stringify(reversed(manifest)));
  assert.notDeepEqual(Object.keys(JSON.parse(readFileSync(path, "utf8")).dependencies), Object.keys(manifest.dependencies));
  const readdir = fs.readdirSync;
  const listing = t.mock.method(fs, "readdirSync", (...args) => readdir(...args).reverse());
  syncBuiltinESMExports();
  try {
    const graph = workspaceGraph(root);
    assert.ok(listing.mock.callCount() > 0);
    assert.deepEqual(graph, expected);
    assert.equal(renderArchitecture(architecture, graph), renderArchitecture(architecture, expected));
  } finally {
    listing.mock.restore();
    syncBuiltinESMExports();
  }
}));

test("every unknown workspace reference is reported by manifest, field and target in a fixed order", () => withWorkspace((root, writeManifest) => {
  const missing = [
    ["dependencies", "@bark/absent-a"], ["dependencies", "@bark/absent-b"], ["optionalDependencies", "@bark/absent-c"],
    ["peerDependencies", "@bark/absent-d"], ["devDependencies", "@bark/absent-e"],
  ];
  const expected = missing.map(([field, target]) => "packages/two/package.json: unknown workspace dependency in " + field + ": " + target).join("\n");
  for (const order of [missing, [...missing].reverse()]) {
    const manifest = { name: "@bark/ant" };
    for (const [field, target] of order) manifest[field] = { ...manifest[field], [target]: "1.0.0" };
    writeManifest("packages/two", manifest);
    assert.throws(() => workspaceGraph(root), { message: expected });
  }
}));

test("unknown workspace references in the root manifest fail closed", () => withWorkspace((root, writeManifest) => {
  const manifest = { name: "synthetic-root", workspaces: ["packages/*"] };
  writeManifest("", { ...manifest, devDependencies: { "@bark/ant": "1.0.0", "external-test-tool": "1.0.0" } });
  assert.equal(workspaceGraph(root).length, 3);
  writeManifest("", { ...manifest, devDependencies: { "@bark/absent": "1.0.0" } });
  assert.throws(() => workspaceGraph(root), { message: "package.json: unknown workspace dependency in devDependencies: @bark/absent" });
}));

test("each marker defect has its own diagnostic and never changes the document text", () => withWorkspace((root) => {
  const path = join(root, "docs/architecture.md");
  const malformed = (line) => "malformed marker on line " + line + "; each marker must be alone on its line";
  for (const [text, reason] of [
    ["", "missing " + START],
    [architecture.replace(START, ""), "missing " + START],
    [architecture.replace(END, ""), "missing " + END],
    [architecture + START + "\n", "duplicate " + START + " on lines 3, 8"],
    [architecture + END + "\n", "duplicate " + END + " on lines 5, 8"],
    [architecture + START + "\n" + END + "\n", "duplicate " + START + " on lines 3, 8"],
    [END + "\nHistorical notes\n" + START + "\n", "end marker on line 1 precedes start marker on line 3"],
    [architecture + "See " + START + "\n", malformed(8)],
    [architecture + "  " + END + "\n", malformed(8)],
    [architecture.replace(START, START + "\nHistorical notes " + END), malformed(4)],
    [architecture.replace(START, START + "\n<!--workspace-graph:end-->"), malformed(4)],
    [architecture.replace(START, START + "\n<!-- Workspace-Graph:edn -->"), malformed(4)],
    [architecture.replaceAll("\n", "\r\n"), malformed(3)],
  ]) {
    writeFileSync(path, text);
    for (const write of [false, true]) {
      assert.throws(() => updateArchitecture(root, { write }),
        { message: "docs/architecture.md: expected exactly one ordered workspace graph block: " + reason });
      assert.equal(readFileSync(path, "utf8"), text);
    }
  }
}));

test("check mode never writes, whether the document is fresh, stale or malformed", () => withWorkspace((root) => {
  const path = join(root, "docs/architecture.md");
  const run = (mode) => spawnSync(process.execPath, [script, mode], { cwd: root, encoding: "utf8" });
  const checkTwice = (status, output) => {
    const before = { text: readFileSync(path, "utf8"), modified: statSync(path, { bigint: true }).mtimeNs };
    for (let pass = 0; pass < 2; pass += 1) {
      const result = run("--check");
      assert.equal(result.status, status);
      assert.match(result.stdout + result.stderr, output);
      assert.deepEqual({ text: readFileSync(path, "utf8"), modified: statSync(path, { bigint: true }).mtimeNs }, before);
    }
  };
  checkTwice(1, /stale workspace graph/);
  assert.equal(run("--write").status, 0);
  checkTwice(0, /workspace package graph ok: 3 packages/);
  const fresh = readFileSync(path, "utf8");
  assert.equal(renderArchitecture(fresh, workspaceGraph(root)), fresh);
  writeFileSync(path, fresh + START + "\n");
  checkTwice(1, /duplicate <!-- workspace-graph:start -->/);
}));
