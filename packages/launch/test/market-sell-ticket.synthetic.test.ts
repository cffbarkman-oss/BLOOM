// Offline synthetic observations. No wallet, RPC or wall clock.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as launch from "@bark/launch";
import {
  previewMarketSell,
  type MarketSellBalance,
  type MarketSellLimits,
  type MarketSellPreview,
  type MarketSellQuote,
  type MarketSellRefusal,
  type MarketSellRequest,
} from "../src/market-sell-ticket.js";

const TOKEN = "1".repeat(31) + "2";
const PAYMENT = "1".repeat(31) + "3";
const NOW = 1_900_000_000;
const AMOUNT = 9_007_199_254_740_993n;
const MAX = (1n << 64n) - 1n;
const request = {
  network: "devnet", side: "sell", requestId: "synthetic-sell-1",
  tokenMint: TOKEN, quoteMint: PAYMENT, amount: AMOUNT, barkFeeBps: 0n,
} as const satisfies MarketSellRequest;
const quote = {
  state: "observed", network: "devnet", side: "sell", requestId: request.requestId,
  quoteId: "synthetic-quote-1", inputMint: TOKEN, outputMint: PAYMENT, inAmount: AMOUNT,
  expectedOutput: 1_000_000n, worstOutput: 990_000n, barkFeeBps: 0,
  quotedAt: NOW - 5, expiresAt: NOW + 10,
} as const satisfies MarketSellQuote;
const balance = {
  state: "observed", network: "devnet", tokenMint: TOKEN, available: AMOUNT, observedAt: quote.quotedAt,
} as const satisfies MarketSellBalance;

function review(intent: MarketSellRequest = request, observation: MarketSellQuote = quote, now = NOW) {
  const result = previewMarketSell(intent, observation, now);
  assert.equal(result.ok, true);
  return result;
}

function denied(reason: MarketSellRefusal) {
  return { ok: false, reason };
}

// Model untyped callers without casting away the types of successful results.
function check(intent: unknown, observation: unknown, now: unknown = NOW) {
  return previewMarketSell(intent as MarketSellRequest, observation as MarketSellQuote, now as number);
}

test("the launch package exports the sell preview", () => {
  assert.equal(launch.previewMarketSell, previewMarketSell);
});

test("quote lifetime starts at issuance and includes thirty seconds", () => {
  const { quotedAt } = quote;
  for (const expiresAt of [quotedAt + 31, quote.expiresAt * 1000]) {
    assert.deepEqual(check(request, { ...quote, expiresAt }), denied("quote-unknown"));
  }
  const { preview, prepareTicket } = review(request, { ...quote, expiresAt: quotedAt + 30 });
  assert.equal(prepareTicket(preview, balance, quotedAt + 29).ok, true);
});

test("expiry survives clock rollback within one review", () => {
  const { preview, prepareTicket } = review();
  const last = quote.expiresAt - 1;
  assert.deepEqual(prepareTicket(preview, balance, quote.expiresAt), denied("quote-expired"));
  assert.deepEqual(prepareTicket(preview, balance, last), denied("quote-expired"));
  assert.deepEqual(prepareTicket(preview, null, NOW - 1), denied("quote-expired"));
  const replacement = review(request, { ...quote, quoteId: "replacement" }, last);
  assert.deepEqual(replacement.prepareTicket(preview, balance, last), denied("preview-mismatch"));
  assert.equal(replacement.prepareTicket(replacement.preview, balance, last).ok, true);
});

test("expiry during balance inspection closes the outer preparation", () => {
  const { preview, prepareTicket } = review();
  let nested: ReturnType<typeof prepareTicket> | undefined;
  const reading = new Proxy(balance, {
    ownKeys(target) {
      nested = prepareTicket(preview, null, quote.expiresAt);
      return Reflect.ownKeys(target);
    },
  });
  assert.deepEqual(prepareTicket(preview, reading, NOW), denied("quote-expired"));
  assert.deepEqual(nested, denied("quote-expired"));
  assert.deepEqual(prepareTicket(preview, balance, NOW), denied("quote-expired"));
});

