/** SYNTHETIC checks of `paperMarketplaceSellPreview`. Every mint, id, amount and time is made up. Offline.
 *
 * The real sell review of order entry judges the same quotes. It is not exported from its package root, so it is
 * loaded by path. `tsc -b packages/paper` builds it. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  PAPER_MARKETPLACE_SELL_QUOTE_MAX_AGE_MS, paperMarketplaceSellPreview,
  type PaperMarketplaceSellPreview, type PaperMarketplaceSellQuote, type PaperMarketplaceSellRequest,
} from "../src/marketplace-sell-preview.js";
import { PaperLedger, PaperLedgerError, referenceDisclosure, type PaperFill } from "../src/index.js";
import { ledgerFixture, orderFixture } from "./fixtures/ledger.synthetic.js";

type Fields = Record<string, unknown>;
const { reviewMarketplaceSell } = await import(
  new URL("../../../orderentry/dist/src/marketplace-sell-review.js", import.meta.url).href,
) as { reviewMarketplaceSell(ticket: Fields, now: number): { ready: boolean; reason?: string } };

const SEED = 42;
const TOKEN = "T".repeat(43);
const PAYMENT = "So11111111111111111111111111111111111111112";
const U64_MAX = 2n ** 64n - 1n;
/** 2027-01-01T00:00:00Z */
const QUOTED_AT = 1_798_761_600;
const NOW = (QUOTED_AT + 5) * 1_000;

const REQUEST: PaperMarketplaceSellRequest = {
  network: "devnet", side: "sell", requestId: "synthetic-sell-1", tokenMint: TOKEN, quoteMint: PAYMENT,
  // Above 2^53. A trip through a JS number would change it.
  amount: 9_007_199_254_740_993n, barkFeeBps: 0,
};
const QUOTE = {
  state: "observed", network: "devnet", side: "sell", requestId: "synthetic-sell-1", quoteId: "synthetic-quote-1",
  inputMint: TOKEN, outputMint: PAYMENT, inAmount: 9_007_199_254_740_993n,
  expectedOutput: 9_007_199_254_740_997n, worstOutput: 9_007_199_254_740_995n,
  barkFeeBps: 0, quotedAt: QUOTED_AT, expiresAt: QUOTED_AT + 25,
} as const satisfies PaperMarketplaceSellQuote;

const LABEL = { mode: "paper", disclosure: referenceDisclosure(SEED), barkFeeBps: 0 };
const SELL = {
  network: "devnet", side: "sell", requestId: "synthetic-sell-1", tokenMint: TOKEN, quoteMint: PAYMENT,
  amount: 9_007_199_254_740_993n,
};

/** Takes any value, because a host can pass on what it never checked. */
const preview = (request: unknown, quote: unknown, atMs: unknown = NOW): PaperMarketplaceSellPreview =>
  paperMarketplaceSellPreview(SEED, request as PaperMarketplaceSellRequest, quote as PaperMarketplaceSellQuote, atMs as number);
const withRequest = (changes: Fields, atMs: unknown = NOW) => preview({ ...REQUEST, ...changes }, QUOTE, atMs);
const withQuote = (changes: Fields, atMs: unknown = NOW) => preview(REQUEST, { ...QUOTE, ...changes }, atMs);

// Both compare the whole object. So an output amount, or a fill field, that slips in fails the test.
function isUnknown(shown: PaperMarketplaceSellPreview, reason: string, atMs = NOW): void {
  assert.deepEqual(shown, { ...LABEL, ...SELL, previewedAtMs: atMs, status: "unknown", reason });
  assert.ok(Object.isFrozen(shown));
}
function isRefused(shown: PaperMarketplaceSellPreview, reason: string): void {
  assert.deepEqual(shown, { ...LABEL, status: "refused", reason });
  assert.ok(Object.isFrozen(shown));
}

