import assert from "node:assert/strict";
import { test } from "node:test";
import { OrderEntry, type MarketplaceSellTicket } from "../src/index.js";
import { reviewMarketplaceSell, type MarketplaceSellReview } from "../src/marketplace-sell-review.js";

const start = 1_700_000_000;
const end = start + 30;
const tokenMint = "1".repeat(31) + "3";
const quoteMint = "2".repeat(44);
const ticket: MarketplaceSellTicket = {
  unsigned: true, network: "devnet", side: "sell", requestId: "synthetic-sell",
  tokenMint, quoteMint, amount: "10001", barkFeeBps: 0,
  quote: { state: "observed", expectedOutput: "24800", worstOutput: "24500", quotedAt: start, expiresAt: end },
};

function review(value: unknown, now: unknown = start) {
  return reviewMarketplaceSell(value as MarketplaceSellTicket, now as number);
}

function denied(view: MarketplaceSellReview, reason: Extract<MarketplaceSellReview, { ready: false }>["reason"]) {
  assert.equal(view.ready, false);
  assert.equal(view.reason, reason);
  assert.ok(view.sentence.length > 0);
  assert.deepEqual(Object.keys(view).sort(), ["ready", "reason", "sentence"]);
}

function withQuote(changes: object) {
  return { ...ticket, quote: { ...ticket.quote, ...changes } };
}

test("current sell shows exact terms and zero Bark fee", () => {
  const input = structuredClone(ticket);
  const view = reviewMarketplaceSell(input, start + 7);
  Object.assign(input, { amount: "1", tokenMint: quoteMint, barkFeeBps: 2 });
  Object.assign(input.quote, { worstOutput: "1", state: "stale" });
  assert.deepEqual(view, {
    ready: true, network: "devnet", side: "sell", requestId: "synthetic-sell", quoteId: null,
    tokenMint, quoteMint, amount: "10001", expectedOutput: "24800", worstOutput: "24500",
    quotedAt: start, expiresAt: end, quoteAgeSeconds: 7, barkFeeBps: 0,
    sentence: `Sell 10001 base units of ${tokenMint} on devnet. ` +
      `Expected output 24800 base units of ${quoteMint}, minimum 24500 base units. Quote age 7 s. Bark fee 0 bps.`,
  });
  assert.ok(Object.isFrozen(view));
});

test("the first invalid second ends the review", () => {
  for (const now of [start, end - 1]) {
    const view = reviewMarketplaceSell(ticket, now);
    assert.equal(view.ready, true);
    assert.equal(view.quoteAgeSeconds, now - start);
  }
  for (const now of [end, end + 1, Number.MAX_SAFE_INTEGER]) {
    denied(reviewMarketplaceSell(ticket, now), "quote-expired");
  }
});

test("stale or incomplete observations never yield terms", () => {
  for (const state of ["unknown", "unavailable", "stale", "partial", "expired", "missing", "failed", "evicted"] as const) {
    denied(review(withQuote({ state })), `quote-${state}`);
    denied(review({ ...ticket, quote: { state, reason: "synthetic" } }), `quote-${state}`);
  }
  for (const state of ["live", "confirmed", undefined, null, ["observed"]]) {
    denied(review(withQuote({ state })), "quote-unknown");
  }
  for (const quote of [undefined, null]) denied(review({ ...ticket, quote }), "quote-missing");
  for (const key of ["quotedAt", "expiresAt", "expectedOutput", "worstOutput"]) {
    const quote = { ...ticket.quote };
    Reflect.deleteProperty(quote, key);
    denied(review({ ...ticket, quote }), "quote-partial");
  }
  for (const extra of [{ stale: true }, { partial: true }, { barkFeeBps: 1 }, { requestId: "another" }]) {
    denied(review(withQuote(extra)), "invalid-quote");
  }
});

test("future quotes and unusable clocks prove no freshness", () => {
  for (const now of [start - 1, start + 0.5, -1, NaN, Infinity, 2 ** 53, String(start), null, 0n]) {
    denied(review(ticket, now), "invalid-clock");
  }
  denied(reviewMarketplaceSell(ticket, undefined as never), "invalid-clock");
  for (const invalid of [-1, start + 0.5, Infinity, NaN, 2 ** 53, String(start), 0n]) {
    denied(review(withQuote({ quotedAt: invalid })), "invalid-quote");
    denied(review(withQuote({ expiresAt: invalid })), "invalid-quote");
  }
  for (const expiresAt of [start - 1, start]) denied(review(withQuote({ expiresAt })), "invalid-quote");
  for (const quotedAt of [0, Number.MAX_SAFE_INTEGER - 2]) {
    const view = review(withQuote({ quotedAt, expiresAt: quotedAt + 2 }), quotedAt + 1);
    assert.equal(view.ready, true);
    assert.equal(view.quoteAgeSeconds, 1);
  }
});

