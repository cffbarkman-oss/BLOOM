import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { ApiClientError, BarkApiClient, schemaProblems, type CreatorContentSnapshotDto, type CreatorAnnouncementSnapshot, type Schema } from "../src/index.js";

const prefix = "/v1/creator/projects/{projectId}";
const origin = "https://synthetic.invalid";
const fixtureDir = new URL("../../../../docs/fixtures/creator/", import.meta.url);
const doc = JSON.parse(readFileSync(new URL("../../../../docs/openapi.json", import.meta.url), "utf8")) as {
  paths: Record<string, Record<string, { responses: { "200": { content: { "application/json": { schema: Schema } } } } }>>;
  components: { schemas: Record<string, Schema> };
};
const fixtureRoutes = {
  "draft.valid": ["POST", "/drafts"],
  "draft.invalid": ["POST", "/drafts"],
  "draft.unavailable": ["POST", "/drafts"],
  "media.descriptor": ["POST", "/media"],
  "launch.pending": ["POST", "/submit"],
  "content.history": ["GET", "/content"],
  "content.empty": ["GET", "/content"],
  "announcement.draft": ["GET", "/announcements/{announcementId}"],
  "announcement.scheduled": ["POST", "/announcements/{announcementId}/revisions"],
  "announcement.due": ["GET", "/announcements/{announcementId}"],
  "announcement.held": ["GET", "/announcements/{announcementId}"],
  "announcement.published-local": ["POST", "/announcements/{announcementId}/publish"],
} as const;
function load(name: keyof typeof fixtureRoutes): unknown {
  return JSON.parse(readFileSync(new URL(name + ".synthetic.json", fixtureDir), "utf8"));
}
function schema(name: keyof typeof fixtureRoutes): Schema {
  const [method, suffix] = fixtureRoutes[name];
  const contract = doc.paths[prefix + suffix]?.[method.toLowerCase()]?.responses["200"].content["application/json"].schema;
  assert.ok(contract, name);
  return contract;
}
const json = (value: unknown, noStore = true) => new Response(JSON.stringify(value), {
  status: 200, headers: { "content-type": "application/json", ...(noStore ? { "cache-control": "no-store" } : {}) },
});

test("creator fixture inventory covers validation, media-only declarations, pending submission and local scheduling", () => {
  const expected = (Object.keys(fixtureRoutes) as (keyof typeof fixtureRoutes)[]).map(name => {
    const row = load(name);
    assert.equal((row as { synthetic: boolean }).synthetic, true, name);
    assert.deepEqual(schemaProblems(schema(name), row, doc.components.schemas), [], name);
    return name + ".synthetic.json";
  });
  assert.deepEqual(readdirSync(fixtureDir).sort(), expected.sort());
  assert.equal((load("launch.pending") as { status: string }).status, "frontier-pending (F6/F8/F9)");
  assert.deepEqual(Object.keys(load("media.descriptor") as object).sort(), ["id", "mimeType", "sha256", "sizeBytes", "synthetic"]);
  assert.equal((load("announcement.held") as { publication: unknown }).publication, null);
});

test("creator wire rejects financial fields, raw media, ambiguous validation and fabricated launch completion", () => {
  const history = load("content.history") as CreatorContentSnapshotDto;
  const invalid: [keyof typeof fixtureRoutes, unknown][] = [
    ["launch.pending", { ...(load("launch.pending") as object), status: "launched" }],
    ["launch.pending", { ...(load("launch.pending") as object), transaction: "synthetic-reference" }],
    ["content.history", { ...history, ownerId: "synthetic-user" }],
    ["draft.valid", { ...history.drafts[0], metadata: { ...history.drafts[0]!.metadata, supply: "1" } }],
    ["draft.valid", { ...history.drafts[0], validation: { status: "safe", policy: "local-planning-Q04", issues: [] } }],
    ["media.descriptor", { ...history.media[0], data: "synthetic-bytes" }],
    ["media.descriptor", { ...history.media[0], mimeType: "text/html" }],
    ["announcement.due", { ...(load("announcement.due") as object), status: "published-public" }],
  ];
  for (const [name, row] of invalid)
    assert.notEqual(schemaProblems(schema(name), row, doc.components.schemas).length, 0, name);
});

test("standalone read client validates private creator history and announcement responses", async () => {
  const content = load("content.history") as CreatorContentSnapshotDto;
  const ann = load("announcement.due") as CreatorAnnouncementSnapshot;
  const urls: string[] = [];
  const client = new BarkApiClient(origin, async (url, init) => {
    urls.push(String(url));
    assert.equal(init?.method, "GET");
    return json(urls.length === 1 ? content : ann);
  });
  assert.deepEqual(await client.request("GET /v1/creator/projects/:projectId/content", {
    params: { projectId: content.projectId },
  }), content);
  assert.deepEqual(await client.request("GET /v1/creator/projects/:projectId/announcements/:announcementId", {
    params: { projectId: ann.projectId, announcementId: ann.announcementId },
  }), ann);
  assert.deepEqual(urls, [
    origin + "/v1/creator/projects/" + content.projectId + "/content",
    origin + "/v1/creator/projects/" + ann.projectId + "/announcements/" + ann.announcementId,
  ]);
  for (const response of [json(content, false), json({ ...content, principalId: "synthetic-user" })]) {
    const client = new BarkApiClient(origin, async () => response);
    await assert.rejects(client.request("GET /v1/creator/projects/:projectId/content", { params: { projectId: content.projectId } }),
      (cause: unknown) => cause instanceof ApiClientError && cause.code === "invalid-response");
  }
});

test("creator mutation routes and caller identity selectors are excluded from the standalone read client", async () => {
  let calls = 0;
  const client = new BarkApiClient(origin, async () => { calls++; return json(load("content.empty")); });
  for (const suffix of ["/drafts", "/media", "/submit", "/announcements/:announcementId/revisions", "/announcements/:announcementId/publish"]) {
    await assert.rejects(client.request(("POST /v1/creator/projects/:projectId" + suffix) as never, {} as never), /operation is not available/);
  }
  await assert.rejects(client.request("GET /v1/creator/projects/:projectId/content", {
    params: { projectId: "synthetic-project" }, query: { ownerId: "synthetic-user" },
  } as never), /invalid client input/);
  assert.equal(calls, 0);
});
