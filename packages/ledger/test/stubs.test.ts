import assert from "node:assert/strict";
import test from "node:test";
import { isFrontierPending } from "@bark/frontier";
import {
  accrue, settle, splitCreatorShare, holderWeights, canClaim, NotImplementedError,
  DEFAULT_PAYOUT_MODE, DEFAULT_CONVERSION_ENABLED, NO_FUNDING_SOURCE,
} from "@bark/ledger";
import {
  syntheticClaimRequest, syntheticEntitlement, syntheticJournal, syntheticPeriod, syntheticReference,
} from "./fixtures/records.synthetic.js";

test("money-critical operations throw the exact frontier error and never calculate", () => {
  const request = syntheticClaimRequest();
  const period = syntheticPeriod();
  const journal = syntheticJournal();
  const operations = [
    ["accrue", () => accrue(period, [journal])],
    ["settle", () => settle(request, [syntheticEntitlement()])],
    ["splitCreatorShare", () => splitCreatorShare({ asset: request.assetOwed, units: request.amount }, [])],
    ["holderWeights", () => holderWeights(period, [])],
  ] as const;
  for (const [site, op] of operations) {
    assert.throws(op, { name: "NotImplementedError", message: "TODO(frontier: F5)" });
    assert.throws(op, NotImplementedError);
    assert.throws(op, error => {
      assert.ok(isFrontierPending(error));
      assert.equal(error.item, "F5");
      assert.equal(error.site, "@bark/ledger." + site);
      assert.equal(error.question, "Q03");
      return true;
    });
  }
});

test("claim gate denies even when recorded facts or separate conversion consent exist", () => {
  const request = syntheticClaimRequest();
  assert.equal(canClaim(request, { status: "unknown" }), false);
  assert.equal(canClaim(request, { status: "unavailable", reason: "synthetic unavailable" }), false);
  assert.equal(canClaim(syntheticClaimRequest({
    conversionConsent: {
      status: "observed",
      value: { id: "synthetic-conversion-consent", claimRequestId: request.id, fromAsset: request.assetOwed,
        toAsset: { kind: "chainAsset", chain: "localnet", assetId: "synthetic-other-asset", decimals: 6 } },
      evidence: syntheticReference(),
    },
  }), { status: "observed", facts: [syntheticJournal()] }), false);
});

test("default payout is native, conversion off, and no campaign funding is available", () => {
  const request = syntheticClaimRequest();
  assert.equal(DEFAULT_PAYOUT_MODE, "native");
  assert.equal(DEFAULT_CONVERSION_ENABLED, false);
  assert.deepEqual(NO_FUNDING_SOURCE.available(request.projectId, request.assetOwed),
    { status: "disabled", asset: request.assetOwed, units: 0n });
});

test("debits equal credits per asset", { todo: "TODO(frontier: F5)" });
test("no fund class goes negative", { todo: "TODO(frontier: F5)" });
test("splits apply only to the creator's share", { todo: "TODO(frontier: F5)" });
test("a sale after accrual never reduces an earned entitlement", { todo: "TODO(frontier: F5)" });
test("replaying a claim pays once", { todo: "TODO(frontier: F5)" });
test("no ledger operation touches protected LP principal", { todo: "TODO(frontier: F5)" });
test("gross fees and restricted funds never count as operating revenue", { todo: "TODO(frontier: F5)" });
