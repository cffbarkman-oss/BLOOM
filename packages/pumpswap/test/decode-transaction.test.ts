import assert from "node:assert/strict";
import { test } from "node:test";
import { fromHex } from "@bark/solana";
import { decodePumpswapTransaction, type DecodePumpswapOptions } from "../src/decode-transaction.js";
import { decodeBuyEvent, decodeSellEvent } from "../src/events.js";
import { decodePool } from "../src/pool.js";
import { AMM_BUY_CAPTURE, AMM_CAPTURE } from "./fixtures.js";
import { syntheticAmmTrace } from "./program-frame.synthetic.js";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const WSOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
// the buy capture is a different pool, so a resolver that answers for every pool is what a
// registry-backed caller would supply; the unknown-pool test overrides it. The pairing of these
// captured swaps with MINT is synthetic: the captures carry a pool, not its mints.
const options: DecodePumpswapOptions = {
  mintsForPool: (_pool: string) => ({ baseMint: MINT, quoteMint: WSOL }),
};
// the same swaps on a pool that has wrapped SOL on the BASE side and the token on the quote side
const solBase: DecodePumpswapOptions = {
  mintsForPool: (_pool: string) => ({ baseMint: WSOL, quoteMint: MINT }),
};
const sellEvent = decodeSellEvent(fromHex(AMM_CAPTURE.sellEventHex));
const buyEvent = decodeBuyEvent(fromHex(AMM_BUY_CAPTURE.buyEventHex));

function decodeSell(with_: DecodePumpswapOptions) {
  return decodePumpswapTransaction({ meta: { logMessages: syntheticAmmTrace.frame(logFor(AMM_CAPTURE.sellEventHex)), err: null } }, with_);
}

function decodeBuy(with_: DecodePumpswapOptions) {
  return decodePumpswapTransaction({ meta: { logMessages: syntheticAmmTrace.frame(logFor(AMM_BUY_CAPTURE.buyEventHex)), err: null } }, with_);
}

function logFor(hex: string): string {
  return "Program data: " + Buffer.from(fromHex(hex)).toString("base64");
}

