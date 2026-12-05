import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiClientError, BarkApiClient } from "../src/index.js";
import type { WalletActivityPage, WalletTrackingPage } from "../src/generated.js";

const origin = "https://synthetic.invalid";
const id = "a".repeat(64);
const address = "1".repeat(32);
const list: WalletTrackingPage = {
  synthetic: true, items: [{ synthetic: true, id, address, label: "Fixture", visibility: "private", createdAt: 1 }],
};
const feed: WalletActivityPage = {
  synthetic: true, items: [{ synthetic: true, id, category: "launch", projectId: "synthetic-project", address, blockTime: 5,
    provenance: { eventId: "synthetic-occurrence", source: "bark", programId: "synthetic-program", chain: "solana-localnet",
      commitment: "finalized", slot: 10, observedAt: "2026-12-05T00:00:00.000Z" }, coverage: "observed" }],
  window: { from: 1, to: 10 }, coverage: "partial", gaps: [{ from: 2, to: 9, status: "unknown" }], gapsTruncated: false,
  attributionCoverage: "unknown",
};
const json = (value: unknown, noStore = true) => new Response(JSON.stringify(value), {
  status: 200, headers: { "content-type": "application/json", ...(noStore ? { "cache-control": "no-store" } : {}) },
});

test("tracking client reads private list and activity pages", async () => {
  const urls: string[] = [];
  const client = new BarkApiClient(origin, async (url, request) => {
    urls.push(String(url));
    assert.equal(request?.method, "GET");
    return json(urls.length === 1 ? list : feed);
  });
  assert.deepEqual(await client.request("GET /v1/wallet-tracking", { query: { limit: 1 } }), list);
  assert.deepEqual(await client.request("GET /v1/wallet-tracking/:trackingId/activity", { params: { trackingId: id } }), feed);
  assert.deepEqual(urls, [origin + "/v1/wallet-tracking?limit=1", origin + "/v1/wallet-tracking/" + id + "/activity"]);
});

test("tracking client rejects foreign fields and false coverage", async () => {
  for (const response of [
    json(feed, false), json({ ...feed, coverage: "complete" }), json({ ...feed, attributionCoverage: "observed" }),
    json({ ...feed, items: [{ ...feed.items[0], ownerId: "synthetic-user" }] }), json({ ...feed, gaps: [{ from: 2, to: 9, status: "empty" }] }),
  ]) {
    const client = new BarkApiClient(origin, async () => response);
    await assert.rejects(client.request("GET /v1/wallet-tracking/:trackingId/activity", { params: { trackingId: id } }),
      (cause: unknown) => cause instanceof ApiClientError && cause.code === "invalid-response");
  }
});

test("tracking client excludes metadata writes and user selectors", async () => {
  let calls = 0;
  const client = new BarkApiClient(origin, async () => { calls++; return json(list); });
  for (const route of ["POST /v1/wallet-tracking/track", "POST /v1/wallet-tracking/:trackingId/delete"]) {
    await assert.rejects(client.request(route as never, {} as never), /operation is not available/);
  }
  await assert.rejects(client.request("GET /v1/wallet-tracking", { query: { userId: "synthetic-user" } } as never), /invalid client input/);
  assert.equal(calls, 0);
});

test("inbox client accepts generic wallet activity only as a closed item", async () => {
  const item = { synthetic: true, id, category: "wallet-activity", title: "Wallet activity",
    body: "Wallet activity observed.", href: "/v1/wallet-tracking", createdAt: 5, acknowledgedAt: null };
  const page = { synthetic: true, items: [item] };
  const client = new BarkApiClient(origin, async () => json(page));
  assert.deepEqual(await client.request("GET /notifications/inbox", {}), page);
  const badClient = new BarkApiClient(origin, async () => json({ ...page, items: [{ ...item, address }] }));
  await assert.rejects(badClient.request("GET /notifications/inbox", {}),
    (cause: unknown) => cause instanceof ApiClientError && cause.code === "invalid-response");
});
