import assert from "node:assert/strict";
import test from "node:test";
import { evidence, fixture, funded, plan, Store } from "./fixture.synthetic.js";

test("two project reservations racing on shared physical funds produce a single effect", async () => {
  const b = { ...plan, id:"second",project:"second-launch",message:"second-message",request:{ ...plan.request,idempotencyKey:"second-command" } };
  const ctx = fixture([plan,b]);
  await assert.rejects(ctx.journal.reserve(plan.id),/authority/);
  for (const p of [plan,b]) assert.equal(ctx.transition(p,"validateDraft").allowed,true);
  const results = await Promise.allSettled([ctx.journal.reserve(plan.id),ctx.journal.reserve(b.id)]);
  assert.deepEqual(results.map(r => r.status),["fulfilled","rejected"]);
  assert.equal(ctx.store.keys.size,1);
  assert.throws(() => ctx.journal.expose(plan.id,"sign"),/stage/);
  assert.equal(ctx.transition(plan,"beginFunding").allowed,true);
  ctx.journal.expose(plan.id,"sign");
  const before = ctx.journal.checkpoint();
  for (const hint of ["acknowledged","synthetic-candidate","expired"]) assert.equal(ctx.journal.observe(plan.id,hint).outcome,"unresolved");
  assert.deepEqual(ctx.journal.checkpoint(),before);
  ctx.journal.observe(plan.id,evidence.ref);
  assert.deepEqual(ctx.store.posts.get("cmd"),[100n]);
  assert.equal(await ctx.journal.reserve(b.id),true);
});

test("restart at every effect boundary retains the latest hold and fences previous workers", async () => {
  for (const cut of ["intent","reserved","sign","simulation","send","confirmed","finalized"] as const) {
    const confirmed = { ...evidence,ref:"progress",commitment:"confirmed" as const };
    const ctx = fixture([plan],[confirmed,evidence]);
    ctx.transition(plan,"validateDraft");
    const start = ctx.journal.checkpoint();
    const admission = ctx.journal.reserve(plan.id);
    if (cut !== "intent") await admission;
    if (!["intent","reserved"].includes(cut)) {
      ctx.transition(plan,"beginFunding");
      ctx.journal.expose(plan.id,"sign");
      if (cut !== "sign") ctx.journal.expose(plan.id,"simulation");
      if (!["sign","simulation"].includes(cut)) ctx.journal.expose(plan.id,"send");
      if (cut === "confirmed" || cut === "finalized") ctx.journal.observe(plan.id,"progress");
      if (cut === "finalized") ctx.journal.observe(plan.id,evidence.ref);
    }
    const prior = ctx.journal;
    const head = prior.checkpoint();
    assert.throws(() => prior.restart(start.entries),/continuity/);
    ctx.journal = prior.restart(head.entries);
    assert.throws(() => prior.restart(head.entries),/stale/);
    assert.throws(() => prior.expose(plan.id,"sign"),/stale/);
    assert.deepEqual(ctx.journal.checkpoint(),head);
    if (cut === "intent") {
      await assert.rejects(admission,/stale/);
      assert.equal(await ctx.journal.reserve(plan.id),true);
    }
    if (!["intent","reserved"].includes(cut)) {
      assert.throws(() => ctx.journal.expose(plan.id,"sign"));
      assert.throws(() => ctx.journal.expose(plan.id,"simulation"));
      assert.equal(ctx.journal.observe(plan.id,evidence.ref).outcome,"matched");
      const closed = ctx.journal.checkpoint();
      assert.equal(ctx.journal.observe(plan.id,"progress").outcome,"matched");
      ctx.journal.observe(plan.id,evidence.ref);
      assert.equal(ctx.store.posts.size,1);
      assert.ok(ctx.journal.checkpoint().entries.length <= closed.entries.length+1);
    }
  }
});

test("contradictory finalized observations quarantine in both orders and partial receipts retain the fence", async () => {
  const short = { ...evidence,ref:"short",movements:[{ ...evidence.movements[0],amount:94n },evidence.movements[1]] };
  for (const order of [[evidence,short],[short,evidence]]) {
    const ctx = fixture([plan],order);
    await funded(ctx);
    for (const w of order) ctx.journal.observe(plan.id,w.ref);
    assert.equal(ctx.journal.status(plan.id).outcome,"incident");
    assert.throws(() => ctx.journal.expose(plan.id,"simulation"));
  }
  const ctx = fixture();
  await funded(ctx);
  ctx.authority.current = false;
  assert.throws(() => ctx.journal.expose(plan.id,"simulation"),/authority/);
  assert.equal(ctx.journal.observe(plan.id,evidence.ref).outcome,"matched");
});

