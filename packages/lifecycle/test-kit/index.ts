/** Development-only contract checks for the F4 scaffold seam; never effect authority. */
import { lifecycleRepositoryContract } from "./repository.js";
import type { LifecycleRepositoryAdapter } from "./repository.js";
import assert from "node:assert/strict";
import { frontierDeny, isFrontierPending } from "@bark/frontier";
import type { GuardContext, GuardDenial } from "../src/guards.js";
import type { ReconciliationInput, ReconciliationRecord } from "../src/reconciliation.js";
import type { GuardName } from "../src/table.js";
import { missingProof, scalarVectors } from "./vectors.synthetic.js";

type GuardDecision = GuardDenial | { readonly allowed: true; readonly reason?: string };

/** The existing named guards, widening the denial-only result type for a future implementation. */
export interface ContractKitImplementation {
  readonly reconcile: (input: ReconciliationInput) => ReconciliationRecord;
  readonly guards: Readonly<Record<GuardName, (context: GuardContext) => GuardDecision>>;
}
export interface ContractKitResult {
  readonly id: string;
  /** Section and vector/invariant in docs/frontier/reconciliation.md. */
  readonly source: string;
  readonly status: "pass" | "fail" | "frontier-pending" | "vector-needed";
  readonly reason?: string;
}

interface Case {
  readonly id: string;
  readonly source: string;
  readonly run: (impl: ContractKitImplementation) => ContractKitResult["status"];
  readonly reason?: string;
}

const pendingDenial = frontierDeny("F4").reason;

function guardDecision(impl: ContractKitImplementation, guard: GuardName, context: GuardContext): GuardDecision {
  const decision = impl.guards[guard](context);
  assert.ok(decision && typeof decision.allowed === "boolean", "guard must return a verdict");
  if (!decision.allowed) assert.ok(typeof decision.reason === "string" && decision.reason.length > 0,
    "a denial must have a reason");
  return decision;
}

function scalarProbe(impl: ContractKitImplementation): void {
  // A documented scalar (V01), not an attempt to simulate an unavailable effect seam.
  impl.reconcile(structuredClone(scalarVectors[0].input));
}

function scalarDeferred(id: string, source: string, reason: string): Case {
  return {
    id, source, reason,
    run(impl) {
      scalarProbe(impl);
      return "vector-needed";
    },
  };
}

function guardDeferred(id: string, source: string, guard: GuardName, context: GuardContext, reason: string): Case {
  return {
    id, source, reason,
    run(impl) {
      const result = guardDecision(impl, guard, structuredClone(context));
      return result.allowed === false && result.reason === pendingDenial ? "frontier-pending" : "vector-needed";
    },
  };
}

function mustDeny(id: string, source: string, guard: GuardName, context: GuardContext): Case {
  return {
    id, source,
    run(impl) {
      const result = guardDecision(impl, guard, structuredClone(context));
      if (result.allowed === false && result.reason === pendingDenial) return "frontier-pending";
      assert.equal(result.allowed, false, "missing proof must not authorize this transition");
      return "pass";
    },
  };
}

