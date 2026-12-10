// Review evidence for CLAUDE-money-curve-002 (medium).
// The F1 engine has no completion latch: once the sale is sold out and the net quote target is met, a sell is
// still quoted, backing falls below the target and buys reopen. EXPECTED TO FAIL at head 74c3c9a5.
// Run: node --test review-tests/money-curve/CLAUDE-money-curve-002.review.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

process.env.BARK_FRONTIER_PROFILE = "test";
const root = new URL("../../packages/", import.meta.url);
const load = (path) => import(new URL(path, root).href);

async function terminal(policyName) {
  const { createTestEngine } = await load("frontier-curve/dist/src/engine.js");
  const policies = await load("frontier-curve/dist/src/policy.js");
  const { rational } = await load("frontier-curve/dist/src/rational.js");
  // Configuration A shape at 6 decimals: 1bn max supply, 800m sale, 200m net pool tokens, 25k net quote target.
  const params = {
    maxSupply: 1000000000000000n, saleInventory: 800000000000000n, netPoolTokens: 200000000000000n,
    grossPoolTokens: 200000000000000n, teamTokens: 0n, netQuoteTarget: 25000000000n,
    tokenDecimals: 6, quoteAsset: { assetId: "synthetic-quote", decimals: 6 },
    openingPrice: rational(1n, 128000n), terminalPrice: rational(1n, 8000n),
    feeRates: { serviceBps: 60, creatorBps: 3, restrictedSupportBps: 5, poolBps: 12 },
  };
  const engine = createTestEngine(params, policies[policyName], "bounded-exact-in");
  const finalFill = engine.quote(engine.opening, "buy", "exact-out", params.saleInventory);
  return { engine, params, state: finalFill.stateAfter };
}

for (const policyName of ["ExactRationalPolicy", "ConservativeIntegerPolicy"]) {
  test(policyName + ": a completed sale refuses sells, as it already refuses buys", async () => {
    const { engine, params, state } = await terminal(policyName);
    assert.equal(state.tokensSold, params.saleInventory);
    assert.ok(state.actualQuoteReserve >= params.netQuoteTarget, "graduation backing reached");
    assert.throws(() => engine.quote(state, "buy", "exact-in", 1n), /sale closed/);
    assert.throws(() => engine.quote(state, "sell", "exact-in", 1_000_000n), RangeError,
      "sell quoted from the completed (graduation) state");
  });

  test(policyName + ": the graduation backing cannot be withdrawn through the curve after completion", async () => {
    const { engine, params, state } = await terminal(policyName);
    let after = state;
    try { after = engine.quote(state, "sell", "exact-in", params.saleInventory / 2n).stateAfter; } catch { /* refused */ }
    assert.ok(after.actualQuoteReserve >= params.netQuoteTarget,
      "backing fell from " + state.actualQuoteReserve + " to " + after.actualQuoteReserve
      + " (target " + params.netQuoteTarget + ") and tokensSold reopened to " + after.tokensSold);
  });

  // Added in fix round 1: the latch must not depend on holding the state object the completing buy returned.
  test(policyName + ": a completed sale rebuilt from (sold, backing) is closed too", async () => {
    const { engine, params, state } = await terminal(policyName);
    const rebuilt = engine.snapshot(state.tokensSold, state.actualQuoteReserve);
    for (const side of ["buy", "sell"]) for (const mode of ["exact-in", "exact-out"])
      for (const amount of [1n, 1_000_000n, params.saleInventory])
        assert.throws(() => engine.quote(rebuilt, side, mode, amount), /sale closed/);
    // The full-exit analysis has its own name, off the engine's typed surface, and never comes back from snapshot().
    assert.deepEqual(Object.keys(engine).filter(key => /exit|hypothetical/i.test(key)), []);
    const hypothetical = engine[Symbol.for("@bark/frontier-curve/hypothetical-exit")](state.actualQuoteReserve);
    const exit = engine.quote(hypothetical, "sell", "exact-in", params.saleInventory / 2n);
    assert.ok(exit.stateAfter.actualQuoteReserve < params.netQuoteTarget);
  });
}
