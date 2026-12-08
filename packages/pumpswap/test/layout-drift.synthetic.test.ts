import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { concatBytes, fromHex, PublicKey } from "@bark/solana";
import { decodePool, PoolDecodeError } from "../src/pool.js";
import { decodeBuyEvent, decodeCreatePoolEvent, decodeSellEvent, decodeSwapEvent, EventDecodeError } from "../src/events.js";
import { decodePumpswapTransaction } from "../src/decode-transaction.js";
import { parseAmmTransaction } from "../src/parse.js";
import { decodePumpswapMarkers } from "../src/markers.js";
import type { UnknownTail } from "../src/layout.js";
import { DISCRIMINATORS } from "../src/programs.js";
import { syntheticAmmTrace } from "./program-frame.synthetic.js";

// Arbitrary synthetic records constructed from the documented prefix sizes and
// offsets, not from a transaction or a live account. Extra bytes model drift;
// no meaning is assigned to them.
const fixture = {
  "synthetic": true,
  address: new PublicKey(new Uint8Array(32).fill(0x37)),
  pool: new Uint8Array(287),
  sell: new Uint8Array(449),
  buy: new Uint8Array(494 + 7),
  createPool: new Uint8Array(344),
  tail: Uint8Array.of(0xde, 0xad, 0x00, 0xbe, 0xef),
};
fixture.pool.set(fromHex(DISCRIMINATORS.pool));
fixture.sell.set(fromHex(DISCRIMINATORS.sellEvent));
fixture.buy.set(fromHex(DISCRIMINATORS.buyEvent));
fixture.createPool.set(fromHex(DISCRIMINATORS.createPoolEvent));
fixture.pool[8] = 51; // pool bump
for (const bytes of [fixture.sell, fixture.buy]) {
  bytes[16] = 3; // first amount field after timestamp
  bytes[64] = 5; // quote amount
}
const ixName = new TextEncoder().encode("buy¢¢");
assert.equal(ixName.length, 7);
fixture.buy[401] = ixName.length;
fixture.buy.set(ixName, 405);
fixture.createPool[16] = 33; // pool index
const expectedTail = {
  length: 5,
  sha256: "035e118749fb0672c2aef735ef0946cf51dd53853b35a80b110c4e0c0a50ccd2",
};

function assertDrift<T extends { trailing: Uint8Array; layout: string; unknownTail?: UnknownTail }>(
  prefix: Uint8Array,
  decode: (bytes: Uint8Array) => T,
  knownLayout: string,
): void {
  const original = decode(prefix);
  assert.equal(original.layout, knownLayout);
  assert.equal(original.unknownTail, undefined);
  assert.equal(original.trailing.length, 0);

  // A subarray exposes the prefix and tail, but not bytes outside that view.
  const wrapped = concatBytes(Uint8Array.of(0xff), prefix, fixture.tail, Uint8Array.of(0xff));
  const view = wrapped.subarray(1, -1);
  const extended = decode(view);
  assert.deepEqual(extended, { ...original, layout: "extended-unknown", unknownTail: expectedTail, trailing: fixture.tail });
  view.fill(0);
  assert.deepEqual(extended.trailing, fixture.tail);
  assert.deepEqual(extended.unknownTail, expectedTail);
}

describe("synthetic PumpSwap layout drift", () => {
  it("synthetic PumpSwap Pool: exact prefix and observed/longer unknown tails", () => {
    assert.equal(decodePool(fixture.address, fixture.pool).poolBump, 51);
    assertDrift(fixture.pool, bytes => decodePool(fixture.address, bytes), "pool");
    const extended = decodePool(fixture.address, concatBytes(fixture.pool, new Uint8Array(14)));
    assert.equal(extended.layout, "extended-unknown");
    assert.equal(extended.unknownTail?.length, 14);
    assert.equal(extended.trailing.length, 14);
    const longer = decodePool(fixture.address, concatBytes(fixture.pool, new Uint8Array(14), fixture.tail));
    assert.equal(longer.layout, "extended-unknown");
    assert.equal(longer.unknownTail?.length, 19);
    assert.deepEqual(longer.trailing, concatBytes(new Uint8Array(14), fixture.tail));
    assert.throws(() => decodePool(fixture.address, fixture.pool.subarray(0, -1)), PoolDecodeError);
  });

  it("synthetic PumpSwap SellEvent: exact prefix and unknown extension", () => {
    assert.equal(decodeSellEvent(fixture.sell).baseAmountIn, 3n);
    assert.equal(decodeSellEvent(fixture.sell).quoteAmountOut, 5n);
    assertDrift(fixture.sell, decodeSellEvent, "sell");
    assert.throws(() => decodeSellEvent(fixture.sell.subarray(0, -1)), EventDecodeError);
    assert.equal(decodeSwapEvent(concatBytes(fixture.sell, fixture.tail))?.side, "sell");
  });

  it("synthetic PumpSwap BuyEvent: byte-counted variable string prefix and unknown extension", () => {
    assert.equal(decodeBuyEvent(fixture.buy).ixName, "buy¢¢");
    assert.equal(decodeBuyEvent(fixture.buy).quoteAmountIn, 5n);
    assertDrift(fixture.buy, decodeBuyEvent, "buy");
    assert.throws(() => decodeBuyEvent(fixture.buy.subarray(0, -1)), EventDecodeError);
    assert.equal(decodeSwapEvent(concatBytes(fixture.buy, fixture.tail))?.side, "buy");
  });

  it("synthetic PumpSwap CreatePoolEvent: exact prefix and unknown extension", () => {
    assert.equal(decodeCreatePoolEvent(fixture.createPool).index, 33);
    assertDrift(fixture.createPool, decodeCreatePoolEvent, "create-pool");
    assert.throws(() => decodeCreatePoolEvent(fixture.createPool.subarray(0, -1)), EventDecodeError);
  });

  it("synthetic PumpSwap event projections retain unknown layout and direction", () => {
    const log = (prefix: Uint8Array) => "Program data: " + Buffer.from(concatBytes(prefix, fixture.tail)).toString("base64");
    const logMessages = [fixture.sell, fixture.buy].flatMap(prefix => syntheticAmmTrace.frame(log(prefix)));
    const tx = {
      slot: 1,
      meta: { err: null, fee: 0, preBalances: [], postBalances: [], logMessages },
      transaction: { message: { accountKeys: [], instructions: [] }, signatures: ["synthetic-signature"] },
    };
    const normalized = decodePumpswapTransaction(tx, { mintsForPool: () => ({ baseMint: fixture.address.toString(), quoteMint: "So11111111111111111111111111111111111111112" }) });
    const parsed = parseAmmTransaction(tx);
    for (const swaps of [normalized.trades, parsed.swaps]) {
      assert.deepEqual(swaps.map(swap => swap.side), ["sell", "buy"]);
      assert.deepEqual(swaps.map(swap => swap.unknownTail), [expectedTail, expectedTail]);
      assert.deepEqual(swaps.map(swap => swap.layout), ["extended-unknown", "extended-unknown"]);
    }
    const marker = decodePumpswapMarkers({ meta: { err: null, logMessages: syntheticAmmTrace.frame(log(fixture.createPool)) } }).markers[0]!;
    assert.equal(marker.layout, "extended-unknown");
    assert.deepEqual(marker.unknownTail, expectedTail);
  });
});
