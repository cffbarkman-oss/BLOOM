// Local diagnostics only. No package installation, validator launch, data
// contents, network probes, remote configuration or wallet inspection.
import { spawnSync } from "node:child_process";
import {
  accessSync, closeSync, constants, fstatSync, lstatSync, openSync,
  readSync, readdirSync, statSync,
} from "node:fs";
import { delimiter, dirname, isAbsolute, join, parse, resolve, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";

export interface DoctorCheck {
  readonly id: string;
  readonly state: "ok" | "warn" | "fail";
  readonly detail: string;
  readonly hint: string;
}
export interface DoctorReport {
  readonly synthetic: boolean;
  readonly checks: readonly DoctorCheck[];
}
export interface DoctorOptions {
  readonly synthetic?: boolean;
  readonly nodeVersion?: string;
  /** Validator PATH override, not a Git executable override. */
  readonly path?: string;
  readonly validatorBin?: string | null;
  readonly dataDir?: string | null;
}

type RecordValue = Record<string, unknown>;
const record = (value: unknown): value is RecordValue =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const errorCode = (error: unknown): string | undefined =>
  typeof error === "object" && error !== null && "code" in error && typeof error.code === "string" ? error.code : undefined;
function row(id: string, state: DoctorCheck["state"], detail: string, hint: string): DoctorCheck {
  return { id, state, detail, hint };
}

/** All repository manifests are regular, bounded files at known paths. Parent
 * symlinks, aliases and special files must never redirect a diagnostic read. */
function readManifest(root: string, name: string): RecordValue {
  let path = root;
  if (!lstatSync(root).isDirectory()) throw new Error("manifest root unavailable");
  const parts = name.split("/");
  for (const part of parts.slice(0, -1)) {
    path = join(path, part);
    if (!lstatSync(path).isDirectory()) throw new Error("manifest parent unavailable");
  }
  path = join(path, parts.at(-1)!);
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 16 * 1024 * 1024) throw new Error("manifest unavailable");
    const bytes = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, null);
      if (count === 0) break;
      offset += count;
    }
    const final = fstatSync(fd);
    if (offset !== stat.size || final.size !== stat.size || final.mtimeMs !== stat.mtimeMs) throw new Error("manifest changed");
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, offset)));
    if (!record(value)) throw new Error("invalid manifest");
    return value;
  } finally {
    closeSync(fd);
  }
}

type Version = readonly [number, number, number];
const VERSION = /^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/;
function version(value: unknown): Version | null {
  if (typeof value !== "string") return null;
  const match = VERSION.exec(value);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}
function compare(a: Version, b: Version): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

/** Deliberately support the repository's numeric range grammar (stable
 * versions, exact/caret/tilde, conjunction of explicit comparator bounds).
 * An unsupported future syntax is unknown, never silently compatible. */
function satisfies(actual: Version, range: unknown): boolean | null {
  if (typeof range !== "string" || range.length > 128 || range.trim() === "") return null;
  let compatible = true;
  for (const token of range.trim().split(/\s+/)) {
    const match = /^(>=|<=|>|<|=|\^|~)?(0|[1-9]\d{0,7})(?:\.(0|[1-9]\d{0,7}))?(?:\.(0|[1-9]\d{0,7}))?$/.exec(token);
    if (!match) return null;
    const op = match[1] ?? "=";
    const major = Number(match[2]);
    const minor = Number(match[3] ?? "0");
    const patch = Number(match[4] ?? "0");
    const minimum: Version = [major, minor, patch];
    const order = compare(actual, minimum);
    // Comparator partials use semver's x-range interval semantics.
    const next: Version = match[3] === undefined ? [major + 1, 0, 0] :
      match[4] === undefined ? [major, minor + 1, 0] : [major, minor, patch + 1];
    const partial = match[4] === undefined;
    let upper: Version;
    switch (op) {
      case ">=": compatible &&= order >= 0; break;
      case ">": compatible &&= partial ? compare(actual, next) >= 0 : order > 0; break;
      case "<": compatible &&= order < 0; break;
      case "<=": compatible &&= partial ? compare(actual, next) < 0 : order <= 0; break;
      case "=": compatible &&= partial ? order >= 0 && compare(actual, next) < 0 : order === 0; break;
      case "~":
        upper = match[3] === undefined ? [major + 1, 0, 0] : [major, minor + 1, 0];
        compatible &&= order >= 0 && compare(actual, upper) < 0; break;
      case "^":
        upper = major > 0 || match[3] === undefined ? [major + 1, 0, 0] :
          minor > 0 || match[4] === undefined ? [major, minor + 1, 0] : [major, minor, patch + 1];
        compatible &&= order >= 0 && compare(actual, upper) < 0; break;
      default: return null;
    }
  }
  return compatible;
}

