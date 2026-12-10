import assert from "node:assert/strict";
import test from "node:test";
import { opening, quote, stateAt, discloseIntegerInitialization, type CurveConfig } from "../src/f1.js";

const config: CurveConfig = {
  maxSupply: 15n, saleInventory: 12n, teamTokens: 0n,
  netPoolTokens: 3n, grossPoolTokens: 3n, netQuoteTarget: 9n,
  feeBps: [0n, 0n, 0n, 0n],
};

test("F1 §4 rejects infeasible calibration and unsupported inputs", () => {
  assert.throws(() => opening({ ...config, saleInventory: 3n, maxSupply: 6n }));
  assert.throws(() => opening({ ...config, grossPoolTokens: 2n, maxSupply: 14n }));
  assert.throws(() => opening({ ...config, maxSupply: 16n }));
  assert.throws(() => opening({ ...config, netQuoteTarget: 0n }));
  assert.throws(() => opening({ ...config, feeBps: [10_000n, 0n, 0n, 0n] }));
  assert.throws(() => opening({ ...config, feeBps: [0n, 0n, 0n, -1n] }));
  assert.throws(() => discloseIntegerInitialization(config, { tokenReserve: 12n, quoteReserve: 3n }));
  assert.throws(() => stateAt(config, 13n, 9n));
  assert.throws(() => stateAt(config, 9n, 3n));
  const state = opening(config);
  for (const amount of [-1n, 0n]) {
    assert.equal(quote(config, state, { side: "buy", mode: "exact-in", amount }).status, "refused");
  }
  assert.equal(quote(config, { ...state, backing: 1n }, { side: "buy", mode: "exact-in", amount: 1n }).status, "refused");
  assert.equal(quote(config, state, { side: "buy", mode: "exact-out", amount: 13n }).status, "refused");
  assert.equal(quote(config, state, { side: "sell", mode: "exact-out", amount: 1n }).status, "refused");
});
