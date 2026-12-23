import assert from "node:assert/strict";
import { test } from "node:test";
import { NATIVE_SOL_MINT, PublicKey, UNKNOWN_QUOTE_MINT } from "@bark/solana";
import {
  AccountDecodeError, BONDING_CURVE_V1_LENGTH, BONDING_CURVE_V2_LENGTH, GLOBAL_LENGTH,
  decodeBondingCurve, decodeGlobalConfig,
} from "../src/accounts.js";
import type { CurveParams } from "../src/curve.js";
import {
  decodePumpfunTransaction, decodePumpfunTransactionDetailed, type RpcTransactionLike,
} from "../src/decode-transaction.js";
import { deriveBondingCurveAddress } from "../src/derive.js";
import {
  EventDecodeError, TRADE_EVENT_V1_BODY_LENGTH, TRADE_EVENT_V2_MIN_BODY_LENGTH,
  decodeCompleteEvent, decodeCreateEvent, decodePostCompleteBuyEvent, decodePumpEvent, decodeTradeEvent,
} from "../src/events.js";
import { TradeIndexError, toIndexableTrade, type IndexableTrade } from "../src/index-trades.js";
import { LaunchParamsError, previewLaunch, validateLaunchParams } from "../src/launch.js";
import { DISCRIMINATORS, PUMP_PROGRAM_ID, PUMP_ROUTER_PROGRAM_ID } from "../src/programs.js";
import { DRIFT_FIXTURES } from "./fixtures/decoder-drift.synthetic.js";
import { syntheticPumpTrace } from "./program-frame.synthetic.js";

// Synthetic wire values. A Number round trip changes each by one unit.
const aboveSafe = 9_007_199_254_740_993n;
const maxU64 = (1n << 64n) - 1n;
const mint = new PublicKey(Buffer.alloc(32, 1));
const user = new PublicKey(Buffer.alloc(32, 2));
const quote = new PublicKey(Buffer.alloc(32, 3));
const otherMint = new PublicKey(Buffer.alloc(32, 4));
const curve = deriveBondingCurveAddress(mint).address;

test("historical account widths exclude even one adjacent byte", () => {
  assert.deepEqual([BONDING_CURVE_V1_LENGTH, BONDING_CURVE_V2_LENGTH, GLOBAL_LENGTH], [49, 166, 1088]);
  for (const [source, width, layout, account] of [
    [DRIFT_FIXTURES.newCurve, 49, "v1", decodeBondingCurve],
    [DRIFT_FIXTURES.newCurve, 166, "v2", decodeBondingCurve],
    [DRIFT_FIXTURES.newGlobal, 1088, "v1", decodeGlobalConfig],
  ] as const) {
    const padded = Buffer.concat([Buffer.of(0xff), source]);
    const view = (size: number) => padded.subarray(1, 1 + size);
    assert.equal(account(curve, view(width)).layout, layout);
    for (const size of [width - 1, width + 1]) {
      assert.throws(() => account(curve, view(size)), AccountDecodeError, `width ${size}`);
    }
  }
});

test("all eight discriminator bytes bind historical and extended account views", () => {
  // Extra bytes after a complete extension are retained on synthetic reads.
  for (const [source, widths, account] of [
    [DRIFT_FIXTURES.newCurve, [49, 166, 206, 207], decodeBondingCurve],
    [DRIFT_FIXTURES.newGlobal, [1088, 1104, 1105], decodeGlobalConfig],
  ] as const) {
    const bytes = Buffer.concat([source, Buffer.of(0xa5)]);
    for (const width of widths) {
      const view = bytes.subarray(0, width);
      const valid = account(curve, view);
      assert.deepEqual([...valid.trailing], width > source.length ? [0xa5] : []);
      assert.equal(valid.layout === "extended-unknown", width > source.length);
      for (let i = 0; i < 8; i++) {
        const corrupt = Buffer.from(view);
        corrupt[i] ^= 1;
        assert.throws(() => account(curve, corrupt), AccountDecodeError, `width ${width}, byte ${i}`);
      }
    }
  }
});

