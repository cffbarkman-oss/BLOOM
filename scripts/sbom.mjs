#!/usr/bin/env node
/**
 * Generate an offline CycloneDX 1.5 JSON inventory from the npm v3 lockfile,
 * plus every nested npm root and Python requirement file of the combined tree
 * (owner pick O7). Missing or malformed licence, name, version and lockfile
 * data fails closed. Components are ordered by purl, so the same
 * inventory always renders the same bytes whatever order it is supplied in.
 */
import { lstatSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { checkLockfile } from "./lockfile-check.mjs";
import { dependencyLocation } from "./supply-chain-inventory.mjs";
import { ALLOWED_LICENCES, combinedDependencies, OWN_LICENCE, OWN_NESTED_ROOTS } from "./licence-check.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const OUT = "sbom.cdx.json";
// No scope or name starts with a dot, so "." and ".." are never package names.
const namePattern = /^(?:@[a-z0-9_-][a-z0-9._-]*\/)?[a-z0-9_-][a-z0-9._-]*$/i;
// Semantic Versioning 2.0.0 (npm) and PEP 440 appendix B (Python).
const semverPattern = new RegExp("^(?:0|[1-9]\\d*)\\.(?:0|[1-9]\\d*)\\.(?:0|[1-9]\\d*)"
  + "(?:-(?:0|[1-9]\\d*|\\d*[a-z-][0-9a-z-]*)(?:\\.(?:0|[1-9]\\d*|\\d*[a-z-][0-9a-z-]*))*)?"
  + "(?:\\+[0-9a-z-]+(?:\\.[0-9a-z-]+)*)?$", "i");
const pep440Pattern = new RegExp("^v?(?:\\d+!)?\\d+(?:\\.\\d+)*"
  + "(?:[-_.]?(?:alpha|a|beta|b|preview|pre|c|rc)[-_.]?\\d*)?"
  + "(?:-\\d+|[-_.]?(?:post|rev|r)[-_.]?\\d*)?(?:[-_.]?dev[-_.]?\\d*)?"
  + "(?:\\+[a-z0-9]+(?:[-_.][a-z0-9]+)*)?$", "i");
const workspacePattern = /^(?:packages|apps)\/[a-z0-9._-]+$/i;
const dependencyFields = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];
const hashAlgorithms = new Map([["sha1", ["SHA-1", 20]], ["sha256", ["SHA-256", 32]],
  ["sha384", ["SHA-384", 48]], ["sha512", ["SHA-512", 64]]]);
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const ref = path => path === "" ? "npm:root" : `npm:${path}`;
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const isText = value => typeof value === "string" && value.trim() !== "";
// Code unit order: locale collation could differ between machines.
const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
// A clean relative path: no leading slash, no empty or dot segment, and no
// backslash or control character.
const isRelativePath = value => typeof value === "string" && !/[\\\u0000-\u001f\u007f]/.test(value)
  && !value.split("/").some(part => part === "" || part === "." || part === "..");
// encodeURIComponent leaves "!" bare, but a purl must escape it (PEP 440 epochs).
const purlPart = value => encodeURIComponent(value).replaceAll("!", "%21");

function requireVersion(version, pattern, label) {
  assert(isText(version), `missing version: ${label}`);
  assert(pattern.test(version), `invalid version: ${label}`);
}

// The licence gate's exact allow-list is the only source of accepted values, so
// "unknown", "NOASSERTION", "SEE LICENSE IN x", a misspelt identifier or an
// unreviewed expression is refused rather than published as an SPDX expression.
function requireLicence(licence, label) {
  assert(isText(licence) && licence !== "unknown", `missing licence: ${label}`);
  assert(ALLOWED_LICENCES.has(licence), `malformed or unlisted licence: ${label}`);
}

