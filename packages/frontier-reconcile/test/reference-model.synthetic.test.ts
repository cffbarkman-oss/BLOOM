import test from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { evidence, fixture, plan, seeds } from "./fixture.synthetic.js";

const b = { ...plan,id:"synthetic-b",project:"synthetic-launch-b",message:"synthetic-b",
  request:{ ...plan.request,idempotencyKey:"cmd-b",operation:"op-b" } };
function independent(other: typeof b) {
  const payer = "independent";
  return { ...other,request:{ ...other.request,account:payer,resources:[{ resource:'["independent","simulation","Q",0]',version:0n }] },
    full:other.full.map(m => ({ ...m,from:payer,to:payer+m.to })),partial:other.partial!.map(m => ({ ...m,from:payer,to:payer+m.to })) };
}

test("scheduled two-worker admissions preserve the shared effect fence through the F3 reply and restart", async () => {
  for (const seed of seeds) await fc.assert(fc.asyncProperty(fc.boolean(),fc.boolean(),fc.boolean(),fc.boolean(),
    async (disjoint,reverse,restart,revoke) => {
      const second = disjoint ? independent(b) : b;
      const ctx = fixture([plan,second]);
      ctx.transition(plan,"validateDraft");
      ctx.transition(second,"validateDraft");
      const order = reverse ? [second,plan] : [plan,second];
      const delayed = order.map(p => ctx.journal.reserve(p.id));
      // Both workers have run to their first await. Their F4 intents are durable.
      const granted = revoke || restart ? 0 : disjoint ? 2 : 1;
      if (restart) ctx.journal = ctx.journal.restart(ctx.journal.checkpoint().entries);
      if (revoke) ctx.authority.current = false;
      const acks = await Promise.allSettled(delayed);
      assert.equal(acks.filter(r => r.status === "fulfilled" && r.value).length,granted);
      assert.equal(ctx.store.keys.size,disjoint ? 2 : 1);
      assert.equal(ctx.store.posts.size,0);
      if (!disjoint) assert.equal(acks[1].status,"rejected");
      for (const p of order) assert.throws(() => ctx.journal.expose(p.id,"sign"));
      // money-ledger-009: every committed F3 reservation is released with the zero-effect terminal, also one whose
      // F4 "reserved" append was refused (authority revoked, or a stale writer after restart) and so stayed at intent.
      for (const p of order) {
        if (ctx.store.keys.has(p.request.idempotencyKey)) assert.equal(ctx.journal.preventDispatch(p.id).outcome,"proven-no-dispatch");
        else assert.throws(() => ctx.journal.preventDispatch(p.id),/exposure cannot be excluded/);
      }
      assert.equal(ctx.store.posts.size,ctx.store.keys.size);
    }),{ seed,numRuns:1000 });
});

test("bounded journal model reaches fixpoint for two attempts on shared and disjoint funds", async () => {
  // D=validated, R=reserved, E=exposed, M=matched, X=prevented. Duplicate,
  // refused and restart commands do not introduce new financial states.
  const actions = ["reserve","expose","match","prevent","restart"] as const;
  type Command = [0|1,typeof actions[number]];
  for (const shared of [true,false]) {
    const second = shared ? b : independent(b);
    const plans = [plan,second];
    const observed = plans.map((p,i) => ({ ...evidence,ref:p.id,tx:p.id,message:p.message,
      movements:evidence.movements.map(m => i === 1 && !shared ? { ...m,from:"independent",to:"independent"+m.to } : m),
      balances:evidence.balances.map(v => i === 1 && !shared ? { ...v,account:v.account === "payer" ? "independent" : "independent"+v.account } : v) }));
    const queue: Command[][] = [[]];
    const seen = new Set(["DD"]);
    for (let cursor = 0; cursor < queue.length; cursor++) {
      for (const who of [0,1] as const) for (const action of actions) {
        const path:Command[] = [...queue[cursor],[who,action]];
        const ctx = fixture(plans,observed);
        const state = ["D","D"];
        plans.forEach(p => ctx.transition(p,"validateDraft"));
        for (const [actor,op] of path) {
          const p = plans[actor], prior = state[actor], other = state[1-actor];
          if (op === "reserve") {
            const permit = prior === "D" && !(shared && ["R","E"].includes(other));
            if (permit) {
              assert.equal(await ctx.journal.reserve(p.id),true);
              assert.equal(ctx.transition(p,"beginFunding").allowed,true);
              state[actor] = "R";
            } else {
              assert.equal(await ctx.journal.reserve(p.id).catch(() => false),false);
            }
          } else if (op === "expose") {
            if (prior === "R") { ctx.journal.expose(p.id,"sign"); state[actor] = "E"; }
            else assert.throws(() => ctx.journal.expose(p.id,"sign"));
          } else if (op === "match" && prior !== "X") {
            const verdict = ctx.journal.observe(p.id,p.id);
            if (prior === "E" || prior === "M") state[actor] = "M";
            assert.equal(verdict.outcome,state[actor] === "M" ? "matched" : "unresolved");
          } else if (op === "prevent") {
            if (prior === "R" || prior === "X") {
              assert.equal(ctx.journal.preventDispatch(p.id).outcome,"proven-no-dispatch");
              state[actor] = "X";
            } else assert.throws(() => ctx.journal.preventDispatch(p.id));
          } else if (op === "restart") {
            ctx.journal = ctx.journal.restart(ctx.journal.checkpoint().entries);
          }
          assert.equal(ctx.store.keys.size,state.filter(v => v !== "D").length);
          assert.equal(ctx.store.posts.size,state.filter(v => v === "M" || v === "X").length);
        }
        const key = state.join("");
        if (!seen.has(key)) { seen.add(key); queue.push(path); }
      }
    }
    assert.equal(seen.size,shared ? 21 : 25);
  }
});