function nodeCheck(manifest: RecordValue | null, current: string): DoctorCheck {
  const actual = version(current);
  const range = record(manifest?.engines) ? manifest.engines.node : undefined;
  const result = actual === null ? null : satisfies(actual, range);
  if (result === null) return row("node", "fail", "Node or package.json engines.node is unavailable or unsupported.",
    "Use a stable Node release matching the repository engines declaration; inspect package.json locally.");
  return row("node", result ? "ok" : "fail",
    "Node " + actual!.join(".") + (result ? " satisfies " : " does not satisfy ") + (range as string).trim().split(/\s+/).join(" ") + ".",
    result ? "No change needed." : "Switch to a Node version within package.json engines.node.");
}

function originCheck(root: string): DoctorCheck {
  try {
    // Never let Git discover an enclosing repository. Worktree .git pointer
    // files are normal. Do not read remote config or invoke network commands.
    const git = lstatSync(join(root, ".git"));
    if (!git.isFile() && !git.isDirectory()) throw new Error("not a checkout");
    const result = spawnSync("git", [
      "-C", root, "-c", "protocol.allow=never", "rev-parse", "--verify", "--quiet",
      "refs/remotes/origin/main^{commit}",
    ], {
      env: {
        PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
        GIT_OPTIONAL_LOCKS: "0", GIT_ALLOW_PROTOCOL: "", GIT_NO_LAZY_FETCH: "1", GIT_NO_REPLACE_OBJECTS: "1", GIT_TERMINAL_PROMPT: "0",
      },
      stdio: "ignore", timeout: 5_000,
    });
    if (result.status === 0) return row("origin-main", "ok", "Local origin/main resolves to a commit.",
      "No change needed for ref presence; remote freshness is not checked.");
  } catch { /* absent/unusable is not a successful check */ }
  return row("origin-main", "fail", "Local origin/main commit is missing or unverifiable.",
    "Have the runner populate origin/main before secret-scan and OpenAPI gates; rerun doctor.");
}

const NAME = /^(?:@[a-z0-9._-]+\/)?[a-z0-9_-][a-z0-9._-]*$/;
const WORKSPACE_PATH = /^(?:apps|packages)\/[a-z0-9_-]+$/;
function installedName(path: string, workspaces: Map<string, RecordValue>): string | null {
  const parts = path.split("/node_modules/");
  const first = parts.shift()!;
  if (first.startsWith("node_modules/")) {
    if (!NAME.test(first.slice("node_modules/".length))) return null;
    parts.unshift(first.slice("node_modules/".length));
  } else if (!workspaces.has(first)) return null;
  return parts.length > 0 && parts.every(part => NAME.test(part)) ? parts.at(-1)! : null;
}
const dependencyFields = ["dependencies", "devDependencies", "optionalDependencies"] as const;

