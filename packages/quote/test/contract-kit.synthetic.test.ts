import { test } from "node:test";
import assert from "node:assert/strict";
import { FrontierPendingError } from "@bark/frontier";
import { computeWaterfall, consumeConsent, isConsentValid } from "../src/stubs.js";
import type { FeeWaterfall } from "../src/types.js";
import { runContractKit } from "@bark/quote/test-kit";
import type { QuoteContractImplementation } from "@bark/quote/test-kit";

const stub = { computeWaterfall, consumeConsent, isConsentValid };

/** Intentionally wrong, synthetic scripted responses; no fee/authority logic. */
function wrong(): QuoteContractImplementation {
  return {
    computeWaterfall(request): FeeWaterfall {
      const zero = { amount: { asset: request.requestedAmount.asset, units: 0n }, exactUnits: { numerator: 0n, denominator: 1n } };
      return {
        service: zero, creator: zero, restrictedSupport: zero, venueOrLp: zero,
        provider: zero, gas: zero, bridge: zero, spreadOrImpact: zero, financing: zero,
      };
    },
    isConsentValid: () => true,
    consumeConsent(context) {
      if (context.consent === "unknown") throw new Error("wrong fake cannot return absent consent");
      return { ...context.consent, use: { status: "consumed", consumedAt: context.now } };
    },
  };
}

test("F3 contract kit reports frontier-pending for every unchanged stub case", () => {
  const results = runContractKit(stub);
  assert.equal(results.length, 53);
  assert.equal(new Set(results.map(result => result.id)).size, results.length);
  for (const result of results) {
    assert.equal(result.status, "frontier-pending", result.id);
    assert.match(result.source, /fees-and-consent\.md §5/);
  }
});

test("F3 contract kit catches scripted wrong fees, missing evidence and consent decisions", () => {
  const results = runContractKit(wrong());
  for (const id of ["waterfall-common-10001", "waterfall-common-u64-max", "waterfall-sequential-two",
    "waterfall-sheet-unknown", "consent-clock-190", "consent-hash-mismatch", "consent-scope-recipient",
    "consent-changed-recipient", "consent-consumed", "consent-unknown-debitSoFar", "consent-attempt-cap",
    "consent-retry-over-gas-cap", "consent-consume-expired"]) {
    assert.equal(results.find(result => result.id === id)?.status, "fail", id);
  }
  assert.equal(results.find(result => result.id === "waterfall-common-0")?.status, "pass");
  assert.equal(results.find(result => result.id === "waterfall-complete-rounding-inverse")?.status, "vector-needed");
  assert.equal(results.find(result => result.id === "consent-linearizable-reservation")?.status, "vector-needed");
  assert.equal(results.find(result => result.id === "consent-consume-durable-reservation")?.status, "vector-needed");
  assert.ok(results.every(result => result.status !== "frontier-pending"));
});

test("F3 contract kit does not classify a generic deny-all validator or arbitrary exceptions as the stub", () => {
  const denied = runContractKit({ ...wrong(), isConsentValid: () => false, consumeConsent: () => { throw new Error("untyped refusal"); } });
  assert.equal(denied.find(result => result.id === "consent-consume-expired")?.status, "vector-needed");
  assert.match(denied.find(result => result.id === "consent-consume-expired")?.reason ?? "", /untyped refusal/);
  assert.equal(denied.find(result => result.id === "consent-clock-before-expiry")?.status, "fail");
  for (const error of [new Error("frontier pending"), new FrontierPendingError("F4", "synthetic-foreign-site")]) {
    const results = runContractKit({ ...stub, computeWaterfall: () => { throw error; } });
    assert.equal(results.find(result => result.id === "waterfall-common-10000")?.status, "fail");
    assert.equal(results.find(result => result.id === "waterfall-complete-rounding-inverse")?.status, "fail");
  }
});

test.todo("TODO(frontier: F3) run F3 contract kit with actual synthetic fee sheets, complete review evidence and durable reservation adapter");
