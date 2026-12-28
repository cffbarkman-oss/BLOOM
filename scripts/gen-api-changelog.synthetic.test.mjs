import { test } from "node:test";
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { breakingChanges, changelogCovers, contractDigest } from "./openapi-compat.mjs";
import { classifyChanges, renderComparison, updateChangelog, loadBaseline, generateApiChangelog } from "./gen-api-changelog.mjs";

const commit = "a".repeat(40);
const fixture = {
  synthetic: true,
  openapi: "3.1.0",
  info: { title: "Synthetic contract", version: "1.0.0" },
  paths: {
    "/records/{id}": { get: {
      operationId: "getRecord", security: [], parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
      responses: { "200": { content: { "application/json": { schema: { $ref: "#/components/schemas/Record" } } } } },
    } },
    "/old": { get: { operationId: "getOld", security: [], responses: { "200": { description: "Synthetic" } } } },
  },
  components: { schemas: { Record: { type: "object", properties: { units: { type: "string" } }, required: ["units"], additionalProperties: false } } },
};

test("changelog classifies added and deprecated routes alongside exact comparator findings through schema references", () => {
  const next = structuredClone(fixture);
  next.paths["/added"] = { get: structuredClone(next.paths["/old"].get) };
  next.paths["/added"].get.operationId = "getAdded";
  next.paths["/records/{id}"].get.deprecated = true;
  next.paths["/records/{id}"].get.parameters.push({ name: "extra", in: "query", schema: { type: "string" } });
  delete next.paths["/old"];
  next.components.schemas.Record.properties.units.type = "number";
  const result = classifyChanges(fixture, next);
  assert.ok(result.added.includes("GET /added: operation added"));
  assert.ok(result.added.includes("GET /records/{id}: parameter added: query:extra"));
  assert.ok(result.deprecated.includes("GET /records/{id}: operation deprecated"));
  assert.deepEqual(result.breaking, breakingChanges(fixture, next));
  assert.ok(result.breaking.includes("GET /old: operation removed"));
  assert.ok(result.breaking.includes("GET /records/{id}: response changed: 200 application/json"));
  assert.ok(result.other.includes("components/schemas/Record: component changed"));
});

test("changelog reports parameter and schema deprecations and nonbreaking metadata without a safety claim", () => {
  const next = structuredClone(fixture);
  next.paths["/records/{id}"].get.parameters[0].deprecated = true;
  next.components.schemas.Record.properties.units.deprecated = true;
  next.paths["/old"].get.summary = "Updated synthetic summary";
  const result = classifyChanges(fixture, next);
  assert.ok(result.deprecated.includes("GET /records/{id}: parameter deprecated: path:id"));
  assert.ok(result.deprecated.includes("components/schemas/Record/properties/units: deprecated"));
  assert.ok(result.other.includes("GET /old: operation field added: summary") || result.added.includes("GET /old: operation field added: summary"));
  assert.doesNotMatch(renderComparison(fixture, next, commit), /Updated synthetic summary/, "do not copy arbitrary descriptions");
});

test("request-compatible schema additions are visible and a new required parameter is both added and breaking", () => {
  const baseline = structuredClone(fixture);
  baseline.components.schemas.Request = structuredClone(baseline.components.schemas.Record);
  baseline.paths["/write"] = { post: { operationId: "postWrite", security: [],
    requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/Request" } } } },
    responses: { "200": { description: "Synthetic outcome" } } } };
  const next = structuredClone(baseline);
  next.components.schemas.Request.properties.label = { type: "string" };
  next.paths["/write"].post.responses["200"].headers = { "X-Synthetic": { schema: { type: "string" } } };
  const compatible = classifyChanges(baseline, next);
  assert.deepEqual(compatible.breaking, []);
  assert.ok(compatible.other.includes("components/schemas/Request: component changed"));
  assert.ok(compatible.added.includes("components/schemas/Request/properties/label: schema definition added"));
  assert.ok(compatible.added.includes("POST /write: response 200: header added: X-Synthetic"));
  next.paths["/write"].post.parameters = [{ in: "query", name: "required", schema: { type: "string" }, required: true }];
  const breaking = classifyChanges(baseline, next);
  assert.ok(breaking.added.includes("POST /write: parameter added: query:required"));
  assert.ok(breaking.breaking.includes("POST /write: required parameter added: query:required"));
});

test("initial adoption enumerates all additions without inventing a baseline digest", () => {
  const result = classifyChanges(null, fixture);
  assert.deepEqual(result.breaking, []);
  assert.ok(result.added.includes("GET /old: operation added"));
  assert.ok(result.added.includes("GET /records/{id}: operation added"));
  const output = renderComparison(null, fixture, commit);
  assert.match(output, /No OpenAPI document at base commit/);
  assert.ok(output.includes(contractDigest(fixture)));
  assert.match(output, /Synthetic comparison/);
  assert.doesNotMatch(output, /^- Contract:/m);
});

