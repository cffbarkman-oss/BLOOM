import assert from "node:assert/strict";
import { test } from "node:test";
import { concatBytes, fromHex } from "@bark/solana";
import { decodePumpswapTransaction, type DecodePumpswapOptions } from "../src/decode-transaction.js";
import { decodeSellEvent } from "../src/events.js";
import { AMM_CAPTURE } from "./fixtures.js";
import { syntheticAmmTrace } from "./program-frame.synthetic.js";

// fold-11b: direction comes from the event discriminator (`side`), not from the layout evidence.
// A sell event with undecoded suffix bytes has layout "extended-unknown"; reading direction from
// `layout === "sell"` would take it for a buy. Synthetic: the captured sell plus an arbitrary
// tail, paired with a synthetic pool registry (the capture carries a pool, not its mints).
const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const WSOL = "So11111111111111111111111111111111111111112";
const tail = Uint8Array.of(0xde, 0xad, 0x00, 0xbe, 0xef);
const extendedSell = concatBytes(fromHex(AMM_CAPTURE.sellEventHex), tail);
const event = decodeSellEvent(extendedSell);

function decodeExtendedSell(options: DecodePumpswapOptions) {
  const log = "Program data: " + Buffer.from(extendedSell).toString("base64");
  return decodePumpswapTransaction({ meta: { err: null, logMessages: syntheticAmmTrace.frame(log) } }, options);
}

test("the synthetic extended sell event keeps its sell side", () => {
  assert.equal(event.layout, "extended-unknown");
  assert.equal(event.side, "sell");
  assert.equal(event.unknownTail?.length, tail.length);
  assert.ok(event.baseAmountIn > 0n && event.quoteAmountOut > 0n);
});

test("an extended-unknown sell on a token-base pool is a token sell priced in SOL", () => {
  const result = decodeExtendedSell({ mintsForPool: () => ({ baseMint: MINT, quoteMint: WSOL }) });
  assert.equal(result.trades.length, 1);
  assert.equal(result.unpriceable, 0);
  const trade = result.trades[0]!;
  assert.equal(trade.mint, MINT);
  assert.equal(trade.quoteMint, WSOL);
  assert.equal(trade.side, "sell");
  assert.equal(trade.baseSize, event.baseAmountIn, "token size is the pool-base amount in");
  assert.equal(trade.quoteSize, event.quoteAmountOut, "money size is the pool-quote amount out");
  assert.equal(trade.price, Number(event.quoteAmountOut) / Number(event.baseAmountIn));
  assert.equal(trade.layout, "extended-unknown");
  assert.equal(trade.unknownTail?.length, tail.length);
});

test("an extended-unknown sell on a SOL-base pool is a token buy priced in SOL", () => {
  const result = decodeExtendedSell({ mintsForPool: () => ({ baseMint: WSOL, quoteMint: MINT }) });
  assert.equal(result.trades.length, 1);
  assert.equal(result.unpriceable, 0);
  const trade = result.trades[0]!;
  assert.equal(trade.mint, MINT);
  assert.equal(trade.quoteMint, WSOL);
  assert.equal(trade.side, "buy", "pool-base (SOL) in and pool-quote (token) out is a token buy");
  assert.equal(trade.baseSize, event.quoteAmountOut, "token size is the pool-quote amount out");
  assert.equal(trade.quoteSize, event.baseAmountIn, "money size is the pool-base amount in");
  assert.equal(trade.price, Number(event.baseAmountIn) / Number(event.quoteAmountOut));
  assert.equal(trade.layout, "extended-unknown");
  assert.equal(trade.unknownTail?.length, tail.length);
});
