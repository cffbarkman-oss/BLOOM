import assert from "node:assert/strict";
import { test } from "node:test";
import { OrderEntry, OrderEntryError, preview, type Preview, type Quote } from "../src/entry.js";

const U64_MAX = (1n << 64n) - 1n;
const quote: Quote = {
  requestId: "synthetic-preview",
  expectedOut: 10_001n,
  minOut: 9_999n,
  totalLamports: 5_000n,
  lastValidBlockHeight: 100n,
  quotedAt: 0,
};
const height = quote.lastValidBlockHeight;
const previewRequired = "preview the current quote before signing";

function quoted() {
  const entry = new OrderEntry();
  entry.receiveQuote(quote, entry.requestQuote());
  return entry;
}

function orderError(message: string) {
  return (error: unknown) => {
    assert.ok(error instanceof OrderEntryError);
    assert.equal(error.message, message);
    return true;
  };
}

function refused(entry: OrderEntry, shown: Readonly<Preview> | null | undefined) {
  assert.throws(() => entry.beginSigning(height, shown as Preview), orderError(previewRequired));
  assert.equal(entry.getStatus(), "quoted");
  assert.deepEqual(entry.getQuote(), quote);
}

test("signing without a preview preserves the quote for review", () => {
  const entry = quoted();
  // @ts-expect-error Untyped callers can omit the preview.
  assert.throws(() => entry.beginSigning(height), orderError(previewRequired));
  assert.equal(entry.getStatus(), "quoted");
  assert.deepEqual(entry.getQuote(), quote);
  refused(entry, null);
  refused(entry, undefined);
  refused(entry, preview(quote, quote.expectedOut));
  entry.beginSigning(height, entry.previewQuote());
  assert.equal(entry.getStatus(), "signing");
});

test("only the frozen preview from this entry permits signing", () => {
  const entry = quoted();
  const shown = entry.previewQuote();
  const standalone = preview(quote, quote.expectedOut);
  const foreign = quoted().previewQuote();
  assert.deepEqual(shown, standalone);
  assert.deepEqual(foreign, shown);
  assert.ok(Object.isFrozen(shown));
  assert.equal(Reflect.set(shown, "totalLamports", 0n), false);
  assert.equal(shown.totalLamports, quote.totalLamports);

  for (const other of [
    undefined, null, standalone, { ...shown, minOut: 1n }, { ...shown }, Object.freeze({ ...shown }), foreign,
  ]) {
    refused(entry, other);
    assert.strictEqual(entry.previewQuote(), shown);
  }
  entry.beginSigning(height, shown);
  assert.equal(entry.getStatus(), "signing");
  assert.deepEqual(entry.getQuote(), quote);
  assert.throws(() => entry.previewQuote(), orderError("nothing to preview"));
});

test("identical replacements reject the old preview before and after review", () => {
  for (const exit of ["cancel", "decline", "expire"]) {
    const entry = quoted();
    const previous = entry.previewQuote();
    if (exit === "decline") {
      entry.beginSigning(height, previous);
      entry.markSigningDeclined();
    } else if (exit === "expire") {
      assert.throws(() => entry.beginSigning(height + 1n, previous), orderError("quote expired at block 100; request a new one"));
    } else {
      entry.cancel();
    }
    assert.equal(entry.getStatus(), "cancelled");
    assert.equal(entry.getQuote(), null);
    assert.throws(() => entry.previewQuote(), orderError("nothing to preview"));
    entry.receiveQuote(quote, entry.requestQuote());
    refused(entry, previous);
    const current = entry.previewQuote();
    assert.deepEqual(current, previous);
    assert.notStrictEqual(current, previous);
    refused(entry, previous);
    entry.beginSigning(height, current);
    assert.equal(entry.getStatus(), "signing");
  }
});

