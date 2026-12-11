import assert from "node:assert/strict";
import { test } from "node:test";
import { request as rawRequest, type IncomingMessage } from "node:http";
import { Readable } from "node:stream";
import { matchRoute, type ApiError } from "@bark/api";
import { hashKey, KeyStore } from "@bark/auth";
import { InMemoryIdempotencyStore } from "../src/index.js";
import { createMarketHandler, type MarketOptions } from "../src/routes/market/http.js";
import { createRateLimiter } from "../src/rate-limit.js";
import {
  startMarket, type ReadResult, projectId, projectMint, externalId, externalMint, pendingId, amount,
  admin, adminId, secondAdmin, secondAdminId, read, trade, disallowedResponse, now,
} from "./fixtures/market.synthetic.js";

const project = "/market/projects/" + projectId;
const quote = project + "/quote?inputMint=synthetic-asset&outputMint=" + projectMint + "&amount=" + amount;
const mutation = (key: string, token = admin) => ({ method: "POST" as const, key, token });

/** Every response field, including observed nested values, must use neutral vocabulary. */
function checkFields(value: unknown): void {
  if (value === null || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value)) {
    assert.ok(!["safe", "verified", "trusted"].includes(key.normalize("NFKC").toLowerCase()), key);
    checkFields(child);
  }
}

function checkEvidence(value: unknown): number {
  if (value === null || typeof value !== "object") return 0;
  let count = 0;
  if (!Array.isArray(value) && "kind" in value && "state" in value && "value" in value) {
    const entry = value as { state: unknown; value: unknown; coverage?: unknown };
    assert.ok(["observed", "unknown", "unavailable"].includes(String(entry.state)));
    assert.ok(entry.coverage !== null && typeof entry.coverage === "object");
    assert.ok("examined" in entry.coverage && "total" in entry.coverage);
    if (entry.state !== "observed") assert.equal(entry.value, null);
    count++;
  }
  for (const child of Object.values(value)) count += checkEvidence(child);
  return count;
}

test("unconfigured marketplace returns explicit unavailable HTTP results, not empty datasets", async t => {
  const harness = await startMarket({ configured: false });
  t.after(() => harness.close());
  for (const path of ["/market/discovery", "/market/search", project, project + "/holders", project + "/evidence", quote]) {
    const response = await harness.request(path);
    assert.equal(response.status, 501, path);
    assert.equal(response.body.error.code, "not_implemented");
    assert.equal(response.headers.get("cache-control"), "no-store");
    checkFields(response.body);
  }
  const denied = await harness.request(project + "/admission", { method: "POST" });
  assert.equal(denied.status, 401);
  const missingKey = await harness.request(project + "/admission", { method: "POST", token: admin });
  assert.equal(missingKey.status, 400);
  const unavailable = await harness.request(project + "/admission", mutation("synthetic-review"));
  assert.equal(unavailable.status, 501);
  assert.equal(harness.listings.get(projectId), null);
});

