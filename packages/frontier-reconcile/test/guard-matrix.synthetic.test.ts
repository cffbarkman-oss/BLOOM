import assert from "node:assert/strict";
import test, { describe } from "node:test";
import fc from "fast-check";
import { LIFECYCLE_STATES, type GuardName, type LifecycleState } from "@bark/lifecycle";
import { admissible, evaluate, type Path, type Proof } from "../src/guards.synthetic.js";
import { plan, proof, seeds, view } from "./fixture.synthetic.js";

const paths: Path[] = ["direct-pool","dbc-damm-v2","launchlab-cpmm"];
const requiredNative = ["beginMigration","observeGraduation","observeDirectPool"] as const;
const normal: Partial<Record<GuardName, [LifecycleState,LifecycleState]>> = {
  validateDraft:["draft","validated"],beginFunding:["validated","funding"],observePublication:["funding","published"],
  observeCurveTrading:["published","curve-trading"],observeGraduationPending:["curve-trading","graduation-pending"],
};
const guards: GuardName[] = [...Object.keys(normal) as GuardName[],...requiredNative,"recordIncomplete","requireReconciliation","recordCreatorDeparture","recordFailure"];
function candidate(state: LifecycleState, guard: GuardName, path:Path): LifecycleState | undefined {
  if (["graduated","direct-pool-created","abandoned","failed"].includes(state)) return;
  if (guard === "recordFailure") return "failed";
  if (guard === "recordCreatorDeparture") return "abandoned";
  if (guard === "recordIncomplete") return state === "incomplete" ? undefined : "incomplete";
  if (guard === "requireReconciliation") return ["draft","awaiting-reconciliation"].includes(state) ? undefined : "awaiting-reconciliation";
  if (path === "direct-pool" && guard.startsWith("observe")) return;
  const edge = normal[guard];
  return edge?.[0] === state ? edge[1] : undefined;
}
function decision(state:LifecycleState, guard:GuardName, path:Path, patch:Partial<Proof> = {}) {
  const funding = guard === "beginFunding";
  const attempts = ["initial-funding","publish-curve","final-fill"].map(step => ({ step,reserved:funding,
    reservation:plan.request.idempotencyKey,outcome:funding && step === "initial-funding" ? "unresolved" as const : "matched" as const }));
  return evaluate({ ...view,path,state,attempts },guard,{ ...proof,path,guard,uncertainty:"missing-tail",
    snapshot:{ ...proof.snapshot!,stage:state },...patch });
}
test("every state, guard and candidate path matches the independent lifecycle worksheet", () => {
  for (const path of paths) for (const state of LIFECYCLE_STATES) for (const guard of guards) {
    const next = candidate(state,guard,path);
    const d = decision(state,guard,path);
    assert.equal(d.allowed ? d.next : undefined,next,[state,guard,path].join("/"));
    assert.equal(decision(state,guard,path,{ predecessor:"stale" }).allowed,false);
    if (requiredNative.some(g => g === guard)) assert.deepEqual(d,{ allowed:false,reason:"native-evidence-required (F6/F7)" });
  }
});
test("lifecycle prefix model refuses promotion, terminal departures and stale evidence", () => {
  for (const seed of seeds) fc.assert(fc.property(fc.constantFrom(...paths),
    fc.array(fc.tuple(fc.constantFrom(...guards),fc.boolean()),{ minLength:1,maxLength:100 }), (path,commands) => {
      let model:LifecycleState = "draft", actual:LifecycleState = "draft";
      for (const [guard,stale] of commands) {
        const accepted: LifecycleState | false | undefined = !stale && candidate(model,guard,path);
        if (accepted) model = accepted;
        const d = decision(actual,guard,path,stale ? { predecessor:"old" } : {});
        if (d.allowed) actual = d.next;
        assert.equal(actual,model);
      }
    }),{ seed,numRuns:1000 });
});
test("stage admission enumerates 234 candidate cells with native migration held", () => {
  const steps = ["initial-funding","funding-continuation","publish-curve","create-direct-pool-and-deposit",
    "ordinary-buy","ordinary-sell","final-fill","migration-entry","migration-continuation"];
  let cells = 0, positive = 0;
  for (const path of paths.slice(0,2)) for (const stage of LIFECYCLE_STATES) for (const step of steps) {
    cells++;
    const expected = stage === "validated" && step === "initial-funding" ||
      stage === "funding" && ["funding-continuation",path === "direct-pool" ? steps[3] : steps[2]].includes(step) ||
      stage === "curve-trading" && path !== "direct-pool" && steps.slice(4,7).includes(step);
    assert.equal(admissible(stage,path,step),expected);
    if (expected) positive++;
  }
  assert.deepEqual([cells,positive],[234,9]);
});

test("publication requires independent destination spendability and fee-only protection cannot graduate", () => {
  assert.equal(decision("funding","observePublication",plan.path,{ receipts:{ ...proof.receipts!,spendable:null } }).allowed,false);
  assert.equal(decision("migrating","observeGraduation",plan.path,{ receipts:{ source:1n,spendable:1n,reviewedDebit:1n,reviewedCredit:1n } }).allowed,false);
});