function u64(value: bigint): Buffer {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(value);
  return bytes;
}

function borshString(value: string): Buffer {
  const bytes = Buffer.from(value);
  const length = Buffer.alloc(4);
  length.writeUInt32LE(bytes.length);
  return Buffer.concat([length, bytes]);
}

const legacyBuy = Buffer.concat([
  Buffer.from(DISCRIMINATORS.tradeEvent, "hex"), mint.toBytes(), u64(maxU64), u64(aboveSafe), Buffer.of(1),
  user.toBytes(), Buffer.alloc(8, 0xff), // timestamp -1
  u64(11n), u64(12n), u64(13n), u64(14n), Buffer.alloc(32, 5),
  u64(95n), u64(301n), Buffer.alloc(32, 6), u64(30n), u64(101n),
]);
// Minimum V2 body, with empty instruction name and shareholder vector.
const nativeBuy = Buffer.concat([legacyBuy, Buffer.alloc(371 - 217)]);
nativeBuy.writeBigUInt64LE(31n, 8 + 323); // quote_amount differs from sol_amount

// The synthetic sell has a four-byte name and one 34-byte shareholder.
const sell = Buffer.from(DRIFT_FIXTURES.newEvent);
sell.set(otherMint.toBytes(), 8);
sell.writeBigUInt64LE(17n, 8 + 32);
sell.writeBigUInt64LE(maxU64, 8 + 40);
sell.set(user.toBytes(), 8 + 49);
sell.set(quote.toBytes(), 8 + 295 + 34);
sell.writeBigUInt64LE(aboveSafe, 8 + 327 + 34);

const creation = Buffer.concat([
  Buffer.from(DISCRIMINATORS.createEvent, "hex"), borshString("Björk"), borshString("BK"), borshString("urn:synthetic"),
  mint.toBytes(), curve.toBytes(), user.toBytes(), Buffer.alloc(32, 6), u64(7n),
  u64(13n), u64(aboveSafe), u64(9n), u64(12n), Buffer.alloc(32, 7),
  Buffer.of(1, 0), Buffer.alloc(32), u64(aboveSafe), u64(28n), Buffer.of(0, 3),
]);
const completion = Buffer.concat([
  Buffer.from(DISCRIMINATORS.completeEvent, "hex"), user.toBytes(), mint.toBytes(),
  curve.toBytes(), u64(8n), Buffer.alloc(32),
]);
const poolBuy = Buffer.concat([
  Buffer.from(DISCRIMINATORS.postCompleteBuyEvent, "hex"), user.toBytes(), mint.toBytes(),
  curve.toBytes(), Buffer.alloc(32), u64(8n), u64(3n), u64(11n),
  u64(95n), u64(1n), u64(30n), u64(2n), u64(0n),
  u64(100n), u64(200n), u64(97n), u64(211n), u64(aboveSafe),
]);

test("the same trade prefix selects V1 or minimum V2 by length", () => {
  assert.equal(TRADE_EVENT_V1_BODY_LENGTH, 217);
  assert.equal(TRADE_EVENT_V2_MIN_BODY_LENGTH, 371);
  const legacy = decodeTradeEvent(nativeBuy.subarray(0, 8 + 217));
  const current = decodeTradeEvent(nativeBuy);
  assert.equal(legacy.layout, "v1");
  assert.equal(current.layout, "v2");
  assert.deepEqual([legacy.timestamp, legacy.feeAmount, legacy.creatorFee], [-1, 301n, 101n]);
  assert.deepEqual([current.timestamp, current.feeBasisPoints, current.fee, current.creatorFee], [-1, 95, 301n, 101n]);
  assert.deepEqual([current.quoteMint, current.quoteAmount, current.quoteTransferFee], [null, 31n, null]);
  for (const size of [216, 218, 370]) {
    const cut = nativeBuy.subarray(0, 8 + size);
    assert.throws(() => decodeTradeEvent(cut), EventDecodeError);
    assert.throws(() => decodePumpEvent(cut), EventDecodeError);
  }
});

