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
const MARKER = /^\s*<!--\s*bark-api-changelog\b/i;
const HASH = /^[0-9a-f]{64}$/;
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const METHODS = new Set(["get", "put", "post", "delete", "options", "head", "patch", "trace"]);
const LOCATIONS = ["query", "header", "path", "cookie"];
const STATUS = /^(?:default|[1-5](?:[0-9]{2}|XX))$/;
const SCHEMA_REF = "#/components/schemas/";
const TYPES = ["array", "boolean", "integer", "null", "number", "object", "string"];
// Every keyword that holds subschemas, by the shape of its value.
const SCHEMA_MAPS = ["properties", "patternProperties", "$defs", "dependentSchemas"];
const SCHEMA_VALUES = ["items", "additionalProperties", "not", "if", "then", "else", "contains", "propertyNames",
  "unevaluatedItems", "unevaluatedProperties", "contentSchema"];
const SCHEMA_LISTS = ["oneOf", "anyOf", "allOf", "prefixItems"];
const LIMITS = ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf"];
const SIZES = ["minLength", "maxLength", "minItems", "maxItems", "minProperties", "maxProperties", "minContains", "maxContains"];
const OBJECT_KEYWORDS = ["properties", "required", "additionalProperties"];
const UNEVALUATED = ["unevaluatedItems", "unevaluatedProperties"];
const FOLLOWED = ["properties", "items", "additionalProperties", "oneOf", "anyOf"];
const ANNOTATIONS = ["description", "title", "examples", "default", "deprecated"];
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const entries = object => Object.entries(object ?? {});
const own = (object, key) => Object.hasOwn(object ?? {}, key);
const same = (a, b) => a === undefined || b === undefined ? a === b : contractDigest(a) === contractDigest(b);
const map = object => new Map(entries(object));
const parameters = operation => new Map((operation.parameters ?? []).map(p => [p.in + ":" + p.name, p]));
const ordered = values => [...new Set(values)].sort();
// Without a prototype, a contract name such as "constructor" cannot read an inherited member.
const mapped = (object, visit) => {
  const result = Object.create(null);
  for (const [key, value] of entries(object)) result[key] = visit(value, key);
  return result;
};
/** Copy of a schema with each direct subschema replaced by visit(subschema, keyword, name or index). */
const withSubschemas = (schema, visit) => mapped(schema, (value, key) =>
  SCHEMA_MAPS.includes(key) ? mapped(value, (sub, name) => visit(sub, key, name))
    : SCHEMA_LISTS.includes(key) ? value.map((sub, index) => visit(sub, key, index))
      : SCHEMA_VALUES.includes(key) ? visit(value, key) : value);

function invalid(what, label) {
  throw new Error("invalid OpenAPI " + what + ": " + label);
}

/** Values the comparator would misread instead of refusing: a text limit compares as NaN, a misspelt type as
 * an ordinary one, and a reference nothing resolves only fails once an existing operation reaches it. */
function checkSchema(schema, label, schemas) {
  if (typeof schema === "boolean") return;
  if (!record(schema)) invalid("schema", label);
  const wrong = (keys, ok) => keys.find(key => own(schema, key) && !ok(schema[key]));
  const strings = value => Array.isArray(value) && value.every(item => typeof item === "string");
  const problem =
    wrong(["$ref"], ref => typeof ref === "string" && ref.startsWith(SCHEMA_REF) && own(schemas, ref.slice(SCHEMA_REF.length))) ??
    wrong(["type"], type => TYPES.includes(type) || Array.isArray(type) && type.length > 0 && type.every(item => TYPES.includes(item))) ??
    wrong(["required"], strings) ??
    wrong(["enum"], Array.isArray) ??
    wrong(["deprecated"], value => typeof value === "boolean") ??
    wrong(LIMITS, Number.isFinite) ??
    wrong(SIZES, value => Number.isSafeInteger(value) && value >= 0) ??
    wrong(SCHEMA_MAPS, record) ??
    wrong(SCHEMA_LISTS, value => Array.isArray(value) && value.length > 0);
  if (problem) invalid("schema keyword " + problem, label);
  withSubschemas(schema, (sub, key, name) =>
    checkSchema(sub, label + "/" + key + (name === undefined ? "" : "/" + name), schemas));
}