test("lost F3 commit and closure acknowledgements replay only identical immutable operations", async () => {
  class Loss extends Store {
    lost = true;
    override async commitReservation(r: Parameters<Store["commitReservation"]>[0]) {
      const ack = await super.commitReservation(r);
      if (this.lost) { this.lost = false; throw Error("lost reservation reply"); }
      return ack;
    }
    override reconcile(t: Parameters<Store["reconcile"]>[0]) {
      const prior = this.posts.has(t.key);
      super.reconcile(t);
      if (!prior) throw Error("lost terminal reply");
    }
  }
  const ctx = fixture([plan],[evidence],new Loss());
  ctx.transition(plan,"validateDraft");
  await assert.rejects(ctx.journal.reserve(plan.id),/lost/);
  ctx.journal = ctx.journal.restart(ctx.journal.checkpoint().entries);
  assert.equal(await ctx.journal.reserve(plan.id),true);
  ctx.transition(plan,"beginFunding");
  ctx.journal.expose(plan.id,"sign");
  assert.throws(() => ctx.journal.observe(plan.id,evidence.ref),/lost/);
  assert.equal(ctx.journal.status(plan.id).outcome,"unresolved");
  ctx.journal = ctx.journal.restart(ctx.journal.checkpoint().entries);
  assert.equal(ctx.journal.observe(plan.id,evidence.ref).outcome,"matched");
  assert.deepEqual([...ctx.store.posts.values()],[[100n]]);
});

test("pre-exposure prevention, nested holds and exact predecessor restoration", async () => {
  const ctx = fixture();
  ctx.transition(plan,"validateDraft");
  await ctx.journal.reserve(plan.id);
  ctx.transition(plan,"beginFunding");
  assert.equal(ctx.transition(plan,"recordIncomplete").allowed,true);
  assert.equal(ctx.transition(plan,"requireReconciliation").allowed,true);
  const packet = ctx.proofs.get("verified")!;
  const restore = () => ctx.proofs.set("restore",{ ...packet, guard:"restore",predecessor:ctx.journal.revision(),
    recovery:{ anchor:"funding",coverage:"complete",reviewed:true,authorityCurrent:true,obligationsClosed:true } });
  restore();
  assert.equal(ctx.journal.restoreStage(plan.id,"funding","restore"),false);
  assert.equal(ctx.journal.preventDispatch(plan.id).outcome,"proven-no-dispatch");
  assert.deepEqual(ctx.store.posts.get("cmd"),[0n]);
  assert.equal(ctx.journal.restoreStage(plan.id,"funding","restore"),false);
  restore();
  assert.equal(ctx.journal.restoreStage(plan.id,"published","restore"),false);
  assert.equal(ctx.journal.restoreStage(plan.id,"funding","restore"),true);
  assert.throws(() => ctx.journal.expose(plan.id,"sign"));
  assert.equal(ctx.journal.observe(plan.id,evidence.ref).outcome,"incident");
  // money-ledger-008: a further retry is admitted when every earlier same-step attempt is negatively resolved and
  // lies on its retryOf chain; a sibling retry that skips a resolved attempt stays fenced.
  const attempt = (id: string, retryOf?: string) => ({ ...plan,id,message:id+"-message",...(retryOf ? { retryOf } : {}),
    request:{ ...plan.request,idempotencyKey:id+"-key" } });
  const [first,second,third,sibling] = [attempt("first"),attempt("second","first"),attempt("third","second"),attempt("sibling","first")];
  const retries = fixture([first,second,third,sibling]);
  retries.transition(first,"validateDraft");
  for (const p of [first,second]) {
    assert.equal(await retries.journal.reserve(p.id),true);
    assert.equal(retries.journal.preventDispatch(p.id).outcome,"proven-no-dispatch");
  }
  await assert.rejects(retries.journal.reserve(sibling.id),/shared effect fence/);
  assert.equal(await retries.journal.reserve(third.id),true);
});

test("qualified failed-fee accounting and historical earnings eligibility are disjoint", async () => {
  const failed = { ...evidence,execution:"rolled-back" as const,movements:[evidence.movements[1]],balances:[
    { ...evidence.balances[0],closing:115n },evidence.balances[2]] };
  const ctx = fixture([{ ...plan,failureFee:[plan.full[1]] }],[failed]);
  await funded(ctx);
  assert.throws(() => ctx.journal.preventDispatch(plan.id),/exposure/);
  assert.equal(ctx.journal.observe(plan.id,evidence.ref).outcome,"finalized-no-success");
  assert.equal(ctx.journal.receipt(plan.id),null);
  assert.deepEqual(ctx.store.posts.get("cmd"),[5n]);
  const success = fixture();
  await funded(success);
  success.journal.observe(plan.id,evidence.ref);
  const receipt = success.journal.receipt(plan.id);
  assert.equal(new Set(receipt?.movements.map(m => m.occurrence)).size,2);
  success.journal = success.journal.restart(success.journal.checkpoint().entries);
  assert.deepEqual(success.journal.receipt(plan.id),receipt);
});

