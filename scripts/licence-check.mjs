#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { join, posix } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  DEPENDENCY_FIELDS, dependencyLocation, document, installedName, isRecord, loadInstalled, loadWorkspace, packageIdentity, readJson, readLock, runCli,
} from "./supply-chain-inventory.mjs";
import { checkLockfile } from "./lockfile-check.mjs";

// Exact SPDX identifiers only. Compound, custom and unknown declarations
// need review; never infer licence permission from a package name.
export const ALLOWED_LICENCES = new Set(["MIT", "ISC", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "0BSD"]);

// Owner pick Q26 A (10 Dec 2026): Bark's own code is all rights reserved (root
// LICENSE) and its own manifests outside the protected paths say "UNLICENSED"
// with "private": true (the manifests under protected paths keep their old field
// until the follow-up lic-02c changes them). That
// value is accepted only for an own manifest (the root package.json, a root npm
// workspace, or a nested root listed below) that is itself private and says
// UNLICENSED. Every outside package, and any own manifest that is not private,
// still needs an allow-listed licence. The caller passes `own` only for an own
// manifest; it is never inferred from a package name.
export const OWN_LICENCE = "UNLICENSED";
// Own nested npm roots, by exact directory only: no glob, no prefix, never
// "any private nested root" (third-party copies are private too). A listed
// directory that does not exist is never inspected, so it is ignored.
export const OWN_NESTED_ROOTS = Object.freeze([
  "docs/oracles/staged", // bark-recon's own staged oracle stub (lic-02)
  "engineering/ae-pilot", // BLOOM bark-isolated-ae-pilot, BLOOM's own code (import-06 F1)
  "phase-a", // BLOOM bark-phase-a-comparison, BLOOM's own code (import-06 F1)
]);
const ownUnlicensed = (own, value) => own !== undefined && value === OWN_LICENCE && isRecord(own) && own.private === true && own.license === OWN_LICENCE;

function requireLicence(value, label, own) {
  if (!ALLOWED_LICENCES.has(value) && !ownUnlicensed(own, value)) throw new Error(label + ": missing or disallowed licence");
}

// Review output must not echo arbitrary package metadata. Only bounded,
// identifier/expression-shaped declarations are displayed; malformed/custom
// values remain explicitly unknown, not silently accepted.
function describeDeclaration(value) {
  if (value === undefined) return "missing";
  if (typeof value === "string" && value.length > 0 && value.length <= 120
    && /^[A-Za-z0-9][A-Za-z0-9.+() -]*$/.test(value) && !/[A-Za-z0-9]{24}/.test(value)) return value;
  return "invalid or custom declaration";
}

function inspectDeclaration(issues, source, value, own) {
  if (!ALLOWED_LICENCES.has(value) && !ownUnlicensed(own, value)) issues.push(source + " licence: " + describeDeclaration(value) + " (not allow-listed)");
}

/**
 * Collect all package-declaration review findings for the dependency register.
 * This is evidence reporting, not authorization: the strict licence/lockfile
 * gates still reject unsupported declarations, mismatches and malformed input.
 * Read the declarations independently so a licence mismatch cannot mask other
 * findings by stopping at the lockfile identity check. Workspace aliases share
 * the target manifest; they are not duplicate package declarations.
 */
export function collectLicenceFindings(root) {
  const { manifests, workspaces } = loadWorkspace(root);
  const lock = readLock(root);
  const installed = loadInstalled(root, manifests, workspaces);
  const findings = [];
  const record = (path, name, version, issues) => {
    if (issues.length > 0) findings.push({ path: path || "package.json", name, version, issues });
  };
  for (const [path, manifest] of manifests) {
    const issues = [];
    inspectDeclaration(issues, "manifest", manifest.license, manifest);
    const entry = lock.packages[path];
    if (!isRecord(entry)) {
      issues.push("lockfile package declaration unavailable");
    } else {
      inspectDeclaration(issues, "lockfile", entry.license, manifest);
      if (entry.license !== manifest.license) issues.push("manifest/lockfile licence mismatch");
    }
    if (path !== "" && !installed.has("node_modules/" + manifest.name)) issues.push("installed workspace manifest link unavailable");
    record(path, manifest.name, manifest.version, issues);
  }
  for (const [path, entry] of Object.entries(lock.packages)) {
    if (manifests.has(path)) continue;
    const name = installedName(path, manifests);
    if (name === undefined || !isRecord(entry)) throw new Error("package-lock.json: unexpected entry " + path);
    if (entry.link === true) continue; // Exact workspace-link shape is enforced by checkLockfile.
    const issues = [];
    inspectDeclaration(issues, "lockfile", entry.license);
    const installation = installed.get(path);
    if (installation === undefined) {
      issues.push("installed manifest unavailable");
    } else {
      inspectDeclaration(issues, "installed", installation.manifest.license);
      if (entry.license !== installation.manifest.license) issues.push("lockfile/installed licence mismatch");
    }
    // Never report arbitrary version text from a malformed lock entry.
    const version = typeof entry.version === "string" && /^[0-9]+\.[0-9]+\.[0-9]+(?:[-+][0-9A-Za-z.-]+)?$/.test(entry.version)
      && entry.version.length <= 80 ? entry.version : "unknown";
    record(path, name, version, issues);
  }
  for (const [path, installation] of installed) {
    if (installation.link || Object.hasOwn(lock.packages, path)) continue;
    const issues = ["lockfile package declaration unavailable"];
    inspectDeclaration(issues, "installed", installation.manifest.license);
    record(path, installation.manifest.name, installation.manifest.version, issues);
  }
  return findings.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

const IGNORED_DIRS = new Set(["node_modules", "dist", "coverage", ".git"]);

function vendoredRoots(root, workspace) {
  const roots = [];
  const walk = (path) => {
    for (const entry of readdirSync(join(root, path), { withFileTypes: true })) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      const child = path + "/" + entry.name;
      if (/^(?:vendor|idls?)$/i.test(entry.name)) {
        if (!entry.isDirectory()) throw new Error(child + ": expected a real vendor/IDL directory");
        roots.push(child);
      } else if (entry.isDirectory()) {
        walk(child);
      } else if (entry.isSymbolicLink()) {
        throw new Error(child + ": unmanaged symlink in packages tree");
      }
    }
  };
  walk(workspace);
  return roots.sort();
}