test("generated changelog comparisons append idempotently and never acknowledge breaking changes", () => {
  const next = structuredClone(fixture);
  delete next.paths["/old"];
  const manual = "# API contract changelog\n\n## Historical notes\n\nExisting migration guidance.\n";
  const first = updateChangelog(manual, fixture, next, commit);
  assert.ok(first.startsWith(manual));
  assert.equal(updateChangelog(first, fixture, next, commit), first);
  assert.equal(changelogCovers(fixture, next, first), false, "generated reporting is not review or an acknowledgment");
  const reviewed = first + "\n- Contract: " + contractDigest(fixture) + " -> " + contractDigest(next) + "\n";
  assert.equal(updateChangelog(reviewed, fixture, next, commit), reviewed);
  assert.equal(changelogCovers(fixture, next, reviewed), true, "manual acknowledgment remains valid");
  const another = structuredClone(next);
  another.paths["/new"] = { get: structuredClone(fixture.paths["/old"].get) };
  const second = updateChangelog(reviewed, fixture, another, commit);
  assert.ok(second.startsWith(reviewed));
  assert.notEqual(second, reviewed);
  assert.equal(updateChangelog(second, fixture, another, commit), second);
  assert.equal(updateChangelog(second, fixture, another, "b".repeat(40)), second, "identical baseline content at a new commit is the same comparison");
  assert.equal(updateChangelog(second, another, another, "b".repeat(40)), second, "no-diff baseline retains the complete changelog");
  const newBase = updateChangelog(second, next, another, "b".repeat(40));
  assert.ok(newBase.startsWith(second));
  assert.notEqual(newBase, second, "a changed baseline contract gets a new comparison");
});

test("generated changelog check is read-only, catches missing/stale current entries, and preserves older entries", () => {
  const manual = "# API contract changelog\n";
  const next = structuredClone(fixture);
  delete next.paths["/old"];
  let source = JSON.stringify(next), changelog = manual, writes = 0;
  const git = (program, argv) => {
    assert.equal(program, "git");
    if (argv[0] === "rev-parse") return { status: 0, stdout: commit + "\n" };
    if (argv[0] === "ls-tree") return { status: 0, stdout: "100644 blob " + "b".repeat(40) + "\tdocs/openapi.json\n" };
    assert.deepEqual(argv, ["show", commit + ":docs/openapi.json"]);
    return { status: 0, stdout: JSON.stringify(fixture) };
  };
  const deps = { env: {}, run: git, read: path => path === "docs/openapi.json" ? source : changelog,
    write: (path, value) => { assert.equal(path, "docs/api-changelog.md"); writes++; changelog = value; } };
  assert.throws(() => generateApiChangelog("--check", deps), /stale/);
  assert.equal(changelog, manual);
  assert.equal(writes, 0);
  generateApiChangelog("--write", deps);
  const old = changelog;
  assert.equal(writes, 1);
  generateApiChangelog("--check", deps);
  generateApiChangelog("--write", deps);
  assert.equal(writes, 1, "exact output should not be rewritten");
  changelog = old.replace("GET /old: operation removed", "GET /old: synthetic edit");
  const altered = changelog;
  assert.throws(() => generateApiChangelog("--check", deps), /stale/);
  assert.equal(changelog, altered);
  generateApiChangelog("--write", deps);
  assert.equal(changelog, old);
  const newer = structuredClone(next);
  newer.paths["/new"] = { get: fixture.paths["/old"].get };
  source = JSON.stringify(newer);
  assert.throws(() => generateApiChangelog("--check", deps), /stale/);
  generateApiChangelog("--write", deps);
  assert.ok(changelog.startsWith(old));
  const historyTamper = changelog.replace("GET /old: operation removed", "GET /old: altered history");
  changelog = historyTamper;
  assert.throws(() => generateApiChangelog("--check", deps), /historical/);
  assert.equal(changelog, historyTamper);
  assert.throws(() => generateApiChangelog("--write", deps), /historical/);
  assert.equal(changelog, historyTamper, "historical generated entries must not be silently altered");
});

test("changelog baseline distinguishes absent file from Git errors and respects resolved ref override", () => {
  let calls = [];
  const run = (program, args) => {
    calls.push([program, args]);
    if (args[0] === "rev-parse") return { status: 0, stdout: commit + "\n" };
    if (args[0] === "ls-tree") return { status: 0, stdout: "" };
    assert.fail("no content should be read for an absent file");
  };
  assert.deepEqual(loadBaseline({ BARK_BASE_REF: "synthetic-base" }, run, { adoption: true }), { commit, document: null });
  assert.deepEqual(calls[0], ["git", ["rev-parse", "--verify", "--quiet", "--end-of-options", "synthetic-base^{commit}"]]);
  assert.deepEqual(calls[1], ["git", ["ls-tree", commit, "--", "docs/openapi.json"]]);
  assert.throws(() => loadBaseline({}, () => ({ status: 1, stdout: "" })), /base ref .* not found/);
  assert.throws(() => loadBaseline({}, (command, args) => args[0] === "rev-parse"
    ? { status: 0, stdout: commit + "\n" } : { status: 1, stdout: "" }), /cannot inspect/);
  for (const stdout of ["invalid", "120000 blob " + "b".repeat(40) + "\tdocs/openapi.json\n", "160000 commit " + "b".repeat(40) + "\tdocs/openapi.json\n"]) {
    assert.throws(() => loadBaseline({}, (command, args) => args[0] === "rev-parse"
      ? { status: 0, stdout: commit + "\n" } : { status: 0, stdout }), /invalid OpenAPI baseline tree entry/);
  }
  assert.throws(() => loadBaseline({}, (command, args) => args[0] === "rev-parse"
    ? { status: 0, stdout: commit + "\n" } : args[0] === "ls-tree"
      ? { status: 0, stdout: "100644 blob " + "b".repeat(40) + "\tdocs/openapi.json\n" } : { status: 1, stdout: "" }), /cannot read/);
});

