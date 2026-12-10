import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { deflateSync } from "node:zlib";
import { inspectDoctor, type DoctorOptions } from "../src/operator-doctor.js";

const config: DoctorOptions = { synthetic: true, nodeVersion: "22.12.0", path: "", validatorBin: null, dataDir: null };
const manifest = { synthetic: true, name: "synthetic-repo", version: "1.0.0", engines: { node: ">=22.12 <25" }, workspaces: ["packages/*"] };
const workspaceManifest = { synthetic: true, name: "@bark/synthetic", version: "1.0.0", dependencies: { "synthetic-tool": "1.0.0" } };
function json(root: string, relative: string, value: unknown) {
  writeFileSync(join(root, relative), JSON.stringify(value));
}
function lock() {
  return {
    synthetic: true, name: manifest.name, version: manifest.version, lockfileVersion: 3,
    packages: {
      "": manifest,
      "packages/example": workspaceManifest,
      "node_modules/@bark/synthetic": { link: true, resolved: "packages/example" },
      "node_modules/synthetic-tool": { version: "1.0.0", resolved: "https://registry.npmjs.org/synthetic-tool/-/synthetic-tool-1.0.0.tgz", integrity: "sha512-" + Buffer.alloc(64).toString("base64") },
    },
  };
}
function repo(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "bark-operator-doctor.synthetic."));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const path of ["packages/example", "data/eval", ".bark-data/project-index"]) mkdirSync(join(root, path), { recursive: true });
  json(root, "package.json", manifest);
  json(root, "packages/example/package.json", workspaceManifest);
  json(root, "package-lock.json", lock());
  return root;
}

// Detached synthetic Git metadata, no Git command writes even in fixtures.
// Each object has a Git object header, SHA-1 name and compressed contents.
function gitFixture(root: string, packed = false) {
  const dir = join(root, ".git");
  for (const path of ["refs/heads", "refs/remotes/origin", "objects"]) mkdirSync(join(dir, path), { recursive: true });
  const object = (type: string, contents: string) => {
    const bytes = Buffer.from(type + " " + Buffer.byteLength(contents) + "\0" + contents);
    const hash = createHash("sha1").update(bytes).digest("hex");
    const prefix = join(dir, "objects", hash.slice(0, 2));
    mkdirSync(prefix, { recursive: true });
    writeFileSync(join(prefix, hash.slice(2)), deflateSync(bytes));
    return hash;
  };
  const tree = object("tree", "");
  const commit = object("commit", "tree " + tree + "\nauthor Synthetic <synthetic@example.invalid> 1000000000 +0000\ncommitter Synthetic <synthetic@example.invalid> 1000000000 +0000\n\nsynthetic fixture\n");
  writeFileSync(join(dir, "HEAD"), "ref: refs/heads/synthetic\n");
  writeFileSync(join(dir, "refs/heads/synthetic"), commit + "\n");
  if (packed) writeFileSync(join(dir, "packed-refs"), "# pack-refs with: peeled fully-peeled sorted\n" + commit + " refs/remotes/origin/main\n");
  else writeFileSync(join(dir, "refs/remotes/origin/main"), commit + "\n");
  return dir;
}
function check(root: string, id: string, overrides: DoctorOptions = {}) {
  const report = inspectDoctor(root, { ...config, ...overrides });
  assert.equal(report.synthetic, true);
  const row = report.checks.find(row => row.id === id);
  assert.ok(row, id);
  assert.ok(row.hint.length > 0);
  return row;
}

test("doctor checks Node against repository engines including both boundaries", t => {
  const root = repo(t);
  assert.equal(check(root, "node").state, "ok");
  assert.equal(inspectDoctor(root, { ...config, synthetic: false }).synthetic, true);
  assert.equal(check(root, "node", { nodeVersion: "22.11.9" }).state, "fail");
  assert.equal(check(root, "node", { nodeVersion: "24.99.0" }).state, "ok");
  assert.equal(check(root, "node", { nodeVersion: "25.0.0" }).state, "fail");
  assert.equal(check(root, "node", { nodeVersion: "22.12.0-rc.1" }).state, "fail");
  json(root, "package.json", { ...manifest, engines: { node: "opaque-engine-text" } });
  const unknown = check(root, "node");
  assert.equal(unknown.state, "fail");
  assert.doesNotMatch(JSON.stringify(unknown), /opaque-engine-text/);
});

test("doctor uses only the local origin/main ref including packed refs and never treats an absent ref as ok", t => {
  for (const packed of [false, true]) {
    const root = repo(t);
    assert.equal(check(root, "origin-main").state, "fail");
    const dir = gitFixture(root, packed);
    assert.equal(check(root, "origin-main").state, "ok");
    rmSync(join(dir, packed ? "packed-refs" : "refs/remotes/origin/main"));
    assert.equal(check(root, "origin-main").state, "fail");
  }
});

