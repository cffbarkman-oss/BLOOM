import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { concatBytes, fromHex, PublicKey } from "@bark/solana";
import { decodePool, PoolDecodeError } from "../src/pool.js";
import { decodeBuyEvent, decodeCreatePoolEvent, decodeSellEvent, decodeSwapEvent, EventDecodeError } from "../src/events.js";
import { decodePumpswapTransaction } from "../src/decode-transaction.js";
import { parseAmmTransaction } from "../src/parse.js";
import { decodePumpswapMarkers } from "../src/markers.js";
import { quoteBuy } from "../src/math.js";
import type { LayoutRead, UnknownTail, VenuePause } from "../src/layout.js";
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
    // rev11-003: the recorded 301-byte shape (14 zero bytes) is the known baseline, not drift.
    const observed = decodePool(fixture.address, concatBytes(fixture.pool, new Uint8Array(14)));
    assert.equal(observed.layout, "observed-unmapped");
    assert.equal(observed.unknownTail?.length, 14);
    assert.equal(observed.trailing.length, 14);
    const written = new Uint8Array(14);
    written[13] = 1;
    assert.equal(decodePool(fixture.address, concatBytes(fixture.pool, written)).layout, "extended-unknown");
    assert.equal(decodePool(fixture.address, concatBytes(fixture.pool, new Uint8Array(13))).layout, "extended-unknown");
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

