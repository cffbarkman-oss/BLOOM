import assert from "node:assert/strict";
import test from "node:test";
import { FrontierPendingError } from "@bark/frontier";
import { approvePayment, executePayment } from "../src/index.js";
import { paymentFixture } from "./fixtures/payment.synthetic.js";

// payments.test.ts covers the fixture's own "-demo" actors. The refusal must not depend on who acts.
function expectPending(site: string, call: () => unknown): void {
  assert.throws(call, error => {
    assert.ok(error instanceof FrontierPendingError);
    assert.equal(error.item, "F15");
    assert.equal(error.site, "@bark/support." + site);
    assert.equal(error.question, "Q06");
    return true;
  });
}

test("support approval stays pending for an independent reviewer", () => {
  for (const suffix of [0, 1, 42, 2_147_483_647]) {
    const proposed = structuredClone(paymentFixture.proposed);
    const approval = { ...paymentFixture.approved.approval, actorId: "reviewer-" + suffix };
    const before = structuredClone({ proposed, approval });
    expectPending("approvePayment", () => approvePayment(proposed, approval));
    assert.deepEqual({ proposed, approval }, before);
  }
});

test("support execution stays pending for an independent executor", () => {
  for (const suffix of [0, 1, 42, 2_147_483_647]) {
    const approved = structuredClone(paymentFixture.approved);
    const execution = { ...paymentFixture.executed.execution, actorId: "executor-" + suffix };
    const before = structuredClone({ approved, execution });
    expectPending("executePayment", () => executePayment(approved, execution));
    assert.deepEqual({ approved, execution }, before);
  }
});
