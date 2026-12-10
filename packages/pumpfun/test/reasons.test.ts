import assert from "node:assert/strict";
import { test } from "node:test";
import { decodePumpfunTransactionDetailed } from "../src/decode-transaction.js";
import { fromHex } from "@bark/solana";
import { TRADE_CAPTURE } from "./fixtures.js";
import { syntheticPumpTrace } from "./program-frame.synthetic.js";

test("every empty result names a reason", () => {
  const cases: Array<[string, Parameters<typeof decodePumpfunTransactionDetailed>[0], string]> = [
    ["reverted", { meta: { logMessages: ["Program data: AAAA"], err: { x: 1 } } }, "reverted"],
    ["no logs", { meta: { logMessages: [], err: null } }, "no-logs"],
    ["no program data", { meta: { logMessages: ["Program log: hello"], err: null } }, "no-program-data"],
    ["short payload", { meta: { logMessages: syntheticPumpTrace.frame("Program data: AAAA"), err: null } }, "unreadable"],
    ["unframed observation", { meta: { logMessages: ["Program data: AAAA"], err: null } }, "unattributed"],
    [
      "unknown event",
      { meta: { logMessages: syntheticPumpTrace.frame("Program data: " + Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]).toString("base64")), err: null } },
      "no-trade-event",
    ],
  ];
  for (const [name, transaction, expected] of cases) {
    const result = decodePumpfunTransactionDetailed(transaction);
    assert.equal(result.trades.length, 0, name);
    assert.equal(result.reason, expected, name);
  }
});

test("a batch that produced a trade reports none, which is not an error", () => {
  const encoded = Buffer.from(fromHex(TRADE_CAPTURE.tradeEventHex)).toString("base64");
  const result = decodePumpfunTransactionDetailed({ meta: { logMessages: syntheticPumpTrace.frame("Program data: " + encoded), err: null } });
  assert.equal(result.trades.length, 1);
  assert.equal(result.reason, "none", "reason is only set when something went wrong");
});

test("AUD-072: absent and null metadata are unavailable, not a successful decode", () => {
  for (const input of [{}, { meta: null }]) {
    const result = decodePumpfunTransactionDetailed(input);
    assert.equal(result.trades.length, 0);
    assert.equal(result.reason, "missing-metadata");
  }
});