test("a current sell quote shows its exact expected and worst output, labelled paper", () => {
  const shown = paperMarketplaceSellPreview(SEED, REQUEST, QUOTE, NOW);
  assert.deepEqual(shown, {
    ...LABEL, ...SELL, previewedAtMs: NOW, status: "quoted", quoteId: "synthetic-quote-1",
    expectedOutput: 9_007_199_254_740_997n, worstOutput: 9_007_199_254_740_995n,
    quotedAtMs: QUOTED_AT * 1_000, staleFromMs: (QUOTED_AT + 25) * 1_000,
  });
  assert.equal(shown.mode, "paper");
  assert.equal(shown.disclosure.simulated, true);
  assert.equal(shown.disclosure.verification, "not-verified");
  assert.ok(Object.isFrozen(shown));
});

test("the largest and the smallest amounts keep every unit", () => {
  for (const [amount, expectedOutput, worstOutput] of [[U64_MAX, U64_MAX, U64_MAX - 1n], [1n, 1n, 1n]] as const) {
    const shown = preview({ ...REQUEST, amount }, { ...QUOTE, inAmount: amount, expectedOutput, worstOutput });
    assert.equal(shown.status, "quoted");
    assert.deepEqual([shown.amount, shown.expectedOutput, shown.worstOutput], [amount, expectedOutput, worstOutput]);
  }
});

test("a later change of the inputs does not reach the preview", () => {
  const request = { ...REQUEST }, quote: Fields = { ...QUOTE };
  const shown = preview(request, quote);
  Object.assign(request, { amount: 1n, requestId: "other" });
  Object.assign(quote, { state: "failed", expectedOutput: 1n, worstOutput: 2n });
  assert.deepEqual(shown, preview(REQUEST, QUOTE));
});

test("a stale quote is unknown from its first invalid millisecond on", () => {
  const expiry = (QUOTED_AT + 25) * 1_000;
  const last = withQuote({}, expiry - 1);
  assert.equal(last.status, "quoted");
  assert.equal(last.staleFromMs, expiry);
  for (const atMs of [expiry, expiry + 1, expiry + 86_400_000]) isUnknown(withQuote({}, atMs), "quote-expired", atMs);
});

test("a quote with a longer lifetime is stale after 30 seconds", () => {
  const limit = QUOTED_AT * 1_000 + 30_000, changes = { expiresAt: QUOTED_AT + 3_600 };
  assert.equal(PAPER_MARKETPLACE_SELL_QUOTE_MAX_AGE_MS, 30_000);
  const last = withQuote(changes, limit - 1);
  assert.equal(last.status, "quoted");
  assert.equal(last.staleFromMs, limit);
  isUnknown(withQuote(changes, limit), "quote-stale", limit);
});

test("a missing, failed or otherwise unusable quote is unknown and keeps its own reason", () => {
  for (const none of [null, undefined]) isUnknown(preview(REQUEST, none), "quote-missing");
  for (const state of ["missing", "unknown", "unavailable", "failed", "stale", "expired", "partial", "evicted"]) {
    isUnknown(preview(REQUEST, { state }), "quote-" + state);
    // Amounts beside such a state come from an earlier answer.
    isUnknown(withQuote({ state, error: "synthetic" }), "quote-" + state);
  }
  for (const state of ["filled", "live", "confirmed", "OBSERVED", "", 1, undefined, null, {}]) {
    isUnknown(withQuote({ state }), "quote-unknown");
  }
});

test("an incomplete quote is partial, whichever field it lacks", () => {
  for (const name of Object.keys(QUOTE).filter(name => name !== "state")) {
    isUnknown(preview(REQUEST, Object.fromEntries(Object.entries(QUOTE).filter(([key]) => key !== name))), "quote-partial");
    for (const nothing of [null, undefined]) isUnknown(withQuote({ [name]: nothing }), "quote-partial");
  }
});

test("a quote with unusable times or id is unknown", () => {
  for (const changes of [
    { quotedAt: -1 }, { quotedAt: QUOTED_AT + 0.5 }, { quotedAt: NaN }, { quotedAt: String(QUOTED_AT) },
    { quotedAt: BigInt(QUOTED_AT) }, { expiresAt: Infinity }, { expiresAt: QUOTED_AT }, { expiresAt: QUOTED_AT - 1 },
    // Milliseconds in place of seconds.
    { expiresAt: (QUOTED_AT + 25) * 1_000 }, { quotedAt: QUOTED_AT * 1_000, expiresAt: (QUOTED_AT + 25) * 1_000 },
    { quoteId: "" }, { quoteId: 7 }, { quoteId: "two words" }, { quoteId: "x".repeat(129) },
  ]) isUnknown(withQuote(changes), "quote-malformed");
});

