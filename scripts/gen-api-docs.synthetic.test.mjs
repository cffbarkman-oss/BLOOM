import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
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

const root = fileURLToPath(new URL("..", import.meta.url));
const reverseKeys = value => JSON.parse(JSON.stringify(value, (_, v) => v && typeof v === "object" && !Array.isArray(v)
  ? Object.fromEntries(Object.entries(v).reverse()) : v));
const refusal = run => {
  try { run(); } catch (error) { return error; }
  return assert.fail("expected a refusal");
};
const at = (output, needles) => needles.map(needle => {
  const index = output.indexOf(needle);
  assert.ok(index >= 0, "missing " + needle);
  return index;
});
const assertOrder = (output, needles) => {
  const found = at(output, needles);
  assert.deepEqual(found, [...found].sort((a, b) => a - b), needles.join(" < "));
};

test("the committed reference does not depend on key order anywhere in the real contract or catalog", () => {
  const contract = JSON.parse(readFileSync(join(root, "docs/openapi.json"), "utf8"));
  const catalog = JSON.parse(readFileSync(join(root, "packages/integration/test/fixtures/api-docs-examples.synthetic.json"), "utf8"));
  const committed = readFileSync(join(root, "docs/api-reference.md"), "utf8");
  // Boolean asserts, since diffing two 30,000 line texts would hang the reporter.
  assert.ok(renderApiReference(contract, catalog) === committed, "declared key order");
  assert.ok(renderApiReference(reverseKeys(contract), reverseKeys(catalog)) === committed, "reversed key order");
});

test("routes, methods, response codes, media types, headers and schemas render in code-unit order", () => {
  const body = { schema: { type: "string" } };
  const read = (operationId, extra = {}) => op({ operationId, tags: ["t"], parameters: [], ...extra });
  const d = document();
  d.components.schemas = { Zeta: { type: "string" }, alpha: { type: "string" }, Example: d.components.schemas.Example };
  d.paths = {
    "/b": { post: read("postB", { responses: { 401: { description: "denied", content: { "application/json": body } } } }), get: read("getB") },
    "/a": { get: read("getA", { responses: {
      default: { description: "other" }, "4XX": { description: "range" }, 404: { description: "absent" },
      200: { description: "ok", headers: { "X-B": body, "X-A": body }, content: { "text/plain": body, "application/json": body } },
    } }) },
  };
  const e = examples(example({ operation: "GET /b", request: {} }), example({ operation: "GET /a", request: {} }));
  e.postDenials = [example({ operation: "POST /b", request: { context: "unauthenticated-no-body" },
    response: { status: 401, mediaType: "application/json", excerpt: { error: { code: "unauthorized" } } } })];
  const output = renderApiReference(d, e);
  assertOrder(output, ["### `GET /a`", "| `200` | ok | `application/json`", "; `text/plain`", "| `404` |", "| `4XX` |", "| `default` |",
    "| `200` | `X-A` |", "| `200` | `X-B` |", "### `GET /b`", "### `POST /b`", "### Example", "### Zeta", "### alpha"]);
  assert.equal(renderApiReference(reverseKeys(d), reverseKeys(e)), output);
});

test("parameters render by location and path template, keep declared query order, and honour overrides", () => {
  const p = (location, name, extra = {}) => ({ name, in: location, required: location === "path", schema: { type: "string" }, ...extra });
  const render = (shared, own) => {
    const d = document();
    d.paths = { "/x/{second}/{first}": { parameters: shared, get: op({ parameters: own }) } };
    return renderApiReference(d, examples(example({ operation: "GET /x/{second}/{first}", request: {} })));
  };
  const own = [p("cookie", "c"), p("header", "h"), p("query", "z"), p("query", "a"), p("path", "first"), p("path", "second")];
  const output = render([], own);
  assertOrder(output, ["| `second` | `path`", "| `first` | `path`", "| `z` | `query`", "| `a` | `query`", "| `h` | `header`", "| `c` | `cookie`"]);
  assert.equal(render(own.slice(4), own.slice(0, 4)), output);
  const overridden = render([p("query", "z", { description: "shared text" })], own);
  assert.equal(overridden, output);
  assert.equal(own[0].name, "c", "the input list must not be reordered in place");
});