describe("F4 deterministic contracts", () => {
  test("funding consent must identify the unresolved reservation even after a closed attempt", () => {
    const attempts = [
      { step: "initial-funding", reserved: false, outcome: "finalized-no-success" as const, reservation: "cmd" },
      { step: "initial-funding", reserved: true, outcome: "unresolved" as const, reservation: "retry" }
    ];
    const packet = { ...proof, guard: "beginFunding" as const };
    assert.equal(evaluate({ ...view, state: "validated", attempts }, "beginFunding", packet).allowed, false);
  });

  test("guard decisions by predecessor, route, outcome, and evidence lane", async () => {
    const { classify } = await import("../src/model.synthetic.js");
    const { evidence } = await import("./fixture.synthetic.js");
    // The design reserves this outcome for a qualified exhaustive history adapter.
    const unqualified = { ...evidence, execution: "proven-non-inclusion" };
    assert.equal(classify(plan, unqualified as typeof evidence).outcome, "finalized-unreconciled");

    // A closed unsuccessful attempt can clear an open barrier, but cannot supply a matched prerequisite.
    const closed = {
      matched: true, "finalized-no-success": true, "proven-no-dispatch": true,
      confirmed: false, "finalized-unreconciled": false, unresolved: false, mismatch: false, incident: false, partial: false
    } satisfies Record<import("../src/model.synthetic.js").Outcome, boolean>;
    for (const outcome of Object.keys(closed) as (keyof typeof closed)[]) {
      for (const path of paths) for (const state of LIFECYCLE_STATES) for (const guard of guards) {
        const step = guard === "observeGraduationPending" ? "final-fill" :
          ["observeCurveTrading", "observePublication"].includes(guard) ? "publish-curve" : "initial-funding";
        const attempts = ["initial-funding", "publish-curve", "final-fill"].map(name => ({
          step: name, reservation: name === step ? "cmd" : name, reserved: name === step,
          outcome: name === step ? outcome : "matched" as const
        }));
        const context = { ...view, path, state, attempts };
        const packet = { ...proof, guard, path, snapshot: { ...proof.snapshot!, stage: state } };
        const next = candidate(state, guard, path);
        const permits = guard === "beginFunding" ? outcome === "unresolved" :
          guard === "validateDraft" || guard === "recordFailure" ? closed[outcome] :
          guard === "requireReconciliation" ? !closed[outcome] :
          guard.startsWith("observe") ? outcome === "matched" : true;
        const native = requiredNative.some(name => name === guard);
        const verdict = evaluate(context, guard, packet);
        const cell = [state, path, guard, outcome].join("/");
        assert.equal(verdict.allowed ? verdict.next : undefined, permits ? next : undefined, cell);
        for (const patch of [{ schemaVersion: 2 }, { synthetic: false }, { profile: "localnet" },
          { profile: "devnet" }, { profile: "mainnet" }, { lane: "rpc" }, { lane: "recorded" }, { recorded: true }, { genesis: "recorded" }]) {
          const refusal = evaluate(context, guard, { ...packet, ...patch } as Proof);
          assert.equal(refusal.allowed, false, cell);
          if (native || "schemaVersion" in patch) assert.deepEqual(refusal, { allowed: false, reason: "native-evidence-required (F6/F7)" }, cell);
        }
        if (native) assert.deepEqual(verdict, { allowed: false, reason: "native-evidence-required (F6/F7)" }, cell);
      }
    }
  });

  test("missing proof leaves deny admissible transitions", () => {
    const fixed = ["policy.config", "policy.version", "policy.timing", "policy.mint", "policy.maxSupply",
      "policy.allocations", "mint.mint", "mint.supply", "mint.mintAuthority", "mint.freezeAuthority"];
    const curve = [...fixed, "curve.config", "curve.mint", "curve.admitted", "curve.publicationFinalized"];
    const snapshot = ["snapshot.stage", "snapshot.ownership", "snapshot.spent", "snapshot.residual"];
    const leaves = {
      validateDraft: fixed,
      beginFunding: [...fixed, "funding.action", "funding.consent", "funding.currentVersion", "funding.creatorBuy"],
      observePublication: [...curve, "receipts.source", "receipts.reviewedDebit", "receipts.spendable", "receipts.reviewedCredit"],
      observeCurveTrading: curve,
      observeGraduationPending: [...curve, "fill.finalized", "fill.sold", "fill.target", "fill.requiredReserve", "fill.netReserve"],
      recordIncomplete: [...snapshot, "interruption"],
      recordCreatorDeparture: [...snapshot, "departure.explicit", "departure.authority", "departure.verifiedAuthority"],
      recordFailure: [...snapshot, "failure.scope", "failure.finalized", "failure.protectedRightsIntact"],
      requireReconciliation: ["uncertainty"]
    };
    for (const guard of Object.keys(leaves) as (keyof typeof leaves)[]) {
      for (const state of LIFECYCLE_STATES) for (const path of paths) {
        if (!candidate(state, guard, path)) continue;
        assert.equal(decision(state, guard, path).allowed, true);
        for (const leaf of leaves[guard]) {
          const [group, field] = leaf.split(".");
          const packet = structuredClone({ ...proof, snapshot: { ...proof.snapshot!, stage: state } });
          const patch = field ? { [group]: { ...packet[group as keyof Proof] as object, [field]: undefined } } : { [group]: undefined };
          assert.equal(decision(state, guard, path, patch).allowed, false, [guard, state, path, leaf].join("/"));
        }
      }
    }
  });

  test("restoration requires the journal anchor, a current complete decision and a closed obligation", async () => {
    const { evaluateRestore } = await import("../src/guards.synthetic.js");
    const targets = ["draft", "validated", "funding", "published", "curve-trading", "graduation-pending", "migrating"] as const;
    for (const path of paths) for (const state of LIFECYCLE_STATES) for (const target of targets) {
      for (const anchor of [...targets, undefined]) {
        const context = { ...view, state, path };
        const packet: Proof = { ...proof, guard: "restore", path, recovery: { anchor: target, obligationsClosed: true,
          coverage: "complete", reviewed: true, authorityCurrent: true } };
        const result = evaluateRestore(context, anchor, target, packet, true);
        const possible = ["incomplete", "awaiting-reconciliation"].includes(state) && target === anchor &&
          target !== "migrating" && (path !== "direct-pool" || ["draft", "validated", "funding"].includes(target));
        assert.equal(result.allowed, possible, [state, path, target, anchor].join("/"));
        if (target === "migrating") assert.deepEqual(result, { allowed: false, reason: "native-evidence-required (F6/F7)" });
        const v2 = { ...packet, schemaVersion: 2 } as unknown as Proof;
        assert.deepEqual(evaluateRestore(context, anchor, target, v2, true),
          { allowed: false, reason: "native-evidence-required (F6/F7)" });

        for (const patch of [{ synthetic: false }, { profile: "devnet" }, { schemaVersion: 2 },
          { genesis: "other" }, { predecessor: "old" }, { project: "other" }, { binding: "other" }, { path: "other" },
          { policy: undefined }, { recovery: undefined }, ...[{ coverage: "partial" }, { reviewed: false },
            { authorityCurrent: false }, { obligationsClosed: false }, { anchor: undefined }].map(leaf =>
            ({ recovery: { ...packet.recovery, ...leaf } }))]) {
          assert.equal(evaluateRestore(context, anchor, target, { ...packet, ...patch } as Proof, true).allowed, false);
        }
        assert.equal(evaluateRestore(context, anchor, target, packet, false).allowed, false);
        for (const outcome of ["unresolved", "confirmed", "finalized-unreconciled", "matched", "partial", "mismatch",
          "incident", "finalized-no-success", "proven-no-dispatch"] as const) {
          const attempts = [{ step: "initial-funding", reserved: false, reservation: "cmd", outcome }];
          for (const patch of [{ synthetic: false }, { profile: "devnet" }, { profile: "localnet" }, { profile: "mainnet" },
            { lane: "recorded" }, { lane: "rpc" }, { recorded: true }, { schemaVersion: 2 }]) {
            assert.equal(evaluateRestore({ ...context, attempts }, anchor, target, { ...packet, ...patch } as Proof, true).allowed, false);
          }
          assert.equal(evaluateRestore({ ...context, attempts }, anchor, target, packet, true).allowed,
            possible && ["matched", "finalized-no-success", "proven-no-dispatch"].includes(outcome));
        }
      }
    }
  });

  test("finite amount vectors preserve signed differences across the full declared u64 range", async () => {
    const { classify } = await import("../src/model.synthetic.js");
    const { evidence, asset } = await import("./fixture.synthetic.js");
    const max = 18446744073709551615n;
    const cases = [[0n, 0n, 0n], [0n, 1n, 1n], [1n, 0n, -1n], [1n, 1n, 0n],
      [9007199254740992n, 9007199254740993n, 1n], [9007199254740993n, 9007199254740992n, -1n],
      [0n, max, max], [max, 0n, -max], [max-1n, max, 1n], [max, max, 0n]];
    for (const [expected, actual, difference] of cases) {
      const fee = { ...plan.full[1], asset: JSON.stringify(["simulation", "gas", 0]), amount: 1n };
      const resources = [...plan.request.resources, { resource: JSON.stringify(["payer", "simulation", "gas", 0]), version: 0n }];
      const intent = { ...plan, partial: undefined, request: { ...plan.request, resources }, full: [{ ...plan.full[0], amount: expected }, fee] };
      const witness = { ...evidence, movements: [{ ...evidence.movements[0], amount: actual }, fee], balances: [
        { account: "payer", asset: fee.asset, opening: 1n, closing: 0n }, { account: "fees", asset: fee.asset, opening: 0n, closing: 1n },
        { account: "payer", asset, opening: max, closing: max - actual },
        { account: "vault", asset, opening: 0n, closing: actual }
      ] };
      const result = classify(intent, witness);
      assert.equal(result.outcome, difference === 0n ? "matched" : "mismatch");
      assert.equal(result.differences[0].units, difference);
    }
  });
});
