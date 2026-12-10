import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { renderArchitecture, updateArchitecture, workspaceGraph } from "./arch-graph.mjs";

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
