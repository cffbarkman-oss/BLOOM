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

test("the happy path moves idle to submitted", async (t) => {
  const entry = quoted();
  assert.equal(entry.getStatus(), "quoted");
  entry.beginSigning(400n, entry.previewQuote());
  assert.equal(entry.getStatus(), "signing");
  entry.markSigned();
  assert.equal(entry.getStatus(), "signed");
  entry.markSubmitted();
  assert.equal(entry.getStatus(), "submitted");
  // CLAUDE-execution-006: an in-flight order cannot be cancelled into a reusable state.
  assert.throws(() => entry.cancel(), /cannot cancel while submitted/);
  assert.equal(entry.getStatus(), "submitted");
  assert.throws(() => entry.requestQuote(), OrderEntryError);

  await t.test("research-02 F6: a new quote cannot be requested at any busy step, and the refusal changes nothing", () => {
    const busy = new OrderEntry();
    const generation = busy.requestQuote();
    assert.throws(() => busy.requestQuote(), /cannot request a quote while quoting/);
    assert.equal(busy.getStatus(), "quoting");
    // the refused request did not replace the pending one: the pending request's quote still arrives
    busy.receiveQuote(quote(), generation);
    const held = busy.getQuote();
    assert.throws(() => busy.requestQuote(), /cannot request a quote while quoted/);
    assert.equal(busy.getStatus(), "quoted");
    assert.deepEqual(busy.getQuote(), held, "the held quote is kept");
    busy.beginSigning(400n, busy.previewQuote());
    assert.throws(() => busy.requestQuote(), /cannot request a quote while signing/);
    assert.equal(busy.getStatus(), "signing");
    busy.markSigned();
    assert.throws(() => busy.requestQuote(), /cannot request a quote while signed/);
    assert.equal(busy.getStatus(), "signed");
    busy.markSubmitted();
    assert.throws(() => busy.requestQuote(), /cannot request a quote while submitted/);
    assert.equal(busy.getStatus(), "submitted");
  });
});

test("an expired quote cannot be signed, and cancels instead", () => {
  const entry = quoted();
  const shown = entry.previewQuote();
  assert.throws(() => entry.beginSigning(501n, shown), /quote expired/);
  assert.equal(entry.getStatus(), "cancelled");
  assert.equal(entry.getQuote(), null);
});

test("signing at exactly the expiry block is allowed", () => {
  const entry = quoted();
  assert.doesNotThrow(() => entry.beginSigning(500n, entry.previewQuote()));
});

test("a quote cannot arrive unrequested", () => {
  const entry = new OrderEntry();
  assert.throws(() => entry.receiveQuote(quote(), Symbol()), /without requesting/);
  // research-02 F6: a request is answered once. A second delivery, even under the request's own generation, is
  // refused and does not replace the quote; once signing has begun no quote is accepted at all.
  const answered = new OrderEntry();
  const generation = answered.requestQuote();
  answered.receiveQuote(quote({ requestId: "first" }), generation);
  assert.throws(() => answered.receiveQuote(quote({ requestId: "second", minOut: 1n }), generation), /without requesting/);
  assert.equal(answered.getStatus(), "quoted");
  assert.deepEqual(answered.getQuote(), quote({ requestId: "first" }));
  answered.beginSigning(400n, answered.previewQuote());
  assert.throws(() => answered.receiveQuote(quote({ requestId: "late" }), generation), /without requesting/);
  assert.equal(answered.getStatus(), "signing");
  assert.equal(answered.getQuote()?.requestId, "first");
});

