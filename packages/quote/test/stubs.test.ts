import { test } from "node:test";
import assert from "node:assert/strict";
import {
  computeWaterfall, consumeConsent, isConsentValid, NotImplementedError,
} from "../src/index.js";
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