test("changelog output is stable under JSON object-key reordering; malformed or ambiguous history fails closed", () => {
  const reorder = value => Array.isArray(value) ? value.map(reorder) : value !== null && typeof value === "object"
    ? Object.fromEntries(Object.entries(value).reverse().map(([k, v]) => [k, reorder(v)])) : value;
  assert.equal(renderComparison(null, fixture, commit), renderComparison(null, reorder(fixture), commit));
  assert.throws(() => classifyChanges(null, { synthetic: true, paths: null }), /OpenAPI/);
  const manual = "# API contract changelog\n";
  const generated = updateChangelog(manual, null, fixture, commit);
  assert.throws(() => updateChangelog(generated + generated.slice(manual.length), null, fixture, commit), /duplicate/);
  assert.throws(() => updateChangelog(generated.replace("<!-- bark-api-changelog:end -->", ""), null, fixture, commit), /unterminated/);
});

const media = schema => ({ "application/json": { schema } });
const ref = name => ({ $ref: "#/components/schemas/" + name });
const text = { type: "string" }, amount = { type: "number" };
const changeRequest = "POST /write: request body changed: application/json";
const changeResponse = "POST /write: response changed: 200 application/json";
/** One operation; its request and response schemas are under test. */
const contract = ({ request = text, response = text, schemas = {}, operation = {}, root = {} } = {}) => ({
  synthetic: true, openapi: "3.1.0", info: { title: "Synthetic contract", version: "1.0.0" },
  paths: { "/write": { post: { operationId: "postWrite", security: [], requestBody: { required: true, content: media(request) },
    responses: { "200": { description: "Synthetic outcome", content: media(response) } }, ...operation } } },
  components: { schemas }, ...root,
});
const breaking = (before, after) => classifyChanges(contract(before), contract(after)).breaking;
const frozen = value => {
  if (value !== null && typeof value === "object") Object.values(Object.freeze(value)).forEach(frozen);
  return value;
};
const reversed = value => Array.isArray(value) ? value.map(reversed) : value !== null && typeof value === "object"
  ? Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, reversed(item)])) : value;

test("removed paths, removed methods and tightened parameters are breaking, in sorted order always", () => {
  const before = contract({ operation: { parameters: [
    { name: "limit", in: "query", required: false, schema: { type: ["integer", "null"] } },
    { name: "cursor", in: "query", schema: { type: "string", maxLength: 64 } },
  ] } });
  before.paths["/write"].get = { operationId: "getWrite", responses: { "200": { description: "Synthetic" } } };
  before.paths["/gone"] = structuredClone(before.paths["/write"]);
  const after = structuredClone(before);
  delete after.paths["/gone"];
  delete after.paths["/write"].get;
  after.paths["/write"].post.parameters[0].required = true;
  after.paths["/write"].post.parameters[1].schema.maxLength = 32;
  after.paths["/write"].post.parameters.push({ name: "account", in: "header", required: true, schema: text });
  const expected = [
    "GET /gone: operation removed",
    "GET /write: operation removed",
    "POST /gone: operation removed",
    "POST /write: parameter changed: query:cursor",
    "POST /write: parameter changed: query:limit",
    "POST /write: required parameter added: header:account",
  ];
  const result = classifyChanges(frozen(before), frozen(after));
  assert.deepEqual(result.breaking, expected);
  assert.deepEqual(classifyChanges(reversed(before), reversed(after)), result, "input key order must not matter");
  for (const [name, list] of Object.entries(result)) assert.deepEqual(list, [...new Set(list)].sort(), name);
});

test("narrowed request types and widened response values are breaking, also behind a reference", () => {
  const object = (properties, required = []) => ({ type: "object", properties, required, additionalProperties: false });
  for (const [name, before, after] of [
    ["type list narrowed", { type: ["string", "null"] }, text],
    ["number narrowed to integer", amount, { type: "integer" }],
    ["enum value removed", { type: "string", enum: ["a", "b"] }, { type: "string", enum: ["a"] }],
    ["limit lowered", { type: "string", maxLength: 9 }, { type: "string", maxLength: 8 }],
    ["pattern added", text, { type: "string", pattern: "^a$" }],
    ["field now required", object({ a: text }), object({ a: text }, ["a"])],
    ["field removed", object({ a: text }), object({})],
    ["array items narrowed", { type: "array", items: { anyOf: [text, amount] } }, { type: "array", items: { anyOf: [text] } }],
  ]) {
    assert.deepEqual(breaking({ request: before }, { request: after }), [changeRequest], name);
    assert.deepEqual(breaking({ request: ref("Body"), schemas: { Body: before } }, { request: ref("Body"), schemas: { Body: after } }),
      [changeRequest], name + " behind a reference");
    // The same edit read backwards: the server may now send a value that old clients refuse.
    assert.deepEqual(breaking({ response: after }, { response: before }), [changeResponse], name + " as a widened response");
  }
  assert.deepEqual(breaking({ response: object({ a: text }, ["a"]) }, { response: object({ a: text }) }), [changeResponse],
    "a response field that may now be missing");
});

