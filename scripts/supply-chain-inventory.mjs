// Local package/lock inventory shared by the offline supply-chain gates.
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { pathToFileURL } from "node:url";

export const DEPENDENCY_FIELDS = ["dependencies", "optionalDependencies", "peerDependencies", "devDependencies"];
const PACKAGE_NAME = /^(?:@[a-z0-9._-]+\/)?[a-z0-9_-][a-z0-9._-]*$/;
const VERSION = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

export function readJson(root, path) {
  const physical = join(root, path);
  if (!lstatSync(physical).isFile()) throw new Error(path + ": expected a regular JSON file");
  const value = JSON.parse(readFileSync(physical, "utf8"));
  if (!isRecord(value)) throw new Error(path + ": expected a JSON object");
  return value;
}

export function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function packageIdentity(manifest, path) {
  if (typeof manifest.name !== "string" || !PACKAGE_NAME.test(manifest.name)) throw new Error(path + ": invalid package name");
  if (typeof manifest.version !== "string" || !VERSION.test(manifest.version)) throw new Error(path + ": invalid package version");
}

export function dependencyMap(manifest, field, path) {
  const deps = manifest[field] === undefined ? {} : manifest[field];
  if (!isRecord(deps)) throw new Error(path + ": invalid " + field);
  for (const [name, spec] of Object.entries(deps)) {
    if (!PACKAGE_NAME.test(name) || typeof spec !== "string" || spec.trim() === "") throw new Error(path + ": invalid " + field + " entry");
  }
  return deps;
}

// The existing @bark/frontier package is a recon-owned interface seam.
export function isImplementationWorkspace(path) {
  return /^packages\/frontier-[^/]+$/.test(path) || /^apps\/[^/]+$/.test(path);
}

export function loadWorkspace(root) {
  const manifests = new Map([["", readJson(root, "package.json")]]);
  const main = manifests.get("");
  const layout = JSON.stringify(main.workspaces);
  if (!['["packages/*"]', '["packages/*","apps/*"]'].includes(layout)) throw new Error("unsupported workspace layout");
  for (const base of ["packages", "apps"]) {
    if (base === "apps" && !existsSync(join(root, base))) continue;
    if (!lstatSync(join(root, base)).isDirectory()) throw new Error(base + ": expected a real workspace directory");
    for (const entry of readdirSync(join(root, base), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const dir = base + "/" + entry.name;
      if (entry.isSymbolicLink()) throw new Error(dir + ": invalid workspace directory");
      if (!existsSync(join(root, dir, "package.json"))) continue;
      if (!entry.isDirectory() || !/^[a-z0-9_-]+$/.test(entry.name)) throw new Error(dir + ": invalid workspace directory");
      if (!main.workspaces.includes(base + "/*")) throw new Error(dir + ": app must be registered in the root npm workspaces");
      manifests.set(dir, readJson(root, dir + "/package.json"));
    }
  }
  const workspaces = new Map();
  for (const [path, manifest] of manifests) {
    packageIdentity(manifest, path || "package.json");
    if (workspaces.has(manifest.name) || (path !== "" && manifest.name === main.name)) throw new Error(path + ": duplicate package name");
    if (path !== "") workspaces.set(manifest.name, path);
  }
  return { manifests, workspaces };
}

// Resolve a lockfile edge at its physical npm location, including nested copies.
export function dependencyLocation(entries, from, name) {
  let directory = from;
  while (true) {
    if (posix.basename(directory) !== "node_modules") {
      const candidate = posix.join(directory, "node_modules", name);
      if (entries.has(candidate)) return candidate;
    }
    if (directory === "") return undefined;
    const parent = posix.dirname(directory);
    directory = parent === "." ? "" : parent;
  }
}

export function readLock(root) {
  const lock = readJson(root, "package-lock.json");
  if (lock.lockfileVersion !== 3 || !isRecord(lock.packages) || !isRecord(lock.packages[""])) {
    throw new Error("package-lock.json: expected npm lockfile v3 package inventory");
  }
  return lock;
}

// A package path is a real npm install path: root or workspace node_modules plus
// any number of nested node_modules boundaries. Never resolve arbitrary lock paths.
export function installedName(path, manifests) {
  const parts = path.split("/node_modules/");
  if (parts.length === 1) return path.startsWith("node_modules/") && PACKAGE_NAME.test(path.slice(13)) ? path.slice(13) : undefined;
  const start = parts.shift();
  if (start.startsWith("node_modules/")) {
    if (!PACKAGE_NAME.test(start.slice(13))) return undefined;
  } else if (start === "" || !manifests.has(start)) {
    return undefined;
  }
  if (!parts.every((part) => PACKAGE_NAME.test(part))) return undefined;
  return parts.at(-1);
}

// Enumerate the actual npm hierarchy, including scopes and nested dependencies.
// Workspace links are examined without recursing into the same directory twice.
export function loadInstalled(root, manifests, workspaces) {
  const installed = new Map();
  const scan = (base) => {
    const modules = join(root, base, "node_modules");
    if (!existsSync(modules)) return;
    if (!lstatSync(modules).isDirectory()) throw new Error(base + "/node_modules: expected a directory");
    const add = (name) => {
      const path = (base ? base + "/" : "") + "node_modules/" + name;
      const physical = join(root, path);
      const entry = lstatSync(physical);
      if (!PACKAGE_NAME.test(name) || (!entry.isDirectory() && !entry.isSymbolicLink())) throw new Error(path + ": invalid installed package");
      const target = workspaces.get(name);
      if (entry.isSymbolicLink()) {
        if (base !== "" || target === undefined || realpathSync(physical) !== realpathSync(join(root, target))) throw new Error(path + ": unexpected package link");
      } else if (target !== undefined) {
        throw new Error(path + ": expected workspace link");
      }
      const manifest = readJson(root, path + "/package.json");
      packageIdentity(manifest, path);
      if (manifest.name !== name) throw new Error(path + ": installed package name mismatch");
      installed.set(path, { manifest, link: entry.isSymbolicLink() });
      if (!entry.isSymbolicLink()) scan(path);
    };
    for (const name of readdirSync(modules).sort()) {
      if (name === ".bin" || name === ".package-lock.json") continue;
      if (name.startsWith("@")) {
        const scope = join(modules, name);
        if (!lstatSync(scope).isDirectory()) throw new Error(name + ": invalid npm scope");
        for (const member of readdirSync(scope).sort()) add(name + "/" + member);
      } else {
        add(name);
      }
    }
  };
  scan("");
  for (const path of manifests.keys()) if (path !== "") scan(path);
  return installed;
}

export function document(root, path, content, check) {
  if (check) {
    if (!existsSync(join(root, path)) || readFileSync(join(root, path), "utf8") !== content) {
      throw new Error(path + ": stale or missing; run the generator without --check and review the result");
    }
  } else {
    writeFileSync(join(root, path), content);
  }
}

export function runCli(url, action) {
  if (!process.argv[1] || url !== pathToFileURL(process.argv[1]).href) return;
  try {
    const args = process.argv.slice(2);
    if (args.length > 1 || (args.length === 1 && args[0] !== "--check")) throw new Error("usage: script [--check]");
    action(process.cwd(), args.includes("--check"));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
