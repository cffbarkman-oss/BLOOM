import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { renderApiReference, generateApiDocs } from "./gen-api-docs.mjs";

const op = (extra = {}) => ({
  operationId: "getExample",
  summary: "Read a synthetic example",
  tags: ["observations"],
  parameters: [
    { name: "asset", in: "path", required: true, schema: { type: "string", minLength: 1 } },
    { name: "limit", in: "query", required: false, schema: { type: "integer", minimum: 1, maximum: 10 } },
  ],
  responses: {
    "200": { description: "Observed record", content: { "application/json": { schema: { $ref: "#/components/schemas/Example" } } },
      headers: { "X-Observation": { required: false, schema: { type: "string", enum: ["unknown", "stale"] } } } },
  },
  "x-client": "read-draft",
  "x-surface": { status: "requires-configuration", whenUnconfigured: { status: 501, code: "not_implemented" },
    evidenceShape: "Synthetic fixture observation only." },
  "x-required-scopes": ["read"],
  security: [{ "bark-read": [] }],
  "x-rate-limit": { max: 3, windowSeconds: 60 },
  ...extra,
});
const document = () => ({
  openapi: "3.1.0", info: { title: "Synthetic API", version: "0.0.1", description: "Not a production service." },
  paths: { "/observations/{asset}": { get: op() } },
  components: { schemas: { Example: { type: "object", properties: { units: { type: "string", pattern: "^[0-9]+$" },
    state: { anyOf: [{ const: "unknown" }, { type: "null" }] } }, required: ["units"], additionalProperties: false } },
  securitySchemes: { "bark-read": { type: "http", scheme: "bearer" } } },
});
const example = (extra = {}) => ({
  synthetic: true, operation: "GET /observations/{asset}", request: { params: { asset: "synthetic-asset" }, query: { limit: 2 } },
  response: { status: 200, mediaType: "application/json", excerpt: { state: "unknown" } }, ...extra,
});
const examples = (...reads) => ({ synthetic: true, reads, postDenials: [], frontierDenials: [], draft: [] });

test("API reference groups tags, documents all parameters, response headers, and named schema constraints", () => {
  const output = renderApiReference(document(), examples(example()));
  for (const expected of ["## observations", "GET /observations/{asset}", "getExample", "asset", "path", "required",
    "limit", "query", "minimum", "maximum", "200", "application/json", "X-Observation", "unknown",
    "Example", "units", "^[0-9]+$", "additionalProperties", "anyOf", "bark-read", "3", "60"]) assert.ok(output.includes(expected), expected);
  assert.match(output, /Experimental.*requires-configuration/i);
  assert.match(output, /Synthetic.*fixture observation only/);
  assert.match(output, /synthetic-asset/);
  assert.match(output, /excerpt/i);
  assert.match(output, /not.*qualification/i);
});

test("frontier pending and explicit experimental metadata stay visible without inventing lifecycle or authorization", () => {
  const d = document();
  d.paths["/orders"] = { post: op({ operationId: "postOrders", tags: undefined, parameters: [],
    "x-client": "frontier-pending", "x-surface": { why: "legacy unimplemented" },
    responses: { "501": { description: "Service not implemented", content: { "application/json": { schema: { type: "object" } } } } } }) };
  d.paths["/pending"] = { post: op({ operationId: "postPending", parameters: [],
    "x-client": "frontier-pending", "x-surface": { status: "frontier-pending" },
    responses: { "501": { description: "Frontier pending", content: { "application/json": { schema: { type: "object" } } } } } }) };
  d.paths["/trial"] = { get: op({ operationId: "getTrial", parameters: [], tags: undefined, "x-experimental": true, "x-surface": {} }) };
  const e = examples(example(), example({ operation: "GET /trial", request: {} }));
  e.frontierDenials = ["/orders", "/pending"].map((path, i) => example({ operation: "POST " + path,
    request: { context: i ? "configured-frontier-denial" : "unconfigured-service-denial" }, response: { status: 501, mediaType: "application/json", excerpt: { error: { code: i ? "frontier-pending" : "not_implemented" } } } }));
  const output = renderApiReference(d, e);
  assert.match(output, /Untagged/);
  assert.match(output, /Frontier-pending.*client/i);
  assert.match(output, /not_implemented/);
  assert.match(output, /Frontier-pending.*server/i);
  assert.match(output, /Experimental.*explicit/i);
});

test("API reference rejects missing, stale, unlabelled or undocumented fixture examples", () => {
  for (const e of [examples(), examples(example({ synthetic: false })), examples(example({ operation: "GET /unknown" })),
    examples(example({ response: { status: 999, mediaType: "application/json" } }))]) {
    assert.throws(() => renderApiReference(document(), e));
  }
  assert.throws(() => renderApiReference(document(), { ...examples(example()), synthetic: false }));
  assert.throws(() => renderApiReference(document(), examples(example({ request: { params: { token: "synthetic-credential" } } }))));
});

test("reference output is deterministic across input object ordering and check rejects drift without writes", () => {
  const d = document(), e = examples(example());
  const reordered = JSON.parse(JSON.stringify(d, (_, value) => value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).reverse()) : value));
  assert.equal(renderApiReference(d, e), renderApiReference(reordered, e));
  const dir = mkdtempSync(join(tmpdir(), "bark-api-docs-synthetic-"));
  try {
    const target = join(dir, "reference.md");
    generateApiDocs({ document: d, examples: e, target, check: false });
    const expected = readFileSync(target, "utf8");
    assert.equal(expected, renderApiReference(d, e));
    assert.doesNotThrow(() => generateApiDocs({ document: d, examples: e, target, check: true }));
    writeFileSync(target, "stale\n");
    assert.throws(() => generateApiDocs({ document: d, examples: e, target, check: true }), /stale/i);
    assert.equal(readFileSync(target, "utf8"), "stale\n");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
