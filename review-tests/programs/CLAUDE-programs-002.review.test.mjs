// CLAUDE-programs-002 (medium): settlement claims form a strictly ordered hash chain and
// each claim requires the committed destination to still be a "plain" SPL account (no
// delegate, no close authority, same owner). The holder of the destination at the head of
// the chain can change that account in one SPL instruction, after which that claim returns
// 10 and every later beneficiary is blocked, although the vault is fully funded.
//
// Run: node --test review-tests/programs/CLAUDE-programs-002.review.test.mjs
// On 74c3c9a5 the control test passed and the property test FAILED. With
// fix(review-programs-wallet) a claim needs only what the transfer needs (sealed mint,
// committed owner), and opcode 3 pays a plain account of the committed owner when the
// committed destination can no longer receive, so every test passes.
// Host model only (see host-model/host.c); not SBF or validator execution.
import assert from "node:assert/strict";
import test from "node:test";
import { scenario } from "./host-model.mjs";

test("two funded claims pay in order (control)", () => {
  const run = scenario("chain-control");
  assert.deepEqual([run.seal, run.depositSix, run.payA, run.payB], [0, 0, 0, 0]);
  assert.deepEqual([run.bank.destA, run.bank.destB, run.bank.cursor], [3, 3, 2]);
});

test("a change to the first destination account cannot block the second beneficiary", () => {
  // Same chain and funding. The first beneficiary approves a delegate on its own account.
  const run = scenario("chain-blocked");
  assert.deepEqual([run.seal, run.depositSix], [0, 0]);
  assert.equal(run.bank.destB, 3,
    "second beneficiary received " + run.bank.destB + " of 3 funded units: head claim returned " + run.payA +
    ", in-order second claim returned " + run.payB + ", skipping attempt returned " + run.payBSkippingA +
    "; vault still holds " + run.bank.vault);
});

for (const [name, change] of [["chain-closed", "closes"], ["chain-reassigned", "gives away"]]) {
  test("a first beneficiary who " + change + " the committed destination cannot block the second", () => {
    const run = scenario(name);
    assert.deepEqual([run.seal, run.depositSix], [0, 0]);
    // The committed destination cannot be paid and the cursor does not skip.
    assert.deepEqual([run.payA, run.payBBlocked], [10, 10]);
    // The fallback is bound to the sealed leaf: committed owner, destination and amount.
    assert.deepEqual([run.redirectToOtherOwner, run.redirectWrongCommitted, run.redirectAlteredAmount,
      run.redirectDelegatedFallback], [10, 11, 11, 10]);
    // Anyone can then route the head claim to a plain account of the committed owner.
    assert.deepEqual([run.redirectA, run.redirectReplay, run.payB], [0, 10, 0]);
    assert.deepEqual([run.bank.altA, run.bank.destB, run.bank.altB, run.bank.vault, run.bank.cursor, run.bank.paid],
      [3, 3, 0, 0, 2, 6]);
  });
}

test("the fallback opcode pays the committed destination while it can receive", () => {
  const run = scenario("redirect-direct");
  assert.deepEqual([run.seal, run.depositSix], [0, 0]);
  // After the last claim the head is the zero link, which no leaf hashes to.
  assert.deepEqual([run.alteredAmount, run.redirectA, run.redirectB, run.redirectPastEnd], [11, 0, 0, 11]);
  assert.deepEqual([run.bank.destA, run.bank.destB, run.bank.altA, run.bank.altB, run.bank.vault, run.bank.cursor],
    [3, 3, 0, 0, 0, 2]);
});
