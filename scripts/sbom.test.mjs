import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { generateSBOM, writeSBOM } from "./sbom.mjs";

// An entirely synthetic npm tree; SRI metadata is generated from arbitrary bytes.
const integrity = "sha512-" + Buffer.alloc(64, 0x2a).toString("base64");
function external(version, extra = {}) {
  return { version, license: "MIT", integrity, ...extra };
}
function fixture() {
  return {
    synthetic: true,
    lockfileVersion: 3,
    packages: {
      "": { name: "synthetic-root", version: "1.0.0", license: "MIT", workspaces: ["packages/*"],
        devDependencies: { "test-tool": "1.0.0" } },
      "node_modules/@synthetic/one": { resolved: "packages/one", link: true },
      "node_modules/@synthetic/two": { resolved: "packages/two", link: true },
      "node_modules/helper": external("1.0.0", { dev: true }),
      "node_modules/test-tool": external("1.0.0", { dev: true, dependencies: { helper: "1.0.0" } }),
      "packages/one": { name: "@synthetic/one", version: "1.0.0", license: "MIT",
        dependencies: { "@synthetic/two": "1.0.0" }, devDependencies: { helper: "2.0.0" } },
      "packages/one/node_modules/helper": external("2.0.0", { dev: true }),
      "packages/two": { name: "@synthetic/two", version: "1.0.0", license: "Apache-2.0" },
    },
  };
}

function edge(bom, path) {
  return bom.dependencies.find(dependency => dependency.ref === `npm:${path}`).dependsOn;
}

function componentAt(bom, path) {
  return [bom.metadata.component, ...bom.components].find(component => component["bom-ref"] === `npm:${path}`);
}

function properties(bom, path, name) {
  return componentAt(bom, path).properties.filter(property => property.name === `bark:npm:${name}`).map(property => property.value);
}

test("SBOM attributes direct/transitive consumers by workspace and lock path", () => {
  const lock = fixture();
  lock.packages[""].workspaces.push("apps/*");
  lock.packages["apps/web"] = { name: "@synthetic/web", version: "1.0.0", license: "MIT",
    dependencies: { "@synthetic/one": "1.0.0", "test-tool": "1.0.0" },
    devDependencies: { "browser-test": "1.0.0" } };
  lock.packages["node_modules/@synthetic/web"] = { link: true, resolved: "apps/web" };
  lock.packages["node_modules/browser-test"] = external("1.0.0", { dev: true });
  const bom = generateSBOM(lock);
  assert.deepEqual(properties(bom, "node_modules/test-tool", "direct-consumer"), [".", "apps/web"]);
  assert.deepEqual(properties(bom, "node_modules/helper", "transitive-consumer"), [".", "apps/web"]);
  assert.deepEqual(properties(bom, "packages/one/node_modules/helper", "direct-consumer"), ["packages/one"]);
  assert.deepEqual(properties(bom, "packages/one/node_modules/helper", "transitive-consumer"), []);
  assert.deepEqual(properties(bom, "packages/one", "direct-consumer"), ["apps/web"]);
  assert.deepEqual(properties(bom, "packages/two", "direct-consumer"), ["packages/one"]);
  assert.deepEqual(properties(bom, "packages/two", "transitive-consumer"), ["apps/web"]);
  assert.deepEqual(properties(bom, "node_modules/browser-test", "direct-consumer"), ["apps/web"]);
  assert.deepEqual(properties(bom, "apps/web", "consumer-status"), ["not-reached"]);
});

test("SBOM attribution terminates in dependency cycles and prefers direct consumers over transitive ones", () => {
  const lock = fixture();
  lock.packages[""].devDependencies.helper = "1.0.0";
  lock.packages["node_modules/helper"].optionalDependencies = { "test-tool": "1.0.0" };
  lock.packages["packages/two"].peerDependencies = { "@synthetic/one": "1.0.0" };
  const bom = generateSBOM(lock);
  assert.deepEqual(properties(bom, "node_modules/helper", "direct-consumer"), ["."]);
  assert.deepEqual(properties(bom, "node_modules/helper", "transitive-consumer"), []);
  assert.deepEqual(properties(bom, "packages/one", "direct-consumer"), ["packages/two"]);
  assert.deepEqual(properties(bom, "packages/one", "transitive-consumer"), []);
  assert.deepEqual(properties(bom, "packages/two", "direct-consumer"), ["packages/one"]);
  assert.deepEqual(properties(bom, "packages/two", "transitive-consumer"), []);
});

test("SBOM retains exact registry SRI and marks local source integrity as not applicable", () => {
  const bom = generateSBOM(fixture());
  assert.deepEqual(properties(bom, "node_modules/helper", "integrity"), [integrity]);
  assert.deepEqual(properties(bom, "packages/one/node_modules/helper", "integrity"), [integrity]);
  for (const path of ["root", "packages/one", "packages/two"]) {
    assert.deepEqual(properties(bom, path, "integrity"), []);
    assert.deepEqual(properties(bom, path, "integrity-status"), ["not-applicable-local-source"]);
    assert.equal(componentAt(bom, path).hashes, undefined);
  }
});

