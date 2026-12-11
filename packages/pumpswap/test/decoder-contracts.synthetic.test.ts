import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { concatBytes, fromHex } from "@bark/solana";
import { decodePool, PoolDecodeError, POOL_DECODED_LENGTH } from "../src/pool.js";
import { decodeBuyEvent, decodeCreatePoolEvent, decodeSellEvent, decodeSwapEvent, EventDecodeError } from "../src/events.js";
import { decodePumpswapTransaction } from "../src/decode-transaction.js";
import { AMM_BUY_CAPTURE, AMM_CAPTURE, AMM_CREATE_POOL_CAPTURE } from "./fixtures.js";
import { syntheticAmmTrace } from "./program-frame.synthetic.js";

const WSOL = "So11111111111111111111111111111111111111112";

/**
 * A captured swap event re-pointed at `pool`, with its two pool-side amounts replaced. Both swap
 * events share these IDL offsets: the pool-base amount (in for a sell, out for a buy) at 16, the
 * pool-quote amount (out for a sell, in for a buy) at 64 and the pool at 120. Every other field is
 * the capture's and is not read by the trade decoder.
 */
function syntheticSwap(capturedHex: string, pool: Uint8Array, poolBaseAmount: bigint, poolQuoteAmount: bigint): Uint8Array {
  const bytes = Buffer.from(fromHex(capturedHex));
  bytes.writeBigUInt64LE(poolBaseAmount, 16);
  bytes.writeBigUInt64LE(poolQuoteAmount, 64);
  bytes.set(pool, 120);
  return Uint8Array.from(bytes);
}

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

  it("reports a swap on a SOL-base pool from the token's side, next to a token-base swap", () => {
    // rev11-002 / research-03 F1. The pool is the recorded create-pool event's: wrapped SOL is its
    // base mint and the token its quote mint. The two swaps on it are synthetic, with literal
    // amounts: 1 SOL in for 4,000,000,000,000 raw token units out (pool-base in, a "sell" event),
    // then 1,000,000,000,000 raw token units in for 0.25 SOL out (pool-base out, a "buy" event).
    // From the token's side they are a buy and then a sell, both at 0.00025 lamports per raw token
    // unit. Read as if the token were the pool base, the first would be a sell of 1,000,000,000
    // at 4,000: the opposite side and the reciprocal price.
    const created = decodeCreatePoolEvent(fromHex(AMM_CREATE_POOL_CAPTURE.createPoolEventHex));
    assert.equal(created.baseMint.toBase58(), WSOL, "the recorded pool has wrapped SOL on its base side");
    const solBasePool = created.pool.toBase58();
    const token = created.quoteMint.toBase58();
    const solIn = syntheticSwap(AMM_CAPTURE.sellEventHex, created.pool.toBytes(), 1_000_000_000n, 4_000_000_000_000n);
    const solOut = syntheticSwap(AMM_BUY_CAPTURE.buyEventHex, created.pool.toBytes(), 250_000_000n, 1_000_000_000_000n);
    // The fixture holds what it claims, in the fields the trade decoder reads.
    const sell = decodeSellEvent(solIn);
    assert.deepEqual([sell.side, sell.pool.toBase58(), sell.baseAmountIn, sell.quoteAmountOut], ["sell", solBasePool, 1_000_000_000n, 4_000_000_000_000n]);
    const buy = decodeBuyEvent(solOut);
    assert.deepEqual([buy.side, buy.pool.toBase58(), buy.baseAmountOut, buy.quoteAmountIn], ["buy", solBasePool, 250_000_000n, 1_000_000_000_000n]);

    // Synthetic pool registry: the recorded SOL-base pool, and the captured sell's pool paired with
    // a synthetic token on its base side. Each swap is oriented by its own pool.
    const registry = new Map([
      [solBasePool, { baseMint: WSOL, quoteMint: token }],
      [AMM_CAPTURE.pool, { baseMint: "synthetic-token-base-mint", quoteMint: WSOL }],
    ]);
    const lines = [solIn, fromHex(AMM_CAPTURE.sellEventHex), solOut].map(bytes => "Program data: " + Buffer.from(bytes).toString("base64"));
    const result = decodePumpswapTransaction(
      { meta: { err: null, logMessages: syntheticAmmTrace.frame(...lines) } },
      { mintsForPool: pool => registry.get(pool) },
    );
    assert.deepEqual(
      [result.unknownPools, result.unorientedPools, result.unpriceable, result.unreadable, result.unattributed],
      [0, 0, 0, 0, 0],
    );
    assert.deepEqual(
      result.trades.map(({ mint, quoteMint, side, baseSize, quoteSize, price, trader }) => ({ mint, quoteMint, side, baseSize, quoteSize, price, trader })),
      [
        { mint: token, quoteMint: WSOL, side: "buy", baseSize: 4_000_000_000_000n, quoteSize: 1_000_000_000n, price: 0.00025, trader: sell.user.toBase58() },
        {
          mint: "synthetic-token-base-mint", quoteMint: WSOL, side: "sell", baseSize: 1_140_772_847_528n, quoteSize: 8_415_430_628n,
          price: 8_415_430_628 / 1_140_772_847_528, trader: sell.user.toBase58(),
        },
        { mint: token, quoteMint: WSOL, side: "sell", baseSize: 1_000_000_000_000n, quoteSize: 250_000_000n, price: 0.00025, trader: buy.user.toBase58() },
      ],
    );
  });
});
