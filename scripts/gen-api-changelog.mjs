#!/usr/bin/env node
/**
 * Append deterministic contract comparison reports, not review acknowledgments.
 * Keep the human-authored migration history and prompt-55 compatibility gate intact.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { breakingChanges, contractDigest } from "./openapi-compat.mjs";
import { resolveBaseRef } from "./base-ref.mjs";

const OPENAPI = "docs/openapi.json";
const CHANGELOG = "docs/api-changelog.md";
const START = "<!-- bark-api-changelog:start";
const END = "<!-- bark-api-changelog:end -->";
const HASH = /^[0-9a-f]{64}$/;
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const METHODS = new Set(["get", "put", "post", "delete", "options", "head", "patch", "trace"]);
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const entries = object => Object.entries(object ?? {});
const own = (object, key) => Object.hasOwn(object ?? {}, key);
const same = (a, b) => a === undefined || b === undefined ? a === b : contractDigest(a) === contractDigest(b);
const map = object => new Map(entries(object));
const parameters = operation => new Map((operation.parameters ?? []).map(p => [p.in + ":" + p.name, p]));
const ordered = values => [...new Set(values)].sort();

function operations(document) {
  if (!record(document) || document.openapi !== "3.1.0" || !record(document.info) ||
      typeof document.info.version !== "string" || !document.info.version ||
      !record(document.paths) || !record(document.components) || !record(document.components.schemas))
    throw new Error("invalid OpenAPI document");
  const result = new Map();
  for (const [path, methods] of entries(document.paths)) {
    if (!path.startsWith("/") || !record(methods) || !Object.keys(methods).length)
      throw new Error("invalid OpenAPI path");
    for (const [method, operation] of entries(methods)) {
      if (!METHODS.has(method) || !record(operation) || !record(operation.responses) ||
          !Object.keys(operation.responses).length)
        throw new Error("invalid OpenAPI operation");
      if (operation.parameters !== undefined && (!Array.isArray(operation.parameters) ||
          operation.parameters.some(p => !record(p) || typeof p.name !== "string" || typeof p.in !== "string") ||
          parameters(operation).size !== operation.parameters.length))
        throw new Error("invalid or duplicate OpenAPI parameter");
      result.set(method.toUpperCase() + " " + path, operation);
    }
  }
  return result;
}

// A deprecated flag in an example is data, not a contract annotation; traverse
// only schema-bearing keywords. References are reported at their components.
function schemaChanges(old, next, label, changes) {
  if (!record(next)) return;
  if (next.deprecated === true && old?.deprecated !== true) changes.deprecated.push(label + ": deprecated");
  for (const key of ["properties", "patternProperties", "$defs", "dependentSchemas"]) {
    for (const [name, schema] of entries(next[key])) {
      if (record(old) && !own(old[key], name))
        changes.added.push(label + "/" + key + "/" + name + ": schema definition added");
      schemaChanges(old?.[key]?.[name], schema, label + "/" + key + "/" + name, changes);
    }
  }
  for (const key of ["items", "additionalProperties", "not", "if", "then", "else", "contains", "propertyNames", "unevaluatedProperties"])
    schemaChanges(old?.[key], next[key], label + "/" + key, changes);
  for (const key of ["oneOf", "anyOf", "allOf", "prefixItems"]) {
    (next[key] ?? []).forEach((schema, i) => schemaChanges(old?.[key]?.[i], schema, label + "/" + key + "/" + i, changes));
  }
}

function fieldChanges(old, next, label, changes, skip = []) {
  for (const [key, value] of entries(next)) if (!skip.includes(key)) {
    if (!own(old, key)) changes.added.push(label + " field added: " + key);
    else if (!same(old[key], value)) changes.other.push(label + " field changed: " + key);
  }
  for (const [key] of entries(old)) if (!skip.includes(key) && !own(next, key))
    changes.other.push(label + " field removed: " + key);
}

function namedChanges(old, next, label, kind, changes, onEntry = () => {}) {
  for (const [key, value] of next) {
    const previous = old.get(key);
    if (!old.has(key)) changes.added.push(label + ": " + kind + " added: " + key);
    else if (!same(previous, value)) changes.other.push(label + ": " + kind + " changed: " + key);
    onEntry(previous, value, key);
  }
  for (const [key] of old) if (!next.has(key)) changes.other.push(label + ": " + kind + " removed: " + key);
}

function contentChanges(old, next, label, changes) {
  namedChanges(map(old?.content), map(next.content), label, "media type", changes, (before, after, mime) =>
    schemaChanges(before?.schema, after.schema, label + "/" + mime + "/schema", changes));
}

function operationChanges(old, next, label, changes) {
  if (next.deprecated === true && old.deprecated !== true) changes.deprecated.push(label + ": operation deprecated");
  fieldChanges(old, next, label + ": operation", changes,
    ["deprecated", "parameters", "responses", "requestBody"]);
  if (next.deprecated !== true && old.deprecated !== next.deprecated)
    changes.other.push(label + ": operation deprecation annotation changed");
  namedChanges(parameters(old), parameters(next), label, "parameter", changes, (before, after, name) => {
    if (after.deprecated === true && before?.deprecated !== true) changes.deprecated.push(label + ": parameter deprecated: " + name);
    schemaChanges(before?.schema, after.schema, label + "/parameters/" + name + "/schema", changes);
  });
  if (next.requestBody !== undefined) {
    if (old.requestBody === undefined) changes.added.push(label + ": request body added");
    else fieldChanges(old.requestBody, next.requestBody, label + ": request body", changes, ["content"]);
    contentChanges(old.requestBody, next.requestBody, label + ": request body", changes);
  } else if (old.requestBody !== undefined) changes.other.push(label + ": request body removed");
  // Track additions and other metadata independently of the comparator. Some
  // additions (e.g. required parameters or new success status) are also breaking.
  namedChanges(map(old.responses), map(next.responses), label, "response status", changes, (before, after, status) => {
    if (!record(after)) throw new Error("invalid OpenAPI response");
    if (before) {
      fieldChanges(before, after, label + ": response " + status, changes, ["content", "headers"]);
    }
    namedChanges(map(before?.headers), map(after.headers), label + ": response " + status, "header", changes,
      (previous, current, name) => {
        if (current.deprecated === true && previous?.deprecated !== true)
          changes.deprecated.push(label + ": response header deprecated: " + status + " " + name);
        schemaChanges(previous?.schema, current.schema, label + "/responses/" + status + "/headers/" + name + "/schema", changes);
      });
    contentChanges(before, after, label + ": response " + status, changes);
  });
}

/** Breaking messages are exactly the original comparator results. Other structural
 * differences are descriptive, not an assertion of compatibility or availability.
 * Categories may overlap (a required parameter is new and breaking).
 */
