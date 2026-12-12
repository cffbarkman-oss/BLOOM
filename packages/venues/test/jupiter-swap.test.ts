import assert from "node:assert/strict";
import { test } from "node:test";
import { JupiterSwapVenue, describeRoute, parseQuote } from "../src/jupiter-swap.js";
import { VenueUnavailableError } from "../src/types.js";

const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const USDT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

// Trimmed from a live lite-api.jup.ag response on 2026-11-08.
const LIVE_QUOTE = {
  inputMint: SOL,
  inAmount: "1000000000",
  outputMint: BONK,
  outAmount: "3211380000000",
  otherAmountThreshold: "3195323100000",
  swapMode: "ExactIn",
  slippageBps: 50,
  priceImpactPct: "0",
  swapUsdValue: "152.31",
  routePlan: [
    {
      swapInfo: {
        ammKey: "7yD7gfXv49SFxhx9uTc11dEd7Nj98rGWeYMdZJgheZbG",
        label: "Kipseli",
        inputMint: SOL,
        outputMint: USDC,
        inAmount: "1000000000",
        outAmount: "89605265",
        updateContextSlot: "466974104",
      },
      percent: 100,
    },
    {
      swapInfo: {
        ammKey: "FfEJYz4hLLFe4KyNyKYCjvfhMfbtpLH3CXpcPe8nhmfy",
        label: "JupLend AMM",
        inputMint: USDC,
        outputMint: USDT,
        inAmount: "89605265",
        outAmount: "89708538",
        updateContextSlot: "466974090",
      },
      percent: 100,
    },
    {
      swapInfo: {
        ammKey: "FcG27LiEyrtnUDg4FyXytcyFy2GwpDzN6AGcn16x9L84",
        label: "Scorch",
        inputMint: USDT,
        outputMint: BONK,
        inAmount: "89708538",
        outAmount: "3211380000000",
        updateContextSlot: "466974104",
      },
      percent: 100,
    },
  ],
  contextSlot: 466974104,
  timeTaken: 0.006,
};

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

test("parses a multi-hop quote into typed steps", () => {
  const quote = parseQuote(LIVE_QUOTE);
  assert.equal(quote.outAmount, 3_211_380_000_000n);
  assert.equal(quote.routePlan.length, 3);
  assert.equal(quote.routePlan[1]?.label, "JupLend AMM");
  assert.equal(quote.routePlan[2]?.outputMint, BONK);
  assert.equal(quote.priceImpactPct, 0);
  assert.equal(quote.slippageBps, 50);
  // CLAUDE-decoders-012 (v1): a well-formed response keeps every reported value.
  const { routePlan, ...reported } = quote;
  assert.deepEqual(reported, {
    inputMint: SOL, outputMint: BONK, inAmount: 1_000_000_000n, outAmount: 3_211_380_000_000n,
    otherAmountThreshold: 3_195_323_100_000n, swapMode: "ExactIn", slippageBps: 50, priceImpactPct: 0,
    swapUsdValue: 152.31, contextSlot: 466974104, timeTaken: 0.006,
  });
  assert.deepEqual(routePlan[0], {
    ammKey: "7yD7gfXv49SFxhx9uTc11dEd7Nj98rGWeYMdZJgheZbG", label: "Kipseli", inputMint: SOL, outputMint: USDC,
    inAmount: 1_000_000_000n, outAmount: 89_605_265n, percent: 100, updateContextSlot: 466974104,
  });
});

test("describes the route for display", () => {
  const text = describeRoute(parseQuote(LIVE_QUOTE));
  assert.match(text, /So1111111.* -> EPjFWdd5.* -> Es9vMFrz.* -> DezXAZ8z/);
  assert.match(text, /Kipseli, JupLend AMM, Scorch/);
});

