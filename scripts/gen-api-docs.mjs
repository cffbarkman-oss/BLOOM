#!/usr/bin/env node
/** Deterministic offline Markdown API reference. OpenAPI remains the wire authority.
 * Examples are deliberately projected from the checked synthetic integration fixtures,
 * not generated sample values, network requests, or production observations.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const documentPath = "docs/openapi.json";
const fixturePath = "packages/integration/test/fixtures/api-docs-examples.synthetic.json";
const targetPath = "docs/api-reference.md";
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const entries = object => Object.entries(object ?? {}).sort(([a], [b]) => compare(a, b));
const canonical = value => Array.isArray(value) ? value.map(canonical)
  : record(value) ? Object.fromEntries(entries(value).map(([k, v]) => [k, canonical(v)])) : value;
const json = value => JSON.stringify(canonical(value));
const text = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  .replaceAll("|", "&#124;").replaceAll("`", "&#96;").replaceAll("[", "&#91;").replaceAll("]", "&#93;")
  .replaceAll("*", "&#42;").replaceAll("_", "&#95;").replace(/\r?\n/g, " ");
const code = value => "`" + String(value).replaceAll("`", "\\`").replaceAll("|", "\\|").replace(/\r?\n/g, " ") + "`";
const requireValue = (condition, message) => { if (!condition) throw new Error(message); };
const table = (headers, rows) => [
  "| " + headers.join(" | ") + " |", "| " + headers.map(() => "---").join(" | ") + " |",
  ...rows.map(row => "| " + row.join(" | ") + " |"), "",
];
const methods = new Set(["get", "post", "put", "patch", "delete", "head", "options", "trace"]);

const sectionNames = ["reads", "postDenials", "frontierDenials", "draft"];
const safeFixtureKeys = (object, keys) => record(object) && Object.keys(object).every(key => keys.includes(key));
const noSensitiveName = name => !/key|password|secret|credential|authorization|signature|private|mnemonic|seed|cookie|session|bearer|^token$/i.test(name);
const omission = "<omitted synthetic fixture value>";
function safeParameter(value) {
  return typeof value === "number" ? Number.isSafeInteger(value)
    : typeof value === "string" && (value === omission || /^(?:synthetic-[a-zA-Z0-9._-]{1,100}|[A-Za-z0-9._:-]{1,24})$/.test(value));
}
const excerptEnums = {
  status: ["ok", "degraded", "unknown", "observed", "not-created", "complete", "partial", "pending", "active", "retired"],
  state: ["unknown", "observed", "frontier-pending", "not-created", "blocked", "quoted", "published", "draft", "unavailable", "complete"],
  mode: ["paper", "demo", "simulation"],
  action: ["blocked"],
  freshness: ["not-established", "unknown", "stale"],
};
function safeExcerpt(excerpt) {
  if (!record(excerpt)) return false;
  return Object.entries(excerpt).every(([key, value]) => {
    if (key === "synthetic") return value === true;
    if (key === "indicative" || key === "simulated") return typeof value === "boolean";
    if (key === "error") return safeFixtureKeys(value, ["code"]) && ["unauthorized", "frontier-pending", "not_implemented"].includes(value.code);
    if (key === "evidence") return safeFixtureKeys(value, ["status", "state"]) && Object.values(value).every(state =>
      ["unknown", "observed", "unavailable", "frontier-pending"].includes(state));
    return Object.hasOwn(excerptEnums, key) && excerptEnums[key].includes(value);
  });
}
function safeDraft(body) {
  return safeFixtureKeys(body, ["identity", "chain", "templateVersion", "path", "fixedSupply"]) &&
    safeFixtureKeys(body.identity, ["name", "symbol", "description"]) && body.identity.name === "Synthetic project" &&
    body.identity.symbol === "SYN" && body.identity.description === "Local fixture only" &&
    body.chain === "localnet" && /^synthetic-[\w.-]{1,100}$/.test(body.templateVersion) &&
    body.path === "curve" && safeFixtureKeys(body.fixedSupply, ["units", "decimals"]) &&
    typeof body.fixedSupply.units === "string" && /^[0-9]{1,32}$/.test(body.fixedSupply.units) &&
    Number.isSafeInteger(body.fixedSupply.decimals);
}
function indexExamples(operations, catalog) {
  requireValue(safeFixtureKeys(catalog, ["synthetic", ...sectionNames]) && catalog.synthetic === true &&
    sectionNames.every(name => Array.isArray(catalog[name])), "missing or unlabelled synthetic API example catalog");
  const found = new Map(operations.map(op => [op.label, []]));
  const byLabel = new Map(operations.map(op => [op.label, op]));
  for (const section of sectionNames) {
    const seen = new Set();
    for (const example of catalog[section]) {
      requireValue(safeFixtureKeys(example, ["synthetic", "operation", "request", "response"]) && example.synthetic === true,
        "unlabelled or invalid synthetic API example");
      const op = byLabel.get(example.operation);
      requireValue(op && !seen.has(example.operation), "stale or duplicate API example operation");
      seen.add(example.operation);
      const { request, response } = example;
      requireValue(safeFixtureKeys(request, ["params", "query", "body", "context"]) &&
        safeFixtureKeys(response, ["status", "mediaType", "excerpt"]) &&
        Number.isInteger(response.status) && op.operation.responses?.[response.status]?.content?.[response.mediaType],
        "undocumented API fixture request or response");
      requireValue(section === "reads" ? op.method === "get" && response.status === 200 && request.context === undefined
        : section === "postDenials" ? op.method === "post" && response.status === 401 && request.context === "unauthenticated-no-body"
          : section === "frontierDenials" ? op.method === "post" && response.status === 501 &&
              ["configured-frontier-denial", "unconfigured-service-denial"].includes(request.context) && frontier(op.operation)
            : op.label === "POST /launchpad/projects" && response.status === 201 && request.context === "synthetic-draft",
      "fixture example in wrong section or context");
      const expectedErrors = { postDenials: "unauthorized", frontierDenials:
        op.operation["x-surface"]?.status === "frontier-pending" ? "frontier-pending" : "not_implemented" };
      if (section === "postDenials" || section === "frontierDenials") {
        requireValue(response.excerpt?.error?.code === expectedErrors[section], "mislabelled fixture denial");
      }
      for (const [name, location] of [["params", "path"], ["query", "query"]]) if (request[name] !== undefined) {
        requireValue(record(request[name]) && Object.entries(request[name]).every(([key, value]) =>
          noSensitiveName(key) && op.parameters.some(p => p.in === location && p.name === key) && safeParameter(value)),
        "unexpected or unsafe fixture parameter");
      }
      requireValue(request.body === undefined ? section !== "draft" : section === "draft" && safeDraft(request.body),
        "unexpected or unsafe fixture body");
      requireValue(response.excerpt === undefined || safeExcerpt(response.excerpt), "unexpected or unsafe fixture response excerpt");
      found.get(example.operation).push(example);
    }
  }
  for (const op of operations) {
    const examples = found.get(op.label);
    requireValue(examples.length > 0, "missing synthetic example for " + op.label);
    if (frontier(op.operation)) requireValue(examples.some(e => e.response.status === 501), "missing frontier denial example for " + op.label);
  }
  return found;
}

function frontier(operation) {
  return operation["x-client"] === "frontier-pending" || operation["x-surface"]?.status === "frontier-pending";
}
function statusNotes(op) {
  const status = op["x-surface"]?.status;
  const notes = [];
  if (op.deprecated === true) notes.push("**Deprecated** (OpenAPI metadata).");
  if (frontier(op)) {
    if (status === "frontier-pending") notes.push("**Frontier-pending — server effect denied**; client remains blocked.");
    else notes.push("**Frontier-pending — client blocked**; server status is separate (see responses; legacy not_implemented is not a frontier-pending server error).");
  }
  if (op["x-experimental"] === true) notes.push("**Experimental** (explicit OpenAPI metadata).");
  else if (["scaffold", "requires-configuration"].includes(status)) {
    notes.push("**Experimental** (documentation grouping from " + code(status) + "; not an explicit OpenAPI maturity flag).");
  }
  if (!status) notes.push("Surface status not declared; availability and maturity are unknown.");
  else notes.push("Declared surface status: " + code(status) + ".");
  if (op["x-client"]) notes.push("Generated client policy: " + code(op["x-client"]) + ".");
  return notes.join(" ");
}

/** Deduplicate repeated exact inline objects, retaining named schema references
 * and every constraint. Nested objects and unions get linked field-level detail
 * rather than repeating the same giant JSON (notably R1/R2 response shapes).
 */
