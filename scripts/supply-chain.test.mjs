// Offline defensive supply-chain gate regressions; temporary package.json /
// package-lock.json filenames are required npm interfaces, not recorded data.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checkLockfile } from "./lockfile-check.mjs";
import { checkDependencies, renderDevDependencies } from "./dependency-check.mjs";
import { checkLicences, renderLicences, checkVendored, ALLOWED_LICENCES } from "./licence-check.mjs";
import { document } from "./supply-chain-inventory.mjs";
import { generateSBOM } from "./sbom.mjs";
import "./lockfile-s128.synthetic.test.mjs";
import "./licence-s128.synthetic.test.mjs";

const registryEntry = (name, licence = "MIT") => ({
  version: "1.0.0", license: licence, dev: true,
  resolved: "https://registry.npmjs.org/" + name + "/-/" + name.split("/").at(-1) + "-1.0.0.tgz",
  // Dummy digest (not a real tarball); npm ci, not the offline gate, checks bytes.
  integrity: "sha512-" + Buffer.alloc(64).toString("base64"),
  synthetic: true,
});

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "bark-supply-chain.synthetic."));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path, object) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), JSON.stringify(object, null, 2));
  };
  const read = (path) => JSON.parse(readFileSync(join(root, path), "utf8"));
  const project = { synthetic: true, name: "synthetic-root", version: "1.0.0", license: "MIT", workspaces: ["packages/*"], devDependencies: { "fast-check": "1.0.0" } };
  const a = { synthetic: true, name: "@bark/a", version: "1.0.0", license: "MIT", dependencies: { "@bark/b": "1.0.0" } };
  const b = { synthetic: true, name: "@bark/b", version: "1.0.0", license: "MIT" };
  const fastCheckPath = "node_modules/fast-check";
  const pureRandPath = fastCheckPath + "/node_modules/pure-rand";
  const lock = {
    synthetic: true, name: project.name, version: project.version, lockfileVersion: 3,
    packages: {
      "": project, "packages/a": a, "packages/b": b,
      "node_modules/@bark/a": { resolved: "packages/a", link: true },
      "node_modules/@bark/b": { resolved: "packages/b", link: true },
      [fastCheckPath]: { ...registryEntry("fast-check"), dependencies: { "pure-rand": "1.0.0" } },
      [pureRandPath]: registryEntry("pure-rand"),
    },
  };
  write("package.json", project);
  write("packages/a/package.json", a);
  write("packages/b/package.json", b);
  write("package-lock.json", lock);
  for (const [path, name] of [[fastCheckPath, "fast-check"], [pureRandPath, "pure-rand"]]) {
    write(path + "/package.json", { synthetic: true, name, version: "1.0.0", license: "MIT" });
  }
  for (const path of ["packages/a", "packages/b"]) {
    const name = path.split("/").at(-1);
    const link = join(root, "node_modules/@bark/" + name);
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(relative(dirname(link), join(root, path)), link, "junction");
  }
  const changeLock = (fn) => {
    const current = read("package-lock.json");
    fn(current);
    write("package-lock.json", current);
  };
  const changeManifest = (path, fn) => {
    const file = (path ? path + "/" : "") + "package.json";
    const current = read(file);
    fn(current);
    write(file, current);
    changeLock((l) => { l.packages[path] = current; });
  };
  return { root, write, read, changeLock, changeManifest, fastCheckPath, pureRandPath };
}

test("passes a synthetic workspace including scoped links, nested dev dependency and reviewed inventories", (t) => {
  const f = fixture(t);
  assert.equal(Object.keys(checkLockfile(f.root).lock.packages).length, 7);
  assert.equal(checkDependencies(f.root).length, 2);
  assert.match(renderDevDependencies(checkDependencies(f.root)), /Property-based/);
  assert.equal(checkLicences(f.root).rows.length, 5);
  assert.match(renderLicences(checkLicences(f.root)), /pure-rand/);
  assert.deepEqual([...ALLOWED_LICENCES], ["MIT", "ISC", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "0BSD"]);
});

test("lock and runtime gates work before installation", (t) => {
  const f = fixture(t);
  rmSync(join(f.root, "node_modules"), { recursive: true });
  assert.doesNotThrow(() => checkLockfile(f.root));
  assert.doesNotThrow(() => checkDependencies(f.root));
  assert.throws(() => checkLicences(f.root), /missing locked package installation/);
});

