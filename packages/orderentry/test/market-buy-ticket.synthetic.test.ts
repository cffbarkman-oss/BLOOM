import assert from "node:assert/strict";
import { test } from "node:test";
import {
  OrderEntry, OrderEntryError, preview, type MarketBuyPreview, type MarketBuyQuote, type MarketBuyTicket,
} from "../src/index.js";
import { MAX_BUY_QUOTE_LIFETIME_SECONDS, readMarketBuyQuote, readMarketQuote } from "../src/market-buy-ticket.js";

const U64_MAX = (1n << 64n) - 1n;
const last = 1n << 53n;
const start = 1_700_000_000;
const end = start + 10;
const wrappedSol = "So11111111111111111111111111111111111111112";
const zeroMint = "1".repeat(32);
const quote: MarketBuyQuote = {
  requestId: "synthetic-buy",
  network: "devnet",
  side: "buy",
  state: "observed",
  quoteMint: "2".repeat(44),
  tokenMint: "1".repeat(31) + "3",
  amount: 25_001n,
  expectedOut: 10_001n,
  minOut: 9_999n,
  totalLamports: 5_000n,
  barkFeeBps: 0n,
  lastValidBlockHeight: last,
  quotedAt: start,
  expiresAt: end,
};
const sentence = "spend 25001 base units of " + quote.quoteMint + ", receive about 10001, at least 9999 " +
  "(up to 2 bps of slippage); wallet needs 5000 lamports for fees and rent";

test("fresh buy binds the displayed terms to an unsigned devnet intent", () => {
  const review = OrderEntry.marketBuy(quote);
  const shown = review.preview;
  assert.deepEqual(shown, {
    ...quote,
    slippageBps: 2,
    sentence,
  });
  const ticket: MarketBuyTicket = review.prepareTicket(last, end - 1, shown);
  assert.deepEqual(ticket, { ...shown, status: "unsigned", checkedAt: end - 1, checkedBlockHeight: last });
  assert.equal(ticket.barkFeeBps, 0n);
  assert.equal("signature" in ticket, false);
  assert.deepEqual(Reflect.ownKeys(review).sort(), ["cancel", "prepareTicket", "preview"]);
  assert.ok(Object.isFrozen(shown));
  assert.ok(Object.isFrozen(ticket));
  assert.equal(Reflect.set(shown, "amount", 1n), false);
  assert.equal(Reflect.set(ticket, "barkFeeBps", 1n), false);
  assert.equal(Reflect.set(ticket, "signature", "synthetic"), false);
});

test("block expiry and venue expiry each invalidate the review", () => {
  for (const [height, now] of [[last + 1n, start], [last - 1n, end], [last, end + 1]] as const) {
    const review = OrderEntry.marketBuy(quote);
    const shown = review.preview;
    assert.equal(review.prepareTicket(last, start, shown).checkedAt, start);
    assert.throws(() => review.prepareTicket(height, now, shown), /quote expired/);
    assert.throws(() => review.prepareTicket(last, start, shown), /cancelled/);
  }
});

test("a buy quote lives for at most 30 seconds from its quote time", () => {
  assert.equal(MAX_BUY_QUOTE_LIFETIME_SECONDS, 30);
  // The venue limit is kept as it is. The bound never extends or shortens it.
  for (const lifetime of [1, 29, 30]) {
    const review = OrderEntry.marketBuy({ ...quote, expiresAt: start + lifetime });
    assert.equal(review.preview.expiresAt, start + lifetime);
    assert.equal(review.prepareTicket(last, start + lifetime - 1, review.preview).expiresAt, start + lifetime);
    assert.throws(() => review.prepareTicket(last, start + lifetime, review.preview), /quote expired/);
  }
  for (const change of [
    { expiresAt: start + 31 },
    { quotedAt: end - 31 }, // The usual expiry with an older quote time.
    { quotedAt: 0 },
    { expiresAt: end * 1_000 }, // Milliseconds next to a quote time in seconds.
    { quotedAt: start * 1_000, expiresAt: end * 1_000 },
    { expiresAt: Number.MAX_SAFE_INTEGER },
    { quotedAt: -Number.MAX_SAFE_INTEGER, expiresAt: Number.MAX_SAFE_INTEGER }, // Their distance is not a safe integer.
  ]) {
    const terms = { ...quote, ...change };
    const refusal = { name: "TypeError", message: "buy quote lifetime is longer than 30 seconds" };
    assert.throws(() => readMarketBuyQuote(terms), refusal, JSON.stringify(change));
    assert.throws(() => OrderEntry.marketBuy(terms), refusal, JSON.stringify(change));
  }
});

