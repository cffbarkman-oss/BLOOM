// Offline, read-only repository inputs shared by the supply-chain scans.
import { spawnSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { BaseRefNotFoundError, resolveBaseRef } from "./base-ref.mjs";

export const digest = (value) => createHash("sha256").update(value).digest("hex");

// Never surface Git stderr or captured values: diagnostics must not leak secrets.
export function git(args, input) {
  const result = spawnSync("git", args, {
    input, maxBuffer: 256 * 1024 * 1024,
  });
  if (result.error || result.status !== 0) throw new Error("Git repository read failed");
  return result.stdout;
}

export function nulFields(buffer) {
  if (!buffer.length) return [];
  const fields = new TextDecoder("utf-8", { fatal: true }).decode(buffer).split("\0");
  if (fields.pop() !== "") throw new Error("Incomplete Git record");
  return fields;
}

export function trackedPaths() {
  // CI has committed paths; local checks additionally cover prospective nonignored files.
  return [...new Set(nulFields(git(["ls-files", "-z", "--cached", "--others", "--exclude-standard"])))].sort();
}

export function readTreePath(path) {
  const parts = path.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) throw new Error("Invalid repository path");
  // Do not follow tracked symlinks or a replaced parent directory.
  let absolute = resolve(".");
  for (let i = 0; i < parts.length; i++) {
    absolute = resolve(absolute, parts[i]);
    const info = lstatSync(absolute);
    if (i + 1 === parts.length ? !info.isFile() : !info.isDirectory()) {
      throw new Error("Unsupported repository entry");
    }
  }
  return readFileSync(absolute);
}

export function parseRawChanges(buffer) {
  const fields = nulFields(buffer);
  if (fields.length % 2 !== 0) throw new Error("Invalid Git change records");
  const changes = [];
  for (let i = 0; i < fields.length; i += 2) {
    const metadata = /^:[0-7]{6} ([0-7]{6}) [0-9a-f]{40,64} ([0-9a-f]{40,64}) ([AMDT])$/.exec(fields[i]);
    if (!metadata) throw new Error("Invalid Git change record");
    if (metadata[3] === "D") continue;
    if (!/^(100644|100755)$/.test(metadata[1])) throw new Error("Unsupported history entry");
    changes.push({ path: fields[i + 1], oid: metadata[2] });
  }
  return changes;
}

// Scan the changed HEAD blobs named by the triple-dot diff, plus changed blobs
// from intermediate commits (including credentials later deleted). Dedup by path
// and object ID; no Git writes and no dependency on index staging. A base with
// no commit (a push range from the root) reads every commit's changes instead;
// the tree scan covers HEAD itself.
export function historyEntries(readGit = git, base = resolveHistoryRange()) {
  const range = base.commit + "...HEAD";
  const diff = base.commit === null ? [] : parseRawChanges(readGit(["diff", "--raw", "-z", "--no-abbrev", "--no-renames", range, "--"]));
  const history = parseRawChanges(readGit(["log", "--format=", "--raw", "-z", "--no-abbrev", "--no-renames", "-m",
    ...(base.commit === null ? ["--root", "HEAD"] : [base.commit + "..HEAD"]), "--"]));
  return [...new Map([...diff, ...history].map((entry) => [`${entry.path}\0${entry.oid}`, entry])).values()];
}

export class HistoryRangeError extends Error {}

// The history the secret scan reads (CLAUDE-gates-docs-007). Unless
// BARK_SECRET_SCAN_EVENT is "push", the configured base ref, as before
// (BARK_BASE_REF, default origin/main; pull requests and local runs). On a push
// run, the pushed commits: BARK_SECRET_SCAN_BEFORE..HEAD. If that revision is
// missing, all zeros (a new branch), not a commit in this clone or not an
// ancestor of HEAD, the whole branch from its merge base with the base ref, or
// every commit from the root if there is no merge base. If neither range can be
// resolved, or the branch range would be empty, fail closed: never scan an empty
// range. An unusable before value is never echoed.
export function resolveHistoryRange(env = process.env, run = spawnSync) {
  if (env.BARK_SECRET_SCAN_EVENT !== "push") return { mode: "base", ...resolveBaseRef(env, run) };
  const commitOf = (name) => {
    try {
      return resolveBaseRef({ BARK_BASE_REF: name }, run).commit;
    } catch (error) {
      if (error instanceof BaseRefNotFoundError) return null;
      throw error;
    }
  };
  const gitStatus = (args) => {
    const result = run("git", args, { encoding: "utf8" });
    if (result.error || (result.status !== 0 && result.status !== 1)) throw new Error("Git repository read failed");
    return result;
  };
  const head = commitOf("HEAD");
  if (head === null) throw new HistoryRangeError("push range unresolved: HEAD is not a commit");
  const before = env.BARK_SECRET_SCAN_BEFORE ?? "";
  if (/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(before) && /[1-9a-f]/.test(before) && commitOf(before) === before &&
      before !== head && gitStatus(["merge-base", "--is-ancestor", before, head]).status === 0) {
    return { mode: "push", name: "before", commit: before };
  }
  let base;
  try {
    base = resolveBaseRef(env, run);
  } catch (error) {
    if (!(error instanceof BaseRefNotFoundError)) throw error;
    throw new HistoryRangeError("push range unresolved: the before revision is not usable and " + error.message);
  }
  const merged = gitStatus(["merge-base", "--end-of-options", base.commit, head]);
  if (merged.status === 1) return { mode: "root", name: base.name, commit: null };
  const commit = merged.stdout.trim();
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit)) throw new Error("Invalid Git commit ID");
  if (commit === head) {
    throw new HistoryRangeError("push range unresolved: the before revision is not usable and HEAD has no commits " +
      "beyond its merge base with " + base.name + "; set BARK_SECRET_SCAN_BEFORE to a pushed-from ancestor of HEAD");
  }
  return { mode: "branch", name: base.name, commit };
}

export function historyBlobs(entries, readGit = git) {
  if (!entries.length) return new Map();
  const oids = [...new Set(entries.map(({ oid }) => oid))];
  const blobs = new Map();
  // Keep individual child stdout captures bounded as commit history grows.
  // Every distinct object still has to be present and validated in order;
  // malformed, missing or oversized batches fail the entire scan.
  const batchSize = 32;
  for (let i = 0; i < oids.length; i += batchSize) {
    const batch = oids.slice(i, i + batchSize);
    const bytes = readGit(["cat-file", "--batch"], Buffer.from(batch.join("\n") + "\n"));
    let cursor = 0;
    for (const oid of batch) {
      const newline = bytes.indexOf(10, cursor);
      if (newline < 0) throw new Error("Incomplete Git blob header");
      const header = /^([0-9a-f]{40,64}) blob (\d+)$/.exec(bytes.subarray(cursor, newline).toString("ascii"));
      if (!header || header[1] !== oid) throw new Error("Invalid Git blob header");
      const size = Number(header[2]);
      const end = newline + 1 + size;
      if (!Number.isSafeInteger(size) || end >= bytes.length || bytes[end] !== 10) throw new Error("Incomplete Git blob");
      blobs.set(oid, bytes.subarray(newline + 1, end));
      cursor = end + 1;
    }
    if (cursor !== bytes.length) throw new Error("Unexpected Git blob data");
  }
  return blobs;
}

export function utf8(bytes) {
  if (bytes.includes(0)) return undefined;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}
