import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeQuoteSource } from "../src/index.js";
import type { QuoteRequest, SyntheticQuoteRecord } from "../src/index.js";
import { syntheticQuote, syntheticQuoteRecord } from "./fixtures/quote.synthetic.js";

function request(): QuoteRequest {
  const quote = syntheticQuote();
  return {
    action: quote.action, asset: quote.asset, recipient: quote.recipient,
    route: quote.route, requestedAmount: quote.minimumReceipt, idempotencyKey: quote.idempotencyKey,
  };
}

test("fake quote source returns a labelled synthetic scripted quote, without computing it", async () => {
  const source = new FakeQuoteSource([syntheticQuoteRecord]);
  const result = await source.getQuote(request());
  assert.deepEqual(result, { status: "synthetic", ...syntheticQuoteRecord });
  assert.notEqual(result.status, "observed");
});

test("fake quote source returns unavailable for missing fixture data", async () => {
  const source = new FakeQuoteSource([syntheticQuoteRecord]);
  assert.deepEqual(await source.getQuote({ ...request(), idempotencyKey: "synthetic-missing" }),
    { status: "unavailable", reason: "no scripted synthetic quote for request" });
});

test("fake quote source detaches fixture input and returned data", async () => {
  const record = structuredClone(syntheticQuoteRecord);
  const source = new FakeQuoteSource([record]);
  record.quote.recipient = "synthetic-changed-input";
  const result = await source.getQuote(request());
  assert.equal(result.status, "synthetic");
  if (result.status !== "synthetic") assert.fail("expected synthetic result");
  // Runtime mutation of a test copy must not affect the source's stored fixture.
  (result.quote as { recipient: string }).recipient = "synthetic-changed-result";
  assert.deepEqual(await source.getQuote(request()), { status: "synthetic", ...syntheticQuoteRecord });
});

test("fake quote source rejects unlabelled or duplicate records", () => {
  const unlabelled = { quote: syntheticQuote() } as SyntheticQuoteRecord;
  assert.throws(() => new FakeQuoteSource([unlabelled]), /requires synthetic/);
  assert.throws(() => new FakeQuoteSource([syntheticQuoteRecord, syntheticQuoteRecord]), /duplicate synthetic/);
});

test("fake quote source cannot be relabelled as observed by extra fixture fields", async () => {
  const extra = { ...syntheticQuoteRecord, status: "observed" };
  const source = new FakeQuoteSource([extra]);
  assert.deepEqual(await source.getQuote(request()), { status: "synthetic", ...syntheticQuoteRecord });
});

test("an empty fake quote source returns unavailable, not an empty or computed quote", async () => {
  assert.deepEqual(await new FakeQuoteSource([]).getQuote(request()), {
    status: "unavailable", reason: "no scripted synthetic quote for request",
  });
});

test("fake quote lookup distinguishes exact idempotency keys and preserves bigint and unknown data", async () => {
  const first = structuredClone(syntheticQuoteRecord);
  first.quote.idempotencyKey = "synthetic-key-1";
  first.quote.minimumReceipt = { ...first.quote.minimumReceipt, units: (1n << 120n) + 1n };
  const second: SyntheticQuoteRecord = {
    synthetic: true,
    quote: {
      ...syntheticQuote(),
      idempotencyKey: "synthetic-key-01",
      costs: { actualCost: "unknown", potentialCost: [], recoverableReserve: "unknown" },
      waterfall: { ...syntheticQuote().waterfall, service: "unknown" },
      minimumReceipt: { ...first.quote.minimumReceipt, units: 0n },
    },
  };
  const source = new FakeQuoteSource([second, first]);
  for (const record of [first, second, first]) {
    assert.deepEqual(await source.getQuote({ ...request(), idempotencyKey: record.quote.idempotencyKey }), {
      status: "synthetic", ...record,
    });
  }
  assert.deepEqual(await source.getQuote({ ...request(), idempotencyKey: "synthetic-key-001" }), {
    status: "unavailable", reason: "no scripted synthetic quote for request",
  });
});

test("concurrent fake quote lookups return independent nested copies of the original fixture", async () => {
  const record = structuredClone(syntheticQuoteRecord);
  const source = new FakeQuoteSource([record]);
  const before = { status: "synthetic", ...structuredClone(record) };
  record.quote.idempotencyKey = "synthetic-mutated-key";
  record.quote.totalPotentialDebit.length = 0;
  record.quote.route.id = "synthetic-mutated-route";

  const copies = await Promise.all(Array.from({ length: 5 }, () => source.getQuote(request())));
  for (const copy of copies) assert.deepEqual(copy, before);

  const first = copies[0];
  if (first?.status !== "synthetic") assert.fail("expected synthetic result");
  (first.quote.totalPotentialDebit as unknown[]).length = 0;
  (first.quote.route as { id: string }).id = "synthetic-mutated-copy";
  for (const copy of copies.slice(1)) assert.deepEqual(copy, before);
  assert.deepEqual(await source.getQuote(request()), before);
  assert.equal((await source.getQuote({ ...request(), idempotencyKey: "synthetic-mutated-key" })).status,
    "unavailable");
});

test("fake quote source rejects conflicting records with the same key and non-true synthetic labels", () => {
  const conflicting = structuredClone(syntheticQuoteRecord);
  conflicting.quote.id = "synthetic-conflicting-quote";
  assert.throws(() => new FakeQuoteSource([syntheticQuoteRecord, conflicting]), /duplicate synthetic/);
  for (const label of [false, "true", 1, null]) {
    const record = { synthetic: label, quote: syntheticQuote() } as unknown as SyntheticQuoteRecord;
    assert.throws(() => new FakeQuoteSource([record]), /requires synthetic/);
  }
});
