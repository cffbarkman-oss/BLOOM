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

const WSOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

const curveEvents = () => indexTransactions(
  [tx("curve", 1, PUMP_PROGRAM_ID.toBase58(), TRADE_CAPTURE.tradeEventHex)],
  { source: "pumpfun", decode: decodePumpfunTransaction });

// Synthetic pairing: the captured AMM sell is mapped to a pool of `mint` against `quoteMint`.
const ammEvents = (signature, slot, mint, quoteMint) => indexTransactions(
  [tx(signature, slot, PUMPSWAP_PROGRAM_ID.toBase58(), AMM_CAPTURE.sellEventHex)],
  { source: "pumpswap", decode: (t) => decodePumpswapTransaction(t, {
    mintsForPool: () => ({ baseMint: mint, quoteMint }) }).trades });

test("real decoders produce one candle series across graduation", () => {
  const curve = curveEvents();
  assert.equal(curve.events.length, 1);
  const mint = curve.events[0].mint;
  assert.equal(curve.events[0].payload.quoteMint, WSOL);
  const amm = ammEvents("amm", 2, mint, WSOL);
  assert.equal(amm.events.length, 1);
  assert.equal(amm.events[0].payload.quoteMint, WSOL);
  let candles;
  assert.doesNotThrow(() => { candles = buildCandles(tradesFromEvents([...curve.events, ...amm.events]), "1m"); });
  assert.ok(candles.length >= 1);
});

test("AMM trades in different quote assets are not merged into one candle series", () => {
  // The reverse hazard at 74c3c9a5: both pools said `undefined` and were combined silently.
  const mint = curveEvents().events[0].mint;
  const sol = ammEvents("amm-sol", 2, mint, WSOL);
  const usdc = ammEvents("amm-usdc", 3, mint, USDC);
  assert.equal(usdc.events[0].payload.quoteMint, USDC);
  assert.throws(
    () => buildCandles(tradesFromEvents([...sol.events, ...usdc.events]), "1m"),
    /cannot combine different quote mints/);
});
