import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import test from "node:test";
import { deflateRawSync, gzipSync } from "node:zlib";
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

// ---------------------------------------------------------------------------
// Combined tree (owner pick O7). Licence texts are assembled at run time so
// this file never carries one, and the tree gate never flags it.
const words = (...parts) => parts.join(" ");
const GPL_TEXT = words("GNU", "GENERAL", "PUBLIC", "LICENSE") + "\n" + words("Version", "3,", "29", "June", "2007") + "\n";
const AGPL_TEXT = words("GNU", "AFFERO", "GENERAL", "PUBLIC", "LICENSE") + "\n" + words("Version", "3,", "19", "November", "2007") + "\n";
const MIT_TEXT = "Synthetic copyright line\n\n" + words("Permission", "is", "hereby", "granted,", "free", "of", "charge,", "to", "any", "person") + " obtaining a copy\n";
const NONCOMMERCIAL_TEXT = "# Synthetic\n" + words("In", "order", "to", "get", "any", "license", "under", "these", "terms,") + " you must agree.\n";
const integrity = "sha512-" + Buffer.alloc(64, 7).toString("base64");
const digest = (byte) => Buffer.alloc(32, byte).toString("hex");

function text(f, path, value) {
  mkdirSync(dirname(join(f.root, path)), { recursive: true });
  writeFileSync(join(f.root, path), value);
}

// A nested npm root shaped like BLOOM's phase-a / ae-pilot roots; null means "no licence field".
function nestedRoot(f, dir, { licence = "MIT", depLicence = "Apache-2.0", name = "synthetic-nested" } = {}) {
  const manifest = { name, private: true, version: "0.0.1", ...(licence === null ? {} : { license: licence }), devDependencies: { "synthetic-tool": "5.0.0" } };
  const top = { name, version: "0.0.1", ...(licence === null ? {} : { license: licence }), devDependencies: { "synthetic-tool": "5.0.0" } };
  f.write(dir + "/package.json", manifest);
  f.write(dir + "/package-lock.json", {
    name, version: "0.0.1", lockfileVersion: 3, requires: true,
    packages: {
      "": top,
      "node_modules/synthetic-tool": {
        version: "5.0.0", resolved: "https://registry.npmjs.org/synthetic-tool/-/synthetic-tool-5.0.0.tgz", integrity, dev: true,
        ...(depLicence === null ? {} : { license: depLicence }),
      },
    },
  });
}

function register(f, entries) {
  f.write(licences.RETAINED_REGISTER, { description: "synthetic", entries });
}

const retained = (path, licence) => ({ path, licence, source: "https://example.invalid/synthetic", reason: "Synthetic retained research excerpt." });

test("combined tree: a nested npm root with an allow-listed licence passes", t => {
  const f = fixture(t);
  nestedRoot(f, "phase-x");
  const result = licences.checkLicences(f.root);
  assert.deepEqual(result.nested.map(row => [row.path, row.licence]), [
    ["phase-x/package.json", "MIT"],
    ["phase-x/node_modules/synthetic-tool", "Apache-2.0"],
  ]);
  assert.match(licences.renderLicences(result), /`phase-x\/node_modules\/synthetic-tool` \| synthetic-tool \| 5\.0\.0 \| Apache-2\.0/);
});

test("combined tree: nested roots with an unknown, missing or GPL licence fail", t => {
  for (const [options, expected] of [
    [{ depLicence: null }, /phase-x\/node_modules\/synthetic-tool lockfile licence: missing/],
    [{ depLicence: "GPL-3.0-only" }, /phase-x\/node_modules\/synthetic-tool lockfile licence: GPL-3\.0-only/],
    [{ licence: null }, /phase-x\/package\.json manifest licence: missing/],
    [{ licence: "LicenseRef-Synthetic" }, /phase-x\/package\.json manifest licence: LicenseRef-Synthetic/],
  ]) {
    const f = fixture(t);
    nestedRoot(f, "phase-x", options);
    assert.throws(() => licences.checkLicences(f.root), expected);
  }
});

test("combined tree: nested lock drift, a missing lock and unsupported manifests fail", t => {
  const f = fixture(t);
  nestedRoot(f, "phase-x");
  f.write("phase-x/package.json", { name: "synthetic-nested", private: true, version: "0.0.1", license: "MIT", devDependencies: { "synthetic-tool": "6.0.0" } });
  assert.throws(() => licences.checkLicences(f.root), /phase-x: manifest\/lock mismatch in devDependencies/);
  rmSync(join(f.root, "phase-x/package-lock.json"));
  assert.throws(() => licences.checkLicences(f.root), /phase-x: nested npm root without a readable package-lock\.json/);
  rmSync(join(f.root, "phase-x"), { recursive: true });
  text(f, "tools/Cargo.toml", "[package]\nname = \"synthetic\"\n");
  assert.throws(() => licences.checkLicences(f.root), /tools\/Cargo\.toml: unsupported package manifest/);
});

test("combined tree: a GPL text outside the register fails; the same text in the register passes", t => {
  const f = fixture(t);
  const path = "research/sources/synthetic-sdk/LICENSE.txt";
  text(f, path, GPL_TEXT);
  assert.throws(() => licences.checkLicences(f.root), /research\/sources\/synthetic-sdk\/LICENSE\.txt: licence text or notice outside a shipped dependency/);
  // Content, not only the name, is detected.
  rmSync(join(f.root, path));
  text(f, "research/sources/synthetic-sdk/terms.md", GPL_TEXT);
  assert.throws(() => licences.checkLicences(f.root), /synthetic-sdk\/terms\.md: licence text or notice/);
  register(f, [retained("research/sources/synthetic-sdk/terms.md", "GPL-3.0-only")]);
  const result = licences.checkLicences(f.root);
  assert.deepEqual(result.retained.map(row => row.path), ["research/sources/synthetic-sdk/terms.md"]);
  assert.match(licences.renderLicences(result), /`research\/sources\/synthetic-sdk\/terms\.md` \| GPL-3\.0-only \| https:\/\/example\.invalid\/synthetic/);
});

