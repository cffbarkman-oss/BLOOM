import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PublicKey, concatBytes, fromHex } from "@bark/solana";
import { AccountDecodeError, decodeBondingCurve, decodeGlobalConfig } from "../src/accounts.js";
import { EventDecodeError, decodeCompleteEvent, decodeCreateEvent, decodePumpEvent, decodeTradeEvent } from "../src/events.js";
import { decodePumpfunTransactionDetailed } from "../src/decode-transaction.js";
import { DISCRIMINATORS } from "../src/programs.js";
import { TRADE_CAPTURE, LAUNCH_CAPTURE } from "./fixtures.js";
import { DRIFT_FIXTURES } from "./fixtures/decoder-drift.synthetic.js";
import { syntheticPumpTrace } from "./program-frame.synthetic.js";

// A complete, ordinary synthetic completion event, not a historical capture.
const completion = {
  synthetic: true,
  bytes: concatBytes(fromHex(DISCRIMINATORS.completeEvent),
    new Uint8Array(32).fill(1), new Uint8Array(32).fill(2), new Uint8Array(32).fill(3),
    new Uint8Array(8), new Uint8Array(32)),
} as const;
const address = new PublicKey(DRIFT_FIXTURES.address);

describe("synthetic pump.fun decoder contracts", () => {
  it("decodes complete recorded and synthetic layouts consistently across byte views", () => {
    assert.equal(DRIFT_FIXTURES.synthetic, true);
    assert.equal(completion.synthetic, true);
    const cases: { bytes: Uint8Array; decode: (data: Uint8Array) => unknown }[] = [
      { bytes: fromHex(TRADE_CAPTURE.bondingCurveHex), decode: bytes => decodeBondingCurve(address, bytes) },
      { bytes: fromHex(TRADE_CAPTURE.globalHex), decode: bytes => decodeGlobalConfig(address, bytes) },
      { bytes: Uint8Array.from(DRIFT_FIXTURES.newCurve), decode: bytes => decodeBondingCurve(address, bytes) },
      { bytes: Uint8Array.from(DRIFT_FIXTURES.newGlobal), decode: bytes => decodeGlobalConfig(address, bytes) },
      { bytes: fromHex(TRADE_CAPTURE.tradeEventHex), decode: decodeTradeEvent },
      { bytes: fromHex(LAUNCH_CAPTURE.buyEventHex), decode: decodeTradeEvent },
      { bytes: fromHex(LAUNCH_CAPTURE.createEventHex), decode: decodeCreateEvent },
      { bytes: completion.bytes, decode: decodeCompleteEvent },
    ];
    for (const { bytes, decode } of cases) {
      const padded = concatBytes(new Uint8Array(1), bytes, new Uint8Array(1));
      assert.deepEqual(decode(bytes), decode(padded.subarray(1, -1)));
    }
    assert.equal(decodePumpEvent(fromHex(TRADE_CAPTURE.tradeEventHex)).kind, "trade");
    assert.equal(decodePumpEvent(completion.bytes).kind, "complete");
    assert.equal(decodeCompleteEvent(completion.bytes).quoteMint, null);
  });

  it("reports typed refusals for empty and incomplete account records", () => {
    for (const decode of [
      (bytes: Uint8Array) => decodeBondingCurve(address, bytes),
      (bytes: Uint8Array) => decodeGlobalConfig(address, bytes),
    ]) {
      assert.throws(() => decode(new Uint8Array()), AccountDecodeError);
    }
    assert.throws(() => decodeBondingCurve(address, fromHex(TRADE_CAPTURE.bondingCurveHex).subarray(0, -1)), AccountDecodeError);
    assert.throws(() => decodeGlobalConfig(address, fromHex(TRADE_CAPTURE.globalHex).subarray(0, -1)), AccountDecodeError);
  });

  it("reports event decoder errors for ordinary incomplete event records", () => {
    const cases = [
      { decode: decodeTradeEvent, bytes: fromHex(TRADE_CAPTURE.tradeEventHex) },
      { decode: decodeCreateEvent, bytes: fromHex(LAUNCH_CAPTURE.createEventHex) },
      { decode: decodeCompleteEvent, bytes: completion.bytes },
    ];
    for (const { decode, bytes } of cases) {
      assert.throws(() => decode(new Uint8Array()), EventDecodeError);
      assert.throws(() => decode(bytes.subarray(0, 40)), EventDecodeError);
    }
  });

  it("keeps missing invocation context distinct from a decoded event", () => {
    const log = "Program data: " + Buffer.from(fromHex(TRADE_CAPTURE.tradeEventHex)).toString("base64");
    const result = decodePumpfunTransactionDetailed({ meta: { err: null, logMessages: syntheticPumpTrace.frame(log) } });
    assert.equal(result.trades.length, 1);
    const unframed = decodePumpfunTransactionDetailed({ meta: { err: null, logMessages: [log] } });
    assert.equal(unframed.trades.length, 0);
    assert.equal(unframed.unattributed, 1);
  });
});
