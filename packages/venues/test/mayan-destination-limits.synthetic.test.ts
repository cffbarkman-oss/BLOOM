import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeBase58 } from "@bark/solana";
import type { BridgeTrade } from "../src/bridge-trade.js";
import { readMayanSwiftReply } from "../src/mayan-swift-quote.js";

// SYNTHETIC trades and replies. All test amounts start in base units.
const solana = {
  chain: "solana", bits: 64n, decimals: 9,
  wallet: encodeBase58(new Uint8Array(32).fill(1)),
  token: encodeBase58(new Uint8Array(32).fill(2)),
  swift: "mayan34VedncxdK2XobtvWFDXQASUTBXhUVzt2kKgny",
} as const;
const base = {
  chain: "base", bits: 256n, decimals: 18,
  wallet: "0x" + "ab".repeat(20),
  token: "0x" + "cd".repeat(20),
  swift: "0x40ffe85a28dc9993541449464d7529a922142960",
} as const;

function token(asset: typeof solana | typeof base, decimals: number) {
  return asset.chain === "solana"
    ? { wChainId: 1, decimals, mint: asset.token }
    : { wChainId: 30, decimals, contract: asset.token };
}

/** Place the decimal point without rounding through a JavaScript number. */
function wire(units: bigint, decimals: number): unknown {
  const digits = units.toString().padStart(decimals + 1, "0");
  const text = decimals === 0 ? digits : digits.slice(0, -decimals) + "." + digits.slice(-decimals);
  return (JSON as unknown as { rawJSON(value: string): unknown }).rawJSON(text);
}

type Offer = readonly [expected: bigint, minimum: bigint];

function overflow(index: number) {
  return { ok: false, reason: "malformed", field: "body.quotes[" + index + "].expectedAmountOut" };
}

for (const [from, to] of [[base, solana], [solana, base]] as const) {
  const max = (1n << to.bits) - 1n;
  const label = "Mayan Swift to " + to.chain + " u" + to.bits;

  function read(decimals: number, ...offers: Offer[]) {
    const trade: BridgeTrade = {
      sourceChain: from.chain, sourceToken: from.token, sourceDecimals: 6,
      destinationChain: to.chain, destinationToken: to.token, destinationDecimals: decimals,
      owner: from.wallet, recipient: to.wallet, amount: 1_000_000n, slippageBps: 50, minReceive: 1n,
    };
    const quotes = offers.map(([expected, minimum]) => ({
      type: "SWIFT", swiftVersion: "V2", swiftAuctionMode: 2, gasless: false, gasDrop: 0,
      fromChain: from.chain, toChain: to.chain, fromToken: token(from, 6), toToken: token(to, decimals),
      effectiveAmountIn64: String(trade.amount), slippageBps: trade.slippageBps,
      swiftMayanContract: from.swift, submitRelayerFee64: "0", referrerBps: 0, deadline64: "200",
      expectedAmountOut: wire(expected, decimals),
      minAmountOut: wire(minimum, decimals),
      minReceived: wire(minimum, decimals),
    }));
    return readMayanSwiftReply({ status: 200, body: JSON.stringify({ quotes }) }, trade, 100);
  }

  test(label + " accepts the exact maximum", () => {
    for (const decimals of [0, 8]) {
      const result = read(decimals, [max, max]);
      assert.ok(result.ok);
      const { expectedReceive, orderMinimum, minReceive } = result.quote;
      assert.deepEqual([expectedReceive, orderMinimum, minReceive], [max, max, max]);
    }
  });

  test(label + " refuses one extra unit", () => {
    for (const decimals of [0, 8]) {
      assert.deepEqual(read(decimals, [max + 1n, max]), overflow(0));
    }
  });

  test(label + " ranks adjacent estimates exactly", () => {
    const result = read(8, [max - 1n, max - 1n], [max, max - 1n]);
    assert.ok(result.ok);
    assert.equal(result.quote.expectedReceive, max);
    assert.equal(result.quote.minReceive, max - 1n);
  });

  test(label + " refuses a losing overflow quote", () => {
    const winner: Offer = [max, max];
    const loser: Offer = [max + 1n, max - 1n];
    assert.deepEqual(read(8, winner, loser), overflow(1));
    assert.deepEqual(read(8, loser, winner), overflow(0));
  });

  test(label + " applies the limit after Swift rounding", () => {
    const step = 10n ** BigInt(to.decimals - 8);
    const last = max / step * step;
    const next = last + step;
    assert.ok(next - 1n > max);
    const result = read(to.decimals, [next - 1n, last]);
    assert.ok(result.ok);
    assert.equal(result.quote.expectedReceive, last);
    assert.deepEqual(read(to.decimals, [next, last]), overflow(0));
  });
}
