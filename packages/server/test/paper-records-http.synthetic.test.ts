import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test, type TestContext } from "node:test";
import {
  type ApiError, type PaperRecordAccountDto, type PaperRecordExportDto, type PaperRecordHistoryDto,
  type PaperRecordMutationDto, type PaperRecordPerformanceDto, type PaperRecordRulesDto,
} from "@bark/api";
import { hashKey, KeyStore, type Scope } from "@bark/auth";
import {
  PaperRecords, exportPaperRecords, paperRecordsPerformance, type PaperAccountId, type PaperMarketQuoteInput,
  type PaperMarketQuoteSource, type PaperOrderRecord, type PaperQuote, type PaperSolQuote,
} from "@bark/paper";
import * as pnl from "@bark/pnl";
import { FileEventStore } from "@bark/runner";
import { createServer, InMemoryIdempotencyStore, type PaperRecordsOptions, type PaperPrincipalBinding } from "../src/index.js";

const fixture = { synthetic: true, asset: "synthetic-paper-base", reference: "synthetic-paper-reference",
  baseUnits: "900719925474099312345" } as const;
const actors = ["owner", "rotated", "other", "readonly", "trade", "admin", "unbound"] as const;
type Actor = typeof actors[number];
const credential = (actor: Actor) => "bk_synthetic-paper-fixture-" + actor;
const credentialId = (actor: Actor) => "synthetic-paper-key-" + actor;
const creator = (actor: Actor) => "synthetic-paper-creator-" + (actor === "rotated" ? "owner" : actor);
interface Reply<T> { status: number; headers: Record<string, string>; body: T }

function call<T = unknown>(server: Server, method: "GET" | "POST", path: string,
  actor?: Actor, body?: unknown, key?: string, beforeBody?: () => void): Promise<Reply<T>> {
  const headersDistinct: Record<string, string[]> = {
    ...(actor === undefined ? {} : { authorization: ["Bearer " + credential(actor)] }),
    ...(key === undefined ? {} : { "idempotency-key": [key] }),
  };
  const headers = Object.fromEntries(Object.entries(headersDistinct).map(([name, values]) => [name, values.join(", ")]));
  const data = async function* () {
    beforeBody?.();
    if (body !== undefined) yield Buffer.from(JSON.stringify(body));
  };
  const req = Object.assign(Readable.from(data()), { method, url: "/v1/paper" + path, headers, headersDistinct, synthetic: true });
  return new Promise((resolve, reject) => {
    let status = 0; let responseHeaders: Record<string, string> = {};
    const res = Object.assign(new EventEmitter(), {
      headersSent: false,
      writeHead(code: number, values: Record<string, string>) {
        status = code; responseHeaders = values; res.headersSent = true;
      },
      end(payload: string) {
        res.emit("finish"); res.emit("close");
        resolve({ status, headers: responseHeaders, body: JSON.parse(payload) as T });
      },
      destroy() { reject(new Error("synthetic response closed")); },
    });
    server.emit("request", req, res);
  });
}

function expectedError(reply: Reply<unknown>, status: number, code: ApiError["error"]["code"]) {
  assert.equal(reply.status, status, JSON.stringify(reply.body));
  assert.equal(reply.headers["cache-control"], "no-store");
  assert.equal(reply.headers["referrer-policy"], "no-referrer");
  assert.equal((reply.body as ApiError).error.code, code);
  assert.equal(reply.headers["WWW-Authenticate"], status === 401 ? "Bearer" : undefined);
}