test("combined tree: prose that only names a licence is not a licence text", t => {
  const f = fixture(t);
  text(f, "docs/notes.md", "The SDK declares GPL-3.0 and the program repository a noncommercial licence.\n");
  assert.doesNotThrow(() => licences.checkLicences(f.root));
});

test("combined tree: register entries fail closed on unknown licence, stale path, overlap and gate inputs", t => {
  const f = fixture(t);
  text(f, "research/a/LICENSE", MIT_TEXT);
  for (const [entries, expected] of [
    [[retained("research/a/LICENSE", "unknown")], /unknown fails closed/],
    [[retained("research/a/LICENSE", "MIT"), retained("research/missing.txt", "MIT")], /research\/missing\.txt\): path does not exist/],
    [[retained("research/", "MIT"), retained("research/a/LICENSE", "MIT")], /duplicate or overlapping entries/],
    [[retained("research/a/LICENSE", "MIT"), retained("package.json", "MIT")], /covers package\.json, which the gate must inspect/],
    [[retained("research/../research/a/LICENSE", "MIT")], /invalid path/],
    [[{ ...retained("research/a/LICENSE", "MIT"), source: "http://example.invalid/x" }], /source must be an https URL/],
    [[{ ...retained("research/a/LICENSE", "MIT"), reason: "" }], /reason required/],
    [[retained("research/a/LICENSE/", "MIT")], /expected a real directory/],
  ]) {
    register(f, entries);
    assert.throws(() => licences.checkLicences(f.root), expected);
  }
  register(f, [retained("research/", "MIT")]);
  assert.doesNotThrow(() => licences.checkLicences(f.root));
});

test("combined tree: a Python pin without licence data fails closed", t => {
  const f = fixture(t);
  text(f, "requirements-synthetic.txt", "# synthetic\nsynthetic-crypto==1.2.3 \\\n    --hash=sha256:" + digest(0x1a) + "\nsynthetic_parser==2.0\n");
  assert.throws(() => licences.checkLicences(f.root), /synthetic-crypto==1\.2\.3 has no licence data \(requirements-synthetic\.licences\.json\)/);
  const data = (licence) => f.write("requirements-synthetic.licences.json", { packages: [
    { name: "synthetic-crypto", version: "1.2.3", licence, source: "https://example.invalid/pypi/synthetic-crypto" },
    { name: "synthetic-parser", version: "2.0", licence: "BSD-3-Clause", source: "https://example.invalid/pypi/synthetic-parser" },
  ] });
  data("Apache-2.0 OR BSD-3-Clause");
  assert.throws(() => licences.checkLicences(f.root), /synthetic-crypto==1\.2\.3 licence data licence: Apache-2\.0 OR BSD-3-Clause \(not allow-listed\)/);
  data("Apache-2.0");
  const result = licences.checkLicences(f.root);
  assert.deepEqual(result.python.map(row => [row.name, row.version, row.licence, row.hashes.length]), [
    ["synthetic-crypto", "1.2.3", "Apache-2.0", 1], ["synthetic_parser", "2.0", "BSD-3-Clause", 0],
  ]);
  text(f, "requirements-synthetic.txt", "synthetic-crypto>=1.2\n");
  assert.throws(() => licences.checkLicences(f.root), /1 unsupported requirement line/);
});

test("combined tree: Python requirement discovery does not depend on one file-name style", t => {
  // Read as requirement files: a pin without licence data fails closed.
  for (const path of ["requirements/base.txt", "py/constraints/prod.txt", "Requirements.txt", "tools/Dev-Requirements.txt", "REQUIREMENTS.txt"]) {
    const f = fixture(t);
    text(f, path, "synthetic-crypto==1.0.0\n");
    assert.throws(() => licences.checkLicences(f.root), new RegExp(path.replace(/[.]/g, "\\.") + ": synthetic-crypto==1\\.0\\.0 has no licence data"), path);
  }
  // Formats the gate cannot read fail as unsupported.
  for (const path of ["dev-requirements.in", "requirements/base.in", "Constraints.in", "environment.yml", "env/environment-dev.yaml", "conda-lock.yml", "Pipfile", "Pipfile.lock"]) {
    const f = fixture(t);
    text(f, path, "synthetic\n");
    assert.throws(() => licences.checkLicences(f.root), new RegExp(path.replace(/[.]/g, "\\.") + ": unsupported package manifest"), path);
  }
  // Upper-case prose with a prefix (BLOOM's LOCAL-BOUNDARY-REQUIREMENTS.txt) is not a requirement file.
  const f = fixture(t);
  text(f, "docs/trial/LOCAL-BOUNDARY-REQUIREMENTS.txt", "The boundary must hold.\n");
  assert.doesNotThrow(() => licences.checkLicences(f.root));
});

test("combined tree: a GNU source-file header is a licence notice", t => {
  const header = "# Synthetic module\n# This program is free software: you can redistribute it and/or modify\n# it " + words("under", "the", "terms", "of", "the", "GNU", "Affero", "General", "Public", "License") + " as\n# published by the Free Software Foundation.\n";
  const lesser = "// " + words("GNU", "Lesser", "General", "Public", "License", "as", "published", "by") + " the Free Software Foundation.\n";
  for (const [path, value] of [["research/excerpts/synthetic.py", header], ["research/excerpts/synthetic.rs.txt", header], ["research/excerpts/lib.c", lesser]]) {
    const f = fixture(t);
    text(f, path, value);
    assert.throws(() => licences.checkLicences(f.root), new RegExp(path.replace(/[.]/g, "\\.") + ": licence text or notice outside a shipped dependency"), path);
    register(f, [retained(path, "AGPL-3.0-only")]);
    assert.doesNotThrow(() => licences.checkLicences(f.root), path);
  }
});