test("lock gate refuses alternate registry, git, explicit raw tarball, missing URL and noncanonical version", (t) => {
  const f = fixture(t);
  const canonical = registryEntry("fast-check").resolved;
  for (const resolved of [
    "https://example.invalid/fast-check/-/fast-check-1.0.0.tgz",
    "git+https://example.invalid/tool.git",
    "https://registry.npmjs.org/other/-/other-1.0.0.tgz",
    canonical + "?mutable=1", canonical.replace("1.0.0", "2.0.0"), undefined,
  ]) {
    f.changeLock((l) => { l.packages[f.fastCheckPath].resolved = resolved; });
    assert.throws(() => checkLockfile(f.root), /not its canonical npm registry tarball/);
  }
});

test("lock gate refuses direct git, tarball and path specifications even with canonical resolved lock URL", (t) => {
  const f = fixture(t);
  for (const spec of ["git+https://example.invalid/tool.git", "owner/tool", registryEntry("fast-check").resolved, "file:./tool", "tool.tgz"]) {
    f.changeManifest("", (m) => { m.devDependencies["fast-check"] = spec; });
    assert.throws(() => checkLockfile(f.root), /non-registry dependency specifier/);
  }
});

test("lock gate refuses malformed/missing integrity metadata without downloading tarballs", (t) => {
  const f = fixture(t);
  for (const integrity of [undefined, "sha512-invalid", "sha256-" + Buffer.alloc(32).toString("base64"), "sha512-" + "A".repeat(85) + "B=="]) {
    f.changeLock((l) => { l.packages[f.fastCheckPath].integrity = integrity; });
    assert.throws(() => checkLockfile(f.root), /invalid SHA-512 integrity/);
  }
});

test("lock gate detects manifest drift without relying on installed packages", (t) => {
  const f = fixture(t);
  const stale = f.read("packages/a/package.json");
  stale.dependencies = {};
  f.write("packages/a/package.json", stale);
  assert.throws(() => checkLockfile(f.root), /manifest\/lock mismatch in dependencies/);
});

test("lock gate refuses incorrect workspace link and traversal paths", (t) => {
  const f = fixture(t);
  f.changeLock((l) => { l.packages["node_modules/@bark/a"].resolved = "packages/b"; });
  assert.throws(() => checkLockfile(f.root), /missing or invalid workspace link/);
  f.changeLock((l) => {
    l.packages["node_modules/@bark/a"].resolved = "packages/a";
    l.packages["node_modules/../outside"] = registryEntry("outside");
  });
  assert.throws(() => checkLockfile(f.root), /unexpected entry/);
});

test("dependency gate rejects external dependencies, optional dependencies and peer dependencies", (t) => {
  const f = fixture(t);
  for (const field of ["dependencies", "optionalDependencies", "peerDependencies"]) {
    f.changeManifest("packages/b", (m) => { m[field] = { "fast-check": "1.0.0" }; });
    assert.throws(() => checkDependencies(f.root), /external runtime dependency/);
    f.changeManifest("packages/b", (m) => { delete m[field]; });
  }
  f.changeManifest("", (m) => { m.dependencies = { "fast-check": "1.0.0" }; });
  assert.throws(() => checkDependencies(f.root), /external runtime dependency/);
});

test("dependency gate rejects bundled dependencies and overrides", (t) => {
  const f = fixture(t);
  f.changeManifest("packages/a", (m) => { m.bundledDependencies = ["fast-check"]; });
  assert.throws(() => checkDependencies(f.root), /bundled dependencies/);
  f.changeManifest("packages/a", (m) => { delete m.bundledDependencies; });
  f.changeManifest("", (m) => { m.overrides = { "fast-check": "1.0.0" }; });
  assert.throws(() => checkDependencies(f.root), /dependency overrides/);
});

test("dependency gate requires local workspace version and real workspace identity", (t) => {
  const f = fixture(t);
  f.changeManifest("packages/a", (m) => { m.dependencies["@bark/b"] = "2.0.0"; });
  assert.throws(() => checkDependencies(f.root), /pinned to the local version/);
  f.changeManifest("packages/a", (m) => { m.dependencies = { "@bark/pretend-workspace": "1.0.0" }; });
  assert.throws(() => checkDependencies(f.root), /external runtime dependency/);
});