function dependencyMap(value: unknown): Record<string, string> {
  if (value === undefined) return {};
  if (!record(value) || !Object.entries(value).every(([name, spec]) =>
    NAME.test(name) && typeof spec === "string" && spec.trim() !== "" &&
    /^[a-zA-Z0-9*.^~<>=+| -]+$/.test(spec) && !/\.(?:tgz|tar|gz|git)$/i.test(spec.trim()) &&
    spec.trim() !== "." && spec.trim() !== "..")) throw new Error("invalid dependency map");
  return value as Record<string, string>;
}
function manifestMatches(declared: RecordValue, locked: RecordValue): boolean {
  if (!NAME.test(typeof declared.name === "string" ? declared.name : "") || version(declared.version) === null) return false;
  if (declared.name !== locked.name || declared.version !== locked.version || declared.license !== locked.license ||
      locked.link !== undefined || locked.resolved !== undefined || locked.integrity !== undefined) return false;
  if (!allowedDependencyMetadata(declared) || !allowedDependencyMetadata(locked)) return false;
  for (const field of [...dependencyFields, "peerDependencies"] as const) {
    if (!isDeepStrictEqual(dependencyMap(declared[field]), dependencyMap(locked[field]))) return false;
  }
  for (const field of ["engines", "workspaces", "peerDependenciesMeta"] as const) {
    if (!isDeepStrictEqual(declared[field], locked[field])) return false;
  }
  return true;
}

function allowedDependencyMetadata(item: RecordValue): boolean {
  if (item.overrides !== undefined) return false;
  for (const field of ["bundleDependencies", "bundledDependencies"]) {
    if (item[field] !== undefined && item[field] !== false && !isDeepStrictEqual(item[field], [])) return false;
  }
  for (const field of [...dependencyFields, "peerDependencies"] as const) dependencyMap(item[field]);
  return true;
}
function integrityValid(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const match = /^sha512-([A-Za-z0-9+/]{86}==)$/.exec(value);
  if (!match) return false;
  const bytes = Buffer.from(match[1], "base64");
  return bytes.length === 64 && bytes.toString("base64") === match[1];
}

function discoverWorkspaces(root: string, manifest: RecordValue): Map<string, RecordValue> {
  if (!Array.isArray(manifest.workspaces) || manifest.workspaces.length === 0) throw new Error("workspaces unavailable");
  const discovered = new Map<string, RecordValue>();
  const patterns = new Set<string>();
  for (const entry of manifest.workspaces) {
    if (entry !== "packages/*" && entry !== "apps/*") throw new Error("unsupported workspace pattern");
    if (patterns.has(entry)) throw new Error("duplicate workspace pattern");
    patterns.add(entry);
    const prefix = entry.split("/")[0];
    if (!lstatSync(join(root, prefix)).isDirectory()) throw new Error("workspace directory unavailable");
    for (const child of readdirSync(join(root, prefix), { withFileTypes: true })) {
      const relative = prefix + "/" + child.name;
      if (child.isSymbolicLink()) throw new Error("aliased workspace");
      if (!child.isDirectory()) continue;
      // npm workspace glob selects directories with a manifest, not every directory.
      try { lstatSync(join(root, relative, "package.json")); }
      catch (error) {
        if (errorCode(error) === "ENOENT") continue;
        throw error;
      }
      if (!WORKSPACE_PATH.test(relative)) throw new Error("unsupported workspace path");
      discovered.set(relative, readManifest(root, relative + "/package.json"));
    }
  }
  return discovered;
}