test("security schemes follow the declared scopes, then name order, whatever the key order", () => {
  const render = (requirement, scopes) => {
    const d = document();
    d.components.securitySchemes = Object.fromEntries(["bark-read", "bark-help-principal", "bark-help-author", "other"]
      .map(name => [name, { type: "http", scheme: "bearer" }]));
    d.paths["/observations/{asset}"].get = op({ security: [requirement], "x-required-scopes": scopes });
    return /^Security requirements: .*$/m.exec(renderApiReference(d, examples(example())))[0];
  };
  const requirement = { other: [], "bark-help-author": [], "bark-help-principal": [], "bark-read": [] };
  const scopes = ["read", "help:principal", "help:author"];
  const expected = "Security requirements: `bark-read` AND `bark-help-principal` AND `bark-help-author` AND `other`.";
  assert.equal(render(requirement, scopes), expected);
  assert.equal(render(reverseKeys(requirement), scopes), expected);
  const byName = "Security requirements: `bark-help-author` AND `bark-help-principal` AND `bark-read` AND `other`.";
  assert.equal(render(requirement, undefined), byName);
  assert.equal(render(reverseKeys(requirement), undefined), byName);
});

test("a malformed OpenAPI document is refused with the location of the fault", () => {
  const get = d => d.paths["/observations/{asset}"].get;
  const ok = d => get(d).responses["200"];
  const schemas = d => d.components.schemas;
  const cases = [
    ["root must be an object", () => null],
    ["root must be an object", () => []],
    ...[undefined, 3.1, "", "2.0", "3.0.3", "3.1", "3.1.0\n"].map(value => ["openapi must be a 3.1.x version string", d => { d.openapi = value; }]),
    ...[undefined, null, [], "info"].map(value => ["info must be an object", d => { d.info = value; }]),
    ["info.title must be a non-empty string", d => { delete d.info.title; }],
    ["info.version must be a non-empty string", d => { d.info.version = 1; }],
    ["info has a description that is not text", d => { d.info.description = {}; }],
    ...[undefined, null, [], "/x", {}].map(value => ["paths must be a non-empty object", d => { d.paths = value; }]),
    ["components must be an object", d => { delete d.components; }],
    ["components.schemas must be an object", d => { d.components.schemas = []; }],
    ["components.securitySchemes must be an object", d => { d.components.securitySchemes = []; }],
    ["security scheme \"bark-read\" must declare a type", d => { d.components.securitySchemes["bark-read"] = {}; }],
    ["tags must be a list of uniquely named tags", d => { d.tags = [{ name: "a" }, { name: "a" }]; }],
    ["path \"observations\" must start with /", d => { d.paths.observations = {}; }],
    ["path \"/x\" must start with / and hold an object", d => { d.paths["/x"] = null; }],
    ["path \"/x\" has an unsupported field \"$ref\"", d => { d.paths["/x"] = { $ref: "#/elsewhere" }; }],
    ["path \"/x\" has an unsupported field \"fetch\"", d => { d.paths["/x"] = { fetch: op() }; }],
    ["GET /observations/{asset} must be an object with an operationId", d => { delete get(d).operationId; }],
    ["GET /x repeats operationId \"getExample\"", d => { d.paths["/x"] = { get: op({ parameters: [] }) }; }],
    ["GET /observations/{asset} has a summary that is not text", d => { get(d).summary = { text: "x" }; }],
    ["GET /observations/{asset} parameters must be a list", d => { get(d).parameters = {}; }],
    ["has an unsupported parameter or parameter reference", d => { get(d).parameters.push({ $ref: "#/components/parameters/x" }); }],
    ["has an unsupported parameter or parameter reference", d => { get(d).parameters[1].in = "body"; }],
    ["query parameter \"limit\" is declared twice", d => { get(d).parameters.push(get(d).parameters[1]); }],
    ["query parameter \"limit\" has an invalid required flag", d => { get(d).parameters[1].required = "no"; }],
    ["query parameter \"limit\" schema must be a schema object or boolean", d => { delete get(d).parameters[1].schema; }],
    ["path parameters must be required and match the path template", d => { get(d).parameters.shift(); }],
    ["path parameters must be required and match the path template", d => { get(d).parameters[0].required = false; }],
    ["path parameters must be required and match the path template", d => { get(d).parameters[0].name = "mint"; }],
    ["has an unsupported request body", d => { get(d).requestBody = { $ref: "#/components/requestBodies/x" }; }],
    ["request body content must be an object", d => { get(d).requestBody = {}; }],
    ["GET /observations/{asset} must declare responses", d => { get(d).responses = {}; }],
    ["response \"20\" is not a response code", d => { get(d).responses["20"] = { description: "x" }; }],
    ["response \"404\" is unsupported", d => { get(d).responses["404"] = { $ref: "#/components/responses/x" }; }],
    ["response \"200\" \"application/json\" schema must be a schema object", d => { ok(d).content["application/json"] = {}; }],
    ["response \"200\" headers must be an object", d => { ok(d).headers = []; }],
    ["header \"X-Observation\" schema must be a schema object", d => { delete ok(d).headers["X-Observation"].schema; }],
    ["malformed or names an undeclared scheme", d => { get(d).security = [{ "bark-absent": [] }]; }],
    ["malformed or names an undeclared scheme", d => { get(d).security = { "bark-read": [] }; }],
    ["malformed or names an undeclared scheme", d => { get(d).security = [{ constructor: [] }]; }],
    ["has invalid x-required-scopes", d => { get(d)["x-required-scopes"] = "read"; }],
    ["has an invalid x-surface", d => { get(d)["x-surface"] = "scaffold"; }],
    ["has an invalid x-rate-limit", d => { get(d)["x-rate-limit"] = { max: 0, windowSeconds: 60 }; }],
    ["GET /observations/{asset} has invalid tags", d => { get(d).tags = ["a", "a"]; }],
    ["component schema \"a b\" is unsupported", d => { schemas(d)["a b"] = {}; }],
    ["component schema \"example\" has an ambiguous anchor", d => { schemas(d).example = {}; }],
    ["component schema \"Example\" has an invalid type", d => { schemas(d).Example.type = 7; }],
    ["component schema \"Example\" has an invalid required list", d => { schemas(d).Example.required = "units"; }],
    ["component schema \"Example\" has invalid properties", d => { schemas(d).Example.properties = []; }],
    ["component schema \"Example\".properties[\"state\"].anyOf[1] must be a schema object", d => { schemas(d).Example.properties.state.anyOf[1] = null; }],
    ["component schema \"Example\" has an invalid oneOf", d => { schemas(d).Example.oneOf = []; }],
    ["unresolved schema reference \"#/components/schemas/Absent\"", d => { ok(d).content["application/json"].schema.$ref = "#/components/schemas/Absent"; }],
    ["component schema \"Example\".allOf[0] has an unresolved schema reference", d => { schemas(d).Example.allOf = [{ $ref: "#/components/schemas/toString" }]; }],
    ["component schema \"Example\".items has an unsupported schema reference", d => { schemas(d).Example.items = { $ref: "https://example.invalid/x" }; }],
  ];
  for (const [expected, mutate] of cases) {
    const d = document();
    const replaced = mutate(d);
    const { message } = refusal(() => renderApiReference(replaced === undefined ? d : replaced, examples(example())));
    assert.ok(message.startsWith("invalid OpenAPI document: ") && message.includes(expected), expected + " <- " + message);
    assert.ok(!message.includes("\n"), "diagnostic must stay on one line: " + expected);
  }
});

