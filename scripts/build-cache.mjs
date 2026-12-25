#!/usr/bin/env node
/**
 * ci-32: the gate shards start from the compiler output of an earlier main build instead of an empty tree.
 *
 * `npm run build` is an incremental `tsc -b`. Its state (`dist/.tsbuildinfo`, content hashes of every input) and its
 * output live in the dist folder of each project, which CI caches. After a restore, `prepare` makes the tree one that `tsc -b`
 * judges correctly, and `npm run build` then compiles only what differs:
 * - a project with an output that no present source explains (a deleted or renamed file) loses its whole dist;
 * - every source gets the current time, so `tsc -b` compares its content hash and never trusts an old timestamp;
 * - tsconfig and package files get an old time. The cache key holds their content, so they are the cached ones.
 *
 * The cache is not trusted. `buildDigest` covers every file that the build writes. The `build` job compiles from
 * nothing and publishes its digest, and scripts/gate-shards.mjs fails every gate of a shard whose digest differs.
 *
 * Usage: node scripts/build-cache.mjs prepare | digest
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const DIGEST_FILE = "dist/build-digest.json";
const OLD = new Date("2020-01-01T00:00:00Z");

function filesUnder(root, relative = "") {
  return readdirSync(join(root, relative), { withFileTypes: true }).flatMap(entry => {
    const path = relative === "" ? entry.name : relative + "/" + entry.name;
    return entry.isDirectory() ? filesUnder(root, path) : [path];
  });
}

/** The projects that have build output, sorted: everything `npm run build` writes to (the cache path in ci.yml). */
function builtProjects(root) {
  const parent = join(root, "packages");
  const packages = existsSync(parent) ? readdirSync(parent, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => "packages/" + entry.name) : [];
  return [...packages, "apps/web", "docs/oracles/staged"].filter(project => existsSync(join(root, project, "dist"))).sort();
}

const isState = file => /(^|\/)(?:tsconfig)?\.tsbuildinfo$/iu.test(file);
/** What `npm run build` writes again on every run after `tsc -b`. */
const REWRITTEN = new Set(["apps/web/dist/archive.synthetic.js", "apps/web/dist/ui.js", "packages/frontier/dist/src/decisions.json"]);
const EMITTED = [[/\.(?:d\.ts|js)(?:\.map)?$/u, [".ts", ".tsx"]], [/\.(?:d\.mts|mjs)(?:\.map)?$/u, [".mts", ".mjs"]],
  [/\.(?:d\.cts|cjs)(?:\.map)?$/u, [".cts"]], [/\.json$/u, [".json"]]];

/** Whether a present source of the project explains this output. An unknown kind of file is never explained. */
function explained(root, project, file) {
  if (isState(file) || REWRITTEN.has(project + "/dist/" + file)) return true;
  const [ending, sources] = EMITTED.find(([pattern]) => pattern.test(file)) ?? [];
  return ending !== undefined && sources.some(source => existsSync(join(root, project, file.replace(ending, source))));
}

/** Makes restored output safe for `tsc -b`. Returns the projects kept and dropped; without output it changes nothing. */
export function prepareBuild(root = process.cwd(), { now = new Date(), tracked = trackedFiles(root) } = {}) {
  const kept = [], dropped = [];
  for (const project of builtProjects(root)) {
    const folder = join(root, project);
    const files = filesUnder(join(folder, "dist"));
    if (files.some(isState) && files.every(file => explained(root, project, file))) {
      kept.push(project);
      continue;
    }
    dropped.push(project);
    rmSync(join(folder, "dist"), { recursive: true, force: true });
    // A project that this commit does not have must not leave an empty folder either.
    if (readdirSync(folder).length === 0) rmSync(folder, { recursive: true });
  }
  if (kept.length > 0) {
    for (const file of tracked) {
      const time = /(^|\/)(?:tsconfig[^/]*|package)\.json$/u.test(file) ? OLD : now;
      if (existsSync(join(root, file))) utimesSync(join(root, file), time, time);
    }
  }
  return { kept, dropped };
}

function trackedFiles(root) {
  return execFileSync("git", ["ls-files", "-z", "--", "*.ts", "*.tsx", "*.mts", "*.cts", "*.json"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    .split("\0").filter(file => file !== "");
}

/** One digest over the path and content of every file the build writes. The compiler's own state is not output. */
export function buildDigest(root = process.cwd()) {
  const hash = createHash("sha256");
  let files = 0;
  for (const project of builtProjects(root)) {
    const folder = join(root, project, "dist");
    for (const file of filesUnder(folder).filter(path => !isState(path)).sort()) {
      hash.update(project + "/dist/" + file + "\0" + createHash("sha256").update(readFileSync(join(folder, file))).digest("hex") + "\n");
      files += 1;
    }
  }
  return { sha256: hash.digest("hex"), files };
}

function main([command, ...rest]) {
  if (rest.length === 0 && command === "prepare") {
    const { kept, dropped } = prepareBuild();
    console.log(kept.length + dropped.length === 0 ? "build cache: nothing restored, npm run build starts from nothing"
      : "build cache: " + kept.length + " projects restored, dropped: " + (dropped.join(", ") || "none"));
    return 0;
  }
  if (rest.length === 0 && command === "digest") {
    const digest = buildDigest();
    if (digest.files === 0) {
      console.error("no compiler output to digest; run npm run build first");
      return 1;
    }
    mkdirSync("dist", { recursive: true });
    writeFileSync(DIGEST_FILE, JSON.stringify({ schemaVersion: 1, node: Number(process.versions.node.split(".")[0]), ...digest }) + "\n");
    console.log("build digest: " + digest.sha256 + " (" + digest.files + " files)");
    return 0;
  }
  console.error("Usage: node scripts/build-cache.mjs prepare | digest");
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
