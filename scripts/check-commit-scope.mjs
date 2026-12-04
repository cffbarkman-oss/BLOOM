#!/usr/bin/env node
/**
 * Inspect committed changes, not the staged index or working tree.
 * Usage: node scripts/check-commit-scope.mjs [--base <ref>] [--head <ref>]
 * Base precedence: --base, BARK_COMMIT_SCOPE_BASE, BARK_BASE_REF, origin/main.
 * The separate environment override lets CI supply the event's base commit
 * without changing the baseline of the other repository gates.
 */
import { pathToFileURL } from "node:url";
import { resolveBaseRef } from "./base-ref.mjs";
import { regionHashSource, WHOLE_PATHS } from "./check-protected.mjs";
import { git, nulFields } from "./security-scan-io.mjs";

const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const REGISTRY = "docs/audit/protected-regions.json";

// Git parses actual trailers, including folded values and multiple Prompt keys.
// Do not classify commits from subject text or arbitrary body lines.
export function parseCommitRecords(records) {
  const fields = nulFields(records);
  if (fields.length % 3 !== 0) throw new Error("invalid commit records");
  const commits = [];
  for (let i = 0; i < fields.length; i += 3) {
    const [id, parentField, prompts] = fields.slice(i, i + 3);
    const parents = parentField ? parentField.split(" ") : [];
    if (!OID.test(id) || parents.some(parent => !OID.test(parent))) {
      throw new Error("invalid commit identity");
    }
    commits.push({ id, parents, prompts: prompts.split("\x1f").map(value => value.trim()) });
  }
  return commits;
}

function inScope(path, scope) {
  if (scope === "packages/frontier-*/") return /^packages\/frontier-[^/]+(?:\/|$)/.test(path);
  return scope.endsWith("/") ? path === scope.slice(0, -1) || path.startsWith(scope) : path === scope;
}

export function checkCommitScope({ commits, registry, changedPaths, readSource }) {
  const errors = [];
  const byFile = new Map();
  if (registry.version !== 1 || registry.normalization !== "CRLF-to-LF only" ||
      !Array.isArray(registry.regions) || !Array.isArray(registry.wholePaths)) {
    throw new Error("invalid protected registry");
  }
  const scopes = registry.wholePaths.map(entry => entry.path).sort();
  if (JSON.stringify(scopes) !== JSON.stringify([...WHOLE_PATHS].sort())) {
    throw new Error("invalid protected whole-path scope");
  }
  const ids = new Set();
  for (const region of registry.regions) {
    if (!region.id || ids.has(region.id) || typeof region.file !== "string" || !region.selector) {
      throw new Error("invalid protected region");
    }
    ids.add(region.id);
    if (!byFile.has(region.file)) byFile.set(region.file, []);
    byFile.get(region.file).push(region);
  }
  let checked = 0;
  for (const { id, parents, prompts } of commits) {
    if (!prompts.some(prompt => prompt.startsWith("wave3-"))) continue;
    checked++;
    if (!parents.length) {
      errors.push(id + ": wave3 commit has no parent");
      continue;
    }
    // Every parent edge matters. An eventual revert in another commit, or an
    // unchanged merge result relative to one parent, is not an exemption.
    for (const parent of parents) {
      for (const path of new Set(changedPaths(parent, id))) {
        const prefix = id + " (parent " + parent + "): " + path;
        if (WHOLE_PATHS.some(scope => inScope(path, scope))) {
          errors.push(prefix + ": protected path changed");
          continue;
        }
        const regions = byFile.get(path);
        if (!regions) continue;
        let before, after;
        try {
          before = readSource(parent, path);
          after = readSource(id, path);
        } catch {
          errors.push(prefix + ": cannot read both protected source versions");
          continue;
        }
        for (const region of regions) {
          try {
            if (regionHashSource(before, region) !== regionHashSource(after, region)) {
              errors.push(prefix + ": protected region changed: " + region.id);
            }
          } catch {
            errors.push(prefix + ": missing or ambiguous protected region: " + region.id);
          }
        }
      }
    }
  }
  return { checked, errors };
}

function readSource(commit, path) {
  const entries = nulFields(git(["--literal-pathspecs", "ls-tree", "-z", commit, "--", path]));
  if (entries.length !== 1) throw new Error("missing source blob");
  const entry = /^(?:100644|100755) blob ([0-9a-f]{40,64})\t([\s\S]+)$/.exec(entries[0]);
  if (!entry || !OID.test(entry[1]) || entry[2] !== path) throw new Error("invalid source blob");
  return new TextDecoder("utf-8", { fatal: true }).decode(git(["cat-file", "blob", entry[1]]));
}

function main() {
  try {
    const args = process.argv.slice(2);
    const opts = new Map();
    for (let i = 0; i < args.length; i += 2) {
      const [key, value] = args.slice(i, i + 2);
      if (!["--base", "--head"].includes(key) || opts.has(key) || !value || value.startsWith("-")) {
        throw new Error("usage: check-commit-scope.mjs [--base <ref>] [--head <ref>]");
      }
      opts.set(key, value);
    }
    const baseRef = opts.get("--base") ?? process.env.BARK_COMMIT_SCOPE_BASE ?? process.env.BARK_BASE_REF ?? "origin/main";
    const base = resolveBaseRef({ BARK_BASE_REF: baseRef }).commit;
    const head = resolveBaseRef({ BARK_BASE_REF: opts.get("--head") ?? "HEAD" }).commit;
    const registry = JSON.parse(readSource(head, REGISTRY));
    const commits = parseCommitRecords(git([
      "log", "-z", "--format=%H%x00%P%x00%(trailers:key=Prompt,valueonly,separator=%x1f,unfold=true)",
      base + ".." + head, "--",
    ]));
    const { checked, errors } = checkCommitScope({
      commits, registry, readSource,
      changedPaths: (parent, commit) => nulFields(git([
        "diff-tree", "--no-commit-id", "--name-only", "-z", "--no-renames", "-r", parent, commit, "--",
      ])),
    });
    if (errors.length) throw new Error(errors.join("\n"));
    console.log("commit scope ok: " + checked + " wave3 commits");
  } catch (error) {
    console.error("commit scope check failed: " + error.message);
    process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
