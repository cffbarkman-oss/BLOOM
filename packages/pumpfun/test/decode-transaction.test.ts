import assert from "node:assert/strict";
import { test } from "node:test";
import { fromHex } from "@bark/solana";
import { decodePumpfunTransaction, decodePumpfunTransactionDetailed } from "../src/decode-transaction.js";
import { TRADE_CAPTURE } from "./fixtures.js";

/** The real mainnet sell captured on 2026-11-08, as RPC returned it. */
const CAPTURED_LOGS = [
  "Program log: Instruction: PumpBondingCurveSell",
  "Program log: Pump Bonding Curve Sell: amount=30428421475159, min_sol_output=1120055587, fee_bps=100",
  "Program data: vdt/007mYe6kxWaOK9KCXiiAE+rXzByi7LsWPGH1xYCOq2XRkj9QL8XS9lwAAAAAV8tAq6wbAAAA8wp+CxjzShKAKoHZtiVr",
  "Program log: SOL fee: 15401836 lamports, SOL to user: 1524781851 lamports",
];

test("the captured mainnet log line is truncated, and that is reported, not thrown", () => {
  // the evidence file's Program data line is 108 base64 chars - 81 bytes - where a trade
  // event needs more than 150. The RPC truncated it, so the decoder must count and move on
  const result = decodePumpfunTransactionDetailed({ meta: { logMessages: CAPTURED_LOGS, err: null } });
  assert.deepEqual(result.trades, []);
  assert.equal(result.unreadable, 1);
  assert.equal(result.reverted, false);

  assert.deepEqual(decodePumpfunTransaction({ meta: { logMessages: CAPTURED_LOGS, err: null } }), []);
});

test("a fixture event encoded into a log line decodes the same way", () => {
  const payload = fromHex(TRADE_CAPTURE.tradeEventHex);
  const encoded = Buffer.from(payload).toString("base64");
  const trades = decodePumpfunTransaction({
    meta: { logMessages: ["Program data: " + encoded], err: null },
  });
  assert.equal(trades.length, 1);
  assert.ok(["buy", "sell"].includes(trades[0]!.side));
});

test("a reverted transaction yields nothing, even though it has logs", () => {
  const result = decodePumpfunTransactionDetailed({
    meta: { logMessages: CAPTURED_LOGS, err: { InstructionError: [2, "slippage"] } },
  });
  assert.deepEqual(result.trades, []);
  assert.equal(result.reverted, true, "the caller can tell a revert from an empty batch");
});

test("missing meta or logs is empty, not an error", () => {
  assert.deepEqual(decodePumpfunTransaction({}), []);
  assert.deepEqual(decodePumpfunTransaction({ meta: null }), []);
  assert.deepEqual(decodePumpfunTransaction({ meta: { err: null } }), []);
  assert.deepEqual(decodePumpfunTransaction({ meta: { logMessages: null, err: null } }), []);
});

test("malformed, short and unrecognised payloads are skipped", () => {
  const trades = decodePumpfunTransaction({
    meta: {
      logMessages: [
        "Program data: ",
        "Program data: !!!not-base64!!!",
        "Program data: " + Buffer.from([1, 2, 3]).toString("base64"),
        "Program log: unrelated",
      ],
      err: null,
    },
  });
  assert.deepEqual(trades, []);
});

test("a truncated line does not discard a complete one in the same transaction", () => {
  const encoded = Buffer.from(fromHex(TRADE_CAPTURE.tradeEventHex)).toString("base64");
  const result = decodePumpfunTransactionDetailed({
    meta: { logMessages: ["Program data: " + encoded, CAPTURED_LOGS[2]!, "Program data: " + encoded], err: null },
  });
  assert.equal(result.trades.length, 2);
  assert.equal(result.unreadable, 1);
});

test("several trade events in one transaction all decode, in log order", () => {
  const encoded = Buffer.from(fromHex(TRADE_CAPTURE.tradeEventHex)).toString("base64");
  const trades = decodePumpfunTransaction({
    meta: { logMessages: ["Program data: " + encoded, "Program data: " + encoded], err: null },
  });
  assert.equal(trades.length, 2);
});