function setup(t: TestContext) {
  let now = 1_700_000_000;
  const records = new PaperRecords(42);
  const keys = new KeyStore(actors.map(actor => {
    const scopes: Scope[] = actor === "trade" ? ["trade"] : actor === "admin" ? ["admin"] : ["read"];
    return { id: credentialId(actor), prefix: "synthetic", hash: hashKey(credential(actor)), scopes,
      label: "synthetic local fixture", createdAt: now, expiresAt: null };
  }));
  const bindings = new Map<string, PaperPrincipalBinding>(actors.filter(actor => actor !== "unbound").map(actor => [
    credentialId(actor), { creatorId: creator(actor), canWrite: actor !== "readonly" },
  ]));
  const options: PaperRecordsOptions = {
    synthetic: true, records, bind: id => bindings.get(id) ?? null,
    idempotency: new InMemoryIdempotencyStore(),
    exportRecords: (id, format) => exportPaperRecords(records, id, format),
    report: id => {
      const snapshot = records.snapshot(id);
      return paperRecordsPerformance(records, id, {
        startsAtMs: snapshot.account.openedAtMs, endsAtMs: now * 1000,
        marks: { status: "unknown" }, startingEquity: { status: "unknown" }, endingEquity: { status: "unknown" },
        externalFlows: { status: "observed", value: [] },
      }, pnl);
    },
  };
  const dir = mkdtempSync(join(tmpdir(), "bark-paper-http-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const create = (paperRecords?: PaperRecordsOptions) => createServer({
    store: new FileEventStore(join(dir, "events.synthetic.jsonl")), keys, now: () => now,
    ...(paperRecords === undefined ? {} : { paperRecords }), logger: { log() {} },
  });
  return { options, create, records, bindings, advance: (seconds = 1) => { now += seconds; } };
}
const createAccount = (server: Server, actor: Actor = "owner", key = "create") =>
  call<PaperRecordMutationDto>(server, "POST", "/accounts", actor, { mode: "paper" }, key);
const base = (id: string) => "/accounts/" + encodeURIComponent(id);
const market = { mode: "paper", kind: "market", side: "buy", baseAssetId: fixture.asset, baseUnits: fixture.baseUnits,
  quoteRequestId: fixture.reference, limitQuoteUnits: null } as const;
const limit = { ...market, kind: "limit", limitQuoteUnits: "127" } as const;
function createOrder(server: Server, id: string, key: string, body: unknown = market) {
  return call<PaperRecordMutationDto>(server, "POST", base(id) + "/orders/create", "owner", body, key);
}
function history(server: Server, id: string, query = "", actor: Actor = "owner") {
  return call<PaperRecordHistoryDto>(server, "GET", base(id) + "/orders?mode=paper" + query, actor);
}

test("paper record routes default off and require read scope plus a trusted principal/write grant", async t => {
  const h = setup(t);
  expectedError(await createAccount(h.create()), 501, "not_implemented");
  const server = h.create(h.options);
  expectedError(await call(server, "POST", "/accounts", undefined, { mode: "paper" }, "create"), 401, "unauthorized");
  for (const actor of ["trade", "admin", "unbound", "readonly"] as const)
    expectedError(await createAccount(server, actor), 403, "unauthorized");
  const created = await createAccount(server);
  assert.equal(created.status, 200);
  assert.equal(created.body.mode, "paper");
  assert.equal(created.body.simulator, "reference-naive");
  assert.equal(created.body.disclosure.verification, "not-verified");
  const account = await call<PaperRecordAccountDto>(server, "GET", base(created.body.accountId) + "?mode=paper", "owner");
  assert.equal(account.status, 200);
  assert.equal(account.body.status, "active");
  assert.equal(account.body.quoteAsset, "paper-usd-cent");
  assert.equal("creatorId" in account.body, false);
  expectedError(await call(server, "GET", base(created.body.accountId) + "?mode=paper", "other"), 404, "not_found");
  for (const suffix of ["/orders", "/archive", "/performance", "/rules", "/export"]) {
    const query = suffix === "/export" ? "?mode=paper&format=json" : "?mode=paper";
    expectedError(await call(server, "GET", base(created.body.accountId) + suffix + query, "other"), 404, "not_found");
  }
});

