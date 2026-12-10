import assert from "node:assert/strict";
import test from "node:test";
import {
  admissionProofGroups, evaluateAdmission, evaluateLifecycle, lifecycleMembership,
  lifecycleProofGroups, lifecycleStates, operationalStages, stepKinds,
} from "../src/f4-lifecycle.js";
import type {
  AdmissionInput, LifecycleInput, LifecycleState, Path, Proofs, ProofState, StepKind,
} from "../src/f4-lifecycle.js";
import { f4LifecycleVectors } from "../src/f4-lifecycle.synthetic.js";

const verified = (groups: readonly string[]): Proofs =>
  Object.fromEntries(groups.map(name => [name, "verified"]));
const badProofs = [
  undefined, "unknown", "unavailable", "unqualified", "stale", "nonfinalized", "contradicted",
] as const satisfies readonly (ProofState | undefined)[];

test("F4 §4.5 draft cannot directly enter awaiting-reconciliation", () => {
  assert.equal(lifecycleMembership({state: "draft", event: "reconciliation-required", path: "curve"}), false);
});

test("F4 V1 frozen truth sheet covers 13 × 12 × 2 graph membership cells", () => {
  assert.equal(f4LifecycleVectors.length, 312);
  assert.equal(new Set(f4LifecycleVectors.map(row => row.id)).size, 312);
  assert.equal(f4LifecycleVectors.filter(row => row.expected).length, 82);
  assert.equal(f4LifecycleVectors.filter(row => !row.expected).length, 230);
  for (const row of f4LifecycleVectors) {
    assert.equal(row.synthetic, true);
    assert.equal(lifecycleMembership(row.input), row.expected, row.id);
  }
});

function complete(row: typeof f4LifecycleVectors[number]): LifecycleInput {
  return {
    ...row.input, synthetic: true, anchor: null,
    proofs: verified(lifecycleProofGroups(row.input.event)),
  };
}

test("F4 V1 all 312 abstract guard cells and single missing/invalid proof-group variations", () => {
  let positive = 0;
  let negative = 0;
  let mutations = 0;
  for (const row of f4LifecycleVectors) {
    // Independent path oracle: direct only has its own direct-pool edge,
    // common early lifecycle edges and holds reachable before curve stages.
    const directStates: readonly LifecycleState[] = ["draft", "validated", "funding", "incomplete", "awaiting-reconciliation"];
    const pathAllowed =
      row.input.path === "curve" ? row.input.event !== "direct-pool-observed" :
        directStates.includes(row.input.state) && row.input.event !== "publication-observed";
    const expected = row.expected && pathAllowed;
    const input = complete(row);
    const result = evaluateLifecycle(input);
    assert.equal(result.classification, expected ? "accepted-synthetic-observation" : "denied", row.id);
    assert.equal(result.state, expected ? row.expectedDestination : row.input.state, row.id);
    assert.equal(result.newEffect, "none");
    assert.equal(result.principalRelease, "none");
    if (expected) {
      positive++;
      for (const proof of lifecycleProofGroups(row.input.event)) {
        for (const bad of badProofs) {
          const denial = evaluateLifecycle({ ...input, proofs: { ...input.proofs, [proof]: bad } });
          assert.equal(denial.classification, "denied", `${row.id}/${proof}/${bad}`);
          assert.deepEqual(denial.reasons, [`unproven:${proof}`]);
          assert.equal(denial.state, input.state);
          assert.equal(denial.anchor, input.anchor);
          assert.equal(denial.newEffect, "none");
          assert.equal(denial.principalRelease, "none");
          mutations++;
        }
      }
    } else negative++;
  }
  // Curve accepts 40 of 41 members; direct accepts 20 reachable path members.
  assert.equal(positive, 60);
  assert.equal(negative, 252);
  assert.equal(mutations, 2107);
});