test("a captured PumpSwap sell decodes with its pool resolved to a mint", async (t) => {
  const result = decodePumpswapTransaction({ meta: { logMessages: syntheticAmmTrace.frame(logFor(AMM_CAPTURE.sellEventHex)), err: null } }, options);
  assert.equal(result.trades.length, 1);
  const trade = result.trades[0]!;
  assert.equal(trade.side, "sell");
  assert.equal(trade.mint, MINT);
  assert.equal(trade.quoteMint, WSOL);
  assert.equal(trade.baseSize, sellEvent.baseAmountIn);
  assert.equal(trade.quoteSize, sellEvent.quoteAmountOut);
  assert.equal(trade.quoteSize, 8_415_430_628n);
  assert.equal(trade.walletQuoteSize, "8331276320");
  assert.equal(trade.price, Number(sellEvent.quoteAmountOut) / Number(sellEvent.baseAmountIn));
  assert.match(trade.trader, /^[1-9A-HJ-NP-Za-km-z]{32,44}$/);

  // CLAUDE-decoders-004. The event speaks in pool sides. On a SOL-base pool its base amount is
  // the money and its "sell" (pool-base in) is a token BUY.
  await t.test("a pool-base-in swap on a SOL-base pool is a token buy priced in SOL", () => {
    const result = decodeSell(solBase);
    assert.equal(result.trades.length, 1);
    const trade = result.trades[0]!;
    assert.equal(trade.mint, MINT);
    assert.equal(trade.quoteMint, WSOL);
    assert.equal(trade.side, "buy");
    assert.equal(trade.baseSize, sellEvent.quoteAmountOut, "token size is the pool-quote amount");
    assert.equal(trade.quoteSize, sellEvent.baseAmountIn, "money size is the pool-base amount");
    assert.equal(Object.hasOwn(trade, "walletQuoteSize"), false);
    assert.equal(trade.price, Number(sellEvent.baseAmountIn) / Number(sellEvent.quoteAmountOut));
    // the reciprocal of what the pool-side reading would have reported
    const natural = decodeSell(options).trades[0]!;
    assert.ok(Math.abs(trade.price * natural.price - 1) < 1e-12);
  });

  // CLAUDE-decoders-005. The denomination is the pool's other mint, named on every trade.
  await t.test("the quote mint on a trade is the pool's, not an assumed one", () => {
    const usdc = decodeSell({ mintsForPool: () => ({ baseMint: MINT, quoteMint: USDC }) }).trades[0]!;
    assert.equal(usdc.mint, MINT);
    assert.equal(usdc.quoteMint, USDC);
    assert.equal(usdc.side, "sell");
    assert.equal(usdc.walletQuoteSize, "8331276320");

    const usdcBase = decodeSell({ mintsForPool: () => ({ baseMint: USDC, quoteMint: MINT }) }).trades[0]!;
    assert.equal(usdcBase.mint, MINT);
    assert.equal(usdcBase.quoteMint, USDC);
    assert.equal(usdcBase.side, "buy");
    assert.equal(Object.hasOwn(usdcBase, "walletQuoteSize"), false);
  });

  await t.test("when the quote assets do not decide it, the pool's own base and quote stand", () => {
    const OTHER = "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R";
    // neither side is a known quote asset
    const neither = decodeSell({ mintsForPool: () => ({ baseMint: MINT, quoteMint: OTHER }) }).trades[0]!;
    assert.deepEqual([neither.mint, neither.quoteMint, neither.side], [MINT, OTHER, "sell"]);
    // both sides are known quote assets
    const both = decodeSell({ mintsForPool: () => ({ baseMint: WSOL, quoteMint: USDC }) }).trades[0]!;
    assert.deepEqual([both.mint, both.quoteMint, both.side], [WSOL, USDC, "sell"]);
    assert.equal(Object.hasOwn(both, "walletQuoteSize"), false);
    // a caller-supplied quote set changes which side is money
    const trade = decodeSell({
      mintsForPool: () => ({ baseMint: OTHER, quoteMint: MINT }),
      quoteMints: new Set([OTHER]),
    }).trades[0]!;
    assert.equal(trade.mint, MINT);
    assert.equal(trade.quoteMint, OTHER);
    assert.equal(trade.side, "buy");
  });

  // decoders-02: exec-02 binds a keeper price to its pool, so a decoded trade must name the pool it
  // traded in. Fully recorded here: the swap event, and the pool account captured with it, which
  // names its own address and both mints (no synthetic pairing).
  await t.test("decoders-02: the trade names the pool its swap event names", () => {
    const recorded = decodePool(AMM_CAPTURE.pool, fromHex(AMM_CAPTURE.poolHex));
    const asked: string[] = [];
    const result = decodePumpswapTransaction({ meta: { logMessages: syntheticAmmTrace.frame(logFor(AMM_CAPTURE.sellEventHex)), err: null } }, {
      mintsForPool: (pool) => {
        asked.push(pool);
        return pool === recorded.address.toBase58()
          ? { baseMint: recorded.baseMint.toBase58(), quoteMint: recorded.quoteMint.toBase58() } : undefined;
      },
    });
    assert.equal(result.trades.length, 1);
    const trade = result.trades[0]!;
    // the recorded pool address, the event's pool and the one the resolver was asked about are one pool
    assert.equal(trade.pool, AMM_CAPTURE.pool);
    assert.equal(trade.pool, sellEvent.pool.toBase58());
    assert.deepEqual(asked, [AMM_CAPTURE.pool]);
    assert.deepEqual([trade.mint, trade.quoteMint, trade.side], [recorded.baseMint.toBase58(), WSOL, "sell"]);
    // the pool is the event's whichever side the token is on, and whatever the pool's mints are
    for (const resolver of [solBase, options, { mintsForPool: () => ({ baseMint: MINT, quoteMint: USDC }) }]) {
      assert.equal(decodeSell(resolver).trades[0]!.pool, AMM_CAPTURE.pool);
    }
    // a pool the resolver cannot answer for still yields no trade, so no pool is reported without its mints
    assert.deepEqual(decodeSell({ mintsForPool: () => undefined }).trades, []);
  });
});