test("SBOM inventories all canonical packages, aliases workspace links and preserves nested versions", () => {
  const bom = generateSBOM(fixture());
  assert.equal(bom.bomFormat, "CycloneDX");
  assert.equal(bom.specVersion, "1.5");
  assert.equal(bom.metadata.component.type, "application");
  assert.equal(bom.components.length, 5);
  assert.equal(bom.components.filter(component => component.name === "helper").length, 2);
  assert.equal(bom.components.find(component => component.name === "one").purl, "pkg:npm/%40synthetic/one@1.0.0");
  assert.deepEqual(bom.components.find(component => component.name === "two").licenses, [{ expression: "Apache-2.0" }]);
  const tool = bom.components.find(component => component.name === "test-tool");
  assert.deepEqual(tool.hashes, [{ alg: "SHA-512", content: Buffer.alloc(64, 0x2a).toString("hex") }]);
  assert.ok(tool.properties.some(property => property.name === "bark:npm:dev-only" && property.value === "true"));
  assert.deepEqual(edge(bom, "root"), ["npm:node_modules/test-tool", "npm:packages/one", "npm:packages/two"]);
  assert.deepEqual(edge(bom, "packages/one"), ["npm:packages/one/node_modules/helper", "npm:packages/two"]);
  assert.deepEqual(edge(bom, "node_modules/test-tool"), ["npm:node_modules/helper"]);
  assert.deepEqual(edge(bom, "packages/two"), []);
  const refs = new Set([bom.metadata.component, ...bom.components].map(component => component["bom-ref"]));
  assert.equal(refs.size, bom.components.length + 1);
  assert.equal(bom.dependencies.length, refs.size);
  for (const dependency of bom.dependencies) {
    assert.ok(refs.has(dependency.ref));
    assert.ok(dependency.dependsOn.every(ref => refs.has(ref)));
  }
});

test("SBOM includes optional and peer dependencies and deduplicates repeated edges", () => {
  const lock = fixture();
  lock.packages["node_modules/test-tool"].optionalDependencies = { helper: "1.0.0" };
  lock.packages["packages/two"].peerDependencies = { "@synthetic/one": "1.0.0" };
  const bom = generateSBOM(lock);
  assert.deepEqual(edge(bom, "node_modules/test-tool"), ["npm:node_modules/helper"]);
  assert.deepEqual(edge(bom, "packages/two"), ["npm:packages/one"]);
});

test("SBOM output is deterministic regardless of lockfile property order", () => {
  const original = fixture();
  const reordered = {
    ...original,
    packages: Object.fromEntries(Object.entries(original.packages).reverse()),
  };
  assert.equal(JSON.stringify(generateSBOM(original)), JSON.stringify(generateSBOM(reordered)));
});

test("SBOM refuses absent or unsupported lockfile shape", () => {
  assert.throws(() => generateSBOM({ synthetic: true, lockfileVersion: 2, packages: {} }), /lockfileVersion 3/);
  assert.throws(() => generateSBOM({ synthetic: true, lockfileVersion: 3, packages: {} }), /missing lockfile root/);
});

test("SBOM refuses dangling, misnamed and external workspace links", () => {
  for (const badTarget of ["packages/missing", "packages/two", "node_modules/helper"]) {
    const lock = fixture();
    lock.packages["node_modules/@synthetic/one"].resolved = badTarget;
    assert.throws(() => generateSBOM(lock), /invalid workspace link/);
  }
});

test("SBOM refuses unresolved dependency references", () => {
  const lock = fixture();
  lock.packages["packages/two"].dependencies = { absent: "1.0.0" };
  assert.throws(() => generateSBOM(lock), /unresolved dependencies dependency absent/);
});

test("SBOM refuses absent licence, version or integrity metadata", () => {
  for (const field of ["license", "version", "integrity"]) {
    const lock = fixture();
    delete lock.packages["node_modules/helper"][field];
    const label = field === "license" ? "licence" : field;
    assert.throws(() => generateSBOM(lock), new RegExp(`missing ${label}`));
  }
});

test("SBOM refuses malformed integrity metadata rather than claiming a digest", () => {
  const lock = fixture();
  lock.packages["node_modules/helper"].integrity = "sha512-" + Buffer.alloc(10).toString("base64");
  assert.throws(() => generateSBOM(lock), /invalid integrity length or encoding/);
  lock.packages["node_modules/helper"].integrity = "not-a-digest";
  assert.throws(() => generateSBOM(lock), /invalid integrity/);
});

test("SBOM writer emits deterministic JSON; failed generation preserves the last completed output", () => {
  const directory = mkdtempSync(join(tmpdir(), "bark-sbom.synthetic."));
  try {
    const bom = writeSBOM(fixture(), directory);
    const path = join(directory, "sbom.cdx.json");
    const first = readFileSync(path, "utf8");
    assert.deepEqual(JSON.parse(first), bom);
    writeSBOM(fixture(), directory);
    assert.equal(readFileSync(path, "utf8"), first);
    assert.throws(() => writeSBOM({ synthetic: true }, directory), /lockfileVersion 3/);
    assert.equal(readFileSync(path, "utf8"), first);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("SBOM writer refuses an output directory symlink and replaces rather than follows a file symlink", () => {
  const directory = mkdtempSync(join(tmpdir(), "bark-sbom.synthetic."));
  try {
    const output = join(directory, "sbom.cdx.json");
    const sentinel = join(directory, "sentinel.synthetic.txt");
    writeFileSync(sentinel, "synthetic sentinel\n");
    symlinkSync(sentinel, output);
    writeSBOM(fixture(), directory);
    assert.equal(readFileSync(sentinel, "utf8"), "synthetic sentinel\n");
    assert.equal(JSON.parse(readFileSync(output, "utf8")).bomFormat, "CycloneDX");
    const alias = join(directory, "alias.synthetic");
    symlinkSync(directory, alias, "dir");
    assert.throws(() => writeSBOM(fixture(), alias), /must not be a symlink/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