test("a quote dated after the preview has no known age", () => {
  const atMs = QUOTED_AT * 1_000;
  assert.equal(withQuote({}, atMs).status, "quoted");
  isUnknown(withQuote({}, atMs - 1), "quote-dated-ahead", atMs - 1);
  // A clock in seconds where milliseconds are due.
  isUnknown(withQuote({}, QUOTED_AT), "quote-dated-ahead", QUOTED_AT);
});

test("a worst output above the expected one is refused", () => {
  isRefused(withQuote({ worstOutput: QUOTE.expectedOutput + 1n }), "invalid-output");
  isRefused(withQuote({ expectedOutput: 1n, worstOutput: U64_MAX }), "invalid-output");
  assert.equal(withQuote({ worstOutput: QUOTE.expectedOutput }).status, "quoted");
});

test("an output that is not a positive u64 is refused", () => {
  for (const bad of [0n, -1n, U64_MAX + 1n, 5, "5", NaN, true, {}]) {
    isRefused(withQuote({ worstOutput: bad }), "invalid-output");
    isRefused(withQuote({ expectedOutput: bad }), "invalid-output");
    isRefused(withQuote({ expectedOutput: bad, worstOutput: bad }), "invalid-output");
  }
});

test("a buy quote is refused, even an old or incomplete one", () => {
  isRefused(withQuote({ side: "buy" }), "not-sell");
  isRefused(withQuote({ side: "buy" }, NOW + 86_400_000), "not-sell");
  isRefused(withQuote({ side: "buy", worstOutput: null }), "not-sell");
  isRefused(withQuote({ side: "buy", inputMint: PAYMENT, outputMint: TOKEN }), "not-sell");
  for (const side of ["SELL", "", 0, {}]) isRefused(withQuote({ side }), "not-sell");
});

test("a buy request is refused, whatever its quote says", () => {
  for (const side of ["buy", "Sell", undefined, null]) {
    isRefused(withRequest({ side }), "not-sell");
    // Both agree with each other here, and it is still not a sell.
    isRefused(preview({ ...REQUEST, side }, { ...QUOTE, side }), "not-sell");
  }
});

test("a quote for another sell is refused", () => {
  for (const changes of [
    { requestId: "synthetic-sell-2" }, { inputMint: "U".repeat(43) }, { outputMint: "U".repeat(43) },
    { inputMint: PAYMENT, outputMint: TOKEN }, { inAmount: REQUEST.amount - 1n }, { inAmount: REQUEST.amount + 1n },
    { inAmount: Number(REQUEST.amount) }, { inAmount: String(REQUEST.amount) },
  ]) {
    isRefused(withQuote(changes), "quote-mismatch");
    // Its age does not matter, because it was never a quote for this sell.
    isRefused(withQuote(changes, NOW + 86_400_000), "quote-mismatch");
  }
});

test("only devnet is previewed", () => {
  for (const network of ["mainnet", "mainnet-beta", "testnet", "localnet", "Devnet", "", 0]) {
    isRefused(withRequest({ network }), "network-not-devnet");
    isRefused(withQuote({ network }), "network-not-devnet");
    isRefused(preview({ ...REQUEST, network }, { ...QUOTE, network }), "network-not-devnet");
  }
  isRefused(withRequest({ network: undefined }), "network-not-devnet");
});

test("the Bark fee is 0, and any other fee is refused", () => {
  for (const zero of [0, 0n]) {
    const shown = preview({ ...REQUEST, barkFeeBps: zero }, { ...QUOTE, barkFeeBps: zero });
    assert.equal(shown.status, "quoted");
    assert.equal(shown.barkFeeBps, 0);
  }
  for (const fee of [1, 1n, -1, 0.5, 10_000n, NaN, "0", false]) {
    isRefused(withRequest({ barkFeeBps: fee }), "bark-fee-not-zero");
    isRefused(withQuote({ barkFeeBps: fee }), "bark-fee-not-zero");
  }
  isRefused(withRequest({ barkFeeBps: undefined }), "bark-fee-not-zero");
});