test("combined tree: a licence declared only in a copied package manifest is a licence notice", t => {
  // BLOOM's Raydium SDK V2 demo shape: a package.json copy declaring GPL-3.0,
  // source excerpts, and no licence text.
  const demo = "research/sources/synthetic-sdk-demo/";
  for (const [path, value] of [
    [demo + "package.json.txt", "{\n  \"name\": \"synthetic-demo\",\n  \"license\": \"GPL-3.0\",\n  \"files\": [\"LICENCE.md\"]\n}\n"],
    ["research/x/programs/cp/Cargo.toml.txt", "[package]\nname = \"synthetic\"\nlicense = \"Apache-2.0\"\n"],
    ["research/x/pyproject.toml.txt", "[project]\nname = \"synthetic\"\n[project.license]\ntext = \"GPL-3.0-only\"\n"],
    ["research/x/setup.py.txt", "setup(name=\"synthetic\", license=\"AGPL-3.0\")\n"],
    ["research/x/package.json/1-20.txt", "  \"licenses\": [{ \"type\": \"GPL-3.0\" }],\n"],
  ]) {
    const f = fixture(t);
    text(f, path, value);
    text(f, demo + "src/index.ts.txt", "export const synthetic = 1;\n");
    assert.throws(() => licences.checkLicences(f.root), new RegExp(path.replace(/[.]/g, "\\.") + ": licence declaration in a copied package manifest outside a shipped dependency"), path);
    register(f, [retained(path, "GPL-3.0-only")]);
    assert.doesNotThrow(() => licences.checkLicences(f.root), path);
  }
  // A copy that names a licence file in a list but declares no licence, and a
  // non-manifest file with a licence-like key, are not notices.
  const g = fixture(t);
  text(g, "research/y/package.json.txt", "{\n  \"name\": \"synthetic\",\n  \"files\": [\"LICENCE.md\"]\n}\n");
  text(g, "research/y/settings.json", "{ \"license\": \"MIT\" }\n");
  assert.doesNotThrow(() => licences.checkLicences(g.root));
});

test("combined tree: a register entry never covers an installable lock or requirement file", t => {
  // A registered directory holding a nested npm root with a GPL dependency.
  const f = fixture(t);
  nestedRoot(f, "phase-x", { licence: null, depLicence: "GPL-3.0-only" });
  register(f, [retained("phase-x/", "MIT")]);
  assert.throws(() => licences.checkLicences(f.root), /entry phase-x\/ covers phase-x\/package-lock\.json, an installable lock or requirement file/);
  assert.throws(() => licences.combinedDependencies(f.root), /covers phase-x\/package-lock\.json/);
  // Other lock formats and requirement files, by directory or by file entry.
  for (const [path, entry] of [["research/x/Cargo.lock", "research/"], ["research/x/yarn.lock", "research/"], ["research/requirements/base.txt", "research/"], ["research/x/dev-requirements.txt", "research/x/dev-requirements.txt"]]) {
    const g = fixture(t);
    text(g, path, "synthetic\n");
    register(g, [retained(entry, "MIT")]);
    assert.throws(() => licences.checkLicences(g.root), new RegExp("covers " + path.replace(/[.]/g, "\\.") + ", an installable lock"), path);
  }
  // A bare package.json or pyproject.toml copy inside a source excerpt stays allowed.
  const h = fixture(t);
  h.write("research/x/package.json", { name: "synthetic", version: "1.0.0" });
  text(h, "research/x/pyproject.toml", "[project]\n");
  register(h, [retained("research/", "MIT")]);
  assert.deepEqual(licences.checkLicences(h.root).retainedManifests.map(row => row.path), ["research/x/package.json", "research/x/pyproject.toml"]);
});

test("combined tree: Git-ignored files are outside the tree, tracked ones are inside", t => {
  const f = fixture(t);
  text(f, ".gitignore", "node_modules/\nscratch/\n");
  text(f, "scratch/LICENSE", GPL_TEXT);
  const git = (...args) => assert.equal(spawnSync("git", ["-C", f.root, ...args], { stdio: "ignore" }).status, 0);
  git("init", "-q");
  assert.doesNotThrow(() => licences.checkLicences(f.root));
  text(f, "kept/LICENSE", GPL_TEXT);
  assert.throws(() => licences.checkLicences(f.root), /kept\/LICENSE: licence text or notice/);
});

// BLOOM's layout at the import (synthetic copies; the paths follow the
// res-import-licence-inventory report of 8 Dec 2026).
function bloomShape(f) {
  nestedRoot(f, "phase-a", { licence: null, name: "synthetic-phase-a" });
  nestedRoot(f, "engineering/ae-pilot", { licence: null, name: "synthetic-ae-pilot" });
  text(f, "engineering/ae-pilot/LICENSE.codex-sdk", "Synthetic\n" + words("Apache", "License") + "\n" + words("Version", "2.0,", "January", "2004") + "\n");
  text(f, "requirements-bark-control-app.txt", "synthetic-crypto==1.0.0 \\\n    --hash=sha256:" + digest(0x2b) + "\n");
  text(f, "phase-a/launchpad/research/sources/synthetic-sdk/LICENSE.txt", GPL_TEXT);
  text(f, "phase-a/launchpad/research/sources/synthetic-sdk/package.json.txt", "{}\n");
  // The Raydium SDK V2 demo folder: a manifest copy declaring GPL-3.0, no licence text.
  text(f, "phase-a/launchpad/research/sources/synthetic-sdk-demo/package.json.txt", "{\n  \"name\": \"synthetic-demo\",\n  \"license\": \"GPL-3.0\"\n}\n");
  text(f, "phase-a/launchpad/research/sources/synthetic-sdk-demo/src/index.ts.txt", "export const synthetic = 1;\n");
  text(f, "phase-a/launchpad/holder-comparison/source-excerpts/squads/LICENSE/1-661.txt", AGPL_TEXT);
  text(f, "phase-a/launchpad/qualification/source-excerpts/license.md/1-54.txt", NONCOMMERCIAL_TEXT);
  text(f, "phase-a/launchpad/overnight/chart-study/notices/NOTICE.txt", "Synthetic notice\n");
  text(f, "docs/bark/engineering/received/sources/synthetic-codex/LICENSE", MIT_TEXT);
  f.write("docs/bark/engineering/received/sources/synthetic-codex/sdk/package.json", { name: "@synthetic/sdk", version: "1.0.0", license: "Apache-2.0", dependencies: { "synthetic-dep": "1.0.0" } });
  text(f, "docs/bark/engineering/received/sources/synthetic-codex/sdk/python/pyproject.toml", "[project]\n");
}

