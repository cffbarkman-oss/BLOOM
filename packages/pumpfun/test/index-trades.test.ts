import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { fromHex, NATIVE_SOL_MINT, PublicKey } from "@bark/solana";
import { TradeIndexError, toIndexableTrade } from "../src/index-trades.js";
import { decodePumpfunTransactionDetailed } from "../src/decode-transaction.js";
import { decodeCreateEvent, decodeTradeEvent, type TradeEventV1, type TradeEventV2 } from "../src/events.js";
import { LAUNCH_CAPTURE, TRADE_CAPTURE } from "./fixtures.js";
import { syntheticPumpTrace } from "./program-frame.synthetic.js";

const MINT = new PublicKey("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
const USER = new PublicKey("HMjMJZqF9vT5t5M8q7nWQb7Z6u3kJm2yH8V9pQ1sR2tK");
const OTHER = new PublicKey("So11111111111111111111111111111111111111112");

function event(overrides: Partial<TradeEventV2> = {}): TradeEventV2 {
  return {
    layout: "v2",
    mint: MINT,
    solAmount: 1_000n,
    tokenAmount: 100n,
    isBuy: true,
    user: USER,
    timestamp: 1_700_000_000,
    virtualSolReserves: 30_000_000_000n,
    virtualTokenReserves: 1_073_000_000_000_000n,
    realSolReserves: 0n,
    realTokenReserves: 793_100_000_000_000n,
    feeRecipient: OTHER,
    fee: 10n,
    creatorFee: 3n,
    feeBasisPoints: 95,
    cashback: 0n,
    quoteTransferFee: 0n,
    block0FeeRaw: null,
    quoteMint: null,
    quoteAmount: 1_000n,
    ...overrides,
  } as TradeEventV2;
}

test("a decoded trade becomes indexable with its trader and side", () => {
  const trade = toIndexableTrade(event());
  assert.equal(trade.mint, MINT.toBase58());
  assert.equal(trade.trader, USER.toBase58());
  assert.equal(trade.side, "buy");
  assert.equal(trade.price, 10);
  assert.equal(trade.baseSize, 100n);
  assert.equal(trade.quoteSize, 1_000n);
});

test("a sell is labelled as a sell", () => {
  assert.equal(toIndexableTrade(event({ isBuy: false })).side, "sell");
});

test("a trade that moved nothing is refused rather than priced at infinity", () => {
  assert.throws(() => toIndexableTrade(event({ tokenAmount: 0n })), TradeIndexError);
  assert.throws(() => toIndexableTrade(event({ solAmount: 0n })), /no quote/);
});

test("non-SOL v2 trades use the quote amount and retain its denomination", () => {
  const captured = decodeTradeEvent(fromHex(TRADE_CAPTURE.tradeEventHex));
  assert.equal(captured.layout, "v2");
  const quoteMint = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
  const tradeEvent = { ...captured, quoteMint, solAmount: 1_000n, quoteAmount: 200n, tokenAmount: 100n };
  const expected = {
    mint: captured.mint.toBase58(),
    price: 2,
    baseSize: 100n,
    quoteSize: 200n,
    quoteMint: quoteMint.toBase58(),
    trader: captured.user.toBase58(),
    side: "sell",
  };
  // The captured fees exceed this synthetic quote.
  assert.deepEqual(toIndexableTrade(tradeEvent), expected);
  assert.deepEqual(toIndexableTrade({ ...tradeEvent, solAmount: 0n }), expected);
  // Buyback is part of fee.
  const payable = { ...tradeEvent, fee: 10n, creatorFee: 3n, buybackFee: 5n };
  assert.deepEqual(toIndexableTrade(payable), { ...expected, walletQuoteSize: "187" });
  assert.throws(() => toIndexableTrade({ ...tradeEvent, quoteAmount: 0n }), /no quote/);
});

test("captured pump.fun trades keep curve prices and exact wallet amounts", () => {
  for (const [hex, side, baseSize, quoteSize, walletQuoteSize] of [
    [TRADE_CAPTURE.tradeEventHex, "sell", 30_428_421_475_159n, 1_559_679_685n, "1540183687"],
    [LAUNCH_CAPTURE.buyEventHex, "buy", 8_741_264_595_445n, 246_404_309n, "249484363"],
  ] as const) {
    const raw = decodeTradeEvent(fromHex(hex));
    const logMessages = syntheticPumpTrace.frame(programData(hex));
    assert.deepEqual(decodePumpfunTransactionDetailed({ meta: { err: null, logMessages } }).trades, [{
      mint: raw.mint.toBase58(), trader: raw.user.toBase58(), side, baseSize, quoteSize, walletQuoteSize,
      quoteMint: NATIVE_SOL_MINT, price: Number(quoteSize) / Number(baseSize),
    }]);
    // Synthetic zero Block-0 suffix on the same captured trade.
    const zeroBlock0 = decodeTradeEvent(fromHex(hex + "00".repeat(8)));
    assert.equal(zeroBlock0.layout, "v2");
    assert.equal(toIndexableTrade(zeroBlock0).walletQuoteSize, walletQuoteSize);
  }
});

test("unproven wallet amounts leave the curve trade intact", () => {
  const bytes = Buffer.from(fromHex(TRADE_CAPTURE.tradeEventHex));
  const captured = decodeTradeEvent(bytes);
  assert.equal(captured.layout, "v2");
  const extended = decodeTradeEvent(Buffer.concat([bytes, Buffer.alloc(9)]));
  assert.equal(extended.layout, "extended-unknown");
  for (const raw of [
    extended, { ...captured, cashback: 1n }, { ...captured, quoteTransferFee: 1n },
    decodeTradeEvent(Buffer.concat([bytes, Buffer.alloc(7), Buffer.of(1)])),
  ]) {
    const trade = toIndexableTrade(raw);
    assert.equal(Object.hasOwn(trade, "walletQuoteSize"), false);
    assert.equal(trade.quoteSize, 1_559_679_685n);
    assert.equal(trade.price, 1_559_679_685 / 30_428_421_475_159);
  }
});

test("synthetic wallet amounts respect u64 boundaries and reject malformed fees", () => {
  const max = (1n << 64n) - 1n;
  for (const invalid of [
    { isBuy: false, solAmount: 13n }, { isBuy: false, solAmount: 12n },
    { solAmount: max - 12n }, { fee: -1n }, { creatorFee: -1n },
    { fee: undefined }, { creatorFee: 3 as unknown as bigint },
    { quoteTransferFee: undefined }, { cashback: undefined }, { quoteMint: undefined },
    { block0FeeRaw: undefined }, { block0FeeRaw: new Uint8Array(7) },
    { isBuy: undefined }, { isBuy: false, solAmount: max + 1n },
  ]) {
    assert.equal(Object.hasOwn(toIndexableTrade(event(invalid)), "walletQuoteSize"), false);
  }
  const buy = toIndexableTrade(event({ solAmount: max - 13n, quoteTransferFee: null }));
  assert.equal(buy.walletQuoteSize, "18446744073709551615");
  assert.equal(toIndexableTrade(event({ fee: 0n, creatorFee: 0n })).walletQuoteSize, "1000");
  assert.equal(toIndexableTrade(event({ isBuy: false, solAmount: 14n })).walletQuoteSize, "1");
});

test("SOL-quoted v2 and legacy v1 trades retain lamport pricing", () => {
  const captured = decodeTradeEvent(fromHex(TRADE_CAPTURE.tradeEventHex));
  assert.equal(captured.layout, "v2");
  assert.equal(captured.quoteMint, null);
  const legacy: TradeEventV1 = {
    layout: "v1",
    mint: captured.mint,
    solAmount: captured.solAmount,
    tokenAmount: captured.tokenAmount,
    isBuy: captured.isBuy,
    user: captured.user,
    timestamp: captured.timestamp,
    virtualSolReserves: captured.virtualSolReserves,
    virtualTokenReserves: captured.virtualTokenReserves,
    realSolReserves: captured.realSolReserves,
    realTokenReserves: captured.realTokenReserves,
    feeRecipient: captured.feeRecipient,
    feeAmount: captured.fee,
    creatorFee: captured.creatorFee,
  };
  for (const decoded of [captured, legacy]) {
    const indexed = toIndexableTrade(decoded);
    assert.equal(indexed.price, Number(decoded.solAmount) / Number(decoded.tokenAmount));
    assert.equal(indexed.quoteSize, decoded.solAmount);
    assert.equal(indexed.walletQuoteSize, "1540183687");
  }
  assert.equal(toIndexableTrade({ ...legacy, isBuy: true }).walletQuoteSize, "1579175683");
});

// decoders-02: exec-02 binds a keeper price to its pool, and a pump.fun trade's pool is its bonding
// curve. The event does not name it, so the transaction decoder reports it only when the transaction's
// account list holds it. Recorded 8 Nov captures: the launch's create event names its curve, and the
// sell's curve account was read with that capture (docs/evidence/mainnet-2026-11-08.json). The
// transactions are synthetic reductions: the recorded events, framed under the pump program, with an
// account list made of recorded addresses.
describe("decoders-02: a decoded pump.fun trade names its curve only when the transaction shows it", () => {
  const created = decodeCreateEvent(fromHex(LAUNCH_CAPTURE.createEventHex));
  const launchMint = created.mint.toBase58();
  const launchCurve = created.bondingCurve.toBase58();
  const creator = created.user.toBase58();
  const sold = decodeTradeEvent(fromHex(TRADE_CAPTURE.tradeEventHex));
  const sellCurve = recordedSellCurve();
  const launchLogs = syntheticPumpTrace.frame(programData(LAUNCH_CAPTURE.createEventHex), programData(LAUNCH_CAPTURE.buyEventHex));
  const sellLogs = syntheticPumpTrace.frame(programData(TRADE_CAPTURE.tradeEventHex));
  const decode = (logMessages: string[], accountKeys?: unknown) => decodePumpfunTransactionDetailed({
    meta: { err: null, logMessages },
    ...(accountKeys === undefined ? {} : { transaction: { message: { accountKeys: accountKeys as readonly unknown[] } } }),
  });

  test("the launch buy names the curve its create event names", () => {
    const result = decode(launchLogs, [creator, launchMint, launchCurve]);
    assert.equal(result.trades.length, 1);
    const trade = result.trades[0]!;
    assert.deepEqual([trade.mint, trade.side, trade.trader], [launchMint, "buy", creator]);
    assert.equal(trade.pool, launchCurve);
  });

  test("the recorded sell names the curve account captured with it", () => {
    const trader = sold.user.toBase58();
    const trade = decode(sellLogs, [trader, sold.mint.toBase58(), sellCurve]).trades[0]!;
    assert.deepEqual([trade.mint, trade.side, trade.trader], [sold.mint.toBase58(), "sell", trader]);
    assert.equal(trade.pool, sellCurve);
    assert.notEqual(sellCurve, launchCurve);
  });

  test("two trades in one transaction each name only their own curve", () => {
    const both = syntheticPumpTrace.frame(programData(LAUNCH_CAPTURE.buyEventHex), programData(TRADE_CAPTURE.tradeEventHex));
    const pools = (accountKeys: unknown[]) => decode(both, accountKeys).trades.map((trade) => [trade.mint, trade.pool]);
    assert.deepEqual(pools([sellCurve, launchCurve]), [[launchMint, launchCurve], [sold.mint.toBase58(), sellCurve]]);
    // the list holds the launch curve only: the sell names no pool, never the other trade's curve
    assert.deepEqual(pools([launchMint, launchCurve, sold.mint.toBase58()]), [[launchMint, launchCurve], [sold.mint.toBase58(), undefined]]);
  });

  test("without its curve in the account list a trade names no pool, and nothing else changes", () => {
    const { pool, ...unpooled } = decode(launchLogs, [creator, launchMint, launchCurve]).trades[0]!;
    assert.equal(pool, launchCurve);
    // no list, an empty one, one without the curve, one with another trade's curve, and lists this
    // decoder does not read (it takes base58 strings, as the indexer stores them)
    for (const accountKeys of [undefined, [], [creator, launchMint], [creator, launchMint, sellCurve], null, launchCurve,
      [{ pubkey: launchCurve }], [created.bondingCurve]]) {
      const label = JSON.stringify(accountKeys);
      const trades = decode(launchLogs, accountKeys).trades;
      assert.deepEqual(trades, [unpooled], label);
      assert.equal(Object.hasOwn(trades[0]!, "pool"), false, label);
    }
    for (const transaction of [null, {}, { message: null }, { message: {} }, { message: { accountKeys: null } }]) {
      const trades = decodePumpfunTransactionDetailed({ meta: { err: null, logMessages: launchLogs }, transaction }).trades;
      assert.deepEqual(trades, [unpooled], JSON.stringify(transaction));
    }
    // the event alone never names a pool
    assert.equal(Object.hasOwn(toIndexableTrade(decodeTradeEvent(fromHex(LAUNCH_CAPTURE.buyEventHex))), "pool"), false);
  });
});

function programData(hex: string): string {
  return "Program data: " + Buffer.from(fromHex(hex)).toString("base64");
}

/** The curve account address recorded with the 8 Nov sell capture. */
function recordedSellCurve(): string {
  const evidence = JSON.parse(readFileSync(new URL("../../../../docs/evidence/mainnet-2026-11-08.json", import.meta.url), "utf8")) as {
    captures: Array<{ signature: string; accounts?: { bondingCurve?: { address?: unknown } } }>;
  };
  const address = evidence.captures.find((capture) => capture.signature === TRADE_CAPTURE.signature)?.accounts?.bondingCurve?.address;
  assert.equal(typeof address, "string", "the sell capture records its curve account");
  return address as string;
}