function checkContent(content, label, schemas) {
  if (!record(content)) invalid("content", label);
  for (const [mime, media] of entries(content)) {
    if (!record(media)) invalid("media type", label + "/" + mime);
    if (own(media, "schema")) checkSchema(media.schema, label + "/" + mime, schemas);
  }
}

function checkFlags(value, label) {
  for (const key of ["required", "deprecated"])
    if (own(value, key) && typeof value[key] !== "boolean") invalid(key + " flag", label);
}

/** Parameters and headers carry exactly one of schema and content. */
function checkCarried(value, label, schemas) {
  if (!record(value) || own(value, "schema") === own(value, "content")) invalid("parameter or header", label);
  checkFlags(value, label);
  if (own(value, "content")) checkContent(value.content, label, schemas);
  else checkSchema(value.schema, label, schemas);
}

function checkSecurity(holder, label) {
  if (own(holder, "security") && !(Array.isArray(holder.security) && holder.security.every(alternative =>
    record(alternative) && Object.values(alternative).every(Array.isArray)))) invalid("security", label);
}

function checkOperation(operation, label, schemas) {
  checkFlags(operation, label);
  checkSecurity(operation, label);
  for (const parameter of operation.parameters ?? []) {
    if (!LOCATIONS.includes(parameter.in)) invalid("parameter location", label);
    checkCarried(parameter, label + "/parameters/" + parameter.in + ":" + parameter.name, schemas);
  }
  if (own(operation, "requestBody")) {
    const body = operation.requestBody;
    if (!record(body) || !record(body.content) || !Object.keys(body.content).length) invalid("request body", label);
    checkFlags(body, label + "/requestBody");
    checkContent(body.content, label + "/requestBody", schemas);
  }
  for (const [status, response] of entries(operation.responses)) {
    const where = label + "/responses/" + status;
    // A response reference would hide its content from the comparator.
    if (!STATUS.test(status) || !record(response) || own(response, "$ref")) invalid("response", where);
    if (own(response, "content")) checkContent(response.content, where, schemas);
    if (!own(response, "headers")) continue;
    if (!record(response.headers)) invalid("response headers", where);
    const names = Object.keys(response.headers);
    // Header names ignore case: two spellings of one name are ambiguous here.
    if (ordered(names.map(name => name.toLowerCase())).length !== names.length) invalid("or duplicate response header", where);
    for (const name of names) checkCarried(response.headers[name], where + "/headers/" + name, schemas);
  }
}

function operations(document) {
  if (!record(document) || document.openapi !== "3.1.0" || !record(document.info) ||
      typeof document.info.version !== "string" || !document.info.version ||
      !record(document.paths) || !record(document.components) || !record(document.components.schemas))
    throw new Error("invalid OpenAPI document");
  const { schemas } = document.components;
  checkSecurity(document, "document");
  for (const [name, schema] of entries(schemas)) checkSchema(schema, "components/schemas/" + name, schemas);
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
      const label = method.toUpperCase() + " " + path;
      checkOperation(operation, label, schemas);
      result.set(label, operation);
    }
  }
  return result;
}

/** A second view of a document for the same comparator. The comparator follows one reference at a time through
 * the FOLLOWED keywords of a plain object schema, and compares everything else as text or not at all. A field
 * tightened behind allOf, a chain of references or type ["object", "null"] looks unchanged to it. This view
 * rewrites those shapes into ones it follows, and replaces what is left by a digest of all it refers to: a change
 * there compares as different, which the comparator reports because it cannot prove it additive.
 */