function lockCheck(root: string, manifest: RecordValue | null): DoctorCheck {
  const hint = "Restore synchronized package manifests and package-lock.json; run npm ci in the approved setup separately.";
  try {
    const lock = readManifest(root, "package-lock.json");
    if (!manifest || lock.lockfileVersion !== 3 || lock.name !== manifest.name || lock.version !== manifest.version ||
        !record(lock.packages)) throw new Error("lockfile root mismatch");
    const packages = lock.packages;
    if (!record(packages[""]) || !manifestMatches(manifest, packages[""])) throw new Error("lockfile root entry mismatch");
    const workspaces = discoverWorkspaces(root, manifest);
    const names = new Set<string>([String(manifest.name)]);
    for (const [path, declared] of workspaces) {
      const locked = packages[path];
      if (!record(locked) || !manifestMatches(declared, locked) || typeof declared.name !== "string" ||
          names.has(declared.name)) throw new Error("workspace dependency mismatch");
      names.add(declared.name);
      const link = packages["node_modules/" + declared.name];
      if (!isDeepStrictEqual(link, { link: true, resolved: path })) throw new Error("workspace link mismatch");
    }
    const entries = new Map<string, RecordValue>();
    for (const [path, item] of Object.entries(packages)) {
      if (!record(item)) throw new Error("invalid package entry");
      if (path === "" || workspaces.has(path)) {
        entries.set(path, item);
        continue;
      }
      const name = installedName(path, workspaces);
      if (name === null) throw new Error("unknown lockfile path");
      if (item.link === true) {
        if (typeof item.resolved !== "string" || !workspaces.has(item.resolved) ||
            path !== "node_modules/" + workspaces.get(item.resolved)!.name ||
            !isDeepStrictEqual(item, { resolved: item.resolved, link: true })) throw new Error("unknown package link");
      } else {
        if (names.has(name) || item.link !== undefined || item.inBundle ||
            (item.name !== undefined && item.name !== name) || version(item.version) === null ||
            !integrityValid(item.integrity) || !allowedDependencyMetadata(item)) throw new Error("invalid pin metadata");
        const expected = "https://registry.npmjs.org/" + name + "/-/" + name.split("/").at(-1) + "-" + item.version + ".tgz";
        if (item.resolved !== expected) throw new Error("noncanonical registry resolution");
        entries.set(path, item);
      }
    }
    const resolvePackage = (from: string, name: string): RecordValue | null => {
      let base = from;
      while (true) {
        const path = (base ? base + "/" : "") + "node_modules/" + name;
        const item = packages[path];
        if (record(item)) {
          if (item.link === true && typeof item.resolved === "string") {
            return entries.get(item.resolved) ?? null;
          }
          return item;
        }
        if (!base) return null;
        const next = dirname(base);
        base = next === "." ? "" : next;
        // Do not search a node_modules directory as the package parent.
        if (base === "node_modules" || base.endsWith("/node_modules")) {
          const parent = dirname(base);
          base = parent === "." ? "" : parent;
        }
      }
    };
    for (const [path, item] of entries) {
      const optional = dependencyMap(item.optionalDependencies);
      const required = { ...dependencyMap(item.dependencies), ...dependencyMap(item.devDependencies) };
      for (const [name, spec] of Object.entries({ ...required, ...optional })) {
        const target = resolvePackage(path, name);
        if (target === null && Object.hasOwn(optional, name)) continue;
        const pinned = version(target?.version);
        if (pinned === null || satisfies(pinned, spec) !== true) throw new Error("unresolved or inconsistent dependency pin");
      }
      const peerMeta = item.peerDependenciesMeta;
      if (peerMeta !== undefined && !record(peerMeta)) throw new Error("invalid peer metadata");
      for (const [name, spec] of Object.entries(dependencyMap(item.peerDependencies))) {
        const target = resolvePackage(path, name);
        const metadata = record(peerMeta) ? peerMeta[name] : undefined;
        if (target === null && record(metadata) && metadata.optional === true) continue;
        const pinned = version(target?.version);
        if (pinned === null || satisfies(pinned, spec) !== true) throw new Error("unresolved peer pin");
      }
    }
    return row("lockfile", "ok", "Lockfile v3 and root/workspace dependency pins are structurally consistent.",
      "No change needed for local metadata; npm ci still verifies package contents separately.");
  } catch {
    return row("lockfile", "fail", "Lockfile is missing, malformed, unsupported or inconsistent with repository manifests.", hint);
  }
}

/** Inspect only directory metadata, including ancestors; no file contents or
 * write probes. Missing directories are setup warnings only if creatable. */
