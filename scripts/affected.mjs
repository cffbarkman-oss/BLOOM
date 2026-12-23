#!/usr/bin/env node
/**
 * Affected-package selection for the unit-test gate, failing closed to ALL.
 *
 * Lists the paths a branch changed since its merge base with --base (default origin/main),
 * maps them to workspaces and selects every workspace and test entry that can reach a changed
 * workspace. The selection only ever narrows the root `test` script's own entry list, so it
 * never names a test file the full suite would not run. A subset is listed in sorted order; the
 * full list keeps the script's order. Not wired into CI or check-all yet.
 *
 * The answer is ALL (the full list) whenever narrowing would rest on a guess:
 * - the repository: a revision that is missing, unknown or ambiguous, a shallow clone, no merge
 *   base or more than one, a failed Git read, or (for head HEAD or @) uncommitted or untracked files
 *   and index flags that hide edits (assume-unchanged, skip-worktree);
 * - the change: nothing changed, a path outside every workspace directory (root files, scripts/,
 *   .github/, docs/ including docs/oracles/, shared fixtures, anything unclassified), a workspace
 *   whose package name changed, or a change that reaches no test entry at all;
 * - the tree: a symlink or submodule among the scanned folders, a manifest or tsconfig that is
 *   missing, cannot be read or has the wrong shape, a compiler option TypeScript rejects, an inherited
 *   or referenced config that does not resolve, an absolute reference, an unknown @bark/ dependency or
 *   an unsupported range for a known one, a manifest path that leaves its package, a project name outside @bark/, a project folder that
 *   imports cannot spell, a project nested in another, or a root test script with an entry or
 *   runner option it cannot classify.
 *
 * Usage: node scripts/affected.mjs [--base <rev>] [--head <rev>] [--json] [--explain]
 * Exit status 0 for every answer, ALL included; 2 for an unknown, repeated or valueless flag.
 *
 * The selection is computed from Git objects alone, and head defaults to HEAD. Uncommitted edits are
 * never analysed, so with the default head they force ALL; name the commit with --head <sha> to
 * select for that commit alone. --explain writes the node graph to standard error.
 *
 * See docs/affected.md for the dependency rules and their limits.
 */

import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { posix } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const GIT_BUFFER = 1 << 30;
// Text that can drive a test: code, manifests, JSON fixtures and shell or Python helpers.
const SCANNED = /\.(?:[cm]?[jt]s|[jt]sx|json|py|sh)$/;
const DIST_TEST = /^(.+)\/dist\/test\/\*\.test\.js$/;
const SRC = "#src";
const TESTS = "#test";
const TEST_BYTES = "#test-files";
const CODE_EXT = /\.(?:[cm]?[jt]s|[jt]sx)$/;
// The only package names references() can follow from an import.
const TRACEABLE = /^@bark\/[a-z0-9][a-z0-9-]*$/;
// The only folder names references() can follow from a path.
const TRACEABLE_FOLDER = /^[a-z0-9][a-z0-9-]*$/;
const DEPENDENCY_NAME = /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/;
// Test runner options the root script may use. Any other option could change what the words mean.
const VALUE_OPTIONS = ["--test-reporter", "--test-reporter-destination", "--test-concurrency",
  "--test-name-pattern", "--test-skip-pattern", "--test-timeout"];
const BARE_OPTIONS = ["--test-only", "--test-force-exit"];
// Inherited variables can point Git at another repository, index or history; these are dropped.
const REDIRECTS = ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_GRAFT_FILE", "GIT_SHALLOW_FILE"];

class AllError extends Error {}
const fail = reason => { throw new AllError(reason); };

// Replace refs are ignored, so the commit under test is the one really written.
function spawnGit(root, args, input) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !REDIRECTS.includes(name)));
  return spawnSync("git", ["--no-replace-objects", "--no-optional-locks", "-C", root, ...args], { input, env, maxBuffer: GIT_BUFFER });
}

function git(root, args, input) {
  const run = spawnGit(root, args, input);
  if (run.error || run.status !== 0) return undefined;
  return run.stdout;
}

function commitOf(root, rev, label) {
  if (typeof rev !== "string" || rev === "" || rev.startsWith("-")) fail(label + " revision missing or invalid");
  const run = spawnGit(root, ["-c", "core.warnAmbiguousRefs=true", "rev-parse", "--verify", "--end-of-options", rev + "^{commit}"]);
  const sha = run.status === 0 ? run.stdout.toString("utf8").trim() : "";
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha)) fail(label + " " + rev + " not found");
  // A name that is both a branch and a tag (or remote) resolves, with only a warning.
  const warning = run.stderr.toString("utf8").trim();
  if (warning) fail(label + " " + rev + " is ambiguous or Git warned: " + warning.split("\n")[0]);
  return sha;
}

