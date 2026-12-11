import assert from "node:assert/strict";
import test from "node:test";
import { SyntheticTermsReview } from "@bark/frontier-compliance/hooks";
import { InMemorySerializableStore } from "../src/store.js";
import { consumeConsent } from "../src/consent.js";
import { reviewQuote } from "../src/quote.js";
import { clock, consentPolicy, currentTerms, grant, request } from "./fixtures.synthetic.js";

test("F3 checks current matrix at quote, reservation commit and replay, and terms predating consent", async () => {
  const g = grant("synthetic-policy");
  assert.throws(() => reviewQuote(g.review.quote, g.review.scope, g.review.terms), /matrix-unapproved/);
  let live = false, time = 102n;
  const policy = { ...consentPolicy, acceptances: new SyntheticTermsReview(() => time),
    matrix: (...args: Parameters<typeof consentPolicy.matrix>) => live ? consentPolicy.matrix(...args) : undefined };
  const db = new InMemorySerializableStore([g], g.review.caps, clock, undefined, policy);
  const r = request(g);
  await assert.rejects(consumeConsent({ commitReservation: () => assert.fail("unapproved adapter reached"),
    replay: () => assert.fail() }, r), /matrix-unapproved/);
  await assert.rejects(db.commitReservation(r), /matrix-unapproved/);
  live = true;
  await assert.rejects(db.commitReservation(r), /terms-acceptance-required/);
  const terms = currentTerms(g.review);
  policy.acceptances.accept(g.review.scope.account, terms, terms);
  await assert.rejects(db.commitReservation(r), /terms-acceptance-required/);
  assert.equal(db.history().length, 0);
  time = 100n;
  policy.acceptances = new SyntheticTermsReview(() => time);
  policy.acceptances.accept(g.review.scope.account, terms, terms);
  assert.equal((await db.commitReservation(r)).kind, "committed");
  live = false;
  await assert.rejects(db.commitReservation(r), /matrix-unapproved/);
  await assert.rejects(db.replay(r.idempotencyKey), /matrix-unapproved/);
  assert.equal(db.history().length, 1);
});