test("an unmatched or unsafe synthetic example is refused by position without echoing its values", () => {
  const marker = "synthetic-marker-value";
  const where = "synthetic API example reads[0] for \"GET /observations/{asset}\" ";
  const response = extra => ({ status: 200, mediaType: "application/json", ...extra });
  const cases = [
    ["synthetic API example reads[1] for \"GET /gone\" matches no OpenAPI operation", examples(example(), example({ operation: "GET /gone" }))],
    ["synthetic API example reads[0] for \"get /observations/{asset}\" matches no", examples(example({ operation: "get /observations/{asset}" }))],
    ["synthetic API example reads[0] for (not a string) matches no", examples(example({ operation: undefined }))],
    ["synthetic API example reads[1] for \"GET /observations/{asset}\" is a duplicate", examples(example(), example())],
    ["synthetic API example reads[0] is unlabelled or invalid", examples(example({ synthetic: "true" }))],
    ["synthetic API example reads[0] is unlabelled or invalid", examples(null)],
    [where + "has an undocumented request or response", examples(example({ response: response({ status: 404 }) }))],
    [where + "has an undocumented request or response", examples(example({ response: response({ mediaType: "toString" }) }))],
    [where + "has an unexpected or unsafe query parameter", examples(example({ request: { query: { asset: marker } } }))],
    [where + "has an unexpected or unsafe path parameter", examples(example({ request: { params: { asset: marker + "/../x" } } }))],
    [where + "has an unexpected or unsafe body", examples(example({ request: { body: { note: marker } } }))],
    [where + "has an unexpected or unsafe response excerpt", examples(example({ response: response({ excerpt: { state: marker } }) }))],
    ["postDenials[0] for \"GET /observations/{asset}\" is in the wrong section", { ...examples(example()), postDenials: [example()] }],
    ["missing synthetic example for GET /observations/{asset}", examples()],
    ["missing or unlabelled synthetic API example catalog", undefined],
    ["missing or unlabelled synthetic API example catalog", { ...examples(example()), draft: undefined }],
    ["missing or unlabelled synthetic API example catalog", { ...examples(example()), extra: [] }],
  ];
  for (const [expected, catalog] of cases) {
    const { message } = refusal(() => renderApiReference(document(), catalog));
    assert.ok(message.includes(expected), expected + " <- " + message);
    assert.ok(!message.includes(marker), "fixture value echoed: " + expected);
  }
});