test("a prepared ticket is held to the same lifetime when its order reads it", () => {
  const review = OrderEntry.marketBuy({ ...quote, expiresAt: start + 30 });
  const ticket = review.prepareTicket(last, start, review.preview);
  assert.equal(readMarketQuote(ticket, "buy").expiresAt, start + 30);
  assert.throws(() => readMarketQuote({ ...ticket, expiresAt: start + 31 }, "buy"), /longer than 30 seconds/);
  // The host sets the limit of a sell, so this one does not apply to it.
  assert.equal(readMarketQuote({ ...ticket, side: "sell", expiresAt: start + 31 }, "sell").expiresAt, start + 31);
});

test("block height still cancels a review that has the longest lifetime", () => {
  const review = OrderEntry.marketBuy({ ...quote, quoteMint: wrappedSol, expiresAt: start + 30 });
  const shown = review.preview;
  assert.equal(review.prepareTicket(last, start + 1, shown).checkedBlockHeight, last);
  assert.throws(() => review.prepareTicket(last + 1n, start + 1, shown), /quote expired at block 9007199254740992;/);
  assert.throws(() => review.prepareTicket(last, start + 1, shown), /cancelled/);
});

test("expiry takes precedence over a wrong preview", () => {
  for (const [height, now] of [[last + 1n, start], [last, end]] as const) {
    const review = OrderEntry.marketBuy(quote);
    const copy = { ...review.preview };
    assert.throws(() => review.prepareTicket(height, now, copy), /quote expired/);
    assert.throws(() => review.prepareTicket(last, start, review.preview), /cancelled/);
  }
});

test("missing and foreign previews cannot substitute for the original", () => {
  const review = OrderEntry.marketBuy(quote);
  const shown = review.preview;
  const foreign = OrderEntry.marketBuy(quote).preview;
  assert.deepEqual(foreign, shown);
  for (const other of [
    undefined, null, foreign, Object.freeze({ ...shown }), { ...shown, minOut: 1n },
    { ...shown, barkFeeBps: 1n }, preview(quote, quote.expectedOut), new Proxy(shown, {}),
  ]) {
    assert.throws(() => review.prepareTicket(last, start, other as MarketBuyPreview), /exact quote preview/);
  }
  assert.equal(review.prepareTicket(last, start, shown).minOut, quote.minOut);
});

test("a change in spend requires a different confirmation", () => {
  const previous = OrderEntry.marketBuy({ ...quote, amount: 1n }).preview;
  for (const change of [{ amount: 2_000_000_000n }, { amount: 1n, quoteMint: "3".repeat(44) }]) {
    const terms = { ...quote, ...change };
    const review = OrderEntry.marketBuy(terms);
    assert.notEqual(review.preview.sentence, previous.sentence);
    assert.ok(review.preview.sentence.startsWith(`spend ${terms.amount} base units of ${terms.quoteMint}, `));
    assert.throws(() => review.prepareTicket(last, start, previous), /exact quote preview/);
    assert.equal(review.prepareTicket(last, start, review.preview).sentence, review.preview.sentence);
  }
});