test("unexpected custody quarantines both projects", async () => {
  const b = { ...plan,id:"other",project:"other-launch",message:"other-message",
    request:{ ...plan.request,account:"other-payer",idempotencyKey:"other-command",resources:[{ resource:'["other-payer","simulation","Q",0]',version:0n }] },
    full:[{ ...plan.full[0],from:"other-payer",to:"other-vault" }],partial:[{ ...plan.full[0],from:"other-payer",to:"other-vault",amount:40n }] };
  const changed = { ...evidence,ref:"wrong-vault",movements:[{ ...evidence.movements[0],to:"other-vault" },evidence.movements[1]] };
  class LostQuarantine extends Store {
    override quarantine(op: string,key: string) {
      const first = !this.quarantines.has(key);
      super.quarantine(op,key);
      if (first) throw Error("lost quarantine acknowledgement");
    }
  }
  const ctx = fixture([plan,b],[evidence,changed],new LostQuarantine());
  await funded(ctx);
  ctx.journal.observe(plan.id,evidence.ref);
  assert.ok(ctx.journal.receipt(plan.id));
  ctx.transition(b,"validateDraft");
  assert.throws(() => ctx.journal.observe(plan.id,changed.ref),/lost quarantine/);
  assert.equal(ctx.journal.receipt(plan.id),null);
  ctx.journal = ctx.journal.restart(ctx.journal.checkpoint().entries);
  assert.equal(ctx.journal.observe(plan.id,changed.ref).outcome,"incident");
  assert.equal(ctx.journal.receipt(plan.id),null);
  assert.ok(ctx.store.quarantines.has("cmd"));
  await assert.rejects(ctx.journal.reserve(b.id),/fence/);
});

test("consumed final fill fences later buys before the stage observation and rejects unreviewed residuals", async () => {
  const plans = ["initial-funding","publish-curve","final-fill","ordinary-buy","funding-continuation"].map(step => ({
    ...plan,tradeIntent:"review-"+step,step,id:step,message:step,request:{ ...plan.request,idempotencyKey:step,operation:step } }));
  plans.push({ ...plans[3],tradeIntent:"positive-control",id:"first-buy",message:"first-buy",request:{ ...plans[3].request,idempotencyKey:"first-buy",operation:"first-buy" } });
  const observations = plans.map(p => ({ ...evidence,message:p.message,tx:p.id,ref:p.id }));
  const ctx = fixture(plans,observations);
  await funded(ctx,plans[0]);
  ctx.journal.observe(plans[0].id,plans[0].id);
  await assert.rejects(ctx.journal.reserve("funding-continuation"),/authority/);
  const close = async (id: string) => {
    assert.equal(await ctx.journal.reserve(id),true);
    ctx.journal.expose(id,"sign");
    assert.equal(ctx.journal.observe(id,id).outcome,"matched");
  };
  await close("publish-curve");
  assert.equal(ctx.transition(plans[1],"observePublication").allowed,true);
  assert.equal(ctx.transition(plans[1],"observeCurveTrading").allowed,true);
  await close("first-buy");
  await close("final-fill");
  assert.equal(ctx.journal.state(plan.project),"curve-trading");
  await assert.rejects(ctx.journal.reserve("ordinary-buy"),/authority/);
  assert.equal(ctx.transition(plans[2],"observeGraduationPending").allowed,true);
  assert.deepEqual(ctx.transition(plans[2],"beginMigration"),{ allowed:false,reason:"native-evidence-required (F6/F7)" });
});

test("mismatch on one launch holds shared funds and a satisfied publication cannot be issued again", async () => {
  const b = { ...plan,id:"new",project:"second",message:"new",request:{ ...plan.request,idempotencyKey:"new" } };
  const ctx = fixture([plan,b],[{ ...evidence,movements:[{ ...evidence.movements[0],amount:94n },evidence.movements[1]] }]);
  ctx.transition(b,"validateDraft");
  await funded(ctx);
  assert.equal(ctx.journal.observe(plan.id,evidence.ref).outcome,"mismatch");
  await assert.rejects(ctx.journal.reserve(b.id),/fence/);
  const stages = [plan,{ ...plan,id:"p1",step:"publish-curve",message:"pm1",request:{ ...plan.request,idempotencyKey:"pc1" } },
    { ...plan,id:"p2",step:"publish-curve",message:"pm2",request:{ ...plan.request,idempotencyKey:"pc2" } }];
  const other = fixture(stages,stages.map(p => ({ ...evidence,message:p.message,tx:p.id,ref:p.id })));
  await funded(other);
  other.journal.observe(plan.id,plan.id);
  await other.journal.reserve("p1");
  other.journal.expose("p1","sign");
  other.journal.observe("p1","p1");
  await assert.rejects(other.journal.reserve("p2"),/fence/);
});

test("complete one-unit breach posts actual gross once under quarantine", async () => {
  const w = { ...evidence,movements:[{ ...evidence.movements[0],amount:96n },evidence.movements[1]],
    balances:[{ ...evidence.balances[0],closing:19n },{ ...evidence.balances[1],closing:104n },evidence.balances[2]] };
  const ctx = fixture([plan],[w]);
  await funded(ctx);
  for (let duplicate = 0; duplicate < 2; duplicate++) {
    const r = ctx.journal.observe(plan.id,w.ref);
    assert.equal(r.outcome,"mismatch");
    assert.equal(r.incidentOwner,"unassigned");
    assert.equal(r.differences[0].units,1n);
    assert.deepEqual(ctx.store.posts.get("cmd"),[101n]);
    assert.equal(ctx.journal.receipt(plan.id),null);
  }
});
