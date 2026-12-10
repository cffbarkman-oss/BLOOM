// CLAUDE-decoders-004: PumpSwap pools with wrapped SOL on the base side are indexed inverted.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fromHex } from "../../packages/solana/dist/src/index.js";
import {
  PUMPSWAP_PROGRAM_ID, decodeCreatePoolEvent, decodePumpswapMarkers, decodePumpswapTransaction,
} from "../../packages/pumpswap/dist/src/index.js";
import { AMM_CAPTURE, AMM_CREATE_POOL_CAPTURE } from "../../packages/pumpswap/dist/test/fixtures.js";

const frame = (bytes) => {
  const id = PUMPSWAP_PROGRAM_ID.toBase58();
  return { meta: { err: null, logMessages: [
    "Program " + id + " invoke [1]",
    "Program data: " + Buffer.from(bytes).toString("base64"),
    "Program " + id + " success",
  ] } };
};

test("a swap on a SOL-base pool is expressed in the token's units and side", () => {
  const createBytes = fromHex(AMM_CREATE_POOL_CAPTURE.createPoolEventHex);
  const created = decodeCreatePoolEvent(createBytes);
  assert.equal(created.baseMint.toBase58(), "So11111111111111111111111111111111111111112");
  const [marker] = decodePumpswapMarkers(frame(createBytes)).markers;
  const token = created.quoteMint.toBase58();
  assert.equal(marker.mint, token);

  // Synthetic swap on that pool: the captured SellEvent re-pointed at it.
  // "Sell" means base (here SOL) goes in and quote (here the token) comes out.
  const sell = Buffer.from(fromHex(AMM_CAPTURE.sellEventHex));
  const solIn = 1_000_000_000n;
  const tokenOut = 4_000_000_000_000n;
  sell.writeBigUInt64LE(solIn, 16);      // base_amount_in
  sell.writeBigUInt64LE(tokenOut, 64);   // quote_amount_out
  Buffer.from(created.pool.toBytes()).copy(sell, 120); // pool

  // The marker carries both pool mints in the pool's own order, which is what the decoder needs.
  assert.equal(marker.baseMint, "So11111111111111111111111111111111111111112");
  assert.equal(marker.quoteMint, token);
  const registry = new Map([[marker.pool, marker]]);
  const { trades } = decodePumpswapTransaction(frame(sell), { mintsForPool: (p) => registry.get(p) });
  assert.equal(trades.length, 1);
  const [trade] = trades;
  assert.equal(trade.mint, token);
  assert.equal(trade.quoteMint, "So11111111111111111111111111111111111111112");
  assert.equal(trade.baseSize, tokenOut,
    "baseSize " + trade.baseSize + " is the SOL amount, not the token amount; side=" + trade.side + " price=" + trade.price);
  assert.equal(trade.quoteSize, solIn);
  assert.equal(trade.price, Number(solIn) / Number(tokenOut));
  assert.equal(trade.side, "buy");

  // The registry this test used at 74c3c9a5, pool -> token mint only, cannot orient a pool.
  // It now yields no trade instead of an inverted one.
  const mintOnly = new Map([[marker.pool, marker.mint]]);
  const refused = decodePumpswapTransaction(frame(sell), { mintsForPool: (p) => mintOnly.get(p) });
  assert.equal(refused.trades.length, 0);
  assert.equal(refused.unorientedPools, 1);
  assert.throws(() => decodePumpswapTransaction(frame(sell), { mintForPool: (p) => mintOnly.get(p) }), TypeError);
});