function vendoredFiles(root, dir) {
  const files = new Set();
  const walk = (path) => {
    for (const entry of readdirSync(join(root, dir, path), { withFileTypes: true })) {
      const relative = path ? path + "/" + entry.name : entry.name;
      if (entry.isDirectory()) walk(relative);
      else {
        if (!entry.isFile()) throw new Error(dir + "/" + relative + ": vendored file must be a regular file");
        // Existing notices, licence texts and provenance prose are metadata;
        // all actual retained artifacts must have their own NOTICE record.
        if (relative === "NOTICE" || relative === "README.md" || /^LICENSE(?:\.[a-zA-Z0-9_-]+)?$/.test(relative)) continue;
        files.add(relative);
      }
    }
  };
  walk("");
  return files;
}

// Every vendor/IDL directory under the root npm workspaces; each must carry a
// JSON NOTICE inventory (checked by checkVendored).
function vendoredDirectories(root) {
  const dirs = [];
  for (const base of ["packages", "apps"]) {
    if (base === "apps" && !existsSync(join(root, base))) continue;
    if (!lstatSync(join(root, base)).isDirectory()) throw new Error(base + ": expected a real directory");
    for (const entry of readdirSync(join(root, base), { withFileTypes: true })) {
      if (entry.isSymbolicLink()) throw new Error(base + "/" + entry.name + ": unmanaged package symlink");
      if (!entry.isDirectory()) continue;
      dirs.push(...vendoredRoots(root, base + "/" + entry.name));
    }
  }
  return dirs;
}

export function checkVendored(root) {
  const items = [];
  for (const dir of vendoredDirectories(root)) {
    const files = vendoredFiles(root, dir);
    let notice;
    try {
      if (!lstatSync(join(root, dir, "NOTICE")).isFile()) throw new Error();
      notice = readJson(root, dir + "/NOTICE");
    } catch {
      throw new Error(dir + ": missing or invalid NOTICE (expected JSON artifact inventory)");
    }
    if (!Array.isArray(notice.artifacts)) throw new Error(dir + ": NOTICE requires an artifacts array");
    for (const row of notice.artifacts) {
      if (!isRecord(row) || !files.delete(row.path)) throw new Error(dir + ": NOTICE has duplicate, invalid or nonexistent artifact");
      requireLicence(row.licence, dir + "/" + row.path);
      let source;
      try {
        source = new URL(row.source);
      } catch {
        throw new Error(dir + "/" + row.path + ": NOTICE source required");
      }
      if (source.protocol !== "https:" || source.username || source.password) throw new Error(dir + "/" + row.path + ": invalid NOTICE source");
      if (typeof row.version !== "string" || row.version.trim() === "" || /^(unknown|latest|n\/a)$/i.test(row.version.trim())) {
        throw new Error(dir + "/" + row.path + ": NOTICE pinned version required");
      }
      items.push({ path: dir + "/" + row.path, source: row.source, version: row.version, licence: row.licence });
    }
    if (files.size > 0) throw new Error(dir + ": missing NOTICE entries for " + [...files].sort().join(", "));
  }
  return items.sort((a, b) => a.path.localeCompare(b.path));
}

// ---------------------------------------------------------------------------
// Combined tree (owner pick O7, 9 Dec 2026). After the BLOOM import the gate
// covers the whole tree, not only the root npm workspace: every nested npm
// root, every Python requirement file and every file that carries a licence
// text or notice. Anything the gate cannot account for fails closed.
// Retained, not-shipped third-party material is listed by path and licence in
// docs/licences-retained.json; only Charlie's merge changes that register.

export const RETAINED_REGISTER = "docs/licences-retained.json";
const WALK_SKIPPED = new Set(["node_modules", "dist", "coverage", ".git"]);
const ENV_FILE = /^\.env(?:\..*)?$|\.env$/;
const ROOT_MANIFEST = /^(?:package\.json|package-lock\.json|(?:packages|apps)\/[^/]+\/package\.json)$/;
const UNSUPPORTED_MANIFEST = new RegExp("^(?:npm-shrinkwrap\\.json|yarn\\.lock|pnpm-lock\\.yaml|pnpm-workspace\\.yaml|bun\\.lockb?|deno\\.lock"
  + "|Cargo\\.(?:toml|lock)|go\\.(?:mod|sum)|Gemfile(?:\\.lock)?|composer\\.(?:json|lock)|pyproject\\.toml|setup\\.(?:py|cfg)"
  + "|Pipfile(?:\\.[^/]*)?|poetry\\.lock|uv\\.lock|pdm\\.lock|[^/]*(?:requirements|constraints)[^/]*\\.in"
  + "|environment(?:[-_.][^/]*)?\\.ya?ml|(?:[^/]*[-_.])?conda-lock(?:[-_.][^/]*)?\\.ya?ml)$", "i");
// Lock files and requirement files pin installable dependencies. A register
// entry may cover a bare package.json or pyproject.toml copied into a source
// excerpt, but never one of these: they would hide a dependency's licence.
const INSTALLABLE_LOCK = new RegExp("^(?:package-lock\\.json|npm-shrinkwrap\\.json|yarn\\.lock|pnpm-lock\\.yaml|bun\\.lockb?|deno\\.lock"
  + "|Cargo\\.lock|go\\.sum|Gemfile\\.lock|composer\\.lock|Pipfile\\.lock|poetry\\.lock|uv\\.lock|pdm\\.lock"
  + "|(?:[^/]*[-_.])?conda-lock(?:[-_.][^/]*)?\\.ya?ml)$", "i");