function comparable(document) {
  const { schemas } = document.components;
  const digests = map({}), open = [];
  const digestOf = name => {
    if (open.includes(name)) throw new Error("unsupported recursive OpenAPI schema: components/schemas/" + name);
    if (!digests.has(name)) {
      open.push(name);
      digests.set(name, contractDigest(expand(schemas[name])));
      open.pop();
    }
    return digests.get(name);
  };
  const expand = schema => {
    if (!record(schema)) return schema;
    const copy = withSubschemas(schema, expand);
    if (own(schema, "$ref")) copy.$ref = digestOf(schema.$ref.slice(SCHEMA_REF.length));
    for (const key of ANNOTATIONS) delete copy[key];
    return copy;
  };
  const opaque = value => ({ const: contractDigest(value) });
  // The comparator accepts anyOf when each branch accepts the branch at the same position. The same rule is
  // sound for parts that must all hold.
  const all = parts => ({ anyOf: parts.map(follow) });
  const follow = schema => {
    if (typeof schema === "boolean") return schema ? {} : { not: {} };
    if (!record(schema)) return schema;
    // These keywords depend on all of their neighbours, so comparing part by part would be wrong.
    if (UNEVALUATED.some(key => own(schema, key))) return opaque(expand(schema));
    const { $ref, allOf, ...rest } = schema;
    if (allOf) return all([$ref === undefined ? rest : { ...rest, $ref }, ...allOf]);
    if ($ref !== undefined) {
      if (Object.keys(rest).some(key => !ANNOTATIONS.includes(key))) return all([{ $ref }, rest]);
      const target = schemas[$ref.slice(SCHEMA_REF.length)];
      return own(target, "$ref") ? follow(target) : { $ref };
    }
    const keywords = entries(rest);
    const objectRules = keywords.filter(([key]) => OBJECT_KEYWORDS.includes(key));
    // Object rules also bind when the type is absent or lists "object" beside others.
    if (objectRules.length && (rest.type === undefined || Array.isArray(rest.type) && rest.type.includes("object")))
      return all([{ ...Object.fromEntries(objectRules), type: "object" },
        Object.fromEntries(keywords.filter(([key]) => !OBJECT_KEYWORDS.includes(key)))]);
    return withSubschemas(rest, (sub, key) => key === "additionalProperties" && typeof sub === "boolean" ? sub
      : FOLLOWED.includes(key) ? follow(sub) : expand(sub));
  };
  const carried = value => ({ ...value, schema: own(value, "content")
    ? opaque(mapped(value.content, media => expand(media.schema ?? true))) : follow(value.schema) });
  const content = value => mapped(value, media => ({ ...media, schema: follow(media.schema) }));
  // The comparator looks up the schemes of the first alternative only, so put every scheme there.
  const security = alternatives => alternatives && [Object.assign({}, ...alternatives), ...alternatives];
  // Digest every component first: this refuses recursive schemas, where the comparator would never return.
  for (const name of Object.keys(schemas)) digestOf(name);
  return {
    ...document,
    components: { ...document.components, schemas: mapped(schemas, follow) },
    paths: mapped(document.paths, methods => mapped(methods, operation => ({
      ...operation,
      security: security(operation.security ?? document.security),
      parameters: (operation.parameters ?? []).map(carried),
      requestBody: operation.requestBody && { ...operation.requestBody, content: content(operation.requestBody.content) },
      responses: mapped(operation.responses, response => ({ ...response,
        content: content(response.content), headers: mapped(response.headers, carried) })),
    }))),
  };
}

/** The comparator's own findings always stand; the second view can only add to them. */
function breakingFindings(previous, next) {
  const views = [comparable(previous), comparable(next)];
  return [...breakingChanges(previous, next), ...breakingChanges(...views)];
}

