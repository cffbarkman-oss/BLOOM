import { test } from "node:test";
import assert from "node:assert/strict";
import {
  computeWaterfall, consumeConsent, isConsentValid, NotImplementedError,
} from "../src/index.js";
import type { ConsentContext, FeeSheetObservation, QuoteRequest } from "../src/index.js";
import { syntheticConsentRecord } from "./fixtures/consent.synthetic.js";

test("fee waterfall computation throws the explicit frontier error even for a complete request", () => {
  const { quote } = syntheticConsentRecord().context;
  assert.throws(() => computeWaterfall({
    action: quote.action, asset: quote.asset, recipient: quote.recipient, route: quote.route,
    requestedAmount: quote.minimumReceipt, idempotencyKey: quote.idempotencyKey,
  }, { status: "observed", sheet: {
    id: "synthetic-sheet", version: "synthetic-version", evidenceReference: "synthetic-evidence",
  } }), error => error instanceof NotImplementedError && error.message === "TODO(frontier)");
});

test("consent consumption throws the explicit frontier error without modifying the record", () => {
  const { context } = syntheticConsentRecord();
  const before = structuredClone(context);
  assert.throws(() => consumeConsent(context),
    error => error instanceof NotImplementedError && error.message === "TODO(frontier)");
  assert.deepEqual(context, before);
});

test("even a complete-looking synthetic consent is denied and missing evidence is also denied", () => {
  const { context } = syntheticConsentRecord();
  assert.equal(isConsentValid(context), false);
  assert.equal(isConsentValid({
    ...context, consent: "unknown", attemptsUsed: "unknown", debitSoFar: "unknown",
    priorGateRejections: "unknown",
  }), false);
});

test("fee waterfall remains unimplemented for unknown and unavailable fee sheets without changing supplied data", () => {
  const { quote } = syntheticConsentRecord().context;
  const request: QuoteRequest = {
    action: quote.action, asset: quote.asset, recipient: quote.recipient, route: quote.route,
    requestedAmount: { ...quote.minimumReceipt, units: (1n << 100n) + 1n },
    idempotencyKey: quote.idempotencyKey,
  };
  const observations: FeeSheetObservation[] = [
    { status: "unknown" },
    { status: "unavailable", reason: "synthetic sheet unavailable" },
  ];
  const beforeRequest = structuredClone(request);
  for (const observation of observations) {
    const beforeObservation = structuredClone(observation);
    assert.throws(() => computeWaterfall(request, observation),
      error => error instanceof NotImplementedError && error.message === "TODO(frontier)");
    assert.deepEqual(observation, beforeObservation);
    assert.deepEqual(request, beforeRequest);
  }
});

test("each independently unknown consent evidence field leaves both consent stubs fail-closed", () => {
  const { context } = syntheticConsentRecord();
  const contexts: ConsentContext[] = [
    { ...context, consent: "unknown" },
    { ...context, attemptsUsed: "unknown" },
    { ...context, debitSoFar: "unknown" },
    { ...context, priorGateRejections: "unknown" },
  ];
  for (const candidate of contexts) {
    const before = structuredClone(candidate);
    assert.equal(isConsentValid(candidate), false);
    assert.throws(() => consumeConsent(candidate),
      error => error instanceof NotImplementedError && error.message === "TODO(frontier)");
    assert.deepEqual(candidate, before);
  }
});

test("repeated consent stub calls with synthetic unconsumed or consumed data never change its use state", () => {
  const { context } = syntheticConsentRecord();
  if (context.consent === "unknown") assert.fail("expected synthetic consent record");
  const consumed: ConsentContext = {
    ...context, consent: { ...context.consent, use: { status: "consumed", consumedAt: context.now } },
  };
  for (const candidate of [context, consumed]) {
    const before = structuredClone(candidate);
    for (let attempt = 0; attempt < 3; attempt++) {
      assert.equal(isConsentValid(candidate), false);
      assert.throws(() => consumeConsent(candidate),
        error => error instanceof NotImplementedError && error.message === "TODO(frontier)");
      assert.deepEqual(candidate, before);
    }
  }
});

test("all-in fee waterfall composition, applicability and exact fractional rounding (Q03)", { todo: "TODO(frontier)" }, () => {});
test("consent is bound to the reviewed quote hash", { todo: "TODO(frontier)" }, () => {});
test("consent is bound to the explicit account and action scope", { todo: "TODO(frontier)" }, () => {});
test("consent and quote expiry are enforced", { todo: "TODO(frontier)" }, () => {});
test("consent can authorize at most a single use atomically", { todo: "TODO(frontier)" }, () => {});
test("a change of economic terms forces fresh review", { todo: "TODO(frontier)" }, () => {});
test("a change of recipient forces fresh review", { todo: "TODO(frontier)" }, () => {});
test("a consumed consent cannot be reused", { todo: "TODO(frontier)" }, () => {});
test("a retry past the aggregate attempt or debit bound is refused", { todo: "TODO(frontier)" }, () => {});
test("a support case grants no trading authority", { todo: "TODO(frontier)" }, () => {});
test("a subscription grants no trading authority", { todo: "TODO(frontier)" }, () => {});
test("a wallet connection grants no trading authority", { todo: "TODO(frontier)" }, () => {});
