import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { ApiClientError, BarkApiClient, schemaProblems, type Schema, type SupportCaseExport } from "../src/index.js";

const origin = "https://synthetic.invalid";
const prefix = "/v1/support";
const fixtureDir = new URL("../../../../docs/fixtures/support/", import.meta.url);
const doc = JSON.parse(readFileSync(new URL("../../../../docs/openapi.json", import.meta.url), "utf8")) as {
  paths: Record<string, Record<string, { responses: { "200": { content: { "application/json": { schema: Schema } } } } }>>;
  components: { schemas: Record<string, Schema> };
};
const routes = {
  "attachment": ["POST", "/cases/{caseId}/attachments"],
  "export.owner": ["GET", "/cases/{caseId}/export"],
  "export.admin": ["GET", "/admin/cases/{caseId}/export"],
  "routing.assigned": ["POST", "/admin/cases/{caseId}/assignment"],
  "routing.reassigned": ["POST", "/admin/cases/{caseId}/assignment"],
  "queues": ["GET", "/admin/queues"],
  "sla": ["GET", "/admin/sla"],
} as const;
function load(name: keyof typeof routes): unknown {
  return JSON.parse(readFileSync(new URL(name + ".synthetic.json", fixtureDir), "utf8"));
}
function schema(name: keyof typeof routes): Schema {
  const [method, suffix] = routes[name];
  const result = doc.paths[prefix + suffix]?.[method.toLowerCase()]?.responses["200"].content["application/json"].schema;
  assert.ok(result);
  return result;
}
const response = (value: unknown, cache = true) => new Response(JSON.stringify(value), {
  status: 200, headers: { "content-type": "application/json", ...(cache ? { "cache-control": "no-store" } : {}) },
});

test("support fixtures match closed wire contracts", () => {
  const expected = (Object.keys(routes) as (keyof typeof routes)[]).map(name => {
    const row = load(name);
    assert.equal((row as { synthetic: boolean }).synthetic, true);
    assert.deepEqual(schemaProblems(schema(name), row, doc.components.schemas), [], name);
    return name + ".synthetic.json";
  });
  assert.deepEqual(readdirSync(fixtureDir).sort(), expected.sort());
  const owner = load("export.owner") as SupportCaseExport;
  assert.equal(owner.status, "unresolved: frontier-pending (F10/F15)");
  assert.deepEqual(load("export.admin"), { ...owner, audience: "admin" });
});
test("support schemas reject raw content and financial instruction details", () => {
  const owner = load("export.owner") as SupportCaseExport;
  const invalid: [keyof typeof routes, unknown][] = [
    ["export.owner", { ...owner, subjectId: "synthetic-person" }],
    ["export.owner", { ...owner, history: [{ ...owner.history[0], text: "synthetic note" }] }],
    ["export.owner", { ...owner, attachments: [{ ...owner.attachments[0], content: "synthetic note" }] }],
    ["export.admin", { ...load("export.admin") as object, paymentInstructions: [] }],
    ["export.admin", { ...owner, retention: { ...owner.retention, deletion: "completed" } }],
    ["attachment", { ...load("attachment") as object, content: "synthetic note" }],
    ["attachment", { ...load("attachment") as object, mimeType: "text/html" }],
    ["routing.assigned", { ...load("routing.assigned") as object, status: "approved" }],
    ["sla", { ...load("sla") as object, basis: "guaranteed" }],
  ];
  for (const [name, value] of invalid) assert.notEqual(schemaProblems(schema(name), value, doc.components.schemas).length, 0, name);
});
test("standalone support client reads redacted exports and reports only", async () => {
  const owner = load("export.owner") as SupportCaseExport;
  const rows = [owner, load("export.admin"), load("queues"), load("sla")];
  const paths: string[] = [];
  const client = new BarkApiClient(origin, async (url, init) => {
    assert.equal(init?.method, "GET");
    paths.push(String(url));
    return response(rows[paths.length - 1]);
  });
  assert.deepEqual(await client.request("GET /v1/support/cases/:caseId/export", { params: { caseId: owner.caseId } }), rows[0]);
  assert.deepEqual(await client.request("GET /v1/support/admin/cases/:caseId/export", { params: { caseId: owner.caseId } }), rows[1]);
  assert.deepEqual(await client.request("GET /v1/support/admin/queues", {}), rows[2]);
  assert.deepEqual(await client.request("GET /v1/support/admin/sla", {}), rows[3]);
  assert.deepEqual(paths, [origin + prefix + "/cases/" + owner.caseId + "/export",
    origin + prefix + "/admin/cases/" + owner.caseId + "/export", origin + prefix + "/admin/queues", origin + prefix + "/admin/sla"]);
  for (const result of [response(owner, false), response({ ...owner, ownerId: "synthetic-unexpected" })]) {
    const bad = new BarkApiClient(origin, async () => result);
    await assert.rejects(bad.request("GET /v1/support/cases/:caseId/export", { params: { caseId: owner.caseId } }),
      (cause: unknown) => cause instanceof ApiClientError && cause.code === "invalid-response");
  }
  await assert.rejects(client.request("GET /v1/support/admin/cases/:caseId/export",
    { params: { caseId: owner.caseId }, query: { audience: "admin" } } as never), /invalid client input/);
  for (const operation of ["POST /v1/support/cases/:caseId/attachments", "POST /v1/support/admin/cases/:caseId/assignment"])
    await assert.rejects(client.request(operation as never, {} as never), /operation is not available/);
  assert.equal(paths.length, 4);
});