test("paper market and limit intent history remains exact, namespaced and isolated from non-paper records", async t => {
  const h = setup(t); const server = h.create(h.options);
  const id = (await createAccount(server)).body.accountId;
  for (const mode of ["live", "demo", "event"]) {
    expectedError(await createOrder(server, id, "bad-" + mode, { ...market, mode }), 400, "mode-mismatch");
    expectedError(await call(server, "GET", base(id) + "?mode=" + mode, "owner"), 400, "mode-mismatch");
  }
  for (const body of [{ ...market, baseUnits: 123 }, { ...market, baseUnits: "001" }, { ...market, baseUnits: "1e9" },
    { ...market, baseUnits: "9".repeat(129) }, { ...market, quoteUnits: "500" }, { ...market, fill: {} },
    { ...market, creatorId: creator("other") }, { ...market, limitQuoteUnits: "100" }, { ...limit, limitQuoteUnits: null }])
    expectedError(await createOrder(server, id, "bad-body", body), 400, "bad_request");
  expectedError(await createOrder(server, "live:account:synthetic", "bad-account"), 400, "bad_request");
  const first = await createOrder(server, id, "market");
  const second = await createOrder(server, id, "limit", limit);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  const before = await history(server, id, "&limit=1");
  assert.equal(before.status, 200);
  assert.equal(before.body.records.length, 1);
  assert.equal(before.body.records[0]?.id, second.body.orderId);
  assert.equal(before.body.records[0]?.kind, "limit");
  assert.equal(before.body.records[0]?.limitQuoteUnits, "127");
  assert.ok(before.body.nextCursor);
  const after = await history(server, id, "&limit=1&cursor=" + before.body.nextCursor);
  assert.equal(after.status, 200);
  assert.equal(after.body.records[0]?.id, first.body.orderId);
  assert.equal(after.body.records[0]?.baseUnits, fixture.baseUnits);
  assert.equal(after.body.records[0]?.mode, "paper");
  assert.deepEqual(after.body.records[0]?.transitions.map(row => [row.mode, row.simulator, row.status]), [
    ["paper", "reference-naive", "open"],
  ]);
  assert.equal(after.body.nextCursor, null);
  expectedError(await history(server, id, "&cursor=invalid"), 400, "invalid_cursor");
  const other = (await createAccount(server, "other")).body.accountId;
  expectedError(await history(server, other, "&cursor=" + before.body.nextCursor, "other"), 400, "invalid_cursor");
});

test("cancellation and reset are idempotent, old account and archived snapshot stay readable", async t => {
  const h = setup(t); const server = h.create(h.options);
  const created = await createAccount(server);
  const id = created.body.accountId;
  assert.deepEqual((await createAccount(server, "rotated")).body, created.body);
  expectedError(await createAccount(server, "owner", "new-create"), 409, "bad_request");
  const first = await createOrder(server, id, "market");
  assert.deepEqual((await createOrder(server, id, "market")).body, first.body);
  expectedError(await createOrder(server, id, "market", limit), 409, "idempotency-conflict");
  const second = await createOrder(server, id, "limit", limit);
  h.advance();
  const path = base(id) + "/orders/" + first.body.orderId + "/cancel";
  const cancelled = await call<PaperRecordMutationDto>(server, "POST", path, "owner", { mode: "paper" }, "cancel");
  assert.equal(cancelled.status, 200);
  assert.deepEqual((await call(server, "POST", path, "rotated", { mode: "paper" }, "cancel")).body, cancelled.body);
  expectedError(await call(server, "POST", path, "owner", { mode: "paper" }, "cancel-new"), 409, "bad_request");
  expectedError(await call(server, "POST", base(id) + "/reset", "owner", { mode: "paper", confirm: false }, "reset"), 400, "bad_request");
  h.advance();
  const reset = await call<PaperRecordMutationDto>(server, "POST", base(id) + "/reset", "owner", { mode: "paper", confirm: true }, "reset");
  assert.equal(reset.status, 200);
  assert.equal(reset.body.archiveAccountId, id);
  assert.notEqual(reset.body.accountId, id);
  assert.deepEqual((await call(server, "POST", base(id) + "/reset", "rotated", { mode: "paper", confirm: true }, "reset")).body, reset.body);
  const archived = await call<PaperRecordAccountDto>(server, "GET", base(id) + "/archive?mode=paper", "owner");
  assert.equal(archived.status, 200);
  assert.equal(archived.body.status, "retired");
  assert.equal(archived.body.accountId, id);
  const retired = await history(server, id);
  assert.equal(retired.status, 200);
  assert.deepEqual(retired.body.records.map(row => [row.id, row.status, row.reason]), [
    [second.body.orderId, "cancelled", "account-reset"], [first.body.orderId, "cancelled", "user-cancelled"],
  ]);
  assert.deepEqual((await history(server, reset.body.accountId)).body.records, []);
  expectedError(await createOrder(server, id, "retired"), 409, "bad_request");
});

