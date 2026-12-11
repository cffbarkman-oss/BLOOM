#!/usr/bin/env node
/**
 * Generate an offline CycloneDX 1.5 JSON inventory from the npm v3 lockfile,
 * plus every nested npm root and Python requirement file of the combined tree
 * (owner pick O7). Missing licence data fails closed.
 */
import { lstatSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { checkLockfile } from "./lockfile-check.mjs";
import { dependencyLocation } from "./supply-chain-inventory.mjs";
import { combinedDependencies } from "./licence-check.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const OUT = "sbom.cdx.json";
const namePattern = /^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i;
const workspacePattern = /^(?:packages|apps)\/[a-z0-9._-]+$/i;
const dependencyFields = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];
const hashAlgorithms = new Map([["sha1", ["SHA-1", 20]], ["sha256", ["SHA-256", 32]],
  ["sha384", ["SHA-384", 48]], ["sha512", ["SHA-512", 64]]]);
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const ref = path => path === "" ? "npm:root" : `npm:${path}`;
const assert = (condition, message) => { if (!condition) throw new Error(message); };

function packageNameFromPath(path) {
  const match = path.match(/(?:^|\/)node_modules\/((?:@[a-z0-9._-]+\/)?[a-z0-9._-]+)$/i);
  assert(match !== null, `invalid npm package location: ${path}`);
  return match[1];
}

function sriHashes(integrity, path) {
  assert(typeof integrity === "string" && integrity.trim() !== "", `missing integrity: ${path}`);
  const hashes = new Map();
  for (const token of integrity.trim().split(/\s+/)) {
    const match = token.match(/^(sha1|sha256|sha384|sha512)-([A-Za-z0-9+/]+={0,2})$/);
    assert(match !== null, `invalid integrity: ${path}`);
    const [algorithm, length] = hashAlgorithms.get(match[1]);
    const bytes = Buffer.from(match[2], "base64");
    assert(bytes.length === length && bytes.toString("base64") === match[2], `invalid integrity length or encoding: ${path}`);
    const content = bytes.toString("hex");
    hashes.set(`${algorithm}:${content}`, { alg: algorithm, content });
  }
  return [...hashes.keys()].sort().map(key => hashes.get(key));
}

// A nested npm root's lock paths are prefixed with its directory, so
// "phase-a" is the nested root and "phase-a/node_modules/x" its package.
const prefixed = (prefix, path) => (prefix === "" ? path : path === "" ? prefix : `${prefix}/${path}`);

function component(path, entry, prefix = "") {
  const workspace = prefix === "" && workspacePattern.test(path);
  const root = path === "";
  const full = prefixed(prefix, path);
  const label = full || "root";
  const name = entry.name ?? (root || workspace ? undefined : packageNameFromPath(path));
  assert(typeof name === "string" && namePattern.test(name), `missing or invalid package name: ${label}`);
  assert(typeof entry.version === "string" && entry.version.trim() !== "", `missing version: ${label}`);
  assert(typeof entry.license === "string" && entry.license.trim() !== "", `missing licence: ${label}`);
  const parts = name.split("/");
  const qualified = parts.map(encodeURIComponent).join("/");
  return {
    type: root ? "application" : "library",
    "bom-ref": ref(full),
    ...(parts.length === 2 ? { group: parts[0] } : {}),
    name: parts.at(-1),
    version: entry.version,
    purl: `pkg:npm/${qualified}@${encodeURIComponent(entry.version)}`,
    // npm's "UNLICENSED" (Bark's own private manifests, owner pick Q26 A) is
    // not an SPDX expression, so it is recorded as a named licence.
    licenses: [entry.license === "UNLICENSED" ? { license: { name: "UNLICENSED" } } : { expression: entry.license }],
    ...(!root && !workspace ? { hashes: sriHashes(entry.integrity, label) } : {}),
    properties: [
      { name: "bark:npm:lockfile-path", value: full || "." },
      ...(prefix !== "" ? [{ name: "bark:npm:nested-root", value: prefix }] : []),
      ...(!root && !workspace
        ? [{ name: "bark:npm:integrity", value: entry.integrity }]
        : [{ name: "bark:npm:integrity-status", value: "not-applicable-local-source" }]),
      ...(workspace ? [{ name: "bark:npm:workspace", value: "true" }] : []),
      ...(entry.dev === true ? [{ name: "bark:npm:dev-only", value: "true" }] : []),
    ],
  };
}

