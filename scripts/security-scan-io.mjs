// Offline, read-only repository inputs shared by the supply-chain scans.
import { spawnSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { resolveBaseRef } from "./base-ref.mjs";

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
// and object ID; no Git writes and no dependency on index staging.
export function historyEntries(readGit = git, base = resolveBaseRef()) {
  const range = base.commit + "...HEAD";
  const diff = parseRawChanges(readGit(["diff", "--raw", "-z", "--no-abbrev", "--no-renames", range, "--"]));
  const history = parseRawChanges(readGit(["log", "--format=", "--raw", "-z", "--no-abbrev", "--no-renames", "-m", base.commit + "..HEAD", "--"]));
  return [...new Map([...diff, ...history].map((entry) => [`${entry.path}\0${entry.oid}`, entry])).values()];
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
