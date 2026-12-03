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