test("additive optional fields and stronger response promises are listed, not breaking", () => {
  const object = (type, properties, required = [], closed = true) =>
    ({ type, properties, required, ...(closed ? { additionalProperties: false } : {}) });
  for (const type of ["object", ["object", "null"]]) {
    const result = classifyChanges(contract({ request: object(type, { a: text }, ["a"]) }),
      contract({ request: object(type, { a: text, b: text }, ["a"]) }));
    assert.deepEqual(result.breaking, [], "optional request field");
    assert.ok(result.added.some(item => item.endsWith("/schema/properties/b: schema definition added")));
    assert.deepEqual(breaking({ response: object(type, { a: text }, [], false) }, { response: object(type, { a: text, b: text }, [], false) }), [],
      "optional field in an open response");
    assert.deepEqual(breaking({ response: object(type, { a: text }) }, { response: object(type, { a: text }, ["a"]) }), [],
      "a response field that is now always present");
  }
  const composed = extra => ({ response: { allOf: [ref("Base"), { description: "Synthetic" }] },
    schemas: { Base: { type: "object", properties: { a: text, ...extra } } } });
  assert.deepEqual(breaking(composed({}), composed({ b: text })), [], "optional field in an open composed response");
  const parameter = classifyChanges(contract(), contract({ operation: { parameters: [{ name: "page", in: "query", schema: text }] } }));
  assert.deepEqual(parameter, { added: ["POST /write: parameter added: query:page"], deprecated: [], breaking: [], other: [] });
  assert.deepEqual(breaking({ response: object("object", { a: text }) }, { response: object("object", { a: text, b: text }) }), [changeResponse],
    "a closed response tells clients to refuse unknown fields, so a new field breaks those clients");
});

test("tightening the comparator cannot see on its own is still reported as breaking", () => {
  const nullable = (extra = {}) => ({ type: ["object", "null"], properties: { a: text }, ...extra });
  const shared = (request, before, after) => [{ request, schemas: { Shared: before } }, { request, schemas: { Shared: after } }];
  for (const [name, before, after] of [
    ["nullable object gains a required field", { request: nullable() }, { request: nullable({ required: ["a"] }) }],
    ["nullable object closes", { request: nullable() }, { request: nullable({ additionalProperties: false }) }],
    ["untyped object gains a required field", { request: { properties: { a: text } } }, { request: { properties: { a: text }, required: ["a"] } }],
    ["reference to a reference", ...shared(ref("Outer"), text, amount).map(part => ({ ...part, schemas: { ...part.schemas, Outer: ref("Shared") } }))],
    ["limit beside a reference", { request: ref("Shared"), schemas: { Shared: text } },
      { request: { ...ref("Shared"), maxLength: 3 }, schemas: { Shared: text } }],
    ["target of allOf", ...shared({ allOf: [ref("Shared")] }, { type: ["string", "null"] }, text)],
    ["target of not", ...shared({ not: ref("Shared") }, text, { type: ["string", "null"] })],
    ["target of if", ...shared({ if: ref("Shared"), then: { type: "string" } }, amount, { type: "boolean" })],
    ["target of prefixItems", ...shared({ type: "array", prefixItems: [ref("Shared")] }, { type: ["string", "null"] }, text)],
    ["target of patternProperties", ...shared({ type: "object", patternProperties: { "^a": ref("Shared") } }, { type: ["string", "null"] }, text)],
    ["target beside unevaluatedProperties", ...shared({ allOf: [ref("Shared")], unevaluatedProperties: false },
      { type: "object", properties: { a: text } }, { type: "object", properties: {} })],
    ["array that may no longer have items", { request: { type: "array" } }, { request: { type: "array", items: false } }],
    ["field named like an inherited member", { request: { type: "object", properties: {} } }, { request: { type: "object", properties: { constructor: text } } }],
  ]) {
    assert.deepEqual(breaking(before, after), [changeRequest], name);
    assert.deepEqual(breaking(before, before), [], name + ": the same contract");
    assert.deepEqual(breaking(after, after), [], name + ": the same later contract");
  }
  const only = a => ({ request: { type: "object", properties: { a } } });
  for (const before of [text, true]) assert.deepEqual(breaking(only(before), only(false)), [changeRequest], "field that may no longer be sent");
  const open = { type: "object", properties: { a: text }, unevaluatedProperties: false };
  assert.deepEqual(breaking({ response: open }, { response: { ...open, properties: { a: text, b: text } } }), [changeResponse],
    "unevaluatedProperties closes a response just as additionalProperties does");
  const query = schema => ({ operation: { parameters: [{ name: "filter", in: "query", content: media(ref("Filter")) }] }, schemas: { Filter: schema } });
  assert.deepEqual(breaking(query(text), query(amount)), ["POST /write: parameter changed: query:filter"], "parameter described by content");
  // The comparator's own finding stands, even where the two targets mean the same.
  const renamed = name => ({ request: { allOf: [ref(name)] }, schemas: { One: text, Two: text } });
  assert.deepEqual(breaking(renamed("One"), renamed("Two")), [changeRequest]);
  // A description behind any of these is not a contract change.
  const described = description => ({ request: { allOf: [ref("Shared")], not: ref("Other") },
    schemas: { Shared: { ...text, description }, Other: { ...amount, description } } });
  assert.deepEqual(breaking(described("Old wording"), described("New wording")), []);
});