// A deprecated flag in an example is data, not a contract annotation; traverse
// only schema-bearing keywords. References are reported at their components.
function schemaChanges(old, next, label, changes) {
  if (!record(next)) return;
  if (next.deprecated === true && old?.deprecated !== true) changes.deprecated.push(label + ": deprecated");
  for (const key of SCHEMA_MAPS) {
    for (const [name, schema] of entries(next[key])) {
      if (record(old) && !own(old[key], name))
        changes.added.push(label + "/" + key + "/" + name + ": schema definition added");
      schemaChanges(old?.[key]?.[name], schema, label + "/" + key + "/" + name, changes);
    }
  }
  for (const key of SCHEMA_VALUES)
    schemaChanges(old?.[key], next[key], label + "/" + key, changes);
  for (const key of SCHEMA_LISTS) {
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

/** Breaking messages come only from the compatibility comparator: every finding on the
 * documents as written, plus any it makes on the comparable() view. A request that accepts
 * less and a response that may hold more are breaking; an optional request field and a
 * stronger response promise are not. Other structural differences are descriptive, not an
 * assertion of compatibility or availability. Categories may overlap (a required parameter
 * is new and breaking). Each list is sorted without duplicates, whatever the input key order.
 */
export function classifyChanges(previous, next) {
  const after = operations(next);
  const before = previous === null ? new Map() : operations(previous);
  const changes = { added: [], deprecated: [], breaking: previous === null ? [] : breakingFindings(previous, next), other: [] };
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

// Escape what would break the line or not survive a UTF-8 round trip (a lone surrogate).
const escaped = char => {
  const text = JSON.stringify(char).slice(1, -1);
  return text === char ? "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0") : text;
};
const code = value => "`" + String(value)
  .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\ud800-\udfff]/gu, escaped)
  .replaceAll("`", "&#96;") + "`";