test("a request with unusable parts is refused", () => {
  for (const request of [null, undefined, 7, "sell", [], () => REQUEST]) isRefused(preview(request, QUOTE), "invalid-request");
  for (const requestId of ["", " padded", "two words", "x".repeat(129), 7, null]) {
    isRefused(withRequest({ requestId }), "invalid-request");
  }
  for (const amount of [0n, -1n, U64_MAX + 1n, 5, "5", null]) isRefused(withRequest({ amount }), "invalid-amount");
  for (const atMs of [NaN, -1, NOW + 0.5, Infinity, BigInt(NOW), String(NOW), null, {}]) {
    isRefused(withRequest({}, atMs), "invalid-clock");
  }
  isRefused(paperMarketplaceSellPreview(SEED, REQUEST, QUOTE, undefined as never), "invalid-clock");
});

test("an extra field is refused in a request and makes a quote unreadable", () => {
  for (const extra of [{ platformFeeBps: 30 }, { wallet: "synthetic" }, { [Symbol("fee")]: 30 }]) {
    isRefused(withRequest(extra), "invalid-request");
    isUnknown(withQuote(extra), "quote-malformed");
  }
});

test("no accessor runs, and nothing inherited counts", () => {
  let calls = 0;
  const trap = <T extends object>(base: T, name: string, value: unknown): T =>
    Object.defineProperty({ ...base }, name, { enumerable: true, get() { calls++; return value; } });
  isRefused(preview(trap(REQUEST, "amount", REQUEST.amount), QUOTE), "invalid-request");
  isUnknown(preview(REQUEST, trap(QUOTE, "worstOutput", QUOTE.worstOutput)), "quote-malformed");
  assert.equal(calls, 0);
  isRefused(preview(Object.create(REQUEST), QUOTE), "invalid-request");
  isUnknown(preview(REQUEST, Object.create(QUOTE)), "quote-malformed");
  isUnknown(preview(REQUEST, Object.defineProperty({ ...QUOTE }, "expectedOutput", { enumerable: false })), "quote-malformed");
});

test("each field is read once, and a throwing proxy is unreadable", () => {
  const reads: string[] = [];
  const watched = <T extends object>(base: T, prefix: string): T => new Proxy({ ...base }, {
    get() { throw new Error("read as a property"); },
    getOwnPropertyDescriptor(target, name) {
      reads.push(prefix + String(name));
      return Reflect.getOwnPropertyDescriptor(target, name);
    },
  });
  const shown = preview(watched(REQUEST, "request."), watched(QUOTE, "quote."));
  assert.deepEqual(shown, preview(REQUEST, QUOTE));
  assert.equal(reads.length, Object.keys(REQUEST).length + Object.keys(QUOTE).length);
  assert.equal(new Set(reads).size, reads.length);

  for (const step of ["ownKeys", "getPrototypeOf", "getOwnPropertyDescriptor"] as const) {
    const broken = (base: object) => new Proxy({ ...base }, { [step]() { throw new Error("synthetic"); } });
    isRefused(preview(broken(REQUEST), QUOTE), "invalid-request");
    isUnknown(preview(REQUEST, broken(QUOTE)), "quote-malformed");
  }
});

test("a preview is not a fill, and the paper ledger does not take it", () => {
  const shown = preview(REQUEST, QUOTE);
  // @ts-expect-error A preview has no order, account or fill time.
  const asFill: PaperFill = shown;
  const ledger = new PaperLedger(SEED);
  const account = ledger.createAccount(ledgerFixture.creatorId, ledgerFixture.openedAtMs);
  ledger.registerOrder(orderFixture(account, "sell", { side: "sell" }));
  const before = ledger.snapshot(account.id);
  assert.throws(() => ledger.recordFill(asFill), PaperLedgerError);
  assert.deepEqual(ledger.snapshot(account.id), before);
  for (const name of ["id", "accountId", "orderId", "filledAtMs", "quoteUnits", "signature"]) assert.ok(!(name in shown));
});

