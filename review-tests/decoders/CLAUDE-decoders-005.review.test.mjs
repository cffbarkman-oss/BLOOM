// CLAUDE-decoders-005: PumpSwap trades carry no quote identity, so the curve -> AMM series throws.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fromHex } from "../../packages/solana/dist/src/index.js";
import { PUMP_PROGRAM_ID, decodePumpfunTransaction } from "../../packages/pumpfun/dist/src/index.js";
import { PUMPSWAP_PROGRAM_ID, decodePumpswapTransaction } from "../../packages/pumpswap/dist/src/index.js";
import { indexTransactions } from "../../packages/indexer/dist/src/index.js";
import { tradesFromEvents } from "../../packages/stream/dist/src/index.js";
import { buildCandles } from "../../packages/chart/dist/src/index.js";
import { TRADE_CAPTURE } from "../../packages/pumpfun/dist/test/fixtures.js";
import { AMM_CAPTURE } from "../../packages/pumpswap/dist/test/fixtures.js";

const tx = (signature, slot, program, hex) => ({
  signature, slot, blockTime: 1_794_000_000 + slot,
  transaction: { message: { accountKeys: [] } },
  meta: { err: null, logMessages: [
    "Program " + program + " invoke [1]",
    "Program data: " + Buffer.from(fromHex(hex)).toString("base64"),
    "Program " + program + " success",
  ] },
});

test("real decoders produce one candle series across graduation", () => {
  const curve = indexTransactions(
    [tx("curve", 1, PUMP_PROGRAM_ID.toBase58(), TRADE_CAPTURE.tradeEventHex)],
    { source: "pumpfun", decode: decodePumpfunTransaction });
  assert.equal(curve.events.length, 1);
  const mint = curve.events[0].mint;
  // Synthetic pairing: the captured AMM sell is mapped to the same mint.
  const amm = indexTransactions(
    [tx("amm", 2, PUMPSWAP_PROGRAM_ID.toBase58(), AMM_CAPTURE.sellEventHex)],
    { source: "pumpswap", decode: (t) => decodePumpswapTransaction(t, { mintForPool: () => mint }).trades });
  assert.equal(amm.events.length, 1);
  assert.doesNotThrow(() => buildCandles(tradesFromEvents([...curve.events, ...amm.events]), "1m"));
});