test("creation through pool fill preserves identity across different field orders", () => {
  const start = decodeCreateEvent(creation);
  const end = decodeCompleteEvent(completion);
  const pool = decodePostCompleteBuyEvent(poolBuy);
  assert.deepEqual([start.name, start.symbol, start.uri, start.depth], ["Björk", "BK", "urn:synthetic", 3]);
  for (const event of [start, end, pool]) {
    assert.deepEqual([event.layout, event.user, event.mint, event.bondingCurve, event.quoteMint],
      ["known", user, mint, curve, null]);
  }
  assert.deepEqual([start.timestamp, end.timestamp, pool.timestamp], [7, 8, 8]);
  assert.deepEqual([pool.baseOut, pool.quoteIn, pool.poolBaseReservesAfter, pool.poolQuoteReservesAfter],
    [3n, 11n, 97n, 211n]);
  const historical = decodePostCompleteBuyEvent(poolBuy.subarray(0, -8));
  assert.equal(historical.block0FeeRaw, null);
  assert.deepEqual(pool, { ...historical, block0FeeRaw: Uint8Array.from(u64(aboveSafe)) });
});

test("dispatch separates unknown tags from corrupt bodies of known events", () => {
  for (const [kind, bytes, direct] of [
    ["trade", legacyBuy, decodeTradeEvent],
    ["trade", nativeBuy, decodeTradeEvent],
    ["trade", sell, decodeTradeEvent],
    ["create", creation, decodeCreateEvent],
    ["complete", completion, decodeCompleteEvent],
    ["postComplete", poolBuy, decodePostCompleteBuyEvent],
    ["postComplete", poolBuy.subarray(0, -8), decodePostCompleteBuyEvent],
  ] as const) {
    assert.deepEqual(decodePumpEvent(bytes), { kind, event: direct(bytes) });
    const wrong = Buffer.from(bytes);
    wrong[7] ^= 1;
    assert.throws(() => direct(wrong), EventDecodeError, kind);
    assert.deepEqual(decodePumpEvent(wrong), { kind: "unknown", discriminator: wrong.toString("hex", 0, 8) });
    const short = bytes.subarray(0, -1);
    assert.throws(() => direct(short), EventDecodeError, kind);
    assert.throws(() => decodePumpEvent(short), EventDecodeError, kind);
  }
});

test("oversized string and shareholder counts cannot consume adjacent fields", () => {
  for (const [source, offset, direct] of [
    [creation, 8, decodeCreateEvent],
    [sell, 8 + 250, decodeTradeEvent],
    [sell, 8 + 291, decodeTradeEvent],
  ] as const) {
    const forged = Buffer.from(source);
    forged.writeUInt32LE(0xffff_ffff, offset);
    assert.throws(() => direct(forged), EventDecodeError);
    assert.throws(() => decodePumpEvent(forged), EventDecodeError);
  }
});

// Only the display price is approximate. Both sizes must retain every bit.
const indexedBuy = {
  mint: mint.toBase58(), trader: user.toBase58(), side: "buy", baseSize: aboveSafe,
  quoteMint: NATIVE_SOL_MINT, quoteSize: maxU64, price: 2048,
} as const;
const indexedSell = {
  mint: otherMint.toBase58(), trader: user.toBase58(), side: "sell", baseSize: maxU64,
  quoteMint: quote.toBase58(), quoteSize: aboveSafe, price: 1 / 2048,
} as const;

test("indexing selects the denominated amount without rounding either u64", () => {
  for (const bytes of [legacyBuy, nativeBuy]) {
    assert.deepEqual(toIndexableTrade(decodeTradeEvent(bytes)), indexedBuy);
  }
  const sold = decodeTradeEvent(sell);
  assert.equal(sold.layout, "v2");
  assert.deepEqual([sold.ixName, sold.solAmount, sold.quoteTransferFee], ["sell", 17n, 19n]);
  assert.deepEqual(toIndexableTrade(sold), indexedSell);
});