test("paper observations only export and report scoped data, never HTTP fill amounts or competition results", async t => {
  const h = setup(t); const server = h.create(h.options);
  const id = (await createAccount(server)).body.accountId as PaperAccountId;
  const order = (await createOrder(server, id, "market")).body.orderId!;
  const row = h.records.getOrder(id, order as `paper:order:${string}`);
  h.records.simulate(id, row.id, { status: "observed", value: { mode: "paper", requestId: row.quoteRequestId,
    accountId: id, orderId: row.id, baseAssetId: row.baseAssetId, side: row.side, baseUnits: row.baseUnits,
    allInQuoteUnits: 123n, quotedAtMs: row.createdAtMs } });
  h.advance();
  const filled = (await history(server, id)).body.records[0]!;
  assert.equal(filled.status, "filled");
  assert.equal(filled.fill?.quoteUnits, "123");
  assert.equal(filled.fill?.baseUnits, fixture.baseUnits);
  assert.equal(filled.fill?.simulator, "reference-naive");
  for (const format of ["json", "csv"]) {
    const response = await call<PaperRecordExportDto>(server, "GET", base(id) + "/export?mode=paper&format=" + format, "owner");
    assert.equal(response.status, 200);
    assert.equal(response.body.format, format);
    assert.equal(response.body.mode, "paper");
    assert.ok(response.body.content.includes(fixture.baseUnits));
    assert.equal(response.body.content.includes(creator("owner")), false);
    assert.equal(response.body.content.includes("creatorId"), false);
  }
  const report = await call<PaperRecordPerformanceDto>(server, "GET", base(id) + "/performance?mode=paper", "owner");
  assert.equal(report.status, 200);
  assert.equal(report.body.purpose, "reporting-only");
  assert.equal(report.body.performance.status, "observed");
  if (report.body.performance.status === "observed") {
    assert.equal(report.body.performance.value.weightedAverageCost.purpose, "reporting-only");
    assert.equal(report.body.performance.value.roundTrips.purpose, "reporting-only");
    assert.equal(report.body.performance.value.moneyWeightedReturn.purpose, "reporting-only");
  }
  const rules = await call<PaperRecordRulesDto>(server, "GET", base(id) + "/rules?mode=paper", "owner");
  assert.equal(rules.body.status, "unavailable");
  assert.equal(rules.body.mode, "paper");
  assert.equal(rules.body.simulator, "reference-naive");
});

test("paper writes recheck principal grant after body acquisition; replay cannot bypass revocation", async t => {
  const h = setup(t); const server = h.create(h.options);
  const id = (await createAccount(server)).body.accountId;
  expectedError(await call(server, "POST", base(id) + "/orders/create", "owner", market, "revoked", () => {
    h.bindings.set(credentialId("owner"), { creatorId: creator("owner"), canWrite: false });
  }), 403, "unauthorized");
  assert.deepEqual((await history(server, id)).body.records, []);
  h.bindings.set(credentialId("owner"), { creatorId: creator("owner"), canWrite: true });
  await createOrder(server, id, "write");
  h.bindings.set(credentialId("owner"), { creatorId: creator("other"), canWrite: true });
  expectedError(await createOrder(server, id, "write"), 404, "not_found");
});

type QuoteParts = Partial<PaperQuote & PaperSolQuote>;
function quoted(order: PaperOrderRecord, parts: QuoteParts = { allInQuoteUnits: 123n }): PaperMarketQuoteInput {
  return { status: "observed", value: { mode: "paper", requestId: order.quoteRequestId, accountId: order.accountId, orderId: order.id,
    baseAssetId: order.baseAssetId, side: order.side, baseUnits: order.baseUnits, quotedAtMs: order.createdAtMs, ...parts } as PaperQuote };
}
/** A server whose host quotes market orders, with one account. */
async function marketHost(t: TestContext, quoteFor: PaperMarketQuoteSource) {
  const h = setup(t);
  const server = h.create({ ...h.options, quoteFor });
  const id = (await createAccount(server)).body.accountId as PaperAccountId;
  return { ...h, server, id, newest: async () => (await history(server, id)).body.records[0]!,
    cash: () => h.records.snapshot(id).balance.quoteUnits };
}

