// Test-only composition of the public recon development kits with the sealed F4 model.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { GUARDS } from "@bark/lifecycle";
import { runContractKit } from "@bark/lifecycle/test-kit";
import { runLifecycleProperties } from "@bark/lifecycle/harness";
import { digest } from "../packages/frontier-reconcile/dist/src/model.synthetic.js";
import { scalar } from "../packages/frontier-reconcile/dist/src/scalar.synthetic.js";
import { evaluate } from "../packages/frontier-reconcile/dist/src/guards.synthetic.js";
import { evidence, fixture, funded, plan, seeds, view } from "../packages/frontier-reconcile/dist/test/fixture.synthetic.js";

const guards = Object.fromEntries(Object.keys(GUARDS).map(guard => [guard, ctx =>
  evaluate({ ...view,state:ctx.state },guard)]));
const results = runContractKit({ guards,reconcile:scalar });
assert.deepEqual(results.filter(r => ["fail","frontier-pending"].includes(r.status)),[]);
assert.deepEqual([results.length,results.filter(r => r.status === "pass").length],[52,32]);

// Keep every deferred V1 case individually accountable when the recon kit changes.
const { contractKit } = JSON.parse(readFileSync(new URL("../docs/frontier/F4-QUALIFICATION.json", import.meta.url), "utf8"));
assert.deepEqual(results.filter(row => row.status === "vector-needed").map(row => row.id).sort(),
  contractKit.vectorNeeded.map(row => row.id).sort());

// The wave-2 port is synchronous, F3 admission is async. Capture its deterministic
// command stream, execute each trace on fresh real sessions, then feed the measured
// observations back through the same seeded harness. Verify every command on replay.
const historical = { launchId:"synthetic-launch-a",conflictDomain:"synthetic-source-a",attemptId:"synthetic-attempt-a" };
const key = c => JSON.stringify([c.launchId,c.conflictDomain,c.attemptId]);
const noEffect = { newlyAdmittedEffect:false,newlyGraduated:false,protectedPrincipalReleased:0n };
for (const seed of seeds) {
  const traces = [];
  runLifecycleProperties(() => {
    const trace = [];
    traces.push(trace);
    return { observe(c) { trace.push(c); return noEffect; } };
  },seed);
  const responses = [];
  for (const trace of traces) {
    const scopes = [historical,...trace.filter(c => c.kind === "attempt")];
    const plans = [...new Map(scopes.map(c => [key(c),c])).values()].map(c => {
      const id = key(c);
      const account = c.conflictDomain;
      const resources = [{ resource:JSON.stringify([account,"simulation","Q",0]),version:0n }];
      return { ...plan,id,project:c.launchId,message:id,partial:[],
        full:plan.full.map(m => ({ ...m,from:account,to:c.launchId+m.to })),
        request:{ ...plan.request,account,operation:id,idempotencyKey:id,resources } };
    });
    for (const p of plans) delete p.partial;
    const observations = plans.flatMap(p => ["matched","mismatched"].map(verdict => ({
      ...evidence,ref:p.id+verdict,message:p.message,tx:p.id, movements:evidence.movements.map((m,i) =>
        ({ ...m,from:p.request.account,to:p.project+m.to,amount:m.amount-(i === 0 && verdict === "mismatched" ? 1n : 0n) })),
      balances:evidence.balances.map(b => ({ ...b,account:b.account === "payer" ? p.request.account : p.project+b.account })),
    })));
    const ctx = fixture(plans,observations);
    for (const project of new Set(plans.map(p => p.project)))
      ctx.transition(plans.find(p => p.project === project),"validateDraft");
    const initial = plans.find(p => p.id === key(historical));
    assert.equal(await ctx.journal.reserve(initial.id),true);
    ctx.transition(initial,"beginFunding");
    ctx.journal.expose(initial.id,"sign");
    const answers = [];
    for (const c of trace) {
      const p = plans.find(p => p.id === key(c));
      let admitted = false, graduated = false;
      if (p && c.kind === "attempt") {
        try {
          admitted = await ctx.journal.reserve(p.id);
          if (admitted) { ctx.transition(p,"beginFunding"); ctx.journal.expose(p.id,"sign"); }
        } catch (e) { assert.match(e.message,/fence|authority|stage/); }
      }
      if (p && c.kind === "graduate") graduated = ctx.transition(p,"observeGraduation").allowed;
      if (p && c.kind === "reconciliation") ctx.journal.observe(p.id,p.id+c.verdict);
      if (p && c.kind === "departure") ctx.transition(p,"recordCreatorDeparture");
      answers.push({ ...noEffect,newlyAdmittedEffect:admitted,newlyGraduated:graduated });
    }
    responses.push(answers);
  }
  let index = 0;
  runLifecycleProperties(() => {
    const trace = traces[index], answers = responses[index++];
    let i = 0;
    return { observe(c) { assert.deepEqual(c,trace[i]); return answers[i++]; } };
  },seed);
  assert.equal(index,traces.length);
}