test("invalid base or selected quote amounts never borrow another denomination", () => {
  const sold = decodeTradeEvent(sell);
  const bought = decodeTradeEvent(nativeBuy);
  assert.equal(sold.layout, "v2");
  assert.equal(bought.layout, "v2");
  // Untyped inputs include coercible values and quantities beyond finite display range.
  for (const amount of [0n, -1n, 1, "1", undefined, 1n << 1024n]) {
    const invalid = amount as bigint;
    assert.throws(() => toIndexableTrade({ ...sold, tokenAmount: invalid }), TradeIndexError);
    assert.throws(() => toIndexableTrade({ ...sold, quoteAmount: invalid }), TradeIndexError);
    assert.throws(() => toIndexableTrade({ ...bought, solAmount: invalid }), TradeIndexError);
  }
});

test("unknown quote identity distinguishes observed zero from unusable amounts", () => {
  const sold = decodeTradeEvent(sell);
  assert.equal(sold.layout, "v2");
  const unknown = { ...sold, quoteMint: undefined as unknown as PublicKey };
  const observation = {
    mint: indexedSell.mint, trader: indexedSell.trader, side: "sell", baseSize: maxU64,
    quoteMint: UNKNOWN_QUOTE_MINT, price: null,
  };
  assert.deepEqual(toIndexableTrade({ ...unknown, quoteAmount: 0n }), { ...observation, quoteSize: 0n });
  assert.deepEqual(toIndexableTrade({ ...unknown, quoteAmount: -1n }), observation);
  assert.throws(() => toIndexableTrade({ ...unknown, tokenAmount: 0n }), TradeIndexError);
});

const pump = PUMP_PROGRAM_ID.toBase58();
const router = PUMP_ROUTER_PROGRAM_ID.toBase58();
const foreign = otherMint.toBase58();
const line = (bytes: Buffer) => "Program data: " + bytes.toString("base64");

function expectTrades(tx: RpcTransactionLike, expected: IndexableTrade[]) {
  const details = decodePumpfunTransactionDetailed(tx);
  assert.deepEqual(details.trades, expected);
  assert.deepEqual(decodePumpfunTransaction(tx), expected);
  return details;
}

test("nested router and pump trades keep order and only observed pools", () => {
  const logMessages = [
    `Program ${router} invoke [1]`, line(legacyBuy), line(sell),
    `Program ${pump} invoke [2]`, line(nativeBuy), line(completion), line(poolBuy),
    `Program ${pump} success`, line(sell), `Program ${router} success`,
  ];
  const pool = curve.toBase58();
  const tx = {
    meta: { err: null, logMessages },
    transaction: { message: { accountKeys: [indexedSell.mint, pool, indexedBuy.mint] } },
  };
  const buy = { ...indexedBuy, pool };
  const details = expectTrades(tx, [buy, indexedSell, buy, indexedSell]);
  assert.deepEqual(details.postCompleteBuys, [decodePostCompleteBuyEvent(Uint8Array.from(poolBuy))]);
  assert.deepEqual([details.reason, details.unreadable, details.unpriceable, details.unattributed], ["none", 0, 0, 0]);
});

test("lost invocation context excludes trades until a fresh root", () => {
  for (const broken of [
    `Program ${foreign} success`, `Program ${router} invoke [3]`, `Program ${pump} invoke [x]`, "Log truncated",
  ]) {
    const logs = [`Program ${pump} invoke [1]`, broken, line(sell), line(poolBuy)];
    const refused = expectTrades({ meta: { logMessages: logs } }, []);
    assert.deepEqual([refused.reason, refused.unattributed, refused.postCompleteBuys], ["unattributed", 2, []], broken);
    const logMessages = [...logs, ...syntheticPumpTrace.frame(line(legacyBuy))];
    const recovered = expectTrades({ meta: { logMessages } }, [indexedBuy]);
    assert.deepEqual([recovered.reason, recovered.unattributed], ["none", 2], broken);
  }
});

