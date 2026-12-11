import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiClientError, BarkApiClient } from "../src/index.js";

const item = {
  id: "project:synthetic-project",
  kind: "project",
  subjectId: "synthetic-project",
  title: "Aurora",
  ticker: "AUR",
  address: null,
  label: null,
  components: { verifiedMatch: true, exactAddress: false, textMatch: 1, recency: null, barkLaunched: null },
} as const;
const page = { synthetic: true, rankingVersion: "search-rank-v1", items: [item], total: 1, suggestions: ["Aurora"] } as const;
const origin = "https://synthetic.invalid";
const json = (value: unknown, noStore = true) => new Response(JSON.stringify(value), {
  status: 200, headers: { "content-type": "application/json", ...(noStore ? { "cache-control": "no-store" } : {}) },
});

test("search client forwards bounded queries and validates component explanations", async () => {
  const client = new BarkApiClient(origin, async (url, request) => {
    assert.equal(String(url), origin + "/v1/search?q=Aurora&limit=2");
    assert.equal(request?.method, "GET");
    return json(page);
  });
  assert.deepEqual(await client.request("GET /v1/search", { query: { q: "Aurora", limit: 2 } }), page);
});

test("search client rejects private extras and incorrect result metadata", async () => {
  const invalid = [json(page, false), json({ ...page, items: [{ ...item, ownerId: "synthetic-user" }] }),
    json({ ...page, items: [{ ...item, label: "unverified impostor" }] }),
    json({ ...page, items: [{ ...item, components: { ...item.components, safety: 1 } }] }),
    json({ ...page, items: [{ ...item, components: { ...item.components, textMatch: 4 } }] }),
    json({ ...page, total: -1 }), json({ ...page, synthetic: false })];
  for (const response of invalid) {
    const client = new BarkApiClient(origin, async () => response);
    await assert.rejects(client.request("GET /v1/search", { query: { q: "Aurora" } }),
      (error: unknown) => error instanceof ApiClientError && error.code === "invalid-response");
  }
});

test("search client refuses missing or oversized query and caller supplied viewer", async () => {
  let calls = 0;
  const client = new BarkApiClient(origin, async () => { calls++; return json(page); });
  for (const query of [{}, { q: "" }, { q: "x".repeat(257) }, { q: "Aurora", viewerId: "synthetic-user" }]) {
    await assert.rejects(client.request("GET /v1/search", { query } as never), /invalid client input/);
  }
  assert.equal(calls, 0);
});