test("a market order over HTTP reads back as filled, and both reports answer 200", async t => {
  const h = await marketHost(t, order => quoted(order));
  const created = await createOrder(h.server, h.id, "market");
  assert.equal(created.status, 200);
  const row = await h.newest();
  assert.equal(row.id, created.body.orderId);
  assert.deepEqual([row.status, row.reason, row.mode, row.simulator, row.disclosure.simulated], ["filled", null, "paper", "reference-naive", true]);
  assert.deepEqual([row.fill?.quoteUnits, row.fill?.baseUnits, row.fill?.disclosure.simulated], ["123", fixture.baseUnits, true]);
  assert.deepEqual(row.transitions.map(step => step.status), ["open", "filled"]);
  h.advance();
  const account = await call<PaperRecordAccountDto>(h.server, "GET", base(h.id) + "?mode=paper", "owner");
  assert.equal(account.body.quoteUnits, "999877");
  assert.deepEqual(account.body.baseBalances, [{ baseAssetId: fixture.asset, baseUnits: fixture.baseUnits }]);
  const report = await call<PaperRecordPerformanceDto>(h.server, "GET", base(h.id) + "/performance?mode=paper", "owner");
  assert.equal(report.status, 200);
  if (report.body.performance.status !== "observed") assert.fail("expected a report with the fill");
  const { positions } = report.body.performance.value.fifo;
  if (positions.status !== "observed") assert.fail("expected the filled position");
  assert.deepEqual(positions.value.map(held => [held.baseAssetId, held.baseHeld, held.costBasis]), [[fixture.asset, fixture.baseUnits, "123"]]);
  for (const format of ["json", "csv"]) {
    const exported = await call<PaperRecordExportDto>(h.server, "GET", base(h.id) + "/export?mode=paper&format=" + format, "owner");
    assert.equal(exported.status, 200);
    assert.ok(exported.body.content.includes(row.fill!.id));
  }
});

test("an observed SOL price settles a market order in cents; a stale or missing one rejects it", async t => {
  // 2 SOL at 150.005 dollars is 300.01 dollars.
  const inSol = (order: PaperOrderRecord, ageMs: number) => quoted(order, { allInLamports: 2_000_000_000n, solPrice: {
    status: "observed", value: { usdPerSol: { numerator: 150_005n, denominator: 1_000n }, observedAtMs: order.createdAtMs - ageMs } } });
  const answers: [PaperMarketQuoteSource, string, string | null, string | undefined][] = [
    [order => inSol(order, 30_000), "filled", null, "30001"],
    [order => inSol(order, 30_001), "rejected", "invalid-quote", undefined],
    [order => quoted(order, { allInLamports: 2_000_000_000n, solPrice: { status: "unknown" } }), "rejected", "unknown-quote", undefined],
    [order => quoted(order, { allInLamports: 2_000_000_000n }), "rejected", "unavailable-quote", undefined],
  ];
  for (const [quoteFor, status, reason, amount] of answers) {
    const h = await marketHost(t, quoteFor);
    assert.equal((await createOrder(h.server, h.id, "market")).status, 200);
    const row = await h.newest();
    assert.deepEqual([row.status, row.reason, row.fill?.quoteUnits], [status, reason, amount]);
    assert.equal(h.cash(), 1_000_000n - BigInt(amount ?? "0"));
  }
});

test("a market order over HTTP without a usable quote reads back as rejected with its reason", async t => {
  const answers: [PaperMarketQuoteSource, string][] = [
    [() => null, "unavailable-quote"],
    [() => ({ status: "unknown" }), "unknown-quote"],
    [order => quoted(order, { allInQuoteUnits: 123n, baseUnits: order.baseUnits + 1n }), "quote-mismatch"],
    [order => quoted(order, { allInQuoteUnits: 123n, quotedAtMs: order.createdAtMs - 30_001 }), "invalid-quote"],
    [order => quoted(order, { allInQuoteUnits: 1_000_001n }), "insufficient-paper-balance"],
    [() => { throw new Error("synthetic private source failure"); }, "unavailable-quote"],
  ];
  for (const [quoteFor, reason] of answers) {
    const h = await marketHost(t, quoteFor);
    const created = await createOrder(h.server, h.id, "market");
    assert.equal(created.status, 200);
    assert.equal(JSON.stringify(created.body).includes("synthetic private"), false);
    const row = await h.newest();
    assert.deepEqual([row.id, row.status, row.reason, row.fill, row.disclosure.simulated], [created.body.orderId, "rejected", reason, null, true]);
    assert.deepEqual(row.transitions.map(step => [step.status, step.reason]), [["open", null], ["rejected", reason]]);
    assert.equal(h.cash(), 1_000_000n);
    h.advance();
    for (const path of ["/performance?mode=paper", "/export?mode=paper&format=json"])
      assert.equal((await call(h.server, "GET", base(h.id) + path, "owner")).status, 200);
  }
});

