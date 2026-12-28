import assert from "node:assert/strict";
import { test } from "node:test";
import { OrderEntry, OrderEntryError, preview, type Quote } from "../src/entry.js";

const U64_MAX = (1n << 64n) - 1n;
const quote: Quote = {
  requestId: "synthetic-minimum",
  expectedOut: 10_000n,
  minOut: 9_999n,
  totalLamports: 5_000n,
  lastValidBlockHeight: 100n,
  quotedAt: 0,
};
const aboveExpected = "minimum output cannot exceed expected output";

function refused(terms: Quote, baseline: bigint, message: string) {
  assert.throws(() => preview(terms, baseline), (error: unknown) => {
    assert.ok(error instanceof OrderEntryError);
    assert.equal(error.message, message);
    return true;
  }, `baseline ${baseline}`);
}

test("one excess unit fails regardless of the slippage baseline", () => {
  const terms = { ...quote, minOut: quote.expectedOut + 1n };
  for (const baseline of [quote.expectedOut - 1n, quote.expectedOut, quote.expectedOut + 2n]) {
    refused(terms, baseline, aboveExpected);
  }
});

test("the final two u64 units remain distinct", () => {
  const terms = { ...quote, expectedOut: U64_MAX - 1n, minOut: U64_MAX };
  refused(terms, U64_MAX, aboveExpected);
  const equal = preview({ ...terms, expectedOut: U64_MAX }, U64_MAX);
  assert.equal(equal.minOut, U64_MAX);
  assert.equal(equal.slippageBps, 0);
});

test("valid minima above the baseline still show zero slippage", () => {
  for (const minOut of [quote.expectedOut - 1n, quote.expectedOut]) {
    const shown = preview({ ...quote, minOut }, quote.expectedOut - 2n);
    assert.equal(shown.minOut, minOut);
    assert.equal(shown.slippageBps, 0);
  }
});

test("amount errors take precedence over an excessive minimum", () => {
  const terms = { ...quote, minOut: quote.expectedOut + 1n };
  const invalidAmount = "a preview needs positive u64 outputs and a u64 lamport total";
  refused(terms, 0n, "expected output must be positive");
  refused({ ...quote, expectedOut: -2n, minOut: -1n }, 1n, "minimum output cannot be negative");
  refused({ ...terms, totalLamports: -1n }, 1n, invalidAmount);
  refused({ ...terms, minOut: U64_MAX + 1n }, 1n, invalidAmount);
});

test("refusal uses a single snapshot even when getters change", () => {
  const reads = { expectedOut: 0, minOut: 0, totalLamports: 0 };
  const terms = {
    ...quote,
    get expectedOut() { return ++reads.expectedOut === 1 ? 10n : 11n; },
    get minOut() { return ++reads.minOut === 1 ? 11n : 10n; },
    get totalLamports() { return ++reads.totalLamports === 1 ? 0n : -1n; },
  };
  refused(terms, 12n, aboveExpected);
  assert.deepEqual(reads, { expectedOut: 1, minOut: 1, totalLamports: 1 });
});

test("previewQuote keeps the exact confirmation for a valid quote", () => {
  const entry = new OrderEntry();
  entry.receiveQuote(quote, entry.requestQuote());
  const shown = entry.previewQuote();
  assert.deepEqual(shown, {
    expectedOut: 10_000n, minOut: 9_999n, slippageBps: 1, totalLamports: 5_000n,
    sentence: "receive about 10000, at least 9999 (up to 1 bps of slippage); wallet needs 5000 lamports",
  });
  assert.ok(Object.isFrozen(shown));
  assert.strictEqual(entry.previewQuote(), shown);
});
