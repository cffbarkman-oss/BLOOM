import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiClientError, BarkApiClient } from "../src/index.js";

const item = {
  synthetic: true,
  id: "a".repeat(64),
  category: "claims",
  title: "Claims update",
  body: "Claims status changed.",
  href: "/v1/views/r1/claims/synthetic-project",
  createdAt: 1_800_000_000,
  acknowledgedAt: null,
} as const;
const page = { synthetic: true, items: [item] } as const;

const origin = "https://synthetic.invalid";
const json = (value: unknown, noStore = true) => new Response(JSON.stringify(value), {
  status: 200, headers: { "content-type": "application/json", ...(noStore ? { "cache-control": "no-store" } : {}) },
});

test("notification client reads a scoped inbox using its host transport", async () => {
  let calls = 0;
  const client = new BarkApiClient(origin, async (url, request) => {
    calls++;
    assert.equal(String(url), origin + "/notifications/inbox?limit=2");
    assert.equal(request?.method, "GET");
    return json(page);
  });
  assert.deepEqual(await client.request("GET /notifications/inbox", { query: { limit: 2 } }), page);
  assert.equal(calls, 1);
});

test("notification client rejects extra fields and missing privacy header", async () => {
  const invalid = [json(page, false), json({ ...page, items: [{ ...item, recipientId: "synthetic-user" }] }),
    json({ ...page, items: [{ ...item, href: "https://synthetic.invalid" }] }), json({ ...page, synthetic: false })];
  for (const response of invalid) {
    const client = new BarkApiClient(origin, async () => response);
    await assert.rejects(client.request("GET /notifications/inbox", {}),
      (error: unknown) => error instanceof ApiClientError && error.code === "invalid-response");
  }
});

test("notification ack is outside the standalone read/draft client", async () => {
  let calls = 0;
  const client = new BarkApiClient(origin, async () => { calls++; return json(page); });
  await assert.rejects(client.request("POST /notifications/inbox/:notificationId/ack" as never, {} as never), /operation is not available/);
  await assert.rejects(client.request("GET /notifications/inbox", { query: { userId: "synthetic-user" } } as never), /invalid client input/);
  assert.equal(calls, 0);
});
