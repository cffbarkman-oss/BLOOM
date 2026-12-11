import { test } from "node:test";
import assert from "node:assert/strict";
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
  assert.deepEqual(loadBaseline({ BARK_BASE_REF: "synthetic-base" }, run), { commit, document: null });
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