export function classifyChanges(previous, next) {
  const after = operations(next);
  const before = previous === null ? new Map() : operations(previous);
  const changes = { added: [], deprecated: [], breaking: previous === null ? [] : breakingChanges(previous, next), other: [] };
  for (const [label, operation] of after) {
    const old = before.get(label);
    if (!old) {
      changes.added.push(label + ": operation added");
      // A new operation is listed once, but its explicit deprecated
      // annotations still belong in the deprecated category.
      const nested = { added: [], deprecated: [], other: [] };
      operationChanges({}, operation, label, nested);
      changes.deprecated.push(...nested.deprecated);
    } else if (!same(old, operation)) {
      const count = changes.added.length + changes.deprecated.length + changes.other.length;
      operationChanges(old, operation, label, changes);
      if (count === changes.added.length + changes.deprecated.length + changes.other.length)
        changes.other.push(label + ": operation representation changed (metadata or ordering)");
    }
  }
  // Removed routes are the comparator's "operation removed" findings.
  // Component changes remain visible even if an operation's own object is
  // byte-identical (e.g. an existing reference resolves to a changed schema).
  const previousComponents = previous?.components ?? {};
  for (const [kind, definitions] of entries(next.components)) {
    const old = previousComponents[kind] ?? {};
    if (!record(definitions) || !record(old)) throw new Error("invalid OpenAPI components");
    for (const [name, value] of entries(definitions)) {
      const label = "components/" + kind + "/" + name;
      if (!own(old, name)) changes.added.push(label + ": component added");
      else if (!same(old[name], value)) changes.other.push(label + ": component changed");
      if (kind === "schemas") schemaChanges(old[name], value, label, changes);
    }
    for (const [name] of entries(old)) if (!own(definitions, name))
      changes.other.push("components/" + kind + "/" + name + ": component removed");
  }
  for (const [kind] of entries(previousComponents)) if (!own(next.components, kind))
    changes.other.push("components/" + kind + ": component group removed");
  if (previous !== null) {
    fieldChanges(previous, next, "document", changes, ["paths", "components"]);
    if (!same(previous, next) && Object.values(changes).every(items => items.length === 0))
      changes.other.push("document representation changed (metadata or ordering)");
  }
  return Object.fromEntries(entries(changes).map(([key, value]) => [key, ordered(value)]));
}

