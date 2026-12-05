import assert from "node:assert/strict";
import test from "node:test";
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
