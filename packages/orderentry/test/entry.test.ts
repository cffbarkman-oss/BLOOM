import assert from "node:assert/strict";
import { test } from "node:test";
import { OrderEntry, OrderEntryError, preview, type Quote } from "../src/entry.js";

function quote(overrides: Partial<Quote> = {}): Quote {
  return {
    requestId: "req-1",
    expectedOut: 1_000_000n,
    minOut: 970_000n,
    totalLamports: 3_000_000n,
    lastValidBlockHeight: 500n,
    quotedAt: 1_700_000_000,
    ...overrides,
  };
}

function quoted(): OrderEntry {
  const entry = new OrderEntry();
  const generation = entry.requestQuote();
  entry.receiveQuote(quote(), generation);
  return entry;
}

test("the happy path moves idle to submitted", () => {
  const entry = quoted();
  assert.equal(entry.getStatus(), "quoted");
  entry.beginSigning(400n);
  assert.equal(entry.getStatus(), "signing");
  entry.markSigned();
  entry.markSubmitted();
  assert.equal(entry.getStatus(), "submitted");
});

test("an expired quote cannot be signed, and cancels instead", () => {
  const entry = quoted();
  assert.throws(() => entry.beginSigning(501n), /quote expired/);
  assert.equal(entry.getStatus(), "cancelled");
  assert.equal(entry.getQuote(), null);
});

test("signing at exactly the expiry block is allowed", () => {
  const entry = quoted();
  assert.doesNotThrow(() => entry.beginSigning(500n));
});

test("a quote cannot arrive unrequested", () => {
  const entry = new OrderEntry();
  assert.throws(() => entry.receiveQuote(quote(), Symbol()), /without requesting/);
});

test("submission requires signing", () => {
  const entry = quoted();
  assert.throws(() => entry.markSubmitted(), /before signing/);
  assert.throws(() => entry.markSigned(), OrderEntryError);
});

test("a quote with an impossible expiry is refused", () => {
  const entry = new OrderEntry();
  const generation = entry.requestQuote();
  assert.throws(() => entry.receiveQuote(quote({ lastValidBlockHeight: 0n }), generation), /valid expiry/);
});

test("cancelling returns the entry to a reusable state", () => {
  const entry = quoted();
  entry.cancel();
  assert.equal(entry.getStatus(), "cancelled");
  entry.requestQuote();
  assert.equal(entry.getStatus(), "quoting");
});

test("the preview states the worst case before signing", () => {
  const result = preview(quote(), 1_000_000n);
  assert.equal(result.slippageBps, 300);
  assert.match(result.sentence, /at least 970000/);
  assert.match(result.sentence, /wallet needs 3000000 lamports/);
});

test("a minimum above the quote is not negative slippage", () => {
  const result = preview(quote({ minOut: 1_100_000n }), 1_000_000n);
  assert.equal(result.slippageBps, 0);
});

test("a zero expectation is refused", () => {
  assert.throws(() => preview(quote(), 0n), /positive/);
});

test("AUD-008: cancelled completions cannot occupy a new request", () => {
  for (const oldFirst of [true, false]) {
    const entry = new OrderEntry();
    const old = entry.requestQuote();
    entry.cancel();
    const current = entry.requestQuote();
    const late = () => entry.receiveQuote(quote({ requestId: "old" }), old);
    if (oldFirst) assert.throws(late);
    entry.receiveQuote(quote({ requestId: "current" }), current);
    if (!oldFirst) assert.throws(late);
    assert.equal(entry.getQuote()?.requestId, "current");
  }
});

test("AUD-101: preview rounds maximum slippage upward", () => {
  assert.equal(preview(quote({ minOut: 19_999n }), 20_000n).slippageBps, 1);
});
