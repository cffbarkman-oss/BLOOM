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

// CLAUDE-money-ledger-011: the seven ledger rules are not todo tests here. This recon folder
// may not import @bark/frontier-ledger (frontier-boundary gate), and five of the rules already
// have direct tests against the F5 synthetic sessions in that package, which npm test runs:
// - no negative fund class, splits only from the creator share and a replayed claim paying
//   once: runLedgerProperties (nonnegative-class, creator-share, claim-replay) in
//   packages/frontier-ledger/test/accounting.test.ts, test "wave-2 ledger property harness
//   on fresh synthetic sessions"; the harness's own detection tests are in
//   ./harness.synthetic.test.ts.
// - a sale after accrual: packages/frontier-ledger/test/contract.synthetic.test.ts,
//   test "§5a.3.2 prior thirds survive a sale over 100 completed P and P2 periods".
// - operating revenue: packages/frontier-ledger/test/oracle.synthetic.test.ts, the
//   independent accounting oracle tests (operating and restricted balances checked exactly).
// Debits equal credits per asset keeps a todo: in that composition the harness conservation
// check cannot fail, because scripts/frontier-ledger-properties.mjs turns each F5 journal row
// into one debit and one credit of the same units. The oracle tests catch a created class
// balance for one asset only. The open gap is R3-G5-002.
// The authoritative @bark/ledger operations stay the F5 stubs tested above.
test("no direct test yet: debits equal credits per asset (R3-G5-002)", { todo: "TODO(frontier: F5)" });
test("no direct test yet: protected LP principal is unreachable by ledger operations (claims-ledger §5 no. 14)", { todo: "TODO(frontier: F5)" });
