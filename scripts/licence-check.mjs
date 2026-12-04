#!/usr/bin/env node
import { existsSync, lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { document, isRecord, loadInstalled, readJson, runCli } from "./supply-chain-inventory.mjs";
import { checkLockfile } from "./lockfile-check.mjs";

// Exact SPDX identifiers only. Compound, custom and unknown declarations
// need review; never infer licence permission from a package name.
export const ALLOWED_LICENCES = new Set(["MIT", "ISC", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "0BSD"]);

function requireLicence(value, label) {
  if (!ALLOWED_LICENCES.has(value)) throw new Error(label + ": missing or disallowed licence");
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

export function checkVendored(root) {
  const items = [];
  for (const base of ["packages", "apps"]) {
    if (base === "apps" && !existsSync(join(root, base))) continue;
    if (!lstatSync(join(root, base)).isDirectory()) throw new Error(base + ": expected a real directory");
    for (const entry of readdirSync(join(root, base), { withFileTypes: true })) {
      if (entry.isSymbolicLink()) throw new Error(base + "/" + entry.name + ": unmanaged package symlink");
      if (!entry.isDirectory()) continue;
      const workspace = base + "/" + entry.name;
      for (const dir of vendoredRoots(root, workspace)) {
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
    }
  }
  return items.sort((a, b) => a.path.localeCompare(b.path));
}

export function checkLicences(root) {
  const { lock, manifests, workspaces } = checkLockfile(root);
  const installed = loadInstalled(root, manifests, workspaces);
  const rows = [];
  for (const [path, manifest] of manifests) {
    requireLicence(manifest.license, path || "root");
    requireLicence(lock.packages[path].license, path || "root lockfile");
    const linked = path === "" ? undefined : "node_modules/" + manifest.name;
    rows.push({ path: path || "package.json", name: manifest.name, version: manifest.version, licence: manifest.license, installed: linked ?? "root" });
  }
  for (const [path, entry] of Object.entries(lock.packages)) {
    if (manifests.has(path)) continue;
    const installation = installed.get(path);
    if (installation === undefined) throw new Error(path + ": missing locked package installation; run npm ci");
    const manifest = installation.manifest;
    requireLicence(manifest.license, path);
    const declared = entry.link === true ? lock.packages[entry.resolved] : entry;
    requireLicence(declared.license, path + " lockfile");
    if ((entry.link === true) !== installation.link || manifest.version !== declared.version || manifest.license !== declared.license) {
      throw new Error(path + ": installed package does not match lockfile");
    }
    if (!installation.link) rows.push({ path, name: manifest.name, version: manifest.version, licence: manifest.license, installed: path });
    installed.delete(path);
  }
  if (installed.size > 0) throw new Error("installed package not present in lockfile: " + [...installed.keys()].join(", "));
  return { rows, vendored: checkVendored(root) };
}

export function renderLicences({ rows, vendored }) {
  return [
    "# Licence inventory", "",
    "Generated by `node scripts/licence-check.mjs` after `npm ci`; use `--check` to check freshness.",
    "Root/workspace declarations, npm lock entries and every installed package manifest are checked offline,",
    "including scoped and nested packages. Unexpected or missing installs and lock/manifest mismatches fail.",
    "Allowed SPDX identifiers: " + [...ALLOWED_LICENCES].join(", ") + ".",
    "Missing, unknown, disallowed and compound declarations fail closed; a match is not an independent legal",
    "opinion, source-code provenance review, deployed ABI qualification or release approval.", "",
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
  ].join("\n");
}

runCli(import.meta.url, (root, check) => {
  const result = checkLicences(root);
  document(root, "docs/licences.md", renderLicences(result), check);
  console.log("licences: checked " + result.rows.length + " root/workspace/external packages, " + result.vendored.length + " vendored artifacts");
});
