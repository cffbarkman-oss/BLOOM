// CLAUDE-decoders-003: quoteBuyForBase leaves the LP fee out of the required quote.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fromHex } from "../../packages/solana/dist/src/index.js";
import { decodeBuyEvent, quoteBuy, quoteBuyForBase } from "../../packages/pumpswap/dist/src/index.js";
import { AMM_BUY_CAPTURE } from "../../packages/pumpswap/dist/test/fixtures.js";

const event = decodeBuyEvent(fromHex(AMM_BUY_CAPTURE.buyEventHex));
const reserves = {
  base: event.poolBaseTokenReserves,
  quote: event.poolQuoteTokenReserves,
  virtualQuote: event.virtualQuoteReserves,
};
const fees = {
  lpFeeBps: event.lpFeeBasisPoints,
  protocolFeeBps: event.protocolFeeBasisPoints,
  coinCreatorFeeBps: event.coinCreatorFeeBasisPoints,
};

test("the quoted cost of an exact base amount actually buys that amount", () => {
  const cost = quoteBuyForBase(reserves, event.baseAmountOut, fees);
  const got = quoteBuy(reserves, cost, fees).baseOut;
  assert.ok(got >= event.baseAmountOut,
    "cost " + cost + " buys " + got + " < requested " + event.baseAmountOut +
    " (chain charged " + event.quoteAmountIn + ")");
});
