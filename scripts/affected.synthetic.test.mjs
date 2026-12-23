// Synthetic git repositories for scripts/affected.mjs: what a branch's changes select.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { workspaceDirectories } from "./counts.mjs";
import { references, runtimeText, selectAffected, testScriptEntries } from "./affected.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(REPO, "scripts", "affected.mjs");
const GIT = ["-c", "user.name=synthetic", "-c", "user.email=synthetic@example.invalid", "-c", "commit.gpgsign=false",
  "-c", "core.hooksPath=/dev/null", "-c", "init.defaultBranch=main"];
const ENTRIES = ["a", "b", "c", "d", "e"].map(name => "packages/" + name + "/dist/test/*.test.js")
  .concat(["scripts/reader.synthetic.test.mjs"]);

function git(root, ...args) {
  const run = spawnSync("git", [...GIT, "-C", root, ...args], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout.trim();
}

function write(root, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

function project(name, deps, source, testSource) {
  return {
    ["packages/" + name + "/package.json"]: JSON.stringify({ name: "@bark/" + name, dependencies: Object.fromEntries(deps.map(dep => ["@bark/" + dep, "0.1.0"])) }),
    ["packages/" + name + "/tsconfig.json"]: JSON.stringify({ references: deps.map(dep => ({ path: "../" + dep })) }),
    ["packages/" + name + "/src/index.ts"]: source,
    ["packages/" + name + "/test/" + name + ".test.ts"]: testSource,
  };
}

// a <- b <- c (runtime imports); d imports a for types only; e walks every package at run time;
// c's test reads one fixture of b's test folder; a root script test runs c's compiled code.
function synthetic() {
  const root = mkdtempSync(join(tmpdir(), "affected-"));
  git(tmpdir(), "init", "-q", root);
  write(root, {
    "package.json": JSON.stringify({ scripts: { test: "node scripts/with-tmpdir.mjs node --test --test-reporter=tap " + ENTRIES.join(" ") } }),
    "README.md": "synthetic\n",
    "scripts/reader.synthetic.test.mjs": 'import "../packages/c/dist/src/index.js";\n',
    ...project("a", [], "export const a = 1;\n", 'import { a } from "../src/index.js";\n'),
    ...project("b", ["a"], 'import { a } from "@bark/a";\nexport const b = a + 1;\n', 'import { b } from "@bark/b";\n'),
    "packages/b/test/fixture.ts": "export const fixture = 2;\n",
    ...project("c", ["b"], 'import { b } from "@bark/b";\nexport const c = b + 1;\n',
      'import { fixture } from "../../../b/dist/test/fixture.js";\n'),
    ...project("d", ["a"], 'import type { A } from "@bark/a";\n// see "@bark/b" for the runtime\nexport type D = A;\n', "export {};\n"),
    ...project("e", [], "export const e = 5;\n", 'import { readdirSync } from "node:fs";\nreaddirSync("packages");\n'),
  });
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "base");
  git(root, "branch", "base");
  return root;
}

function change(root, files, removed = []) {
  write(root, files);
  for (const path of removed) git(root, "rm", "-q", path);
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "change");
  return selectAffected({ root, base: "base" });
}

// ENTRIES is written in sorted order, so one comparison covers both a subset and the full list.
function assertSubset(result) {
  for (const glob of result.testGlobs) assert.ok(ENTRIES.includes(glob), glob + " is not in the root test script");
  assert.deepEqual(result.testGlobs, ENTRIES.filter(entry => result.testGlobs.includes(entry)), "sorted order");
}

function selected(result) {
  assertSubset(result);
  assert.equal(result.mode, "subset", result.reason);
  return result.workspaces.map(dir => dir.replace("packages/", ""));
}

function assertAll(result, reason) {
  assertSubset(result);
  assert.equal(result.mode, "all");
  assert.match(result.reason, reason);
  assert.deepEqual(result.testGlobs, ENTRIES);
}

test("a leaf change selects the leaf and what runs its code", t => {
  const root = synthetic();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const result = change(root, { "packages/c/src/index.ts": "export const c = 3;\n" });
  assert.deepEqual(selected(result), ["c", "e"]);
  assert.ok(result.testGlobs.includes("scripts/reader.synthetic.test.mjs"));
});

test("a core change selects every runtime dependent", t => {
  const root = synthetic();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  // d imports a only with import type, which the compiler erases.
  assert.deepEqual(selected(change(root, { "packages/a/src/index.ts": "export const a = 2;\n" })), ["a", "b", "c", "e"]);
});

test("one fixture file reaches only the tests that name it", t => {
  const root = synthetic();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.deepEqual(selected(change(root, { "packages/b/test/fixture.ts": "export const fixture = 3;\n" })), ["b", "c", "e"]);
  git(root, "branch", "-f", "base", "HEAD");
  assert.deepEqual(selected(change(root, { "packages/b/test/b.test.ts": 'import "@bark/b";\n' })), ["b", "e"]);
});