test("the seed only selects the disclosure, and a bad seed throws", () => {
  for (const seed of [0, 7, 0xffff_ffff]) {
    assert.deepEqual(paperMarketplaceSellPreview(seed, REQUEST, QUOTE, NOW),
      { ...preview(REQUEST, QUOTE), disclosure: referenceDisclosure(seed) });
  }
  for (const seed of [-1, 0.5, NaN, 2 ** 32]) {
    assert.throws(() => paperMarketplaceSellPreview(seed, REQUEST, QUOTE, NOW), RangeError);
  }
});

/** The same sell as an unsigned ticket for the real review, in whole seconds and decimal text. */
function realReview(mints: readonly [string, string], quote: Fields, now: number) {
  const { quoteId, quotedAt, expiresAt, expectedOutput, worstOutput } = quote;
  return reviewMarketplaceSell({
    unsigned: true, network: "devnet", side: "sell", requestId: REQUEST.requestId,
    tokenMint: mints[0], quoteMint: mints[1], amount: String(REQUEST.amount), barkFeeBps: 0,
    quote: { state: "observed", quoteId, quotedAt, expiresAt, expectedOutput: String(expectedOutput), worstOutput: String(worstOutput) },
  }, now);
}

test("within the age limit it quotes exactly the sells that the real review shows", () => {
  const seen = { quoted: 0, held: 0, tooOld: 0 };
  for (const lifetime of [-1, 0, 1, 25, 30, 31, 90]) {
    for (const age of [-1, 0, 1, 24, 25, 29, 30, 31, 89, 90]) {
      for (const [expectedOutput, worstOutput] of [[10n, 9n], [10n, 10n], [10n, 11n], [0n, 0n], [U64_MAX, 1n], [U64_MAX + 1n, 1n]]) {
        const quote = { ...QUOTE, expectedOutput, worstOutput, expiresAt: QUOTED_AT + lifetime };
        const { ready } = realReview([TOKEN, PAYMENT], quote, QUOTED_AT + age);
        const shown = preview(REQUEST, quote, (QUOTED_AT + age) * 1_000);
        assert.equal(shown.status === "quoted", ready && age < 30, JSON.stringify({ lifetime, age, reason: "reason" in shown && shown.reason }));
        seen[shown.status === "quoted" ? "quoted" : ready ? "tooOld" : "held"]++;
      }
    }
  }
  assert.ok(seen.quoted > 0 && seen.held > 0 && seen.tooOld > 0);
});

test("it accepts the same mints as the real review", () => {
  const zeros = "1".repeat(31);
  const cases: [token: string, payment: string, usable: boolean][] = [
    [TOKEN, PAYMENT, true], [zeros + "3", PAYMENT, true], ["2".repeat(44), PAYMENT, true],
    [TOKEN, TOKEN, false], [zeros + "1", PAYMENT, false], [TOKEN, zeros + "1", false],
    [zeros + "33", PAYMENT, true], [zeros + "zz", PAYMENT, false], ["z".repeat(44), PAYMENT, false], ["T".repeat(42), PAYMENT, false],
    ["T".repeat(31), PAYMENT, false], ["T".repeat(45), PAYMENT, false],
    ["0" + "T".repeat(42), PAYMENT, false], [TOKEN + "\n", PAYMENT, false], ["", PAYMENT, false],
  ];
  for (const [tokenMint, quoteMint, usable] of cases) {
    const shown = preview({ ...REQUEST, tokenMint, quoteMint }, { ...QUOTE, inputMint: tokenMint, outputMint: quoteMint });
    assert.equal(realReview([tokenMint, quoteMint], QUOTE, QUOTED_AT + 5).ready, usable, tokenMint);
    if (usable) assert.equal(shown.status, "quoted", tokenMint);
    else isRefused(shown, "invalid-mint");
  }
});
