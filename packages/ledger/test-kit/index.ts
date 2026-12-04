/** Development-only F5 checks over the current scaffold interface; no payout logic. */
import { ledgerRepositoryContract } from "./repository.js";
import type { LedgerRepositoryAdapter } from "./repository.js";
import assert from "node:assert/strict";
import { isFrontierPending } from "@bark/frontier";
import type { accrue, settle, splitCreatorShare, holderWeights } from "../src/stubs.js";
import { asset, claim, directions, journal, observed, period, vectors } from "./vectors.synthetic.js";

/** Supply only isolated, offline synthetic implementations. Do not dispatch an external effect. */
export interface LedgerContractImplementation {
  readonly accrue: typeof accrue;
  readonly settle: typeof settle;
  readonly splitCreatorShare?: typeof splitCreatorShare;
  readonly holderWeights?: typeof holderWeights;
}

export interface ContractCaseResult {
  readonly id: string;
  readonly source: string;
  readonly status: "pass" | "fail" | "frontier-pending" | "vector-needed";
  readonly reason?: string;
}

interface ContractCase {
  readonly id: string;
  readonly source: string;
  /** A reason, if the necessary witness is still unavailable after probing the seam. */
  check(impl: LedgerContractImplementation): string | undefined;
}

const doc = "claims-ledger.md";

function accrueProbe(impl: LedgerContractImplementation, label: string): void {
  const p = period(label);
  impl.accrue(p, [journal(p, vectors.earning.earned, observed())]);
}

function settleProbe(impl: LedgerContractImplementation, label: string): void {
  const { request, entitlements } = claim(label);
  impl.settle(request, entitlements);
}

function splitProbe(impl: LedgerContractImplementation, label: string): void {
  if (!impl.splitCreatorShare) {
    accrueProbe(impl, label);
    return;
  }
  impl.splitCreatorShare({ asset: asset(), units: vectors.feesAndSplits.creator },
    directions(vectors.feesAndSplits.shares));
}

function holdersProbe(impl: LedgerContractImplementation, label: string): void {
  if (!impl.holderWeights) {
    accrueProbe(impl, label);
    return;
  }
  impl.holderWeights(period(label), [{ beneficiaryId: "synthetic-Alice", holding: { status: "unknown" } }]);
}

/**
 * TODO(frontier: F5): §4.1 requires evolved monetary interfaces for exact rational rights,
 * qualified effect evidence, policy, custody and atomic reservation/discharge. A probe
 * returning normally does not establish any of these witnesses. Do not infer them from
 * raw records, invent new expected values, or count a deferred vector as passed.
 */
function deferred(id: string, source: string, probe: (impl: LedgerContractImplementation, label: string) => void,
  reason: string): ContractCase {
  return { id, source: doc + " " + source, check(impl) { probe(impl, id); return reason; } };
}

