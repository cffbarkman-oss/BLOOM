import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createServer, type PageRegistration, type PageVenueSnapshot } from "../src/server.js";
import { FileEventStore } from "@bark/runner";
import { ROUTES } from "@bark/api";

const MINT = "8KWea9MNs6rzsTa1DczecKfEYtTBDx5S12H3jEbXpump";

function startServer(snapshots?: Map<string, PageVenueSnapshot>) {
  const dir = mkdtempSync(join(tmpdir(), "bark-html-"));
  const store = new FileEventStore(join(dir, "events.jsonl"));
  const registration: PageRegistration = {
    identity: { mint: MINT, symbol: "TST", name: "Test", decimals: 6 },
    cost: { platformFeeBps: 125, priorityLamports: 1_000n, rentLamports: 2_000n, totalLamports: 3_000n },
    concentration: { holders: 12, top10Bps: 6_600, hhi: 0.212 },
    flow: { lateBuyerNetLamports: -5_000n, earlyBuyerNetLamports: 12_000n, topClusterVolumeBps: 1_800 },
    launch: { targetLamports: 85_000_000_000n, raisedLamports: 40_000_000_000n, reservedReleasedBps: 0 },
    authenticity: { verified: false, warnings: ["creator claim not signed"] },
  };
  const server = createServer({ store, pages: new Map([[MINT, registration]]), venueSnapshots: snapshots });
  return new Promise<{ server: ReturnType<typeof createServer>; base: string }>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") throw new Error("no port");
      resolve({ server, base: "http://127.0.0.1:" + address.port });
    });
  });
}

test("the page route returns a document with a content-security-policy", async () => {
  const { server, base } = await startServer();
  try {
    const response = await fetch(base + "/tokens/" + MINT + "/page");
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /text\/html/);
    const csp = response.headers.get("content-security-policy") ?? "";
    assert.match(csp, /default-src 'none'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /style-src 'sha256-/);
    assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    assert.equal(response.headers.get("cross-origin-resource-policy"), "same-origin");
    assert.ok(response.headers.get("permissions-policy"));
    assert.equal(response.headers.get("connection"), "keep-alive");
    const body = await response.text();
    assert.match(body, /^<!doctype html>/);
    assert.equal(/<script/i.test(body), false);
    // Only facts the caller did not supply are listed as missing. Supplied cautions are rendered.
    assert.match(body, /Not shown/);
    assert.match(body, /creator claim not signed/);
  } finally {
    server.close();
  }
});

/**
 * Every route the table declares as html must serve a document with the policy and the nosniff
 * header, whatever handler adds it. Today that is one route; the check exists so the second one
 * cannot be added with the headers forgotten.
 */
test("a stored venue snapshot appears on the page with its capture time", async () => {
  const snapshots = new Map([[MINT, {
    mint: MINT,
    chain: "solana",
    venues: [{ venue: "orca", pairs: 10, liquidityUsd: 392847, volume24hUsd: 311355 }],
    spread: { low: 0.000002056, high: 0.000002719, lowVenue: "orca", highVenue: "raydium", ratio: 1.3225 },
    capturedAt: "2026-11-20T15:00:00.000Z",
  }]]);
  const { server, base } = await startServer(snapshots);
  try {
    const body = await (await fetch(base + "/tokens/" + MINT + "/page")).text();
    assert.match(body, /<h2>Venues<\/h2>/);
    assert.match(body, /Spread 32\.25% between orca/);
    assert.match(body, /Snapshot captured 2026-11-20T15:00:00\.000Z/);
  } finally {
    server.close();
  }
});

test("a mint without a snapshot renders no venue section", async () => {
  const { server, base } = await startServer();
  try {
    const body = await (await fetch(base + "/tokens/" + MINT + "/page")).text();
    assert.equal(body.includes("<h2>Venues</h2>"), false);
  } finally {
    server.close();
  }
});

test("every document-ish route answers with its declared type and the security headers", async () => {
  const htmlRoutes = ROUTES.filter((route) => route.responseType === "html" || route.responseType === "svg");
  assert.equal(htmlRoutes.length >= 2, true);
  const { server, base } = await startServer();
  try {
    for (const route of htmlRoutes) {
      const path = route.path.replace(":mint", MINT);
      const response = await fetch(base + path);
      assert.equal(response.status, 200, route.path);
      const expectedType = route.responseType === "svg" ? /image\/svg\+xml/ : /text\/html/;
      assert.match(response.headers.get("content-type") ?? "", expectedType, route.path);
      assert.match(response.headers.get("content-security-policy") ?? "", /default-src 'none'/, route.path);
      assert.equal(response.headers.get("x-content-type-options"), "nosniff", route.path);
      assert.equal(response.headers.get("ratelimit-limit"), String(route.rateLimit.max), route.path);
      assert.equal(response.headers.get("ratelimit-remaining"), String(route.rateLimit.max - 1), route.path);
      assert.match(response.headers.get("ratelimit-reset") ?? "", /^\d+$/, route.path);
      const body = await response.text();
      if (route.responseType === "html") {
        assert.match(body, /^<!doctype html>/, route.path);
      } else {
        assert.match(body, /<svg/, route.path);
      }
      assert.equal(/<script/i.test(body), false, route.path);
    }
  } finally {
    server.close();
  }
});

test("the json route for the same mint is unchanged", async () => {
  const { server, base } = await startServer();
  try {
    const response = await fetch(base + "/tokens/" + MINT);
    assert.equal(response.status, 200);
    const body = (await response.json()) as { page: { phase: string }; missing: string[] };
    assert.equal(body.page.phase, "curve");
    assert.deepEqual(body.missing, ["risk"]);
  } finally {
    server.close();
  }
});
