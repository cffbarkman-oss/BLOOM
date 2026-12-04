import assert from "node:assert/strict";
import test from "node:test";
import { isFrontierPending } from "@bark/frontier";
import { approvePayment, executePayment, inMemoryCaseRepository, NotImplementedError, replayCase } from "../src/index.js";
import { baseEntry, clock, opening } from "./fixtures/case.synthetic.js";
import { paymentFixture } from "./fixtures/payment.synthetic.js";

test("approval and execution are frontier stubs even for distinct synthetic actors", () => {
  const { proposed, approved, executed } = paymentFixture;
  const before = structuredClone(paymentFixture);
  for (const [site, operation] of [
    ["approvePayment", () => approvePayment(proposed, approved.approval)],
    ["executePayment", () => executePayment(approved, executed.execution)],
  ] as const) {
    assert.throws(operation, NotImplementedError);
    assert.throws(operation, { name: "NotImplementedError", message: "TODO(frontier: F15)" });
    assert.throws(operation, error => {
      assert.ok(isFrontierPending(error));
      assert.equal(error.item, "F15");
      assert.equal(error.site, "@bark/support." + site);
      assert.equal(error.question, "Q06");
      return true;
    });
  }
  assert.deepEqual(paymentFixture, before);
});

test("payment states can be recorded only as supplied immutable data", () => {
  const repo = inMemoryCaseRepository(clock);
  repo.append(opening, 0);
  const instructions = [paymentFixture.proposed, paymentFixture.approved, paymentFixture.executed];
  for (const [i, instruction] of instructions.entries()) {
    repo.append({ ...baseEntry, id: "entry-payment-" + i, type: "payment-instruction-recorded", instruction }, i + 1);
  }
  const result = repo.get(opening.caseId)!;
  assert.deepEqual(result.paymentInstructions, instructions);
  assert.equal(result.status, "open");
  assert.deepEqual(result, replayCase(repo.history(opening.caseId)));
});

test("TODO(frontier: F15) Q06: proposer cannot approve", { todo: true });
test("TODO(frontier: F15) Q06: approver cannot execute", { todo: true });
test("TODO(frontier: F15) Q06: proposer, approver and executor are three distinct actors", { todo: true });