test("dependency gate detects undocumented direct dev and transitive packages", (t) => {
  const f = fixture(t);
  f.changeManifest("", (m) => { m.devDependencies.unknown = "1.0.0"; });
  assert.throws(() => checkDependencies(f.root), /undocumented development dependency/);
  f.changeManifest("", (m) => { delete m.devDependencies.unknown; });
  f.changeLock((l) => { l.packages["node_modules/unknown"] = registryEntry("unknown"); });
  assert.throws(() => checkDependencies(f.root), /undocumented external development package/);
});

test("dependency gate requires external transitive installs to remain dev-only", (t) => {
  const f = fixture(t);
  f.changeLock((l) => { delete l.packages[f.pureRandPath].dev; });
  assert.throws(() => checkDependencies(f.root), /not marked dev-only/);
});

test("licence gate checks installed package and lock declarations against the exact allowed set", (t) => {
  const f = fixture(t);
  for (const license of ["GPL-3.0", "AGPL-3.0", "LGPL-2.1", "Noncommercial", "UNKNOWN", "MIT OR GPL-3.0", undefined]) {
    f.write(f.pureRandPath + "/package.json", { synthetic: true, name: "pure-rand", version: "1.0.0", license });
    assert.throws(() => checkLicences(f.root), /missing or disallowed licence/);
  }
  f.write(f.pureRandPath + "/package.json", { synthetic: true, name: "pure-rand", version: "1.0.0", license: "MIT" });
  f.changeLock((l) => { delete l.packages[f.pureRandPath].license; });
  assert.throws(() => checkLicences(f.root), /missing or disallowed licence/);
});

// Exercise the command as CI invokes it. A stale inventory alone could make
// the command fail, so start with a fresh inventory and pin the rule diagnostic.
function licenceCommand(root) {
  const result = spawnSync(process.execPath, [fileURLToPath(new URL("./licence-check.mjs", import.meta.url)), "--check"], {
    cwd: root, encoding: "utf8",
  });
  assert.equal(result.error, undefined);
  return result;
}

function freshLicenceInventory(root) {
  mkdirSync(join(root, "docs"), { recursive: true });
  document(root, "docs/licences.md", renderLicences(checkLicences(root)), false);
  const result = licenceCommand(root);
  assert.equal(result.status, 0, result.stderr);
}

test("licence CLI fails on a consistently GPL-declared synthetic installed dependency", (t) => {
  const f = fixture(t);
  freshLicenceInventory(f.root);
  const licence = "GPL-3.0-only";
  f.write(f.pureRandPath + "/package.json", { synthetic: true, name: "pure-rand", version: "1.0.0", license: licence });
  f.changeLock((lock) => { lock.packages[f.pureRandPath].license = licence; });
  // Both declarations agree; failure must be the licence policy, not lock drift.
  assert.doesNotThrow(() => checkLockfile(f.root));
  const result = licenceCommand(f.root);
  assert.equal(result.status, 1);
  assert.equal(result.stderr.trim(), f.pureRandPath + ": missing or disallowed licence");
});

test("licence CLI fails on a noncommercial synthetic vendored NOTICE", (t) => {
  const f = fixture(t);
  const dir = "packages/a/vendor";
  const artifact = { path: "metadata.synthetic.json", source: "https://example.invalid/metadata", version: "1.0.0", licence: "MIT" };
  f.write(dir + "/" + artifact.path, { synthetic: true });
  f.write(dir + "/NOTICE", { synthetic: true, artifacts: [artifact] });
  freshLicenceInventory(f.root);
  f.write(dir + "/NOTICE", { synthetic: true, artifacts: [{ ...artifact, licence: "CC-BY-NC-4.0" }] });
  const result = licenceCommand(f.root);
  assert.equal(result.status, 1);
  assert.equal(result.stderr.trim(), dir + "/" + artifact.path + ": missing or disallowed licence");
});

test("licence gate rejects allowed-but-different installed licence and unexpected scoped install", (t) => {
  const f = fixture(t);
  f.write(f.pureRandPath + "/package.json", { synthetic: true, name: "pure-rand", version: "1.0.0", license: "ISC" });
  assert.throws(() => checkLicences(f.root), /does not match lockfile/);
  f.write(f.pureRandPath + "/package.json", { synthetic: true, name: "pure-rand", version: "1.0.0", license: "MIT" });
  f.write("node_modules/@synthetic/extra/package.json", { synthetic: true, name: "@synthetic/extra", version: "1.0.0", license: "MIT" });
  assert.throws(() => checkLicences(f.root), /installed package not present in lockfile/);
});

