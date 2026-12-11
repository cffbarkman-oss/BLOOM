import { openAlertLedger } from "../src/alerts.synthetic.js";
import assert from "node:assert/strict";
import { it } from "node:test";
import { claim, collection, earning, grant, matrix, policy, price } from "./fixtures.synthetic.js";

it("a claim alert requires current payable rights and always addresses their owner", () => {
  const { session, claimAvailableAlert } = openAlertLedger(policy(), () => 1n, matrix);
  const r = claim(1n), g = grant(r);
  session.accrue(earning(1n));
  assert.equal(claimAvailableAlert(r, price, g), null);
  session.collect(collection(1n));
  const other = { ...r, beneficiaryId: "Bob" };
  assert.equal(claimAvailableAlert(other, price, grant(other)), null);
  const injected = { ...r, type: "wallet-following", recipient: "Bob", followedWallet: "Carol" };
  const event = claimAvailableAlert(injected, price, grant(injected));
  assert.ok(event);
  assert.match(event.eventId, /^[a-f0-9]{64}$/);
  assert.deepEqual(event, { synthetic: true, profile: "test", type: "claim-available", recipient: "Alice", eventId: event.eventId });
  assert.deepEqual(claimAvailableAlert(r, price, g), event);
  session.reserve(r, price, g);
  assert.equal(claimAvailableAlert(r, price, g), null);
});

it("an expired approval suppresses a previously available claim alert", () => {
  let now = 1n;
  const { session, claimAvailableAlert } = openAlertLedger(policy(), () => now, matrix);
  const r = claim(1n), g = grant(r);
  session.accrue(earning(1n));
  session.collect(collection(1n));
  assert.ok(claimAvailableAlert(r, price, g));
  now = g.expires;
  assert.equal(claimAvailableAlert(r, price, g), null);
});
