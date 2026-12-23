import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
  const directory = mkdtempSync(join(realpathSync(tmpdir()), "bark-sbom.synthetic."));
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

test("SBOM writer refuses a symlinked output directory or output file", () => {
  const directory = mkdtempSync(join(realpathSync(tmpdir()), "bark-sbom.synthetic."));
  try {
    const output = join(directory, "sbom.cdx.json");
    const sentinel = join(directory, "sentinel.synthetic.txt");
    writeFileSync(sentinel, "synthetic sentinel\n");
    symlinkSync(sentinel, output);
    assert.throws(() => writeSBOM(fixture(), directory), /SBOM output must be a regular file/);
    assert.equal(readFileSync(sentinel, "utf8"), "synthetic sentinel\n");
    assert.ok(lstatSync(output).isSymbolicLink());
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

// Fail-closed metadata. Each case is one bad value in an otherwise good tree.
const refuses = (lock, extra, pattern) => assert.throws(() => generateSBOM(lock, extra), pattern);

test("SBOM refuses malformed, placeholder and unlisted licences in every component kind", () => {
  const bad = [undefined, null, "", "  ", 7, [], ["MIT"], { type: "MIT" }, "unknown", "UNKNOWN", "NONE", "NOASSERTION",
    "SEE LICENSE IN LICENSE", "mit", " MIT", "MIT ", "MIT\n", "MTI", "MIT OR", "(MIT", "MIT OR GPL-3.0-only", "GPL-3.0-only", "UNLICENCED"];
  const pattern = /(?:missing|malformed or unlisted) licence: /;
  for (const license of bad) {
    for (const path of ["", "packages/two", "node_modules/helper", "packages/one/node_modules/helper"]) {
      const lock = fixture();
      lock.packages[path].license = license;
      refuses(lock, {}, pattern);
    }
    const nested = nestedLock();
    nested.packages[""].license = license;
    refuses(fixture(), { nested: [{ dir: "phase-x", lock: nested }] }, pattern);
    refuses(fixture(), { nested: [{ dir: "phase-x", lock: nestedLock(license ?? null) }] }, pattern);
    refuses(fixture(), { python: [pythonPin({ licence: license })] }, pattern);
  }
});

test("SBOM accepts UNLICENSED only for own local source, never for an outside package", () => {
  const pattern = /malformed or unlisted licence: /;
  const external = fixture();
  external.packages["node_modules/helper"].license = "UNLICENSED";
  refuses(external, {}, /malformed or unlisted licence: node_modules\/helper/);
  const own = nestedLock();
  own.packages[""].license = "UNLICENSED";
  // phase-a is a listed own nested root; phase-x is not.
  const bom = generateSBOM(fixture(), { nested: [{ dir: "phase-a", lock: own }] });
  assert.deepEqual(componentAt(bom, "phase-a").licenses, [{ license: { name: "UNLICENSED" } }]);
  refuses(fixture(), { nested: [{ dir: "phase-x", lock: own }] }, pattern);
  refuses(fixture(), { nested: [{ dir: "phase-a", lock: nestedLock("UNLICENSED") }] }, pattern);
  refuses(fixture(), { python: [pythonPin({ licence: "UNLICENSED" })] }, pattern);
});

test("SBOM refuses blank, malformed and path-like package names", () => {
  for (const name of [null, "", " ", 7, "..", ".", ".hidden", "@../x", "@synthetic/..", "@synthetic", "a b", "a/b", "a@1", "helper\n"]) {
    for (const path of ["", "packages/two", "node_modules/helper"]) {
      const lock = fixture();
      lock.packages[path].name = name;
      refuses(lock, {}, /missing or invalid package name|invalid workspace link/);
    }
    refuses(fixture(), { python: [pythonPin({ name })] }, /invalid Python package name/);
  }
  // A name alone does not turn an entry outside node_modules into a package.
  const lock = fixture();
  lock.packages["elsewhere/helper"] = external("1.0.0", { name: "helper" });
  refuses(lock, {}, /invalid npm package location: elsewhere\/helper/);
  const hidden = fixture();
  hidden.packages["node_modules/.hidden"] = external("1.0.0", { name: "helper" });
  refuses(hidden, {}, /invalid npm package location: node_modules\/\.hidden/);
});

test("SBOM refuses npm versions that are not exact semantic versions", () => {
  for (const version of ["", " ", null, 1, "1", "1.0", "v1.0.0", "^1.0.0", "1.x.0", "latest", "01.0.0", "1.0.0-", "1.0.0-01", "1.0.0-a..b", "1.0.0+", "1.0.0 ", "1.0.0\n"]) {
    for (const path of ["", "packages/two", "node_modules/helper"]) {
      const lock = fixture();
      lock.packages[path].version = version;
      refuses(lock, {}, /(?:missing|invalid) version: /);
    }
  }
  for (const version of ["0.0.0", "10.20.30", "1.0.0-0", "1.0.0-rc.1", "1.0.0-x-y.0a+build.01"]) {
    const lock = fixture();
    lock.packages["node_modules/helper"].version = version;
    assert.equal(componentAt(generateSBOM(lock), "node_modules/helper").version, version);
  }
});

test("SBOM refuses Python versions outside PEP 440 and escapes an epoch in the purl", () => {
  for (const version of ["", null, 1, "latest", "==1.0", ">=1.0", "1.*", "1.0 ", "1..0", "1.0+", "1.0-beta-x"]) {
    refuses(fixture(), { python: [pythonPin({ version })] }, /(?:missing|invalid) version: /);
  }
  for (const [version, encoded] of [["2", "2"], ["1.0rc1", "1.0rc1"], ["1.0.post2.dev3", "1.0.post2.dev3"], ["1!2.0+local.1", "1%212.0%2Blocal.1"]]) {
    const bom = generateSBOM(fixture(), { python: [pythonPin({ version })] });
    assert.ok(bom.components.some(component => component.purl === `pkg:pypi/synthetic-crypto@${encoded}`));
  }
});

test("SBOM refuses Python pins with bad hashes, paths or licence sources", () => {
  const hex = "ab".repeat(32);
  for (const hashes of [null, "ab", [null], [{ alg: "md5", content: hex }], [{ alg: "sha256", content: hex.slice(2) }], [{ alg: "sha512", content: hex }],
    [{ alg: "sha256", content: hex.toUpperCase() }], [{ alg: "sha256", content: [hex] }]]) {
    refuses(fixture(), { python: [pythonPin({ hashes })] }, /invalid hash: /);
  }
  for (const path of [undefined, "", "/requirements.txt", "../requirements.txt", "./requirements.txt", "a//requirements.txt", "a\\requirements.txt"]) {
    refuses(fixture(), { python: [pythonPin({ path })] }, /invalid Python requirements file path/);
  }
  for (const source of [undefined, "", "http://example.invalid/x", "https://"]) {
    refuses(fixture(), { python: [pythonPin({ source })] }, /missing licence source/);
  }
  refuses(fixture(), { python: [null] }, /invalid Python requirements file path/);
});

test("SBOM refuses every lockfile schema except a pure version 3 inventory, root or nested", () => {
  for (const change of [{ lockfileVersion: undefined }, { lockfileVersion: 1 }, { lockfileVersion: 2 }, { lockfileVersion: 4 }, { lockfileVersion: "3" },
    { packages: undefined }, { packages: [] }, { dependencies: {} }, { dependencies: { helper: { version: "1.0.0" } } }]) {
    refuses({ ...fixture(), ...change }, {}, /lockfileVersion 3|unsupported lockfile schema/);
    refuses(fixture(), { nested: [{ dir: "phase-x", lock: { ...nestedLock(), ...change } }] },
      /phase-x\/package-lock\.json: (?:expected npm lockfileVersion 3|unsupported lockfile schema)/);
  }
  refuses(null, {}, /lockfileVersion 3/);
});

test("SBOM refuses malformed or repeated nested roots and reference collisions", () => {
  for (const item of [null, "phase-x", {}, { dir: "/phase-x" }, { dir: "phase-x/" }, { dir: "phase-x/node_modules/x" }, { dir: "node_modules/x" }, { dir: "a\\b" }]) {
    refuses(fixture(), { nested: [item] }, /invalid nested npm root/);
  }
  const item = { dir: "phase-x", lock: nestedLock() };
  refuses(fixture(), { nested: [item, item] }, /duplicate component location: phase-x/);
  // A directory named "root" would share the root application's bom-ref.
  refuses(fixture(), { nested: [{ dir: "root", lock: nestedLock() }] }, /duplicate component reference: npm:root/);
  // One package under two spellings is still one pin; two versions of it conflict.
  refuses(fixture(), { python: [pythonPin(), pythonPin({ name: "synthetic.crypto", version: "2.0.0" })] }, /duplicate Python pin/);
  for (const extra of [{ nested: null }, { nested: {} }, { python: null }, { python: "pin" }]) refuses(fixture(), extra, /expected arrays/);
});

test("SBOM bytes do not depend on the order of nested roots, Python pins, hashes or lock entries", () => {
  const hashes = ["cd", "ab", "ef"].map(byte => ({ alg: "sha256", content: byte.repeat(32) }));
  hashes.push({ alg: "sha512", content: "01".repeat(64) });
  const nested = ["phase-z", "phase-x", "phase-y"].map(dir => ({ dir, lock: nestedLock() }));
  const python = [pythonPin({ hashes }), pythonPin({ name: "alpha", version: "2.0" }), pythonPin({ name: "alpha", version: "1.0", path: "tools/requirements.txt" }),
    pythonPin({ name: "alpha", version: "2.0", path: "tools/a-requirements.txt" })];
  const reversedLock = lock => ({ ...lock, packages: Object.fromEntries(Object.entries(lock.packages).reverse()) });
  const rotate = (list, by) => [...list.slice(by), ...list.slice(0, by)];
  const expected = JSON.stringify(generateSBOM(fixture(), { nested, python }));
  for (let by = 0; by < 4; by++) {
    const extra = {
      nested: rotate(nested, by % 3).map(item => ({ ...item, lock: reversedLock(item.lock) })),
      python: rotate(python, by).reverse().map(pin => ({ ...pin, hashes: rotate(pin.hashes, by % pin.hashes.length).reverse() })),
    };
    assert.equal(JSON.stringify(generateSBOM(reversedLock(fixture()), extra)), expected);
  }
  // A repeated hash is one digest, and inputs are left as they were given.
  const repeated = [{ ...python[0], hashes: [...hashes, hashes[0]] }, ...python.slice(1)];
  assert.equal(JSON.stringify(generateSBOM(fixture(), { nested, python: repeated })), expected);
  assert.deepEqual(nested.map(item => item.dir), ["phase-z", "phase-x", "phase-y"]);
});

test("SBOM lists components by purl and dependency records by bom-ref", () => {
  const nested = ["phase-z", "phase-x"].map(dir => ({ dir, lock: nestedLock() }));
  const bom = generateSBOM(fixture(), { nested, python: [pythonPin()] });
  assert.deepEqual(bom.components.map(component => [component.purl, component["bom-ref"]]), [
    ["pkg:npm/%40synthetic/one@1.0.0", "npm:packages/one"],
    ["pkg:npm/%40synthetic/two@1.0.0", "npm:packages/two"],
    ["pkg:npm/helper@1.0.0", "npm:node_modules/helper"],
    ["pkg:npm/helper@2.0.0", "npm:packages/one/node_modules/helper"],
    ["pkg:npm/nested-tool@5.0.0", "npm:phase-x/node_modules/nested-tool"],
    ["pkg:npm/nested-tool@5.0.0", "npm:phase-z/node_modules/nested-tool"],
    ["pkg:npm/synthetic-nested@0.0.1", "npm:phase-x"],
    ["pkg:npm/synthetic-nested@0.0.1", "npm:phase-z"],
    ["pkg:npm/test-tool@1.0.0", "npm:node_modules/test-tool"],
    ["pkg:pypi/synthetic-crypto@1.0.0", "pypi:requirements-synthetic.txt#synthetic-crypto"],
  ]);
  const refs = bom.dependencies.map(dependency => dependency.ref);
  assert.deepEqual(refs, [...refs].sort());
  assert.equal(refs.length, bom.components.length + 1);
});

test("SBOM writer refuses traversal, symlinked parents and non-directories without writing anything", () => {
  const directory = mkdtempSync(join(realpathSync(tmpdir()), "bark-sbom.synthetic."));
  try {
    const outside = join(directory, "outside");
    const inside = join(directory, "inside");
    mkdirSync(outside);
    mkdirSync(inside);
    symlinkSync(outside, join(inside, "link"), "dir");
    symlinkSync(join(directory, "absent"), join(inside, "dangling"), "dir");
    writeFileSync(join(inside, "file"), "synthetic file\n");
    const cases = [
      [inside + "/../outside", /must not contain '\.\.'/],
      ["../outside", /must not contain '\.\.'/],
      [inside + "/link", /must not be a symlink or sit below one/],
      [inside + "/link/dist", /must not be a symlink or sit below one/],
      [inside + "/dangling/dist", /must not be a symlink or sit below one/],
      [inside + "/file", /must be a real directory/],
      [inside + "/file/dist", /must be a real directory/],
      ["", /output directory required/],
      [undefined, /output directory required/],
    ];
    for (const [path, pattern] of cases) assert.throws(() => writeSBOM(fixture(), path), pattern);
    assert.deepEqual(readdirSync(outside), []);
    assert.deepEqual(readdirSync(inside).sort(), ["dangling", "file", "link"]);
    assert.equal(existsSync(join(directory, "absent")), false);
    // A directory in place of the output file is refused too.
    mkdirSync(join(outside, "sbom.cdx.json"));
    assert.throws(() => writeSBOM(fixture(), outside), /SBOM output must be a regular file/);
    // A missing directory below real ones is created, and no staging is left.
    writeSBOM(fixture(), join(inside, "new", "dist"));
    assert.deepEqual(readdirSync(join(inside, "new", "dist")), ["sbom.cdx.json"]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("SBOM generator imports only its sibling scripts and offline Node built-ins", () => {
  const offline = ["node:child_process", "node:fs", "node:path", "node:url", "node:util"];
  const pending = ["./sbom.mjs"];
  const seen = new Set(pending);
  while (pending.length > 0) {
    const source = readFileSync(new URL(pending.pop(), import.meta.url), "utf8");
    const specifiers = [...source.matchAll(/^(?:import|export\s*[*{])[^"';]*"([^"]+)"/gm)].map(match => match[1]);
    assert.ok(specifiers.length > 0);
    assert.doesNotMatch(source, /\bimport\s*\(|\brequire\s*\(|\bfetch\s*\(/);
    for (const specifier of specifiers) {
      if (!specifier.startsWith("./")) assert.ok(offline.includes(specifier), specifier);
      else if (!seen.has(specifier)) {
        seen.add(specifier);
        pending.push(specifier);
      }
    }
  }
  assert.deepEqual([...seen].sort(), ["./licence-check.mjs", "./lockfile-check.mjs", "./sbom.mjs", "./supply-chain-inventory.mjs"]);
});