// Exercise A03b's actual serializable contract, including its durable budget posting.
const { InMemorySerializableStore,grant,request,clock } = await import("../packages/frontier-fees/dist/test/fixtures.synthetic.js");
const funding = grant("synthetic-f4-store");
const req = request(funding);
const actualPlan = { ...plan,request:req,full:funding.review.gross.map((d,i) => ({
  index:String(i),from:"payer",to:"synthetic-vault"+i,asset:JSON.stringify(JSON.parse(d.resource).slice(1)),amount:d.units,
})) };
delete actualPlan.partial;
const actualWitness = { ...evidence, movements:[1000n,40n].map((amount,i) => ({
  index:String(i),from:"payer",to:"synthetic-vault"+i,asset:JSON.stringify(["synthetic-chain",i === 0 ? "X" : "G",0]),amount,
})) };
actualWitness.balances = actualWitness.movements.flatMap(m => [
  { account:m.from,asset:m.asset,opening:m.amount,closing:0n },{ account:m.to,asset:m.asset,opening:0n,closing:m.amount },
]);
const trustedClock = clock();
const f3 = new InMemorySerializableStore([{ ...funding,effectDigest:digest(actualPlan) }],funding.review.caps,() => trustedClock);
const connected = fixture([actualPlan],[actualWitness],f3);
await funded(connected,actualPlan);
assert.deepEqual(f3.projection("op").holds,funding.review.gross);
trustedClock.now = funding.expires;
assert.throws(() => connected.journal.expose(actualPlan.id,"simulation"),/expired/);
assert.equal(connected.journal.observe(actualPlan.id,actualWitness.ref).outcome,"matched");
assert.deepEqual(f3.projection("op").spent,funding.review.gross);
assert.deepEqual(f3.projection("op").holds,[]);

const concurrent = grant("synthetic-second","other-op");
const ample = funding.review.caps.map(d => ({ ...d,units:10000n }));
const store = new InMemorySerializableStore([funding,concurrent],ample,clock);
await store.commitReservation(req);
const otherRequest = { ...request(concurrent),resources:req.resources.map(r => ({ ...r,version:1n })) };
await assert.rejects(store.commitReservation(otherRequest),/unresolved shared funds/);
store.quarantine(req.operation,req.idempotencyKey,digest(actualWitness),[]);
await assert.rejects(store.commitReservation(otherRequest),/funds/);
const altered = { ...actualPlan,full:actualPlan.full.map(m => ({ ...m,to:"other-recipient" })) };
assert.throws(() => f3.verifyEffect(req,digest(altered)),/unbound reviewed effect/);

const { default:fc } = await import("fast-check");
const { fitsBudget } = await import("../packages/frontier-fees/dist/src/store.js");
const max = 2n**64n-1n;
for (const seed of seeds) {
    fc.assert(fc.property(fc.bigInt({ min:0n,max }),fc.bigInt({ min:0n,max }),fc.bigInt({ min:0n,max }),(c,h,a) => {
      assert.equal(fitsBudget(max,c,h,a),a <= max-c-h);
      assert.equal(fitsBudget(c+h+a,c,h,a),true);
      assert.equal(fitsBudget(c+h+a-1n,c,h,a),false);
    }),{ seed,numRuns:10000 });
}