const cases: readonly Case[] = [
  ...scalarVectors.map((vector): Case => ({
    id: vector.id, source: vector.source + " / §5 invariant 4",
    run(impl) {
      const record = impl.reconcile(structuredClone(vector.input));
      assert.equal(record.verdict, vector.verdict, "reconciliation verdict");
      // Evidence and binding must remain those presented by the fixture.
      assert.deepEqual(record.expected, vector.input.expected);
      assert.deepEqual(record.observed, vector.input.observed);
      assert.equal(record.launchId, vector.input.launchId);
      assert.equal(record.stepId, vector.input.stepId);
      if (vector.difference === "not-observed") {
        assert.ok(record.difference.status === "unknown" ||
          (record.difference.status === "unavailable" &&
            typeof record.difference.reason === "string" && record.difference.reason.length > 0),
        "uncomparable/missing evidence must not produce an observed difference");
      } else {
        assert.equal(record.difference.status, "observed", "difference must be evidenced");
        if (record.difference.status === "observed") {
          assert.equal(record.difference.value, vector.difference, "exact signed bigint difference");
          assert.ok(record.difference.evidence.id.length > 0, "difference must carry a reference");
        }
      }
      return "pass";
    },
  })),
  mustDeny("confirmed-publication-unfinalized", "§5 invariant 2 / §5a.1 confirmed_then_delayed_finalized",
    "observePublication", missingProof("funding", "publication-observed")),
  mustDeny("unproven-graduation", "§5 invariant 6 / §5a.3 N05 / §5a.4",
    "observeGraduation", missingProof("migrating", "graduation-observed")),
  mustDeny("unproven-direct-pool", "§5 invariant 7 / §5a.3 N06",
    "observeDirectPool", missingProof("funding", "direct-pool-observed")),
  mustDeny("unverified-departure", "§4.5 / §5 invariant 8 / §5a.1 departure_from_every_stage",
    "recordCreatorDeparture", missingProof("migrating", "creator-departure-recorded")),
  mustDeny("unverified-terminal-failure", "§4.5 / §5a.3 N07",
    "recordFailure", missingProof("migrating", "failure-recorded")),
  mustDeny("funding-without-proof", "§4.5 / §5 invariants 1, 15 / §5a.4",
    "beginFunding", missingProof("validated", "funding-started")),
  // These interfaces do not expose the named invariant's complete input/output
  // witnesses. A probe can establish pending implementation, never a pass.
  scalarDeferred("scalar-codec-range-and-scope", "§5 invariant 4 / §5a.2 V09–V12",
    "vector-needed: scalar interface lacks qualified recipient/scope and canonical wire/declared-u64 boundary"),
  scalarDeferred("ratio-and-branch", "§5a.2 N01",
    "vector-needed: scalar input lacks ratio and rule/config branch witness"),
  scalarDeferred("complete-obligation-conservation", "§5 invariant 5 / §5a.3 N02–N03",
    "vector-needed: missing whole manifest, balance compartments, paired transfers, fees, reserves and closure evidence"),
  scalarDeferred("negative-proof-not-timeout", "§5 invariant 3 / §5a.1 negative_closure_proof_families",
    "vector-needed: missing attempt exposure, history/failure proof and actual gross accounting"),
  scalarDeferred("retry-budget-and-residual", "§5 invariant 12 / §5a.3 N04, N07–N08",
    "vector-needed: missing original cap, attempt history, hold and authorized partial branch"),
  scalarDeferred("three-receipts-independent", "§5 invariant 13 / §5a.3 N02, N07",
    "vector-needed: scalar interface lacks independent receipts and custody accounting output"),
  scalarDeferred("external-effects-not-assumed-exclusive", "§5 invariant 16 / §5a.3 N02",
    "vector-needed: missing effect attribution and changed-source backing witness"),
  scalarDeferred("payer-boundary-and-shared-backing", "§5 invariant 18 / §5a.3 N04",
    "vector-needed: missing payer identity/alias, shared holds and resource balances"),
  guardDeferred("no-second-effect-on-unknown", "§5 invariant 1 / §5a.3 N04 / §5a.4 C02–C06",
    "beginMigration", missingProof("graduation-pending", "migration-started"),
    "vector-needed: missing durable attempt history, dispatch and conflicting-resource fence observation"),
  guardDeferred("complete-graduation-conjunction", "§5 invariant 6 / §5a.3 N05 / §5a.4",
    "observeGraduation", missingProof("migrating", "graduation-observed"),
    "vector-needed: missing full verified curve/fill/reserve/protection witness and permit/posting observations"),
  guardDeferred("complete-direct-pool", "§5 invariant 7 / §5a.3 N06",
    "observeDirectPool", missingProof("funding", "direct-pool-observed"),
    "vector-needed: missing path binding, deposit provenance, full closure and protection witness"),
  guardDeferred("no-principal-release", "§5 invariants 8, 20 / §5a.3 N07",
    "recordCreatorDeparture", missingProof("migrating", "creator-departure-recorded"),
    "vector-needed: missing effect journal, protected compartments and observations after every departure/recovery prefix"),
  guardDeferred("graph-and-recovery-strict", "§5 invariant 9 / §5a.4",
    "recordIncomplete", missingProof("funding", "incomplete-recorded"),
    "vector-needed: restoration event/anchor and transition/reducer seam not in named guard interface"),
  guardDeferred("replay-pure-and-idempotent", "§5 invariant 10 / §5a.1 idempotent_event_and_effect",
    "requireReconciliation", missingProof("migrating", "reconciliation-required"),
    "vector-needed: missing persistent event/effect journal and replay accounting state"),
  guardDeferred("atomic-admission-and-posting", "§5 invariant 11 / §5a.4 C01–C10",
    "beginFunding", missingProof("validated", "funding-started"),
    "vector-needed: missing atomic reservation/posting and scheduled store-boundary observations"),
  guardDeferred("stable-identity-and-projection-separation", "§5 invariant 14 / §5a.1 out_of_order_receipts",
    "observeGraduation", missingProof("migrating", "graduation-observed"),
    "vector-needed: missing projection/source cutoffs and cross-launch identity observations"),
  guardDeferred("policy-and-environment-fence", "§5 invariant 15 / §5a.1 synthetic_mode_fence_and_legacy_audit",
    "validateDraft", missingProof("draft", "validation-recorded"),
    "vector-needed: missing expected policy/environment and current qualification-generation context"),
  guardDeferred("completed-milestone-not-reissued", "§5 invariant 17 / §5a.3 N05–N08",
    "beginMigration", missingProof("graduation-pending", "migration-started"),
    "vector-needed: missing consumed milestone and fresh attempt admission/readback seam"),
  guardDeferred("handoff-revocation-and-snapshot-continuity", "§5 invariant 19 / §5a.4 C04–C06, C10",
    "requireReconciliation", missingProof("migrating", "reconciliation-required"),
    "vector-needed: missing handoff fence and durable generation/predecessor observations"),
  guardDeferred("corrections-and-downstream-eligibility", "§5 invariant 21 / §5a.4 C08–C10",
    "requireReconciliation", missingProof("migrating", "reconciliation-required"),
    "vector-needed: missing correction journal, freeze state and downstream eligibility witness"),
];

/** Each independent check records its outcome; assertion or unexpected implementation errors are failures. */
export function runContractKit(impl: ContractKitImplementation): readonly ContractKitResult[] {
  return cases.map(({ id, source, run, reason }) => {
    try {
      const status = run(impl);
      return status === "vector-needed" ? { id, source, status, reason } : { id, source, status };
    } catch (error) {
      if (isFrontierPending(error) && error.item === "F4") return { id, source, status: "frontier-pending" };
      return {
        id, source, status: "fail",
        reason: error instanceof Error ? error.message : String(error),
      };
    }
  });
}

export { lifecycleRepositoryContract };
export type { LifecycleRepositoryAdapter };