test("buy tickets and disguised buys are refused", () => {
  const buy = OrderEntry.marketBuy({
    side: "buy", network: "devnet", tokenMint, quoteMint, requestId: "synthetic-buy", state: "observed",
    amount: 24800n, expectedOut: 10001n, minOut: 9900n, quotedAt: start, expiresAt: end,
    totalLamports: 5000n, lastValidBlockHeight: 2n, barkFeeBps: 0n,
  });
  denied(reviewMarketplaceSell(buy.prepareTicket(1n, start, buy.preview), start), "not-sell");
  for (const side of ["buy", "swap", undefined, ["sell"]]) denied(review({ ...ticket, side }), "not-sell");
});

test("only unsigned devnet tickets for distinct mints pass", () => {
  for (const unsigned of [false, undefined, "true", 1]) denied(review({ ...ticket, unsigned }), "invalid-ticket");
  for (const network of ["mainnet-beta", "localnet", "testnet", undefined, ["devnet"]]) {
    denied(review({ ...ticket, network }), "wrong-network");
  }
  for (const invalid of ["", null, undefined, "1".repeat(32), "1".repeat(30) + "2", "z".repeat(44),
    "2".repeat(45), "0".repeat(44), [quoteMint]]) {
    denied(review({ ...ticket, tokenMint: invalid }), "invalid-market");
    denied(review({ ...ticket, quoteMint: invalid }), "invalid-market");
  }
  denied(review({ ...ticket, tokenMint: quoteMint }), "invalid-market");
  for (const requestId of ["", " ", null, "other\nrequest", "a".repeat(129)]) {
    denied(review({ ...ticket, requestId }), "invalid-market");
  }
});

test("nonzero fees and coercible zeroes fail closed", () => {
  let conversions = 0;
  const hostile = { [Symbol.toPrimitive]() { conversions++; return 0; } };
  for (const barkFeeBps of [1, -1, 0.01, 1n, 0n, "0", false, NaN, null, undefined, Object(0), hostile]) {
    denied(review({ ...ticket, barkFeeBps }), "invalid-fee");
  }
  const { barkFeeBps, ...missing } = ticket;
  denied(review(missing), "invalid-fee");
  denied(review(Object.assign(Object.create({ barkFeeBps }), missing)), "invalid-ticket");
  assert.equal(conversions, 0);
  const zero = reviewMarketplaceSell({ ...ticket, barkFeeBps: -0 }, start);
  assert.equal(zero.ready, true);
  assert.equal(zero.barkFeeBps, 0);
});

test("u64 limits preserve one unit of slippage", () => {
  const max = "18446744073709551615";
  const below = "18446744073709551614";
  for (const [amount, expectedOutput, worstOutput] of [[max, max, below], ["1", "1", "1"], ["2", "10", "9"]]) {
    const view = review({ ...withQuote({ expectedOutput, worstOutput }), amount });
    assert.equal(view.ready, true);
    assert.deepEqual([view.amount, view.expectedOutput, view.worstOutput], [amount, expectedOutput, worstOutput]);
    assert.ok(view.sentence.includes(`Sell ${amount} base units`));
    assert.ok(view.sentence.includes(`Expected output ${expectedOutput} base units of ${quoteMint}, minimum ${worstOutput} base units`));
  }
  denied(review(withQuote({ expectedOutput: below, worstOutput: max })), "invalid-output");
  denied(review(withQuote({ expectedOutput: "9", worstOutput: "10" })), "invalid-output");
});

test("no rounding or coercion of token and quote units", () => {
  for (const invalid of ["0", "", "01", "-1", "+1", "1.5", "1e2", "1 ", "1\n", "18446744073709551616",
    "9".repeat(200), 1, 1.5, 1n, ["1"], Object("1")]) {
    denied(review({ ...ticket, amount: invalid }), "invalid-amount");
    denied(review(withQuote({ expectedOutput: invalid, worstOutput: "1" })), "invalid-output");
    denied(review(withQuote({ worstOutput: invalid })), "invalid-output");
  }
});