test("sends the expected request parameters", async (t) => {
  let url = "";
  const venue = new JupiterSwapVenue({
    fetch: async (input) => {
      url = input;
      return jsonResponse({ ...LIVE_QUOTE, slippageBps: 100 });
    },
  });
  await venue.quoteSolFor(BONK, 1_000_000_000n, 100);
  assert.match(url, /inputMint=So11111111111111111111111111111111111111112/);
  assert.match(url, /outputMint=DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263/);
  assert.match(url, /amount=1000000000/);
  assert.match(url, /slippageBps=100/);

  // CLAUDE-decoders-012 (v1): the quote must describe the trade that was asked for.
  const request = { inputMint: SOL, outputMint: BONK, amount: 1_000_000_000n };
  const answer = (body: unknown) => new JupiterSwapVenue({ fetch: async () => jsonResponse(body) });

  await t.test("a matching response is returned as parsed", async () => {
    assert.deepEqual(await answer(LIVE_QUOTE).quote(request), parseQuote(LIVE_QUOTE));
    assert.deepEqual(await answer(LIVE_QUOTE).quote({ ...request, slippageBps: 50, swapMode: "ExactIn" }), parseQuote(LIVE_QUOTE));
  });

  await t.test("a response for a different trade is refused", async () => {
    for (const [field, body] of [
      ["inputMint", { ...LIVE_QUOTE, inputMint: USDC }],
      ["outputMint", { ...LIVE_QUOTE, outputMint: USDT }],
      ["amount", { ...LIVE_QUOTE, inAmount: "999999999" }],
      ["swapMode", { ...LIVE_QUOTE, swapMode: "ExactOut" }],
      ["slippageBps", { ...LIVE_QUOTE, slippageBps: 500 }],
    ] as const) {
      await assert.rejects(answer(body).quote(request), (error: unknown) => {
        assert.ok(error instanceof VenueUnavailableError, field);
        assert.equal(error.venue, "jupiter-swap");
        assert.equal(error.message, "quote: response " + field + " does not match the request");
        return true;
      });
    }
    // The default slippage the adapter sends (50) is bound as well as an explicit one.
    await assert.rejects(answer(LIVE_QUOTE).quote({ ...request, slippageBps: 100 }), VenueUnavailableError);
    await assert.rejects(answer(LIVE_QUOTE).quote({ ...request, swapMode: "ExactOut" }), VenueUnavailableError);
  });

  await t.test("an exact-out request binds its amount to the output", async () => {
    const exactOut = { ...LIVE_QUOTE, swapMode: "ExactOut" };
    const bound = await answer(exactOut).quote({ ...request, amount: 3_211_380_000_000n, swapMode: "ExactOut" });
    assert.equal(bound.outAmount, 3_211_380_000_000n);
    await assert.rejects(answer(exactOut).quote({ ...request, swapMode: "ExactOut" }), /amount does not match/);
  });

  await t.test("fields the response omits stay unavailable and are not copied from the request", async () => {
    const bare = await answer({ inAmount: "1000000000", outAmount: "75000000" }).quote({ ...request, slippageBps: 100 });
    const { routePlan, ...reported } = bare;
    assert.deepEqual(routePlan, []);
    assert.deepEqual(reported, {
      inputMint: null, outputMint: null, inAmount: 1_000_000_000n, outAmount: 75_000_000n,
      otherAmountThreshold: null, swapMode: null, slippageBps: null, priceImpactPct: null,
      swapUsdValue: null, contextSlot: null, timeTaken: null,
    });
    await assert.rejects(answer({ inAmount: "1", outAmount: "75000000" }).quote(request), /amount does not match/);
  });

  await t.test("slippage outside 0..10,000 bps is refused before the request is built (N7)", async () => {
    const request = { inputMint: SOL, outputMint: BONK, amount: 1_000_000_000n };
    const sent: string[] = [];
    const venue = (slippageBps: number) => new JupiterSwapVenue({
      fetch: async (input) => {
        sent.push(input);
        return jsonResponse({ ...LIVE_QUOTE, slippageBps });
      },
    });

    // The bound is inclusive: 10,000 and 0 go out as asked, and the default stays 50.
    assert.equal((await venue(10_000).quote({ ...request, slippageBps: 10_000 })).slippageBps, 10_000);
    assert.match(sent.at(-1) ?? "", /slippageBps=10000(&|$)/);
    assert.equal((await venue(0).quote({ ...request, slippageBps: 0 })).slippageBps, 0);
    assert.match(sent.at(-1) ?? "", /slippageBps=0(&|$)/);
    assert.equal((await venue(50).quote(request)).slippageBps, 50);
    assert.match(sent.at(-1) ?? "", /slippageBps=50(&|$)/);
    assert.equal((await venue(10_000).quoteSolFor(BONK, 1_000_000_000n, 10_000)).slippageBps, 10_000);
    assert.equal(sent.length, 4);

    for (const slippageBps of [10_001, 1.5, -1, Number.NaN, Number.POSITIVE_INFINITY, "100" as unknown as number]) {
      await assert.rejects(venue(50).quote({ ...request, slippageBps }), (error: unknown) => {
        assert.ok(error instanceof VenueUnavailableError, String(slippageBps));
        assert.equal(error.venue, "jupiter-swap");
        assert.equal(error.message, "quote: slippageBps must be an integer within 0..10000 bps");
        return true;
      });
      await assert.rejects(venue(50).quoteSolFor(BONK, 1_000_000_000n, slippageBps), VenueUnavailableError);
    }
    // Nothing was sent for any refused value.
    assert.equal(sent.length, 4);
  });
});