test("all public marketplace reads retain observation states and coverage; discovery only lists admitted projects", async t => {
  const harness = await startMarket();
  t.after(() => harness.close());
  for (const [index, id] of [projectId, externalId, pendingId].entries()) {
    const response = await harness.request<ReadResult<"review">>("/market/projects/" + id + "/admission", mutation("synthetic-review-" + index));
    assert.equal(response.status, 200);
    assert.equal(response.body.state, "observed");
    assert.equal(response.body.coverage.examined, 1);
    assert.deepEqual(response.body.history, [response.body.record]);
    assert.equal(response.body.record.status, ["listed", "refused", "pending"][index]);
    checkFields(response.body);
  }
  const discovery = await harness.request<ReadResult<"discovery">>("/market/discovery?sort=holders");
  assert.equal(discovery.status, 200);
  assert.deepEqual(discovery.body.results.map(row => row.id), [projectId]);
  assert.equal(discovery.body.results[0]?.rankingInputs.holders.state, "unknown");
  assert.equal(discovery.body.coverage.examined, 3);
  const search = await harness.request<ReadResult<"search">>("/market/search?q=Samplw");
  assert.equal(search.status, 200);
  assert.equal(search.body.results[0]?.id, projectId);
  assert.equal(search.body.results[0]?.match, "approximate-prefix");
  const exact = await harness.request<ReadResult<"search">>("/market/search?q=" + projectMint);
  assert.equal(exact.body.results[0]?.match, "exact-address");
  const page = await harness.request<ReadResult<"project">>(project);
  assert.equal(page.status, 200);
  assert.equal(page.body.priceUsd.state, "unknown");
  assert.equal(page.body.liquidityUsd.state, "unknown");
  assert.equal(page.body.listing.state, "observed");
  assert.equal(page.body.history.state, "observed");
  assert.equal(page.body.history.value?.[0]?.value?.baseSize, amount.toString());
  const holders = await harness.request<ReadResult<"holders">>(project + "/holders");
  assert.equal(holders.status, 200);
  assert.equal(holders.body.snapshot.state, "unknown");
  assert.deepEqual(holders.body.snapshot.coverage, { examined: null, total: null });
  const evidence = await harness.request<ReadResult<"evidence">>(project + "/evidence");
  assert.equal(evidence.status, 200);
  assert.equal(evidence.body.state, "unknown");
  assert.ok(evidence.body.bundle?.entries.length);
  for (const response of [discovery, search, exact, page, holders, evidence]) {
    checkFields(response.body);
    assert.ok(checkEvidence(response.body) > 0);
  }
  const refused = await harness.request<ReadResult<"project">>("/market/projects/" + externalId);
  assert.equal(refused.status, 200, "refused listing is not a project deletion");
  assert.equal(refused.body.listing.value?.status, "refused");
  assert.equal(harness.quoteCalls.length, 0);
});

