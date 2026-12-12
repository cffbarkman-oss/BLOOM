import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOrder } from "@bark/venues";
import { renderOrder } from "../src/providers.js";

const fixture = { synthetic: true, profile: "test", lastValidBlockHeight: "42", otherAmountThreshold: "101",
  inputMint: "input", outputMint: "output", swapMode: "ExactIn" };

test("AUD-102 displays the inclusive validity boundary and unknown expiry", () => {
  const order = parseOrder(fixture);
  assert.match(renderOrder(order, 41n), /1 blocks left/);
  assert.match(renderOrder(order, 42n), /0 blocks left/);
  assert.match(renderOrder(order, 43n), /EXPIRED/);
  assert.match(renderOrder(parseOrder({}), 1n), /expiry +unknown/);
});

test("AUD-103 displays the threshold in its own mint for both modes", () => {
  assert.match(renderOrder(parseOrder(fixture), null), /min out +101 base units of output/);
  assert.match(renderOrder(parseOrder({ ...fixture, swapMode: "ExactOut" }), null), /max in +101 base units of input/);

  // CLAUDE-web-embed-cli-004: a value the order does not report prints as unknown, never as zero.
  const empty = renderOrder(parseOrder({}), null);
  for (const line of ["in         unknown", "out        unknown", "slippage bound unknown", "impact     unknown", "  network       unknown",
    "  priority      unknown", "  rent          unknown", "  fee subtotal  unknown (not reported: network, priority, rent)",
    "  native-funded taker balance  unknown", "  platform fee  unknown", "expiry     unknown"]) {
    assert.ok(empty.split("\n").includes(line), line);
  }
  assert.doesNotMatch(empty, /\d/);
  // A missing mode is not ExactIn, and a missing threshold, mint or slippage stays unknown inside the bound.
  assert.match(renderOrder(parseOrder({ ...fixture, swapMode: undefined }), null), /^slippage bound unknown$/m);
  assert.match(renderOrder(parseOrder({ ...fixture, otherAmountThreshold: undefined }), null), /^min out +unknown \(slippage unknown\)$/m);
  assert.match(renderOrder(parseOrder({ ...fixture, outputMint: undefined, slippageBps: 50 }), null), /^min out +101 base units of unknown mint \(slippage 50 bps\)$/m);
  // One unknown part marks the subtotal; the known parts still print, and an observed zero is a zero.
  const partial = renderOrder(parseOrder({ ...fixture, signatureFeeLamports: 5000, prioritizationFeeLamports: 0, feeBps: 0, priceImpact: 0 }), null);
  assert.match(partial, /^ {2}network +0\.000005000 SOL$/m);
  assert.match(partial, /^ {2}priority +0\.000000000 SOL$/m);
  assert.match(partial, /^ {2}rent +unknown$/m);
  assert.match(partial, /^ {2}fee subtotal +unknown \(not reported: rent\)$/m);
  assert.match(partial, /^ {2}platform fee +0 bps$/m);
  assert.match(partial, /^impact +0\.00%$/m);
  assert.match(renderOrder(parseOrder({ ...fixture, signatureFeeLamports: 5000, prioritizationFeeLamports: 185, rentFeeLamports: 15, feeBps: 10 }), null),
    /^ {2}priority +0\.000000185 SOL\n {2}rent +0\.000000015 SOL\n {2}fee subtotal +0\.000005200 SOL\n.*\n {2}platform fee +10 bps in unknown mint$/m);

  // CLAUDE-web-embed-cli-001 (route hops): each hop amount uses its own asset's precision. SOL has
  // nine decimals; any other mint prints exact base units with the mint instead of assumed decimals.
  const sol = "So11111111111111111111111111111111111111112";
  const usdc = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
  const hops = renderOrder(parseOrder({ ...fixture, routePlan: [
    { percent: 100, swapInfo: { label: "D", inputMint: sol, outputMint: usdc, inAmount: "1000000000", outAmount: "150000000" } },
    { percent: 3.44, swapInfo: { label: "E", inputMint: usdc, outputMint: sol, inAmount: "34373", outAmount: "34373" } },
    { swapInfo: { label: "F\u001b[2K", inputMint: usdc } },
    {},
  ] }), null).split("\n");
  assert.deepEqual(hops.slice(hops.indexOf("hops") + 1), [
    "  100.00%  D  1.000000000 SOL -> 150000000 base units of " + usdc + " (precision unknown)",
    "  3.44%  E  34373 base units of " + usdc + " (precision unknown) -> 0.000034373 SOL",
    "  unknown share  F\ufffd[2K  unknown amount of " + usdc + " -> unknown amount of unknown mint",
    "  unknown share  unknown  unknown amount of unknown mint -> unknown amount of unknown mint",
  ]);
});
