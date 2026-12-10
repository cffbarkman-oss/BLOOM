import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { FrontierPendingError } from "@bark/frontier";
import { approvePayment, executePayment } from "../src/index.js";
import { paymentFixture } from "./fixtures/payment.synthetic.js";

test("support approval always reports its typed frontier boundary", () => {
  fc.assert(fc.property(fc.nat(), suffix => {
    const proposed = structuredClone(paymentFixture.proposed);
    const approval = { ...paymentFixture.approved.approval, actorId: "reviewer-" + suffix };
    const before = structuredClone({ proposed, approval });
    assert.throws(() => approvePayment(proposed, approval), error => {
      assert.ok(error instanceof FrontierPendingError);
      assert.equal(error.item, "F15");
      assert.equal(error.site, "@bark/support.approvePayment");
      assert.equal(error.question, "Q06");
      return true;
    });
    assert.deepEqual({ proposed, approval }, before);
  }), { seed: 501030, numRuns: 200 });
});

test("support execution always reports its typed frontier boundary", () => {
  fc.assert(fc.property(fc.nat(), suffix => {
    const approved = structuredClone(paymentFixture.approved);
    const execution = { ...paymentFixture.executed.execution, actorId: "executor-" + suffix };
    const before = structuredClone({ approved, execution });
    assert.throws(() => executePayment(approved, execution), error => {
      assert.ok(error instanceof FrontierPendingError);
      assert.equal(error.item, "F15");
      assert.equal(error.site, "@bark/support.executePayment");
      assert.equal(error.question, "Q06");
      return true;
    });
    assert.deepEqual({ approved, execution }, before);
  }), { seed: 501031, numRuns: 200 });
});
