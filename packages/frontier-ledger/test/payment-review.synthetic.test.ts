import assert from "node:assert/strict";
import test from "node:test";
import { OwnerDecisionPending } from "@bark/frontier-gates/decisions";
import { paymentReviewStore, approvePayment, executePayment } from "../src/payment-review.synthetic.js";

const fixture = { synthetic: true, profile: "test", amount: 10n, recipient: "fixture-payee", funding: "fixture-budget" };
const actors: Record<string, string> = { alice: "A", alias: "A", bob: "B", chris: "C" };

test("current effective principals separate assessment, preparation and review across aliases", () => {
  let revoked = false;
  const review = paymentReviewStore(fixture, token => revoked && token === "alice" ? null : actors[token] ?? null);
  assert.throws(() => review.witness(review.snapshot(), "preparation", "bob"));
  assert.throws(() => review.witness(review.snapshot(), "assessment", "unknown"));
  review.witness(review.snapshot(), "assessment", "alice");
  assert.throws(() => review.witness(review.snapshot(), "preparation", "alias"));
  review.witness(review.snapshot(), "preparation", "bob");
  for (const token of ["alias", "bob"]) assert.throws(() => review.witness(review.snapshot(), "approval", token));
  revoked = true;
  assert.throws(() => review.witness(review.snapshot(), "approval", "chris"));
  assert.throws(approvePayment, OwnerDecisionPending);
  assert.throws(executePayment, OwnerDecisionPending);
});

test("changes discard every review and racing or replayed witnesses cannot advance the proposal", async () => {
  for (const change of [{ amount: 11n }, { recipient: "elsewhere" }, { funding: "other" }]) {
    const review = paymentReviewStore(fixture, token => actors[token] ?? null);
    const initial = review.snapshot();
    review.witness(initial, "assessment", "alice");
    review.witness(review.snapshot(), "preparation", "bob");
    const prepared = review.snapshot();
    const race = await Promise.allSettled(["chris", "chris"].map(token =>
      Promise.resolve().then(() => review.witness(prepared, "approval", token))));
    assert.deepEqual(race.map(r => r.status), ["fulfilled", "rejected"]);
    assert.equal(review.snapshot().reviews.length, 3);
    review.revise(review.snapshot(), { ...fixture, ...change });
    assert.deepEqual(review.snapshot().reviews, []);
    assert.throws(() => review.witness(prepared, "approval", "chris"));
    assert.throws(() => review.witness(review.snapshot(), "approval", "chris"));
    const restarted = paymentReviewStore(review.snapshot().terms, token => actors[token] ?? null);
    assert.throws(() => restarted.witness(initial, "assessment", "alice"));
    assert.throws(() => restarted.witness(review.snapshot(), "approval", "chris"));
  }
});