test("balance age is measured at preparation with an inclusive limit", () => {
  const { preview, prepareTicket } = review();
  const current = NOW + 1;
  const sell = (observedAt: number) => prepareTicket(preview, { ...balance, observedAt }, current);
  assert.equal(sell(current - 30).ok, true);
  assert.deepEqual(sell(current - 31), denied("balance-unknown"));
  assert.deepEqual(sell(current + 1), denied("balance-unknown"));
  assert.equal(sell(current).ok, true);
});

test("missing and malformed observation times give no balance evidence", () => {
  const { preview, prepareTicket } = review();
  const sell = (reading: unknown) => prepareTicket(preview, reading as MarketSellBalance, NOW);
  const { observedAt: omitted, ...undated } = balance;
  assert.deepEqual(sell(undated), denied("balance-unknown"));
  for (const observedAt of [null, undefined, 0.5, NOW - 0.5, -1, NaN, Infinity, 2 ** 53, String(NOW), BigInt(NOW)]) {
    assert.deepEqual(sell({ ...balance, observedAt }), denied("balance-unknown"));
  }
});

test("a clock rollback cannot make stale funds appear fresh", () => {
  const { preview, prepareTicket } = review();
  const stale = { ...balance, observedAt: NOW - 30 };
  assert.deepEqual(prepareTicket(preview, stale, NOW + 1), denied("balance-unknown"));
  assert.deepEqual(prepareTicket(preview, stale, NOW), denied("invalid-clock"));
  assert.equal(prepareTicket(preview, balance, NOW + 1).ok, true);
});

test("each review captures independent quote and balance limits", () => {
  assert.deepEqual(previewMarketSell(request, quote, NOW, { maxQuoteLifetimeSeconds: 14 }), denied("quote-unknown"));
  const limits = { maxQuoteLifetimeSeconds: 31, maxBalanceAgeSeconds: 0 };
  const longer = { ...quote, expiresAt: quote.quotedAt + 31 };
  const result = previewMarketSell(request, longer, NOW, limits);
  assert.equal(result.ok, true);
  limits.maxBalanceAgeSeconds = 30;
  assert.deepEqual(result.prepareTicket(result.preview, { ...balance, observedAt: NOW - 1 }, NOW), denied("balance-unknown"));
  assert.equal(result.prepareTicket(result.preview, { ...balance, observedAt: NOW }, NOW).ok, true);
  assert.deepEqual(check(request, longer), denied("quote-unknown"));
});

test("invalid limits cannot silently fall back to defaults", () => {
  const configured = (limits: unknown) => previewMarketSell(request, quote, NOW, limits as MarketSellLimits);
  for (const value of [null, undefined, -1, 0.5, NaN, Infinity, 2 ** 53, "30", 30n]) {
    assert.deepEqual(configured({ maxQuoteLifetimeSeconds: value }), denied("quote-unknown"));
    assert.deepEqual(configured({ maxBalanceAgeSeconds: value }), denied("balance-unknown"));
  }
  for (const limits of [null, { maxAge: 2 }, Object.create({ maxBalanceAgeSeconds: 1 })]) {
    assert.deepEqual(configured(limits), denied("invalid-request"));
  }
  let reads = 0;
  const accessor = { get maxQuoteLifetimeSeconds() { reads++; return 30; } };
  assert.deepEqual(configured(accessor), denied("invalid-request"));
  assert.equal(reads, 0);
});

test("a full balance sell preserves exact terms and stays unsigned", () => {
  const { preview, prepareTicket } = review();
  const terms = {
    network: "devnet", side: "sell", requestId: "synthetic-sell-1",
    tokenMint: TOKEN, quoteMint: PAYMENT, amount: "9007199254740993", barkFeeBps: 0,
    quote: {
      state: "observed", quoteId: "synthetic-quote-1", expectedOutput: "1000000", worstOutput: "990000",
      quotedAt: NOW - 5, expiresAt: NOW + 10,
    },
  };
  assert.deepEqual(preview, { ...terms, previewedAt: NOW });
  const result = prepareTicket(preview, balance, NOW + 1);
  assert.equal(result.ok, true);
  assert.deepEqual(result.ticket, { ...terms, preview, unsigned: true });
  assert.equal(result.ticket.preview, preview);
  assert.equal(result.ticket.quote, preview.quote);
  assert.deepEqual(JSON.parse(JSON.stringify(result.ticket)), result.ticket);
  for (const value of [result.ticket, preview, preview.quote]) assert.ok(Object.isFrozen(value));
});