test("F4 generic curve and direct happy-path observations follow original V1 graph, never create new effects", () => {
  const curve = [
    ["validation-recorded", "validated"], ["funding-started", "funding"],
    ["publication-observed", "published"], ["curve-trading-observed", "curve-trading"],
    ["graduation-pending-observed", "graduation-pending"], ["migration-started", "migrating"],
    ["graduation-observed", "graduated"],
  ] as const;
  const direct = [
    ["validation-recorded", "validated"], ["funding-started", "funding"], ["direct-pool-observed", "direct-pool-created"],
  ] as const;
  for (const [path, rows] of [["curve", curve], ["direct", direct]] as const) {
    let state: LifecycleState = "draft";
    for (const [event, expected] of rows) {
      const decision = evaluateLifecycle({ state, event, path, synthetic: true, anchor: null,
        proofs: verified(lifecycleProofGroups(event)) });
      assert.equal(decision.classification, "accepted-synthetic-observation");
      assert.equal(decision.state, expected);
      assert.equal(decision.newEffect, "none");
      assert.equal(decision.principalRelease, "none");
      state = decision.state;
    }
  }
});

test("F4 nested holds retain original anchor; V2 restoration rows remain out of scope and fail closed", () => {
  const anchor = evaluateLifecycle({state: "funding", event: "incomplete-recorded", path: "curve",
    synthetic: true, anchor: null, proofs: verified(lifecycleProofGroups("incomplete-recorded")) });
  assert.equal(anchor.state, "incomplete");
  assert.equal(anchor.anchor, "funding");
  const hold = evaluateLifecycle({state: anchor.state, event: "reconciliation-required", path: "curve",
    synthetic: true, anchor: anchor.anchor, proofs: verified(lifecycleProofGroups("reconciliation-required")) });
  assert.equal(hold.state, "awaiting-reconciliation");
  assert.equal(hold.anchor, "funding");
  const again = evaluateLifecycle({state: hold.state, event: "incomplete-recorded", path: "curve",
    synthetic: true, anchor: hold.anchor, proofs: verified(lifecycleProofGroups("incomplete-recorded")) });
  assert.equal(again.anchor, "funding");
  for (const state of ["incomplete", "awaiting-reconciliation"] as const) {
    for (const saved of [...operationalStages, "unknown"] as const) {
      for (const path of ["curve", "direct"] as const) {
        for (const destination of operationalStages) {
          const event = `reconciliation-resolved-to-${destination}`;
          const input: LifecycleInput = { state, anchor: saved, path, event, synthetic: true, proofs: verified(lifecycleProofGroups(event)) };
          assert.equal(lifecycleMembership(input), false);
          assert.deepEqual(evaluateLifecycle(input), {
            classification: "denied", state, anchor: saved, reasons: ["not-member"],
            newEffect: "none", principalRelease: "none",
          });
        }
      }
    }
  }
});

test("F4 hold and departure records tolerate unknown receipt amounts but departure needs express verification", () => {
  // Recording the actual known/unknown snapshot is not proof of known
  // ownership, holds or receipt amounts. Neither status grants any effect.
  const interruption = evaluateLifecycle({ state: "funding", event: "incomplete-recorded",
    path: "curve", synthetic: true, anchor: null,
    proofs: { "exact-scope": "verified", "predecessor-version": "verified",
      "qualifying-interruption": "verified", "actual-stage-and-receipt-snapshot": "verified",
      "owner-amount": "unknown", "source-debit": "unknown", "destination-spendability": "unknown" },
  });
  assert.equal(interruption.state, "incomplete");
  const departure = { state: "incomplete", event: "creator-departure-recorded", path: "curve", synthetic: true,
    anchor: "funding", proofs: { "exact-scope": "verified", "predecessor-version": "verified",
      "verified-explicit-departure": "verified", "actual-stage-and-receipt-snapshot": "verified",
      "all-possible-effects-resolved": "unknown",
    },
  } as const;
  const denied = evaluateLifecycle({ ...departure, proofs: { ...departure.proofs, "verified-explicit-departure": "unknown" } });
  assert.equal(denied.state, "incomplete");
  assert.equal(denied.classification, "denied");
  const abandoned = evaluateLifecycle(departure);
  assert.equal(abandoned.state, "abandoned");
  assert.equal(abandoned.anchor, "funding");
  assert.equal(abandoned.newEffect, "none");
  assert.equal(abandoned.principalRelease, "none");
  const failure = evaluateLifecycle({ ...departure, event: "failure-recorded", proofs: {
    ...verified(lifecycleProofGroups("failure-recorded")), "all-possible-effects-resolved": "unknown",
  } });
  assert.equal(failure.classification, "denied");
  assert.equal(failure.state, "incomplete");
});