test("mixed failures preserve diagnosis and isolate valid siblings", () => {
  const empty = Buffer.from(sell);
  empty.writeBigUInt64LE(0n, 8 + 40);
  const failures = syntheticPumpTrace.frame(
    `Program ${foreign} invoke [2]`, line(sell), `Program ${foreign} success`,
    line(empty), line(creation.subarray(0, -1)), line(sell.subarray(0, -1)),
  );
  const refused = expectTrades({ meta: { logMessages: failures } }, []);
  assert.deepEqual([refused.reason, refused.unreadable, refused.unpriceable, refused.unattributed],
    ["unreadable", 2, 1, 1]);
  const logMessages = [...failures, ...syntheticPumpTrace.frame(line(nativeBuy), line(poolBuy))];
  const accepted = expectTrades({ meta: { logMessages } }, [indexedBuy]);
  assert.deepEqual([accepted.reason, accepted.unreadable, accepted.unpriceable, accepted.unattributed],
    ["none", 2, 1, 1]);
  const reverted = expectTrades({ meta: { logMessages, err: { InstructionError: [1, "synthetic"] } } }, []);
  assert.deepEqual([reverted.reason, reverted.reverted, reverted.postCompleteBuys], ["reverted", true, []]);
  assert.deepEqual([reverted.unreadable, reverted.unpriceable, reverted.unattributed], [0, 0, 0]);
});

const launch: CurveParams = {
  initialVirtualTokenReserves: 13n, initialVirtualQuoteReserves: aboveSafe,
  initialRealTokenReserves: 9n, tokenTotalSupply: 12n,
  protocolFeeBps: 971, creatorFeeBps: 28,
};

test("global and creation bytes agree on a 999 bps launch", () => {
  const bytes = Buffer.from(DRIFT_FIXTURES.oldGlobal);
  bytes.set(Buffer.concat([u64(13n), u64(aboveSafe), u64(9n), u64(12n), u64(971n)]), 73);
  bytes.writeBigUInt64LE(28n, 154);
  const config = decodeGlobalConfig(user, bytes);
  const start = decodeCreateEvent(creation);
  const params = {
    initialVirtualTokenReserves: config.initialVirtualTokenReserves,
    initialVirtualQuoteReserves: config.initialVirtualSolReserves,
    initialRealTokenReserves: config.initialRealTokenReserves,
    tokenTotalSupply: config.tokenTotalSupply,
    protocolFeeBps: config.feeBasisPoints,
    creatorFeeBps: config.creatorFeeBasisPoints,
  };
  assert.deepEqual(params, launch);
  assert.deepEqual([start.virtualTokenReserves, start.virtualSolReserves, start.realTokenReserves,
    start.tokenTotalSupply, start.creatorFeeBps], [13n, aboveSafe, 9n, 12n, 28n]);
  assert.deepEqual(validateLaunchParams(params), []);

  // The product leaves one unit of dust at a four-token gap.
  const result = previewLaunch(params);
  assert.equal(result.completionTokens, 9n);
  assert.equal(result.completionQuote, 20_266_198_323_167_234n);
  assert.deepEqual(result.finalState, {
    virtualTokenReserves: 4n, virtualQuoteReserves: 29_273_397_577_908_227n,
    realTokenReserves: 0n, realQuoteReserves: 20_266_198_323_167_234n,
    tokenTotalSupply: 12n, complete: true,
  });
  assert.equal(result.marketCapInitial, 8_314_337_773_607_070n);
  assert.equal(result.marketCapAtCompletion, 87_820_192_733_724_681n);
  // Independent ceilings cost one more unit than a combined ceiling.
  assert.equal(result.protocolFeesAtCompletion, 1_967_847_857_179_539n);
  assert.equal(result.creatorFeesAtCompletion, 56_745_355_304_869n);
  assert.equal(result.feeShare, 2_024_593_212_484_408 / Number(result.completionQuote));
});