test("security tightened at the document root or in a later alternative is breaking", () => {
  const schemes = (write = "bearer") => ({ schemas: {}, securitySchemes: {
    read: { type: "http", scheme: "bearer" }, write: { type: "http", scheme: write } } });
  const operation = { security: undefined };
  const rooted = security => ({ operation, root: { security, components: schemes() } });
  const clean = document => JSON.parse(JSON.stringify(contract(document)));
  assert.deepEqual(classifyChanges(clean(rooted([])), clean(rooted([{ read: [] }]))).breaking, ["POST /write: security changed"]);
  assert.deepEqual(classifyChanges(clean(rooted([{ read: [] }])), clean(rooted([{ read: [] }]))).breaking, []);
  const later = scheme => contract({ operation: { security: [{ read: [] }, { write: [] }] }, root: { components: schemes(scheme) } });
  assert.deepEqual(classifyChanges(later("bearer"), later("basic")).breaking, ["POST /write: security scheme changed"]);
});

test("malformed OpenAPI input fails closed in either position and the error names the place", () => {
  const good = contract({ operation: { parameters: [{ name: "page", in: "query", schema: text }] }, schemas: { Shared: text } });
  const post = document => document.paths["/write"].post;
  for (const [name, spoil, message] of [
    ["not an object", () => null, /invalid OpenAPI document/],
    ["other version", document => { document.openapi = "3.0.3"; }, /invalid OpenAPI document/],
    ["no schemas", document => { delete document.components.schemas; }, /invalid OpenAPI document/],
    ["empty path", document => { document.paths["/write"] = {}; }, /invalid OpenAPI path/],
    ["unknown method", document => { document.paths["/write"].fetch = post(document); }, /invalid OpenAPI operation/],
    ["no responses", document => { post(document).responses = {}; }, /invalid OpenAPI operation/],
    ["duplicate parameter", document => { post(document).parameters.push(post(document).parameters[0]); }, /duplicate OpenAPI parameter/],
    ["unknown parameter location", document => { post(document).parameters[0].in = "body"; }, /parameter location: POST \/write/],
    ["parameter without a schema", document => { delete post(document).parameters[0].schema; }, /parameter or header: POST \/write\/parameters\/query:page/],
    ["required flag as text", document => { post(document).parameters[0].required = "true"; }, /required flag/],
    ["deprecated flag as text", document => { post(document).deprecated = "yes"; }, /deprecated flag/],
    ["request body reference", document => { post(document).requestBody = { $ref: "#/components/requestBodies/Body" }; }, /request body/],
    ["request body flag as text", document => { post(document).requestBody.required = "true"; }, /required flag: POST \/write\/requestBody/],
    ["response reference", document => { post(document).responses["200"] = { $ref: "#/components/responses/Ok" }; }, /response: POST \/write\/responses\/200/],
    ["status that is not a status", document => { post(document).responses["99"] = { description: "Synthetic" }; }, /response: POST \/write\/responses\/99/],
    ["null response", document => { post(document).responses["200"] = null; }, /invalid OpenAPI response/],
    ["content list", document => { post(document).responses["200"].content = []; }, /invalid OpenAPI content/],
    ["null media type", document => { post(document).responses["200"].content["application/json"] = null; }, /media type/],
    ["header spelt twice", document => { post(document).responses["200"].headers = { "X-A": { schema: text }, "x-a": { schema: amount } }; }, /duplicate response header/],
    ["security that is not a list", document => { post(document).security = { read: [] }; }, /security/],
    ["null schema", document => { document.components.schemas.Shared = null; }, /schema: components\/schemas\/Shared/],
    ["unresolved reference", document => { document.components.schemas.Shared = ref("Absent"); }, /schema keyword \$ref/],
    ["reference to an inherited member", document => { document.components.schemas.Shared = ref("constructor"); }, /schema keyword \$ref/],
    ["reference outside the document", document => { document.components.schemas.Shared = { $ref: "other.json#/Body" }; }, /schema keyword \$ref/],
    ["misspelt type", document => { document.components.schemas.Shared = { type: "strng" }; }, /schema keyword type/],
    ["empty type list", document => { document.components.schemas.Shared = { type: [] }; }, /schema keyword type/],
    ["required as text", document => { document.components.schemas.Shared = { type: "object", required: "a" }; }, /schema keyword required/],
    ["enum as an object", document => { document.components.schemas.Shared = { enum: { a: 1 } }; }, /schema keyword enum/],
    ["limit as text", document => { document.components.schemas.Shared = { type: "number", minimum: "5" }; }, /schema keyword minimum/],
    ["negative size", document => { document.components.schemas.Shared = { type: "string", maxLength: -1 }; }, /schema keyword maxLength/],
    ["empty anyOf", document => { document.components.schemas.Shared = { anyOf: [] }; }, /schema keyword anyOf/],
    ["properties as a list", document => { document.components.schemas.Shared = { type: "object", properties: [] }; }, /schema keyword properties/],
    ["nested bad schema", document => { document.components.schemas.Shared = { type: "object", properties: { a: { items: 5 } } }; },
      /schema: components\/schemas\/Shared\/properties\/a\/items/],
  ]) {
    const draft = structuredClone(good);
    const bad = spoil(draft) === null ? null : draft;
    for (const [position, attempt] of [
      ["next", () => classifyChanges(good, bad)], ["first", () => classifyChanges(null, bad)],
      ["render", () => renderComparison(good, bad, commit)], ["update", () => updateChangelog("# Log\n", good, bad, commit)],
      // null in the previous position means adoption, so it is not malformed there.
      ...(bad === null ? [] : [["previous", () => classifyChanges(bad, good)], ["both", () => updateChangelog("# Log\n", bad, bad, commit)]]),
    ]) assert.throws(attempt, message, name + " as " + position);
  }
  const recursive = contract({ request: ref("Node"), schemas: { Node: { type: "object", properties: { next: ref("Node") } } } });
  assert.throws(() => classifyChanges(recursive, recursive), /unsupported recursive OpenAPI schema: components\/schemas\/Node/);
});