// pip requirement and constraint files: any .txt whose name contains
// "requirements" or "constraints" (any case), and every .txt or .in under a
// requirements/ or constraints/ directory. Only all-upper-case prose with a
// prefix, such as LOCAL-BOUNDARY-REQUIREMENTS.txt, is not one.
const REQUIREMENTS_NAME = /^[^/]*(?:requirements|constraints)[^/]*\.txt$/i;
const REQUIREMENTS_PROSE = /^[A-Z0-9]+(?:[-_][A-Z0-9]+)*[-_](?:REQUIREMENTS|CONSTRAINTS)\.txt$/;
const REQUIREMENTS_DIR = /(?:^|\/)(?:requirements|constraints)\/(?:[^/]+\/)*[^/]+$/i;
const isRequirements = (path, name) => !REQUIREMENTS_PROSE.test(name) && (REQUIREMENTS_NAME.test(name) || (REQUIREMENTS_DIR.test(path) && /\.txt$/i.test(name)));
const isUnsupportedManifest = (path, name) => UNSUPPORTED_MANIFEST.test(name) || (REQUIREMENTS_DIR.test(path) && /\.in$/i.test(name));
const PYTHON_LICENCE_DATA = /\.licences\.json$/;
const ROOT_LICENCE = /^(?:LICEN[CS]E|COPYING)(?:\.(?:md|txt))?$/;
// A path segment whose stem names a licence or notice (LICENSE, LICENCE.md,
// NOTICE.txt, COPYING, LIGHTWEIGHT-CHARTS-LICENSE.txt, license.md/1-54.txt).
const LICENCE_NAME = /^(?:[a-z0-9]+[-_])*(?:licen[cs]e|copying|notice|copyright|unlicen[cs]e)(?:[-_](?:mit|apache|bsd|gpl|lgpl|agpl|mpl|isc)[a-z0-9.-]*)?$/i;
const CODE_FILE = /\.(?:[cm]?[jt]sx?|c|h|rs|py|sh|go|css|html?)$/i;
// Phrases that only occur in licence texts or licence headers, not in prose
// that merely names a licence. Words are joined by \s+ so this source file
// never matches itself.
const LICENCE_TEXT = [
  /GNU\s+(?:AFFERO\s+|LESSER\s+|LIBRARY\s+)?GENERAL\s+PUBLIC\s+LICENSE\s+Version\s+\d/,
  // The per-file GNU source header ("... under the terms of the GNU General
  // Public License as published by the Free Software Foundation ...").
  /under\s+the\s+terms\s+of\s+the\s+GNU\s+(?:Affero\s+|Lesser\s+|Library\s+)?General\s+Public\s+License/i,
  /GNU\s+(?:Affero\s+|Lesser\s+|Library\s+)?General\s+Public\s+License\s+as\s+published\s+by/i,
  /Apache\s+License\s+Version\s+2\.0,\s+January\s+2004/,
  /Licensed\s+under\s+the\s+Apache\s+License,\s+Version\s+2\.0/,
  /Permission\s+is\s+hereby\s+granted,\s+free\s+of\s+charge,\s+to\s+any\s+person/i,
  /Redistribution\s+and\s+use\s+in\s+source\s+and\s+binary\s+forms,\s+with\s+or\s+without/i,
  /Permission\s+to\s+use,\s+copy,\s+modify,\s+and\/or\s+distribute\s+this\s+software/i,
  /This\s+Source\s+Code\s+Form\s+is\s+subject\s+to\s+the\s+terms\s+of\s+the\s+Mozilla/i,
  /In\s+order\s+to\s+get\s+any\s+license\s+under\s+these\s+terms/i,
  /Required\s+Notice:/,
  /This\s+is\s+free\s+and\s+unencumbered\s+software\s+released\s+into\s+the\s+public\s+domain/i,
  /Creative\s+Commons\s+Attribution(?:-\w+)*\s+\d\.\d\s+International\s+Public\s+License/i,
  /Business\s+Source\s+License\s+\d/,
  /SPDX-License-Identifier\s*:/,
];
// A copied package manifest: a file named like a manifest with an added
// suffix (package.json.txt, Cargo.toml.txt, setup.py.orig), or any file under
// a directory named like one (the excerpt form package.json/1-20.txt). Real
// manifests are read as dependencies above; a copy is research material, and
// one that declares a licence is a licence notice (the GPL-3.0 declaration in
// BLOOM's Raydium SDK V2 demo package.json.txt copy carries no licence text).
const MANIFEST_STEM = "(?:package\\.json|bower\\.json|composer\\.json|Cargo\\.toml|pyproject\\.toml|setup\\.cfg|setup\\.py|Pipfile|pom\\.xml|[^/]+\\.gemspec|[^/]+\\.nuspec)";
const MANIFEST_DIR = new RegExp("^" + MANIFEST_STEM + "$", "i");
const MANIFEST_COPY_NAME = new RegExp("^" + MANIFEST_STEM + "\\.[^/]+$", "i");
// A licence key or element: JSON "license"/"licenses", TOML/cfg/setup.py
// license, license-file(s) or license-expression, a [project.license] table,
// a "License ::" classifier, or a Maven <license(s)> element.
const LICENCE_DECLARATION = /(?:^|[\s{,;(])["']?licen[cs]e(?:s|[-_](?:files?|expression))?["']?\s*[:=]|<licen[cs]es?>|^\s*\[(?:[\w.-]+\.)?licen[cs]e\]/im;
function isManifestCopy(path) {
  const parts = path.split("/");
  return MANIFEST_COPY_NAME.test(parts.at(-1)) || parts.slice(0, -1).some((part) => MANIFEST_DIR.test(part));
}
// Archive containers (T3 note, 10 Dec 2026). The gate extracts nothing, so an
// archive can hide licence texts: each one, recognised by its name or by its
// magic bytes, fails closed unless the register lists it with a reason. Only an
// entry for the archive's exact path clears it; a directory entry does not
// (T3 t216-f, 11 Dec 2026: archives are listed one by one).
const ARCHIVE = "archive: contents not inspected";
const ARCHIVE_NAME = /\.(?:zip|jar|war|ear|aar|whl|egg|nupkg|vsix|xpi|gz|tgz|taz|bz2|tbz2?|xz|txz|lzma|7z|rar|zst|tzst|tar)$/i;
const ARCHIVE_MAGIC = [
  /^PK(?:\x03\x04|\x05\x06|\x07\x08)/, // zip, jar, whl
  /^\x1f\x8b\x08/, // gzip, tgz
  /^BZh[1-9](?:\x31\x41\x59\x26\x53\x59|\x17\x72\x45\x38\x50\x90)/, // bzip2
  /^\xfd7zXZ\x00/, // xz
  /^7z\xbc\xaf\x27\x1c/, // 7z
  /^Rar!\x1a\x07/, // rar 4 and 5
  /^\x28\xb5\x2f\xfd/, // zstd
  /^[\s\S]{257}ustar/, // tar
];
// A nested package.json without any of these fields declares no dependency, so
// it has nothing to lock (first-party staged stubs such as docs/oracles/staged).
const LOCK_FREE_ABSENT = [...DEPENDENCY_FIELDS, "bundleDependencies", "bundledDependencies"];
const UNKNOWN_LICENCE = /^(?:unknown|none|n\/a|noassertion|unlicensed|unverified|tbd|todo)$/i;
const VERSION_TEXT = /^[0-9A-Za-z][0-9A-Za-z.+!_-]{0,79}$/;
const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function lexists(path) {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * The files of the tree. In a Git work tree (root holds .git) this is every
 * tracked file plus every untracked file Git does not ignore, so ignored
 * installs, builds and environment files stay out. Without Git (synthetic
 * fixtures, an unpacked archive) the walk skips installs, builds and
 * environment files by name. A Git failure fails closed.
 */
export function treeFiles(root) {
  if (existsSync(join(root, ".git"))) {
    const result = spawnSync("git", ["-C", root, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
      maxBuffer: 1 << 30, stdio: ["ignore", "pipe", "ignore"],
    });
    if (result.error || result.status !== 0) throw new Error("combined tree: Git file listing failed");
    const paths = new Set(result.stdout.toString("utf8").split("\0").filter((path) => path !== ""));
    return [...paths].filter((path) => lexists(join(root, path))).sort(compareText);
  }
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const path = dir ? dir + "/" + entry.name : entry.name;
      if (entry.isDirectory()) {
        if (!WALK_SKIPPED.has(entry.name)) walk(path);
      } else if (!ENV_FILE.test(entry.name)) {
        files.push(path);
      }
    }
  };
  walk("");
  return files.sort(compareText);
}

function httpsSource(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

function validRepoPath(path) {
  return typeof path === "string" && path.length > 0 && path.length <= 400 && !/[\\\0\r\n]/.test(path)
    && path.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

const covers = (entry, path) => (entry.directory ? path.startsWith(entry.path) : path === entry.path);

/** Read and validate the retained, not-shipped register. A missing register is an empty one. */
export function readRetainedRegister(root) {
  const issues = [];
  const entries = [];
  if (!lexists(join(root, RETAINED_REGISTER))) return { entries, issues };
  let register;
  try {
    register = readJson(root, RETAINED_REGISTER);
  } catch {
    return { entries, issues: [RETAINED_REGISTER + ": unreadable or not a JSON object"] };
  }
  if (Object.keys(register).some((key) => key !== "description" && key !== "entries")) issues.push(RETAINED_REGISTER + ": unexpected top-level field");
  if (!Array.isArray(register.entries)) return { entries, issues: [...issues, RETAINED_REGISTER + ": entries must be an array"] };
  register.entries.forEach((row, index) => {
    const label = RETAINED_REGISTER + " entry " + (index + 1);
    if (!isRecord(row) || Object.keys(row).sort().join(",") !== "licence,path,reason,source") {
      issues.push(label + ": expected exactly path, licence, source and reason");
      return;
    }
    const directory = typeof row.path === "string" && row.path.endsWith("/");
    const clean = directory ? row.path.slice(0, -1) : row.path;
    if (!validRepoPath(clean)) {
      issues.push(label + ": invalid path (relative, no '.', '..' or empty segments; a directory ends with '/')");
      return;
    }
    const where = label + " (" + row.path + ")";
    if (typeof row.licence !== "string" || row.licence.length > 120 || !/^[A-Za-z0-9][A-Za-z0-9.+() -]*$/.test(row.licence) || UNKNOWN_LICENCE.test(row.licence.trim())) {
      issues.push(where + ": licence must name the retained material's licence; unknown fails closed");
    }
    if (!httpsSource(row.source)) issues.push(where + ": source must be an https URL");
    if (typeof row.reason !== "string" || row.reason.trim() === "" || row.reason.length > 600) issues.push(where + ": reason required (at most 600 characters)");
    let info;
    try {
      info = lstatSync(join(root, clean));
    } catch {
      issues.push(where + ": path does not exist (stale entry)");
    }
    if (info !== undefined && !(directory ? info.isDirectory() : info.isFile())) {
      issues.push(where + ": expected a real " + (directory ? "directory" : "regular file"));
    }
    entries.push({ path: row.path, directory, licence: row.licence, source: row.source, reason: row.reason });
  });
  const sorted = [...entries].sort((a, b) => compareText(a.path, b.path));
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      if (sorted[i].path === sorted[j].path || covers(sorted[i], sorted[j].path) || covers(sorted[j], sorted[i].path)) {
        issues.push(RETAINED_REGISTER + ": duplicate or overlapping entries " + sorted[i].path + " and " + sorted[j].path);
      }
    }
  }
  return { entries: sorted, issues };
}

function namesLicence(path) {
  const parts = path.split("/");
  if (CODE_FILE.test(parts.at(-1))) return false;
  return parts.some((part) => LICENCE_NAME.test(part.split(".")[0]));
}

// What makes a file a licence notice by its content: archive magic bytes,
// licence text or a licence header, a licence declaration in a copied
// manifest, or nothing (undefined). The name is kept: the privacy data map
// pins the scope of these fs calls.
function carriesLicenceText(root, path) {
  const physical = join(root, path);
  if (!lstatSync(physical).isFile()) return undefined;
  const text = readFileSync(physical).toString("latin1");
  const head = text.slice(0, 512);
  if (ARCHIVE_MAGIC.some((magic) => magic.test(head))) return ARCHIVE;
  if (LICENCE_TEXT.some((marker) => marker.test(text))) return "licence text or notice";
  if (isManifestCopy(path) && LICENCE_DECLARATION.test(text)) return "licence declaration in a copied package manifest";
  return undefined;
}

function nestedLockRows(dir, lock, issues) {
  const rows = [];
  const entries = new Map(Object.entries(lock.packages));
  for (const [path, entry] of entries) {
    if (path === "") continue;
    const name = installedName(path, new Map());
    const where = dir + "/" + path;
    if (name === undefined || !isRecord(entry)) {
      issues.push(dir + "/package-lock.json: unexpected entry " + path);
      continue;
    }
    if (entry.link !== undefined) {
      issues.push(where + ": linked packages are not supported in a nested npm root");
      continue;
    }
    const finding = [];
    inspectDeclaration(finding, "lockfile", entry.license);
    issues.push(...finding.map((text) => where + " " + text));
    const version = typeof entry.version === "string" && VERSION_TEXT.test(entry.version) ? entry.version : undefined;
    if (version === undefined) issues.push(where + ": missing or invalid version");
    rows.push({ path: where, name: typeof entry.name === "string" ? entry.name : name, version: version ?? "unknown", licence: describeDeclaration(entry.license) });
  }
  for (const [path, entry] of entries) {
    if (!isRecord(entry)) continue;
    for (const field of DEPENDENCY_FIELDS) {
      if (!isRecord(entry[field])) continue;
      for (const name of Object.keys(entry[field])) {
        if (dependencyLocation(entries, path, name) === undefined) issues.push((path ? dir + "/" + path : dir) + ": unresolved " + field + " entry " + name);
      }
    }
  }
  return rows;
}

// A nested npm root is any package.json outside the root workspaces. It needs
// an allow-listed licence, a matching npm v3 lockfile, and every locked package
// needs an allow-listed licence. Installed copies are not inspected here.
function inspectNestedRoot(root, dir, issues) {
  let manifest;
  let lock;
  try {
    manifest = readJson(root, dir + "/package.json");
    packageIdentity(manifest, dir + "/package.json");
  } catch {
    issues.push(dir + "/package.json: unreadable, not a JSON object, or invalid name/version");
    return undefined;
  }
  if (manifest.workspaces !== undefined) {
    issues.push(dir + "/package.json: nested npm workspaces are not supported");
    return undefined;
  }
  // Only the top manifest of a listed own nested root may say UNLICENSED;
  // its locked packages are outside packages and stay strict.
  const own = OWN_NESTED_ROOTS.includes(dir) ? manifest : undefined;
  // No lock and no dependency field (not even an empty one): only the
  // manifest licence is checked. The SBOM lists it from the manifest.
  if (!lexists(join(root, dir, "package-lock.json")) && LOCK_FREE_ABSENT.every((field) => manifest[field] === undefined)) {
    const finding = [];
    inspectDeclaration(finding, "manifest", manifest.license, own);
    issues.push(...finding.map((text) => dir + "/package.json " + text));
    const top = { name: manifest.name, version: manifest.version, license: manifest.license };
    const lockless = { name: manifest.name, version: manifest.version, lockfileVersion: 3, packages: { "": top } };
    return { dir, lock: lockless, lockless: true, rows: [{ path: dir + "/package.json", name: manifest.name, version: manifest.version, licence: describeDeclaration(manifest.license) }] };
  }
  try {
    lock = readJson(root, dir + "/package-lock.json");
  } catch {
    issues.push(dir + ": nested npm root without a readable package-lock.json");
    return undefined;
  }
  if (lock.lockfileVersion !== 3 || !isRecord(lock.packages) || !isRecord(lock.packages[""]) || lock.dependencies !== undefined) {
    issues.push(dir + "/package-lock.json: expected npm lockfile v3 package inventory");
    return undefined;
  }
  const finding = [];
  inspectDeclaration(finding, "manifest", manifest.license, own);
  issues.push(...finding.map((text) => dir + "/package.json " + text));
  const top = lock.packages[""];
  if (lock.name !== manifest.name || lock.version !== manifest.version || top.name !== manifest.name || top.version !== manifest.version || top.license !== manifest.license) {
    issues.push(dir + ": manifest/lock identity or licence mismatch");
  }
  for (const field of [...DEPENDENCY_FIELDS, "peerDependenciesMeta"]) {
    if (!isDeepStrictEqual(top[field] ?? {}, manifest[field] ?? {})) issues.push(dir + ": manifest/lock mismatch in " + field);
  }
  const rows = [{ path: dir + "/package.json", name: manifest.name, version: manifest.version, licence: describeDeclaration(manifest.license) }];
  rows.push(...nestedLockRows(dir, lock, issues));
  return { dir, lock, rows };
}

const normalisePython = (name) => name.toLowerCase().replace(/[-_.]+/g, "-");

function parseRequirements(text, file, issues) {
  const pins = [];
  const logical = [];
  let current = "";
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/(?:^|\s)#.*$/, "");
    if (/\\\s*$/.test(line)) {
      current += line.replace(/\\\s*$/, " ");
      continue;
    }
    logical.push(current + line);
    current = "";
  }
  if (current !== "") logical.push(current);
  let unsupported = 0;
  for (const line of logical) {
    const tokens = line.trim().split(/\s+/).filter((token) => token !== "");
    if (tokens.length === 0) continue;
    const spec = tokens[0].match(/^([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)(?:\[[A-Za-z0-9._,-]+\])?==([0-9A-Za-z][0-9A-Za-z.+!_-]*)$/);
    if (spec === null || spec[2].length > 80) {
      unsupported += 1;
      continue;
    }
    const hashes = [];
    for (const option of tokens.slice(1)) {
      const hash = option.match(/^--hash=(sha256|sha384|sha512):([0-9a-f]+)$/);
      if (hash === null || hash[2].length !== { sha256: 64, sha384: 96, sha512: 128 }[hash[1]]) {
        issues.push(file + ": " + spec[1] + " has an unsupported requirement option");
        continue;
      }
      hashes.push({ alg: hash[1], content: hash[2] });
    }
    pins.push({ name: spec[1], key: normalisePython(spec[1]), version: spec[2], hashes });
  }
  if (unsupported > 0) issues.push(file + ": " + unsupported + " unsupported requirement line(s); only exact name==version pins with --hash options are read");
  return pins;
}

// Python requirement files carry no licence data. Licence data lives next to
// each file in <name>.licences.json ({ "packages": [{ name, version, licence,
// source }] }); a pin without a matching row fails closed.
function inspectRequirements(root, file, issues) {
  const pins = parseRequirements(readFileSync(join(root, file), "utf8"), file, issues);
  const dataPath = file.replace(/\.txt$/i, ".licences.json");
  let data = [];
  if (lexists(join(root, dataPath))) {
    try {
      const value = readJson(root, dataPath);
      if (Object.keys(value).join(",") !== "packages" || !Array.isArray(value.packages)) throw new Error();
      data = value.packages;
    } catch {
      issues.push(dataPath + ": expected { \"packages\": [...] }");
    }
  }
  const rows = [];
  const used = new Set();
  const seen = new Set();
  for (const pin of pins) {
    if (seen.has(pin.key)) issues.push(file + ": " + pin.name + " is pinned more than once");
    seen.add(pin.key);
    const index = data.findIndex((row) => isRecord(row) && typeof row.name === "string" && normalisePython(row.name) === pin.key && row.version === pin.version);
    if (index === -1) {
      issues.push(file + ": " + pin.name + "==" + pin.version + " has no licence data (" + dataPath + ")");
      rows.push({ path: file, name: pin.name, version: pin.version, licence: "unknown", source: "", hashes: pin.hashes });
      continue;
    }
    used.add(index);
    const row = data[index];
    if (Object.keys(row).sort().join(",") !== "licence,name,source,version") issues.push(dataPath + ": " + pin.name + " expects exactly name, version, licence and source");
    const finding = [];
    inspectDeclaration(finding, "licence data", row.licence);
    issues.push(...finding.map((text) => file + ": " + pin.name + "==" + pin.version + " " + text));
    if (!httpsSource(row.source)) issues.push(dataPath + ": " + pin.name + " source must be an https URL");
    rows.push({ path: file, name: pin.name, version: pin.version, licence: describeDeclaration(row.licence), source: httpsSource(row.source) ? row.source : "", hashes: pin.hashes });
  }
  if (data.some((_, index) => !used.has(index))) issues.push(dataPath + ": licence data for a package that is not pinned in " + file);
  return rows;
}

/**
 * Inspect the whole tree beyond the root npm workspace. Returns rows for the
 * inventory and three issue lists; the licence gate fails on any issue, the
 * SBOM fails on dependency and register issues.
 */
export function inspectCombinedTree(root) {
  const register = readRetainedRegister(root);
  const registerIssues = [...register.issues];
  const dependencyIssues = [];
  const noticeIssues = [];
  const files = treeFiles(root);
  const vendored = vendoredDirectories(root);
  const nestedDirs = new Set();
  const lockDirs = new Set();
  const requirementFiles = [];
  const licenceData = new Set();
  const notices = [];
  const retainedManifests = [];
  for (const path of files) {
    const name = posix.basename(path);
    const dir = posix.dirname(path);
    const entry = register.entries.find((row) => covers(row, path));
    if (entry !== undefined) {
      if (ROOT_MANIFEST.test(path) || path === RETAINED_REGISTER) registerIssues.push(RETAINED_REGISTER + ": entry " + entry.path + " covers " + path + ", which the gate must inspect");
      else if (INSTALLABLE_LOCK.test(name) || isRequirements(path, name)) {
        registerIssues.push(RETAINED_REGISTER + ": entry " + entry.path + " covers " + path + ", an installable lock or requirement file whose dependency licences the gate must inspect");
      } else if (name === "package.json" || isUnsupportedManifest(path, name)) retainedManifests.push({ path, entry: entry.path });
      // A directory entry clears licence texts below it, never an archive.
      if (entry.directory && (ARCHIVE_NAME.test(name) || carriesLicenceText(root, path) === ARCHIVE)) {
        noticeIssues.push(path + ": " + ARCHIVE + " (directory entry " + entry.path + " does not clear an archive; list it by its exact path in " + RETAINED_REGISTER + " with a reason)");
      }
      continue;
    }
    if (ROOT_MANIFEST.test(path)) continue;
    if (name === "package.json") nestedDirs.add(dir);
    else if (name === "package-lock.json") lockDirs.add(dir);
    else if (isUnsupportedManifest(path, name)) dependencyIssues.push(path + ": unsupported package manifest or lock file; its licences cannot be read");
    else if (isRequirements(path, name)) requirementFiles.push(path);
    else if (PYTHON_LICENCE_DATA.test(name)) licenceData.add(path);
    // Magic bytes are read before the name rule, so an archive named like a
    // licence (a root LICENSE or a vendored LICENSE.gpl) still fails.
    const content = ARCHIVE_NAME.test(name) ? ARCHIVE : carriesLicenceText(root, path);
    const kind = content !== ARCHIVE && namesLicence(path) ? "licence text or notice" : content;
    if (kind === undefined) continue;
    // Archives fail even in a vendored directory: a NOTICE row cannot vouch
    // for contents the gate never reads.
    if (kind === ARCHIVE) noticeIssues.push(path + ": " + ARCHIVE + " (it can hide licence texts; list it in " + RETAINED_REGISTER + " with a reason)");
    else if (ROOT_LICENCE.test(path)) notices.push({ path, accounted: "first-party root licence" });
    else if (vendored.some((vendor) => path.startsWith(vendor + "/"))) notices.push({ path, accounted: "vendored NOTICE inventory" });
    else noticeIssues.push(path + ": " + kind + " outside a shipped dependency and not in " + RETAINED_REGISTER);
  }
  for (const dir of [...lockDirs].sort(compareText)) {
    if (!nestedDirs.has(dir)) dependencyIssues.push(dir + "/package-lock.json: lock file without a nested npm root package.json");
  }
  const nested = [];
  for (const dir of [...nestedDirs].sort(compareText)) {
    const result = inspectNestedRoot(root, dir, dependencyIssues);
    if (result !== undefined) nested.push(result);
  }
  const python = [];
  for (const file of requirementFiles) {
    python.push(...inspectRequirements(root, file, dependencyIssues));
    licenceData.delete(file.replace(/\.txt$/i, ".licences.json"));
  }
  for (const path of licenceData) dependencyIssues.push(path + ": licence data without a matching requirements file");
  return { nested, python, retained: register.entries, notices, retainedManifests, registerIssues, dependencyIssues, noticeIssues };
}

function failOnIssues(issues) {
  if (issues.length > 0) throw new Error("licence gate (combined tree): " + issues.length + " issue(s)\n- " + issues.join("\n- "));
}

/** Nested npm roots and Python pins for the SBOM; fails closed like the licence gate. */
export function combinedDependencies(root) {
  const result = inspectCombinedTree(root);
  failOnIssues([...result.registerIssues, ...result.dependencyIssues]);
  return { nested: result.nested.map(({ dir, lock, lockless }) => ({ dir, lock, ...(lockless ? { lockless: true } : {}) })), python: result.python };
}

export function checkLicences(root) {
  const { lock, manifests, workspaces } = checkLockfile(root);
  const installed = loadInstalled(root, manifests, workspaces);
  const rows = [];
  for (const [path, manifest] of manifests) {
    requireLicence(manifest.license, path || "root", manifest);
    requireLicence(lock.packages[path].license, path || "root lockfile", manifest);
    const linked = path === "" ? undefined : "node_modules/" + manifest.name;
    rows.push({ path: path || "package.json", name: manifest.name, version: manifest.version, licence: manifest.license, installed: linked ?? "root" });
  }
  for (const [path, entry] of Object.entries(lock.packages)) {
    if (manifests.has(path)) continue;
    const installation = installed.get(path);
    if (installation === undefined) throw new Error(path + ": missing locked package installation; run npm ci");
    const manifest = installation.manifest;
    // A workspace link (shape enforced by checkLockfile) points at an own
    // manifest; every other lock entry is an outside package.
    const own = entry.link === true ? manifests.get(entry.resolved) : undefined;
    requireLicence(manifest.license, path, own);
    const declared = entry.link === true ? lock.packages[entry.resolved] : entry;
    requireLicence(declared.license, path + " lockfile", own);
    if ((entry.link === true) !== installation.link || manifest.version !== declared.version || manifest.license !== declared.license) {
      throw new Error(path + ": installed package does not match lockfile");
    }
    if (!installation.link) rows.push({ path, name: manifest.name, version: manifest.version, licence: manifest.license, installed: path });
    installed.delete(path);
  }
  if (installed.size > 0) throw new Error("installed package not present in lockfile: " + [...installed.keys()].join(", "));
  const vendored = checkVendored(root);
  // Root workspace failures above keep their single-line diagnostics; the
  // combined tree then reports every remaining issue at once.
  const combined = inspectCombinedTree(root);
  failOnIssues([...combined.registerIssues, ...combined.dependencyIssues, ...combined.noticeIssues]);
  const { nested, python, retained, notices, retainedManifests } = combined;
  return { rows, vendored, nested: nested.flatMap((item) => item.rows), python, retained, notices, retainedManifests };
}

const cell = (value) => String(value).replace(/[\r\n]+/g, " ").replace(/\|/g, "\\|");
const tableOrNone = (header, rows, none) => (rows.length === 0 ? [none, ""] : [...header, ...rows, ""]);

export function renderLicences({ rows, vendored, nested = [], python = [], retained = [], notices = [], retainedManifests = [] }) {
  return [
    "# Licence inventory", "",
    "Generated by `node scripts/licence-check.mjs` after `npm ci`; use `--check` to check freshness.",
    "Root/workspace declarations, npm lock entries and every installed package manifest are checked offline,",
    "including scoped and nested packages. Unexpected or missing installs and lock/manifest mismatches fail.",
    "Allowed SPDX identifiers: " + [...ALLOWED_LICENCES].join(", ") + ".",
    "Missing, unknown, disallowed and compound declarations fail closed; a match is not an independent legal",
    "opinion, source-code provenance review, deployed ABI qualification or release approval.",
    "The frontier dependency register lists package declaration findings as needs-review; reporting them does not waive either gate.", "",
    "This repository's own code is all rights reserved (root `LICENSE`). Under owner pick Q26 A its own",
    "manifests outside the protected paths (the root package.json, the other root npm workspaces and the own nested roots " + OWN_NESTED_ROOTS.map((dir) => "`" + dir + "`").join(", ") + ")",
    "say `" + OWN_LICENCE + "` and `\"private\": true`. The own manifests under protected paths (`apps/web`,",
    "`packages/{auth,embedded,execution,launch,rewards,simulate,txbuilder,wallet}` and `packages/frontier-*`) still",
    "show their old field until a separate follow-up (lic-02c) changes them. The gate accepts `" + OWN_LICENCE + "` only for",
    "an own manifest that is private; an outside package, or an own manifest that is not private, still needs an allowed",
    "identifier. The table shows each manifest's field as it stands. Third-party packages keep their own licences.", "",
    "| Manifest/lock path | Package | Version | Licence | Installed path |",
    "| --- | --- | --- | --- | --- |",
    ...rows.map((row) => "| `" + row.path + "` | " + row.name + " | " + row.version + " | " + row.licence + " | `" + row.installed + "` |"), "",
    "## Vendored files", "",
    "Every retained artifact in a workspace vendor or IDL directory requires a per-file entry in the directory's",
    "JSON `NOTICE` (`artifacts`: array of `path`, `source`, `version` and `licence`). Licence texts and",
    "provenance READMEs are retained alongside these notices. The entries below restate their existing pinned",
    "provenance; no SDK or programme implementation is thereby licensed for import.", "",
    "| Artifact | Source | Version | Licence |",
    "| --- | --- | --- | --- |",
    ...vendored.map((row) => "| `" + row.path + "` | " + row.source + " | " + row.version + " | " + row.licence + " |"), "",
    "## Combined tree", "",
    "The gate also reads every file of the tree (Git-tracked and untracked files Git does not ignore), not only the",
    "root workspace. Each package.json outside the root workspaces is a nested npm root and needs an allow-listed",
    "licence (or, for an own nested root listed above, `" + OWN_LICENCE + "` with `\"private\": true`)",
    "and a matching npm v3 lockfile whose every package has an allow-listed licence (lockfile",
    "declarations only; installed copies of nested roots are not inspected). A nested package.json with no lock",
    "and no dependency field at all (not even an empty one) declares nothing to lock and needs only the licence.",
    "Each Python requirement file (any",
    "`.txt` whose name contains `requirements` or `constraints` in any case, and every `.txt` under a `requirements/`",
    "or `constraints/` directory; only upper-case prose with a prefix such as `X-REQUIREMENTS.txt` is not one) needs",
    "exact `name==version` pins with licence data in `<file>.licences.json`; a pin without licence data fails closed.",
    "Other package manifests and lock files (for example Cargo, Go, Ruby, Composer, Yarn, pnpm, pyproject, Pipfile,",
    "conda `environment.yml` or `conda-lock.yml`, and `.in` requirement sources) fail as unsupported.",
    "Every file that carries a licence text or notice (by its name, or by a phrase that only occurs in licence texts",
    "and licence headers, including the GNU per-file source header) or a licence declaration in a copied package",
    "manifest (`package.json.txt`, `Cargo.toml.txt`, `pyproject.toml.txt`, `setup.py.txt` and similar copies, or",
    "excerpts under a directory named like a manifest, with a `license` key, table, classifier or element) must be",
    "the root licence, sit in a vendored NOTICE directory, or be listed in the",
    "retained, not-shipped register `" + RETAINED_REGISTER + "`. Anything else fails. The frontier dependency",
    "register's needs-review findings still describe the root workspace only.",
    "Archives (zip, jar, whl, gzip, tgz, bzip2, xz, 7z, rar, zstd and tar, by file name or by magic bytes) fail as",
    "`archive: contents not inspected`, also inside a vendored directory, unless the register lists each one by its",
    "exact path with a reason: the gate extracts nothing, so an archive could hide licence texts. A directory entry",
    "does not clear an archive below it.",
    "Not detected: a third-party excerpt that carries no licence text, licence header or licence declaration passes",
    "unregistered, also next to a flagged notice when the register entry names only that notice file. A green gate",
    "is therefore not proof that every retained excerpt is registered; register entries should cover whole source",
    "directories, not only the flagged notice file. Archive contents and member names are never read; a registered",
    "archive passes on its register entry alone.", "",
    "### Nested npm roots", "",
    ...tableOrNone(["| Manifest/lock path | Package | Version | Licence |", "| --- | --- | --- | --- |"],
      nested.map((row) => "| `" + cell(row.path) + "` | " + cell(row.name) + " | " + cell(row.version) + " | " + cell(row.licence) + " |"),
      "No nested npm roots outside the root workspaces."),
    "### Python requirements", "",
    ...tableOrNone(["| Requirements file | Package | Version | Licence | Licence source |", "| --- | --- | --- | --- | --- |"],
      python.map((row) => "| `" + cell(row.path) + "` | " + cell(row.name) + " | " + cell(row.version) + " | " + cell(row.licence) + " | " + cell(row.source) + " |"),
      "No Python requirement files."),
    "### Licence texts and notices accounted outside the register", "",
    ...tableOrNone(["| Path | Accounted as |", "| --- | --- |"],
      notices.map((row) => "| `" + cell(row.path) + "` | " + row.accounted + " |"),
      "None."),
    "### Retained, not shipped", "",
    "Third-party material kept for research or attribution and not shipped as a dependency. Only Charlie's merge",
    "changes `" + RETAINED_REGISTER + "`. An entry needs an existing path (a directory entry ends with `/` and",
    "covers everything below it except archives, which need their own entry), a named licence (unknown fails",
    "closed), an https source and a reason. Listing is not a licence clearance: legal answers decide which",
    "retained items may stay (owner picks O7 and B9). An entry that covers a root workspace manifest, this",
    "register, an installable lock file (npm, Yarn, pnpm, Cargo, Go, Ruby, Composer, Pipfile, Poetry, uv, PDM,",
    "conda-lock) or a Python requirement file fails: those pin dependencies whose licences the gate must inspect.", "",
    ...tableOrNone(["| Path | Licence | Source | Reason |", "| --- | --- | --- | --- |"],
      retained.map((row) => "| `" + cell(row.path) + "` | " + cell(row.licence) + " | " + cell(row.source) + " | " + cell(row.reason) + " |"),
      "The register is empty."),
    "Bare package manifests (package.json, pyproject.toml and similar copies) inside retained entries are not inspected as dependencies:", "",
    ...tableOrNone(["| Manifest | Retained entry |", "| --- | --- |"],
      retainedManifests.map((row) => "| `" + cell(row.path) + "` | `" + cell(row.entry) + "` |"),
      "None."),
  ].join("\n");
}

runCli(import.meta.url, (root, check) => {
  const result = checkLicences(root);
  document(root, "docs/licences.md", renderLicences(result), check);
  console.log("licences: checked " + result.rows.length + " root/workspace/external packages, " + result.vendored.length + " vendored artifacts, "
    + result.nested.length + " nested npm packages, " + result.python.length + " Python pins, " + result.retained.length + " retained register entries");
});