test("combined tree: the BLOOM import shape fails until every item is declared or registered", t => {
  const f = fixture(t);
  bloomShape(f);
  let message = "";
  try {
    licences.checkLicences(f.root);
  } catch (error) {
    message = error.message;
  }
  for (const expected of [
    "phase-a/package.json manifest licence: missing",
    "engineering/ae-pilot/package.json manifest licence: missing",
    "requirements-bark-control-app.txt: synthetic-crypto==1.0.0 has no licence data",
    "engineering/ae-pilot/LICENSE.codex-sdk: licence text or notice",
    "phase-a/launchpad/research/sources/synthetic-sdk/LICENSE.txt: licence text or notice",
    "synthetic-sdk-demo/package.json.txt: licence declaration in a copied package manifest",
    "squads/LICENSE/1-661.txt: licence text or notice",
    "qualification/source-excerpts/license.md/1-54.txt: licence text or notice",
    "chart-study/notices/NOTICE.txt: licence text or notice",
    "synthetic-codex/LICENSE: licence text or notice",
    "synthetic-codex/sdk: nested npm root without a readable package-lock.json",
    "synthetic-codex/sdk/python/pyproject.toml: unsupported package manifest",
  ]) assert.ok(message.includes(expected), expected);
  assert.match(message, /^licence gate \(combined tree\): 12 issue\(s\)/);

  // What the import must add: licence declarations, Python licence data and
  // register entries (Charlie's merge). Then the gate and the SBOM pass.
  nestedRoot(f, "phase-a", { name: "synthetic-phase-a" });
  nestedRoot(f, "engineering/ae-pilot", { name: "synthetic-ae-pilot" });
  f.write("requirements-bark-control-app.licences.json", { packages: [
    { name: "synthetic-crypto", version: "1.0.0", licence: "BSD-3-Clause", source: "https://example.invalid/pypi/synthetic-crypto" },
  ] });
  register(f, [
    retained("docs/bark/engineering/received/sources/", "Apache-2.0"),
    retained("engineering/ae-pilot/LICENSE.codex-sdk", "Apache-2.0"),
    retained("phase-a/launchpad/holder-comparison/source-excerpts/squads/", "AGPL-3.0-only"),
    retained("phase-a/launchpad/overnight/chart-study/notices/NOTICE.txt", "Apache-2.0"),
    retained("phase-a/launchpad/qualification/source-excerpts/", "LicenseRef-Synthetic-Noncommercial"),
    retained("phase-a/launchpad/research/sources/synthetic-sdk-demo/", "GPL-3.0-only"),
    retained("phase-a/launchpad/research/sources/synthetic-sdk/", "GPL-3.0-only"),
  ]);
  const result = licences.checkLicences(f.root);
  assert.equal(result.nested.length, 4);
  assert.deepEqual(result.retainedManifests.map(row => row.path), [
    "docs/bark/engineering/received/sources/synthetic-codex/sdk/package.json",
    "docs/bark/engineering/received/sources/synthetic-codex/sdk/python/pyproject.toml",
  ]);
  const extra = licences.combinedDependencies(f.root);
  assert.deepEqual(extra.nested.map(row => row.dir), ["engineering/ae-pilot", "phase-a"]);
  assert.deepEqual(extra.python.map(row => row.name), ["synthetic-crypto"]);
  // A nested root outside the register keeps its dependency licences checked
  // (inside the register its lock fails: see the installable-lock test).
  nestedRoot(f, "phase-a", { name: "synthetic-phase-a", depLicence: "GPL-3.0-only" });
  assert.throws(() => licences.combinedDependencies(f.root), /phase-a\/node_modules\/synthetic-tool lockfile licence: GPL-3\.0-only/);
});

// A nested package.json that declares no dependency has nothing to lock
// (the staged first-party docs/oracles/staged stub on the trunk).
test("combined tree: a nested package.json without dependency fields needs no lock, one with them does", t => {
  const stub = { name: "@synthetic/staged", version: "0.1.0", private: true, license: "MIT", type: "module", exports: {} };
  const f = fixture(t);
  f.write("docs/staged/package.json", stub);
  const result = licences.checkLicences(f.root);
  assert.deepEqual(result.nested.map(row => [row.path, row.licence]), [["docs/staged/package.json", "MIT"]]);
  const extra = licences.combinedDependencies(f.root);
  assert.deepEqual(extra.nested.map(row => [row.dir, row.lockless, Object.keys(row.lock.packages)]), [["docs/staged", true, [""]]]);
  // The licence allowlist and the no-workspaces rule still apply.
  for (const [manifest, expected] of [
    [{ ...stub, license: "GPL-3.0-only" }, /docs\/staged\/package\.json manifest licence: GPL-3\.0-only/],
    [{ ...stub, license: undefined }, /docs\/staged\/package\.json manifest licence: missing/],
    [{ ...stub, workspaces: ["x/*"] }, /docs\/staged\/package\.json: nested npm workspaces are not supported/],
  ]) {
    f.write("docs/staged/package.json", manifest);
    assert.throws(() => licences.checkLicences(f.root), expected);
  }
  // Any dependency field, even an empty one, still needs a lock.
  for (const field of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies", "bundleDependencies"]) {
    f.write("docs/staged/package.json", { ...stub, [field]: field === "bundleDependencies" ? [] : {} });
    assert.throws(() => licences.checkLicences(f.root), /docs\/staged: nested npm root without a readable package-lock\.json/, field);
    assert.throws(() => licences.combinedDependencies(f.root), /docs\/staged: nested npm root without a readable package-lock\.json/, field);
  }
});

