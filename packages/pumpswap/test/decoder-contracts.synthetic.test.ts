import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { concatBytes, fromHex } from "@bark/solana";
import { decodePool, PoolDecodeError, POOL_DECODED_LENGTH } from "../src/pool.js";
import { decodeBuyEvent, decodeCreatePoolEvent, decodeSellEvent, decodeSwapEvent, EventDecodeError } from "../src/events.js";
import { decodePumpswapTransaction } from "../src/decode-transaction.js";
import { AMM_BUY_CAPTURE, AMM_CAPTURE, AMM_CREATE_POOL_CAPTURE } from "./fixtures.js";
import { syntheticAmmTrace } from "./program-frame.synthetic.js";

describe("synthetic PumpSwap decoder contracts", () => {
  it("decodes complete recorded layouts consistently across byte views", () => {
    const cases: { bytes: Uint8Array; decode: (data: Uint8Array) => unknown }[] = [
      { bytes: fromHex(AMM_CAPTURE.poolHex), decode: bytes => decodePool(AMM_CAPTURE.pool, bytes) },
      { bytes: fromHex(AMM_CAPTURE.sellEventHex), decode: decodeSellEvent },
      { bytes: fromHex(AMM_BUY_CAPTURE.buyEventHex), decode: decodeBuyEvent },
      { bytes: fromHex(AMM_CREATE_POOL_CAPTURE.createPoolEventHex), decode: decodeCreatePoolEvent },
    ];
    for (const { bytes, decode } of cases) {
      const padded = concatBytes(new Uint8Array(1), bytes, new Uint8Array(1));
      assert.deepEqual(decode(bytes), decode(padded.subarray(1, -1)));
    }
    assert.equal(decodeSwapEvent(fromHex(AMM_CAPTURE.sellEventHex))?.layout, "sell");
    assert.equal(decodeSwapEvent(fromHex(AMM_BUY_CAPTURE.buyEventHex))?.layout, "buy");
    assert.equal(decodeSwapEvent(new Uint8Array()), null);
  });

  it("reports a typed refusal for empty or incomplete pool records", () => {
    assert.throws(() => decodePool(AMM_CAPTURE.pool, new Uint8Array()), PoolDecodeError);
    assert.throws(() => decodePool(AMM_CAPTURE.pool, fromHex(AMM_CAPTURE.poolHex).subarray(0, POOL_DECODED_LENGTH - 1)), PoolDecodeError);
  });

  it("reports event decoder errors for ordinary incomplete event records", () => {
    const cases = [
      { decode: decodeSellEvent, bytes: fromHex(AMM_CAPTURE.sellEventHex) },
      { decode: decodeBuyEvent, bytes: fromHex(AMM_BUY_CAPTURE.buyEventHex) },
      { decode: decodeCreatePoolEvent, bytes: fromHex(AMM_CREATE_POOL_CAPTURE.createPoolEventHex) },
    ];
    for (const { decode, bytes } of cases) {
      assert.throws(() => decode(new Uint8Array()), EventDecodeError);
      assert.throws(() => decode(bytes.subarray(0, 40)), EventDecodeError);
    }
  });

  it("keeps missing invocation context distinct from a decoded swap", () => {
    const log = "Program data: " + Buffer.from(fromHex(AMM_CAPTURE.sellEventHex)).toString("base64");
    // Synthetic pool registry: no assertion about a current venue account.
    const options = { mintsForPool: (pool: string) => pool === AMM_CAPTURE.pool ? { baseMint: "synthetic-mint", quoteMint: "synthetic-quote" } : undefined };
    const parsed = decodePumpswapTransaction({ meta: { err: null, logMessages: syntheticAmmTrace.frame(log) } }, options);
    assert.equal(parsed.trades.length, 1);
    const unframed = decodePumpswapTransaction({ meta: { err: null, logMessages: [log] } }, options);
    assert.equal(unframed.trades.length, 0);
    assert.equal(unframed.unattributed, 1);
  });
});
