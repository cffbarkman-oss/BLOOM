import assert from "node:assert/strict";
import test from "node:test";
import * as stub from "@bark/ledger";
import { FrontierPendingError } from "@bark/frontier";
import { runContractKit, type LedgerContractImplementation } from "@bark/ledger/test-kit";
import { asset, observed, vectors } from "../test-kit/vectors.synthetic.js";

/** Raw canned projections for meta-testing the observable assertions, not an effect model. */
const fixtureControl: LedgerContractImplementation = {
  accrue: () => [],
  settle: request => ({
    synthetic: true, kind: "claimReceipt", id: "synthetic-raw-receipt",
    projectId: request.projectId, beneficiaryId: request.beneficiaryId,
    claimRequestId: request.id, asset: request.assetOwed,
    amount: vectors.reservation.expectedFinalDischarge, idempotencyKey: request.idempotencyKey,
    recordedAt: "1970-01-01T00:00:00.000Z", evidence: { status: "unknown" },
  }),
  splitCreatorShare: () => [],
  holderWeights: () => [],
};

test("F5 contract kit: the current stub reports all cases frontier-pending", () => {
  const results = runContractKit(stub);
  assert.equal(results.length, 16);
  assert.equal(new Set(results.map(row => row.id)).size, results.length);
  assert.ok(results.every(row => row.source.startsWith("claims-ledger.md §5")));
  assert.ok(results.every(row => row.status === "frontier-pending"), JSON.stringify(results));
});

test("F5 contract kit: bad synthetic projections fail named observable checks", () => {
  const wrong: LedgerContractImplementation = {
    ...fixtureControl,
    accrue: p => [{
      synthetic: true, kind: "entitlement", id: "synthetic-wrong",
      projectId: p.projectId, beneficiaryId: "synthetic-Alice", accrualPeriodId: p.id,
      asset: asset(), amount: vectors.earning.earned, carriedFraction: { millionthsOfBaseUnit: 0n },
      recordedAt: p.recordedAt, evidence: observed(),
    }],
    settle: (request, rights) => ({
      ...fixtureControl.settle(request, rights),
      asset: asset("A-prime"),
    }),
    splitCreatorShare: (_source, supplied) => [{
      direction: supplied[0], amount: { asset: asset(), units: vectors.feesAndSplits.creator },
    }],
  };
  const results = runContractKit(wrong);
  for (const id of ["unknown-source-not-observed", "native-receipt-binding",
    "zero-creator-no-credit", "invalid-split-no-credit"]) {
    assert.equal(results.find(row => row.id === id)?.status, "fail", JSON.stringify(results));
  }
});

test("F5 contract kit: raw scripted control cannot pass missing economic witnesses", () => {
  const results = runContractKit(fixtureControl);
  assert.equal(results.filter(row => row.status === "pass").length, 4);
  assert.equal(results.filter(row => row.status === "vector-needed").length, 12);
  assert.ok(results.filter(row => row.status === "vector-needed").every(row => !!row.reason));
});

test("F5 contract kit: ordinary or wrong-item exceptions never masquerade as pending", () => {
  for (const thrown of [new Error("frontier pending"), new FrontierPendingError("F3", "synthetic-wrong-item")]) {
    const thrower = () => { throw thrown; };
    const results = runContractKit({
      accrue: thrower, settle: thrower, splitCreatorShare: thrower, holderWeights: thrower,
    });
    for (const row of results) {
      // An exception in a necessary refusal case without a typed v1 denial
      // contract cannot count as acceptance, nor as a frontier-pending stub.
      assert.ok(row.status === "fail" || row.status === "vector-needed", JSON.stringify(results));
    }
    assert.equal(results.find(row => row.id === "zero-creator-no-credit")?.status, "fail");
    assert.equal(results.find(row => row.id === "fees-and-splits-exact")?.status, "fail");
  }
});

// CLAUDE-money-ledger-011: no todo test for the twelve deferred cases. They report
// vector-needed for any implementation that returns, which the meta-test above pins.
// The kit runs against the F5 synthetic sessions in
// packages/frontier-ledger/test/contract.synthetic.test.ts (4 pass, 12 vector-needed, 0 fail),
// and each §5a.3(1)-(12) vector is driven directly by the §5a.3.N tests in
// packages/frontier-ledger/test/accounting.test.ts and contract.synthetic.test.ts.
// The open gap is finding R3-G5-001 in docs/audit/R3-FINDINGS.json.