// Owner pick A8 (8 Dec 2026) and 6 Dec 2026 #4, on the synthetic records above.
describe("synthetic PumpSwap layout drift on the read path", () => {
  const SOL = "So11111111111111111111111111111111111111112";
  const mintsForPool = () => ({ baseMint: fixture.address.toString(), quoteMint: SOL });
  const line = (bytes: Uint8Array) => "Program data: " + Buffer.from(bytes).toString("base64");
  const decodeLines = (...records: Uint8Array[]) => decodePumpswapTransaction(
    { meta: { err: null, logMessages: syntheticAmmTrace.frame(...records.map(line)) } }, { mintsForPool });
  const baseline = concatBytes(fixture.pool, new Uint8Array(14));
  const drifted = concatBytes(fixture.pool, new Uint8Array(14), fixture.tail);
  const refusal = (error: unknown) =>
    error instanceof PoolDecodeError && error.message === "PumpSwap unavailable: venue program changed";
  const reserves = { base: 1_000_000_000n, quote: 50_000_000_000n, virtualQuote: 0n };

  it("counts an extended-unknown sell and buy, and a drifted create-pool event, off mainnet", () => {
    const result = decodeLines(concatBytes(fixture.sell, fixture.tail), concatBytes(fixture.buy, fixture.tail),
      concatBytes(fixture.createPool, fixture.tail));
    assert.deepEqual(result.extendedUnknown, { events: 3 });
    assert.deepEqual(result.trades.map(trade => [trade.side, trade.layout]),
      [["sell", "extended-unknown"], ["buy", "extended-unknown"]]);
    const known = decodeLines(fixture.sell, fixture.buy, fixture.createPool);
    assert.deepEqual(known.extendedUnknown, { events: 0 });
    assert.deepEqual(result.trades.map(trade => trade.price), known.trades.map(trade => trade.price));
    // A swap whose pool is unknown is not a trade, but its drift still counts.
    const unresolved = decodePumpswapTransaction({ meta: { err: null,
      logMessages: syntheticAmmTrace.frame(line(concatBytes(fixture.sell, fixture.tail))) } }, { mintsForPool: () => undefined });
    assert.equal(unresolved.unknownPools, 1);
    assert.deepEqual(unresolved.extendedUnknown, { events: 1 });
  });

  it("on the mainnet read path a drifted pool pauses PumpSwap and the paused venue refuses a quote", () => {
    const pausedVenues: { pumpfun?: VenuePause; pumpswap?: VenuePause } = {};
    const read = { network: "mainnet", pausedVenues } as const;
    // The recorded baseline shape does not pause.
    const pool = decodePool(fixture.address, baseline, read);
    assert.equal(pool.layout, "observed-unmapped");
    assert.ok(quoteBuy({ ...reserves, virtualQuote: pool.virtualQuoteReserves }, 1_000_000n).baseOut > 0n);
    assert.deepEqual(pausedVenues, {});
    assert.throws(() => decodePool(fixture.address, drifted, read), refusal);
    assert.deepEqual(pausedVenues.pumpswap, {
      state: "unavailable",
      reason: "venue-program-changed",
      message: "unavailable: venue program changed",
      evidence: { kind: "account", address: fixture.address.toBase58() },
    });
    // The whole venue is paused: a known pool is refused, so no quote can be made from it.
    assert.throws(() => quoteBuy({ ...reserves, virtualQuote: decodePool(fixture.address, fixture.pool, read).virtualQuoteReserves },
      1_000_000n), refusal);
    assert.throws(() => decodePool(fixture.address, baseline, { network: "mainnet", pausedVenues }), refusal);
    assert.equal(pausedVenues.pumpfun, undefined);
  });

  it("a paused pump.fun venue leaves PumpSwap pools and quotes working", () => {
    const pumpfun: VenuePause = {
      state: "unavailable",
      reason: "venue-program-changed",
      message: "unavailable: venue program changed",
      evidence: { kind: "transaction", signature: "synthetic-pumpfun-signature", slot: 7 },
    };
    const pausedVenues = { pumpfun };
    const pool = decodePool(fixture.address, baseline, { network: "mainnet", pausedVenues });
    assert.ok(quoteBuy({ ...reserves, virtualQuote: pool.virtualQuoteReserves }, 1_000_000n).baseOut > 0n);
    assert.deepEqual(pausedVenues, { pumpfun });
  });

  it("devnet, localnet and synthetic reads count and flag but never pause", () => {
    for (const network of ["devnet", "localnet", "synthetic"] as const) {
      const pausedVenues: { pumpswap?: VenuePause } = {};
      assert.equal(decodePool(fixture.address, drifted, { network, pausedVenues }).layout, "extended-unknown");
      assert.deepEqual(pausedVenues, {});
    }
  });

  // T3 decision t290 (13 Dec 2026): only an explicit "mainnet" takes the mainnet path.
  it("a read context with no network, or an unknown one, never refuses or pauses", () => {
    const unknown = ["testnet", "Mainnet", "mainnet-beta", "", null] as unknown as LayoutRead["network"][];
    for (const network of [undefined, ...unknown]) {
      for (const withKey of [false, true]) {
        const pausedVenues: { pumpswap?: VenuePause } = {};
        const read: LayoutRead = withKey ? { network, pausedVenues } : { pausedVenues };
        const pool = decodePool(fixture.address, drifted, read);
        assert.equal(pool.layout, "extended-unknown", String(network));
        assert.ok(quoteBuy({ ...reserves, virtualQuote: pool.virtualQuoteReserves }, 1_000_000n).baseOut > 0n);
        assert.deepEqual(pausedVenues, {});
      }
    }
    assert.equal(decodePool(fixture.address, drifted, {}).layout, "extended-unknown");
  });

  it("a pause made on mainnet is neither applied nor changed by a read with no network or an unknown one", () => {
    const pausedVenues: { pumpswap?: VenuePause } = {};
    assert.throws(() => decodePool(fixture.address, drifted, { network: "mainnet", pausedVenues }), refusal);
    const pause = pausedVenues.pumpswap;
    assert.ok(pause !== undefined);
    const snapshot = structuredClone(pause);
    const unknown = ["testnet", "Mainnet", " mainnet", "mainnet-beta", "", null, 1] as unknown as LayoutRead["network"][];
    for (const network of [undefined, ...unknown]) {
      for (const withKey of [false, true]) {
        // The same host object: off the mainnet path the recorded pause neither refuses nor is replaced.
        const read: LayoutRead = withKey ? { network, pausedVenues } : { pausedVenues };
        const pool = decodePool(fixture.address, baseline, read);
        assert.equal(pool.layout, "observed-unmapped", String(network));
        assert.ok(quoteBuy({ ...reserves, virtualQuote: pool.virtualQuoteReserves }, 1_000_000n).baseOut > 0n);
        assert.equal(decodePool(fixture.address, drifted, read).layout, "extended-unknown");
        assert.equal(pausedVenues.pumpswap, pause);
        assert.deepEqual(pausedVenues, { pumpswap: snapshot });
      }
    }
    // An explicit mainnet read still sees the pause and is refused.
    assert.throws(() => decodePool(fixture.address, baseline, { network: "mainnet", pausedVenues }), refusal);
  });

  it("the paused state is never rendered as safe or as a zero", () => {
    const pausedVenues: { pumpswap?: VenuePause } = {};
    assert.throws(() => decodePool(fixture.address, drifted, { network: "mainnet", pausedVenues }), refusal);
    const pause = pausedVenues.pumpswap;
    assert.ok(pause !== undefined);
    assert.doesNotMatch(JSON.stringify(pause), /safe|price|"0"|:0[,}]/i);
    assert.notEqual(pause.state, "unknown");
    assert.notEqual(pause.state, "observed");
  });
});
