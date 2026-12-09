// CLAUDE-wallet-authority-002: the F9 gate never observes the network fee. `fee` is whatever the
// consent row says, and the cap check is `amount + c.fee > c.maxDebit` using that same number. A
// consent that states a fee of zero and a cap equal to the transfer amount is accepted and the wire
// is dispatched, although a one-signature Solana transaction always debits a fee on top of the
// transfer (5000 lamports at the base rate), so the consented cap is exceeded on any real cluster.
//
// On 74c3c9a5 both original tests FAILED. With fix(review-programs-wallet) the host must supply
// `observeFee` (the cluster's quote for the exact message) and the gate refuses unless that
// observation exists, equals the reviewed fee and fits under the cap, at every stage.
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

async function attempt(change = () => {}, override = {}) {
  const s = scenario("legacy", override);
  try {
    change(s);
    await rehearse(s.host, s.store, s.unsigned);
    return { refused: null, ...s.state };
  } catch (error) {
    return { refused: error.message, ...s.state };
  } finally { s.clean(); }
}

test("a matching observation passes and is read again at every stage", async () => {
  const result = await attempt();
  assert.deepEqual([result.refused, result.signs, result.simulations, result.dispatches, result.feeReads], [null, 1, 1, 1, 4]);
});

test("a missing, failing, unknown or malformed fee observation refuses before signing", async () => {
  const faults = {
    "no port": s => { delete s.host.observeFee; },
    "port throws": s => { s.host.observeFee = async () => { throw Error("RPC down"); }; },
    "null (unknown)": s => { s.state.networkFee = null; },
    "undefined": s => { s.host.observeFee = async () => undefined; },
    "number, not bigint": s => { s.host.observeFee = async () => 5000; },
    "negative": s => { s.host.observeFee = async () => -1n; },
    "echo of the consent row": s => { s.host.observeFee = async () => String(s.c.fee); },
  };
  for (const [name, fault] of Object.entries(faults)) {
    const result = await attempt(fault);
    assert.equal(result.refused, "Network fee unobserved or outside consent", name);
    assert.deepEqual([result.signs, result.simulations, result.dispatches], [0, 0, 0], name);
  }
});

test("an observed fee above or below the reviewed fee refuses, even with headroom under the cap", async () => {
  for (const networkFee of [5001n, 10000n, 4999n, 0n]) {
    const result = await attempt(s => { s.state.networkFee = networkFee; }, { maxDebit: 1_000_000n });
    assert.equal(result.refused, "Network fee unobserved or outside consent", String(networkFee));
    assert.equal(result.signs, 0);
  }
});

test("the cap is held against the observed fee", async () => {
  // The consent states the true fee but caps the debit one lamport short of amount + fee.
  const short = await attempt(() => {}, { maxDebit: 90n + 5000n - 1n });
  assert.notEqual(short.refused, null);
  assert.equal(short.signs, 0);
  const exact = await attempt(() => {}, { maxDebit: 90n + 5000n });
  assert.equal(exact.refused, null);
});

test("a fee that moves after the wallet signed stops the attempt before simulation and dispatch", async () => {
  const result = await attempt(s => {
    const sign = s.feature.signTransaction;
    s.feature.signTransaction = async input => { const reply = await sign(input); s.state.networkFee = 10000n; return reply; };
  });
  assert.equal(result.refused, "Network fee unobserved or outside consent");
  assert.deepEqual([result.signs, result.simulations, result.dispatches], [1, 0, 0]);
});