test("submission requires signing", () => {
  const entry = quoted();
  assert.throws(() => entry.markSubmitted(), /before signing/);
  assert.throws(() => entry.markSigned(), OrderEntryError);
  // CLAUDE-execution-006: markSigned is a real step; submission needs it, not only beginSigning.
  const shown = entry.previewQuote();
  entry.beginSigning(400n, shown);
  assert.throws(() => entry.markSubmitted(), /before signing/);
  entry.markSigned();
  assert.throws(() => entry.cancel(), /cannot cancel while signed/);
  assert.throws(() => entry.markSigningDeclined(), OrderEntryError);
  entry.markSubmitted();
  assert.equal(entry.getStatus(), "submitted");
  // research-02 F6: no double submit. A submitted entry cannot be submitted, signed, re-signed or declined again.
  assert.throws(() => entry.markSubmitted(), /before signing/);
  assert.throws(() => entry.markSigned(), /nothing is being signed/);
  assert.throws(() => entry.beginSigning(400n, shown), /nothing to sign/);
  assert.throws(() => entry.markSigningDeclined(), /nothing is being signed/);
  assert.equal(entry.getStatus(), "submitted");
  // nor is an entry submitted from any step before signed
  const early = new OrderEntry();
  assert.throws(() => early.markSubmitted(), /before signing/);
  assert.equal(early.getStatus(), "idle");
  early.requestQuote();
  assert.throws(() => early.markSubmitted(), /before signing/);
  assert.equal(early.getStatus(), "quoting");
  early.cancel();
  assert.throws(() => early.markSubmitted(), /before signing/);
  assert.equal(early.getStatus(), "cancelled");
  // a repeated signing step is refused without resetting the one in flight, even with a height past the expiry:
  // a reset to "cancelled" would free the entry for a second quote while the first signature may exist
  const repeated = quoted();
  const repeatedPreview = repeated.previewQuote();
  repeated.beginSigning(400n, repeatedPreview);
  assert.throws(() => repeated.beginSigning(501n, repeatedPreview), /nothing to sign/);
  assert.equal(repeated.getStatus(), "signing");
  assert.equal(repeated.getQuote()?.requestId, "req-1");
  repeated.markSigned();
  assert.throws(() => repeated.markSigned(), /nothing is being signed/);
  assert.equal(repeated.getStatus(), "signed");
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
  // research-02 F6: every amount, id and time is checked, not only the expiry block (negative amounts, numbers
  // where bigints belong, a negative or non-integer time), and a refused quote leaves nothing stored.
  for (const bad of [{ expectedOut: -1n }, { minOut: -1n }, { expectedOut: -2n, minOut: -3n }, { expectedOut: 1_000_000 },
    { totalLamports: 3_000_000 }, { requestId: 7 }, { requestId: undefined }, { quotedAt: -1 }, { quotedAt: NaN },
    { quotedAt: undefined }, { quotedAt: 2 ** 53 }]) {
    assert.throws(() => entry.receiveQuote(quote(bad as Partial<Quote>), generation), /a quote needs a request id/,
      JSON.stringify(bad, (_, value) => (typeof value === "bigint" ? value.toString() + "n" : value)));
    assert.equal(entry.getQuote(), null);
  }
  assert.equal(entry.getStatus(), "quoting");
  entry.receiveQuote(quote(), generation);
  const shown = entry.previewQuote();
  for (const height of [undefined, 10 ** 12, -1n]) {
    assert.throws(() => entry.beginSigning(height as unknown as bigint, shown), /height unavailable/);
    assert.equal(entry.getStatus(), "quoted");
  }
  // research-02 F6: the stored quote is a copy, so the checked values cannot be changed afterwards through the
  // caller's object or through a quote read back from the entry
  const copied = new OrderEntry();
  const delivered = quote();
  copied.receiveQuote(delivered, copied.requestQuote());
  delivered.minOut = -1n;
  delivered.lastValidBlockHeight = 10_000n;
  const readBack = copied.getQuote();
  assert.ok(readBack);
  readBack.expectedOut = 0n;
  assert.deepEqual(copied.getQuote(), quote());
});

test("cancelling returns the entry to a reusable state", () => {
  const entry = quoted();
  entry.cancel();
  assert.equal(entry.getStatus(), "cancelled");
  entry.requestQuote();
  assert.equal(entry.getStatus(), "quoting");
  // CLAUDE-execution-006: once signing starts, only a definitive wallet decline ends the entry.
  const signing = quoted();
  signing.beginSigning(400n, signing.previewQuote());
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
