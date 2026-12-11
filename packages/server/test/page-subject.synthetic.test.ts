import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { ApiError } from "@bark/api";
import { FileEventStore } from "@bark/runner";
import { createServer, type PageRegistration, type ServerOptions } from "../src/server.js";

const MINT = "synthetic-mint";
const fixture = {
  synthetic: true,
  registration: {
    identity: { mint: MINT, chain: "solana", symbol: "TST", name: "Synthetic", decimals: 6 },
    cost: { platformFeeBps: 0, priorityLamports: 0n, rentLamports: 0n, totalLamports: 0n },
    concentration: { holders: 1, top10Bps: 0, hhi: 0 },
    flow: { lateBuyerNetLamports: 0n, earlyBuyerNetLamports: 0n, topClusterVolumeBps: 0 },
    launch: { targetLamports: 1n, raisedLamports: 0n, reservedReleasedBps: 0 },
    authenticity: { verified: false, warnings: ["synthetic creator <pending>", "publisher & registry pending"] },
  },
  snapshot: {
    mint: MINT,
    chain: "solana",
    venues: [{ venue: "synthetic venue", pairs: 1, liquidityUsd: 1, volume24hUsd: 1 }],
    spread: null,
    capturedAt: "2026-11-20T15:00:00.000Z",
  },
};

// Exercise the ordinary read handlers without sockets, external data, or credentials.
function pageFixture(t: TestContext, registration: PageRegistration, snapshots?: ServerOptions["venueSnapshots"]) {
  const dir = mkdtempSync(join(tmpdir(), "bark-page-subject-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new FileEventStore(join(dir, "events.synthetic.jsonl"));
  const server = createServer({
    store,
    pages: new Map([[MINT, registration]]),
    venueSnapshots: snapshots,
    now: () => 1_700_000_000,
  });
  function get(path: string) {
    let status = 0;
    let body = "";
    let headers: Record<string, string> = {};
    const response = Object.assign(new EventEmitter(), {
      headersSent: false,
      writeHead(code: number, values: Record<string, string>) {
        status = code;
        headers = values;
        response.headersSent = true;
      },
      end(payload: string) {
        body = payload;
        response.emit("finish");
        response.emit("close");
      },
      destroy() { response.emit("close"); },
    });
    server.emit("request", { method: "GET", url: path, headers: {} }, response);
    return { status, body, headers };
  }
  return { get };
}

const pagePaths = ["/tokens/" + MINT, "/tokens/" + MINT + "/page"];

test("AUD-171: matching registration and snapshot can be rendered", t => {
  const { get } = pageFixture(t, fixture.registration, new Map([[MINT, fixture.snapshot]]));
  for (const path of pagePaths) assert.equal(get(path).status, 200);
  assert.match(get(pagePaths[1]!).body, /synthetic venue/);
});

test("AUD-171: inconsistent local page registration is a conflict on either surface", t => {
  for (const candidate of [
    { ...fixture.registration, identity: { ...fixture.registration.identity, mint: "synthetic-other-mint" } },
    { ...fixture.registration, identity: { ...fixture.registration.identity, chain: "ethereum" } },
    { ...fixture.registration, identity: null },
    null,
  ]) {
    const { get } = pageFixture(t, candidate as unknown as PageRegistration);
    for (const path of pagePaths) {
      const response = get(path);
      assert.equal(response.status, 409);
      assert.equal((JSON.parse(response.body) as ApiError).error.code, "identity-mismatch");
      assert.deepEqual(Object.keys(JSON.parse(response.body)), ["error"]);
    }
  }
});

test("AUD-171: inconsistent local snapshot registration is a conflict on either surface", t => {
  for (const snapshot of [
    { ...fixture.snapshot, mint: "synthetic-other-mint" },
    { ...fixture.snapshot, chain: "ethereum" },
    null,
  ]) {
    const { get } = pageFixture(t, fixture.registration, new Map([[MINT, snapshot as unknown as typeof fixture.snapshot]]));
    for (const path of pagePaths) {
      const response = get(path);
      assert.equal(response.status, 409);
      assert.equal((JSON.parse(response.body) as ApiError).error.code, "identity-mismatch");
      assert.deepEqual(Object.keys(JSON.parse(response.body)), ["error"]);
    }
  }
});

test("AUD-171: a snapshot lacking its own subject is not treated as verified", t => {
  const { mint: _mint, chain: _chain, ...legacySnapshot } = fixture.snapshot;
  // Unchecked legacy library configuration lacks affirmative identity.
  const snapshot = legacySnapshot as typeof fixture.snapshot;
  const { get } = pageFixture(t, fixture.registration, new Map([[MINT, snapshot]]));
  for (const path of pagePaths) {
    const response = get(path);
    assert.equal(response.status, 409);
    assert.equal((JSON.parse(response.body) as ApiError).error.code, "identity-mismatch");
  }
});

test("AUD-179: the registered page keeps all supplied cautions on the two surfaces", t => {
  const { get } = pageFixture(t, fixture.registration);
  const json = get(pagePaths[0]!);
  const html = get(pagePaths[1]!);
  assert.equal(json.status, 200);
  assert.equal(html.status, 200);
  assert.deepEqual(JSON.parse(json.body).page.authenticity, fixture.registration.authenticity);
  assert.match(html.body, /synthetic creator &lt;pending&gt;/);
  assert.match(html.body, /publisher &amp; registry pending/);
  assert.match(html.headers["content-security-policy"] ?? "", /default-src 'none'/);
});

test("AUD-179: supplied verification or unavailable caution state is explicit on both surfaces", t => {
  for (const verified of [true, false]) {
    const authenticity = { verified, warnings: [] };
    const { get } = pageFixture(t, { ...fixture.registration, authenticity });
    const json = JSON.parse(get(pagePaths[0]!).body);
    const html = get(pagePaths[1]!);
    assert.deepEqual(json.page.authenticity, authenticity);
    assert.equal(json.missing.includes("authenticity"), !verified);
    assert.match(html.body, verified ? /verified \(supplied\)/ : /cautions unavailable/);
  }
});