test("malformed commit identifiers are refused, even for an unchanged contract", () => {
  const next = structuredClone(fixture);
  delete next.paths["/old"];
  for (const bad of [undefined, null, "", "HEAD", "origin/main", "--all", "a".repeat(39), "a".repeat(41), "a".repeat(63), "A".repeat(40),
    "g".repeat(40), commit + "\n", " " + commit, commit + " -->", [commit], { toString: () => commit }]) {
    assert.throws(() => renderComparison(fixture, next, bad), /invalid baseline commit ID/, String(bad));
    assert.throws(() => updateChangelog("# Log\n", fixture, next, bad), /invalid baseline commit ID/, String(bad));
    assert.throws(() => updateChangelog("# Log\n", fixture, fixture, bad), /invalid baseline commit ID/, String(bad));
  }
  for (const good of [commit, "0123456789abcdef".repeat(4)]) assert.ok(renderComparison(fixture, next, good).includes("local commit `" + good + "`"));
});

const withoutGenerated = changelog => changelog.replace(/<!-- bark-api-changelog:start [\s\S]*?<!-- bark-api-changelog:end -->/g, "<generated>");

test("human migration sections survive every update byte for byte and updates are idempotent", () => {
  const versions = [structuredClone(fixture)];
  for (const name of ["/one", "/two", "/three"]) {
    const next = structuredClone(versions.at(-1));
    next.paths[name] = { get: structuredClone(fixture.paths["/old"].get) };
    versions.push(next);
  }
  delete versions[3].paths["/old"];
  const notes = [
    "# API contract changelog\n\n## 1.0.0\n\n- Contract: " + contractDigest(versions[0]) + " -> " + contractDigest(versions[1]) + "\n",
    "## Windows section\r\n\r\n- trailing spaces   \r\n\ttab \u00e9 \u{1f415}\r\n",
    "```md\n### Added (1)\n\n- `GET /one: operation added`\nNone reported.\n```\n\n\n\n",
    "Last note without a final newline",
  ];
  let changelog = notes[0];
  for (let step = 0; step < 3; step++) {
    const before = changelog;
    changelog = updateChangelog(before, versions[step], versions[step + 1], commit);
    assert.ok(changelog.startsWith(before), "an update only appends");
    assert.equal(updateChangelog(changelog, versions[step], versions[step + 1], "b".repeat(40)), changelog, "a second run changes nothing");
    changelog += "\n" + notes[step + 1];
    assert.equal(updateChangelog(changelog, versions[step], versions[step + 1], commit), changelog, "a note after the comparison is kept");
  }
  assert.equal(withoutGenerated(changelog), notes[0] + ["\n<generated>\n", "\n<generated>\n", "<generated>\n"]
    .map((block, step) => block + "\n" + notes[step + 1]).join(""));
  // A stale entry in the middle is regenerated in place. Nothing around it moves.
  const stale = changelog.replace("### Added (1)\n\n- `GET /three: operation added`", "### Added (0)\n\nNone reported.");
  assert.notEqual(stale, changelog);
  assert.equal(updateChangelog(stale, versions[2], versions[3], commit), changelog);
  for (const version of versions) assert.equal(updateChangelog(changelog, version, version, commit), changelog, "no contract change");
});