// The launch ticket shares its quote with the preview before serialization.
function launchTicket() {
  const { unsigned, ...terms } = ticket;
  const quote = { ...terms.quote, quoteId: "synthetic-quote" };
  const preview = { ...terms, quote, previewedAt: start + 1 };
  return { ...terms, unsigned, quote, preview };
}

test("a restored launch ticket must still match its preview", () => {
  const full = launchTicket();
  const restored = JSON.parse(JSON.stringify(full));
  const shown = reviewMarketplaceSell(full, start + 2);
  assert.equal(shown.ready, true);
  assert.equal(shown.quoteId, "synthetic-quote");
  assert.deepEqual(review(restored, start + 2), shown);
  denied(review(restored, end), "quote-expired");
  denied(review(restored, start), "preview-mismatch");
  for (const change of [{ previewedAt: start - 1 }, { previewedAt: NaN }, { amount: "1" }, { barkFeeBps: 1 },
    { tokenMint: quoteMint }, { requestId: "different" }, { side: "buy" }, { network: "localnet" }]) {
    denied(review({ ...full, preview: { ...full.preview, ...change } }, start + 2), "preview-mismatch");
  }
  for (const change of [{ quoteId: "other" }, { worstOutput: "1" }, { state: "stale" }, { quotedAt: start - 1 },
    { expiresAt: end + 1 }, { expectedOutput: "24801" }, { barkFeeBps: 1 }]) {
    const preview = { ...full.preview, quote: { ...full.quote, ...change } };
    denied(review({ ...full, preview }, start + 2), "preview-mismatch");
  }
  denied(review({ ...full, quote: ticket.quote }, start + 2), "preview-mismatch");
  denied(review(withQuote({ quoteId: "" })), "invalid-quote");
});

test("each field is read once even on a shared quote", () => {
  function once<T extends object>(record: T): T {
    const seen = new Set<PropertyKey>();
    return new Proxy(record, {
      get() { throw new Error("unexpected property access"); },
      getOwnPropertyDescriptor(target, key) {
        if (seen.has(key)) throw new Error("duplicate read");
        seen.add(key);
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
    });
  }
  const full = launchTicket();
  const quote = once(full.quote);
  const input = once({ ...full, quote, preview: once({ ...full.preview, quote }) });
  const view = reviewMarketplaceSell(input, start + 1);
  assert.equal(view.ready, true);
  assert.deepEqual(view, reviewMarketplaceSell(full, start + 1));
});

test("accessors stay unread and proxy failures stay private", () => {
  let calls = 0;
  function unexpected(): never { calls++; throw new Error("unexpected access"); }
  function failedRead(): never { throw new Error("caller error"); }
  for (const input of [null, undefined, [], Object.create(ticket), { ...ticket, get amount() { return unexpected(); } },
    { ...ticket, get length() { return unexpected(); } }, { ...ticket, [Symbol.iterator]: unexpected },
    new Proxy(ticket, { ownKeys: failedRead }), new Proxy(ticket, { getPrototypeOf: failedRead })]) {
    const view = review(input);
    denied(view, "invalid-ticket");
    assert.doesNotMatch(view.sentence, /caller error/);
  }
  for (const quote of [Object.create(ticket.quote), { ...ticket.quote, get state() { return unexpected(); } },
    Object.defineProperty({ ...ticket.quote }, "worstOutput", { enumerable: false }),
    new Proxy(ticket.quote, { getOwnPropertyDescriptor: failedRead })]) {
    const view = review({ ...ticket, quote });
    denied(view, "invalid-quote");
    assert.doesNotMatch(view.sentence, /caller error/);
  }
  assert.equal(calls, 0);
});

test("cyclic data cannot present different terms on a second read", () => {
  let reads = 0;
  const cyclic = new Proxy({ ...ticket }, {
    ownKeys(target) { reads++; return Reflect.ownKeys(target); },
  });
  Object.assign(cyclic, { quote: cyclic });
  denied(review(cyclic), "invalid-quote");
  assert.equal(reads, 1);
});

test("the review cannot invoke or forward order actions", () => {
  let calls = 0;
  const action = () => { calls++; };
  for (const name of ["submit", "sign", "send", "signTransaction", "sendTransaction"]) {
    denied(review({ ...ticket, [name]: action }), "invalid-ticket");
  }
  assert.equal(calls, 0);
  const shown = reviewMarketplaceSell(ticket, start);
  assert.equal(shown.ready, true);
  assert.ok(Reflect.ownKeys(shown).every(key => typeof Reflect.get(shown, key) !== "function"));
});
