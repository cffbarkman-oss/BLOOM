import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const { breakingChanges, changelogCovers, contractDigest } = await import(
  pathToFileURL(join(process.cwd(), "scripts/openapi-compat.mjs")).href);
const fixture = {
  synthetic: true,
  openapi: "3.1.0",
  paths: {
    "/records/{id}": {
      get: { security: [{ read: [] }], parameters: [
        { name: "id", in: "path", required: true, schema: { type: "string" } },
      ], responses: { "200": { content: { "application/json": { schema: { $ref: "#/components/schemas/Record" } } } } } },
    },
  },
  components: {
    securitySchemes: { read: { type: "http", scheme: "bearer" } },
    schemas: { Record: { type: "object", properties: { units: { type: "string" } }, required: ["units"], additionalProperties: false } },
  },
};
test("breaking detector follows schema references and detects removed operation and required parameter", () => {
  const removed = structuredClone(fixture);
  delete (removed.paths as Partial<typeof removed.paths>)["/records/{id}"];
  assert.deepEqual(breakingChanges(fixture, removed), ["GET /records/{id}: operation removed"]);
  const narrowed = structuredClone(fixture);
  narrowed.paths["/records/{id}"].get.parameters.push({ name: "required-new", in: "query", required: true, schema: { type: "string" } });
  assert.match(breakingChanges(fixture, narrowed).join("\n"), /required parameter added/);
  const changed = structuredClone(fixture);
  changed.components.schemas.Record.properties.units.type = "number";
  assert.match(breakingChanges(fixture, changed).join("\n"), /response changed/);
  const secured = structuredClone(fixture);
  secured.paths["/records/{id}"].get.security = [];
  assert.match(breakingChanges(fixture, secured).join("\n"), /security changed/);
});

test("additive routes and optional parameters pass; breaking digest acknowledgment is specific", () => {
  const added = structuredClone(fixture);
  (added.paths as Record<string, unknown>)["/new"] = structuredClone(fixture.paths["/records/{id}"]);
  added.paths["/records/{id}"].get.parameters.push({ name: "extra", in: "query", required: false, schema: { type: "string" } });
  assert.deepEqual(breakingChanges(fixture, added), []);
  const broken = structuredClone(fixture);
  broken.components.schemas.Record.properties.units.type = "number";
  assert.equal(changelogCovers(fixture, broken, "# changelog\nAn unrelated historical entry"), false);
  const entry = "- Contract: " + contractDigest(fixture) + " -> " + contractDigest(broken);
  assert.equal(changelogCovers(fixture, broken, entry), true);
  assert.equal(changelogCovers(fixture, added, entry), false);
});

test("response header guarantees participate in compatibility checks", () => {
  const previous = structuredClone(fixture);
  const response = previous.paths["/records/{id}"].get.responses["200"];
  const headers = { "Cache-Control": { required: true, schema: { type: "string", enum: ["no-store"] } } };
  Object.assign(response, { headers });
  const removed = structuredClone(fixture);
  assert.deepEqual(breakingChanges(previous, removed), ["GET /records/{id}: response header removed: 200 Cache-Control"]);
  const changed = structuredClone(fixture);
  Object.assign(changed.paths["/records/{id}"].get.responses["200"], { headers: {
    "cache-control": { required: false, schema: { type: "string", enum: ["no-store", "public"] } },
  } });
  assert.deepEqual(breakingChanges(previous, changed), ["GET /records/{id}: response header changed: 200 Cache-Control"]);
  const recased = structuredClone(fixture);
  Object.assign(recased.paths["/records/{id}"].get.responses["200"], { headers: { "cache-control": headers["Cache-Control"] } });
  assert.deepEqual(breakingChanges(previous, recased), []);
  assert.deepEqual(breakingChanges(fixture, previous), [], "new response guarantees are additive");
});