test("a captured PumpSwap buy decodes as a buy", async (t) => {
  const result = decodePumpswapTransaction({ meta: { logMessages: syntheticAmmTrace.frame(logFor(AMM_BUY_CAPTURE.buyEventHex)), err: null } }, options);
  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0]!.side, "buy");
  assert.equal(result.trades[0]!.quoteMint, WSOL);
  assert.equal(result.trades[0]!.baseSize, buyEvent.baseAmountOut);
  assert.equal(result.trades[0]!.quoteSize, buyEvent.quoteAmountIn);
  assert.equal(result.trades[0]!.quoteSize, 37_575_185_568n);
  assert.equal(result.trades[0]!.price, 37_575_185_568 / Number(buyEvent.baseAmountOut));
  assert.equal(result.trades[0]!.walletQuoteSize, "37575185568");
  assert.equal(buyEvent.userQuoteAmountIn, 37_462_797_176n);

  await t.test("a pool-base-out swap on a SOL-base pool is a token sell priced in SOL", () => {
    const result = decodeBuy(solBase);
    assert.equal(result.trades.length, 1);
    const trade = result.trades[0]!;
    assert.equal(trade.mint, MINT);
    assert.equal(trade.quoteMint, WSOL);
    assert.equal(trade.side, "sell");
    assert.equal(trade.baseSize, buyEvent.quoteAmountIn);
    assert.equal(trade.quoteSize, buyEvent.baseAmountOut);
    assert.equal(Object.hasOwn(trade, "walletQuoteSize"), false);
    // rev11-002 / research-03 F1: priced in SOL per token, not token per SOL
    assert.equal(trade.price, Number(buyEvent.baseAmountOut) / Number(buyEvent.quoteAmountIn));
    // the reciprocal of what the pool-side reading would have reported
    const natural = decodeBuy(options).trades[0]!;
    assert.equal(natural.side, "buy");
    assert.ok(Math.abs(trade.price * natural.price - 1) < 1e-12);
  });

  await t.test("decoders-02: the captured buy names its own pool, not the sell's", () => {
    const trade = decodeBuy(options).trades[0]!;
    assert.equal(trade.pool, buyEvent.pool.toBase58());
    assert.notEqual(trade.pool, AMM_CAPTURE.pool);
  });
});

test("a synthetic exact-out buy keeps pricing without a wallet amount", () => {
  const bytes = Buffer.from(AMM_BUY_CAPTURE.buyEventHex, "hex");
  // Swap gross and net inputs, then shorten the length-prefixed instruction name.
  bytes.writeBigUInt64LE(buyEvent.userQuoteAmountIn, 8 + 7 * 8);
  bytes.writeBigUInt64LE(buyEvent.quoteAmountIn, 8 + 13 * 8);
  const name = Buffer.from("buy");
  const start = bytes.indexOf(buyEvent.ixName);
  bytes.writeUInt32LE(name.length, start - 4);
  const exactOut = Buffer.concat([bytes.subarray(0, start), name, bytes.subarray(start + buyEvent.ixName.length)]);
  const event = decodeBuyEvent(exactOut);
  assert.equal(event.layout, "buy");
  assert.equal(event.ixName, "buy");
  assert.equal(event.quoteAmountIn, 37_462_797_176n);
  assert.equal(event.userQuoteAmountIn, 37_575_185_568n);

  const logMessages = syntheticAmmTrace.frame(logFor(exactOut.toString("hex")));
  const { trades } = decodePumpswapTransaction({ meta: { err: null, logMessages } }, options);
  assert.equal(trades.length, 1);
  assert.equal(trades[0]!.quoteSize, 37_462_797_176n);
  assert.equal(trades[0]!.price, 37_462_797_176 / Number(buyEvent.baseAmountOut));
  assert.equal(Object.hasOwn(trades[0]!, "walletQuoteSize"), false);
});

test("synthetic fee and layout changes withhold only the wallet amount", () => {
  for (const [hex, original] of [
    [AMM_CAPTURE.sellEventHex, decodeSell(options).trades[0]!],
    [AMM_BUY_CAPTURE.buyEventHex, decodeBuy(options).trades[0]!],
  ] as const) {
    // Both events end with the same fields from cashback onwards.
    const cashback = Buffer.from(hex, "hex");
    cashback.writeBigUInt64LE(1n, cashback.length - 81);
    const transfer = Buffer.from(hex, "hex");
    transfer.writeBigUInt64LE(1n, transfer.length - 8);
    const decode = original.side === "buy" ? decodeBuyEvent : decodeSellEvent;
    assert.equal(decode(cashback).cashback, 1n);
    assert.equal(decode(transfer).quoteTransferFee, 1n);
    const logMessages = syntheticAmmTrace.frame(
      logFor(cashback.toString("hex")), logFor(transfer.toString("hex")), logFor(hex + "01"), logFor(hex),
    );
    const result = decodePumpswapTransaction({ meta: { err: null, logMessages } }, options);
    assert.equal(result.extendedUnknown.events, 1);
    assert.equal(result.trades.length, 4);
    for (const trade of result.trades.slice(0, 3)) {
      assert.equal(Object.hasOwn(trade, "walletQuoteSize"), false);
      assert.equal(trade.price, original.price);
      assert.equal(trade.quoteSize, original.quoteSize);
    }
    assert.deepEqual(result.trades[3], original);
  }
});