test("doctor detects root, workspace and dependency lockfile inconsistency without contacting npm", t => {
  const root = repo(t);
  assert.equal(check(root, "lockfile").state, "ok");
  const stale = lock();
  stale.packages[""].version = "2.0.0";
  json(root, "package-lock.json", stale);
  assert.equal(check(root, "lockfile").state, "fail");
  json(root, "package-lock.json", lock());
  json(root, "packages/example/package.json", { ...workspaceManifest, dependencies: { "synthetic-tool": "2.0.0" } });
  assert.equal(check(root, "lockfile").state, "fail");
  // Restore the original manifest and remove integrity metadata.
  json(root, "packages/example/package.json", workspaceManifest);
  const corrupt = lock();
  corrupt.packages["node_modules/synthetic-tool"].integrity = "invalid";
  json(root, "package-lock.json", corrupt);
  assert.equal(check(root, "lockfile").state, "fail");
  const wrongUrl = lock();
  wrongUrl.packages["node_modules/synthetic-tool"].resolved = "https://private-synthetic-registry.invalid/opaque-synthetic-url";
  json(root, "package-lock.json", wrongUrl);
  const unsafe = check(root, "lockfile");
  assert.equal(unsafe.state, "fail");
  assert.doesNotMatch(JSON.stringify(unsafe), /opaque-synthetic-url/);
  const weak = lock();
  weak.packages["node_modules/synthetic-tool"].integrity = "sha1-" + Buffer.alloc(20).toString("base64");
  json(root, "package-lock.json", weak);
  assert.equal(check(root, "lockfile").state, "fail");
  const wrongPin = lock();
  wrongPin.packages["node_modules/synthetic-tool"].version = "2.0.0";
  wrongPin.packages["node_modules/synthetic-tool"].resolved = "https://registry.npmjs.org/synthetic-tool/-/synthetic-tool-2.0.0.tgz";
  json(root, "package-lock.json", wrongPin);
  assert.equal(check(root, "lockfile").state, "fail");
  const peerMissing = lock();
  Object.assign(peerMissing.packages["node_modules/synthetic-tool"], { peerDependencies: { "synthetic-peer": "1.0.0" } });
  json(root, "package-lock.json", peerMissing);
  assert.equal(check(root, "lockfile").state, "fail");
  const incomplete = lock();
  delete (incomplete.packages as Record<string, unknown>)["node_modules/synthetic-tool"];
  json(root, "package-lock.json", incomplete);
  assert.equal(check(root, "lockfile").state, "fail");
  writeFileSync(join(root, "package-lock.json"), "{");
  assert.equal(check(root, "lockfile").state, "fail");
  rmSync(join(root, "package-lock.json"));
  assert.equal(check(root, "lockfile").state, "fail");
});

test("doctor reports absent, read-only, and aliased data directories without creating or opening contents", t => {
  const root = repo(t);
  assert.equal(check(root, "data").state, "ok");
  assert.equal(check(root, "runtime-data").state, "ok");
  rmSync(join(root, ".bark-data"), { recursive: true });
  const before = readdirSync(root);
  assert.equal(check(root, "runtime-data").state, "warn");
  assert.equal(existsSync(join(root, ".bark-data")), false);
  assert.deepEqual(readdirSync(root), before);
  chmodSync(join(root, "data"), 0o500);
  assert.equal(check(root, "data").state, "fail");
  chmodSync(join(root, "data"), 0o700);
  symlinkSync(join(root, "data"), join(root, ".bark-data"));
  assert.equal(check(root, "runtime-data").state, "fail");
});

test("doctor checks optional validator executability without running it; secret-like path and contents stay absent", t => {
  const root = repo(t);
  const validator = join(root, "private-synthetic-validator");
  assert.equal(check(root, "localnet-validator").state, "warn");
  writeFileSync(validator, "#!/bin/sh\n: > marker.synthetic.txt\nexit 99\n", { mode: 0o600 });
  assert.equal(check(root, "localnet-validator", { validatorBin: validator }).state, "warn");
  chmodSync(validator, 0o700);
  const present = check(root, "localnet-validator", { validatorBin: validator });
  assert.equal(present.state, "ok");
  assert.doesNotMatch(JSON.stringify(present), /private-synthetic-validator/);
  assert.equal(existsSync(join(root, "marker.synthetic.txt")), false);
});

test("doctor refuses aliased manifests rather than reading unknown file contents", t => {
  const root = repo(t);
  rmSync(join(root, "package.json"));
  symlinkSync(join(root, "packages/example/package.json"), join(root, "package.json"));
  assert.equal(check(root, "node").state, "fail");
  assert.equal(check(root, "lockfile").state, "fail");
});