test("status, height and expiry take precedence over a missing preview", () => {
  const entry = new OrderEntry();
  const missing = undefined as unknown as Preview;
  assert.throws(() => entry.beginSigning(-1n, missing), orderError("nothing to sign"));
  entry.receiveQuote(quote, entry.requestQuote());
  assert.throws(() => entry.beginSigning(-1n, missing),
    orderError("current block height unavailable; cannot check the quote expiry"));
  assert.equal(entry.getStatus(), "quoted");
  assert.deepEqual(entry.getQuote(), quote);
  assert.throws(() => entry.beginSigning(height + 1n, missing), orderError("quote expired at block 100; request a new one"));
  assert.equal(entry.getStatus(), "cancelled");
  assert.equal(entry.getQuote(), null);
});

test("u64 limits hold through delivery, preview and signing", () => {
  const entry = new OrderEntry();
  const generation = entry.requestQuote();
  const maximum = {
    ...quote, expectedOut: U64_MAX, minOut: U64_MAX, totalLamports: U64_MAX, lastValidBlockHeight: U64_MAX,
  };
  for (const field of ["expectedOut", "minOut", "totalLamports", "lastValidBlockHeight"] as const) {
    const overflow = { ...maximum, [field]: U64_MAX + 1n };
    assert.throws(() => entry.receiveQuote(overflow, generation), OrderEntryError, field);
    assert.equal(entry.getStatus(), "quoting");
    assert.equal(entry.getQuote(), null);
  }
  entry.receiveQuote(maximum, generation);
  assert.deepEqual(entry.getQuote(), maximum);
  const shown = entry.previewQuote();
  assert.equal(shown.expectedOut, U64_MAX);
  assert.equal(shown.minOut, U64_MAX);
  assert.equal(shown.totalLamports, U64_MAX);
  assert.equal(shown.slippageBps, 0);
  entry.beginSigning(U64_MAX, shown);
  assert.equal(entry.getStatus(), "signing");
});

test("untyped amounts fail without coercion or raw arithmetic errors", () => {
  const hostile = { [Symbol.toPrimitive]() { throw new Error("unexpected coercion"); } };
  for (const value of [undefined, null, "1", 1, Object(1n), Symbol(), hostile]) {
    for (const field of ["expectedOut", "minOut", "totalLamports"] as const) {
      assert.throws(() => preview({ ...quote, [field]: value }, quote.expectedOut), OrderEntryError, field);
    }
    assert.throws(() => preview(quote, value as bigint), OrderEntryError);
  }
  for (const absent of [null, undefined]) {
    assert.throws(() => preview(absent as unknown as Quote, quote.expectedOut), OrderEntryError);
  }
});

test("delivery and preview each read their inputs once", () => {
  function tracked() {
    const reads: string[] = [];
    const input = new Proxy(quote, {
      get(target, key) {
        reads.push(String(key));
        return Reflect.get(target, key);
      },
    });
    return { input, reads };
  }
  const delivery = tracked();
  const entry = new OrderEntry();
  entry.receiveQuote(delivery.input, entry.requestQuote());
  assert.deepEqual(entry.getQuote(), quote);
  const display = tracked();
  const result = preview(display.input, quote.expectedOut);
  assert.deepEqual(result, entry.previewQuote());
  assert.deepEqual(delivery.reads.sort(), Object.keys(quote).sort());
  assert.deepEqual(display.reads.sort(), ["expectedOut", "minOut", "totalLamports"]);
});

test("a getter cannot install a response after replacing its request", () => {
  const entry = new OrderEntry();
  const first = entry.requestQuote();
  let replacement = first;
  const stale = {
    ...quote,
    get lastValidBlockHeight() {
      entry.cancel();
      replacement = entry.requestQuote();
      return height;
    },
  };
  assert.throws(() => entry.receiveQuote(stale, first), orderError("response belongs to a stale quote request"));
  assert.equal(entry.getStatus(), "quoting");
  assert.equal(entry.getQuote(), null);
  entry.receiveQuote(quote, replacement);
  assert.deepEqual(entry.getQuote(), quote);
});