// Archives (T3 note, 10 Dec 2026): synthetic containers built at run time.
function tarOf(name, body) {
  const header = Buffer.alloc(512);
  header.write(name, 0, "latin1");
  header.write("0000644\0", 100, "latin1");
  header.write("0000000\0", 108, "latin1");
  header.write("0000000\0", 116, "latin1");
  header.write(body.length.toString(8).padStart(11, "0") + "\0", 124, "latin1");
  header.write("00000000000\0", 136, "latin1");
  header.write("0", 156, "latin1");
  header.write("ustar\0" + "00", 257, "latin1");
  header.fill(0x20, 148, 156);
  let sum = 0;
  for (const byte of header) sum += byte;
  header.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, "latin1");
  const data = Buffer.alloc(Math.ceil(body.length / 512) * 512);
  data.write(body, 0, "latin1");
  return Buffer.concat([header, data, Buffer.alloc(1024)]);
}

function zipOf(name, body) {
  const data = deflateRawSync(Buffer.from(body, "latin1"));
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(8, 8);
  header.writeUInt32LE(data.length, 18);
  header.writeUInt32LE(body.length, 22);
  header.writeUInt16LE(name.length, 26);
  return Buffer.concat([header, Buffer.from(name, "latin1"), data]);
}

const archiveIssue = (path) => new RegExp(path.replace(/[.]/g, "\\.") + ": archive: contents not inspected");

test("combined tree: a .tgz holding a GPL LICENSE fails as an archive whose contents are not inspected", t => {
  const f = fixture(t);
  const path = "research/sources/synthetic-sdk-1.0.0.tgz";
  const archive = gzipSync(tarOf("package/LICENSE", GPL_TEXT));
  assert.doesNotMatch(archive.toString("latin1"), /GENERAL/, "the compressed text is not visible to the text markers");
  text(f, path, archive);
  assert.throws(() => licences.checkLicences(f.root), archiveIssue(path));
  // The SBOM fails only on dependency and register issues, not on notices.
  assert.doesNotThrow(() => licences.combinedDependencies(f.root));
});

test("combined tree: a renamed zip is caught by its magic bytes, other containers by name or magic", t => {
  const f = fixture(t);
  const path = "research/bundle.bin";
  text(f, path, zipOf("LICENSE", GPL_TEXT));
  assert.throws(() => licences.checkLicences(f.root), archiveIssue(path));
  // Recognised by magic bytes alone, under a neutral name.
  for (const [label, head] of [
    ["gzip", gzipSync(Buffer.from("synthetic"))],
    ["bzip2", Buffer.concat([Buffer.from("BZh9", "latin1"), Buffer.from([0x31, 0x41, 0x59, 0x26, 0x53, 0x59])])],
    ["xz", Buffer.from([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00])],
    ["7z", Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])],
    ["rar", Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00])],
    ["zstd", Buffer.from([0x28, 0xb5, 0x2f, 0xfd])],
    ["tar", tarOf("notes.txt", "synthetic\n")],
  ]) {
    const g = fixture(t);
    text(g, "research/blob-" + label + ".dat", Buffer.concat([head, Buffer.alloc(16)]));
    assert.throws(() => licences.checkLicences(g.root), archiveIssue("research/blob-" + label + ".dat"), label);
  }
  // Recognised by name alone, whatever the bytes.
  for (const name of ["a.zip", "b.jar", "c.whl", "d.tar.gz", "e.tgz", "f.bz2", "g.xz", "h.7z", "i.rar", "j.zst", "k.tar"]) {
    const g = fixture(t);
    text(g, "research/" + name, "synthetic\n");
    assert.throws(() => licences.checkLicences(g.root), archiveIssue("research/" + name), name);
  }
  // An archive in a vendored NOTICE directory still fails.
  const v = fixture(t);
  text(v, "packages/frontier-synthetic/vendor/idl.zip", zipOf("idl.json", "{}"));
  v.write("packages/frontier-synthetic/vendor/NOTICE", { artifacts: [{ path: "idl.zip", source: "https://example.invalid/idl", version: "1.0.0", licence: "MIT" }] });
  assert.throws(() => licences.checkLicences(v.root), archiveIssue("packages/frontier-synthetic/vendor/idl.zip"));
  // An archive named like a licence is still read for magic bytes: a root
  // LICENSE or COPYING.txt holding a gzip or a zip fails, and so does a
  // vendored LICENSE.gpl that the NOTICE inventory leaves out.
  for (const [path, bytes] of [
    ["LICENSE", gzipSync(tarOf("package/LICENSE", GPL_TEXT))],
    ["COPYING.txt", zipOf("LICENSE", GPL_TEXT)],
    ["packages/frontier-synthetic/vendor/LICENSE.gpl", zipOf("LICENSE", GPL_TEXT)],
  ]) {
    const g = fixture(t);
    text(g, path, bytes);
    if (path.includes("/vendor/")) g.write("packages/frontier-synthetic/vendor/NOTICE", { artifacts: [] });
    assert.throws(() => licences.checkLicences(g.root), archiveIssue(path), path);
  }
  // Plain text that only starts like a magic prefix is not an archive.
  const p = fixture(t);
  text(p, "docs/BZh.md", "BZh1 is a bzip2 block size.\n");
  assert.doesNotThrow(() => licences.checkLicences(p.root));
});

test("combined tree: a registered archive passes on its register entry", t => {
  const f = fixture(t);
  const path = "research/sources/synthetic-sdk-1.0.0.tgz";
  text(f, path, gzipSync(tarOf("package/LICENSE", GPL_TEXT)));
  text(f, "research/renamed.bin", zipOf("LICENSE", GPL_TEXT));
  register(f, [retained(path, "GPL-3.0-only"), retained("research/renamed.bin", "GPL-3.0-only")]);
  const result = licences.checkLicences(f.root);
  assert.deepEqual(result.retained.map(row => row.path), ["research/renamed.bin", path]);
  // A register entry without a reason does not clear it.
  register(f, [{ ...retained(path, "GPL-3.0-only"), reason: "" }, retained("research/renamed.bin", "GPL-3.0-only")]);
  assert.throws(() => licences.checkLicences(f.root), /reason required/);
});