const cases: readonly ContractCase[] = [
  {
    id: "unknown-source-not-observed",
    source: doc + " §5 no. 9, 20; §5a.3(7)",
    check(impl) {
      const p = period("unknown-source");
      let rows: ReturnType<typeof accrue>;
      try {
        rows = impl.accrue(structuredClone(p), [journal(p, vectors.earning.earned, { status: "unknown" })]);
      } catch (error) {
        if (isFrontierPending(error) || !(error instanceof Error)) throw error;
        return "unknown-source refusal needs a typed denial result; an exception alone is not evidence";
      }
      // There is no qualified observation in this input. This is not an assertion
      // of a zero total or of settlement; only of non-promotion to observed credit.
      assert.ok(Array.isArray(rows), "expected an entitlement record array");
      for (const row of rows) {
        assert.equal(row.synthetic, true, "lost synthetic provenance");
        assert.equal(row.projectId, p.projectId, "wrong project");
        assert.equal(row.accrualPeriodId, p.id, "wrong period");
        assert.equal(typeof row.amount, "bigint");
        assert.ok(row.amount >= 0n, "negative right");
        assert.notEqual(row.evidence.status, "observed", "promoted unknown source to observed entitlement");
      }
      return undefined;
    },
  },
  {
    id: "zero-creator-no-credit",
    source: doc + " §5 no. 3, 23; §5a.3(1)",
    check(impl) {
      if (!impl.splitCreatorShare) {
        accrueProbe(impl, "zero-creator");
        return "splitCreatorShare not supplied";
      }
      const rows = impl.splitCreatorShare({ asset: asset(), units: vectors.feesAndSplits.zeroCreator },
        directions(vectors.feesAndSplits.shares));
      // The vector explicitly gives zero source and no positive credit. This
      // checks returned allocation amounts only, not backing or posting state.
      assert.ok(Array.isArray(rows), "expected creator allocation array");
      for (const row of rows) {
        assert.deepEqual(row.amount.asset, asset(), "creator allocation changed asset");
        assert.equal(row.amount.units, 0n, "zero creator source produced a nonzero allocation");
      }
      return undefined;
    },
  },
  {
    id: "invalid-split-no-credit",
    source: doc + " §5 no. 3, 23; §5a.2 split_vector_invalid_preserves_source; §5a.4",
    check(impl) {
      if (!impl.splitCreatorShare) {
        accrueProbe(impl, "invalid-split");
        return "splitCreatorShare not supplied";
      }
      let missingDenial = false;
      for (const share of vectors.invalidSplit.shares) {
        let rows: ReturnType<typeof splitCreatorShare>;
        try {
          rows = impl.splitCreatorShare({ asset: asset(), units: vectors.invalidSplit.creator },
            directions([share]));
        } catch (error) {
          if (isFrontierPending(error) || !(error instanceof Error)) throw error;
          missingDenial = true;
          continue;
        }
        assert.ok(Array.isArray(rows), "expected creator allocation array");
        for (const row of rows) {
          assert.equal(row.amount.units, 0n, "invalid vector produced a nonzero direct allocation");
        }
      }
      // The separate pending-source invariant remains deferred below.
      return missingDenial ? "typed rejection needed to distinguish refusal of invalid directions from an implementation error" : undefined;
    },
  },
  {
    id: "native-receipt-binding",
    source: doc + " §5 no. 9, 18, 28; §5a.3(9, 11)",
    check(impl) {
      const { request, entitlements } = claim("native-binding");
      let result: ReturnType<typeof settle>;
      try {
        result = impl.settle(structuredClone(request), structuredClone(entitlements));
      } catch (error) {
        if (isFrontierPending(error) || !(error instanceof Error)) throw error;
        return "typed refusal and full claim proof are absent; a thrown error is not settlement evidence";
      }
      // Receipt identity fields are observable on the scaffold. Raw receipts
      // are not verified payment; do not interpret the amount as paid.
      assert.equal(result.synthetic, true, "lost synthetic provenance");
      assert.equal(result.kind, "claimReceipt");
      assert.equal(result.claimRequestId, request.id, "wrong claim");
      assert.equal(result.projectId, request.projectId, "wrong project");
      assert.equal(result.beneficiaryId, request.beneficiaryId, "wrong beneficiary");
      assert.equal(result.idempotencyKey, request.idempotencyKey, "wrong request key");
      assert.deepEqual(result.asset, request.assetOwed, "receipt not bound to owed asset");
      assert.equal(typeof result.amount, "bigint");
      assert.ok(result.amount >= 0n, "negative receipt amount");
      return undefined;
    },
  },

  // Unrepresentable vector checks. Probes reach the relevant current boundary,
  // but cannot testify to the documented missing witnesses if an impl returns.
  deferred("fees-and-splits-exact", "§5 no. 3, 15, 23; §5a.3(1)", splitProbe,
    "Exact allocations 14/5, 7/2, 7/10, pending pools, approved split vector and residual service source are not exposed by the integer allocation shape."),
  deferred("fractions-carry-and-lots", "§5 no. 4, 7, 10; §5a.3(2); §5a.4", accrueProbe,
    "Exact 1/3 carry, compatible/blocked lot identities, paid witnesses and canonical reopen are absent; millionths cannot encode 1/3."),
  deferred("holder-history-and-coverage", "§5 no. 5, 6, 7, 23; §5a.3(3)", holdersProbe,
    "Complete ordered balance-time, exclusion, coverage and pending-pot witnesses are absent from snapshot HolderObservation."),
  deferred("claim-threshold-and-charge-bounds", "§5 no. 10, 24; §5a.3(4)", settleProbe,
    "Qualified price bounds, aggregate charges, expiry, minimum net and policy approvals are absent from ClaimRequest."),
  deferred("notice-epochs", "§5 no. 7, 16; §5a.3(5)", accrueProbe,
    "Effective policy versions, approved notice and canonical occurrence times are absent."),
  deferred("boost-window-and-role-fence", "§5 no. 17, 25; §5a.3(6)", settleProbe,
    "Restricted funding, project-wide reserved/spent budget, actor separation, time and policy revision witnesses are absent."),
  deferred("earning-collection-and-effect-identity", "§5 no. 8, 9, 23; §5a.3(7)", accrueProbe,
    "Earning/collection distinction, reconciled physical occurrences, finality and conservation manifest are absent."),
  deferred("custody-and-principal-segregation", "§5 no. 1, 2, 14, 22; §5a.3(8)", accrueProbe,
    "A paired JournalEntry is not a committed posting group; exclusive backing, reserve state and protected principal evidence are absent."),
  deferred("once-only-reservation-and-discharge", "§5 no. 11, 12, 19, 25, 27; §5a.3(9)", settleProbe,
    "Raw receipt identity alone cannot establish one actual payment, reservations, unresolved effects or atomic consent."),
  deferred("partial-batch-and-cumulative-costs", "§5 no. 12, 13, 24; §5a.3(10)", settleProbe,
    "Per-leg reconciliation outcomes, shared retry cost and held reservations are absent."),
  deferred("mismatch-and-funded-topup", "§5 no. 18, 21, 24, 26; §5a.3(11)", settleProbe,
    "Qualified source/destination/deduction deltas, correction and exclusive funded top-up evidence are absent."),
  deferred("authorization-recovery-and-status", "§5 no. 19, 20, 25, 27, 28, 29; §5a.3(12)", settleProbe,
    "Scoped reads, authenticated authority, current generations, atomic commit/recovery and work-admission witnesses are absent."),
];

/** All cases run independently; a wrong ordinary exception is a fail, never pending. */
export function runContractKit(impl: LedgerContractImplementation): readonly ContractCaseResult[] {
  return cases.map(({ id, source, check }): ContractCaseResult => {
    try {
      const reason = check(impl);
      return reason === undefined ? { id, source, status: "pass" }
        : { id, source, status: "vector-needed", reason };
    } catch (error) {
      if (isFrontierPending(error) && error.item === "F5") {
        return { id, source, status: "frontier-pending", reason: error.site };
      }
      return { id, source, status: "fail", reason: error instanceof Error ? error.message : String(error) };
    }
  });
}

export { ledgerRepositoryContract };
export type { LedgerRepositoryAdapter };