function directoryCheck(id: string, path: string, label: string): DoctorCheck {
  const hint = "Create or repair " + label + " with owner-authorized writable permissions, then rerun doctor.";
  const writable = (candidate: string) => {
    const stat = lstatSync(candidate);
    if ((stat.mode & 0o222) === 0 || (stat.mode & 0o111) === 0) return false;
    try { accessSync(candidate, constants.W_OK | constants.X_OK); return true; }
    catch { return false; }
  };
  try {
    const absolute = resolve(path);
    const base = parse(absolute).root;
    let current = base;
    const parts = absolute.slice(base.length).split(sep).filter(Boolean);
    for (const part of parts) {
      const next = join(current, part);
      try {
        if (!lstatSync(next).isDirectory()) return row(id, "fail", label + " is aliased or not a directory.", hint);
      } catch (error) {
        if (errorCode(error) === "ENOENT" && writable(current)) {
          return row(id, "warn", label + " is absent; nearest existing parent permits creation.", hint);
        }
        return row(id, "fail", label + " is missing or its parent is unavailable or unwritable.", hint);
      }
      current = next;
    }
    return writable(current)
      ? row(id, "ok", label + " is writable (filesystem access check only).", "No change needed.")
      : row(id, "fail", label + " is not writable.", hint);
  } catch {
    return row(id, "fail", label + " is unavailable.", hint);
  }
}

function validatorCheck(root: string, configured: string | null | undefined, path: string | undefined): DoctorCheck {
  const executable = (candidate: string) => {
    try {
      const stat = statSync(candidate);
      if (!stat.isFile() || (process.platform !== "win32" && (stat.mode & 0o111) === 0)) return false;
      accessSync(candidate, constants.X_OK);
      return true;
    } catch { return false; }
  };
  const name = process.platform === "win32" ? "solana-test-validator.exe" : "solana-test-validator";
  const found = configured !== undefined && configured !== null
    ? configured.trim() !== "" && executable(isAbsolute(configured) ? configured : resolve(root, configured))
    : (path ?? "").split(delimiter).some(dir => isAbsolute(dir) && executable(join(dir, name)));
  return found ? row("localnet-validator", "ok", "Optional localnet validator executable is present (not run).",
    "No change needed for presence; run the opt-in localnet checks separately.")
    : row("localnet-validator", "warn", "Optional localnet validator executable is unavailable.",
      "For localnet only, install the approved validator or set BARK_VALIDATOR_BIN to its executable.");
}

export function inspectDoctor(root: string, options: DoctorOptions = {}): DoctorReport {
  const repository = resolve(root);
  let manifest: RecordValue | null = null;
  try { manifest = readManifest(repository, "package.json"); }
  catch { /* unavailable is represented by fail rows */ }
  const checks = [
    nodeCheck(manifest, options.nodeVersion ?? process.versions.node),
    originCheck(repository),
    lockCheck(repository, manifest),
    directoryCheck("data", join(repository, "data"), "data directory"),
    directoryCheck("runtime-data", join(repository, ".bark-data"), ".bark-data directory"),
    directoryCheck("project-data", join(repository, ".bark-data/project-index"), ".bark-data/project-index directory"),
  ];
  const configured = options.dataDir === undefined ? process.env.BARK_DATA_DIR : options.dataDir;
  if (configured !== undefined && configured !== null) checks.push(configured.trim() === ""
    ? row("configured-data", "fail", "BARK_DATA_DIR is empty.", "Set BARK_DATA_DIR to an approved writable directory or unset it.")
    : directoryCheck("configured-data", resolve(repository, configured), "BARK_DATA_DIR directory"));
  checks.push(validatorCheck(repository, options.validatorBin === undefined ? process.env.BARK_VALIDATOR_BIN : options.validatorBin,
    options.path ?? process.env.PATH));
  return { synthetic: options.synthetic === true || manifest?.synthetic === true, checks };
}