test("handles an empty route without throwing", () => {
  const quote = parseQuote({ inputMint: SOL, outputMint: BONK, inAmount: "1", outAmount: "0" });
  assert.equal(quote.routePlan.length, 0);
  assert.equal(describeRoute(quote), "no route");
  // CLAUDE-decoders-012 (v1): an observed zero stays zero; a missing value is null, never 0n, "" or ExactIn.
  assert.equal(quote.outAmount, 0n);
  assert.equal(quote.otherAmountThreshold, null);
  assert.equal(quote.swapMode, null);
  assert.equal(quote.slippageBps, null);
  assert.equal(quote.priceImpactPct, null);
  assert.equal(parseQuote({ ...LIVE_QUOTE, otherAmountThreshold: "0", priceImpactPct: "0", slippageBps: 0 }).otherAmountThreshold, 0n);
  assert.equal(Reflect.apply(parseQuote, undefined, [{ ...LIVE_QUOTE, swapUsdValue: null }]).swapUsdValue, null);
  // The two amounts are required, and malformed values are refused instead of read as zero.
  const hop = LIVE_QUOTE.routePlan[0];
  for (const malformed of [
    undefined, null, [], "text",
    {}, { inAmount: "1" }, { outAmount: "1" },
    { inAmount: "", outAmount: "1" }, { inAmount: "1", outAmount: "" }, { inAmount: "-1", outAmount: "1" },
    { inAmount: "1.5", outAmount: "1" }, { inAmount: "0x10", outAmount: "1" }, { inAmount: 1, outAmount: "1" },
    { ...LIVE_QUOTE, otherAmountThreshold: "" }, { ...LIVE_QUOTE, otherAmountThreshold: "-1" },
    { ...LIVE_QUOTE, inputMint: "" }, { ...LIVE_QUOTE, outputMint: 5 }, { ...LIVE_QUOTE, swapMode: "" },
    { ...LIVE_QUOTE, slippageBps: -1 }, { ...LIVE_QUOTE, slippageBps: 0.5 }, { ...LIVE_QUOTE, slippageBps: "x" },
    { ...LIVE_QUOTE, priceImpactPct: "" }, { ...LIVE_QUOTE, priceImpactPct: "NaN" }, { ...LIVE_QUOTE, swapUsdValue: "" },
    { ...LIVE_QUOTE, routePlan: {} }, { ...LIVE_QUOTE, routePlan: [null] }, { ...LIVE_QUOTE, routePlan: [{ percent: 100 }] },
    { ...LIVE_QUOTE, routePlan: [{ ...hop, swapInfo: { ...hop.swapInfo, inAmount: undefined } }] },
    { ...LIVE_QUOTE, routePlan: [{ ...hop, swapInfo: { ...hop.swapInfo, outAmount: "" } }] },
    { ...LIVE_QUOTE, routePlan: [{ ...hop, swapInfo: { ...hop.swapInfo, inputMint: undefined } }] },
    { ...LIVE_QUOTE, routePlan: [{ ...hop, swapInfo: { ...hop.swapInfo, ammKey: "" } }] },
  ]) {
    assert.throws(() => Reflect.apply(parseQuote, undefined, [malformed]), VenueUnavailableError, JSON.stringify(malformed));
  }
});