function packageNameFromPath(path) {
  const match = path.match(/(?:^|\/)node_modules\/((?:@[a-z0-9._-]+\/)?[a-z0-9._-]+)$/i);
  assert(match !== null && namePattern.test(match[1]), `invalid npm package location: ${path}`);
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
  // Derived even when the entry names itself: a package outside node_modules is refused.
  const located = root || workspace ? undefined : packageNameFromPath(path);
  const name = entry.name === undefined ? located : entry.name;
  assert(typeof name === "string" && namePattern.test(name), `missing or invalid package name: ${label}`);
  requireVersion(entry.version, semverPattern, label);
  // npm's "UNLICENSED" (Bark's own private manifests, owner pick Q26 A) is
  // accepted only for own local source, never for a registry package. It is not
  // an SPDX expression, so it is recorded as a named licence.
  const own = prefix === "" ? root || workspace : root && OWN_NESTED_ROOTS.includes(prefix);
  const unlicensed = own && entry.license === OWN_LICENCE;
  if (!unlicensed) requireLicence(entry.license, label);
  const parts = name.split("/");
  const qualified = parts.map(purlPart).join("/");
  return {
    type: root ? "application" : "library",
    "bom-ref": ref(full),
    ...(parts.length === 2 ? { group: parts[0] } : {}),
    name: parts.at(-1),
    version: entry.version,
    purl: `pkg:npm/${qualified}@${purlPart(entry.version)}`,
    licenses: [unlicensed ? { license: { name: OWN_LICENCE } } : { expression: entry.license }],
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
  // v3 has one package inventory. A v1/v2 tree beside it would go unread.
  assert(lock.dependencies === undefined, `${label}: unsupported lockfile schema, unexpected legacy dependency tree`);
  const entries = new Map(Object.entries(lock.packages));
  assert(entries.has(""), `${label}: missing lockfile root package`);
  const paths = [...entries.keys()].sort();
  const aliases = new Map();
  const components = new Map();
  for (const path of paths) {
    const entry = entries.get(path);
    assert(isRecord(entry), `invalid package entry: ${prefixed(prefix, path) || "root"}`);
    assert(path === "" || isRelativePath(path),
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
        assert(namePattern.test(name) && isText(range), `invalid dependency declaration: ${full || "root"}`);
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
  assert(isRecord(pin) && isRelativePath(pin.path), "invalid Python requirements file path");
  const label = `${pin.path}: ${pin.name}`;
  assert(typeof pin.name === "string" && /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/.test(pin.name), `invalid Python package name: ${pin.path}`);
  requireVersion(pin.version, pep440Pattern, label);
  requireLicence(pin.licence, label);
  assert(typeof pin.source === "string" && /^https:\/\/\S+$/.test(pin.source), `missing licence source: ${label}`);
  const key = pythonKey(pin.name);
  assert(pin.hashes === undefined || Array.isArray(pin.hashes), `invalid hash: ${label}`);
  // One digest per released file; pip accepts them in any order.
  const hashes = (pin.hashes ?? []).map(hash => {
    assert(isRecord(hash) && pythonHash.has(hash.alg) && typeof hash.content === "string" && /^[0-9a-f]+$/.test(hash.content)
      && hash.content.length === hashAlgorithms.get(hash.alg)[1] * 2, `invalid hash: ${label}`);
    return { alg: pythonHash.get(hash.alg), content: hash.content };
  }).sort((a, b) => compareText(a.alg, b.alg) || compareText(a.content, b.content))
    .filter((hash, index, all) => index === 0 || hash.alg !== all[index - 1].alg || hash.content !== all[index - 1].content);
  return {
    type: "library",
    "bom-ref": `pypi:${pin.path}#${key}`,
    name: key,
    version: pin.version,
    purl: `pkg:pypi/${purlPart(key)}@${purlPart(pin.version)}`,
    licenses: [{ expression: pin.licence }],
    ...(hashes.length > 0 ? { hashes } : {}),
    properties: [
      { name: "bark:pypi:requirements-file", value: pin.path },
      { name: "bark:pypi:licence-source", value: pin.source },
    ],
  };
}

const compareComponents = (a, b) => compareText(a.purl, b.purl) || compareText(a.name, b.name)
  || compareText(a.version, b.version) || compareText(a["bom-ref"], b["bom-ref"]);

/**
 * Components are sorted by purl, name, version and then bom-ref; dependency
 * records by bom-ref. Every location is listed once: a repeated nested root,
 * requirement pin or bom-ref is refused, never merged, because two records for
 * one location can disagree.
 * @param lock the root npm v3 lockfile
 * @param extra { nested: [{ dir, lock }], python: [{ path, name, version, licence, source, hashes }] }
 *   from the combined-tree licence inspection; both default to empty.
 */
export function generateSBOM(lock, { nested = [], python = [] } = {}) {
  assert(isRecord(lock) && lock.lockfileVersion === 3 && isRecord(lock.packages), "expected npm lockfileVersion 3 with package inventory");
  assert(isRecord(lock.packages[""]), "missing lockfile root package");
  assert(Array.isArray(nested) && Array.isArray(python), "expected arrays of nested npm roots and Python pins");
  for (const item of nested) {
    const dir = isRecord(item) ? item.dir : undefined;
    assert(isRelativePath(dir) && !workspacePattern.test(dir) && !dir.split("/").includes("node_modules"),
      `invalid nested npm root: ${dir}`);
  }
  const graphs = [lockGraph(lock, "", "package-lock.json")];
  const nestedRoots = [];
  for (const { dir, lock: nestedLock, lockless } of [...nested].sort((a, b) => compareText(a.dir, b.dir))) {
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
  dependencies.sort((a, b) => compareText(a.ref, b.ref));
  for (let index = 1; index < dependencies.length; index++) {
    assert(dependencies[index].ref !== dependencies[index - 1].ref, `duplicate component reference: ${dependencies[index].ref}`);
  }
  const root = components.get("");
  assert(root !== undefined, "missing root component");
  return {
    $schema: "http://cyclonedx.org/schema/bom-1.5.schema.json",
    bomFormat: "CycloneDX",
    specVersion: "1.5",
    version: 1,
    metadata: { component: root },
    components: [...[...components.entries()].filter(([path]) => path !== "").map(([, value]) => value), ...pythonComponents].sort(compareComponents),
    dependencies,
  };
}

// Nothing may redirect the write: no "..", and every existing component of the
// path is a real directory. Parents count too: creating "link/dist"
// would write wherever "link" points.
function requireOutputDirectory(outputDirectory) {
  assert(isText(outputDirectory), "SBOM output directory required");
  assert(!outputDirectory.split(/[\\/]/).includes(".."), "SBOM output directory must not contain '..'");
  const chain = [resolve(outputDirectory)];
  while (dirname(chain[0]) !== chain[0]) chain.unshift(dirname(chain[0]));
  for (const path of chain) {
    const info = lstatSync(path, { throwIfNoEntry: false });
    if (info === undefined) return; // Nothing below an absent component exists; mkdir creates it.
    assert(!info.isSymbolicLink(), `SBOM output directory must not be a symlink or sit below one: ${path}`);
    assert(info.isDirectory(), `SBOM output directory must be a real directory: ${path}`);
  }
}

/** Build fully before writing; publish via rename so failed generation cannot leave partial JSON. */
export function writeSBOM(lock, outputDirectory, extra = {}) {
  const sbom = generateSBOM(lock, extra);
  const rendered = JSON.stringify(sbom, null, 2) + "\n";
  requireOutputDirectory(outputDirectory);
  const target = lstatSync(join(outputDirectory, OUT), { throwIfNoEntry: false });
  assert(target === undefined || target.isFile(), `SBOM output must be a regular file, not a symlink or directory: ${OUT}`);
  mkdirSync(outputDirectory, { recursive: true });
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