test("the first and last valid seconds pass at both checks", () => {
  const first = review(request, quote, quote.quotedAt);
  const last = review(request, quote, quote.expiresAt - 1);
  for (const { preview, prepareTicket } of [first, last]) {
    assert.equal(prepareTicket(preview, balance, preview.previewedAt).ok, true);
    assert.equal(prepareTicket(preview, balance, quote.expiresAt - 1).ok, true);
  }
});

test("expiry blocks both a new preview and an open review", () => {
  const { preview, prepareTicket } = review();
  for (const current of [quote.expiresAt, quote.expiresAt + 1]) {
    assert.deepEqual(check(request, quote, current), denied("quote-expired"));
    assert.deepEqual(prepareTicket(preview, balance, current), denied("quote-expired"));
  }
});

test("missing, unsafe, fractional and reversed clocks never establish freshness", () => {
  const { preview, prepareTicket } = review();
  for (const time of [null, undefined, -1, 0.1, NaN, Infinity, NOW + 0.5, BigInt(NOW), String(NOW), 2 ** 53]) {
    assert.deepEqual(previewMarketSell(request, quote, time as number), denied("invalid-clock"));
    assert.deepEqual(prepareTicket(preview, balance, time as number), denied("invalid-clock"));
    for (const field of ["quotedAt", "expiresAt"]) {
      assert.deepEqual(check(request, { ...quote, [field]: time }), denied("quote-unknown"));
    }
  }
  assert.deepEqual(prepareTicket(preview, balance, NOW - 1), denied("invalid-clock"));
  assert.deepEqual(check(request, { ...quote, quotedAt: NOW + 1 }), denied("quote-unknown"));
  for (const expiresAt of [quote.quotedAt, quote.quotedAt - 1]) {
    assert.deepEqual(check(request, { ...quote, expiresAt }), denied("quote-unknown"));
  }
});

test("only the exact preview from this review can prepare a ticket", () => {
  const { preview, prepareTicket } = review();
  const another = review().preview;
  assert.deepEqual(another, preview);
  for (const shown of [
    null, undefined, {}, another, { ...preview }, JSON.parse(JSON.stringify(preview)),
    { ...preview, amount: "1" }, { ...preview, barkFeeBps: 1 },
    { ...preview, quote: { ...preview.quote, worstOutput: "1" } },
    review(request, { ...quote, quoteId: "replacement" }).preview,
    review(request, { ...quote, expectedOutput: quote.expectedOutput + 1n }).preview,
  ]) {
    assert.deepEqual(prepareTicket(shown as MarketSellPreview, balance, NOW), denied("preview-mismatch"));
  }
});

test("mutating the source cannot rewrite reviewed terms or extend expiry", () => {
  const intent: MarketSellRequest = { ...request };
  const observation = { ...quote };
  const { preview, prepareTicket } = review(intent, observation);
  Object.assign(intent, { amount: 1n, tokenMint: PAYMENT, network: "localnet" });
  Object.assign(observation, { barkFeeBps: 9, worstOutput: 1n, expiresAt: NOW + 999 });
  assert.equal(Reflect.set(preview, "amount", "1"), false);
  assert.equal(Reflect.set(preview.quote, "expiresAt", NOW + 999), false);
  assert.deepEqual(prepareTicket(preview, { ...balance, available: 1n }, NOW), denied("insufficient-balance"));
  const result = prepareTicket(preview, balance, NOW);
  assert.equal(result.ok, true);
  assert.deepEqual(result.ticket.preview, review().preview);
  assert.equal(result.ticket.amount, String(AMOUNT));
  assert.equal(result.ticket.quote.worstOutput, "990000");
  assert.deepEqual(prepareTicket(preview, balance, quote.expiresAt), denied("quote-expired"));
  assert.deepEqual(prepareTicket(preview, balance, NOW), denied("quote-expired"));
});