test("F4 no protected principal release or other unlisted launch stage event in any state", () => {
  for (const state of lifecycleStates) {
    for (const path of ["curve", "direct"] as const) {
      for (const event of ["release-protected-principal", "timeout", "lock-time-expired", "refund", "support-approved"] as const) {
        const input: LifecycleInput = { state, path, event, synthetic: true,
          proofs: verified(lifecycleProofGroups(event)), anchor: null };
        assert.equal(lifecycleMembership(input), false);
        const decision = evaluateLifecycle(input);
        assert.equal(decision.classification, "denied");
        assert.equal(decision.state, state);
        assert.equal(decision.principalRelease, "none");
        assert.equal(decision.newEffect, "none");
      }
    }
  }
});

// Literal positive candidate IDs independently transcribed from §5a.4.
const ordinaryCandidates = new Set([
  "curve/validated/initial-funding", "direct/validated/initial-funding",
  "curve/funding/funding-continuation", "direct/funding/funding-continuation",
  "curve/funding/publish-curve", "direct/funding/create-direct-pool-and-deposit",
  "curve/curve-trading/ordinary-buy", "curve/curve-trading/ordinary-sell",
  "curve/curve-trading/final-fill", "curve/graduation-pending/migration-entry",
  "curve/migrating/migration-continuation",
]);
const retryCandidates = new Set([
  "curve/funding/initial-funding", "direct/funding/initial-funding", "curve/migrating/migration-entry",
]);
const cellId = (state: LifecycleState, path: Path, step: StepKind) => `${path}/${state}/${step}`;

test("F4 234 ordinary admission cells and every invalid abstract proof group separately deny", () => {
  let admitted = 0; let denied = 0; let variants = 0;
  for (const state of lifecycleStates) {
    for (const path of ["curve", "direct"] as const) {
      for (const step of stepKinds) {
        const input: AdmissionInput = { state, path, step, synthetic: true, variant: "ordinary",
          proofs: verified(admissionProofGroups) };
        const key = cellId(state, path, step);
        const expected = ordinaryCandidates.has(key);
        assert.equal(evaluateAdmission(input).classification, expected ? "synthetic-candidate" : "denied", key);
        if (expected) admitted++; else denied++;
        for (const proof of admissionProofGroups) {
          for (const bad of badProofs) {
            assert.equal(evaluateAdmission({ ...input, proofs: { ...input.proofs, [proof]: bad } }).classification,
              "denied", `${key}/${proof}/${bad}`);
            variants++;
          }
        }
      }
    }
  }
  assert.equal(admitted, 11);
  assert.equal(denied, 223);
  assert.equal(variants, 234 * admissionProofGroups.length * badProofs.length);
});

