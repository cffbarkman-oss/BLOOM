// Synthetic git repositories for scripts/affected.mjs: what a branch's changes select.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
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

function assertSubset(result) {
  for (const glob of result.testGlobs) assert.ok(ENTRIES.includes(glob), glob + " is not in the root test script");
  assert.deepEqual(result.testGlobs, ENTRIES.filter(entry => result.testGlobs.includes(entry)), "order of the full list");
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

test("only a plain test-runner command can be narrowed", () => {
  assert.deepEqual(testScriptEntries("node --test --test-reporter=tap a/*.js b.mjs"), ["a/*.js", "b.mjs"]);
  for (const script of ["node --test --test-reporter=tap a.js && rm -rf x", "node a.js", "node --test --test-reporter=tap", undefined]) {
    assert.throws(() => testScriptEntries(script));
  }
});

test("text rules: type-only imports, comments, dynamic workspace reads", () => {
  assert.equal(runtimeText("x.ts", 'import type { A } from "@bark/a";\nexport type { B } from "@bark/b";\n').includes("@bark"), false);
  assert.ok(runtimeText("x.ts", 'import { type A, a } from "@bark/a";\n').includes("@bark/a"));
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