/** Tracked files of `rev` under `paths`: `blobs` is path -> object id, `links` the symlinks and submodules. */
function treeBlobs(root, rev, paths) {
  const out = git(root, ["ls-tree", "-r", "-z", "--full-tree", rev, "--", ...paths]);
  if (out === undefined) fail("tree read failed for " + rev);
  const blobs = Object.create(null);
  const links = [];
  for (const line of out.toString("utf8").split("\0")) {
    if (!line) continue;
    const tab = line.indexOf("\t");
    const [mode, type, oid] = line.slice(0, tab).split(" ");
    if (type === "blob" && mode !== "120000") blobs[line.slice(tab + 1)] = oid;
    else links.push(line.slice(tab + 1));
  }
  return { blobs, links };
}

/** Contents of many blobs with one `git cat-file --batch`. */
function blobTexts(root, oids) {
  const seen = Object.create(null);
  const unique = oids.filter(oid => !seen[oid] && (seen[oid] = true));
  const texts = Object.create(null);
  if (!unique.length) return texts;
  const out = git(root, ["cat-file", "--batch", "--buffer"], unique.join("\n") + "\n");
  if (out === undefined) fail("blob read failed");
  let at = 0;
  for (const oid of unique) {
    const end = out.indexOf(10, at);
    const header = out.subarray(at, end).toString("utf8").split(" ");
    if (header[0] !== oid || header[1] !== "blob") fail("blob read failed for " + oid);
    const size = Number(header[2]);
    const body = out.subarray(end + 1, end + 1 + size);
    // Only code, JSON and helper scripts are read here, and a NUL byte must not hide imports.
    texts[oid] = body.toString("utf8");
    at = end + 1 + size + 1;
  }
  return texts;
}

