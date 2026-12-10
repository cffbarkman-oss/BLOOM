import assert from "node:assert/strict";
import test from "node:test";
import { openSimulation } from "../src/session.js";
import { claim, collection, earning, grant, matrix, policy, price } from "./fixtures.synthetic.js";

test("payout reservation, replay, batch, expense and handoff each recheck the matrix", () => {
  let live = false;
  const s = openSimulation(policy(), () => 1n, (...args) => live ? matrix(...args) : undefined);
  const r = claim(1n), g = grant(r);
  s.accrue(earning(1n));
  s.collect(collection(1n));
  const before = s.snapshot();
  assert.equal(s.canClaim(r, price, g), false);
  assert.throws(() => s.reserve(r, price, g), /matrix-unapproved/);
  assert.throws(() => s.reserveBatch([{ request: r, price, grant: g }]), /matrix-unapproved/);
  assert.throws(() => s.reserveExpenses("synthetic-expense"), /matrix-unapproved/);
  assert.deepEqual(s.snapshot(), before);
  live = true;
  s.reserve(r, price, g);
  const reserved = s.snapshot();
  live = false;
  assert.throws(() => s.reserve(r, price, g), /matrix-unapproved/);
  assert.throws(() => s.handoff(r, price, g), /matrix-unapproved/);
  assert.deepEqual(s.snapshot(), reserved);
  live = true;
  s.handoff(r, price, g);
});