function schemaRegistry(components) {
  const named = entries(components);
  const nameToAnchor = new Map();
  const exact = new Map();
  const inline = [];
  for (const [name, schema] of named) {
    requireValue(/^[A-Za-z0-9_.-]+$/.test(name) && record(schema), "unsupported component schema");
    const anchor = "schema-" + name.toLowerCase().replaceAll(".", "-");
    requireValue(![...nameToAnchor.values()].includes(anchor), "ambiguous component schema anchor");
    nameToAnchor.set(name, anchor);
    if (!exact.has(json(schema))) exact.set(json(schema), { name, anchor });
  }
  const link = ({ name, anchor }) => "[" + text(name) + "](#" + anchor + ")";
  const ref = schema => {
    const prefix = "#/components/schemas/";
    requireValue(typeof schema.$ref === "string" && schema.$ref.startsWith(prefix), "unsupported schema reference");
    const name = schema.$ref.slice(prefix.length);
    requireValue(nameToAnchor.has(name), "unresolved schema reference");
    return link({ name, anchor: nameToAnchor.get(name) });
  };
  const structured = schema => record(schema) && (
    "properties" in schema || "required" in schema || "additionalProperties" in schema || "items" in schema ||
    "oneOf" in schema || "anyOf" in schema);
  function scalar(schema) {
    if (typeof schema === "boolean") return code(schema);
    requireValue(record(schema), "missing schema");
    const terms = [];
    if (schema.$ref !== undefined) terms.push(ref(schema));
    if (schema.type !== undefined) terms.push(code(Array.isArray(schema.type) ? json(schema.type) : schema.type));
    const special = ["$ref", "type", "properties", "required", "additionalProperties", "items", "oneOf", "anyOf"];
    for (const [key, value] of entries(schema)) if (!special.includes(key)) {
      terms.push(key === "description" ? text(value) : code(key) + " " + code(json(value)));
    }
    return terms.join("; ") || "No scalar constraints declared";
  }
  function describe(schema) {
    if (!structured(schema)) return scalar(schema);
    const key = json(schema);
    if (!exact.has(key)) {
      const number = inline.length + 1;
      const identity = { name: "Inline schema " + number, anchor: "inline-schema-" + number };
      exact.set(key, identity);
      inline.push({ ...identity, schema });
    }
    return link(exact.get(key));
  }
  function details(schema) {
    const lines = [scalar(schema), ""];
    if (!record(schema)) return lines;
    if (schema.properties) {
      lines.push(...table(["Field", "Required", "Schema"], entries(schema.properties).map(([key, value]) =>
        [code(key), schema.required?.includes(key) ? "required" : "optional", describe(value)])));
    }
    if (schema.required !== undefined) lines.push("Required fields: " + (schema.required.length ? schema.required.map(code).join(", ") : "none") + ".", "");
    if (schema.additionalProperties !== undefined) lines.push(code("additionalProperties") + ": " +
      describe(schema.additionalProperties) + ".", "");
    if (schema.items !== undefined) lines.push("Array " + code("items") + ": " + describe(schema.items) + ".", "");
    for (const keyword of ["oneOf", "anyOf"]) if (schema[keyword] !== undefined) {
      lines.push(code(keyword) + ":", "", ...schema[keyword].map(branch => "- " + describe(branch)), "");
    }
    return lines;
  }
  function render() {
    const lines = ["## Schemas", "", "Named component schemas and deduplicated inline schemas. All constraints below come from the OpenAPI document.", ""];
    for (const [name, schema] of named) lines.push('<a id="' + nameToAnchor.get(name) + '"></a>', "### " + text(name), "", ...details(schema));
    // Rendering a linked schema can append its nested anonymous schemas.
    for (const item of inline) lines.push('<a id="' + item.anchor + '"></a>', "### " + item.name, "", ...details(item.schema));
    return lines;
  }
  return { describe, render };
}
function operationList(document) {
  requireValue(record(document?.paths) && record(document?.components?.schemas) && document?.info?.version && document.openapi,
    "invalid OpenAPI document");
  const list = [];
  const ids = new Set();
  for (const [path, item] of entries(document.paths)) for (const [method, operation] of entries(item)) {
    if (!methods.has(method)) {
      requireValue(["parameters", "summary", "description", "servers", "$ref"].includes(method) || method.startsWith("x-"),
        "unknown path item field");
      continue;
    }
    requireValue(record(operation) && typeof operation.operationId === "string" && !ids.has(operation.operationId), "missing or duplicate operation ID");
    ids.add(operation.operationId);
    const parameters = new Map();
    for (const p of [...(item.parameters ?? []), ...(operation.parameters ?? [])]) {
      requireValue(record(p) && typeof p.name === "string" && typeof p.in === "string", "unsupported parameter reference");
      parameters.set(p.in + ":" + p.name, p);
    }
    list.push({ path, method, operation, label: method.toUpperCase() + " " + path, parameters: [...parameters.values()] });
  }
  return list;
}
function blocks(value) {
  // The example catalog has already been constrained to vetted fixture values.
  return ["```json", JSON.stringify(canonical(value), null, 2), "```", ""];
}
function operationLines(item, describe, examples, heading) {
  const op = item.operation;
  const lines = [heading + " " + code(item.label), "", "Operation ID: " + code(op.operationId) + ".", "",
    ...(op.summary ? [text(op.summary), ""] : []),
    ...(op.description ? [text(op.description), ""] : []),
    statusNotes(op), ""];
  const surface = op["x-surface"] ?? {};
  if (surface.whenUnconfigured) lines.push("Unconfigured host: " + code(surface.whenUnconfigured.status) + " " + code(surface.whenUnconfigured.code) + ".", "");
  if (surface.evidenceShape) lines.push("Evidence / provenance: " + text(surface.evidenceShape), "");
  if (surface.why) lines.push("Surface note: " + text(surface.why), "");
  if (!surface.evidenceShape) lines.push("Evidence / provenance: no operation-specific evidence declaration; only the recorded contract and synthetic example context are known.", "");
  if (surface.cli !== undefined) lines.push("Related CLI: " + (surface.cli === null ? "none declared" : code(surface.cli)) + ".", "");
  const scopes = op["x-required-scopes"];
  lines.push("Required host scopes: " + (scopes === undefined ? "not declared" : scopes.length ? scopes.map(code).join(", ") : "none declared") + ".", "");
  lines.push("Security requirements: " + (op.security === undefined ? "not declared on this operation" : op.security.length
    ? op.security.map(requirement => Object.entries(requirement).map(([name, grants]) =>
      code(name) + (grants.length ? " " + grants.map(code).join(", ") : "")).join(" AND ") || "anonymous alternative").join(" OR ")
    : "no security requirement declared") + ".", "");
  if (op["x-rate-limit"]) lines.push("Rate budget: " + op["x-rate-limit"].max + " requests / " + op["x-rate-limit"].windowSeconds + " seconds.", "");
  lines.push("**Parameters**", "");
  if (item.parameters.length) lines.push(...table(["Name", "Location", "Required", "Schema", "Serialization / description"], item.parameters.map(p => [
    code(p.name), code(p.in), p.required ? "required" : "optional", describe(p.schema),
    [p.style !== undefined ? code("style") + " " + code(p.style) : null, p.explode !== undefined ? code("explode") + " " + code(p.explode) : null,
      p.description ? text(p.description) : null].filter(Boolean).join("; ") || "—"])));
  else lines.push("No declared parameters.", "");
  lines.push("**Request body**", "");
  if (op.requestBody) {
    lines.push((op.requestBody.required ? "Required." : "Optional.") + (op.requestBody.description ? " " + text(op.requestBody.description) : ""), "",
      ...table(["Media type", "Schema"], entries(op.requestBody.content).map(([mime, value]) => [code(mime), describe(value.schema)])));
  } else lines.push("No declared body.", "");
  lines.push("**Responses**", "", ...table(["Status", "Description", "Media type and schema"], entries(op.responses).map(([status, response]) =>
    [code(status), text(response.description ?? "not declared"), entries(response.content).map(([mime, v]) =>
      code(mime) + ": " + describe(v.schema)).join("; ") || "no declared content"])));
  const headers = entries(op.responses).flatMap(([status, response]) => entries(response.headers).map(([name, header]) =>
    [code(status), code(name), header.required ? "required" : "optional", describe(header.schema), text(header.description ?? "—")]));
  if (headers.length) lines.push(...table(["Status", "Response header", "Required", "Schema", "Description"], headers));
  lines.push("**Synthetic contract fixture examples** — excerpts, not complete executable requests or responses.", "");
  for (const example of examples) {
    const contexts = {
      "unauthenticated-no-body": "Anonymous POST with no body (deliberate rejection, not a valid successful request).",
      "configured-frontier-denial": "Configured synthetic host request denied at the frontier boundary; path values and headers omitted.",
      "unconfigured-service-denial": "Unconfigured synthetic host request denied as not implemented; path values and headers omitted.",
      "synthetic-draft": "Configured synthetic paper draft request; host credentials and required idempotency header value omitted.",
    };
    lines.push("- " + (contexts[example.request.context] ?? "Configured seed fixture read.") + " Checked response: " +
      code(example.response.status) + " " + code(example.response.mediaType) + ".", "");
    const { context, ...args } = example.request;
    if (Object.keys(args).length) lines.push("  Fixture request fields (omitted values are not wire-valid IDs):", "", ...blocks(args));
    if (example.response.excerpt) lines.push("  Response excerpt (only selected safe fields):", "", ...blocks(example.response.excerpt));
    else lines.push("  No safe JSON excerpt retained; the test checks the full response against the declared schema.", "");
  }
  return lines;
}