// Attribute to actual declared dependencies, not the synthetic root member
// edges. Each source includes its own dev dependencies, but dependencies of
// that source do not pull in their own dev tooling. The shortest relationship
// (direct before transitive) wins, and cycles cannot attribute a source to itself.
function attributeConsumers(components, declaredEdges, runtimeEdges, sources) {
  const consumers = new Set();
  for (const source of components.keys()) {
    if (!sources.has(source)) continue;
    const direct = declaredEdges.get(source);
    const visited = new Set([source, ...direct]);
    const pending = [...direct].filter(path => path !== source);
    const annotate = (path, relationship) => {
      components.get(path).properties.push({ name: `bark:npm:${relationship}-consumer`, value: source || "." });
      consumers.add(path);
    };
    for (const target of pending) annotate(target, "direct");
    while (pending.length > 0) {
      const path = pending.pop();
      for (const target of runtimeEdges.get(path)) {
        if (visited.has(target)) continue;
        visited.add(target);
        pending.push(target);
        annotate(target, "transitive");
      }
    }
  }
  for (const [path, value] of components) {
    if (!consumers.has(path)) value.properties.push({ name: "bark:npm:consumer-status", value: "not-reached" });
  }
}

// One lock inventory: components keyed by their full (prefixed) path and
// the declared/runtime edges between them. Only the root lock may contain
// workspace links; a nested root has none.
function lockGraph(lock, prefix, label) {
  assert(isRecord(lock) && lock.lockfileVersion === 3 && isRecord(lock.packages), `${label}: expected npm lockfileVersion 3 with package inventory`);
  const entries = new Map(Object.entries(lock.packages));
  assert(entries.has(""), `${label}: missing lockfile root package`);
  const paths = [...entries.keys()].sort();
  const aliases = new Map();
  const components = new Map();
  for (const path of paths) {
    const entry = entries.get(path);
    assert(isRecord(entry), `invalid package entry: ${prefixed(prefix, path) || "root"}`);
    assert(path === "" || (!path.startsWith("/") && !path.includes("\\") && !path.split("/").some(part => part === ".." || part === "." || part === "")),
      `invalid lockfile path: ${prefixed(prefix, path)}`);
    if (entry.link === true) {
      assert(prefix === "", `invalid workspace link: ${prefixed(prefix, path)}`);
      const name = packageNameFromPath(path);
      const target = entries.get(entry.resolved);
      assert(typeof entry.resolved === "string" && workspacePattern.test(entry.resolved) && isRecord(target) && target.link !== true && target.name === name,
        `invalid workspace link: ${path}`);
      aliases.set(path, entry.resolved);
    } else {
      components.set(prefixed(prefix, path), component(path, entry, prefix));
    }
  }
  const dependencies = [];
  const declaredEdges = new Map();
  const runtimeEdges = new Map();
  for (const path of paths) {
    if (aliases.has(path)) continue;
    const entry = entries.get(path);
    const full = prefixed(prefix, path);
    const edges = new Set();
    const runtime = new Set();
    for (const field of dependencyFields) {
      if (entry[field] === undefined) continue;
      assert(isRecord(entry[field]), `invalid ${field}: ${full || "root"}`);
      for (const [name, range] of Object.entries(entry[field])) {
        assert(namePattern.test(name) && typeof range === "string" && range !== "", `invalid dependency declaration: ${full || "root"}`);
        const location = dependencyLocation(entries, path, name);
        const canonical = location === undefined ? undefined : prefixed(prefix, aliases.get(location) ?? location);
        assert(canonical !== undefined && components.has(canonical), `unresolved ${field} dependency ${name} from ${full || "root"}`);
        edges.add(canonical);
        if (field !== "devDependencies") runtime.add(canonical);
      }
    }
    declaredEdges.set(full, edges);
    runtimeEdges.set(full, runtime);
    dependencies.push({ ref: ref(full), edges });
  }
  return { components, declaredEdges, runtimeEdges, dependencies };
}

const pythonHash = new Map([["sha256", "SHA-256"], ["sha384", "SHA-384"], ["sha512", "SHA-512"]]);
const pythonKey = name => name.toLowerCase().replace(/[-_.]+/g, "-");

function pythonComponent(pin) {
  const label = `${pin.path}: ${pin.name}`;
  assert(typeof pin.name === "string" && /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/.test(pin.name), `invalid Python package name: ${pin.path}`);
  assert(typeof pin.version === "string" && pin.version.trim() !== "", `missing version: ${label}`);
  assert(typeof pin.licence === "string" && pin.licence.trim() !== "" && pin.licence !== "unknown", `missing licence: ${label}`);
  const key = pythonKey(pin.name);
  return {
    type: "library",
    "bom-ref": `pypi:${pin.path}#${key}`,
    name: key,
    version: pin.version,
    purl: `pkg:pypi/${encodeURIComponent(key)}@${encodeURIComponent(pin.version)}`,
    licenses: [{ expression: pin.licence }],
    ...(pin.hashes?.length ? { hashes: pin.hashes.map(hash => {
      assert(pythonHash.has(hash.alg) && /^[0-9a-f]+$/.test(hash.content), `invalid hash: ${label}`);
      return { alg: pythonHash.get(hash.alg), content: hash.content };
    }) } : {}),
    properties: [
      { name: "bark:pypi:requirements-file", value: pin.path },
      { name: "bark:pypi:licence-source", value: pin.source },
    ],
  };
}

/**
 * @param lock the root npm v3 lockfile
 * @param extra { nested: [{ dir, lock }], python: [{ path, name, version, licence, source, hashes }] }
 *   from the combined-tree licence inspection; both default to empty.
 */