test("root files and unknown paths select everything", t => {
  const root = synthetic();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assertAll(change(root, { "README.md": "changed\n" }), /outside every workspace: README\.md/);
  git(root, "branch", "-f", "base", "HEAD");
  assertAll(change(root, { "misc/notes.txt": "x\n" }), /outside every workspace: misc\/notes\.txt/);
  git(root, "branch", "-f", "base", "HEAD");
  assertAll(change(root, { "scripts/reader.synthetic.test.mjs": "\n" }), /scripts\/reader/);
  // CI and docs paths, alone and beside a workspace change.
  for (const path of [".github/workflows/ci.yml", "docs/notes.md", "docs/oracles/readme.md"]) {
    for (const workspace of [{}, { "packages/c/src/index.ts": "export const c = 30;\n" }]) {
      restart(root);
      const result = change(root, { [path]: "x\n", ...workspace });
      assertAll(result, /outside every workspace/);
      assert.ok(result.reason.endsWith(path), result.reason);
    }
  }
});

test("a missing base, an empty diff or a bad graph selects everything", t => {
  const root = synthetic();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assertAll(selectAffected({ root, base: "no-such-branch" }), /base no-such-branch not found/);
  assertAll(selectAffected({ root, base: "base" }), /no changed paths/);
  assertAll(change(root, { "packages/c/tsconfig.json": JSON.stringify({ references: [{ path: "../gone" }] }) }), /not a project/);
});

test("deletions and renames count on both sides", t => {
  const root = synthetic();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.deepEqual(selected(change(root, {}, ["packages/a/src/index.ts"])), ["a", "b", "c", "e"]);
  git(root, "branch", "-f", "base", "HEAD");
  git(root, "mv", "packages/b/test/fixture.ts", "packages/d/test/fixture.ts");
  git(root, "commit", "-q", "-m", "move");
  assert.deepEqual(selected(selectAffected({ root, base: "base" })), ["b", "c", "d", "e"]);
});

// Moves the base branch to a commit holding `files`, so the next change is measured from there.
function setUp(root, files) {
  change(root, files);
  git(root, "branch", "-f", "base", "HEAD");
}

test("a parent path completed by a concatenation is global", t => {
  const root = synthetic();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  setUp(root, { "packages/d/test/d.test.ts": 'for (const module of ["b/dist/src/index.js"]) {\n' +
    '  await import(new URL("../../../" + module, import.meta.url).href);\n}\n' });
  // Even a change d's test cannot reach by name selects it.
  assert.deepEqual(selected(change(root, { "packages/c/src/index.ts": "export const c = 6;\n" })), ["c", "d", "e"]);
  assert.match(JSON.stringify(selectAffected({ root, base: "base", explain: true }).graph.globals), /d\.test\.ts: \\"\.\.\/\.\.\/\.\.\/\\" \+/);
});

test("a string starting with a sibling folder name reaches it", t => {
  const root = synthetic();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  setUp(root, { "packages/d/test/d.test.ts": 'import { join } from "node:path";\nimport { fileURLToPath } from "node:url";\n' +
    'const packages = fileURLToPath(new URL("../../../", import.meta.url));\nawait import(join(packages, "b/dist/src/index.js"));\n' });
  assert.deepEqual(selected(change(root, { "packages/b/src/index.ts": 'import { a } from "@bark/a";\nexport const b = a + 2;\n' })), ["b", "c", "d", "e"]);
  git(root, "branch", "-f", "base", "HEAD");
  assert.deepEqual(selected(change(root, { "packages/c/src/index.ts": "export const c = 7;\n" })), ["c", "e"]);
});

test("a test file relative path also resolves from its compiled copy", t => {
  const root = synthetic();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  // dist/test/fixture.js reads test/data.json; c imports that fixture.
  setUp(root, { "packages/b/test/fixture.ts": 'import { readFileSync } from "node:fs";\n' +
    'export const fixture = JSON.parse(readFileSync(new URL("../../test/data.json", import.meta.url), "utf8"));\n',
  "packages/b/test/data.json": "2\n" });
  assert.deepEqual(selected(change(root, { "packages/b/test/data.json": "3\n" })), ["b", "c", "e"]);
});

test("the members of a dependency cycle select each other", t => {
  const root = synthetic();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  // c <-> d at run time.
  setUp(root, { "packages/c/src/index.ts": 'import { b } from "@bark/b";\nimport "@bark/d";\nexport const c = b + 1;\n',
    "packages/d/src/index.ts": 'import { c } from "@bark/c";\nexport const d = c;\n' });
  assert.deepEqual(selected(change(root, { "packages/d/src/index.ts": 'import { c } from "@bark/c";\nexport const d = c + 1;\n' })), ["c", "d", "e"]);
  git(root, "branch", "-f", "base", "HEAD");
  assert.deepEqual(selected(change(root, { "packages/c/src/index.ts": 'import "@bark/b";\nimport "@bark/d";\nexport const c = 2;\n' })), ["c", "d", "e"]);
});

