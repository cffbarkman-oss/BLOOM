import assert from "node:assert/strict";
import { test } from "node:test";
import { fromHex, PublicKey } from "@bark/solana";
import { TradeIndexError, toIndexableTrade } from "../src/index-trades.js";
import { decodeTradeEvent, type TradeEventV1, type TradeEventV2 } from "../src/events.js";
import { TRADE_CAPTURE } from "./fixtures.js";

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
    feeAmount: 10n,
    creatorFee: 3n,
    feeBasisPoints: 95,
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
  assert.deepEqual(toIndexableTrade(tradeEvent), expected);
  assert.deepEqual(toIndexableTrade({ ...tradeEvent, solAmount: 0n }), expected);
  assert.throws(() => toIndexableTrade({ ...tradeEvent, quoteAmount: 0n }), /no quote/);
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
  }
});