// ---------------------------------------------------------------------------
// Own manifests (owner pick Q26 A, 10 Dec 2026): Bark's own manifests say
// UNLICENSED and are private. The gate accepts that only for an own manifest
// (root, a root npm workspace or a listed own nested root) that is private.
const OWN_PATHS = ["", "packages/frontier-synthetic", "apps/synthetic"];
const ownLabel = (path) => path || "root";
const ownRegex = (text) => new RegExp(text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"));

// npm v3 lockfiles carry the licence but not the private flag. ABSENT drops
// the field (a default parameter would replace an explicit undefined).
const ABSENT = Symbol("absent");
function ownUnlicensed(f, { privateValue = true, paths = OWN_PATHS, licence = "UNLICENSED" } = {}) {
  for (const path of paths) {
    const manifest = { ...f.lock.packages[path], license: licence };
    const entry = { ...f.lock.packages[path], license: licence };
    if (licence === ABSENT) {
      delete manifest.license;
      delete entry.license;
    }
    if (privateValue === ABSENT) delete manifest.private;
    else manifest.private = privateValue;
    f.write((path ? path + "/" : "") + "package.json", manifest);
    f.lock.packages[path] = entry;
  }
  f.writeLock();
}

test("own manifests: a private own manifest may say UNLICENSED", t => {
  assert.equal(licences.OWN_LICENCE, "UNLICENSED");
  assert.deepEqual([...licences.OWN_NESTED_ROOTS], ["docs/oracles/staged", "engineering/ae-pilot", "phase-a", "scripts/tsgo-canary"]);
  const f = fixture(t);
  ownUnlicensed(f);
  assert.deepEqual(licences.collectLicenceFindings(f.root), []);
  const result = licences.checkLicences(f.root);
  assert.deepEqual(result.rows.map(row => [row.path, row.licence]), [
    ["package.json", "UNLICENSED"],
    ["packages/frontier-synthetic", "UNLICENSED"],
    ["apps/synthetic", "UNLICENSED"],
    ["node_modules/synthetic-view", "MIT"],
    ["node_modules/synthetic-engine", "MIT"],
    ["node_modules/synthetic-engine/node_modules/synthetic-helper", "MIT"],
  ]);
  const rendered = licences.renderLicences(result);
  assert.match(rendered, /own code is all rights reserved/);
  assert.match(rendered, /`package\.json` \| synthetic-root \| 1\.0\.0 \| UNLICENSED \| `root` \|/);
});

test("own manifests: an own manifest that is not private cannot say UNLICENSED", t => {
  for (const privateValue of [ABSENT, false, "true"]) {
    for (const path of OWN_PATHS) {
      const f = fixture(t);
      ownUnlicensed(f, { privateValue, paths: [path] });
      assert.throws(() => licences.checkLicences(f.root), ownRegex(ownLabel(path) + ": missing or disallowed licence"), String(privateValue) + " " + path);
      const findings = licences.collectLicenceFindings(f.root);
      assert.deepEqual(findings.map(row => row.path), [path || "package.json"]);
      assert.match(findings[0].issues.join(" "), /manifest licence: UNLICENSED \(not allow-listed\).*lockfile licence: UNLICENSED/);
    }
  }
});

test("own manifests: an outside package saying UNLICENSED still fails", t => {
  for (const path of ["node_modules/synthetic-engine", "node_modules/synthetic-engine/node_modules/synthetic-helper", "node_modules/synthetic-view"]) {
    const f = fixture(t);
    ownUnlicensed(f);
    const name = path.split("/").at(-1);
    // Even an outside package that marks itself private is not an own manifest.
    f.write(path + "/package.json", { synthetic: true, name, version: "1.0.0", private: true, license: "UNLICENSED" });
    f.lock.packages[path].license = "UNLICENSED";
    f.writeLock();
    assert.throws(() => licences.checkLicences(f.root), ownRegex(path + ": missing or disallowed licence"));
    const findings = licences.collectLicenceFindings(f.root);
    assert.deepEqual(findings.map(row => row.path), [path]);
    assert.match(findings[0].issues.join(" "), /lockfile licence: UNLICENSED.*installed licence: UNLICENSED/);
  }
  // A nested npm root that is not listed as own, and an own nested root's
  // locked dependency, are outside packages too.
  const f = fixture(t);
  nestedRoot(f, "phase-x", { licence: "UNLICENSED" });
  assert.throws(() => licences.checkLicences(f.root), /phase-x\/package\.json manifest licence: UNLICENSED/);
  const g = fixture(t);
  nestedRoot(g, "docs/oracles/staged", { licence: "UNLICENSED", depLicence: "UNLICENSED" });
  assert.throws(() => licences.checkLicences(g.root), (error) => /docs\/oracles\/staged\/node_modules\/synthetic-tool lockfile licence: UNLICENSED/.test(error.message)
    && !/docs\/oracles\/staged\/package\.json manifest licence/.test(error.message));
});

test("own manifests: a missing licence field still fails, private or not", t => {
  for (const path of OWN_PATHS) {
    const f = fixture(t);
    ownUnlicensed(f, { paths: [path], licence: ABSENT });
    assert.throws(() => licences.checkLicences(f.root), ownRegex(ownLabel(path) + ": missing or disallowed licence"));
    const findings = licences.collectLicenceFindings(f.root);
    assert.match(findings[0].issues.join(" "), /manifest licence: missing/);
  }
  const f = fixture(t);
  ownUnlicensed(f);
  delete f.lock.packages["node_modules/synthetic-view"].license;
  f.write("node_modules/synthetic-view/package.json", { synthetic: true, name: "synthetic-view", version: "1.0.0", private: true });
  f.writeLock();
  assert.throws(() => licences.checkLicences(f.root), /node_modules\/synthetic-view: missing or disallowed licence/);
});

test("own manifests: only a listed own nested root may say UNLICENSED, and only when private", t => {
  const stub = { name: "@synthetic/oracles", version: "0.1.0", private: true, license: "UNLICENSED", type: "module", exports: {} };
  const f = fixture(t);
  ownUnlicensed(f);
  f.write("docs/oracles/staged/package.json", stub);
  const result = licences.checkLicences(f.root);
  assert.deepEqual(result.nested.map(row => [row.path, row.licence]), [["docs/oracles/staged/package.json", "UNLICENSED"]]);
  assert.deepEqual(licences.combinedDependencies(f.root).nested.map(row => [row.dir, row.lockless]), [["docs/oracles/staged", true]]);
  for (const [dir, manifest] of [
    ["docs/oracles/staged", { ...stub, private: undefined }],
    ["docs/oracles/staged", { ...stub, private: false }],
    ["docs/oracles/staged", { ...stub, license: "unlicensed" }],
    ["docs/oracles", stub],
    ["docs/oracles/staged/copy", stub],
  ]) {
    const g = fixture(t);
    g.write(dir + "/package.json", manifest);
    assert.throws(() => licences.checkLicences(g.root), ownRegex(dir + "/package.json manifest licence: "), dir + " " + JSON.stringify(manifest));
  }
});

// ---------------------------------------------------------------------------
// Archives by exact path only (T3 t216-f, 11 Dec 2026): a directory entry in
// the register clears licence texts below it, never an archive.
const dirArchiveIssue = (path, dir) => new RegExp(path.replace(/[.]/g, "\\.") + ": archive: contents not inspected \\(directory entry "
  + dir.replace(/[.]/g, "\\.") + " does not clear an archive");

test("combined tree: an archive under a directory entry fails; a licence text there still passes", t => {
  const f = fixture(t);
  const path = "research/sources/synthetic-sdk-1.0.0.tgz";
  text(f, "research/sources/LICENSE", GPL_TEXT);
  text(f, path, gzipSync(tarOf("package/LICENSE", GPL_TEXT)));
  register(f, [retained("research/sources/", "GPL-3.0-only")]);
  assert.throws(() => licences.checkLicences(f.root), (error) => dirArchiveIssue(path, "research/sources/").test(error.message)
    && /1 issue\(s\)/.test(error.message) && !/research\/sources\/LICENSE/.test(error.message));
  // The same directory entry without the archive passes, as before.
  rmSync(join(f.root, path));
  assert.deepEqual(licences.checkLicences(f.root).retained.map(row => row.path), ["research/sources/"]);
  // Also deeper below the directory entry, and for every archive name.
  for (const name of ["deep/a.zip", "deep/er/b.whl", "c.tar", "d.7z"]) {
    const g = fixture(t);
    text(g, "research/sources/LICENSE", GPL_TEXT);
    text(g, "research/sources/" + name, "synthetic\n");
    register(g, [retained("research/sources/", "GPL-3.0-only")]);
    assert.throws(() => licences.checkLicences(g.root), dirArchiveIssue("research/sources/" + name, "research/sources/"), name);
  }
});

test("combined tree: an archive found by magic bytes under a directory entry fails", t => {
  for (const [label, bytes] of [
    ["zip", zipOf("LICENSE", GPL_TEXT)],
    ["gzip", gzipSync(tarOf("package/LICENSE", GPL_TEXT))],
    ["tar", tarOf("package/LICENSE", GPL_TEXT)],
  ]) {
    const f = fixture(t);
    const path = "research/sources/blob-" + label + ".dat";
    text(f, "research/sources/NOTICE.md", MIT_TEXT);
    text(f, path, bytes);
    register(f, [retained("research/sources/", "MIT")]);
    assert.throws(() => licences.checkLicences(f.root), dirArchiveIssue(path, "research/sources/"), label);
  }
  // Plain text under the directory entry that only starts like a magic prefix is not an archive.
  const p = fixture(t);
  text(p, "research/sources/NOTICE.md", MIT_TEXT);
  text(p, "research/sources/BZh.md", "BZh1 is a bzip2 block size.\n");
  register(p, [retained("research/sources/", "MIT")]);
  assert.doesNotThrow(() => licences.checkLicences(p.root));
});

test("combined tree: an archive with its own exact-path entry passes next to a directory entry", t => {
  const f = fixture(t);
  const zip = "research/archives/renamed.bin";
  const tgz = "research/archives/synthetic-sdk-1.0.0.tgz";
  text(f, "research/sources/LICENSE", GPL_TEXT);
  text(f, zip, zipOf("LICENSE", GPL_TEXT));
  text(f, tgz, gzipSync(tarOf("package/LICENSE", GPL_TEXT)));
  register(f, [retained("research/sources/", "GPL-3.0-only"), retained(zip, "GPL-3.0-only"), retained(tgz, "GPL-3.0-only")]);
  assert.deepEqual(licences.checkLicences(f.root).retained.map(row => row.path), [zip, tgz, "research/sources/"]);
  // A directory entry over the archives instead of their own entries fails both.
  register(f, [retained("research/sources/", "GPL-3.0-only"), retained("research/archives/", "GPL-3.0-only")]);
  assert.throws(() => licences.checkLicences(f.root), (error) => dirArchiveIssue(zip, "research/archives/").test(error.message)
    && dirArchiveIssue(tgz, "research/archives/").test(error.message));
  // An archive entry cannot sit inside a directory entry: overlap fails closed.
  register(f, [retained("research/archives/", "GPL-3.0-only"), retained(zip, "GPL-3.0-only")]);
  assert.throws(() => licences.checkLicences(f.root), /duplicate or overlapping entries research\/archives\/ and research\/archives\/renamed\.bin/);
});

// ---------------------------------------------------------------------------
// Own nested npm roots by exact directory (T3 t216-l, import-06 report F1):
// BLOOM's phase-a and engineering/ae-pilot are own, private nested roots.
const BLOOM_OWN_ROOTS = ["engineering/ae-pilot", "phase-a"];

test("own nested roots: a listed private nested root with UNLICENSED passes", t => {
  for (const dir of BLOOM_OWN_ROOTS) {
    const f = fixture(t);
    nestedRoot(f, dir, { licence: "UNLICENSED" });
    const result = licences.checkLicences(f.root);
    assert.deepEqual(result.nested.map(row => [row.path, row.licence]), [[dir + "/package.json", "UNLICENSED"], [dir + "/node_modules/synthetic-tool", "Apache-2.0"]], dir);
    assert.deepEqual(licences.combinedDependencies(f.root).nested.map(row => row.dir), [dir]);
    assert.match(licences.renderLicences(result), new RegExp("`" + dir.replace(/[/-]/g, "\\$&") + "`"));
  }
  // Both at once, next to the staged stub.
  const f = fixture(t);
  for (const dir of BLOOM_OWN_ROOTS) nestedRoot(f, dir, { licence: "UNLICENSED", name: "synthetic-" + dir.replace(/\//g, "-") });
  f.write("docs/oracles/staged/package.json", { name: "@synthetic/oracles", version: "0.1.0", private: true, license: "UNLICENSED" });
  assert.deepEqual(licences.checkLicences(f.root).nested.filter(row => row.path.endsWith("/package.json")).map(row => row.path),
    ["docs/oracles/staged/package.json", "engineering/ae-pilot/package.json", "phase-a/package.json"]);
});

test("own nested roots: an unlisted private nested root with UNLICENSED fails", t => {
  for (const dir of ["phase-b", "engineering/other-pilot", "docs/bark/engineering/openai__codex", "vendor-copy/phase-a"]) {
    const f = fixture(t);
    nestedRoot(f, dir, { licence: "UNLICENSED" });
    assert.throws(() => licences.checkLicences(f.root), ownRegex(dir + "/package.json manifest licence: UNLICENSED (not allow-listed)"), dir);
    assert.throws(() => licences.combinedDependencies(f.root), ownRegex(dir + "/package.json manifest licence: UNLICENSED"), dir);
  }
});

test("own nested roots: a listed nested root that is not private fails", t => {
  for (const dir of BLOOM_OWN_ROOTS) {
    for (const value of [ABSENT, false, "true"]) {
      const f = fixture(t);
      nestedRoot(f, dir, { licence: "UNLICENSED" });
      const manifest = { name: "synthetic-nested", version: "0.0.1", license: "UNLICENSED", devDependencies: { "synthetic-tool": "5.0.0" } };
      if (value !== ABSENT) manifest.private = value;
      f.write(dir + "/package.json", manifest);
      assert.throws(() => licences.checkLicences(f.root), ownRegex(dir + "/package.json manifest licence: UNLICENSED (not allow-listed)"), dir + " " + String(value));
    }
  }
});

test("own nested roots: a listed nested root with a missing licence field fails", t => {
  for (const dir of BLOOM_OWN_ROOTS) {
    const f = fixture(t);
    nestedRoot(f, dir, { licence: null });
    assert.throws(() => licences.checkLicences(f.root), ownRegex(dir + "/package.json manifest licence: missing (not allow-listed)"), dir);
    // Other unknown spellings are not the own marker either.
    for (const licence of ["unlicensed", "UNLICENSED ", "Unlicense"]) {
      const g = fixture(t);
      nestedRoot(g, dir, { licence });
      assert.throws(() => licences.checkLicences(g.root), ownRegex(dir + "/package.json manifest licence: "), dir + " " + licence);
    }
  }
});

test("own nested roots: the lock root must agree with a listed manifest's UNLICENSED", t => {
  const f = fixture(t);
  nestedRoot(f, "phase-a", { licence: "UNLICENSED" });
  f.write("phase-a/package.json", { name: "synthetic-nested", private: true, version: "0.0.1", license: "UNLICENSED", devDependencies: { "synthetic-tool": "5.0.0" } });
  const lock = { name: "synthetic-nested", version: "0.0.1", lockfileVersion: 3, requires: true, packages: {
    "": { name: "synthetic-nested", version: "0.0.1", license: "MIT", devDependencies: { "synthetic-tool": "5.0.0" } },
    "node_modules/synthetic-tool": { version: "5.0.0", resolved: "https://registry.npmjs.org/synthetic-tool/-/synthetic-tool-5.0.0.tgz", integrity, dev: true, license: "Apache-2.0" },
  } };
  f.write("phase-a/package-lock.json", lock);
  assert.throws(() => licences.checkLicences(f.root), /phase-a: manifest\/lock identity or licence mismatch/);
});

test("own nested roots: a path that only starts with a listed path fails", t => {
  for (const dir of ["phase-a-copy", "phase-a/x", "phase-a/node-tools/inner", "engineering/ae-pilot-old", "engineering/ae-pilot/sub", "engineering", "x/phase-a"]) {
    const f = fixture(t);
    nestedRoot(f, dir, { licence: "UNLICENSED" });
    assert.throws(() => licences.checkLicences(f.root), ownRegex(dir + "/package.json manifest licence: UNLICENSED (not allow-listed)"), dir);
  }
});

test("own nested roots: an outside package with UNLICENSED still fails, also inside a listed root", t => {
  for (const dir of BLOOM_OWN_ROOTS) {
    const f = fixture(t);
    nestedRoot(f, dir, { licence: "UNLICENSED", depLicence: "UNLICENSED" });
    assert.throws(() => licences.checkLicences(f.root), (error) => ownRegex(dir + "/node_modules/synthetic-tool lockfile licence: UNLICENSED").test(error.message)
      && !ownRegex(dir + "/package.json manifest licence").test(error.message), dir);
  }
  // A root workspace dependency saying UNLICENSED is outside too.
  const f = fixture(t);
  nestedRoot(f, "phase-a", { licence: "UNLICENSED" });
  f.write("node_modules/synthetic-view/package.json", { synthetic: true, name: "synthetic-view", version: "1.0.0", private: true, license: "UNLICENSED" });
  f.lock.packages["node_modules/synthetic-view"].license = "UNLICENSED";
  f.writeLock();
  assert.throws(() => licences.checkLicences(f.root), /node_modules\/synthetic-view: missing or disallowed licence/);
});

test("own nested roots: a listed directory that does not exist is ignored", t => {
  const f = fixture(t);
  for (const dir of licences.OWN_NESTED_ROOTS) assert.equal(existsSync(join(f.root, dir)), false, dir);
  const result = licences.checkLicences(f.root);
  assert.deepEqual(result.nested, []);
  assert.deepEqual(licences.combinedDependencies(f.root).nested, []);
  // An empty listed directory (no package.json) is not a nested root either.
  mkdirSync(join(f.root, "phase-a"), { recursive: true });
  text(f, "engineering/ae-pilot/README.md", "# Synthetic pilot notes\n");
  assert.deepEqual(licences.checkLicences(f.root).nested, []);
});
