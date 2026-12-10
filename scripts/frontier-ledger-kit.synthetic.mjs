// The scaffold has no backing, grant or delivery fields. This offline composition
// supplies the documented one-unit witnesses independently of the requested amount.
import assert from "node:assert/strict";
import { runContractKit } from "@bark/ledger/test-kit";
import { openSimulation } from "../packages/frontier-ledger/dist/test/fixtures.synthetic.js";
import * as fx from "../packages/frontier-ledger/dist/test/fixtures.synthetic.js";

const project = "synthetic-project-P";
const beneficiary = "synthetic-Alice";
const instruction = "synthetic-instruction";
const destination = "synthetic-destination";
const beneficiaryPolicy = {
  ...fx.policy([fx.direction(instruction, 1000000n)]), project,
  instructions: [{ id: instruction, beneficiary, destination }]
};
const impl = {
  accrue(period, entries) {
    const session = openSimulation(beneficiaryPolicy, () => 1n);
    assert.equal(period.projectId, project);
    const rows = [];
    for (const entry of entries) {
      assert.equal(entry.synthetic, true);
      assert.equal(entry.projectId, project);
      assert.deepEqual(entry.asset, fx.asset);
      const event = { ...fx.earning(entry.amount), ...fx.occurrence(entry.id), project };
      if (entry.evidence.status !== "observed") {
        assert.throws(() => session.accrue({ ...event, verdict: "unknown" }), /unmatched effect/);
        continue;
      }
      assert.equal(entry.evidence.reference.source, "synthetic-fixture");
      session.accrue(event);
    }
    for (const lot of session.snapshot().lots) {
      assert.equal(lot.remaining.denominator, 1n);
      rows.push({ synthetic: true, kind: "entitlement", id: lot.source, projectId: project,
        beneficiaryId: beneficiary, accrualPeriodId: period.id, recordedAt: period.recordedAt,
        asset: fx.asset, amount: lot.remaining.numerator, carriedFraction: { millionthsOfBaseUnit: 0n },
        evidence: { status: "unknown" } });
    }
    return rows;
  },
  splitCreatorShare(creator, directions) {
    const parts = directions.map(d => ({ ...d, purpose: "creator" }));
    const session = openSimulation({ ...fx.policy(parts), asset: creator.asset,
      instructions: parts.map(d => ({ id: d.beneficiaryInstructionId, beneficiary, destination }))
    }, () => 1n);
    session.accrue({ ...fx.earning(creator.units), asset: creator.asset });
    // The integer seam sees whole units only. All exact residues stay on the lots.
    return session.snapshot().lots.filter(l => l.purpose === "creator").map(l => ({
      direction: directions.find(d => d.beneficiaryInstructionId === l.instruction),
      amount: { asset: creator.asset, units: l.remaining.numerator / l.remaining.denominator }
    }));
  },
  settle(request, entitlements) {
    const s = openSimulation(beneficiaryPolicy, () => 1n);
    assert.deepEqual(entitlements.map(e => [e.projectId, e.beneficiaryId, e.amount]), [[project, beneficiary, 1n]]);
    s.accrue({ ...fx.earning(1n), project });
    s.collect({ ...fx.collection(1n), project });
    s.reserve(request, fx.price, { ...fx.grant(request), destination });
    s.settle({ ...fx.delivery(1n), project, destination, claimKey: request.idempotencyKey });
    const [receipt] = s.snapshot().receipts;
    return { synthetic: true, kind: "claimReceipt", id: receipt.effectId, projectId: receipt.project,
      recordedAt: entitlements[0].recordedAt, claimRequestId: request.id, beneficiaryId: beneficiary,
      asset: receipt.asset, amount: receipt.spendableCredit, idempotencyKey: receipt.claimKey,
      evidence: { status: "unknown" } };
  }
};
const results = runContractKit(impl);
assert.deepEqual(results.filter(r => r.status === "fail" || r.status === "frontier-pending"), []);
assert.deepEqual(results.filter(r => r.status === "pass").map(r => r.id),
  ["unknown-source-not-observed", "zero-creator-no-credit", "invalid-split-no-credit", "native-receipt-binding"]);
assert.equal(results.filter(r => r.status === "vector-needed").length, 12);
