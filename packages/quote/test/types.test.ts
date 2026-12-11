import { test } from "node:test";
import assert from "node:assert/strict";
import * as quoteApi from "@bark/quote";
import type {
  AssetAmount, AssetIdentity, Consent, ConsentScope, CostSplit, Disclosure,
  DisclosureData, ExactFraction, FeeSheetObservation, FeeWaterfall, Quote,
  QuoteObservation, SyntheticQuoteRecord,
} from "@bark/quote";
import { syntheticQuote, syntheticQuoteRecord } from "./fixtures/quote.synthetic.js";

// Not invoked: these negative type assertions are checked by the package build.
function moneyAndEvidenceContracts(amount: AssetAmount, fees: FeeWaterfall, costs: CostSplit): void {
  // @ts-expect-error amounts are bigint base units, not display numbers
  const numericAmount: AssetAmount = { ...amount, units: 0 };
  // @ts-expect-error asset decimals must be explicit
  const missingDecimals: AssetIdentity = { chain: "synthetic-chain", assetId: "synthetic-token" };
  // @ts-expect-error exact fraction denominators must remain bigint
  const numericFraction: ExactFraction = { numerator: 1n, denominator: 3 };
  const { restrictedSupport: _support, ...partialFees } = fees;
  // @ts-expect-error a missing fee category is distinct from explicit unknown
  const missingFee: FeeWaterfall = partialFees;
  const { recoverableReserve: _reserve, ...partialCosts } = costs;
  // @ts-expect-error reserve cannot be omitted from the separate cost split
  const missingCost: CostSplit = partialCosts;
  // @ts-expect-error unavailable evidence requires an explicit reason
  const incompleteSheet: FeeSheetObservation = { status: "unavailable" };
  // @ts-expect-error observed quote data cannot be absent
  const missingQuote: QuoteObservation = { status: "observed" };
  void [numericAmount, missingDecimals, numericFraction, missingFee, missingCost, incompleteSheet, missingQuote];
}

function disclosureAndConsentContracts(creation: Extract<Quote, { action: "create" }>,
  other: Extract<Quote, { action: Exclude<Quote["action"], "create"> }>, consent: Consent): void {
  const { payer: _payer, ...partialCreation } = creation;
  // @ts-expect-error creation must have an explicit payer
  const missingPayer: DisclosureData = partialCreation;
  const { aggregateRetryBound: _bound, ...otherDisclosure } = other;
  // @ts-expect-error quote retry bound is required for noncreation quotes too
  const missingBound: Quote = otherDisclosure;
  // @ts-expect-error even complete quote data has not undergone disclosure construction
  const unbranded: Disclosure = creation;
  // @ts-expect-error a subscription is not a quote-review scope
  const subscription: ConsentScope = { ...consent.scope, kind: "subscription" };
  // @ts-expect-error consumed state includes the consumption timestamp
  const partialConsent: Consent = { ...consent, use: { status: "consumed" } };
  // @ts-expect-error synthetic observations must be explicitly labelled
  const unlabelled: QuoteObservation = { status: "synthetic", quote: creation };
  // @ts-expect-error non-true labels cannot represent a synthetic fixture
  const falseLabel: SyntheticQuoteRecord = { synthetic: false, quote: creation };
  void [missingPayer, missingBound, unbranded, subscription, partialConsent, unlabelled, falseLabel];
}

test("public quote entrypoint and compiled contracts preserve distinct monetary, review and observation types", () => {
  assert.equal(typeof moneyAndEvidenceContracts, "function");
  assert.equal(typeof disclosureAndConsentContracts, "function");
  for (const name of ["createDisclosure", "validateDisclosure", "canonicalJson", "quoteHash",
    "FakeQuoteSource", "computeWaterfall", "consumeConsent", "isConsentValid",
    "NotImplementedError", "DisclosureValidationError"] as const) {
    assert.equal(typeof quoteApi[name], "function", name);
  }
});

test("noncreation disclosure can omit creation-only fields while a synthetic source quote retains its retry bound", async () => {
  const { payer: _payer, gas: _gas, reserve: _reserve, minimums: _minimums,
    aggregateRetryBound, ...common } = syntheticQuote();
  const data: DisclosureData = { ...common, action: "buy" };
  const reviewed: Disclosure = quoteApi.createDisclosure(data);
  assert.deepEqual(reviewed, data);
  assert.equal(Object.hasOwn(reviewed, "aggregateRetryBound"), false);
  const quote: Quote = { ...data, aggregateRetryBound };
  const record: SyntheticQuoteRecord = { synthetic: true, quote };
  const source = new quoteApi.FakeQuoteSource([record]);
  const observation = await source.getQuote({
    action: quote.action, recipient: quote.recipient, asset: quote.asset, route: quote.route,
    requestedAmount: quote.minimumReceipt, idempotencyKey: quote.idempotencyKey,
  });
  assert.deepEqual(observation, { status: "synthetic", ...record });
  if (observation.status !== "synthetic") assert.fail("expected synthetic observation");
  assert.deepEqual(observation.quote.aggregateRetryBound, syntheticQuoteRecord.quote.aggregateRetryBound);
});