test("listing mutations reject read/trade scopes and require a single idempotency header", async t => {
  const harness = await startMarket();
  t.after(() => harness.close());
  for (const path of [project + "/admission", project + "/delist"]) {
    const body = path.endsWith("/delist") ? { reason: "administrative" } : {};
    assert.equal((await harness.request(path, { method: "POST", key: "synthetic-no-auth", body })).status, 401);
    for (const token of [read, trade]) {
      const denied = await harness.request(path, { ...mutation("synthetic-denied", token), body });
      assert.equal(denied.status, 403);
      assert.equal(denied.body.error.code, "unauthorized");
    }
    assert.equal((await harness.request(path, { method: "POST", token: admin, body })).status, 400);
    assert.equal((await harness.request(path, { ...mutation("synthetic-a,synthetic-b"), body })).status, 400);
  }
  assert.equal(harness.listings.get(projectId), null);

  await t.test("an admin key is verified again on the host clock once the request body has arrived", async () => {
    // Direct handler with an injected host clock that the test advances while
    // the body is still being awaited. In-process only; no listener or network.
    let current = now;
    const expiring = "bk_" + "synthetic-market-expiring-admin-test-only";
    const key = (id: string, credential: string, expiresAt: number | null) => ({ id, prefix: "bk_synthetic",
      hash: hashKey(credential), scopes: ["admin" as const], label: "inert test fixture", createdAt: now, expiresAt });
    const keys = new KeyStore([key(adminId, admin, null), key("synthetic-market-expiring-admin", expiring, now + 60)]);
    let effects = 0;
    let reservations = 0;
    const idempotency = new InMemoryIdempotencyStore();
    const unexpected = () => assert.fail("only the listing review port is used");
    const service = {
      search: unexpected, discovery: unexpected, project: unexpected, holders: unexpected, evidence: unexpected,
      quote: unexpected, delist: unexpected,
      async review(id: string, actorId: string) { effects++; return { synthetic: true, id, actorId, status: "listed" }; },
    } as unknown as MarketOptions["service"];
    const handler = createMarketHandler(keys, { service, idempotency: {
      begin: (namespace, hash) => { reservations++; return idempotency.begin(namespace, hash); },
      complete: (namespace, hash, response) => idempotency.complete(namespace, hash, response),
    } }, createRateLimiter(now).consumeRoute, () => current);
    const admit = (token: string, idempotencyKey: string, startAt: number, advanceTo: number) => {
      const url = new URL(project + "/admission", "http://synthetic.invalid");
      const match = matchRoute("POST", url.pathname);
      assert.ok(match);
      const req = Object.assign(Readable.from([Buffer.from("{}")]), {
        synthetic: true, headers: { authorization: "Bearer " + token },
        headersDistinct: { authorization: ["Bearer " + token], "idempotency-key": [idempotencyKey] },
      }) as unknown as IncomingMessage;
      // The handler runs synchronously up to the body read; the clock moves on
      // before the body has arrived.
      current = startAt;
      const pending = handler(req, url, match, startAt, "synthetic-reverify-request");
      current = advanceTo;
      return pending;
    };
    const outcome = (response: Awaited<ReturnType<typeof handler>>) => ({
      status: response.status, error: (response.body as ApiError).error.code, message: (response.body as ApiError).error.message,
    });

    // Valid at request start, expired once the body has arrived: refused before
    // any reservation or listing effect, exactly as a key already expired at
    // request start is refused.
    const late = outcome(await admit(expiring, "synthetic-expires-during-body", now, now + 60));
    const expired = outcome(await admit(expiring, "synthetic-already-expired", now + 60, now + 60));
    assert.equal(late.status, 401);
    assert.equal(late.error, "unauthorized");
    assert.deepEqual(late, expired);
    assert.equal(effects, 0);
    assert.equal(reservations, 0);

    // A non-expiring admin key still reaches the effect across the same advance.
    const admitted = await admit(admin, "synthetic-non-expiring", now, now + 3600);
    assert.equal(admitted.status, 200);
    assert.deepEqual(admitted.body, { synthetic: true, id: projectId, actorId: adminId, status: "listed" });
    assert.equal(effects, 1);
    assert.equal(reservations, 1);
  });
});

test("admission idempotency replays the result without duplicating audit and rejects conflicting reuse", async t => {
  const harness = await startMarket();
  t.after(() => harness.close());
  const options = mutation("synthetic-admission-replay");
  const first = await harness.request<ReadResult<"review">>(project + "/admission", options);
  assert.equal(first.status, 200);
  assert.equal(first.body.record.audit.actorId, adminId);
  assert.equal(first.body.record.status, "listed");
  const replay = await harness.request<ReadResult<"review">>(project + "/admission", { ...options, body: {} });
  assert.deepEqual(replay.body, first.body);
  assert.equal(harness.listings.get(projectId)?.history.length, 1);
  const conflict = await harness.request(project + "/delist", { ...options, body: { reason: "owner-request" } });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.error.code, "idempotency-conflict");
  assert.equal(harness.listings.get(projectId)?.record.status, "listed");
  checkFields(first.body);
  checkFields(conflict.body);
});