/** In-memory files and a scripted Git, so no test reads or changes the checkout. */
function workspace({ baseline, current, changelog }) {
  const files = { "docs/openapi.json": JSON.stringify(current), "docs/api-changelog.md": changelog };
  const commands = [], writes = [];
  const run = (program, args) => {
    commands.push([program, ...args]);
    if (args[0] === "rev-parse") return { status: 0, stdout: commit + "\n" };
    if (args[0] === "ls-tree") return { status: 0, stdout: baseline === undefined ? "" : "100644 blob " + "b".repeat(40) + "\tdocs/openapi.json\n" };
    if (args[0] === "show") return { status: 0, stdout: typeof baseline === "string" ? baseline : JSON.stringify(baseline) };
    return assert.fail("unexpected Git command: " + args.join(" "));
  };
  const deps = { env: {}, run, read: path => files[path], write: (path, value) => { writes.push(path); files[path] = value; } };
  return { files, commands, writes, deps };
}

test("hand-written text inside the current comparison is refused, never regenerated away", () => {
  const next = structuredClone(fixture);
  delete next.paths["/old"];
  const clean = updateChangelog("# Log\n", fixture, next, commit);
  const note = "Clients of /old: move to /records first.";
  for (const [name, edited] of [
    ["a paragraph", clean.replace("### Added", note + "\n\n### Added")],
    ["an acknowledgment", clean.replace("### Added", "- Contract: " + contractDigest(fixture) + " -> " + contractDigest(next) + "\n\n### Added")],
    ["a remark after an item", clean.replace("operation removed`", "operation removed` " + note)],
    ["a heading", clean.replace("### Added", "### Migration (2026)\n\n### Added")],
  ]) {
    assert.notEqual(edited, clean, name);
    const { files, writes, deps } = workspace({ baseline: fixture, current: next, changelog: edited });
    for (const mode of ["--check", "--write"]) assert.throws(() => generateApiChangelog(mode, deps),
      /docs\/api-changelog\.md is stale and line \d+ is hand-written text inside the generated comparison/, name + " " + mode);
    assert.equal(files["docs/api-changelog.md"], edited, name);
    assert.deepEqual(writes, [], name);
  }
  const line = clean.split("\n").findIndex(item => item.startsWith("### Added")) + 1;
  assert.throws(() => updateChangelog(clean.replace("### Added", note + "\n### Added"), fixture, next, commit), new RegExp("line " + line + " is"));
  const moved = clean + "\n" + note + "\n";
  assert.equal(updateChangelog(moved, fixture, next, commit), moved, "the same text after the comparison is fine");
});

test("a marker that no longer matches its record cannot hide or replace history", () => {
  const next = structuredClone(fixture), later = structuredClone(fixture);
  delete next.paths["/old"];
  later.paths["/later"] = { get: structuredClone(fixture.paths["/old"].get) };
  const [from, to, other] = [fixture, next, later].map(contractDigest);
  const log = updateChangelog("# Log\n", fixture, next, commit);
  const marker = "<!-- bark-api-changelog:start " + from + " " + to + " " + commit;
  assert.ok(log.includes(marker));
  const renamed = (...fields) => log.replace(marker, ["<!-- bark-api-changelog:start", ...fields].join(" "));
  for (const [name, edited] of [
    ["another commit", renamed(from, to, "c".repeat(40))],
    ["another baseline", renamed(other, to, commit)],
    ["another result", renamed(from, other, commit)],
    ["a swapped pair", renamed(to, from, commit)],
    ["an adoption", renamed("absent", to, commit)],
  ]) {
    assert.throws(() => updateChangelog(edited, fixture, next, commit), /entry is corrupt/, name);
    assert.throws(() => updateChangelog(edited, fixture, later, commit), /entry is corrupt/, name + " against a later contract");
  }
  for (const [name, edited] of [
    ["indented start", log.replace(marker, "  " + marker)],
    ["indented block", log.replace(/^(?=<!--)/gm, "  ")],
    ["other case", log.replaceAll("bark-api-changelog:", "Bark-API-changelog:")],
    ["spaced end", log.replace("<!-- bark-api-changelog:end -->", "<!-- bark-api-changelog:end  -->")],
    ["Windows line ends", log.replaceAll("\n", "\r\n")],
    ["end without start", "<!-- bark-api-changelog:end -->\n" + log],
    ["nested start", log.replace("### Added", marker + " " + from + " -->\n### Added")],
  ]) {
    assert.notEqual(edited, log, name);
    assert.throws(() => updateChangelog(edited, fixture, next, commit), /malformed (?:or misplaced )?autogenerated changelog marker/, name);
  }
});

