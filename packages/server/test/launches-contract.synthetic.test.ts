import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { encodeCursor, matchRoute, WIRE_ROUTES, type ApiError } from "@bark/api";
import { FileEventStore } from "@bark/runner";
import { createServer } from "../src/server.js";

function observation(mint: string, slot: number, blockTime: number) {
  const signature = "synthetic-discovery-" + slot;
  return {
    synthetic: true as const,
    id: signature + ":pumpfun:trade:0", signature,
    source: "pumpfun" as const, kind: "trade" as const,
    slot, index: 0, blockTime, mint,
    payload: { baseSize: 1n, quoteSize: 1n, price: 1 },
  };
}

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "bark-launches-contract-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new FileEventStore(join(dir, "events.synthetic.jsonl"));
  const server = createServer({ store, now: () => 1_700_000_000 });
  return {
    synthetic: true as const,
    store,
    get(path: string) {
      let status = 0;
      let body: unknown;
      const response = Object.assign(new EventEmitter(), {
        headersSent: false,
        writeHead(code: number) {
          status = code;
          response.headersSent = true;
        },
        end(payload: string) {
          body = JSON.parse(payload);
          response.emit("finish");
          response.emit("close");
        },
        destroy() { response.emit("close"); },
      });
      server.emit("request", { method: "GET", url: path, headers: {} }, response);
      return { status, body };
    },
  };
}

interface LaunchPage {
  launches: Array<{ mint: string; firstTradeAt: number; creator: string | null; sources: string[] }>;
  total: number;
  missing: string[];
  nextCursor?: string;
}

test("AUD-176 launch observations traverse a bounded ordered page with an exclusive continuation", t => {
  const h = fixture(t);
  // The two newest observed mints tie on time and were appended in reverse lexical order.
  h.store.append([
    observation("synthetic-c", 1, 100),
    observation("synthetic-b", 2, 200),
    observation("synthetic-a", 3, 200),
  ]);

  const first = h.get("/launches?limit=1");
  assert.equal(first.status, 200);
  const initial = first.body as LaunchPage;
  assert.deepEqual(initial.launches.map(row => row.mint), ["synthetic-a"]);
  assert.equal(initial.total, 3);
  assert.equal(initial.nextCursor, encodeCursor("synthetic-a", "/launches"));
  assert.equal(initial.launches[0]?.creator, null);

  // A newer observation does not shift this continuation like an offset.
  h.store.append([observation("synthetic-new", 4, 300)]);
  const next = h.get("/launches?limit=1&cursor=" + initial.nextCursor);
  assert.equal(next.status, 200);
  const second = next.body as LaunchPage;
  assert.deepEqual(second.launches.map(row => row.mint), ["synthetic-b"]);
  assert.equal(second.total, 4);
  assert.equal(second.nextCursor, encodeCursor("synthetic-b", "/launches"));

  const final = h.get("/launches?limit=1&cursor=" + second.nextCursor);
  assert.equal(final.status, 200);
  const last = final.body as LaunchPage;
  assert.deepEqual(last.launches.map(row => row.mint), ["synthetic-c"]);
  assert.equal(last.total, 4);
  assert.equal(last.nextCursor, undefined);
});

test("AUD-176 launch discovery uses its own cursor scope and restarts a stale position", t => {
  const h = fixture(t);
  h.store.append([observation("synthetic-a", 1, 100)]);
  const stale = h.get("/launches?cursor=" + encodeCursor("synthetic-removed", "/launches"));
  assert.equal(stale.status, 200);
  assert.deepEqual((stale.body as LaunchPage).launches.map(row => row.mint), ["synthetic-a"]);
  assert.equal((stale.body as LaunchPage).nextCursor, undefined);

  const unrelated = h.get("/launches?cursor=" + encodeCursor("synthetic-a", "/trades"));
  assert.equal(unrelated.status, 400);
  assert.equal((unrelated.body as ApiError).error.code, "invalid_cursor");
});

test("AUD-176 unsupported launch status is not inferred from stored trades or silently ignored", t => {
  const h = fixture(t);
  h.store.append([observation("synthetic-a", 1, 100)]);
  const response = h.get("/launches?status=graduated");
  assert.equal(response.status, 400);
  assert.equal((response.body as ApiError).error.code, "bad_request");

  const ordinary = h.get("/launches");
  assert.equal(ordinary.status, 200);
  assert.equal(Object.hasOwn((ordinary.body as LaunchPage).launches[0]!, "status"), false);
});

test("AUD-176 route metadata and wire contract describe observed first-trade pages without status filtering", () => {
  const route = matchRoute("GET", "/launches");
  assert.ok(route);
  assert.match(route.route.description, /first.trade/i);
  assert.doesNotMatch(route.route.description, /by status/i);
  assert.deepEqual(Object.keys(WIRE_ROUTES["/launches"]!.query!).sort(), ["cursor", "limit"]);
});
