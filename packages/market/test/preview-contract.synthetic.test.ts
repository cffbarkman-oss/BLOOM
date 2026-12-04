import assert from "node:assert/strict";
import { test } from "node:test";
import { RouteQuoteService } from "../src/index.js";
import { marketCopy } from "../src/data.js";
import { quoteObservation, synthetic as fixture, tools } from "./fixtures/domain.synthetic.js";

test("market preview fee, expiry and route-step schemas contain only venue fields", async () => {
  const preview = await new RouteQuoteService({ quote: async () => quoteObservation() }, tools).preview(fixture.request);
  assert.deepEqual(Object.keys(preview.fees).sort(), [
    "feeBps", "feeMint", "prioritizationFeeLamports", "rentFeeLamports", "signatureFeeLamports",
  ]);
  assert.deepEqual(Object.keys(preview.expiry).sort(), ["expiresAt", "lastValidBlockHeight"]);
  const steps = preview.quote.routePlan.value;
  assert.ok(steps?.length);
  assert.deepEqual(Object.keys(steps[0]!).sort(), [
    "ammKey", "inAmount", "inputMint", "label", "outAmount", "outputMint", "percent", "updateContextSlot",
  ]);
  // Preserve the venue's already-expired observation, never extend it or
  // introduce a current/valid conclusion. Fee/expiry metadata is not consent.
  assert.equal(preview.expiry.expiresAt.value, fixture.context.observedAt - 1);
  assert.equal(preview.fees.rentFeeLamports.value, null);
  assert.equal(preview.fees.rentFeeLamports.state, "unknown");
  assert.deepEqual(Object.keys(preview).sort(), ["coverage", "expiry", "fees", "kind", "quote", "request", "state"]);
});

test("market response boundary excludes placement and approval metadata", () => {
  for (const field of ["safe", "verified", "trusted", "paidPlacement", "paid_placement", "sponsoredRank"]) {
    assert.throws(() => marketCopy({ synthetic: true, observation: { [field]: true } }), /disallowed field/);
  }
});
