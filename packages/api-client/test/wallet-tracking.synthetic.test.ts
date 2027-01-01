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
    body: "Wallet activity observed.", href: "/v1/wallet-tracking", createdAt: 5, acknowledgedAt: null, read: "unread" };
  const page = { synthetic: true, coverage: "complete", unread: 1, items: [item] };
  const client = new BarkApiClient(origin, async () => json(page));
  assert.deepEqual(await client.request("GET /notifications/inbox", {}), page);
  const badClient = new BarkApiClient(origin, async () => json({ ...page, items: [{ ...item, address }] }));
  await assert.rejects(badClient.request("GET /notifications/inbox", {}),
    (cause: unknown) => cause instanceof ApiClientError && cause.code === "invalid-response");
});

const portfolio = {
  synthetic: true, indicative: true, trackingId: id, address, chain: "solana-localnet",
  asOf: 5, coverage: "partial", quoteMint: "1".repeat(31) + "2", quoteDecimals: 9,
  holdings: [{
    synthetic: true, indicative: true, mint: "1".repeat(31) + "3", decimals: 6,
    amountBaseUnits: "9007199254740993123", observedAt: 1, source: "synthetic-observation",
    price: { synthetic: true, indicative: true, observedAt: 2, source: "synthetic-candle", stale: false, numerator: "1000000", denominator: "1" },
    valueBaseUnits: "9007199254740993123",
  }, {
    synthetic: true, indicative: true, mint: "1".repeat(31) + "4", decimals: "unknown",
    amountBaseUnits: "9007199254740993124", observedAt: 1, source: "synthetic-observation",
    price: "unknown", valueBaseUnits: "unknown",
  }],
  totalValueBaseUnits: "9007199254740993123", excludedCount: 1,
} as const;
const portfolioRoute = "GET /v1/wallet-tracking/:trackingId/portfolio";
const historyRoute = "GET /v1/wallet-tracking/:trackingId/portfolio/history";

test("portfolio reads preserve indicative labels and exact amounts", async () => {
  const urls: string[] = [];
  const history = { synthetic: true, indicative: true, items: [portfolio] };
  const client = new BarkApiClient(origin, async (url, request) => {
    urls.push(String(url));
    assert.equal(request?.method, "GET");
    return json(urls.length === 1 ? portfolio : history);
  });
  assert.deepEqual(await client.request(portfolioRoute, { params: { trackingId: id } }), portfolio);
  assert.deepEqual(await client.request(historyRoute, { params: { trackingId: id } }), history);
  assert.deepEqual(urls, [origin + "/v1/wallet-tracking/" + id + "/portfolio",
    origin + "/v1/wallet-tracking/" + id + "/portfolio/history"]);
  await assert.rejects(client.request(portfolioRoute, { params: { trackingId: id }, query: { userId: "other" } } as never), /invalid client input/);
  assert.equal(urls.length, 2);
});

test("portfolio client rejects unlabeled or malformed reporting amounts", async () => {
  for (const invalid of [
    { ...portfolio, indicative: false }, { ...portfolio, synthetic: false },
    { ...portfolio, coverage: "complete" },
    { ...portfolio, holdings: [{ ...portfolio.holdings[0], amountBaseUnits: 1 }] },
    { ...portfolio, holdings: [{ ...portfolio.holdings[0], price: null }] },
    { ...portfolio, holdings: [{ ...portfolio.holdings[0], price: { ...portfolio.holdings[0].price, denominator: "0" } }] },
    { ...portfolio, holdings: [{ ...portfolio.holdings[1], indicative: false }] },
    { ...portfolio, totalValueBaseUnits: -1 },
  ]) {
    const client = new BarkApiClient(origin, async () => json(invalid));
    await assert.rejects(client.request(portfolioRoute, { params: { trackingId: id } }),
      (cause: unknown) => cause instanceof ApiClientError && cause.code === "invalid-response");
  }
  const malformedHistory = { synthetic: true, indicative: true, items: [{ ...portfolio, indicative: false }] };
  const client = new BarkApiClient(origin, async () => json(malformedHistory));
  await assert.rejects(client.request(historyRoute, { params: { trackingId: id } }),
    (cause: unknown) => cause instanceof ApiClientError && cause.code === "invalid-response");
});