/** The root test script's file entries, or ALL when its shape is not one plain test-runner command with a file list. */
export function testScriptEntries(script) {
  // Quotes, escapes and comments would all need a shell to split the words. A shell splits them only
  // at spaces and tabs, so other white space would make this split disagree with it.
  if (typeof script !== "string" || /[;&|<>`$()"'\\#]|[^\S \t]/.test(script)) fail("root test script is not one plain test-runner command");
  const words = script.trim().split(/[ \t]+/);
  const start = words.indexOf("--test");
  if (start < 0 || words.lastIndexOf("--test") !== start) fail("root test script does not start the test runner exactly once");
  if (!/^node(?: scripts\/[\w./-]+\.mjs node)?$/.test(words.slice(0, start).join(" "))) {
    fail("root test script does not run node, directly or through one script wrapper");
  }
  const files = [];
  for (let at = start + 1; at < words.length; at += 1) {
    const word = words[at];
    if (!word.startsWith("-")) {
      files.push(word);
      continue;
    }
    // Node hands words after the first file to the tests instead of reading them as options.
    if (files.length) fail("root test script has an option after its test files: " + word);
    if (BARE_OPTIONS.includes(word)) continue;
    const equals = word.indexOf("=");
    if (!VALUE_OPTIONS.includes(equals < 0 ? word : word.slice(0, equals))) fail("unsupported test runner option " + word);
    const value = equals < 0 ? words[++at] : word.slice(equals + 1);
    if (!value || (equals < 0 && value.startsWith("-"))) fail("test runner option " + word + " has no value");
  }
  if (!files.length) fail("root test script lists no test files");
  return files;
}

function jsonOf(text, label) {
  try {
    return JSON.parse(text);
  } catch {
    return fail(label + " is not valid JSON");
  }
}

const isObject = value => typeof value === "object" && value !== null && !Array.isArray(value);

function objectOf(text, label) {
  const value = jsonOf(text, label);
  if (!isObject(value)) fail(label + " is not a JSON object");
  return value;
}

// The manifest fields that name files, with the shapes each may take at the top level.
const PATH_FIELDS = {
  main: ["string"], module: ["string"], types: ["string"], typings: ["string"], browser: ["string", "object"],
  bin: ["string", "object"], man: ["string", "array"], exports: ["string", "array", "object"], imports: ["object"],
  files: ["array"], directories: ["object"], typesVersions: ["object"], workspaces: ["array"],
};

const shapeOf = value => value === null ? "null" : Array.isArray(value) ? "array" : typeof value;

// Strings in a path field must be paths that stay inside the package.
function localPaths(value) {
  if (typeof value === "string") return value !== "" && !value.startsWith("/") && !value.split("/").includes("..");
  if (value === null || value === false) return true;
  return typeof value === "object" && Object.values(value).every(localPaths);
}

/** Root and project manifests alike: dependency maps, internal ranges and the fields that name files. */
function checkManifest(manifest, label, byName, versions) {
  for (const field of ["dependencies", "peerDependencies", "optionalDependencies", "devDependencies"]) {
    const map = manifest[field];
    if (map !== undefined && !(isObject(map) && Object.values(map).every(range => typeof range === "string"))) {
      fail(label + " " + field + " is not a name-to-range object");
    }
    for (const [name, range] of Object.entries(map ?? {})) {
      if (!DEPENDENCY_NAME.test(name)) fail(label + " " + field + " has an invalid name: " + name);
      if (!range.trim()) fail(label + " " + field + " has a blank range for " + name);
      if (!name.startsWith("@bark/")) continue;
      if (!byName[name]) fail(label + " depends on " + name + ", which is not a project");
      // Any other range could install something else than the workspace.
      if (range !== "*" && !(/^\d+\.\d+\.\d+$/.test(range) && (versions[name] ?? range) === range)) {
        fail(label + " " + field + " has an unsupported range for " + name + ": " + range);
      }
    }
  }
  for (const [field, shapes] of Object.entries(PATH_FIELDS)) {
    const value = manifest[field];
    if (value !== undefined && !(shapes.includes(shapeOf(value)) && localPaths(value))) {
      fail(label + " " + field + " is malformed or names a path outside its package");
    }
  }
  const { scripts, version } = manifest;
  if (scripts !== undefined && !(isObject(scripts) && Object.values(scripts).every(command => typeof command === "string"))) {
    fail(label + " scripts is not a name-to-command object");
  }
  if (version !== undefined && typeof version !== "string") fail(label + " version is not a string");
}

/** Option values as the installed compiler reads them, which would refuse to build with a bad one. */
function checkCompilerOptions(value, path) {
  if (value === undefined) return;
  if (!isObject(value)) fail(path + " compilerOptions is not an object");
  const { errors } = ts.convertCompilerOptionsFromJson(value, posix.dirname(path), posix.basename(path));
  if (errors.length) fail(path + " compilerOptions: " + ts.flattenDiagnosticMessageText(errors[0].messageText, " "));
  // The converter only checks that paths is an object, so each substitution list is checked here.
  const substitutions = Object.values(value.paths ?? {});
  if (!substitutions.every(list => Array.isArray(list) && list.every(item => typeof item === "string"))) {
    fail(path + " compilerOptions paths is not a pattern-to-list object");
  }
}

/**
 * The nodes a path into project `dir` reaches, given the text after the directory name. Code
 * outside test/ is one node, "<dir>#src". Each file under test/ is its own node, so a reference
 * to one fixture does not pull in every test of that project. A path that stops at the project
 * or names test/ as a whole reaches "<dir>#src" and the bytes of every test/ file
 * ("<dir>#test-files", changed whenever any of them changes); a file that also imports modules
 * by computed path reaches all of test/ with what it imports ("<dir>#test") instead.
 */
function projectTargets(dir, rest, ctx, computedImport) {
  if (/^\/(?:dist\/)?src\//.test(rest) || /^\/(?!dist(?:[^\w.-]|$)|test(?:[^\w.-]|$))[\w.-]/.test(rest)) return [dir + SRC];
  const file = /^\/(?:dist\/)?test\/([\w./-]*[\w-])/.exec(rest);
  if (file) {
    const path = dir + "/test/" + file[1];
    const hits = ctx.testFiles[path] ? [path] : ctx.stems[path.replace(CODE_EXT, "")];
    if (hits) return hits;
  }
  return [dir + SRC, dir + (computedImport ? TESTS : TEST_BYTES)];
}

// A bare "packages" or "apps" literal, a templated workspace path, an unnamed @bark/ import, a
// templated parent path, a parent path that a concatenation completes ("../../" + name), or
// running git, npm or npx.
const DYNAMIC = /["'`](?:packages|apps)["'`]|\b(?:packages|apps)\/(?:["'`]|\$\{|\*)|@bark\/(?![a-z0-9])|\.\.\/\$\{|["'`](?:\.\.\/)+["'`]\s*\+|["'`](?:git|npm|npx)["'`]/;

/** import() or require() of anything but a literal path (alone or in new URL(..., import.meta.url)). */
function hasComputedImport(text) {
  return (text.includes("import(") || text.includes("require(")) &&
    /\b(?:import|require)\(\s*(?!["'`][^"'`$]*["'`]\s*[,)]|new URL\(\s*["'`][^"'`$]*["'`]\s*,\s*import\.meta\.url\s*\)(?:\.href)?\s*[,)])/.test(text);
}

/**
 * What one file's text can reach: project and script nodes, and whether it reads the workspace set
 * dynamically (global). Over-matching only widens the selection; it never narrows it.
 */
export function references(text, ctx) {
  // A file that walks or names workspaces at run time (DYNAMIC) is global.
  const dynamic = DYNAMIC.exec(text);
  const computedImport = hasComputedImport(text);
  const targets = [];
  // A name is cut short when a template or concatenation follows it, or when no project has it:
  // then it reaches every project whose name starts with it.
  const cut = (next, exists) => !exists || /^(?:\$\{|["'`]\s*\+)/.test(next);
  // A module specifier starts a string, or follows node_modules/ in a path.
  if (text.includes("@bark/")) for (const match of text.matchAll(/["'`/]@bark\/([a-z0-9][a-z0-9-]*)(?=(.{0,3}))/gs)) {
    const name = "@bark/" + match[1];
    for (const other of cut(match[2], ctx.byName[name]) ? ctx.names.filter(item => item.startsWith(name)) : [name]) {
      targets.push(ctx.byName[other] + SRC);
    }
  }
  // `exact` lists the projects with this name; `prefixed` those whose name starts with it. A path
  // that goes on with "/" names the project; one that goes on with "." or "_" names a file.
  const reach = (exact, prefixed, rest, next) => {
    if (rest === "") {
      for (const dir of cut(next, exact.length > 0) ? prefixed : exact) targets.push(...projectTargets(dir, "", ctx, computedImport));
    } else if (rest.startsWith("/")) for (const dir of exact) targets.push(...projectTargets(dir, rest, ctx, computedImport));
  };
  if (text.includes("packages/") || text.includes("apps/")) for (const match of text.matchAll(/\b(packages|apps)\/([a-z0-9][a-z0-9-]*)(?=([\w./-]*)(.{0,3}))/gs)) {
    const dir = match[1] + "/" + match[2];
    reach(ctx.isProject[dir] ? [dir] : [], ctx.projects.filter(item => item.startsWith(dir)), match[3], match[4]);
  }
  if (text.includes("../")) for (const match of text.matchAll(/\.\.\/([a-z0-9][a-z0-9-]*)(?=([\w./-]*)(.{0,3}))/gs)) {
    reach(ctx.projects.filter(dir => posix.basename(dir) === match[1]),
      ctx.projects.filter(dir => posix.basename(dir).startsWith(match[1])), match[2], match[3]);
  }
  // A string that starts with a project's folder name and goes on into it
  // ("frontier-solana/dist/src/x.js"), as joined onto a parent path at run time.
  if (text.includes("/")) for (const match of text.matchAll(/["'`]([a-z0-9][a-z0-9-]*)(?=(\/[\w./-]*)(.{0,3}))/gs)) {
    const exact = ctx.projects.filter(dir => posix.basename(dir) === match[1]);
    if (exact.length) reach(exact, [], match[2], match[3]);
  }
  if (text.includes("scripts/")) for (const match of text.matchAll(/(?<![\w.-])scripts\/([\w./-]*)/g)) {
    const path = ("scripts/" + match[1]).replace(/\.+$/, "");
    // An exact file, or every script under a directory or name prefix.
    targets.push(...(ctx.isScript[path] ? [path] : ctx.scripts.filter(item => item.startsWith(path))));
  }
  return { targets, global: dynamic ? dynamic[0] : false };
}

/**
 * Relative module and file paths, resolved against the file's own folder. They may point anywhere,
 * so "../.././c" is followed as far as its normal form. A project file's paths resolve from the
 * source file and from its compiled copy.
 */
function relativeTargets(path, text, ctx, owner) {
  const reached = [];
  const computedImport = hasComputedImport(text);
  for (const match of text.matchAll(/["'`](\.\.?\/[^"'`\s]*)["'`]/g)) {
    const target = posix.normalize(posix.join(posix.dirname(path), match[1])).replace(/\/$/, "");
    const dir = ctx.ownerOf(target + "/");
    if (owner !== undefined) {
      // Compiled code runs from <dir>/dist/<same path>, one level deeper, so a code file's path is
      // resolved from there too ("../../test/x.json" in test/a.ts reads test/x.json).
      // A path that stays inside dist/ names compiled output: read it as the source path.
      const built = CODE_EXT.test(path) && posix.normalize(posix.join(posix.dirname(owner + "/dist" + path.slice(owner.length)), match[1]))
        .replace(/\/$/, "").replace(owner + "/dist/", owner + "/");
      for (const at of built ? [target, built] : [target]) {
        const other = ctx.ownerOf(at + "/");
        if (other !== undefined) reached.push(...projectTargets(other, at.slice(other.length), ctx, computedImport));
        else if (ctx.isScript[at]) reached.push(at);
      }
    } else if (ctx.isScript[target]) reached.push(target);
    else if (dir) reached.push(...projectTargets(dir, target.slice(dir.length), ctx, computedImport));
    // Any other folder beside or above a script is read as a whole: every script under it.
    else if (!/\.\w+$/.test(target)) reached.push(...ctx.scripts.filter(item => target === "." || item.startsWith(target + "/")));
  }
  return reached;
}

/**
 * TypeScript text without its whole-statement type-only imports and re-exports. With the repo's
 * verbatimModuleSyntax these are the only imports the compiler erases, so they cannot change
 * what a test runs; every other import, `import { type X }` included, is kept in the output.
 */
export function runtimeText(path, text) {
  if (!/\.(?:[cm]?[jt]s|[jt]sx)$/.test(path)) return text;
  // Comments that start a line are prose. A trailing comment after code is kept: telling it
  // apart from "//" inside a string needs a parser, and keeping it can only widen the selection.
  let code = text.includes("/*") ? text.replace(/^[ \t]*\/\*[\s\S]*?\*\//gm, "") : text;
  if (code.includes("//")) code = code.replace(/^[ \t]*\/\/.*$/gm, "");
  if (!/\.(?:[cm]?ts|tsx)$/.test(path) || !code.includes("type")) return code;
  // Only the exact clause shapes: `import type from "x"` imports a binding named type at run time, and
  // `export type X = ...` without a semicolon must not swallow the re-export on the next line.
  // The keyword must end there: `type$` is a binding name, which `\b` would read as the keyword.
  return code.replace(/(^|[;\n])[ \t]*(?:import[ \t]+type(?![$\u200C\u200D\\\p{ID_Continue}])\s*(?:\{[^{}]*\}|\*\s*as\s+[\w$]+|[\w$]+)|export[ \t]+type(?![$\u200C\u200D\\\p{ID_Continue}])\s*(?:\{[^{}]*\}|\*(?:\s*as\s+[\w$]+)?))\s*from[ \t]*(["'])[^"'`\n]*\2/gu, "$1");
}

/** Select the affected workspaces and test entries. Never throws: any doubt is mode "all". */
export function selectAffected({ root = process.cwd(), base = "origin/main", head = "HEAD", explain = false } = {}) {
  let full = [];
  let workspaces = [];
  try {
    const headSha = commitOf(root, head, "head");
    const { blobs, links } = treeBlobs(root, headSha, ["package.json", "packages", "apps", "scripts", "docs/oracles"]);
    if (!blobs["package.json"]) fail("root package.json missing at head");
    const rootText = blobTexts(root, [blobs["package.json"]])[blobs["package.json"]];
    full = testScriptEntries(objectOf(rootText, "root package.json").scripts?.test);
    // Same rule as scripts/counts.mjs workspaceDirectories: packages/* and apps/* with a package.json.
    const manifests = Object.keys(blobs).filter(path => path.endsWith("/package.json")).map(path => posix.dirname(path));
    workspaces = ["packages", "apps"].flatMap(base => manifests.filter(dir => posix.dirname(dir) === base).sort());
    // A symlink's target can change without the link changing, which no edge here would follow.
    if (links.length) fail("symlink or submodule among the scanned folders: " + links[0]);
    const baseSha = commitOf(root, base, "base");
    if (git(root, ["rev-parse", "--is-shallow-repository"])?.toString("utf8").trim() !== "false") {
      fail("shallow repository: the merge base cannot be trusted");
    }
    const mergeBases = git(root, ["merge-base", "--all", baseSha, headSha])?.toString("utf8").split("\n").filter(Boolean);
    if (!mergeBases?.length) fail("no merge base between " + base + " and " + head);
    if (mergeBases.length > 1) fail(mergeBases.length + " merge bases between " + base + " and " + head);
    const [mergeBase] = mergeBases;
    // Tests run on the working tree, so selecting for it needs that tree to be clean.
    if (head === "HEAD" || head === "@") {
      const status = git(root, ["status", "--porcelain", "-z", "--untracked-files=normal", "--ignore-submodules=none"]);
      if (status === undefined) fail("work tree status failed");
      if (status.length) fail("uncommitted or untracked files (commit them, or pass --head <sha> for a commit alone)");
      // Status trusts assume-unchanged and skip-worktree entries; only a plain "H" entry is compared.
      const index = git(root, ["ls-files", "-v", "-z", "--", ":/"]);
      if (index === undefined) fail("index read failed");
      const hidden = index.toString("utf8").split("\0").find(line => line && !line.startsWith("H "));
      if (hidden) fail("an index flag can hide edits to " + hidden.slice(2) + " (pass --head <sha> for a commit alone)");
    }
    // Plumbing, so no diff setting can hide or rewrite a path.
    const diff = git(root, ["diff-tree", "-r", "--name-only", "--no-renames", "--ignore-submodules=none", "-z", mergeBase, headSha, "--"]);
    if (diff === undefined) fail("git diff failed");
    const changedPaths = diff.toString("utf8").split("\0").filter(Boolean);
    if (!changedPaths.length) fail("no changed paths");

    // Projects: workspaces plus any other folder whose dist tests the root test script runs.
    const projects = [...workspaces];
    const scriptTests = [];
    for (const entry of full) {
      const dist = DIST_TEST.exec(entry);
      if (dist) {
        if (!blobs[dist[1] + "/package.json"]) fail("test entry " + entry + " has no package.json at head");
        if (!projects.includes(dist[1])) projects.push(dist[1]);
      } else if (entry.startsWith("scripts/") && blobs[entry] && !entry.includes("*")) scriptTests.push(entry);
      else fail("cannot classify test entry " + entry);
    }
    for (const dir of projects) {
      if (!dir.split("/").every(part => TRACEABLE_FOLDER.test(part))) fail("project folder " + dir + " is not traceable in imports");
    }
    const scripts = Object.keys(blobs).filter(path => path.startsWith("scripts/")).sort();
    const isProject = Object.create(null);
    const isScript = Object.create(null);
    for (const dir of projects) isProject[dir] = true;
    for (const path of scripts) isScript[path] = true;
    // The project a path lies in: a project folder is two or three segments deep.
    const ownerOf = path => {
      const parts = path.split("/");
      for (let depth = 2; depth < parts.length && depth <= 3; depth += 1) {
        const dir = parts.slice(0, depth).join("/");
        if (isProject[dir]) return dir;
      }
      return undefined;
    };
    // Each file has one owner; nested or very deep projects would be skipped.
    for (const dir of projects) {
      if (ownerOf(dir + "/package.json") !== dir) fail("project " + dir + " is nested in another or too deep to scan");
    }
    // Every file under a project's test/ folder, and the same paths without a code extension.
    const testFiles = Object.create(null);
    const stems = Object.create(null);
    const testsOf = Object.create(null);
    for (const path of Object.keys(blobs)) {
      const owner = ownerOf(path);
      if (!owner || !path.startsWith(owner + "/test/")) continue;
      testFiles[path] = true;
      (stems[path.replace(CODE_EXT, "")] ??= []).push(path);
      (testsOf[owner] ??= []).push(path);
    }

    const changed = [];
    const changedNodes = [];
    for (const path of changedPaths) {
      const owner = workspaces.find(dir => path.startsWith(dir + "/"));
      if (!owner) fail("changed path outside every workspace: " + path);
      if (!changed.includes(owner)) changed.push(owner);
      // A deleted or renamed-away test file no longer has a node: the whole test folder stands in.
      const inTests = path.startsWith(owner + "/test/");
      for (const node of !inTests ? [owner + SRC] : [testFiles[path] ? path : owner + TESTS, owner + TEST_BYTES]) {
        if (!changedNodes.includes(node)) changedNodes.push(node);
      }
    }

    const files = Object.keys(blobs).filter(path => SCANNED.test(path) && (isScript[path] || ownerOf(path)));
    const texts = blobTexts(root, files.map(path => blobs[path]));
    const textOf = path => texts[blobs[path]] ?? "";
    const byName = Object.create(null);
    const versions = Object.create(null);
    for (const dir of projects) {
      const { name, version } = objectOf(textOf(dir + "/package.json"), dir + "/package.json");
      if (typeof name !== "string" || !name) fail(dir + "/package.json has no name");
      if (!TRACEABLE.test(name)) fail(dir + "/package.json name " + name + " is not a traceable @bark/ name");
      if (byName[name]) fail("two projects named " + name);
      byName[name] = dir;
      versions[name] = version;
    }
    checkManifest(objectOf(rootText, "root package.json"), "root package.json", byName, versions);
    // Dependents import a project by name, so renaming it would silently lose them.
    for (const dir of changed) {
      const path = dir + "/package.json";
      if (!changedPaths.includes(path)) continue;
      const before = treeBlobs(root, mergeBase, [path]).blobs[path];
      if (before && byName[objectOf(blobTexts(root, [before])[before], path + " at the merge base").name] !== dir) {
        fail(path + " changed its name, and imports of the old name are untraceable");
      }
    }
    const ctx = { projects, scripts, isProject, isScript, byName, names: Object.keys(byName), testFiles, stems, ownerOf };

    // deps[node] lists what a node reaches. Nodes: "<dir>" runs a project's dist tests;
    // "<dir>#src" is the project outside test/; "<dir>#test" is all of test/; each test file
    // and each script is a node of its own. A global node reaches every workspace.
    const deps = Object.create(null);
    const why = Object.create(null);
    const projectOf = target => ownerOf(target.replace(/#.*$/, "") + "/");
    const addEdges = (node, paths, extra, owner) => {
      const reach = [...extra];
      for (const path of paths) {
        const found = references(runtimeText(path, textOf(path)), ctx);
        if (found.global && !why[node]) why[node] = path + ": " + found.global;
        // Code outside test/ that names its own project's files by repository path is prose
        // (docs, scenario text); its relative imports and reads still count.
        reach.push(...found.targets.filter(target => !(node.endsWith(SRC) && projectOf(target) === owner)),
          ...relativeTargets(path, textOf(path), ctx, owner));
      }
      deps[node] = reach.filter(target => target !== node);
    };
    // Checks a config and everything it names, and returns the configs it inherits from. An
    // inherited one may sit outside the scanned folders, as the root tsconfig.base.json does.
    const configs = Object.create(null);
    const findBlob = path => {
      if (blobs[path]) return blobs[path];
      const read = treeBlobs(root, headSha, [path]);
      if (read.links.length) fail("symlink or submodule among the configs: " + read.links[0]);
      return read.blobs[path];
    };
    const checkConfig = (path, heirs) => {
      if (configs[path]) return configs[path];
      const oid = findBlob(path);
      if (!oid) fail("config " + path + " is missing");
      const config = objectOf(texts[oid] ?? blobTexts(root, [oid])[oid], path);
      checkCompilerOptions(config.compilerOptions, path);
      for (const field of ["include", "exclude", "files"]) {
        const list = config[field];
        if (list !== undefined && !(Array.isArray(list) && list.every(item => typeof item === "string"))) {
          fail(path + " " + field + " is not a list of strings");
        }
      }
      const inherited = [];
      for (const name of config.extends === undefined ? [] : [config.extends].flat()) {
        if (typeof name !== "string" || !/^\.\.?\//.test(name)) fail(path + " extends something other than a relative path");
        let target = posix.join(posix.dirname(path), name);
        if (!target.endsWith(".json") && !findBlob(target)) target += ".json";
        const chain = [...heirs, path];
        if (chain.includes(target)) fail(path + " extends itself through " + target);
        inherited.push(target, ...checkConfig(target, chain));
      }
      // Set before the references, which may lead back here.
      configs[path] = inherited;
      if (config.references !== undefined && !Array.isArray(config.references)) fail(path + " references is not a list");
      for (const reference of config.references ?? []) {
        if (typeof reference?.path !== "string" || !reference.path) fail(path + " has a reference without a path");
        // Joining would read an absolute path as one below this config.
        if (posix.isAbsolute(reference.path)) fail(path + " has an absolute reference: " + reference.path);
        const target = posix.join(posix.dirname(path), reference.path).replace(/\/$/, "");
        const file = target.endsWith(".json") ? target : target + "/tsconfig.json";
        const project = posix.dirname(file);
        if (!isProject[project]) fail(path + " references " + project + ", which is not a project");
        checkConfig(file, []);
      }
      return inherited;
    };
    const srcFiles = Object.create(null);
    for (const path of files) {
      const owner = ownerOf(path);
      // The manifest and tsconfig are read as declarations below, not scanned as text.
      if (owner && !testFiles[path] && path !== owner + "/package.json" && path !== owner + "/tsconfig.json") (srcFiles[owner] ??= []).push(path);
    }
    for (const dir of projects) {
      // The declared graph (package.json dependencies, tsconfig references) must resolve; the
      // runtime edges themselves come from the code, where every runtime use of a workspace
      // names it (`@bark/<name>` or a path), and a dependency used only by `import type` is erased.
      const manifest = objectOf(textOf(dir + "/package.json"), dir + "/package.json");
      checkManifest(manifest, dir + "/package.json", byName, versions);
      // Every project builds from its tsconfig.json. A config inherited from another project
      // changes how this one compiles, however long the chain to it is.
      const inherited = checkConfig(dir + "/tsconfig.json", []);
      // Package-level fields other than dependencies (exports, imports, bin, scripts) can name files.
      const { dependencies, devDependencies, peerDependencies, optionalDependencies, ...fields } = manifest;
      const extended = objectOf(textOf(dir + "/tsconfig.json"), dir + "/tsconfig.json").extends;
      const manifestTargets = references(JSON.stringify([fields, extended, inherited]), ctx);
      if (manifestTargets.global) why[dir + SRC] = dir + "/package.json or tsconfig.json: " + manifestTargets.global;
      addEdges(dir + SRC, srcFiles[dir] ?? [], manifestTargets.targets, dir);
      const tests = testsOf[dir] ?? [];
      for (const path of tests) {
        if (SCANNED.test(path)) addEdges(path, [path], [dir + SRC], dir);
        else deps[path] = [];
      }
      deps[dir + TESTS] = [...tests];
      deps[dir + TEST_BYTES] = [];
      deps[dir] = [dir + SRC, dir + TESTS];
    }
    // Scripts are scanned only when something reaches them.
    const todo = [...scriptTests, ...Object.values(deps).flat().filter(target => isScript[target])];
    while (todo.length) {
      const path = todo.pop();
      if (deps[path]) continue;
      addEdges(path, [path], [], undefined);
      for (const target of deps[path]) if (isScript[target] && !deps[target]) todo.push(target);
    }

    // Reverse-transitive closure from the changed nodes and from every global node (a global node
    // reaches every workspace, so it and whatever reaches it are always selected). A cycle is a set
    // of nodes that reach each other, so its members are selected together.
    const dependents = Object.create(null);
    for (const [node, targets] of Object.entries(deps)) {
      for (const target of targets) (dependents[target] ??= []).push(node);
    }
    const selected = Object.create(null);
    const stack = [...changedNodes, ...Object.keys(why)];
    for (const node of stack) selected[node] = true;
    while (stack.length) {
      for (const node of dependents[stack.pop()] ?? []) {
        if (!selected[node]) {
          selected[node] = true;
          stack.push(node);
        }
      }
    }

    const testGlobs = full.filter(entry => selected[DIST_TEST.exec(entry)?.[1] ?? entry]);
    // A test runner given no files finds its own, so never answer with an empty list.
    if (!testGlobs.length) fail("the change reaches no test entry (changed: " + changed.join(", ") + ")");
    const graph = explain ? { changedNodes, globals: why, deps } : undefined;
    if (testGlobs.length === full.length) {
      return { mode: "all", reason: "the selection covers every test entry (changed: " + changed.join(", ") + ")", workspaces, testGlobs: full, graph };
    }
    return { mode: "subset", reason: "changed: " + changed.join(", "), workspaces: workspaces.filter(dir => selected[dir]).sort(),
      testGlobs: testGlobs.sort(), graph };
  } catch (error) {
    const reason = error instanceof AllError ? error.message : "unexpected error: " + (error instanceof Error ? error.message : String(error));
    return { mode: "all", reason, workspaces, testGlobs: full };
  }
}

function usage() {
  process.stderr.write("usage: node scripts/affected.mjs [--base <rev>] [--head <rev>] [--json] [--explain]\n");
  process.exit(2);
}

// Node resolves the main module to its real path, so symlinked invocations compare that.
function invokedDirectly(argument) {
  if (!argument) return false;
  const path = posix.resolve(argument);
  if (import.meta.url === pathToFileURL(path).href) return true;
  try {
    return import.meta.url === pathToFileURL(realpathSync(path)).href;
  } catch {
    return false;
  }
}

if (invokedDirectly(process.argv[1])) {
  const args = process.argv.slice(2);
  const options = { base: "origin/main", head: "HEAD" };
  let json = false;
  const given = [];
  for (let at = 0; at < args.length; at += 1) {
    const flag = args[at];
    if (given.includes(flag)) usage();
    given.push(flag);
    if (flag === "--json") json = true;
    else if (flag === "--explain") options.explain = true;
    else if (flag === "--base" || flag === "--head") {
      const value = args[++at];
      if (!value || value.startsWith("-")) usage();
      options[flag.slice(2)] = value;
    } else usage();
  }
  const result = selectAffected(options);
  if (result.graph) {
    process.stderr.write(JSON.stringify(result.graph, null, 1) + "\n");
    delete result.graph;
  }
  if (json) process.stdout.write(JSON.stringify(result) + "\n");
  else if (result.mode === "all") process.stdout.write("affected: ALL (" + result.reason + ")\n");
  else {
    process.stdout.write("affected: " + result.workspaces.length + " workspaces, " + result.testGlobs.length +
      " test entries (" + result.reason + "): " + result.workspaces.join(" ") + "\n");
  }
}
