// Offline lock metadata controls. No installer, dependency download or
// credential is involved. The temporary npm filenames are required interfaces.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { checkLockfile } from "./lockfile-check.mjs";

const fields = ["dependencies", "optionalDependencies", "peerDependencies", "devDependencies"];
const ROOT = "";
const FRONTIER = "packages/frontier-synthetic";
const APP = "apps/synthetic";
const REGISTRY = "node_modules/synthetic-engine";
const NESTED = REGISTRY + "/node_modules/synthetic-renderer";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "bark-lockfile-s128.synthetic."));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path, value) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), JSON.stringify(value));
  };
  const project = { synthetic: true, name: "synthetic-root", version: "1.0.0", license: "MIT", workspaces: ["packages/*", "apps/*"] };
  const frontier = { synthetic: true, name: "@synthetic/frontier", version: "1.0.0", license: "MIT", dependencies: { "synthetic-engine": "1.0.0" } };
  const app = { synthetic: true, name: "@synthetic/app", version: "1.0.0", license: "MIT", dependencies: { "@synthetic/frontier": "1.0.0" } };
  const external = name => ({
    synthetic: true,
    version: "1.0.0",
    license: "MIT",
    resolved: "https://registry.npmjs.org/" + name + "/-/" + name + "-1.0.0.tgz",
    // A dummy digest is shape evidence only, never byte or publisher evidence.
    integrity: "sha512-" + Buffer.alloc(64).toString("base64"),
  });
  const lock = {
    synthetic: true, name: project.name, version: project.version, lockfileVersion: 3,
    packages: {
      [ROOT]: project,
      [FRONTIER]: frontier,
      [APP]: app,
      "node_modules/@synthetic/frontier": { resolved: FRONTIER, link: true },
      "node_modules/@synthetic/app": { resolved: APP, link: true },
      [REGISTRY]: { ...external("synthetic-engine"), dependencies: { "synthetic-renderer": "1.0.0" } },
      [NESTED]: external("synthetic-renderer"),
    },
  };
  const manifestFile = path => path ? path + "/package.json" : "package.json";
  for (const path of [ROOT, FRONTIER, APP]) write(manifestFile(path), lock.packages[path]);
  write("package-lock.json", lock);
  return {
    root,
    reset() {
      write("package-lock.json", lock);
      for (const path of [ROOT, FRONTIER, APP]) write(manifestFile(path), lock.packages[path]);
    },
    changeLock(fn) {
      const value = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
      fn(value);
      write("package-lock.json", value);
    },
    changeDeclaration(path, field, spec) {
      this.changeLock(value => {
        value.packages[path][field] = { ...value.packages[path][field], "synthetic-extra": spec };
        if ([ROOT, FRONTIER, APP].includes(path)) write(manifestFile(path), value.packages[path]);
      });
    },
  };
}

test("lockfile v3 rejects a second legacy dependency tree", t => {
  const f = fixture(t);
  assert.doesNotThrow(() => checkLockfile(f.root));
  f.changeLock(lock => { lock.dependencies = {}; });
  assert.throws(() => checkLockfile(f.root), /unexpected legacy dependency tree/);
});

test("lockfile rejects lock-only bundled and override metadata in local entries", t => {
  const f = fixture(t);
  assert.doesNotThrow(() => checkLockfile(f.root));
  for (const path of [ROOT, FRONTIER, APP]) {
    for (const [field, value, diagnostic] of [
      ["overrides", {}, /dependency overrides are not permitted/],
      ["bundleDependencies", ["synthetic-engine"], /bundled dependencies are not permitted/],
      ["bundledDependencies", ["synthetic-engine"], /bundled dependencies are not permitted/],
      ["inBundle", true, /unexpected local lock resolution/],
    ]) {
      f.reset();
      f.changeLock(lock => { lock.packages[path][field] = value; });
      assert.throws(() => checkLockfile(f.root), diagnostic);
    }
  }
});

test("lockfile accepts registry integrity only for fetched entries, not for local workspaces or links", t => {
  const f = fixture(t);
  const { lock } = checkLockfile(f.root);
  for (const path of [ROOT, FRONTIER, APP, "node_modules/@synthetic/frontier", "node_modules/@synthetic/app"]) {
    assert.equal(lock.packages[path].integrity, undefined);
    f.reset();
    f.changeLock(value => { value.packages[path].integrity = "sha512-" + Buffer.alloc(64).toString("base64"); });
    assert.throws(() => checkLockfile(f.root), /unexpected local lock resolution|invalid workspace link/);
  }
  f.reset();
  assert.doesNotThrow(() => checkLockfile(f.root));
});

test("lockfile applies canonical registry URL and integrity checks to every app/frontier registry location", t => {
  const f = fixture(t);
  assert.doesNotThrow(() => checkLockfile(f.root));
  for (const path of [REGISTRY, NESTED]) {
    for (const [field, value, diagnostic] of [
      ["integrity", undefined, /missing or invalid SHA-512 integrity/],
      ["integrity", "sha512-" + Buffer.alloc(63).toString("base64"), /missing or invalid SHA-512 integrity/],
      ["resolved", "https://example.invalid/synthetic.tgz", /not its canonical npm registry tarball/],
      ["resolved", "git+https://example.invalid/synthetic.git", /not its canonical npm registry tarball/],
      ["resolved", undefined, /not its canonical npm registry tarball/],
    ]) {
      f.reset();
      f.changeLock(lock => { lock.packages[path][field] = value; });
      assert.throws(() => checkLockfile(f.root), diagnostic);
    }
  }
});

test("lockfile refuses direct URL and local-file dependency specs in every declaration field and workspace class", t => {
  const f = fixture(t);
  assert.doesNotThrow(() => checkLockfile(f.root));
  for (const path of [ROOT, FRONTIER, APP, REGISTRY, NESTED]) {
    for (const field of fields) {
      for (const spec of [
        "https://registry.npmjs.org/synthetic-extra/-/synthetic-extra-1.0.0.tgz",
        "git+https://example.invalid/synthetic-extra.git",
        "file:./synthetic-extra",
      ]) {
        f.reset();
        f.changeDeclaration(path, field, spec);
        assert.throws(() => checkLockfile(f.root), /non-registry dependency specifier/);
      }
    }
  }
});