test("the same idempotency key fills once and asks for one quote", async t => {
  const asked: string[] = [];
  const h = await marketHost(t, order => { asked.push(order.id); return quoted(order); });
  const first = await createOrder(h.server, h.id, "market");
  for (let repeat = 0; repeat < 3; repeat++) {
    h.advance(20);
    assert.deepEqual((await createOrder(h.server, h.id, "market")).body, first.body);
  }
  expectedError(await createOrder(h.server, h.id, "market", { ...market, side: "sell" }), 409, "idempotency-conflict");
  assert.deepEqual(asked, [first.body.orderId]);
  assert.deepEqual(h.records.snapshot(h.id).fills.map(fill => fill.orderId), [first.body.orderId]);
  assert.equal(h.cash(), 999_877n);
  const second = await createOrder(h.server, h.id, "another");
  assert.deepEqual(asked, [first.body.orderId, second.body.orderId]);
  assert.equal(h.cash(), 999_754n);
});

test("actions in the same clock second as a fill or a refused purchase are not turned away", async t => {
  let amount = 123n;
  const h = await marketHost(t, order => quoted(order, { allInQuoteUnits: amount }));
  const post = (path: string, body: unknown, key: string) => call<PaperRecordMutationDto>(h.server, "POST", base(h.id) + path, "owner", body, key);
  const limitId = (await createOrder(h.server, h.id, "limit", limit)).body.orderId!;
  assert.equal((await createOrder(h.server, h.id, "buy")).status, 200);
  assert.equal((await createOrder(h.server, h.id, "sell", { ...market, side: "sell" })).status, 200);
  amount = 1_000_001n;
  assert.equal((await createOrder(h.server, h.id, "too-dear")).status, 200);
  assert.equal((await post("/orders/" + limitId + "/cancel", { mode: "paper" }, "cancel")).status, 200);
  assert.equal((await createOrder(h.server, h.id, "second-limit", limit)).status, 200);
  const rows = (await history(h.server, h.id)).body.records;
  assert.deepEqual(rows.map(row => [row.kind, row.side, row.status, row.reason]).reverse(), [
    ["limit", "buy", "cancelled", "user-cancelled"], ["market", "buy", "filled", null], ["market", "sell", "filled", null],
    ["market", "buy", "rejected", "insufficient-paper-balance"], ["limit", "buy", "open", null],
  ]);
  const times = rows.map(row => row.createdAtMs).reverse();
  assert.deepEqual(times, [...times].sort((a, b) => a - b));
  const reset = await post("/reset", { mode: "paper", confirm: true }, "reset");
  assert.equal(reset.status, 200);
  assert.equal((await createOrder(h.server, reset.body.accountId, "after-reset", limit)).status, 200);
});

test("a caller cannot supply a price, and a limit order asks for no quote", async t => {
  let asked = 0;
  const h = await marketHost(t, order => { asked++; return quoted(order); });
  for (const extra of [{ solPrice: "150" }, { allInLamports: "1" }, { allInQuoteUnits: "1" }, { quotedAtMs: 1 }, { status: "filled" }])
    expectedError(await createOrder(h.server, h.id, "bad-body", { ...market, ...extra }), 400, "bad_request");
  assert.equal((await createOrder(h.server, h.id, "limit", limit)).status, 200);
  const row = await h.newest();
  assert.deepEqual([row.kind, row.status, row.fill, row.limitQuoteUnits], ["limit", "open", null, "127"]);
  assert.equal(asked, 0);
  expectedError(await createAccount(h.create({ ...h.options, quoteFor: {} as never }), "other"), 501, "not_implemented");
});

test.todo("paper quote issuance, immutable review/expiry and single-use simulation transport require F15 qualification");

test.todo("public competition and leaderboard rules, eligibility and disclosure require F14-18 approval");
