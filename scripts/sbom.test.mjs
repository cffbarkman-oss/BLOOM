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

// Combined tree (owner pick O7): nested npm roots and Python pins.
function nestedLock(licence = "Apache-2.0") {
  return {
    synthetic: true, lockfileVersion: 3,
    packages: {
      "": { name: "synthetic-nested", version: "0.0.1", license: "MIT", devDependencies: { "nested-tool": "5.0.0" } },
      "node_modules/nested-tool": external("5.0.0", { dev: true, license: licence }),
    },
  };
}
const pythonPin = (extra = {}) => ({
  path: "requirements-synthetic.txt", name: "Synthetic_Crypto", version: "1.0.0", licence: "BSD-3-Clause",
  source: "https://example.invalid/pypi/synthetic-crypto", hashes: [{ alg: "sha256", content: "ab".repeat(32) }], ...extra,
});

test("SBOM inventories nested npm roots and Python pins of combined trees", () => {
  const bom = generateSBOM(fixture(), { nested: [{ dir: "phase-x", lock: nestedLock() }], python: [pythonPin()] });
  const nestedRoot = componentAt(bom, "phase-x");
  assert.equal(nestedRoot.type, "application");
  assert.deepEqual(properties(bom, "phase-x", "nested-root"), ["phase-x"]);
  assert.deepEqual(properties(bom, "phase-x/node_modules/nested-tool", "lockfile-path"), ["phase-x/node_modules/nested-tool"]);
  assert.deepEqual(properties(bom, "phase-x/node_modules/nested-tool", "direct-consumer"), ["phase-x"]);
  assert.deepEqual(componentAt(bom, "phase-x/node_modules/nested-tool").licenses, [{ expression: "Apache-2.0" }]);
  assert.deepEqual(edge(bom, "phase-x"), ["npm:phase-x/node_modules/nested-tool"]);
  const python = bom.components.find(component => component["bom-ref"] === "pypi:requirements-synthetic.txt#synthetic-crypto");
  assert.equal(python.purl, "pkg:pypi/synthetic-crypto@1.0.0");
  assert.deepEqual(python.licenses, [{ expression: "BSD-3-Clause" }]);
  assert.deepEqual(python.hashes, [{ alg: "SHA-256", content: "ab".repeat(32) }]);
  assert.ok(edge(bom, "root").includes("npm:phase-x"));
  assert.ok(edge(bom, "root").includes("pypi:requirements-synthetic.txt#synthetic-crypto"));
  const refs = new Set([bom.metadata.component, ...bom.components].map(component => component["bom-ref"]));
  assert.equal(bom.dependencies.length, refs.size);
  for (const dependency of bom.dependencies) assert.ok(dependency.dependsOn.every(ref => refs.has(ref)));
});

test("SBOM refuses nested roots and Python pins without licence data", () => {
  const lock = nestedLock();
  delete lock.packages["node_modules/nested-tool"].license;
  assert.throws(() => generateSBOM(fixture(), { nested: [{ dir: "phase-x", lock }] }), /missing licence: phase-x\/node_modules\/nested-tool/);
  assert.throws(() => generateSBOM(fixture(), { python: [pythonPin({ licence: "unknown" })] }), /missing licence: requirements-synthetic\.txt: Synthetic_Crypto/);
  assert.throws(() => generateSBOM(fixture(), { python: [pythonPin(), pythonPin()] }), /duplicate Python pin/);
});

test("SBOM refuses workspace links and invalid locations in a nested root", () => {
  const lock = nestedLock();
  lock.packages["node_modules/@synthetic/one"] = { resolved: "packages/one", link: true };
  assert.throws(() => generateSBOM(fixture(), { nested: [{ dir: "phase-x", lock }] }), /invalid workspace link: phase-x/);
  for (const dir of ["", "packages/one", "a/../b"]) {
    assert.throws(() => generateSBOM(fixture(), { nested: [{ dir, lock: nestedLock() }] }), /invalid nested npm root/);
  }
});

test("SBOM lists a nested root without a lock only when it declares no dependency", () => {
  const top = { name: "@synthetic/staged", version: "0.1.0", license: "MIT" };
  const lockless = { lockfileVersion: 3, packages: { "": top } };
  const bom = generateSBOM(fixture(), { nested: [{ dir: "docs/staged", lock: lockless, lockless: true }] });
  assert.equal(componentAt(bom, "docs/staged").type, "application");
  assert.deepEqual(properties(bom, "docs/staged", "lock-status"), ["no-lock-no-dependencies"]);
  assert.deepEqual(edge(bom, "docs/staged"), []);
  assert.ok(edge(bom, "root").includes("npm:docs/staged"));
  // A lock-free root that names a dependency, or carries locked packages, is refused.
  assert.throws(() => generateSBOM(fixture(), { nested: [{ dir: "phase-x", lock: nestedLock(), lockless: true }] }),
    /phase-x: a nested npm root without a lock must declare no dependency/);
  assert.throws(() => generateSBOM(fixture(), { nested: [{ dir: "docs/staged", lock: { lockfileVersion: 3, packages: { "": { ...top, dependencies: {} } } }, lockless: true }] }),
    /docs\/staged: a nested npm root without a lock must declare no dependency/);
});

// Owner pick Q26 A: Bark's own manifests say UNLICENSED, which is npm's marker
// and not an SPDX expression, so the SBOM records it as a named licence.
test("SBOM records an own UNLICENSED manifest as a named licence, not an SPDX expression", () => {
  const lock = fixture();
  lock.packages[""].license = "UNLICENSED";
  lock.packages["packages/one"].license = "UNLICENSED";
  const lockless = { lockfileVersion: 3, packages: { "": { name: "@synthetic/oracles", version: "0.1.0", license: "UNLICENSED" } } };
  const bom = generateSBOM(lock, { nested: [{ dir: "docs/oracles/staged", lock: lockless, lockless: true }] });
  const named = [{ license: { name: "UNLICENSED" } }];
  assert.deepEqual(bom.metadata.component.licenses, named);
  assert.deepEqual(componentAt(bom, "packages/one").licenses, named);
  assert.deepEqual(componentAt(bom, "docs/oracles/staged").licenses, named);
  assert.deepEqual(componentAt(bom, "packages/two").licenses, [{ expression: "Apache-2.0" }]);
  assert.deepEqual(componentAt(bom, "node_modules/helper").licenses, [{ expression: "MIT" }]);
});