test("licence gate rejects missing and unsupported workspace licences", (t) => {
  const f = fixture(t);
  for (const license of ["unlicensed", undefined]) {
    f.changeManifest("packages/a", (m) => { m.license = license; });
    assert.throws(() => checkLicences(f.root), /missing or disallowed licence/);
  }
});

test("vendor and IDL folders require complete per-artifact NOTICE even outside manifest-bearing workspaces", (t) => {
  const f = fixture(t);
  const dir = "packages/without-manifest/vendor";
  f.write(dir + "/layout.synthetic.json", { synthetic: true });
  assert.throws(() => checkVendored(f.root), /missing or invalid NOTICE/);
  const row = { path: "layout.synthetic.json", source: "https://example.invalid/layout", version: "1.0.0", licence: "MIT" };
  f.write(dir + "/NOTICE", { synthetic: true, artifacts: [row] });
  assert.equal(checkVendored(f.root).length, 1);
  f.write("packages/a/src/idl/layout.synthetic.json", { synthetic: true });
  assert.throws(() => checkVendored(f.root), /missing or invalid NOTICE/);
  f.write("packages/a/src/idl/NOTICE", { synthetic: true, artifacts: [row] });
  assert.equal(checkVendored(f.root).length, 2);
  f.write(dir + "/another.synthetic.json", { synthetic: true });
  assert.throws(() => checkVendored(f.root), /missing NOTICE entries/);
});

test("NOTICE records require version, source and an allowed licence", (t) => {
  const f = fixture(t);
  const dir = "packages/b/idl";
  f.write(dir + "/layout.synthetic.json", { synthetic: true });
  const row = { path: "layout.synthetic.json", source: "https://example.invalid/layout", version: "1.0.0", licence: "MIT" };
  for (const [field, value, expected] of [
    ["source", undefined, /source required/], ["source", "file:./layout", /invalid NOTICE source/],
    ["version", "", /pinned version required/], ["version", "unknown", /pinned version required/],
    ["licence", "AGPL-3.0", /missing or disallowed licence/], ["licence", undefined, /missing or disallowed licence/],
  ]) {
    f.write(dir + "/NOTICE", { synthetic: true, artifacts: [{ ...row, [field]: value }] });
    assert.throws(() => checkVendored(f.root), expected);
  }
});

test("licence and dev-dependency documentation must be fresh", (t) => {
  const f = fixture(t);
  mkdirSync(join(f.root, "docs"));
  for (const [path, content] of [
    ["docs/licences.md", renderLicences(checkLicences(f.root))],
    ["docs/dev-dependencies.md", renderDevDependencies(checkDependencies(f.root))],
  ]) {
    assert.throws(() => document(f.root, path, content, true), /stale or missing/);
    document(f.root, path, content, false);
    assert.doesNotThrow(() => document(f.root, path, content, true));
    assert.throws(() => document(f.root, path, content + "\nchanged", true), /stale or missing/);
  }
});

// Synthetic implementation/app workspaces only; the real recon tree stays
// dependency-free and no dependency is fetched or installed by these tests.
function implementationFixture(t) {
  const f = fixture(t);
  f.changeManifest("", (m) => { m.workspaces.push("apps/*"); });
  for (const [path, name, dependency] of [
    ["packages/frontier-synthetic", "@bark/frontier-synthetic", "synthetic-engine"],
    ["apps/synthetic", "@bark/synthetic-app", "synthetic-view"],
  ]) {
    const manifest = { synthetic: true, name, version: "1.0.0", license: "MIT", dependencies: { [dependency]: "1.0.0", "@bark/a": "1.0.0" } };
    const installed = "node_modules/" + name;
    const registry = "node_modules/" + dependency;
    f.write(path + "/package.json", manifest);
    f.changeLock((l) => {
      l.packages[path] = manifest;
      l.packages[installed] = { resolved: path, link: true };
      l.packages[registry] = { ...registryEntry(dependency), dev: false };
    });
    f.write(registry + "/package.json", { synthetic: true, name: dependency, version: "1.0.0", license: "MIT" });
    symlinkSync(relative(dirname(join(f.root, installed)), join(f.root, path)), join(f.root, installed), "junction");
  }
  return f;
}

