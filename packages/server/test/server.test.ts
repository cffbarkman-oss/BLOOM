import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import { FileEventStore, runOnce } from "@bark/runner";
import { createServer } from "../src/server.js";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
let server: Server;
let base = "";

before(async () => {
  const store = new FileEventStore(join(mkdtempSync(join(tmpdir(), "bark-server-")), "events.jsonl"));
  const transactions = [1, 2, 3, 4].map((n) => ({
    signature: "sig-" + n,
    slot: 100 + n,
    blockTime: 1_700_000_000 + n * 30,
    transaction: { message: { accountKeys: ["A", "B"] } },
    meta: { err: null },
  }));
  runOnce(store, transactions, "pumpfun", () => [
    { mint: MINT, price: 1.5, baseSize: 10n, quoteSize: 15n },
  ]);

  server = createServer({ store, now: () => 1_700_000_000 });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  base = "http://127.0.0.1:" + address.port;
});

after(() => {
  server.close();
});

test("health reports the store size", async () => {
  const response = await fetch(base + "/health");
  assert.equal(response.status, 200);
  const body = (await response.json()) as { status: string; events: number };
  assert.equal(body.status, "ok");
  assert.equal(body.events, 4);
  assert.ok(response.headers.get("ratelimit-limit"));
});

test("trades paginate with a cursor", async () => {
  const first = await fetch(base + "/trades?limit=2");
  const page = (await first.json()) as { items: Array<{ id: string }>; nextCursor?: string };
  assert.equal(page.items.length, 2);
  assert.ok(page.nextCursor);

  const second = await fetch(base + "/trades?limit=2&cursor=" + encodeURIComponent(page.nextCursor!));
  const next = (await second.json()) as { items: Array<{ id: string }>; nextCursor?: string };
  assert.equal(next.items.length, 2);
  assert.equal(next.nextCursor, undefined);
  assert.notEqual(next.items[0]?.id, page.items[0]?.id);
});

test("candles come from stored trades", async () => {
  const response = await fetch(base + "/tokens/" + MINT + "/candles?interval=1m");
  const body = (await response.json()) as { candles: Array<{ trades: number }> };
  assert.equal(response.status, 200);
  assert.ok(body.candles.length >= 1);
});

test("the token page route says it cannot answer yet, with a reason", async () => {
  const response = await fetch(base + "/tokens/" + MINT);
  assert.equal(response.status, 501);
  const body = (await response.json()) as { error: { message: string } };
  assert.match(body.error.message, /cost, risk and launch inputs/);
});

test("an auth route answers 401, not 501", async () => {
  const response = await fetch(base + "/orders", { method: "POST" });
  assert.equal(response.status, 401);
  const body = (await response.json()) as { error: { code: string } };
  assert.equal(body.error.code, "unauthorized");
});

test("an unknown path answers 404 with an error envelope", async () => {
  const response = await fetch(base + "/nope");
  assert.equal(response.status, 404);
  const body = (await response.json()) as { error: { code: string; requestId: string } };
  assert.equal(body.error.code, "not_found");
  assert.ok(body.error.requestId.length > 0);
});
