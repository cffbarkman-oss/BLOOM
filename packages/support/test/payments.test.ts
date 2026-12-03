import assert from "node:assert/strict";
import test from "node:test";
import { approvePayment, executePayment, inMemoryCaseRepository, NotImplementedError, replayCase } from "../src/index.js";
import { baseEntry, clock, opening } from "./fixtures/case.synthetic.js";
import { paymentFixture } from "./fixtures/payment.synthetic.js";

test("approval and execution are frontier stubs even for distinct synthetic actors", () => {
  const { proposed, approved, executed } = paymentFixture;
  const before = structuredClone(paymentFixture);
  for (const operation of [
    () => approvePayment(proposed, approved.approval),
    () => executePayment(approved, executed.execution),
  ]) {
    assert.throws(operation, NotImplementedError);
    assert.throws(operation, { name: "NotImplementedError", message: "TODO(frontier)" });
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

test("TODO(frontier): proposer cannot approve", { todo: true });
test("TODO(frontier): approver cannot execute", { todo: true });
test("TODO(frontier): proposer, approver and executor are three distinct actors", { todo: true });