test("both curve layouts reproduce the previewed completion state", () => {
  const bytes = Buffer.from(DRIFT_FIXTURES.oldCurve);
  bytes.set(Buffer.concat([
    u64(4n), u64(29_273_397_577_908_227n), u64(0n), u64(20_266_198_323_167_234n), u64(12n), Buffer.of(1),
  ]), 8);
  const { finalState } = previewLaunch(launch);
  for (const width of [49, 166]) {
    const account = decodeBondingCurve(curve, bytes.subarray(0, width));
    const { virtualTokenReserves, virtualQuoteReserves, realTokenReserves, realQuoteReserves,
      tokenTotalSupply, complete } = account;
    assert.deepEqual({ virtualTokenReserves, virtualQuoteReserves, realTokenReserves, realQuoteReserves,
      tokenTotalSupply, complete }, finalState);
  }
});

test("zero fees and a single remaining virtual token give exact prices", () => {
  const result = previewLaunch({
    ...launch, initialVirtualTokenReserves: 2n, initialRealTokenReserves: 1n,
    initialVirtualQuoteReserves: 1_000n, protocolFeeBps: 0, creatorFeeBps: 0,
  });
  assert.equal(result.completionQuote, 1_000n);
  assert.deepEqual([result.priceInitial, result.priceAtCompletion, result.priceMultiple], [0.5, 2, 4]);
  assert.deepEqual([result.protocolFeesAtCompletion, result.creatorFeesAtCompletion, result.feeShare], [0n, 0n, 0]);
});

test("preview reports every reserve and fee violation from validation", () => {
  const gap = "initialRealTokenReserves must be below initialVirtualTokenReserves";
  const real = "initialRealTokenReserves must be positive, or the curve completes immediately";
  const tokens = "initialVirtualTokenReserves must be positive";
  const quoteReserve = "initialVirtualQuoteReserves must be positive";
  const negative = "fees cannot be negative";
  const high = "combined fees above 10% are almost certainly a mistake";
  const full = "combined fees must stay below 100%";
  const cases: [Partial<CurveParams>, string[]][] = [
    [{ initialVirtualQuoteReserves: 0n }, [quoteReserve]],
    [{ initialVirtualTokenReserves: 0n }, [tokens, gap]],
    [{ initialRealTokenReserves: 0n }, [real]],
    [{ initialRealTokenReserves: 13n }, [gap]],
    [{ initialRealTokenReserves: 14n }, [gap]],
    [{ protocolFeeBps: -1 }, [negative]],
    [{ creatorFeeBps: -1 }, [negative]],
    [{ creatorFeeBps: 29 }, [high]], // exactly 1,000 bps
    [{ protocolFeeBps: 9_971 }, [high]],
    [{ protocolFeeBps: 9_972 }, [full, high]],
    [{ initialVirtualQuoteReserves: -1n, initialVirtualTokenReserves: -1n,
      initialRealTokenReserves: -1n, creatorFeeBps: -1 }, [quoteReserve, tokens, gap, real, negative]],
  ];
  for (const [changes, problems] of cases) {
    const params = { ...launch, ...changes };
    assert.deepEqual(validateLaunchParams(params), problems);
    assert.throws(() => previewLaunch(params), (error: unknown) => {
      assert.ok(error instanceof LaunchParamsError);
      assert.deepEqual(error.problems, problems);
      return true;
    });
  }
});

test("fractional and NaN rates currently reach bigint conversion", () => {
  // Validation misses these rates. Preview raises RangeError during fee calculation.
  for (const rate of [0.5, NaN]) {
    for (const changes of [{ protocolFeeBps: rate }, { creatorFeeBps: rate }]) {
      const params = { ...launch, ...changes };
      assert.deepEqual(validateLaunchParams(params), []);
      assert.throws(() => previewLaunch(params), RangeError);
    }
  }
});
