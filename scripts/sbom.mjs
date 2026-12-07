#!/usr/bin/env node
/** Generate an offline CycloneDX 1.5 JSON inventory from the npm v3 lockfile. */
import { lstatSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { checkLockfile } from "./lockfile-check.mjs";
import { dependencyLocation } from "./supply-chain-inventory.mjs";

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

function component(path, entry) {
  const workspace = workspacePattern.test(path);
  const root = path === "";
  const name = entry.name ?? (root || workspace ? undefined : packageNameFromPath(path));
  assert(typeof name === "string" && namePattern.test(name), `missing or invalid package name: ${path || "root"}`);
  assert(typeof entry.version === "string" && entry.version.trim() !== "", `missing version: ${path || "root"}`);
  assert(typeof entry.license === "string" && entry.license.trim() !== "", `missing licence: ${path || "root"}`);
  const parts = name.split("/");
  const qualified = parts.map(encodeURIComponent).join("/");
  return {
    type: root ? "application" : "library",
    "bom-ref": ref(path),
    ...(parts.length === 2 ? { group: parts[0] } : {}),
    name: parts.at(-1),
    version: entry.version,
    purl: `pkg:npm/${qualified}@${encodeURIComponent(entry.version)}`,
    licenses: [{ expression: entry.license }],
    ...(!root && !workspace ? { hashes: sriHashes(entry.integrity, path) } : {}),
    properties: [
      { name: "bark:npm:lockfile-path", value: path || "." },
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
function attributeConsumers(components, declaredEdges, runtimeEdges) {
  const consumers = new Set();
  for (const source of components.keys()) {
    if (source !== "" && !workspacePattern.test(source)) continue;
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

export function generateSBOM(lock) {
  assert(isRecord(lock) && lock.lockfileVersion === 3 && isRecord(lock.packages), "expected npm lockfileVersion 3 with package inventory");
  const entries = new Map(Object.entries(lock.packages));
  assert(entries.has(""), "missing lockfile root package");
  const paths = [...entries.keys()].sort();
  const aliases = new Map();
  const components = new Map();
  for (const path of paths) {
    const entry = entries.get(path);
    assert(isRecord(entry), `invalid package entry: ${path || "root"}`);
    assert(path === "" || (!path.startsWith("/") && !path.includes("\\") && !path.split("/").some(part => part === ".." || part === "." || part === "")),
      `invalid lockfile path: ${path}`);
    if (entry.link === true) {
      const name = packageNameFromPath(path);
      const target = entries.get(entry.resolved);
      assert(typeof entry.resolved === "string" && workspacePattern.test(entry.resolved) && isRecord(target) && target.link !== true && target.name === name,
        `invalid workspace link: ${path}`);
      aliases.set(path, entry.resolved);
    } else {
      components.set(path, component(path, entry));
    }
  }
  const dependencies = [];
  const declaredEdges = new Map();
  const runtimeEdges = new Map();
  for (const [path] of components) {
    const entry = entries.get(path);
    const edges = new Set();
    const runtime = new Set();
    for (const field of dependencyFields) {
      if (entry[field] === undefined) continue;
      assert(isRecord(entry[field]), `invalid ${field}: ${path || "root"}`);
      for (const [name, range] of Object.entries(entry[field])) {
        assert(namePattern.test(name) && typeof range === "string" && range !== "", `invalid dependency declaration: ${path || "root"}`);
        const location = dependencyLocation(entries, path, name);
        const canonical = aliases.get(location) ?? location;
        assert(components.has(canonical), `unresolved ${field} dependency ${name} from ${path || "root"}`);
        edges.add(canonical);
        if (field !== "devDependencies") runtime.add(canonical);
      }
    }
    declaredEdges.set(path, edges);
    runtimeEdges.set(path, runtime);
    const graphEdges = new Set([...edges].map(ref));
    if (path === "") {
      // The metadata application denotes the whole monorepo, including workspace members.
      for (const member of components.keys()) if (workspacePattern.test(member)) graphEdges.add(ref(member));
    }
    dependencies.push({ ref: ref(path), dependsOn: [...graphEdges].sort() });
  }
  attributeConsumers(components, declaredEdges, runtimeEdges);
  const root = components.get("");
  assert(root !== undefined, "missing root component");
  return {
    $schema: "http://cyclonedx.org/schema/bom-1.5.schema.json",
    bomFormat: "CycloneDX",
    specVersion: "1.5",
    version: 1,
    metadata: { component: root },
    components: [...components.entries()].filter(([path]) => path !== "").map(([, value]) => value),
    dependencies,
  };
}

/** Build fully before writing; publish via rename so failed generation cannot leave partial JSON. */
export function writeSBOM(lock, outputDirectory) {
  const sbom = generateSBOM(lock);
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
    const sbom = writeSBOM(lock, join(ROOT, "dist"));
    console.log(`wrote dist/${OUT}: ${sbom.components.length + 1} components (including root), ${sbom.dependencies.length} dependency records`);
  } catch (error) {
    console.error("SBOM generation failed: " + error.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