test("synthetic sell proceeds must be positive and within gross output", () => {
  for (const amount of [0n, sellEvent.quoteAmountOut + 1n]) {
    const bytes = Buffer.from(AMM_CAPTURE.sellEventHex, "hex");
    bytes.writeBigUInt64LE(amount, 8 + 13 * 8);
    assert.equal(decodeSellEvent(bytes).userQuoteAmountOut, amount);
    const logMessages = syntheticAmmTrace.frame(logFor(bytes.toString("hex")));
    const { trades } = decodePumpswapTransaction({ meta: { err: null, logMessages } }, options);
    assert.equal(trades[0]?.quoteSize, 8_415_430_628n);
    assert.equal(Object.hasOwn(trades[0]!, "walletQuoteSize"), false);
  }
});

test("an unknown pool is counted, never guessed into a trade", async (t) => {
  const result = decodePumpswapTransaction(
    { meta: { logMessages: syntheticAmmTrace.frame(logFor(AMM_CAPTURE.sellEventHex)), err: null } },
    { mintsForPool: () => undefined },
  );
  assert.equal(result.trades.length, 0);
  assert.equal(result.unknownPools, 1);

  await t.test("a pool resolved to one mint is counted as unoriented, never guessed into a trade", () => {
    const answers: unknown[] = [
      MINT, // the old single-mint answer
      { baseMint: MINT },
      { baseMint: MINT, quoteMint: "" },
      { baseMint: MINT, quoteMint: MINT },
      { baseMint: 7, quoteMint: WSOL },
      // SOL-base answers that are not two distinct, exact mints. A padded wrapped-SOL mint is not
      // recognised as money, so reading it would take the SOL side for the token: an inverted trade.
      { baseMint: WSOL },
      { baseMint: WSOL, quoteMint: WSOL },
      { baseMint: " " + WSOL, quoteMint: MINT },
      { baseMint: WSOL + "\n", quoteMint: MINT },
    ];
    for (const answer of answers) {
      const result = decodeSell({ mintsForPool: () => answer as ReturnType<DecodePumpswapOptions["mintsForPool"]> });
      assert.deepEqual(result.trades, []);
      assert.equal(result.unorientedPools, 1);
      assert.equal(result.unknownPools, 0);
    }
    assert.equal(decodeSell(options).unorientedPools, 0);
  });

  await t.test("a caller still passing the single-mint resolver is told, not silently mis-indexed", () => {
    const legacy = { mintForPool: () => MINT } as unknown as DecodePumpswapOptions;
    assert.throws(() => decodeSell(legacy), TypeError);
  });
});

test("a reverted transaction reports the revert and yields nothing", () => {
  const result = decodePumpswapTransaction(
    { meta: { logMessages: syntheticAmmTrace.frame(logFor(AMM_CAPTURE.sellEventHex)), err: { x: 1 } } },
    options,
  );
  assert.deepEqual(result.trades, []);
  assert.equal(result.reverted, true);
});

test("a truncated payload is counted, not thrown", () => {
  const truncated = logFor(AMM_CAPTURE.sellEventHex).slice(0, 120);
  const result = decodePumpswapTransaction({ meta: { logMessages: syntheticAmmTrace.frame(truncated), err: null } }, options);
  assert.equal(result.trades.length, 0);
  assert.ok(result.unreadable >= 1);
});

test("the wire format is reported for parity with the pump.fun decoder", () => {
  const v1 = new Uint8Array(1 + 64 + 4);
  v1[0] = 1;
  v1[65] = 0x81;
  const result = decodePumpswapTransaction(
    { meta: { logMessages: syntheticAmmTrace.frame(logFor(AMM_CAPTURE.sellEventHex)), err: null }, transactionBase64: Buffer.from(v1).toString("base64") },
    options,
  );
  assert.equal(result.versionChecked, true);
  assert.equal(result.version, 1);
  // the event still decodes: what v1 changes is account resolution, not the event payload
  assert.equal(result.trades.length, 1);

  const noBytes = decodePumpswapTransaction({ meta: { logMessages: [], err: null } }, options);
  assert.equal(noBytes.versionChecked, false);
  assert.equal(noBytes.version, null);
});

test("missing meta or logs is empty", () => {
  assert.deepEqual(decodePumpswapTransaction({}, options).trades, []);
  assert.deepEqual(decodePumpswapTransaction({ meta: null }, options).trades, []);
  assert.deepEqual(decodePumpswapTransaction({ meta: { err: null } }, options).trades, []);
});

test("AUD-068: an unframed data fragment is reported as unattributed", () => {
  const result = decodePumpswapTransaction({ meta: { logMessages: ["Program data: AAAA"], err: null } }, options);
  assert.deepEqual(result.trades, []);
  assert.equal(result.unattributed, 1);
  assert.equal(result.unreadable, 0);
});