test("delisting preserves project history, excludes discovery/search and records a replayable audit entry", async t => {
  const harness = await startMarket();
  t.after(() => harness.close());
  assert.equal((await harness.request(project + "/admission", mutation("synthetic-admission"))).status, 200);
  const before = await harness.request<ReadResult<"project">>(project);
  const options = { ...mutation("synthetic-delist"), body: { reason: "owner-request" } };
  const first = await harness.request<ReadResult<"delist">>(project + "/delist", options);
  assert.equal(first.status, 200);
  assert.equal(first.body.record.status, "delisted");
  assert.equal(first.body.record.delistReason, "owner-request");
  assert.equal(first.body.history.length, 2);
  assert.equal(first.body.record.audit.actorId, adminId);
  const replay = await harness.request<ReadResult<"delist">>(project + "/delist", options);
  assert.deepEqual(replay.body, first.body);
  const after = await harness.request<ReadResult<"project">>(project);
  assert.equal(after.status, 200);
  assert.equal(after.body.listing.value?.status, "delisted");
  assert.deepEqual(after.body.history, before.body.history);
  assert.equal(after.body.listing.value?.history.length, 2);
  assert.ok(!JSON.stringify(after.body).includes(adminId), "public audit omits admin identity");
  const discovery = await harness.request<ReadResult<"discovery">>("/market/discovery");
  const search = await harness.request<ReadResult<"search">>("/market/search?q=" + projectMint);
  assert.equal(discovery.body.results.length, 0);
  assert.equal(search.body.results.length, 0);
  assert.equal((await harness.request(project + "/holders")).status, 200);
  assert.equal((await harness.request(project + "/evidence")).status, 200);
  assert.equal((await harness.request(project + "/admission", mutation("synthetic-no-reopen"))).status, 409);
  assert.equal(harness.listings.get(projectId)?.history.length, 2);
  for (const result of [first, after, discovery, search]) checkFields(result.body);
});

test("the same idempotency key is isolated between admin principals, not between projects", async t => {
  const harness = await startMarket();
  t.after(() => harness.close());
  const key = "synthetic-principal-key";
  assert.equal((await harness.request(project + "/admission", mutation(key))).status, 200);
  const conflict = await harness.request("/market/projects/" + externalId + "/admission", mutation(key));
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.error.code, "idempotency-conflict");
  const separate = await harness.request<ReadResult<"review">>("/market/projects/" + externalId + "/admission", mutation(key, secondAdmin));
  assert.equal(separate.status, 200);
  assert.equal(separate.body.record.audit.actorId, secondAdminId);
  assert.equal(separate.body.record.status, "refused");
  assert.equal(harness.listings.get(projectId)?.history.length, 1);
  assert.equal(harness.listings.get(externalId)?.history.length, 1);
});

test("malformed queries, encoded ids and nonempty read bodies fail without changing records", async t => {
  const harness = await startMarket();
  t.after(() => harness.close());
  for (const path of [
    "/market/search?q=one&q=two", "/market/search?sort=paid", "/market/discovery?limit=201",
    "/market/discovery?sort=volume&sort=holders", "/market/discovery?q=extra",
    "/market/projects/%FF", "/market/projects/%20", "/market/projects/synthetic%2Fproject",
    "/market/search?q=%FF", project + "?extra=1",
  ]) {
    const rejected = await harness.request(path);
    assert.equal(rejected.status, 400, path);
    checkFields(rejected.body);
  }
  assert.equal((await harness.request(project + "/admission", {
    ...mutation("synthetic-extra-admission"), body: { state: "admitted" },
  })).status, 400);
  assert.equal((await harness.request(project + "/delist", {
    ...mutation("synthetic-extra-delist"), body: { reason: "unrecognized" },
  })).status, 400);
  const status = await new Promise<number | undefined>((resolve, reject) => {
    const req = rawRequest(harness.base + project, { method: "GET", headers: { "Content-Length": 2 } }, res => {
      res.resume();
      res.on("end", () => resolve(res.statusCode));
    });
    req.on("error", reject);
    req.end("{}");
  });
  assert.equal(status, 400);
  assert.equal(harness.listings.get(projectId), null);
  assert.equal(harness.quoteCalls.length, 0);
});