const SECTIONS = [
  ["added", "Added"], ["deprecated", "Deprecated"], ["breaking", "Breaking (compatibility comparator)"],
  ["other", "Other differences (descriptive only)"],
];
const NONE = "None reported.";
/** Lines whose text depends on the compared documents, so a stale one is regenerated, not kept. */
const generatedLine = line => line === "" || line === NONE || /^- `[^`]*`$/.test(line) ||
  SECTIONS.some(([, title]) => line.replace(/\([0-9]+\)$/, "") === "### " + title + " ");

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
  for (const [key, title] of SECTIONS) {
    body.push("", "### " + title + " (" + changes[key].length + ")", "");
    if (!changes[key].length) body.push(NONE);
    else for (const item of changes[key]) body.push("- " + code(item));
  }
  return body.join("\n");
}

// The type check matters: test() turns an array holding one commit ID into a matching string.
function requireCommit(commit) {
  if (typeof commit !== "string" || !COMMIT.test(commit)) throw new Error("invalid baseline commit ID");
}

/** A generated block carries its digest pair and a body-integrity marker. The
 * marker deliberately does NOT have the manual '- Contract:' acknowledgment form.
 */
export function renderComparison(previous, next, commit) {
  requireCommit(commit);
  const baselineDigest = previous === null ? "absent" : contractDigest(previous);
  const nextDigest = contractDigest(next);
  const body = comparisonBody(previous, next, commit, baselineDigest, nextDigest);
  const start = [START, baselineDigest, nextDigest, commit, contractDigest(body), "-->"].join(" ");
  return [start, body, END].join("\n");
}

/** The commit and digests a body states, in marker order. The body digest does not cover the marker, and a
 * marker edited to name another comparison would let that comparison overwrite this record. */
const statedIds = body => (body.match(/`(?:[0-9a-f]{40}|[0-9a-f]{64})`/g) ?? []).map(value => value.slice(1, -1));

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
      const ids = [fields[4], ...(fields[2] === "absent" ? [] : [fields[2]]), fields[3]];
      start = { key, ids, commit: fields[4], digest: fields[5], start: index };
    } else if (MARKER.test(line)) {
      // Read as human text, an indented or misspelt marker would hide its block.
      if (!start || line !== END) throw new Error("malformed or misplaced autogenerated changelog marker");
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
 * itself there may be no diff; preserve the complete historical log. Text outside the
 * generated blocks is never changed. Text a person wrote inside the current block is
 * refused rather than regenerated away.
 */
export function updateChangelog(changelog, previous, next, commit) {
  // Validate the documents even when their contents are identical.
  operations(next);
  if (previous !== null) operations(previous);
  requireCommit(commit);
  const previousDigest = previous === null ? "absent" : contractDigest(previous);
  const nextDigest = contractDigest(next);
  const { lines, found } = historicalBlocks(changelog);
  const key = previousDigest === nextDigest ? undefined : previousDigest + ":" + nextDigest;
  for (const [id, block] of found) {
    block.intact = contractDigest(block.body) === block.digest;
    if (block.intact ? !same(statedIds(block.body), block.ids) : id !== key)
      throw new Error("historical autogenerated changelog entry is corrupt; restore its recorded text");
  }
  if (!key) return changelog;
  const existing = found.get(key);
  // Retain original base commit provenance for a comparison of the same
  // document digests. Recompute the actual classification and text for drift.
  const expected = renderComparison(previous, next, existing?.commit ?? commit);
  if (existing) {
    const known = expected.split("\n");
    if (!existing.intact) for (const [offset, line] of existing.body.split("\n").entries())
      if (!known.includes(line) && !generatedLine(line))
        throw new Error(CHANGELOG + " is stale and line " + (existing.start + offset + 2) + " is hand-written text inside" +
          " the generated comparison; move it outside the markers, then run node scripts/gen-api-changelog.mjs --write");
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

function parseContract(text, label) {
  try {
    const document = JSON.parse(text);
    operations(document);
    return document;
  } catch (error) {
    throw new Error("cannot use " + label + " " + OPENAPI + ": " + error.message, { cause: error });
  }
}

/** Read the contract at the base commit. A base without one is an error: compared with a wrong
 * base, every operation reads as added and none as breaking. A caller that records
 * the first adoption of the contract can ask for a null document instead.
 */
export function loadBaseline(env = process.env, run = gitOffline, { adoption = false } = {}) {
  if (env.BARK_BASE_REF?.startsWith("-")) throw new Error("BARK_BASE_REF must name a commit, not an option");
  const { commit } = resolveBaseRef(env, run);
  const tree = run("git", ["ls-tree", commit, "--", OPENAPI], { encoding: "utf8" });
  if (tree.error || tree.status !== 0 || typeof tree.stdout !== "string")
    throw new Error("cannot inspect OpenAPI baseline tree");
  // Only absence in a readable commit tree means initial adoption. A
  // missing/corrupt object, symlink or gitlink must never imply absence.
  if (tree.stdout === "") {
    if (!adoption) throw new Error("base commit " + commit + " has no " + OPENAPI + "; check BARK_BASE_REF");
    return { commit, document: null };
  }
  if (!/^100(?:644|755) blob (?:[0-9a-f]{40}|[0-9a-f]{64})\tdocs\/openapi\.json\n$/.test(tree.stdout))
    throw new Error("invalid OpenAPI baseline tree entry");
  const blob = run("git", ["show", commit + ":" + OPENAPI], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  if (blob.error || blob.status !== 0 || typeof blob.stdout !== "string")
    throw new Error("cannot read committed OpenAPI document");
  return { commit, document: parseContract(blob.stdout, "baseline") };
}

export function generateApiChangelog(mode, { env = process.env, run = gitOffline,
  read = path => readFileSync(path, "utf8"), write = writeFileSync } = {}) {
  if (!["--write", "--check"].includes(mode)) throw new Error("usage: node scripts/gen-api-changelog.mjs --write|--check");
  const changelog = read(CHANGELOG);
  // A recorded comparison between two contracts means the adoption is over.
  const adoption = [...historicalBlocks(changelog).found.keys()].every(key => key.startsWith("absent:"));
  const { commit, document } = loadBaseline(env, run, { adoption });
  const next = parseContract(read(OPENAPI), "current");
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