test("contract names cannot break a report line or make the next check stale", () => {
  const next = structuredClone(fixture);
  const names = ["line\nbreak", "tick`tick", "delete\u007f", "next\u0085line", "separator\u2028", "half\ud83d", "\n<!-- bark-api-changelog:end -->\n"];
  for (const name of names) next.components.schemas[name] = text;
  const log = updateChangelog("# Log\n", fixture, next, commit);
  const items = log.split("\n").filter(line => line.startsWith("- `components/schemas/"));
  assert.equal(items.length, names.length);
  for (const line of items) assert.match(line, /^- `[^`\u0000-\u001f\u007f-\u009f\u2028\u2029]*`$/);
  const reread = Buffer.from(log, "utf8").toString("utf8");
  assert.equal(reread, log, "the report survives being written and read as UTF-8");
  assert.equal(updateChangelog(reread, fixture, next, commit), log);
});

test("option-like base refs are refused before Git runs", () => {
  for (const name of ["-", "-x", "--all", "--output=docs/openapi.json", "--upload-pack=synthetic"]) {
    const run = () => assert.fail("Git must not run");
    assert.throws(() => loadBaseline({ BARK_BASE_REF: name }, run), /BARK_BASE_REF must name a commit, not an option/, name);
    assert.throws(() => generateApiChangelog("--write", { ...workspace({ current: fixture, changelog: "# Log\n" }).deps, env: { BARK_BASE_REF: name }, run }),
      /must name a commit/, name);
  }
});

test("a missing or invalid baseline contract fails closed and writes nothing", () => {
  const next = structuredClone(fixture);
  delete next.paths["/old"];
  const recorded = updateChangelog("# Log\n", fixture, next, commit);
  for (const [name, baseline, message] of [
    ["missing", undefined, /base commit a{40} has no docs\/openapi\.json; check BARK_BASE_REF/],
    ["empty", "", /cannot use baseline docs\/openapi\.json/],
    ["truncated", JSON.stringify(fixture).slice(0, -1), /cannot use baseline docs\/openapi\.json/],
    ["conflicted", "<<<<<<< HEAD\n{}", /cannot use baseline docs\/openapi\.json/],
    ["null", "null", /baseline docs\/openapi\.json: invalid OpenAPI document/],
    ["other shape", "{\"openapi\":\"3.1.0\"}", /baseline docs\/openapi\.json: invalid OpenAPI document/],
    ["broken reference", JSON.stringify(contract({ request: ref("Absent") })), /baseline docs\/openapi\.json: invalid OpenAPI schema keyword \$ref/],
  ]) {
    const { files, writes, deps } = workspace({ baseline, current: next, changelog: recorded });
    assert.throws(() => loadBaseline(deps.env, deps.run), message, name);
    for (const mode of ["--check", "--write"]) assert.throws(() => generateApiChangelog(mode, deps), message, name + " " + mode);
    assert.deepEqual(writes, [], name);
    assert.equal(files["docs/api-changelog.md"], recorded, name);
  }
  const { files, writes, deps } = workspace({ baseline: fixture, current: next, changelog: recorded });
  files["docs/openapi.json"] = "{";
  assert.throws(() => generateApiChangelog("--write", deps), /cannot use current docs\/openapi\.json/);
  assert.deepEqual(writes, []);
});

test("a first adoption can still be recorded, checked and extended before any comparison exists", () => {
  const { files, writes, deps } = workspace({ current: fixture, changelog: "# Log\n" });
  assert.throws(() => generateApiChangelog("--check", deps), /stale/);
  assert.equal(generateApiChangelog("--write", deps), true);
  assert.equal(generateApiChangelog("--check", deps), false);
  const adopted = files["docs/api-changelog.md"];
  const next = structuredClone(fixture);
  delete next.paths["/old"];
  files["docs/openapi.json"] = JSON.stringify(next);
  assert.equal(generateApiChangelog("--write", deps), true, "the draft contract may still change before it lands");
  assert.ok(files["docs/api-changelog.md"].startsWith(adopted));
  assert.deepEqual(writes, ["docs/api-changelog.md", "docs/api-changelog.md"]);
});

test("Git is only read, without any transport, and only the changelog is written", t => {
  const next = structuredClone(fixture);
  delete next.paths["/old"];
  const { commands, writes, deps } = workspace({ baseline: fixture, current: next, changelog: "# Log\n" });
  const options = [];
  t.mock.method(childProcess, "spawnSync", (program, args, settings) => {
    options.push(settings);
    return deps.run(program, args);
  });
  syncBuiltinESMExports();
  try {
    // No run is injected here, so this is the runner the command line uses.
    generateApiChangelog("--write", { env: {}, read: deps.read, write: deps.write });
    generateApiChangelog("--check", { env: {}, read: deps.read, write: deps.write });
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
  const once = [
    ["git", "rev-parse", "--verify", "--quiet", "--end-of-options", "origin/main^{commit}"],
    ["git", "ls-tree", commit, "--", "docs/openapi.json"],
    ["git", "show", commit + ":docs/openapi.json"],
  ];
  assert.deepEqual(commands, [...once, ...once]);
  assert.equal(options.length, 6);
  for (const { env } of options) assert.deepEqual([env.GIT_ALLOW_PROTOCOL, env.GIT_NO_LAZY_FETCH, env.GIT_OPTIONAL_LOCKS], ["", "1", "0"]);
  assert.deepEqual(writes, ["docs/api-changelog.md"]);
});