test("the json output and the human line", t => {
  const root = synthetic();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  change(root, { "packages/c/src/index.ts": "export const c = 4;\n" });
  const json = spawnSync(process.execPath, [SCRIPT, "--base", "base", "--json"], { cwd: root, encoding: "utf8" });
  assert.equal(json.status, 0, json.stderr);
  const parsed = JSON.parse(json.stdout);
  assert.deepEqual(Object.keys(parsed), ["mode", "reason", "workspaces", "testGlobs"]);
  assert.deepEqual(parsed.testGlobs, ["packages/c/dist/test/*.test.js", "packages/e/dist/test/*.test.js", "scripts/reader.synthetic.test.mjs"]);
  const line = spawnSync(process.execPath, [SCRIPT, "--base", "base"], { cwd: root, encoding: "utf8" });
  assert.match(line.stdout, /^affected: 2 workspaces, 3 test entries \(changed: packages\/c\): packages\/c packages\/e\n$/);
  const all = spawnSync(process.execPath, [SCRIPT, "--base", "missing"], { cwd: root, encoding: "utf8" });
  assert.match(all.stdout, /^affected: ALL \(base missing not found\)\n$/);
  assert.equal(spawnSync(process.execPath, [SCRIPT, "--base"], { cwd: root }).status, 2);
});

// A scratch repository that is removed when the test ends.
function scratch(t) {
  const root = synthetic();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

// Starts a scratch repository over from its base commit.
function restart(root) {
  git(root, "checkout", "-q", "-f", "-B", "main", "base");
}

test("a bad, repeated or valueless flag exits 2 and prints no answer", t => {
  const root = scratch(t);
  change(root, { "packages/c/src/index.ts": "export const c = 4;\n" });
  for (const args of [["--base"], ["--head"], ["--base", "--json"], ["--head", ""], ["--base", "base", "--base", "base"],
    ["--base=base"], ["--nope"], ["extra"], ["--json", "--json"], ["--explain", "--explain"],
    ["--base", "base", "--json", "--explain", "--json"], ["--head", "HEAD", "--head", "HEAD"]]) {
    const run = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: root, encoding: "utf8" });
    assert.equal(run.status, 2, JSON.stringify(args) + " " + run.stdout);
    assert.equal(run.stdout, "", JSON.stringify(args));
    assert.match(run.stderr, /^usage: /);
  }
});