test("a one-unit shortfall fails even beyond safe number precision", () => {
  for (const amount of [1n, AMOUNT, MAX]) {
    const { preview, prepareTicket } = review({ ...request, amount }, {
      ...quote, inAmount: amount, expectedOutput: MAX, worstOutput: MAX,
    });
    const sell = (available: bigint) => prepareTicket(preview, { ...balance, available }, NOW);
    assert.deepEqual(sell(amount - 1n), denied("insufficient-balance"));
    for (const available of [amount, MAX]) {
      const result = sell(available);
      assert.equal(result.ok, true);
      assert.equal(result.ticket.amount, String(amount));
      assert.equal(result.ticket.quote.expectedOutput, "18446744073709551615");
      assert.equal(result.ticket.quote.worstOutput, "18446744073709551615");
    }
  }
});

test("unknown, unavailable and empty balances give distinct refusals", () => {
  const { preview, prepareTicket } = review();
  const sell = (reading: unknown) => prepareTicket(preview, reading as MarketSellBalance, NOW);
  for (const reading of [null, undefined, {}, { state: "unknown" }, { ...balance, state: "unknown" }]) {
    assert.deepEqual(sell(reading), denied("balance-unknown"));
  }
  assert.deepEqual(sell({ state: "unavailable" }), denied("balance-unavailable"));
  assert.deepEqual(sell({ ...balance, available: 0n }), denied("insufficient-balance"));
  for (const available of [null, undefined, -1n, MAX + 1n, 1e20, String(MAX), true, Object(MAX)]) {
    assert.deepEqual(sell({ ...balance, available }), denied("balance-unknown"));
  }
  assert.deepEqual(sell({ ...balance, tokenMint: PAYMENT }), denied("balance-mismatch"));
});

test("both the request and quote require explicit zero Bark fees", () => {
  for (const barkFeeBps of [0n, 0]) {
    const { prepareTicket, preview } = review({ ...request, barkFeeBps }, { ...quote, barkFeeBps });
    const result = prepareTicket(preview, balance, NOW);
    assert.equal(result.ok, true);
    assert.equal(result.ticket.barkFeeBps, 0);
  }
  for (const barkFeeBps of [1, 1n, -1n, 0.1, MAX]) {
    assert.deepEqual(check({ ...request, barkFeeBps }, quote), denied("bark-fee-not-zero"));
    assert.deepEqual(check(request, { ...quote, barkFeeBps }), denied("bark-fee-not-zero"));
  }
  for (const barkFeeBps of [null, undefined, NaN, Infinity, "0", false, Object(0n)]) {
    assert.deepEqual(check({ ...request, barkFeeBps }, quote), denied("bark-fee-unknown"));
    assert.deepEqual(check(request, { ...quote, barkFeeBps }), denied("bark-fee-unknown"));
  }
});

test("the request, quote and balance must all name devnet", () => {
  const { prepareTicket, preview } = review();
  for (const network of ["mainnet-beta", "localnet", "testnet", "DEVNET", undefined, null]) {
    assert.deepEqual(check({ ...request, network }, quote), denied("network-not-devnet"));
    assert.deepEqual(check(request, { ...quote, network }), denied("network-not-devnet"));
    assert.deepEqual(prepareTicket(preview, { ...balance, network } as MarketSellBalance, NOW), denied("balance-mismatch"));
  }
  for (const side of ["buy", "SELL", undefined]) {
    assert.deepEqual(check({ ...request, side }, quote), denied("not-sell"));
    assert.deepEqual(check(request, { ...quote, side }), denied("not-sell"));
  }
});

