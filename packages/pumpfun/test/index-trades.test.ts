import assert from "node:assert/strict";
import { test } from "node:test";
import { PublicKey } from "@bark/solana";
import { TradeIndexError, toIndexableTrade } from "../src/index-trades.js";
import type { TradeEventV2 } from "../src/events.js";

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