test("check mode makes no write call and no network call on match, drift, absence or an unreadable target", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-api-docs-check-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const input = { document: document(), examples: examples(example()) };
  const target = join(dir, "reference.md"), stale = join(dir, "stale.md"), absent = join(dir, "absent.md");
  const current = generateApiDocs({ ...input, target, check: false });
  const lines = current.split("\n");
  writeFileSync(stale, current.replace("Read a synthetic example", "Edited by hand"));
  const listing = () => readdirSync(dir).map(name => [name, readFileSync(join(dir, name), "utf8"), statSync(join(dir, name)).mtimeMs]);
  const before = listing();

  const calls = [];
  const writers = Object.keys(fs).filter(name => typeof fs[name] === "function" &&
    /^(?:write|append|copy|cp|rename|rm|unlink|truncate|ftruncate|mkdir|mkdtemp|link|symlink|chmod|fchmod|lchmod|chown|fchown|lchown|utimes|futimes|lutimes|open|createWriteStream)/.test(name));
  assert.ok(["writeFileSync", "openSync", "renameSync", "rmSync"].every(name => writers.includes(name)));
  for (const name of writers) t.mock.method(fs, name, () => { calls.push(name); throw new Error("write attempted"); });
  t.mock.method(net.Socket.prototype, "connect", () => { calls.push("connect"); throw new Error("network attempted"); });
  t.mock.method(globalThis, "fetch", () => { calls.push("fetch"); throw new Error("network attempted"); });
  syncBuiltinESMExports();
  try {
    assert.equal(generateApiDocs({ ...input, target, check: true }), current);
    assert.equal(generateApiDocs({ ...input, target }), current, "check is the default");
    const staleLine = lines.indexOf("Read a synthetic example") + 1;
    assert.ok(staleLine > 1);
    assert.equal(refusal(() => generateApiDocs({ ...input, target: stale, check: true })).message,
      "API reference stale from line " + staleLine + "; run node scripts/gen-api-docs.mjs --write");
    assert.match(refusal(() => generateApiDocs({ ...input, target: absent, check: true })).message, /^API reference missing; run /);
    assert.equal(refusal(() => generateApiDocs({ ...input, target: dir, check: true })).message, "API reference unreadable (EISDIR)");
    for (const check of [0, null, "", "false"]) {
      assert.equal(refusal(() => generateApiDocs({ ...input, target: stale, check })).message, "check must be true or false");
    }
    // Control: the same traps do catch the write path, so the empty call list below means something.
    assert.deepEqual(calls, []);
    assert.throws(() => generateApiDocs({ ...input, target, check: false }), /write attempted/);
    assert.deepEqual(calls, ["writeFileSync"]);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
  assert.deepEqual(listing(), before);
  assert.equal(existsSync(absent), false);
});

