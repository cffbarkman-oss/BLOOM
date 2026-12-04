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