test("implementation packages and apps may use isolated licence-qualified external dependencies", (t) => {
  const f = implementationFixture(t);
  const nested = "node_modules/synthetic-engine/node_modules/synthetic-helper";
  f.changeLock((l) => {
    l.packages["node_modules/synthetic-engine"].dependencies = { "synthetic-helper": "1.0.0" };
    l.packages[nested] = { ...registryEntry("synthetic-helper"), dev: false };
  });
  f.write(nested + "/package.json", { synthetic: true, name: "synthetic-helper", version: "1.0.0", license: "MIT" });
  assert.equal(checkDependencies(f.root).length, 2);
  assert.equal(checkLicences(f.root).rows.length, 10);
  const sbom = generateSBOM(checkLockfile(f.root).lock);
  assert.ok(sbom.components.some(row => row["bom-ref"] === "npm:apps/synthetic"));
  assert.deepEqual(sbom.dependencies.find(row => row.ref === "npm:apps/synthetic")?.dependsOn,
    ["npm:node_modules/synthetic-view", "npm:packages/a"]);
});

test("implementation dependencies do not relax recon external runtime or reverse workspace dependency restrictions", (t) => {
  const f = implementationFixture(t);
  for (const field of ["dependencies", "optionalDependencies", "peerDependencies", "devDependencies"]) {
    for (const name of ["@bark/frontier-synthetic", "@bark/synthetic-app"]) {
      f.changeManifest("packages/b", (m) => { m[field] = { [name]: "1.0.0" }; });
      assert.throws(() => checkDependencies(f.root), /recon dependency on frontier implementation or app/);
    }
    f.changeManifest("packages/b", (m) => { m[field] = { "synthetic-engine": "1.0.0" }; });
    assert.throws(() => checkDependencies(f.root), field === "devDependencies" ? /undocumented development dependency/ : /external runtime dependency/);
    f.changeManifest("packages/b", (m) => { delete m[field]; });
  }
});

test("implementation-only closure cannot exempt unrelated lockfile entries from recon rules", (t) => {
  const f = implementationFixture(t);
  f.changeLock((l) => { l.packages["node_modules/synthetic-orphan"] = { ...registryEntry("synthetic-orphan"), dev: false }; });
  assert.throws(() => checkDependencies(f.root), /not marked dev-only in the lockfile/);
  f.changeLock((l) => { delete l.packages["node_modules/synthetic-orphan"]; l.packages["node_modules/synthetic-engine"].dependencies = { "synthetic-missing": "1.0.0" }; });
  assert.throws(() => checkDependencies(f.root), /unresolved dependency/);
});

test("a recon dev tool shared with an implementation runtime retains its inventory justification", (t) => {
  const f = implementationFixture(t);
  f.changeManifest("packages/frontier-synthetic", (m) => { m.dependencies["fast-check"] = "1.0.0"; });
  f.changeLock((l) => {
    l.packages[f.fastCheckPath].dev = false;
    l.packages[f.pureRandPath].dev = false;
  });
  assert.equal(checkDependencies(f.root).length, 2);
  assert.match(renderDevDependencies(checkDependencies(f.root)), /Property-based/);
});

test("frontier app manifests, external packages and vendored artifacts pass the same licence allow-list", (t) => {
  const f = implementationFixture(t);
  f.changeManifest("apps/synthetic", (m) => { m.license = "UNKNOWN"; });
  assert.throws(() => checkLicences(f.root), /missing or disallowed licence/);
  f.changeManifest("apps/synthetic", (m) => { m.license = "MIT"; });
  f.write("node_modules/synthetic-view/package.json", { synthetic: true, name: "synthetic-view", version: "1.0.0", license: "UNKNOWN" });
  assert.throws(() => checkLicences(f.root), /missing or disallowed licence/);
  f.write("node_modules/synthetic-view/package.json", { synthetic: true, name: "synthetic-view", version: "1.0.0", license: "MIT" });
  f.write("apps/synthetic/vendor/interface.synthetic.json", { synthetic: true });
  assert.throws(() => checkLicences(f.root), /missing or invalid NOTICE/);
  f.write("apps/synthetic/vendor/NOTICE", { synthetic: true, artifacts: [{ path: "interface.synthetic.json", licence: "MIT", source: "https://example.invalid/interface", version: "1.0.0" }] });
  assert.equal(checkLicences(f.root).vendored.length, 1);
});

