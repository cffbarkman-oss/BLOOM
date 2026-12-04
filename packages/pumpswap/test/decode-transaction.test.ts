import assert from "node:assert/strict";
import { test } from "node:test";
import { fromHex } from "@bark/solana";
import { decodePumpswapTransaction } from "../src/decode-transaction.js";
import { AMM_BUY_CAPTURE, AMM_CAPTURE } from "./fixtures.js";
import { syntheticAmmTrace } from "./program-frame.synthetic.js";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
// the buy capture is a different pool, so a resolver that answers for every pool is what a
// registry-backed caller would supply; the unknown-pool test overrides it
const options = {
  mintForPool: (_pool: string) => MINT,
};

function logFor(hex: string): string {
  return "Program data: " + Buffer.from(fromHex(hex)).toString("base64");
}

test("a captured PumpSwap sell decodes with its pool resolved to a mint", () => {
  const result = decodePumpswapTransaction({ meta: { logMessages: syntheticAmmTrace.frame(logFor(AMM_CAPTURE.sellEventHex)), err: null } }, options);
  assert.equal(result.trades.length, 1);
  const trade = result.trades[0]!;
  assert.equal(trade.side, "sell");
  assert.equal(trade.mint, MINT);
  assert.ok(trade.baseSize > 0n);
  assert.ok(trade.quoteSize > 0n);
  assert.ok(trade.price > 0);
  assert.match(trade.trader, /^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
});

test("a captured PumpSwap buy decodes as a buy", () => {
  const result = decodePumpswapTransaction({ meta: { logMessages: syntheticAmmTrace.frame(logFor(AMM_BUY_CAPTURE.buyEventHex)), err: null } }, options);
  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0]!.side, "buy");
});

test("an unknown pool is counted, never guessed into a trade", () => {
  const result = decodePumpswapTransaction(
    { meta: { logMessages: syntheticAmmTrace.frame(logFor(AMM_CAPTURE.sellEventHex)), err: null } },
    { mintForPool: () => undefined },
  );
  assert.equal(result.trades.length, 0);
  assert.equal(result.unknownPools, 1);
});

test("a reverted transaction reports the revert and yields nothing", () => {
  const result = decodePumpswapTransaction(
    { meta: { logMessages: syntheticAmmTrace.frame(logFor(AMM_CAPTURE.sellEventHex)), err: { x: 1 } } },
    options,
  );
  assert.deepEqual(result.trades, []);
  assert.equal(result.reverted, true);
});

test("a truncated payload is counted, not thrown", () => {
  const truncated = logFor(AMM_CAPTURE.sellEventHex).slice(0, 120);
  const result = decodePumpswapTransaction({ meta: { logMessages: syntheticAmmTrace.frame(truncated), err: null } }, options);
  assert.equal(result.trades.length, 0);
  assert.ok(result.unreadable >= 1);
});

test("the wire format is reported for parity with the pump.fun decoder", () => {
  const v1 = new Uint8Array(1 + 64 + 4);
  v1[0] = 1;
  v1[65] = 0x81;
  const result = decodePumpswapTransaction(
    { meta: { logMessages: syntheticAmmTrace.frame(logFor(AMM_CAPTURE.sellEventHex)), err: null }, transactionBase64: Buffer.from(v1).toString("base64") },
    options,
  );
  assert.equal(result.versionChecked, true);
  assert.equal(result.version, 1);
  // the event still decodes: what v1 changes is account resolution, not the event payload
  assert.equal(result.trades.length, 1);

  const noBytes = decodePumpswapTransaction({ meta: { logMessages: [], err: null } }, options);
  assert.equal(noBytes.versionChecked, false);
  assert.equal(noBytes.version, null);
});

test("missing meta or logs is empty", () => {
  assert.deepEqual(decodePumpswapTransaction({}, options).trades, []);
  assert.deepEqual(decodePumpswapTransaction({ meta: null }, options).trades, []);
  assert.deepEqual(decodePumpswapTransaction({ meta: { err: null } }, options).trades, []);
});

test("AUD-068: an unframed data fragment is reported as unattributed", () => {
  const result = decodePumpswapTransaction({ meta: { logMessages: ["Program data: AAAA"], err: null } }, options);
  assert.deepEqual(result.trades, []);
  assert.equal(result.unattributed, 1);
  assert.equal(result.unreadable, 0);
});