const code = value => "`" + String(value)
  .replace(/[\u0000-\u001f\u007f]/g, char => JSON.stringify(char).slice(1, -1))
  .replaceAll("`", "&#96;") + "`";

function comparisonBody(previous, next, commit, baselineDigest, nextDigest) {
  const changes = classifyChanges(previous, next);
  const body = [
    "## Automated comparison — " + code(next.info.version),
    "",
    "- Base: local commit " + code(commit) + " (default `origin/main`; override `BARK_BASE_REF`).",
    previous === null ? "- No OpenAPI document at base commit (initial contract adoption)." : "- Baseline document digest: " + code(baselineDigest) + ".",
    "- Current document digest: " + code(nextDigest) + ".",
    ...(previous?.synthetic === true || next.synthetic === true ? ["- Synthetic comparison — test data, not qualification evidence."] : []),
    "",
    "Generated by `node scripts/gen-api-changelog.mjs --write` using the existing OpenAPI compatibility comparator.",
    "These are contract differences, not independent review, a migration acknowledgment, or production approval.",
    "Categories may overlap; an addition can also be breaking. Other differences are not proven compatible.",
  ];
  for (const [key, title] of [
    ["added", "Added"], ["deprecated", "Deprecated"], ["breaking", "Breaking (compatibility comparator)"],
    ["other", "Other differences (descriptive only)"],
  ]) {
    body.push("", "### " + title + " (" + changes[key].length + ")", "");
    if (!changes[key].length) body.push("None reported.");
    else for (const item of changes[key]) body.push("- " + code(item));
  }
  return body.join("\n");
}

/** A generated block carries its digest pair and a body-integrity marker. The
 * marker deliberately does NOT have the manual '- Contract:' acknowledgment form.
 */
export function renderComparison(previous, next, commit) {
  if (!COMMIT.test(commit)) throw new Error("invalid baseline commit ID");
  const baselineDigest = previous === null ? "absent" : contractDigest(previous);
  const nextDigest = contractDigest(next);
  const body = comparisonBody(previous, next, commit, baselineDigest, nextDigest);
  const start = [START, baselineDigest, nextDigest, commit, contractDigest(body), "-->"].join(" ");
  return [start, body, END].join("\n");
}

function historicalBlocks(changelog) {
  const lines = changelog.split("\n");
  const found = new Map();
  let start;
  for (const [index, line] of lines.entries()) {
    if (line.startsWith(START)) {
      const fields = line.split(" ");
      if (start || fields.length !== 7 || fields[0] !== "<!--" || fields[1] !== "bark-api-changelog:start" ||
          (fields[2] !== "absent" && !HASH.test(fields[2])) || !HASH.test(fields[3]) ||
          !COMMIT.test(fields[4]) || !HASH.test(fields[5]) || fields[6] !== "-->")
        throw new Error("malformed autogenerated changelog marker");
      const key = fields[2] + ":" + fields[3];
      if (found.has(key)) throw new Error("duplicate autogenerated changelog comparison");
      start = { key, commit: fields[4], digest: fields[5], start: index };
    } else if (line.startsWith("<!-- bark-api-changelog:end")) {
      if (!start || line !== END) throw new Error("malformed autogenerated changelog closing marker");
      const body = lines.slice(start.start + 1, index).join("\n");
      found.set(start.key, { ...start, body, end: index });
      start = undefined;
    }
  }
  if (start) throw new Error("unterminated autogenerated changelog comparison");
  return { lines, found };
}

