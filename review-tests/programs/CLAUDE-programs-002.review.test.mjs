// CLAUDE-programs-002 (medium): settlement claims form a strictly ordered hash chain and
// each claim requires the committed destination to still be a "plain" SPL account (no
// delegate, no close authority, same owner). The holder of the destination at the head of
// the chain can change that account in one SPL instruction, after which that claim returns
// 10 and every later beneficiary is blocked, although the vault is fully funded.
//
// Run: node --test review-tests/programs/CLAUDE-programs-002.review.test.mjs
// Expected on 74c3c9a5: the control test passes, the property test FAILS.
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
