// CLAUDE-wallet-authority-002: the F9 gate never observes the network fee. `fee` is whatever the
// consent row says, and the cap check is `amount + c.fee > c.maxDebit` using that same number. A
// consent that states a fee of zero and a cap equal to the transfer amount is accepted and the wire
// is dispatched, although a one-signature Solana transaction always debits a fee on top of the
// transfer (5000 lamports at the base rate), so the consented cap is exceeded on any real cluster.
process.env.BARK_FRONTIER_PROFILE = "test";

import test from "node:test";
import assert from "node:assert/strict";

const { scenario } = await import("../../packages/frontier-wallet/dist/test/scenario.synthetic.js");
const { rehearse } = await import("../../packages/frontier-wallet/dist/src/gate.js");

async function run(fee) {
  // transfer amount in the fixture is 90 lamports; the cap is exactly amount + stated fee
  const s = scenario("legacy", { fee, maxDebit: 90n + fee });
  try {
    await rehearse(s.host, s.store, s.unsigned);
    return { refused: null, signs: s.state.signs, dispatches: s.state.dispatches };
  } catch (error) {
    return { refused: error.message, signs: s.state.signs, dispatches: s.state.dispatches };
  } finally { s.clean(); }
}

test("a consent whose stated fee is zero (cap == transfer amount) is refused before signing", async () => {
  const result = await run(0n);
  assert.notEqual(result.refused, null, "gate accepted fee 0 with maxDebit == amount: " + JSON.stringify(result));
  assert.equal(result.signs, 0);
  assert.equal(result.dispatches, 0);
});

test("a consent whose stated fee is below the one-signature base fee is refused before signing", async () => {
  const result = await run(4999n);
  assert.notEqual(result.refused, null, "gate accepted fee 4999 for a one-signature message: " + JSON.stringify(result));
  assert.equal(result.dispatches, 0);
});