test("cancellation and replacement invalidate identical preview text", () => {
  const previous = OrderEntry.marketBuy(quote);
  previous.cancel();
  assert.throws(() => previous.prepareTicket(last, start, previous.preview), /cancelled/);
  for (const change of [{}, { requestId: "synthetic-next" },
    { tokenMint: "1".repeat(31) + "4" }, { expiresAt: end + 1 }]) {
    const current = OrderEntry.marketBuy({ ...quote, ...change });
    assert.equal(current.preview.sentence, previous.preview.sentence);
    assert.throws(() => current.prepareTicket(last, start, previous.preview), /exact quote preview/);
    assert.deepEqual(current.prepareTicket(last, start, current.preview), {
      ...previous.preview, ...change, status: "unsigned", checkedAt: start, checkedBlockHeight: last,
    });
  }
});

test("nonzero fees and coercible zeroes fail before preview", () => {
  const hostile = { [Symbol.toPrimitive]() { assert.fail("unexpected fee coercion"); } };
  for (const barkFeeBps of [1n, -1n, U64_MAX + 1n, 0, "0", false, null, undefined, Object(0n), hostile]) {
    assert.throws(() => OrderEntry.marketBuy({ ...quote, barkFeeBps } as MarketBuyQuote), /Bark fee/);
  }
  const { barkFeeBps, ...missing } = quote;
  assert.throws(() => OrderEntry.marketBuy(missing as MarketBuyQuote), /barkFeeBps/);
  const inherited = Object.assign(Object.create({ barkFeeBps }), missing);
  assert.throws(() => OrderEntry.marketBuy(inherited), /barkFeeBps/);
  const accessor = { ...quote, get barkFeeBps(): bigint { return assert.fail("fee getter ran"); } };
  assert.throws(() => OrderEntry.marketBuy(accessor), /barkFeeBps/);
});

test("quote mutations and extra provider fields never enter the ticket", () => {
  const input = {
    ...quote, signature: "synthetic", status: "signed", get instructions() { return assert.fail("unexpected provider read"); },
  };
  const review = OrderEntry.marketBuy(input);
  Object.assign(input, { amount: 1n, minOut: 2n, expiresAt: end + 1, network: "mainnet", barkFeeBps: 5n });
  const ticket = review.prepareTicket(last, start, review.preview);
  assert.deepEqual(ticket, {
    ...quote, ...preview(quote, quote.expectedOut), sentence, status: "unsigned", checkedAt: start, checkedBlockHeight: last,
  });
  assert.throws(() => review.prepareTicket(last, end, review.preview), /expired/);
});

test("mint decoding counts leading zeroes and carries without BigInt conversions", t => {
  const conversions = t.mock.method(globalThis, "BigInt");
  // Base58 5Q and 5R encode 255 and 256 respectively.
  for (const [suffix, zeros] of [["5Q", 31], ["5R", 30]] as const) {
    const tokenMint = "1".repeat(zeros) + suffix;
    assert.equal(OrderEntry.marketBuy({ ...quote, tokenMint }).preview.tokenMint, tokenMint);
    assert.throws(() => OrderEntry.marketBuy({ ...quote, tokenMint: tokenMint.slice(1) }), /mint addresses/);
    assert.throws(() => OrderEntry.marketBuy({ ...quote, tokenMint: "1" + tokenMint }), /mint addresses/);
  }
  assert.equal(conversions.mock.callCount(), 0);
});

test("an all-zero mint is refused on either side while wrapped SOL still passes", () => {
  for (const change of [{ tokenMint: zeroMint }, { quoteMint: zeroMint }, { tokenMint: zeroMint, quoteMint: wrappedSol }]) {
    assert.throws(() => OrderEntry.marketBuy({ ...quote, ...change }), /two distinct mint addresses/, JSON.stringify(change));
  }
  // One bit in the last or the first byte is enough. The last text is 2 to the power of 248.
  const lowest = "1".repeat(31) + "2";
  const first = "4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofM";
  for (const mint of [wrappedSol, lowest, first]) {
    assert.equal(OrderEntry.marketBuy({ ...quote, quoteMint: mint }).preview.quoteMint, mint);
    assert.equal(OrderEntry.marketBuy({ ...quote, tokenMint: mint }).preview.tokenMint, mint);
  }
});