test("drift is located for truncated, extended and CRLF references", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-api-docs-drift-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const target = join(dir, "reference.md");
  const input = { document: document(), examples: examples(example()), target };
  const current = generateApiDocs({ ...input, check: false });
  const count = current.split("\n").length;
  for (const [recorded, line] of [["", 1], [current.replaceAll("\n", "\r\n"), 1], [current.slice(0, -1), count], [current + "x", count], [current + "\n", count + 1]]) {
    writeFileSync(target, recorded);
    assert.match(refusal(() => generateApiDocs({ ...input, check: true })).message, new RegExp("^API reference stale from line " + line + ";"));
    assert.equal(readFileSync(target, "utf8"), recorded);
  }
});

test("a refused input leaves the previous reference untouched in write mode", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-api-docs-write-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const target = join(dir, "reference.md");
  writeFileSync(target, "previous\n");
  assert.throws(() => generateApiDocs({ document: { ...document(), paths: undefined }, examples: examples(example()), target, check: false }), /paths/);
  assert.throws(() => generateApiDocs({ document: document(), examples: examples(), target, check: false }), /missing synthetic example/);
  assert.equal(readFileSync(target, "utf8"), "previous\n");
});

test("the command line reports one clear line and exits nonzero on every refusal", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-api-docs-cli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const put = (path, value) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), typeof value === "string" ? value : JSON.stringify(value));
  };
  const cli = (...args) => {
    const result = spawnSync(process.execPath, [join(root, "scripts/gen-api-docs.mjs"), ...args], { cwd: dir, encoding: "utf8", timeout: 30_000 });
    return [result.status, result.stdout, result.stderr];
  };
  const contract = "docs/openapi.json", catalog = "packages/integration/test/fixtures/api-docs-examples.synthetic.json";
  const reference = join(dir, "docs/api-reference.md");
  put(contract, document());
  put(catalog, examples(example()));
  assert.deepEqual(cli("--check"), [1, "", "API reference missing; run node scripts/gen-api-docs.mjs --write\n"]);
  assert.equal(existsSync(reference), false);
  assert.deepEqual(cli("--write"), [0, "API reference generated\n", ""]);
  assert.deepEqual(cli("--check"), [0, "API reference current\n", ""]);
  assert.equal(readFileSync(reference, "utf8"), renderApiReference(document(), examples(example())));
  const usage = [1, "", "Usage: node scripts/gen-api-docs.mjs --check|--write\n"];
  assert.deepEqual(cli(), usage);
  assert.deepEqual(cli("--check", "--write"), usage);
  put(contract, "{ not json");
  assert.deepEqual(cli("--check"), [1, "", contract + " is not valid JSON\n"]);
  put(contract, { ...document(), info: undefined });
  assert.deepEqual(cli("--write"), [1, "", "invalid OpenAPI document: info must be an object\n"]);
  put(contract, document());
  put(catalog, "[");
  assert.deepEqual(cli("--check"), [1, "", catalog + " is not valid JSON\n"]);
  assert.equal(readFileSync(reference, "utf8"), renderApiReference(document(), examples(example())));
});