test("F4 only three reviewed retry cells, distinct exact residual; no implicit reissue", () => {
  let retries = 0;
  const recoveryProofs = ["conclusive-no-success", "recovery-review", "original-attempt-limit"];
  const residualProofs = ["distinct-residual-intent", "original-delivery-closed", "bound-predecessor"];
  for (const state of lifecycleStates) {
    for (const path of ["curve", "direct"] as const) {
      for (const step of stepKinds) {
        const key = cellId(state, path, step);
        const input: AdmissionInput = { state, path, step, synthetic: true, variant: "retry",
          proofs: verified([...admissionProofGroups, ...recoveryProofs]) };
        const expected = retryCandidates.has(key);
        assert.equal(evaluateAdmission(input).classification, expected ? "synthetic-candidate" : "denied", key);
        if (expected) {
          retries++;
          for (const proof of recoveryProofs) {
            assert.equal(evaluateAdmission({ ...input, proofs: { ...input.proofs, [proof]: "unknown" } }).classification, "denied");
          }
        }
        const residual: AdmissionInput = { ...input, variant: "residual", proposedAmount: 4n, residualAmount: 4n,
          proofs: verified([...admissionProofGroups, ...residualProofs]) };
        assert.equal(evaluateAdmission(residual).classification, ordinaryCandidates.has(key) ? "synthetic-candidate" : "denied", key);
        for (const proposedAmount of [null, 0n, 3n, 5n, 6n, 10n, -1n]) {
          assert.equal(evaluateAdmission({ ...residual, proposedAmount }).classification, "denied", key);
        }
        for (const proof of [...residualProofs, "milestone-unused", "no-conflicts", "fresh-consent"]) {
          assert.equal(evaluateAdmission({ ...residual, proofs: { ...residual.proofs, [proof]: "unknown" } }).classification, "denied", key);
        }
      }
    }
  }
  assert.equal(retries, 3);
  const invalid: AdmissionInput = { synthetic: true, state: "funding", path: "curve", step: "release-protected-principal",
    variant: "ordinary", proofs: verified(admissionProofGroups) };
  assert.equal(evaluateAdmission(invalid).classification, "denied");
});

test("F4 graduation/direct synthetic abstract proof-group conjunctions (4096 and 256 combinations)", () => {
  // §5a.4 proof groups, with verified abstract labels. These truth tables do
  // not qualify the independently-derived provider or leaf evidence itself.
  const graduationGroups = [
    ["exact-scope", "predecessor-version"], ["bound-policy"], ["finalized-curve-history"],
    ["threshold"], ["executed-final-fill"], ["net-reserves"], ["successor-deposit-linkage"],
    ["finalized-migration-milestones"], ["required-receipts"], ["prefix-protection"],
    ["fresh-control"], ["no-conflicts", "journal-integrity"],
  ];
  const directGroups = [
    ["exact-scope", "predecessor-version"], ["bound-policy"], ["finalized-funding"],
    ["finalized-deposit-linkage"], ["exact-deposits", "required-receipts"],
    ["current-control-and-protection", "fixed-supply-allocation", "restricted-creator-authority"],
    ["all-milestones"], ["journal-integrity", "no-conflicts"],
  ];
  for (const { groups, event, state, path, count } of [
    { groups: graduationGroups, event: "graduation-observed", state: "migrating", path: "curve", count: 4096 },
    { groups: directGroups, event: "direct-pool-observed", state: "funding", path: "direct", count: 256 },
  ] as const) {
    assert.equal(2 ** groups.length, count);
    assert.deepEqual([...groups.flat()].sort(), [...lifecycleProofGroups(event)].sort());
    let positives = 0;
    for (let mask = 0; mask < count; mask++) {
      const proofs = Object.fromEntries(groups.flatMap((group, bit) =>
        group.map(name => [name, (mask & (1 << bit)) !== 0 ? "verified" : "unknown"] as const)));
      const decision = evaluateLifecycle({ state, path, event, synthetic: true, anchor: null, proofs });
      const expected = mask === count - 1;
      assert.equal(decision.classification, expected ? "accepted-synthetic-observation" : "denied");
      if (expected) positives++;
      assert.equal(decision.newEffect, "none");
      assert.equal(decision.principalRelease, "none");
    }
    assert.equal(positives, 1);
  }
});