test("quote preview passes through venue fee and expiry observations, exact bigint strings and restricted network", async t => {
  const harness = await startMarket();
  t.after(() => harness.close());
  for (const network of ["simulation", "devnet", "localnet"] as const) {
    const boundQuote = network === "devnet" ? quote.replace(projectId, externalId).replace(projectMint, externalMint) : quote;
    const response = await harness.request<ReadResult<"quote">>(boundQuote + "&network=" + network);
    assert.equal(response.status, 200);
    assert.equal(response.body.state, "observed");
    const preview = response.body.preview;
    assert.ok(preview);
    assert.equal(preview.request.amount, amount.toString());
    assert.equal(preview.quote.inAmount.value, amount.toString());
    assert.equal(preview.quote.outAmount.value, amount.toString());
    assert.equal(preview.fees.feeBps.state, "observed");
    assert.equal(preview.fees.feeBps.value, 0);
    assert.equal(preview.fees.rentFeeLamports.state, "unknown");
    assert.equal(preview.expiry.lastValidBlockHeight.value, amount.toString());
    assert.equal(preview.expiry.expiresAt.state, "unknown");
    assert.equal(harness.quoteCalls.at(-1)?.network, network);
    assert.equal(harness.quoteCalls.at(-1)?.amount, amount);
    checkFields(response.body);
    assert.ok(checkEvidence(response.body) > 0);
  }
  assert.equal(harness.quoteCalls.length, 3);
  assert.deepEqual(Object.keys(harness.quoteCalls[0]!).sort(), ["amount", "inputMint", "network", "outputMint"]);
  for (const path of [
    quote + "&network=mainnet", quote + "&network=devnet", quote + "&taker=synthetic-field", quote + "&amount=1",
    quote.replace(amount.toString(), "1.5"), quote.replace(amount.toString(), "0"),
    quote.replace(projectMint, externalMint),
  ]) assert.equal((await harness.request(path)).status, 400, path);
  assert.equal((await harness.request(quote.replace(projectId, "synthetic-absent"))).status, 404);
  assert.equal(harness.quoteCalls.length, 3);
});

test("known project without a quote adapter publishes unknown fields, not zero fees or a fabricated expiry", async t => {
  const harness = await startMarket({ quotes: false });
  t.after(() => harness.close());
  const response = await harness.request<ReadResult<"quote">>(quote);
  assert.equal(response.status, 200);
  assert.equal(response.body.state, "unknown");
  assert.deepEqual(response.body.coverage, { examined: null, total: null });
  assert.equal(response.body.preview?.quote.outAmount.state, "unknown");
  assert.equal(response.body.preview?.fees.feeBps.value, null);
  assert.equal(response.body.preview?.expiry.expiresAt.value, null);
  checkFields(response.body);
  assert.ok(checkEvidence(response.body) > 0);
});

test("uncertain idempotency completion stays unavailable without repeating the listing write", async t => {
  const store = new InMemoryIdempotencyStore();
  let completes = 0;
  const harness = await startMarket({ idempotency: {
    begin: (key, hash) => store.begin(key, hash),
    complete() { completes++; throw new Error("synthetic local completion failure"); },
  } });
  t.after(() => harness.close());
  for (let i = 0; i < 2; i++) {
    const response = await harness.request(project + "/admission", mutation("synthetic-uncertain"));
    assert.equal(response.status, 409);
    assert.equal(response.body.error.code, "reconciliation-required");
    assert.equal(JSON.stringify(response.body).includes("synthetic local completion failure"), false);
  }
  assert.equal(completes, 1);
  assert.equal(harness.listings.get(projectId)?.history.length, 1);
});

test("market response boundary refuses an invalid injected DTO instead of exposing disallowed fields", async t => {
  const harness = await startMarket({ overrides: { project: () => disallowedResponse } });
  t.after(() => harness.close());
  const response = await harness.request(project);
  assert.equal(response.status, 500);
  assert.equal(response.body.error.code, "internal");
  assert.equal(response.body.error.message, "request failed");
  assert.ok(response.body.error.requestId);
  assert.deepEqual(Object.keys(response.body.error).sort(), ["code", "message", "requestId"]);
  checkFields(response.body);
  assert.ok(!JSON.stringify(response.body).includes("fixture-field"));
});
