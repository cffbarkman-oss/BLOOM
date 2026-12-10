#!/usr/bin/env node
// Fail before npm ci if lock metadata points anywhere outside the canonical
// npm registry tarball for the declared package/version. npm ci verifies the
// tarball bytes against integrity; this offline check verifies the metadata.
import { isDeepStrictEqual } from "node:util";
import { DEPENDENCY_FIELDS, dependencyMap, installedName, isRecord, loadWorkspace, packageIdentity, readLock, runCli } from "./supply-chain-inventory.mjs";

function checkDependencySpecs(manifest, path) {
  if (manifest.overrides !== undefined) throw new Error(path + ": dependency overrides are not permitted");
  for (const field of DEPENDENCY_FIELDS) {
    for (const [name, spec] of Object.entries(dependencyMap(manifest, field, path))) {
      // Ordinary registry versions/ranges/tags only, not aliases, file paths,
      // hosted git shortcuts, raw URLs, or explicit tarball specifications.
      if (!/^[a-zA-Z0-9*.^~<>=+| -]+$/.test(spec) || /\.(?:tgz|tar|gz|git)$/i.test(spec.trim()) || spec.trim() === "." || spec.trim() === "..") {
        throw new Error(path + ": non-registry dependency specifier for " + name);
      }
    }
  }
  for (const field of ["bundleDependencies", "bundledDependencies"]) {
    if (manifest[field] !== undefined && manifest[field] !== false && !isDeepStrictEqual(manifest[field], [])) throw new Error(path + ": bundled dependencies are not permitted");
  }
}

export function checkLockfile(root) {
  const { manifests, workspaces } = loadWorkspace(root);
  const lock = readLock(root);
  // V3 has one authoritative package inventory. Do not accept a second
  // v1/v2-style dependency tree whose resolution metadata we never inspect.
  if (lock.dependencies !== undefined) throw new Error("package-lock.json: unexpected legacy dependency tree");
  const { packages } = lock;
  const main = manifests.get("");
  if (lock.name !== main.name || lock.version !== main.version) throw new Error("package-lock.json: root identity mismatch");
  for (const [path, manifest] of manifests) {
    const entry = packages[path];
    const label = path || "root";
    if (!isRecord(entry) || entry.name !== manifest.name || entry.version !== manifest.version || entry.license !== manifest.license) {
      throw new Error(label + ": manifest/lock identity or licence mismatch");
    }
    if (entry.link !== undefined || entry.resolved !== undefined || entry.integrity !== undefined || entry.inBundle !== undefined) throw new Error(label + ": unexpected local lock resolution");
    for (const field of [...DEPENDENCY_FIELDS, "peerDependenciesMeta", "workspaces"]) {
      if (!isDeepStrictEqual(entry[field] === undefined ? {} : entry[field], manifest[field] === undefined ? {} : manifest[field])) throw new Error(label + ": manifest/lock mismatch in " + field);
    }
    checkDependencySpecs(manifest, label);
    // Local manifests and their lock entries are both policy inputs; a
    // lock-only override or bundled declaration is not a local exception.
    checkDependencySpecs(entry, label + " lockfile");
    if (path !== "") {
      const link = packages["node_modules/" + manifest.name];
      if (!isDeepStrictEqual(link, { resolved: path, link: true })) throw new Error(label + ": missing or invalid workspace link");
    }
  }
  for (const [path, entry] of Object.entries(packages)) {
    if (manifests.has(path)) continue;
    const name = installedName(path, manifests);
    if (name === undefined || !isRecord(entry)) throw new Error("package-lock.json: unexpected entry " + path);
    if (entry.link === true) {
      if (path !== "node_modules/" + name || workspaces.get(name) !== entry.resolved || !isDeepStrictEqual(entry, { resolved: workspaces.get(name), link: true })) throw new Error(path + ": unexpected local link");
      continue;
    }
    if (workspaces.has(name) || entry.link !== undefined || entry.inBundle || (entry.name !== undefined && entry.name !== name)) throw new Error(path + ": invalid registry package identity");
    packageIdentity({ name, version: entry.version }, path);
    const expected = "https://registry.npmjs.org/" + name + "/-/" + name.split("/").at(-1) + "-" + entry.version + ".tgz";
    if (entry.resolved !== expected) throw new Error(path + ": resolved URL is not its canonical npm registry tarball");
    const integrity = entry.integrity;
    if (typeof integrity !== "string" || !/^sha512-[A-Za-z0-9+/]{86}==$/.test(integrity)
      || Buffer.from(integrity.slice(7), "base64").toString("base64") !== integrity.slice(7)) {
      throw new Error(path + ": missing or invalid SHA-512 integrity");
    }
    checkDependencySpecs(entry, path);
  }
  return { lock, manifests, workspaces };
}

runCli(import.meta.url, (root) => {
  const { lock } = checkLockfile(root);
  console.log("lockfile: checked " + Object.keys(lock.packages).length + " entries");
});
