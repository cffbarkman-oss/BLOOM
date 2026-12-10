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
  assert.equal(entry.getStatus(), "signed");
  entry.markSubmitted();
  assert.equal(entry.getStatus(), "submitted");
  // CLAUDE-execution-006: an in-flight order cannot be cancelled into a reusable state.
  assert.throws(() => entry.cancel(), /cannot cancel while submitted/);
  assert.equal(entry.getStatus(), "submitted");
  assert.throws(() => entry.requestQuote(), OrderEntryError);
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
  // CLAUDE-execution-006: markSigned is a real step; submission needs it, not only beginSigning.
  entry.beginSigning(400n);
  assert.throws(() => entry.markSubmitted(), /before signing/);
  entry.markSigned();
  assert.throws(() => entry.cancel(), /cannot cancel while signed/);
  assert.throws(() => entry.markSigningDeclined(), OrderEntryError);
  entry.markSubmitted();
  assert.equal(entry.getStatus(), "submitted");
});

test("a quote with an impossible expiry is refused", () => {
  const entry = new OrderEntry();
  const generation = entry.requestQuote();
  assert.throws(() => entry.receiveQuote(quote({ lastValidBlockHeight: 0n }), generation), /valid expiry/);
  // CLAUDE-execution-007: missing or untyped values fail closed instead of reading as "not expired".
  assert.throws(() => entry.receiveQuote({ requestId: "r" } as Quote, generation), /valid expiry/);
  assert.throws(() => entry.receiveQuote(quote({ lastValidBlockHeight: 500 as unknown as bigint }), generation), /valid expiry/);
  for (const bad of [{ requestId: "" }, { expectedOut: undefined }, { expectedOut: 0n }, { minOut: 0n },
    { minOut: 1_000_001n }, { minOut: 5 }, { totalLamports: undefined }, { totalLamports: -1n }, { quotedAt: 1.5 }]) {
    assert.throws(() => entry.receiveQuote(quote(bad as Partial<Quote>), generation), OrderEntryError);
  }
  assert.equal(entry.getStatus(), "quoting");
  entry.receiveQuote(quote(), generation);
  for (const height of [undefined, 10 ** 12, -1n]) {
    assert.throws(() => entry.beginSigning(height as unknown as bigint), /height unavailable/);
    assert.equal(entry.getStatus(), "quoted");
  }
});

test("cancelling returns the entry to a reusable state", () => {
  const entry = quoted();
  entry.cancel();
  assert.equal(entry.getStatus(), "cancelled");
  entry.requestQuote();
  assert.equal(entry.getStatus(), "quoting");
  // CLAUDE-execution-006: once signing starts, only a definitive wallet decline ends the entry.
  const signing = quoted();
  signing.beginSigning(400n);
  assert.throws(() => signing.cancel(), /cannot cancel while signing/);
  assert.equal(signing.getStatus(), "signing");
  signing.markSigningDeclined();
  assert.equal(signing.getStatus(), "cancelled");
  assert.equal(signing.getQuote(), null);
  signing.requestQuote();
  assert.equal(signing.getStatus(), "quoting");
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