/** Same digest pair = same comparison, even if main advanced without a contract
 * change. A new pair appends, rather than replacing the existing record. On main
 * itself there may be no diff; preserve the complete historical log.
 */
export function updateChangelog(changelog, previous, next, commit) {
  // Validate the documents even when their contents are identical.
  operations(next);
  if (previous !== null) operations(previous);
  if (!COMMIT.test(commit)) throw new Error("invalid baseline commit ID");
  const previousDigest = previous === null ? "absent" : contractDigest(previous);
  const nextDigest = contractDigest(next);
  const { lines, found } = historicalBlocks(changelog);
  const key = previousDigest === nextDigest ? undefined : previousDigest + ":" + nextDigest;
  for (const [id, block] of found) if (id !== key && contractDigest(block.body) !== block.digest)
    throw new Error("historical autogenerated changelog entry is corrupt; restore its recorded text");
  if (!key) return changelog;
  const existing = found.get(key);
  // Retain original base commit provenance for a comparison of the same
  // document digests. Recompute the actual classification and text for drift.
  const expected = renderComparison(previous, next, existing?.commit ?? commit);
  if (existing) {
    lines.splice(existing.start, existing.end - existing.start + 1, expected);
    return lines.join("\n");
  }
  const separator = changelog.endsWith("\n\n") ? "" : changelog.endsWith("\n") ? "\n" : "\n\n";
  return changelog + separator + expected + "\n";
}

function gitOffline(program, argv, options) {
  return spawnSync(program, argv, {
    ...options,
    env: { ...process.env, GIT_ALLOW_PROTOCOL: "", GIT_NO_LAZY_FETCH: "1", GIT_OPTIONAL_LOCKS: "0" },
  });
}

export function loadBaseline(env = process.env, run = gitOffline) {
  const { commit } = resolveBaseRef(env, run);
  const tree = run("git", ["ls-tree", commit, "--", OPENAPI], { encoding: "utf8" });
  if (tree.error || tree.status !== 0 || typeof tree.stdout !== "string")
    throw new Error("cannot inspect OpenAPI baseline tree");
  // Only absence in a readable commit tree means initial adoption. A
  // missing/corrupt object, symlink or gitlink must never imply absence.
  if (tree.stdout === "") return { commit, document: null };
  if (!/^100(?:644|755) blob (?:[0-9a-f]{40}|[0-9a-f]{64})\tdocs\/openapi\.json\n$/.test(tree.stdout))
    throw new Error("invalid OpenAPI baseline tree entry");
  const blob = run("git", ["show", commit + ":" + OPENAPI], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  if (blob.error || blob.status !== 0 || typeof blob.stdout !== "string")
    throw new Error("cannot read committed OpenAPI document");
  const document = JSON.parse(blob.stdout);
  operations(document);
  return { commit, document };
}

export function generateApiChangelog(mode, { env = process.env, run = gitOffline,
  read = path => readFileSync(path, "utf8"), write = writeFileSync } = {}) {
  if (!["--write", "--check"].includes(mode)) throw new Error("usage: node scripts/gen-api-changelog.mjs --write|--check");
  const { commit, document } = loadBaseline(env, run);
  const next = JSON.parse(read(OPENAPI));
  const changelog = read(CHANGELOG);
  const expected = updateChangelog(changelog, document, next, commit);
  if (mode === "--check" && expected !== changelog)
    throw new Error(CHANGELOG + " is stale; run node scripts/gen-api-changelog.mjs --write");
  if (mode === "--write" && expected !== changelog) write(CHANGELOG, expected);
  return expected !== changelog;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw new Error("usage: node scripts/gen-api-changelog.mjs --write|--check");
    const changed = generateApiChangelog(process.argv[2]);
    console.log(changed ? "wrote API changelog comparison" : "API changelog comparison current");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