export function renderApiReference(document, catalog) {
  const operations = operationList(document);
  const examples = indexExamples(operations, catalog);
  const registry = schemaRegistry(document.components.schemas);
  const groups = new Map();
  const add = (tag, operation) => { if (!groups.has(tag)) groups.set(tag, []); groups.get(tag).push(operation); };
  for (const item of operations) {
    const tags = item.operation.tags;
    requireValue(tags === undefined || Array.isArray(tags) && tags.every(tag => typeof tag === "string") &&
      new Set(tags).size === tags.length && !tags.includes("Untagged"), "invalid operation tags");
    for (const tag of tags?.length ? tags : ["Untagged"]) add(tag, item);
  }
  const lines = ["# API reference", "", "Generated by `node scripts/gen-api-docs.mjs --write`; `--check` rejects drift.",
    "", "Contract source: [OpenAPI document](openapi.json), version " + code(document.info.version) +
      " (OpenAPI " + code(document.openapi) + ").",
    "", "Examples source: [synthetic contract fixture catalog](../" + fixturePath + "), verified against in-process server responses by " +
      "[the contract tests](../packages/integration/test/openapi-contract.synthetic.test.ts). They contain only selected fixture inputs and safe response excerpts.",
    "", "**Synthetic, offline evidence only — not deployment, safety, financial eligibility, production availability or qualification evidence.**",
    "", "Unknown or absent operation metadata does not establish availability. Experimental is an explicit marker when supplied, otherwise an editorial grouping of scaffold and requires-configuration operations; it does not change server behavior. Frontier-pending describes a denied effect or client policy, not a usable execution path.",
    "", "Example credentials, headers, opaque identifiers, arbitrary bodies and response diagnostics are omitted. The examples are illustrative excerpts, not executable requests, and response excerpts do not replace the complete wire schemas. Exact decimal strings remain text; synthetic fixture values are not actual funds.",
    "", ...(document.info.description ? [text(document.info.description), ""] : []),
    "Operations are grouped by their declared OpenAPI tags. The Untagged section uses route-family subgroups only for navigation.", "",
    "**Operations:** " + operations.length + ". **Component schemas:** " + Object.keys(document.components.schemas).length + ".", "",
    "## Security schemes", "", ...table(["Scheme", "Type", "Description"], entries(document.components?.securitySchemes).map(([name, scheme]) =>
      [code(name), code(scheme.type) + (scheme.scheme ? " / " + code(scheme.scheme) : ""), text(scheme.description ?? "—")]))];
  for (const [tag, list] of [...groups].sort(([a], [b]) => compare(a, b))) {
    lines.push("## " + text(tag), "");
    const tagInfo = document.tags?.find(t => t.name === tag);
    if (tagInfo?.description) lines.push(text(tagInfo.description), "");
    if (tag !== "Untagged") {
      for (const item of list) lines.push(...operationLines(item, registry.describe, examples.get(item.label), "###"));
      continue;
    }
    const families = new Map();
    for (const item of list) {
      const parts = item.path.split("/").filter(Boolean);
      const family = "/" + parts.slice(0, parts[0] === "v1" ? 2 : 1).join("/");
      if (!families.has(family)) families.set(family, []);
      families.get(family).push(item);
    }
    for (const [family, members] of [...families].sort(([a], [b]) => compare(a, b))) {
      lines.push("### " + code(family), "");
      for (const item of members) lines.push(...operationLines(item, registry.describe, examples.get(item.label), "####"));
    }
  }
  lines.push(...registry.render());
  return lines.join("\n").trimEnd() + "\n";
}

export function generateApiDocs({ document, examples, target = targetPath, check = true }) {
  const output = renderApiReference(document, examples);
  if (check) {
    let recorded;
    try { recorded = readFileSync(target, "utf8"); }
    catch { throw new Error("API reference missing; run node scripts/gen-api-docs.mjs --write"); }
    if (recorded !== output) throw new Error("API reference stale; run node scripts/gen-api-docs.mjs --write");
  } else writeFileSync(target, output);
  return output;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2);
    if (args.length !== 1 || !["--check", "--write"].includes(args[0])) throw new Error("Usage: node scripts/gen-api-docs.mjs --check|--write");
    generateApiDocs({ document: JSON.parse(readFileSync(documentPath, "utf8")),
      examples: JSON.parse(readFileSync(fixturePath, "utf8")), check: args[0] === "--check" });
    console.log("API reference " + (args[0] === "--check" ? "current" : "generated"));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "API reference generation failed");
    process.exitCode = 1;
  }
}