test("unregistered app manifests cannot bypass licence and lock inventories", (t) => {
  const f = implementationFixture(t);
  f.changeManifest("", (m) => { m.workspaces.pop(); });
  assert.throws(() => checkLockfile(f.root), /app must be registered/);
});

function dependencyCommand(root, check = false) {
  const args = [fileURLToPath(new URL("./dependency-check.mjs", import.meta.url)), ...(check ? ["--check"] : [])];
  const result = spawnSync(process.execPath, args, { cwd: root, encoding: "utf8" });
  assert.equal(result.error, undefined);
  return result;
}

function registerFixture(t) {
  const f = implementationFixture(t);
  mkdirSync(join(f.root, "docs/frontier"), { recursive: true });
  writeFileSync(join(f.root, "docs/frontier/DEPENDENCIES.md"), [
    "# Synthetic dependency register", "",
    "<!-- BEGIN GENERATED FRONTIER DEPENDENCIES -->",
    "<!-- END GENERATED FRONTIER DEPENDENCIES -->",
    "<!-- BEGIN GENERATED LICENCE FINDINGS -->",
    "<!-- END GENERATED LICENCE FINDINGS -->", "",
  ].join("\n"));
  return f;
}

test("dependency register gates frontier/app declarations and locked transitive closure", (t) => {
  const f = registerFixture(t);
  const nested = "node_modules/synthetic-engine/node_modules/synthetic-helper";
  f.changeLock(l => {
    l.packages["node_modules/synthetic-engine"].dependencies = { "synthetic-helper": "1.0.0" };
    l.packages[nested] = { ...registryEntry("synthetic-helper"), dev: false };
  });
  f.write(nested + "/package.json", { synthetic: true, name: "synthetic-helper", version: "1.0.0", license: "MIT" });
  let result = dependencyCommand(f.root);
  assert.equal(result.status, 0, result.stderr);
  const doc = () => readFileSync(join(f.root, "docs/frontier/DEPENDENCIES.md"), "utf8");
  assert.match(doc(), /apps\/synthetic.*dependencies.*synthetic-view.*1\.0\.0/);
  assert.match(doc(), /packages\/frontier-synthetic.*synthetic-helper.*1\.0\.0/);
  result = dependencyCommand(f.root, true);
  assert.equal(result.status, 0, result.stderr);
  const original = doc();
  // Add a development edge to a known package; no external install is necessary.
  f.changeManifest("apps/synthetic", m => { m.devDependencies = { "fast-check": "1.0.0" }; });
  result = dependencyCommand(f.root, true);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /docs\/frontier\/DEPENDENCIES\.md: stale or missing/);
  assert.equal(doc(), original);
  result = dependencyCommand(f.root);
  assert.equal(result.status, 0, result.stderr);
  assert.match(doc(), /apps\/synthetic.*devDependencies.*fast-check.*1\.0\.0/);
  // A transitive-only version change also requires a reviewed inventory diff.
  f.changeLock(l => {
    l.packages[nested].version = "1.0.1";
    l.packages[nested].resolved = l.packages[nested].resolved.replace("1.0.0", "1.0.1");
    l.packages["node_modules/synthetic-engine"].dependencies["synthetic-helper"] = "1.0.1";
  });
  f.write(nested + "/package.json", { synthetic: true, name: "synthetic-helper", version: "1.0.1", license: "MIT" });
  result = dependencyCommand(f.root, true);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /docs\/frontier\/DEPENDENCIES\.md: stale or missing/);
});

test("dependency register lists licence findings but does not authorize them", (t) => {
  const f = registerFixture(t);
  f.write("node_modules/synthetic-view/package.json", { synthetic: true, name: "synthetic-view", version: "1.0.0", license: "UNKNOWN" });
  f.changeLock(l => { l.packages["node_modules/synthetic-view"].license = "UNKNOWN"; });
  const result = dependencyCommand(f.root);
  assert.equal(result.status, 1, result.stderr);
  const doc = readFileSync(join(f.root, "docs/frontier/DEPENDENCIES.md"), "utf8");
  assert.match(doc, /synthetic-view.*needs-review/);
  assert.equal(dependencyCommand(f.root, true).status, 1);
});

test("a familiar dev package at an unreachable lock path is not an approved dependency", (t) => {
  const f = fixture(t);
  f.changeLock(l => { l.packages["node_modules/@bark/a/node_modules/pure-rand"] = registryEntry("pure-rand"); });
  assert.throws(() => checkDependencies(f.root), /unreachable locked package/);
});