export function generateSBOM(lock, { nested = [], python = [] } = {}) {
  assert(isRecord(lock) && lock.lockfileVersion === 3 && isRecord(lock.packages), "expected npm lockfileVersion 3 with package inventory");
  assert(isRecord(lock.packages[""]), "missing lockfile root package");
  const graphs = [lockGraph(lock, "", "package-lock.json")];
  const nestedRoots = [];
  for (const { dir, lock: nestedLock, lockless } of [...nested].sort((a, b) => (a.dir < b.dir ? -1 : a.dir > b.dir ? 1 : 0))) {
    assert(typeof dir === "string" && dir !== "" && !workspacePattern.test(dir) && !dir.split("/").some(part => part === "" || part === "." || part === ".."),
      `invalid nested npm root: ${dir}`);
    const graph = lockGraph(nestedLock, dir, `${dir}/package-lock.json`);
    if (lockless === true) {
      // A nested root without a lock: its manifest declares no dependency.
      const top = nestedLock.packages[""];
      assert(Object.keys(nestedLock.packages).length === 1 && dependencyFields.every(field => top[field] === undefined),
        `${dir}: a nested npm root without a lock must declare no dependency`);
      graph.components.get(dir).properties.push({ name: "bark:npm:lock-status", value: "no-lock-no-dependencies" });
    }
    graphs.push(graph);
    nestedRoots.push(dir);
  }
  const components = new Map();
  const declaredEdges = new Map();
  const runtimeEdges = new Map();
  for (const graph of graphs) {
    for (const [path, value] of graph.components) {
      assert(!components.has(path), `duplicate component location: ${path}`);
      components.set(path, value);
    }
    for (const [path, edges] of graph.declaredEdges) declaredEdges.set(path, edges);
    for (const [path, edges] of graph.runtimeEdges) runtimeEdges.set(path, edges);
  }
  const sources = new Set(["", ...nestedRoots, ...[...components.keys()].filter(path => workspacePattern.test(path))]);
  attributeConsumers(components, declaredEdges, runtimeEdges, sources);
  const pythonComponents = python.map(pythonComponent);
  const pythonRefs = new Set();
  for (const value of pythonComponents) {
    assert(!pythonRefs.has(value["bom-ref"]), `duplicate Python pin: ${value["bom-ref"]}`);
    pythonRefs.add(value["bom-ref"]);
  }
  const dependencies = [];
  for (const graph of graphs) {
    for (const { ref: from, edges } of graph.dependencies) {
      const graphEdges = new Set([...edges].map(ref));
      if (from === ref("")) {
        // The metadata application denotes the whole monorepo, including
        // workspace members, nested npm roots and Python requirement pins.
        for (const member of components.keys()) if (workspacePattern.test(member)) graphEdges.add(ref(member));
        for (const dir of nestedRoots) graphEdges.add(ref(dir));
        for (const pythonRef of pythonRefs) graphEdges.add(pythonRef);
      }
      dependencies.push({ ref: from, dependsOn: [...graphEdges].sort() });
    }
  }
  for (const value of pythonComponents) dependencies.push({ ref: value["bom-ref"], dependsOn: [] });
  const root = components.get("");
  assert(root !== undefined, "missing root component");
  return {
    $schema: "http://cyclonedx.org/schema/bom-1.5.schema.json",
    bomFormat: "CycloneDX",
    specVersion: "1.5",
    version: 1,
    metadata: { component: root },
    components: [...[...components.entries()].filter(([path]) => path !== "").map(([, value]) => value), ...pythonComponents],
    dependencies,
  };
}

/** Build fully before writing; publish via rename so failed generation cannot leave partial JSON. */
export function writeSBOM(lock, outputDirectory, extra = {}) {
  const sbom = generateSBOM(lock, extra);
  const rendered = JSON.stringify(sbom, null, 2) + "\n";
  mkdirSync(outputDirectory, { recursive: true });
  assert(lstatSync(outputDirectory).isDirectory(), "SBOM output directory must not be a symlink");
  const temporary = mkdtempSync(join(outputDirectory, ".sbom-"));
  try {
    const pending = join(temporary, OUT);
    writeFileSync(pending, rendered, { flag: "wx" });
    renameSync(pending, join(outputDirectory, OUT));
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
  return sbom;
}

function main() {
  if (process.argv.length !== 2) {
    console.error("usage: node scripts/sbom.mjs");
    process.exitCode = 2;
    return;
  }
  try {
    const { lock } = checkLockfile(ROOT);
    const extra = combinedDependencies(ROOT);
    const sbom = writeSBOM(lock, join(ROOT, "dist"), extra);
    console.log(`wrote dist/${OUT}: ${sbom.components.length + 1} components (including root, ${extra.nested.length} nested npm roots, `
      + `${extra.python.length} Python pins), ${sbom.dependencies.length} dependency records`);
  } catch (error) {
    console.error("SBOM generation failed: " + error.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
