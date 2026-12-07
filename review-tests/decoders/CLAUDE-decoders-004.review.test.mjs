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

  const registry = new Map([[marker.pool, marker.mint]]);
  const { trades } = decodePumpswapTransaction(frame(sell), { mintForPool: (p) => registry.get(p) });
  if (trades.length === 0) return; // refusing an unoriented pool is also acceptable
  const [trade] = trades;
  assert.equal(trade.mint, token);
  assert.equal(trade.baseSize, tokenOut,
    "baseSize " + trade.baseSize + " is the SOL amount, not the token amount; side=" + trade.side + " price=" + trade.price);
  assert.equal(trade.side, "buy");
});
