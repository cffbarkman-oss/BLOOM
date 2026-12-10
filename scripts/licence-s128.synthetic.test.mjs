import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import test from "node:test";
import * as licences from "./licence-check.mjs";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "bark-licence-review.synthetic."));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path, value) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), JSON.stringify(value));
  };
  const main = { synthetic: true, name: "synthetic-root", version: "1.0.0", license: "MIT", workspaces: ["packages/*", "apps/*"] };
  const lock = { synthetic: true, name: main.name, version: main.version, lockfileVersion: 3, packages: { "": main } };
  write("package.json", main);
  for (const [path, name, dep] of [
    ["packages/frontier-synthetic", "@synthetic/frontier", "synthetic-engine"],
    ["apps/synthetic", "@synthetic/app", "synthetic-view"],
  ]) {
    const manifest = { synthetic: true, name, version: "1.0.0", license: "MIT", dependencies: { [dep]: "1.0.0" } };
    const install = "node_modules/" + name;
    write(path + "/package.json", manifest);
    lock.packages[path] = manifest;
    lock.packages[install] = { resolved: path, link: true };
    const link = join(root, install);
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(relative(dirname(link), join(root, path)), link, "junction");
  }
  const registry = [
    ["node_modules/synthetic-view", "synthetic-view"],
    ["node_modules/synthetic-engine", "synthetic-engine"],
    ["node_modules/synthetic-engine/node_modules/synthetic-helper", "synthetic-helper"],
  ];
  for (const [path, name] of registry) {
    write(path + "/package.json", { synthetic: true, name, version: "1.0.0", license: "MIT" });
    lock.packages[path] = {
      synthetic: true, version: "1.0.0", license: "MIT",
      resolved: "https://registry.npmjs.org/" + name + "/-/" + name + "-1.0.0.tgz",
      integrity: "sha512-" + Buffer.alloc(64).toString("base64"),
    };
  }
  lock.packages["node_modules/synthetic-engine"].dependencies = { "synthetic-helper": "1.0.0" };
  const writeLock = () => write("package-lock.json", lock);
  writeLock();
  return { root, write, lock, writeLock };
}

test("licence needs-review report lists all offending UI and frontier lock/installed declarations", t => {
  const f = fixture(t);
  assert.deepEqual(licences.collectLicenceFindings(f.root), []);
  const engine = "node_modules/synthetic-engine";
  const view = "node_modules/synthetic-view";
  const helper = engine + "/node_modules/synthetic-helper";
  f.lock.packages[engine].license = "GPL-3.0-only";
  f.write(engine + "/package.json", { synthetic: true, name: "synthetic-engine", version: "1.0.0", license: "GPL-3.0-only" });
  delete f.lock.packages[helper].license;
  f.write(view + "/package.json", { synthetic: true, name: "synthetic-view", version: "1.0.0", license: "MIT OR GPL-3.0-only" });
  f.writeLock();
  const findings = licences.collectLicenceFindings(f.root);
  assert.deepEqual(findings.map(row => row.path), [engine, helper, view]);
  assert.match(findings[0].issues.join(" "), /lockfile.*GPL-3.0-only.*installed.*GPL-3.0-only/);
  assert.match(findings[1].issues.join(" "), /lockfile.*missing/);
  assert.match(findings[2].issues.join(" "), /installed.*MIT OR GPL-3.0-only/);
  assert.throws(() => licences.checkLicences(f.root), /missing or disallowed licence/);
});

test("licence needs-review report retains mismatched workspace licence without counting its link twice", t => {
  const f = fixture(t);
  const app = f.lock.packages["apps/synthetic"];
  f.write("apps/synthetic/package.json", { ...app, license: "ISC" });
  const findings = licences.collectLicenceFindings(f.root);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].path, "apps/synthetic");
  assert.match(findings[0].issues.join(" "), /manifest\/lockfile licence mismatch/);
  assert.throws(() => licences.checkLicences(f.root), /manifest\/lock identity or licence mismatch/);
});

test("licence needs-review report identifies unavailable evidence and bounds malformed declarations", t => {
  const f = fixture(t);
  const view = "node_modules/synthetic-view";
  rmSync(join(f.root, view), { recursive: true });
  const engine = "node_modules/synthetic-engine";
  f.lock.packages[engine].license = "x".repeat(256) + "\n| unexpected markdown";
  f.writeLock();
  const findings = licences.collectLicenceFindings(f.root);
  assert.deepEqual(findings.map(row => row.path), [engine, view]);
  assert.match(findings[0].issues.join(" "), /invalid or custom declaration/);
  assert.doesNotMatch(findings[0].issues.join(" "), /unexpected markdown/);
  assert.match(findings[1].issues.join(" "), /installed manifest unavailable/);
  assert.throws(() => licences.checkLicences(f.root), /missing or disallowed licence|missing locked package installation/);
});