test("the observation must match this request in both assets and amount", () => {
  for (const change of [
    { requestId: "another" }, { inputMint: PAYMENT }, { outputMint: TOKEN },
    { inputMint: PAYMENT, outputMint: TOKEN }, { inAmount: AMOUNT - 1n }, { inAmount: String(AMOUNT) },
  ]) {
    assert.deepEqual(check(request, { ...quote, ...change }), denied("quote-mismatch"));
  }
  for (const id of ["", " ", "id\n", "a".repeat(129), null]) {
    assert.deepEqual(check({ ...request, requestId: id }, quote), denied("invalid-request"));
    assert.deepEqual(check(request, { ...quote, quoteId: id }), denied("quote-unknown"));
  }
  for (const observation of [null, undefined, {}, { ...quote, state: "unknown" }]) {
    assert.deepEqual(check(request, observation), denied("quote-unknown"));
  }
  assert.deepEqual(check(request, { state: "unavailable" }), denied("quote-unavailable"));
});

test("invalid mint widths, alphabet errors and identical assets are refused", () => {
  for (const tokenMint of [null, PAYMENT, "1".repeat(32), "2".repeat(32), "z".repeat(44),
    "1" + TOKEN, "1".repeat(31) + "0", TOKEN + "\n"]) {
    assert.deepEqual(check({ ...request, tokenMint }, { ...quote, inputMint: tokenMint }), denied("invalid-mint"));
  }
  assert.deepEqual(check({ ...request, quoteMint: "" }, { ...quote, outputMint: "" }), denied("invalid-mint"));
  const tokenMint = "2".repeat(44);
  assert.equal(check({ ...request, tokenMint }, { ...quote, inputMint: tokenMint }).ok, true);
  const wrappedSol = "So11111111111111111111111111111111111111112";
  assert.equal(check({ ...request, quoteMint: wrappedSol }, { ...quote, outputMint: wrappedSol }).ok, true);
});

test("amounts must be positive u64 values with a meaningful minimum", () => {
  for (const amount of [null, undefined, 0n, -1n, MAX + 1n, 0.5, 1, NaN, "1", Object(1n)]) {
    assert.deepEqual(check({ ...request, amount }, { ...quote, inAmount: amount }), denied("invalid-amount"));
    for (const field of ["expectedOutput", "worstOutput"]) {
      assert.deepEqual(check(request, { ...quote, [field]: amount }), denied("invalid-output"));
    }
  }
  assert.deepEqual(check(request, { ...quote, worstOutput: quote.expectedOutput + 1n }), denied("invalid-output"));
});

test("extra authority fields, inherited values and accessors cannot enter tickets", () => {
  const { preview, prepareTicket } = review();
  const sell = (reading: unknown) => prepareTicket(preview, reading as MarketSellBalance, NOW);
  let reads = 0;
  const getter = () => { reads++; return 0; };
  assert.deepEqual(check(Object.create(request), quote), denied("invalid-request"));
  assert.deepEqual(check(request, Object.create(quote)), denied("quote-unknown"));
  assert.deepEqual(sell(Object.create(balance)), denied("balance-unknown"));
  assert.deepEqual(check(Object.defineProperty({ ...request }, "barkFeeBps", { get: getter }), quote), denied("invalid-request"));
  assert.deepEqual(check(request, Object.defineProperty({ ...quote }, "barkFeeBps", { get: getter })), denied("quote-unknown"));
  assert.deepEqual(sell(Object.defineProperty({ ...balance }, "available", { get: getter })), denied("balance-unknown"));
  assert.deepEqual(sell(Object.defineProperty({ ...balance }, "observedAt", { get: getter })), denied("balance-unknown"));
  assert.deepEqual(check({ ...request, signed: true }, quote), denied("invalid-request"));
  assert.deepEqual(check(request, { ...quote, sign: getter }), denied("quote-unknown"));
  assert.deepEqual(check(request, { ...quote, barkFeeAmount: 1n }), denied("quote-unknown"));
  assert.deepEqual(sell({ ...balance, transaction: {} }), denied("balance-unknown"));
  assert.equal(reads, 0);
  const broken = new Proxy({}, { ownKeys() { throw new Error("synthetic transport detail"); } });
  assert.deepEqual(check(request, broken), denied("quote-unknown"));
});