test("only observed devnet buys with distinct mints qualify", () => {
  for (const change of [
    { network: "mainnet-beta" }, { network: "localnet" }, { network: undefined }, { side: "sell" },
    { state: "unavailable" }, { state: "unknown" }, { requestId: "  " }, { tokenMint: quote.quoteMint },
    { tokenMint: "0".repeat(32) }, { quoteMint: "2".repeat(32) }, { tokenMint: "z".repeat(44) },
    { quoteMint: null }, { tokenMint: quote.tokenMint + " " },
  ]) {
    assert.throws(() => OrderEntry.marketBuy({ ...quote, ...change } as MarketBuyQuote), TypeError);
  }
  assert.throws(() => OrderEntry.marketBuy(null as unknown as MarketBuyQuote), /missing market buy quote/);
});

test("u64 endpoints preserve single units in the ticket", () => {
  for (const terms of [
    { ...quote, amount: 1n, expectedOut: 1n, minOut: 1n, totalLamports: 0n, lastValidBlockHeight: 1n },
    { ...quote, amount: U64_MAX, expectedOut: U64_MAX, minOut: U64_MAX - 1n,
      totalLamports: U64_MAX, lastValidBlockHeight: U64_MAX },
  ]) {
    const review = OrderEntry.marketBuy(terms);
    const ticket = review.prepareTicket(terms.lastValidBlockHeight, start, review.preview);
    assert.equal(ticket.amount, terms.amount);
    assert.ok(ticket.sentence.startsWith(`spend ${terms.amount} base units of ${terms.quoteMint}, `));
    assert.equal(ticket.expectedOut, terms.expectedOut);
    assert.equal(ticket.minOut, terms.minOut);
    assert.equal(ticket.totalLamports, terms.totalLamports);
    assert.equal(ticket.slippageBps, terms.minOut === terms.expectedOut ? 0 : 1);
    assert.equal(ticket.checkedBlockHeight, terms.lastValidBlockHeight);
  }
});

test("invalid base units and impossible output bounds fail closed", () => {
  for (const field of ["amount", "expectedOut", "minOut", "totalLamports", "lastValidBlockHeight"]) {
    const invalid = [-1n, U64_MAX + 1n, 1, 0.1, "1", Object(1n), null, undefined];
    if (field !== "totalLamports") invalid.push(0n);
    for (const value of invalid) {
      assert.throws(() => OrderEntry.marketBuy({ ...quote, [field]: value }), OrderEntryError, field);
    }
  }
  assert.throws(() => OrderEntry.marketBuy({ ...quote, minOut: quote.expectedOut + 1n }), OrderEntryError);
});

test("invalid lifetimes and unknown clocks cannot prove freshness", () => {
  for (const change of [{ quotedAt: -1 }, { quotedAt: start + 0.1 }, { expiresAt: start },
    { expiresAt: start - 1 }, { expiresAt: 2 ** 53 }, { expiresAt: NaN }, { expiresAt: null }]) {
    assert.throws(() => OrderEntry.marketBuy({ ...quote, ...change } as MarketBuyQuote), /time/);
  }
  const review = OrderEntry.marketBuy(quote);
  for (const now of [start - 1, start + 0.5, 2 ** 53, Infinity, NaN, undefined, null, String(start)]) {
    assert.throws(() => review.prepareTicket(last, now as number, review.preview), /current time/);
  }
  for (const height of [-1n, 0, 0.5, "1", null, undefined, Object(1n)]) {
    assert.throws(() => review.prepareTicket(height as bigint, start, review.preview), /height unavailable/);
  }
  assert.equal(review.prepareTicket(0n, start, review.preview).checkedBlockHeight, 0n);
});