test("a symlinked invocation still answers", t => {
  const root = scratch(t);
  const links = mkdtempSync(join(tmpdir(), "affected-link-"));
  t.after(() => rmSync(links, { recursive: true, force: true }));
  change(root, { "packages/c/src/index.ts": "export const c = 4;\n" });
  symlinkSync(SCRIPT, join(links, "affected.mjs"));
  const run = spawnSync(process.execPath, [join(links, "affected.mjs"), "--base", "base", "--json"], { cwd: root, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.notEqual(run.stdout, "", "a silent exit 0 reads as nothing to run");
  assert.equal(JSON.parse(run.stdout).mode, "subset");
});

test("uncommitted and untracked files select everything for the checked-out head", t => {
  const root = scratch(t);
  change(root, { "packages/c/src/index.ts": "export const c = 4;\n" });
  const head = git(root, "rev-parse", "HEAD");
  for (const [path, text] of [["README.md", "edited\n"], ["packages/a/src/new.ts", "export {};\n"]]) {
    write(root, { [path]: text });
    assertAll(selectAffected({ root, base: "base" }), /uncommitted or untracked/);
    assertAll(selectAffected({ root, base: "base", head: "@" }), /uncommitted or untracked/);
    // Naming the commit asks about that commit alone.
    assert.deepEqual(selected(selectAffected({ root, base: "base", head })), ["c", "e"]);
    git(root, "stash", "push", "-q", "-u");
    assert.deepEqual(selected(selectAffected({ root, base: "base" })), ["c", "e"]);
  }
});

test("ambiguous revisions, unknown heads and unrelated histories select everything", t => {
  const root = scratch(t);
  change(root, { "packages/c/src/index.ts": "export const c = 4;\n" });
  // Without a readable head there is no test list to report.
  const unknown = selectAffected({ root, base: "base", head: "no-such-head" });
  assert.deepEqual([unknown.mode, unknown.testGlobs], ["all", []]);
  assert.match(unknown.reason, /head no-such-head not found/);
  assertAll(selectAffected({ root, base: "-x" }), /base revision missing or invalid/);
  git(root, "tag", "base", "base");
  assertAll(selectAffected({ root, base: "base" }), /base base is ambiguous/);
  git(root, "tag", "-d", "base");
  git(root, "checkout", "-q", "--orphan", "lone");
  git(root, "commit", "-q", "-m", "unrelated");
  git(root, "checkout", "-q", "main");
  assertAll(selectAffected({ root, base: "lone" }), /no merge base/);
});

test("a criss-cross history with two merge bases selects everything", t => {
  const root = scratch(t);
  git(root, "checkout", "-q", "-b", "left", "base");
  change(root, { "packages/c/src/index.ts": "export const c = 8;\n" });
  const left = git(root, "rev-parse", "HEAD");
  git(root, "checkout", "-q", "-b", "right", "base");
  change(root, { "packages/d/src/index.ts": "export const d = 8;\n" });
  const right = git(root, "rev-parse", "HEAD");
  git(root, "merge", "-q", "--no-ff", "-m", "right takes left", left);
  git(root, "checkout", "-q", "left");
  git(root, "merge", "-q", "--no-ff", "-m", "left takes right", right);
  assertAll(selectAffected({ root, base: "right" }), /2 merge bases/);
});

test("a shallow clone selects everything", t => {
  const root = scratch(t);
  setUp(root, { "packages/d/src/index.ts": "export const d = 1;\n" });
  change(root, { "packages/c/src/index.ts": "export const c = 9;\n" });
  const clone = mkdtempSync(join(tmpdir(), "affected-shallow-"));
  t.after(() => rmSync(clone, { recursive: true, force: true }));
  git(tmpdir(), "clone", "-q", "--depth", "2", pathToFileURL(root).href, clone);
  git(clone, "branch", "base", "HEAD~1");
  assertAll(selectAffected({ root: clone, base: "base" }), /shallow repository/);
});

test("replace refs, diff settings and Git variables cannot hide a change", t => {
  const root = scratch(t);
  change(root, { "README.md": "changed\n", "packages/c/src/index.ts": "export const c = 4;\n" });
  const real = git(root, "rev-parse", "HEAD");
  git(root, "checkout", "-q", "-b", "decoy", "base");
  change(root, { "packages/c/src/index.ts": "export const c = 4;\n" });
  const decoy = git(root, "rev-parse", "HEAD");
  git(root, "checkout", "-q", "main");
  git(root, "replace", real, decoy);
  assertAll(selectAffected({ root, base: "base" }), /outside every workspace: README\.md/);

  // A root submodule, while Git is configured to ignore submodules.
  restart(root);
  write(root, { "packages/c/src/index.ts": "export const c = 5;\n" });
  mkdirSync(join(root, "vendor/sub"), { recursive: true });
  git(root, "add", "packages");
  git(root, "update-index", "--add", "--cacheinfo", "160000," + git(root, "rev-parse", "base") + ",vendor/sub");
  git(root, "commit", "-q", "-m", "submodule");
  git(root, "config", "diff.ignoreSubmodules", "all");
  assertAll(selectAffected({ root, base: "base" }), /outside every workspace: vendor\/sub/);

  // As inside another repository's Git hook, where root alone must pick the history.
  restart(root);
  change(root, { "packages/c/src/index.ts": "export const c = 6;\n" });
  const other = scratch(t);
  const env = { ...process.env, GIT_DIR: join(other, ".git"), GIT_WORK_TREE: other };
  const run = spawnSync(process.execPath, [SCRIPT, "--base", "base", "--json"], { cwd: root, encoding: "utf8", env });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(JSON.parse(run.stdout).mode, "subset", run.stdout);
});

test("a symlink among the scanned folders selects everything", t => {
  const root = scratch(t);
  symlinkSync("../../b/test/fixture.ts", join(root, "packages/d/test/link.ts"));
  setUp(root, {});
  // d reads b's fixture through the link, which no text in d names.
  assertAll(change(root, { "packages/b/test/fixture.ts": "export const fixture = 9;\n" }), /symlink or submodule.*link\.ts/);
});

test("a raw NUL byte in a source file does not hide its imports", t => {
  const root = scratch(t);
  setUp(root, { "packages/d/test/d.test.ts": 'export const separator = "\0";\nimport "@bark/c";\n' });
  assert.deepEqual(selected(change(root, { "packages/c/src/index.ts": "export const c = 10;\n" })), ["c", "d", "e"]);
});

test("a tsconfig inherited from another project is an edge", t => {
  const root = scratch(t);
  setUp(root, { "packages/b/tsconfig.shared.json": "{}",
    "packages/d/tsconfig.json": JSON.stringify({ extends: "../b/tsconfig.shared.json", references: [{ path: "../a" }] }) });
  assert.deepEqual(selected(change(root, { "packages/b/tsconfig.shared.json": '{ "compilerOptions": {} }' })), ["b", "c", "d", "e"]);
});

test("a renamed or untraceable package name selects everything", t => {
  const root = scratch(t);
  // c still imports @bark/b, which no project has any more.
  const renamed = JSON.stringify({ name: "@bark/z", dependencies: { "@bark/a": "0.1.0" } });
  assertAll(change(root, { "packages/b/package.json": renamed }), /packages\/b\/package\.json changed its name/);
  restart(root);
  setUp(root, { "packages/b/package.json": JSON.stringify({ name: "plain-b" }), "packages/c/src/index.ts": 'import "plain-b";\n' });
  assertAll(change(root, { "packages/b/src/index.ts": "export const b = 9;\n" }), /plain-b is not a traceable/);
});

test("a manifest or tsconfig that is unreadable or misshapen selects everything", t => {
  const root = scratch(t);
  const manifest = fields => JSON.stringify({ name: "@bark/d", ...fields });
  for (const [file, text, reason] of [
    ["package.json", "{bad", /not valid JSON/],
    ["package.json", "null", /not a JSON object/],
    ["package.json", "[]", /not a JSON object/],
    ["package.json", manifest({ dependencies: [] }), /dependencies is not a name-to-range object/],
    ["package.json", manifest({ devDependencies: { "@bark/a": 1 } }), /devDependencies is not/],
    ["package.json", "{}", /has no name/],
    ["package.json", JSON.stringify({ name: "@bark/a" }), /two projects named @bark\/a/],
    ["tsconfig.json", "{bad", /not valid JSON/],
    ["tsconfig.json", "5", /not a JSON object/],
    ["tsconfig.json", "[]", /not a JSON object/],
    ["tsconfig.json", '{ "references": {} }', /references is not a list/],
    ["tsconfig.json", '{ "references": [{}] }', /reference without a path/],
    ["tsconfig.json", '{ "references": [null] }', /reference without a path/],
    ["tsconfig.json", '{ "references": [{ "path": "../a/tsconfig.gone.json" }] }', /tsconfig\.gone\.json is missing/],
    ["tsconfig.json", '{ "extends": 42 }', /other than a relative path/],
    ["tsconfig.json", '{ "extends": null }', /other than a relative path/],
    ["tsconfig.json", '{ "extends": "@tsconfig/node22/tsconfig.json" }', /other than a relative path/],
    ["tsconfig.json", '{ "extends": "./gone.json" }', /config packages\/d\/gone\.json is missing/],
    ["tsconfig.json", '{ "extends": "../../tsconfig.gone" }', /config tsconfig\.gone\.json is missing/],
    ["tsconfig.json", '{ "extends": "./tsconfig.json" }', /extends itself/],
    ["tsconfig.json", '{ "compilerOptions": 5 }', /compilerOptions is not an object/],
    ["tsconfig.json", '{ "compilerOptions": [] }', /compilerOptions is not an object/],
    ["tsconfig.json", '{ "include": "src" }', /include is not a list of strings/],
    ["tsconfig.json", '{ "compilerOptions": { "strict": "false" } }', /compilerOptions: .*'strict'/],
    ["tsconfig.json", '{ "compilerOptions": { "paths": 42 } }', /compilerOptions: .*'paths'/],
    ["tsconfig.json", '{ "compilerOptions": { "module": "bogus" } }', /compilerOptions: .*'--module'/],
    ["tsconfig.json", '{ "compilerOptions": { "noSuchOption": true } }', /compilerOptions: .*noSuchOption/],
    ["tsconfig.json", '{ "compilerOptions": { "paths": { "x": 42 } } }', /paths is not a pattern-to-list object/],
    // Joined, "/" would name d itself and "/../a" its sibling a; both exist.
    ["tsconfig.json", '{ "references": [{ "path": "/" }] }', /absolute reference: \/$/],
    ["tsconfig.json", '{ "references": [{ "path": "/../../a" }] }', /absolute reference/],
    ["package.json", manifest({ dependencies: { "@bark/a": "not a range" } }), /unsupported range for @bark\/a/],
    ["package.json", manifest({ dependencies: { "@bark/a": "file:../a" } }), /unsupported range for @bark\/a/],
    ["package.json", manifest({ main: 5 }), /main is malformed/],
    ["package.json", manifest({ main: "../a/index.js" }), /main is malformed/],
    ["package.json", manifest({ exports: { ".": { default: 5 } } }), /exports is malformed/],
    ["package.json", manifest({ bin: ["x.js"] }), /bin is malformed/],
    ["package.json", manifest({ files: [1] }), /files is malformed/],
    ["package.json", manifest({ scripts: { build: 1 } }), /scripts is not a name-to-command object/],
    ["package.json", manifest({ version: 1 }), /version is not a string/],
    ["package.json", manifest({ dependencies: { "Not A Name": "1.0.0" } }), /has an invalid name/],
    ["package.json", manifest({ peerDependencies: { "@bark/a": " " } }), /has a blank range/],
    ["package.json", manifest({ optionalDependencies: { "left-pad": "" } }), /has a blank range/],
    ["package.json", manifest({ dependencies: { "@bark/absent": "0.1.0" } }), /@bark\/absent, which is not a project/],
  ]) {
    restart(root);
    assertAll(change(root, { ["packages/d/" + file]: text }), reason);
  }
  restart(root);
  assertAll(change(root, {}, ["packages/d/tsconfig.json"]), /config packages\/d\/tsconfig\.json is missing/);
  // A fault further along an inherited chain, or in a referenced config of another name.
  restart(root);
  assertAll(change(root, { "packages/d/tsconfig.json": '{ "extends": "./one" }', "packages/d/one.json": '{ "extends": "./gone" }' }),
    /config packages\/d\/gone\.json is missing/);
  restart(root);
  assertAll(change(root, { "packages/d/tsconfig.json": '{ "references": [{ "path": "../a/tsconfig.build.json" }] }',
    "packages/a/tsconfig.build.json": '{ "extends": 1 }' }), /tsconfig\.build\.json extends something other/);
  // Root manifests need the same shapes, and internal ranges must match named versions.
  const script = "node --test --test-reporter=tap " + ENTRIES.join(" ");
  const original = git(root, "rev-parse", "base");
  // setUp moves the base branch, so each case first puts it back again.
  const rewind = () => {
    git(root, "branch", "-f", "base", original);
    restart(root);
  };
  for (const [fields, reason] of [
    [{ dependencies: [] }, /root package\.json dependencies is not a name-to-range object/],
    [{ devDependencies: { "@bark/absent": "0.1.0" } }, /root package\.json depends on @bark\/absent/],
    [{ workspaces: "packages/*" }, /root package\.json workspaces is malformed/],
  ]) {
    rewind();
    setUp(root, { "package.json": JSON.stringify({ scripts: { test: script }, ...fields }) });
    assertAll(change(root, { "packages/c/src/index.ts": "export const c = 13;\n" }), reason);
  }
  rewind();
  assertAll(change(root, { "packages/a/package.json": JSON.stringify({ name: "@bark/a", version: "0.2.0" }) }),
    /unsupported range for @bark\/a: 0\.1\.0/);
  restart(root);
  const broken = change(root, { "package.json": "{bad" });
  assert.deepEqual([broken.mode, broken.testGlobs], ["all", []]);
  assert.match(broken.reason, /root package\.json is not valid JSON/);
});

test("a change that reaches no test entry selects everything, never an empty list", t => {
  const root = scratch(t);
  // f has no root test entry and nothing depends on it; e stops walking the packages.
  setUp(root, { "packages/e/test/e.test.ts": "export {};\n", ...project("f", [], "export const f = 1;\n", "export {};\n") });
  assertAll(change(root, { "packages/f/src/index.ts": "export const f = 2;\n" }), /reaches no test entry \(changed: packages\/f\)/);
});

test("a project nested in another cannot drop its own entry", t => {
  const root = scratch(t);
  const entries = [...ENTRIES, "packages/a/examples/dist/test/*.test.js"];
  setUp(root, { "package.json": JSON.stringify({ scripts: { test: "node --test --test-reporter=tap " + entries.join(" ") } }),
    "packages/a/examples/package.json": JSON.stringify({ name: "@bark/examples" }),
    "packages/a/examples/test/x.test.ts": 'import "@bark/b";\n' });
  const result = change(root, { "packages/b/src/index.ts": "export const b = 9;\n" });
  assert.equal(result.mode, "all");
  assert.match(result.reason, /packages\/a\/examples is nested/);
  assert.deepEqual(result.testGlobs, entries);
});

test("package and script cycles select every dependent deterministically", t => {
  const root = scratch(t);
  setUp(root, { "packages/a/src/index.ts": 'import "@bark/c";\nexport const a = 1;\n',
    "scripts/reader.synthetic.test.mjs": 'import "./one.mjs";\n',
    "scripts/one.mjs": 'import "./two.mjs";\n',
    "scripts/two.mjs": 'import "./one.mjs";\nimport "../packages/d/dist/src/index.js";\n' });
  const first = change(root, { "packages/b/src/index.ts": 'import { a } from "@bark/a";\nexport const b = a + 3;\n' });
  assert.deepEqual(selected(first), ["a", "b", "c", "e"]);
  assert.deepEqual(selectAffected({ root, base: "base" }), first);
  git(root, "branch", "-f", "base", "HEAD");
  // Only the script cycle reaches d, so it carries the root script test along.
  const scripts = change(root, { "packages/d/src/index.ts": "export const d = 3;\n" });
  assert.deepEqual(scripts.testGlobs, ["packages/d/dist/test/*.test.js", "packages/e/dist/test/*.test.js", "scripts/reader.synthetic.test.mjs"]);
});

test("only a plain test-runner command can be narrowed", () => {
  assert.deepEqual(testScriptEntries("node --test --test-reporter=tap a/*.js b.mjs"), ["a/*.js", "b.mjs"]);
  for (const script of ["node --test --test-reporter=tap a.js && rm -rf x", "node a.js", "node --test --test-reporter=tap", undefined,
    "node --test --test-reporter=tap a.js\nrm b"]) {
    assert.throws(() => testScriptEntries(script));
  }
});

test("text rules: type-only imports, comments, dynamic workspace reads", () => {
  assert.equal(runtimeText("x.ts", 'import type { A } from "@bark/a";\nexport type { B } from "@bark/b";\n').includes("@bark"), false);
  assert.ok(runtimeText("x.ts", 'import { type A, a } from "@bark/a";\n').includes("@bark/a"));
  for (const kept of ['import type from "@bark/a";\n', 'import type, { a } from "@bark/a";\n',
    'export type X = number\nexport * from "@bark/a"\n', 'export type Y = { a: 1 }\nimport { a } from "@bark/a"\n']) {
    assert.ok(runtimeText("x.ts", kept).includes("@bark/a"), kept);
  }
  for (const erased of ['import type A from "@bark/a";\n', 'import type * as A from "@bark/a";\n', 'import type{ A }from"@bark/a";\n',
    'import type {\n  A,\n} from "@bark/a";\n', 'export type * from "@bark/a";\n', 'export type * as A from "@bark/a";\n']) {
    assert.equal(runtimeText("x.ts", erased).includes("@bark"), false, erased);
  }
  assert.ok(runtimeText("x.mjs", 'const s = "// not a comment @bark/a";\n').includes("@bark/a"));
  const ctx = { projects: ["packages/a", "packages/ab"], scripts: [], isProject: { "packages/a": true, "packages/ab": true }, isScript: {},
    byName: { "@bark/a": "packages/a", "@bark/ab": "packages/ab" }, names: ["@bark/a", "@bark/ab"], testFiles: {}, stems: {} };
  for (const text of ['join(root, "packages", name)', "`packages/${name}`", '"@bark/" + name', 'spawnSync("git", ["log"])']) {
    assert.ok(references(text, ctx).global, text);
  }
  assert.deepEqual(references('"@bark/a"', ctx).targets, ["packages/a#src"]);
  assert.deepEqual(references('"../a" + suffix', ctx).targets, ["packages/a#src", "packages/a#test-files", "packages/ab#src", "packages/ab#test-files"]);
});

test("the real tree: same workspace list and full test list as the root scripts", () => {
  const result = selectAffected({ root: REPO, base: "HEAD", head: "HEAD" });
  assert.equal(result.mode, "all");
  assert.deepEqual(result.workspaces, workspaceDirectories(REPO));
  const head = spawnSync("git", ["-C", REPO, "show", "HEAD:package.json"], { encoding: "utf8" });
  assert.deepEqual(result.testGlobs, testScriptEntries(JSON.parse(head.stdout).scripts.test));
});

test("an inherited root config and a longer chain still narrow", t => {
  const root = scratch(t);
  setUp(root, { "tsconfig.base.json": "{}", "packages/b/tsconfig.shared.json": "{}",
    "packages/a/tsconfig.shared.json": '{ "extends": ["../../tsconfig.base", "../b/tsconfig.shared.json"] }',
    "packages/d/tsconfig.json": '{ "extends": "../a/tsconfig.shared.json", "references": [{ "path": "../a" }] }' });
  assert.deepEqual(selected(change(root, { "packages/c/src/index.ts": "export const c = 11;\n" })), ["c", "e"]);
  git(root, "branch", "-f", "base", "HEAD");
  // d reaches b only through the config that a's shared config extends.
  assert.ok(selected(change(root, { "packages/b/tsconfig.shared.json": '{ "compilerOptions": {} }' })).includes("d"));
});

test("an import of a binding named type$ is a runtime edge", t => {
  const root = scratch(t);
  for (const name of ["type$", "type\u00e9", "type_"]) {
    assert.ok(runtimeText("x.ts", "import " + name + ' from "@bark/c";\n').includes("@bark/c"), name);
  }
  setUp(root, { "packages/d/src/index.ts": 'import type$ from "@bark/c";\nexport const d = type$;\n' });
  assert.deepEqual(selected(change(root, { "packages/c/src/index.ts": "export default 3;\n" })), ["c", "d", "e"]);
});

test("a project folder that imports cannot spell selects everything", t => {
  const root = scratch(t);
  const entries = [...ENTRIES, "packages/test_lib/dist/test/*.test.js"];
  setUp(root, { "package.json": JSON.stringify({ scripts: { test: "node --test --test-reporter=tap " + entries.join(" ") } }),
    ...project("test_lib", [], "export const lib = 1;\n", "export {};\n"),
    "packages/test_lib/package.json": JSON.stringify({ name: "@bark/test-lib" }),
    "packages/d/test/d.test.ts": 'import "../../test_lib/src/index.mjs";\n' });
  const result = change(root, { "packages/test_lib/src/index.ts": "export const lib = 2;\n" });
  assert.deepEqual([result.mode, result.testGlobs], ["all", entries]);
  assert.match(result.reason, /packages\/test_lib is not traceable/);
});

test("index flags that hide edits select everything for the checked-out head", t => {
  const root = scratch(t);
  change(root, { "packages/c/src/index.ts": "export const c = 4;\n" });
  const head = git(root, "rev-parse", "HEAD");
  for (const flag of ["assume-unchanged", "skip-worktree"]) {
    git(root, "update-index", "--" + flag, "README.md");
    write(root, { "README.md": "hidden " + flag + "\n" });
    assert.equal(git(root, "status", "--porcelain"), "", "the edit is invisible to status");
    assertAll(selectAffected({ root, base: "base" }), /index flag can hide edits to README\.md/);
    // A subfolder as root still sees the whole index.
    assertAll(selectAffected({ root: join(root, "packages"), base: "base" }), /index flag/);
    assert.deepEqual(selected(selectAffected({ root, base: "base", head })), ["c", "e"]);
    git(root, "update-index", "--no-" + flag, "README.md");
    git(root, "checkout", "-q", "--", "README.md");
  }
});

test("a subset is sorted whatever the root script order, across both workspace roots", t => {
  const root = scratch(t);
  const entries = [...ENTRIES, "apps/web/dist/test/*.test.js"].reverse();
  setUp(root, { "package.json": JSON.stringify({ scripts: { test: "node --test --test-reporter=tap " + entries.join(" ") } }),
    "apps/web/package.json": JSON.stringify({ name: "@bark/web", dependencies: { "@bark/c": "0.1.0" } }),
    "apps/web/tsconfig.json": "{}",
    "apps/web/test/web.test.ts": 'import "@bark/c";\n' });
  const result = change(root, { "packages/c/src/index.ts": "export const c = 12;\n" });
  assert.equal(result.mode, "subset", result.reason);
  assert.deepEqual(result.workspaces, ["apps/web", "packages/c", "packages/e"]);
  assert.deepEqual(result.testGlobs, ["apps/web/dist/test/*.test.js", "packages/c/dist/test/*.test.js",
    "packages/e/dist/test/*.test.js", "scripts/reader.synthetic.test.mjs"]);
  // The full list is handed back as the root script writes it.
  git(root, "branch", "-f", "base", "HEAD");
  assert.deepEqual(change(root, { "README.md": "again\n" }).testGlobs, entries);
});

test("runner option values are never entries, and unknown shapes are refused", () => {
  assert.deepEqual(testScriptEntries("node --test --test-reporter=tap --test-name-pattern scripts/reader.synthetic.test.mjs a.js"), ["a.js"]);
  assert.deepEqual(testScriptEntries("node scripts/with-tmpdir.mjs node --test --test-reporter=tap --test-concurrency 4 --test-only a.js"), ["a.js"]);
  for (const script of ["node --test --test-reporter=tap --test-name-pattern", "node --test --test-reporter=tap --test-name-pattern --test-only a.js",
    "node --test --test-reporter=tap --test-reporter= a.js", "node --test --test-reporter=tap --import ./setup.mjs a.js", "node --test --test-reporter=tap --watch a.js",
    "node --test --test-reporter=tap a.js --test-only", 'node --test --test-reporter=tap --test-name-pattern "x b.mjs y" a.js', "node --test --test-reporter=tap a.js # b.js",
    "node --import ./setup.mjs --test --test-reporter=tap a.js", "npx node --test --test-reporter=tap a.js"]) {
    assert.throws(() => testScriptEntries(script), script);
  }
});

test("a relative import leaving and re-entering a project closes a cycle", t => {
  const root = scratch(t);
  // c names d, and d reaches c by a path that only normalising reveals.
  setUp(root, { "packages/c/src/index.mjs": "export const c = 1;\n", "packages/c/src/index.ts": 'import "@bark/d";\n',
    "packages/d/src/index.mjs": 'export { c } from "../.././c/src/index.mjs";\n' });
  const result = change(root, { "packages/c/src/index.mjs": "export const c = 2;\n" });
  assert.deepEqual(selected(result), ["c", "d", "e"]);
  assert.deepEqual(result.testGlobs, ["packages/c/dist/test/*.test.js", "packages/d/dist/test/*.test.js",
    "packages/e/dist/test/*.test.js", "scripts/reader.synthetic.test.mjs"]);
});

test("only spaces and tabs separate the words of the test script", () => {
  assert.deepEqual(testScriptEntries("node\t--test --test-reporter=tap\t a.js \t b.mjs"), ["a.js", "b.mjs"]);
  // A shell keeps these together as one word, so nothing may be read out of them.
  for (const space of ["\u00a0", "\u2003", "\u000b", "\f", "\ufeff"]) {
    assert.throws(() => testScriptEntries("node --test --test-reporter=tap a.js x" + space + "scripts/reader.synthetic.test.mjs"),
      /not one plain test-runner command/, JSON.stringify(space));
  }
});
