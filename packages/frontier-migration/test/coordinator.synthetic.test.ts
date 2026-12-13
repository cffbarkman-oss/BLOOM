import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fixture } from "./fixture.synthetic.js";
import fc from "fast-check";
import { nativePorts, MigrationJournal, exactPlan } from "../src/coordinator.synthetic.js";

type Scenario = ReturnType<typeof fixture>;
function dispatch(s: Scenario) {
  for (const phase of ["reserve","sign","simulation","send"]) assert.equal(s.step(),phase);
}
function close(s: Scenario,node: string) {
  dispatch(s);
  s.observe(node);
  assert.equal(s.step(),"close");
  s.clear();
}
function prefix(s: Scenario) { close(s,"install"); close(s,"migrate"); }
const seeds = [20261203,1,42,314159,2147483647];

test("M01 threshold requires F4 finalized fill, terminal sale and actual reserve",()=>{
  for (const ready of [null,false,true]) for (const sold of [799n,800n,801n])
    for (const reserve of [99n,100n,101n]) for (const finalizedMatched of [true,false]) {
      const s=fixture();
      Object.assign(s.fill,{ready,sold,reserve,finalizedMatched});
      s.plan.reserves[1].gross=reserve;
      s.plan.reserves[1].residual=reserve-98n;
      const admit=ready && sold===800n && reserve>=100n && finalizedMatched;
      assert.equal(s.step(),admit?"reserve":"ineligible");
      assert.equal(s.journal.checkpoint().length,admit?1:0);
    }
});
test("M02 exact completing debit and output",()=>{
  for (const cap of [10n,11n,12n,13n]) {
    const s=fixture(); s.fill.cap=cap;
    assert.equal(s.step(),cap<11n?"ineligible":"reserve");
    s.fill.output--; assert.equal(s.step(),"ineligible");
  }
});
test("M03 seeded per-asset gross partition detects one-unit errors",()=>{
  const s = fixture();
  for (const seed of seeds) {
    fc.assert(fc.property(fc.bigInt({min:0n,max:(1n<<64n)-101n}), extra => {
      const q = s.plan.reserves[1];
      q.gross = 100n + extra;
      q.residual = 2n + extra;
      s.fill.reserve = q.gross;
      assert.equal(exactPlan(s.plan,s.fill),true);
      q.residual--;
      assert.equal(exactPlan(s.plan,s.fill),false);
    }),{seed,numRuns:10000,randomType:"xorshift128plus"});
  }
});
test("M04 fixed issue and initial net credit cannot offset across mints",()=>{
  const s=fixture(); s.plan.fixedSupply++; assert.equal(s.step(),"plan-conflict");
  s.plan.fixedSupply--; prefix(s); s.proof.initial=[37n,96n]; assert.equal(s.step(),"completion-held");
});
test("M05 reserve ratio and native opening spot checked independently",()=>{
  const s=fixture(); s.plan.terminalPrice=[2n,5n]; assert.equal(s.step(),"plan-conflict");
  s.plan.terminalPrice=[10n,4n]; prefix(s);
  for (const spot of [[2n,5n],[5000001n,2000000n],[0n,0n]] as const) {
    s.proof.nativeSpot=spot; assert.equal(s.step(),"completion-held");
  }
  s.proof.nativeSpot=[15n,6n]; assert.equal(s.step(),"graduate");
});
test("M06 concurrent prepare uses latest journal revision across workers",()=>{
  const s=fixture(), other=s.open(structuredClone(s.binding)).worker(s.ports);
  assert.throws(()=>s.open({...s.binding,rights:{...s.binding.rights,project:"alias"}}),/binding conflict/);
  assert.throws(()=>s.step(at=>{if(at==="prepare") assert.equal(other(s.binding),"reserve");}),/journal conflict/);
  assert.equal(s.step(),"exposure-held");
  assert.equal(s.journal.checkpoint().length,1);
});
test("M07 C1-C5 crash at reservation, separate exposure stages, lost result and reconciliation",()=>{
  for (const nodes of [["install"],["install","migrate"]]) for (const node of nodes)
    for (const cut of ["prepare","reserve","sign","simulation","send","receipt"]) {
    const s=fixture();
    s.plan.nodes=nodes;
    if (node==="migrate") close(s,"install");
    const crash=(at:string)=>{if(at===cut) throw Error("power cut");};
    assert.throws(()=>{
      for(let i=0;i<4;i++) s.step(crash);
      s.observe(node); s.step(crash);
    },/power cut/);
    s.restart();
    if(cut==="prepare") {assert.equal(s.step(),"reserve");continue;}
    if(cut!=="receipt") {
      assert.equal(s.step(),"exposure-held");
      s.observe(node,{outcome:"unknown"});assert.equal(s.step(),"exposure-held");
    }
    s.observe(node);assert.equal(s.step(),"close");
    assert.equal(s.journal.checkpoint().filter(e=>e.phase==="reserve" && e.node===node).length,1);
  }
});
test("M08 held maximum and actual gross failure cost under aggregate cap",()=>{
  const s=fixture();s.plan.cap=6n;close(s,"install");
  assert.equal(s.step(),"cap-exhausted");
  const failed=fixture();dispatch(failed);failed.observe("install",{outcome:"finalized-no-success",cost:5n});
  assert.equal(failed.step(),"exposure-held");
  for (const change of [{payer:"another"},{costAsset:"quote"}]) {
    failed.observe("install",{outcome:"finalized-no-success",cost:2n,...change});
    assert.equal(failed.step(),"exposure-held");
  }
  failed.observe("install",{outcome:"finalized-no-success",cost:2n});
  assert.equal(failed.step(),"failure");failed.restart();assert.equal(failed.step(),"failed");
  assert.equal(failed.journal.checkpoint().at(-1)?.receipt?.cost,2n);
});
test("M09 independently verified restrictions required at every prefix",()=>{
  const s=fixture();s.ports.protected=()=> "unqualified";assert.equal(s.step(),"F7-unqualified");
  s.ports.protected=()=> "restricted";close(s,"install");s.ports.protected=()=> "unqualified";
  assert.equal(s.step(),"F7-unqualified");assert.equal(s.journal.checkpoint().at(-1)?.node,"install");
});
test("M10 complete matching F4 packet required",()=>{
  const s=fixture();prefix(s);
  s.ports.completion=()=>undefined;assert.equal(s.step(),"completion-held");
  s.ports.completion=()=>s.proof;s.proof.finalizedMatched=false;assert.equal(s.step(),"completion-held");
  s.proof.finalizedMatched=true;s.proof.initialOccurrence="other";assert.equal(s.step(),"completion-held");
});
test("M11 C6-C8 recover exact residual, completion and consumer checkpoint",()=>{
  const s=fixture();dispatch(s);s.observe("install");
  const crash=(at:string)=>()=>s.step(phase=>{if(phase===at) throw Error("interrupted");});
  assert.throws(crash("close"),/interrupted/);s.restart();close(s,"migrate");
  assert.throws(crash("completion"),/interrupted/);assert.equal(s.journal.checkpoint().at(-1)?.phase,"close");
  s.restart();assert.throws(crash("graduate"),/interrupted/);
  const entries=s.journal.checkpoint();assert.throws(()=>s.journal.worker(s.ports,entries.slice(0,-1)),/tail/);
  s.restart();assert.equal(s.step(),"graduated");assert.deepEqual(s.journal.checkpoint(),entries);
  const markers = new Set<string>();
  const consume = () => s.journal.deliver(marker => {markers.add(JSON.stringify(marker));});
  assert.equal(consume(),true);s.restart();assert.equal(consume(),true);assert.equal(markers.size,1);
});
test("M12 reverted atomic group retains earlier prefix and books fee once",()=>{
  const s=fixture();close(s,"install");dispatch(s);s.observe("migrate",{outcome:"finalized-no-success",cost:1n});
  assert.equal(s.step(),"failure");assert.equal(s.step(),"failed");
  assert.deepEqual(s.journal.checkpoint().filter(e=>e.receipt).map(e=>[e.phase,e.receipt?.cost]),[["close",3n],["failure",1n]]);
});
test("M13 later funds cannot repair initial credit or lineage",()=>{
  const s=fixture();prefix(s);s.proof.initial=[38n,94n];assert.equal(s.step(),"completion-held");
  s.proof.initial=[38n,95n];s.proof.projection=s.project([{...s.event,pool:"unrelated"}]);assert.equal(s.step(),"completion-held");
});
test("M14 pause and unknown deny action independently of restriction",()=>{
  for(const availability of ["paused","unknown"] as const) {
    const s=fixture();s.ports.availability=()=>availability;assert.equal(s.step(),"action-unavailable");
    assert.deepEqual(s.journal.checkpoint(),[]);s.ports.protected=()=> "unqualified";assert.equal(s.step(),"F7-unqualified");
  }
});
test("M15 projection retains one stable identity and only finalized lineage can complete",()=>{
  const s=fixture();prefix(s);s.proof.projection=s.project([{...s.event,commitment:"confirmed"}]);
  assert.equal(s.step(),"completion-held");
  s.proof.projection=s.project([s.event,s.event]);assert.equal(s.proof.projection.projects.size,1);
  assert.equal(s.step(),"graduate");s.restart();assert.equal(s.step(),"graduated");
});
test("M16 external keeper closes observation only and cannot clear local uncertainty",()=>{
  const s=fixture();
  for(const node of s.plan.nodes) {
    s.observe(node,{actor:"external"});assert.equal(s.step(),"observe-external");s.restart();
    s.clear();assert.equal(s.step(),"exposure-held");s.observe(node,{actor:"external"});
    assert.equal(s.step(),"close");
  }
  assert.equal(s.step(),"graduate");assert.equal(s.journal.checkpoint().filter(e=>e.phase==="reserve").length,0);
  const race=fixture();dispatch(race);race.observe("install",{actor:"external"});assert.equal(race.step(),"observe-external");
  assert.equal(race.step(),"exposure-held");race.observe("install",{outcome:"proven-no-dispatch",cost:0n});
  assert.equal(race.step(),"no-dispatch");race.clear();assert.equal(race.step(),"exposure-held");
  race.observe("install",{actor:"external"});assert.equal(race.step(),"close");
  // money-ledger-007: an external receipt seen while the F4 fill is pending or absent is recorded unpinned and
  // closes once the fill resolves (also after restart); that close pins the validated plan and fill.
  const pendings=[(f:Scenario)=>{f.fill.finalizedMatched=false;return ()=>{f.fill.finalizedMatched=true;};},
    (f:Scenario)=>{const resolved=f.ports.fill;f.ports.fill=()=>undefined;return ()=>{f.ports.fill=resolved;};}];
  for(const pending of pendings) {
    const late=fixture();const resolve=pending(late);
    late.observe("install",{actor:"external"});assert.equal(late.step(),"observe-external");
    assert.equal(late.step(),"ineligible");resolve();late.restart();assert.equal(late.step(),"close");
    late.clear();late.fill.debit=12n;assert.equal(late.step(),"plan-conflict");
  }
  // money-ledger-007: the unpinned observation still fixes its node. A plan that drops or reorders install before
  // the pin refuses (no reserve or sign on migrate), and the original plan then closes install.
  for(const nodes of [["migrate"],["migrate","install"]]) for(const cleared of [false,true]) {
    const moved=fixture();moved.fill.finalizedMatched=false;
    moved.observe("install",{actor:"external"});assert.equal(moved.step(),"observe-external");
    moved.fill.finalizedMatched=true;const planned=moved.ports.plan;moved.ports.plan=()=>({...moved.plan,nodes});
    if(cleared) moved.clear();
    moved.restart();assert.equal(moved.step(),"plan-conflict");assert.equal(moved.step(),"plan-conflict");
    assert.deepEqual(moved.journal.checkpoint().map(e=>e.phase+":"+e.node),["observe-external:install"]);
    moved.ports.plan=planned;moved.observe("install",{actor:"external"});assert.equal(moved.step(),"close");
  }
});
test("M17 exact scope, F10 contract and sealed profiles",()=>{
  const s=fixture();assert.throws(()=>MigrationJournal.ledger()({...s.binding,rights:{...s.binding.rights,genesis:"unknown"}}),/scope/);
  // money-ledger-005: F8 needs distinct predecessor and successor, so the single-controller F10 fixture
  // contract (predecessor = successor = controller) cannot bind here; the settlement suite pins that shape.
  assert.throws(()=>MigrationJournal.ledger()({...s.binding,rights:{...s.binding.rights,successor:s.binding.rights.predecessor}}),/scope/);
  s.binding.rights.streams[0].intake="diverted";assert.equal(s.step(),"binding-conflict");
  const changed=MigrationJournal.ledger()(s.binding);assert.equal(changed.worker(s.ports)(s.binding),"F10-denied");
  const d=fixture();delete d.ports.destination;assert.equal(d.step(),"F10-denied");
  for(const settings of [{BARK_FRONTIER_PROFILE:"devnet"},{BARK_FRONTIER_PROFILE:"localnet"},{BARK_FRONTIER_F08:"test"}]) {
    const r=spawnSync(process.execPath,["--input-type=module","-e",'import "@bark/frontier-migration"'],{encoding:"utf8",env:settings});
    assert.equal(r.status,1);assert.match(r.stderr,/OwnerDecisionPending/);
  }
});
test("M18 missing, duplicated, misdirected and unattributed initial legs deny completion",()=>{
  const s=fixture();prefix(s);const [a,b]=s.proof.deductions;
  for(const legs of [[a],[a,b,b],[a,{...b,asset:a.asset}],[a,{...b,recipient:a.recipient}],[a,{...b,ordinal:""}]]) {
    s.proof.deductions=legs;assert.equal(s.step(),"completion-held");
  }
});
test("M19 both native provider paths and independent control remain unqualified",()=>{
  for(const route of ["dbc-damm-v2","launchlab-cpmm"] as const) {
    const s=fixture(route);const worker=s.journal.worker({...s.ports,...nativePorts});assert.equal(worker(s.binding),"F6-unqualified");
    assert.equal(nativePorts.protected(),"unqualified");assert.equal(nativePorts.destination.assess(s.binding.rights),"denied");
    assert.deepEqual(s.journal.checkpoint(),[]);
    prefix(s);assert.equal(s.step(),"graduate");
  }
});

test("F4 pending guard and finalized movement classifier feed the synthetic coordinator",()=>{
  const result=spawnSync(process.execPath,["scripts/frontier-migration-kit.synthetic.mjs"],{encoding:"utf8"});
  assert.equal(result.status,0,result.stderr);
});

test("late no-dispatch from the first reservation cannot discharge a retry",()=>{
  const s=fixture();assert.equal(s.step(),"reserve");s.restart();
  s.observe("install",{outcome:"proven-no-dispatch",cost:0n});assert.equal(s.step(),"no-dispatch");
  s.clear();assert.equal(s.step(),"reserve");
  s.observe("install",{reservation:0,outcome:"proven-no-dispatch",cost:0n});
  assert.equal(s.step(),"exposure-held");s.clear();s.restart();assert.equal(s.step(),"exposure-held");
  assert.equal(s.journal.checkpoint().filter(e=>e.phase==="no-dispatch").length,1);
});

test("M10 all 4096 combinations of scoped completion evidence",()=>{
  for (let mask=0;mask<4096;mask++) {
    const known=(bit:number)=>(mask & (1<<bit)) !== 0;
    const s=fixture();
    close(s,"install");
    dispatch(s);
    if (known(9)) {s.observe("migrate");assert.equal(s.step(),"close");s.clear();}
    // Independently remove one or more groups from a frozen positive packet.
    if (!known(0)) s.ports.fill=()=>undefined;
    if (!known(1)) s.binding.rights={...s.binding.rights,project:"other-project"};
    if (!known(2)) s.fill.ready=null;
    if (!known(3)) s.fill.finalizedMatched=false;
    s.proof.initial=[known(4)?38n:37n,known(5)?95n:94n];
    if (!known(6)) s.proof.deductions=[];
    if (!known(7)) s.proof.nativeSpot=[24999999n,10000000n];
    if (!known(8)) s.proof.initialOccurrence="later-deposit";
    if (!known(10)) s.ports.protected=()=>"unqualified";
    if (!known(11)) s.proof.finalizedMatched=false;
    assert.equal(s.step()==="graduate",mask===4095,"completion mask "+mask);
  }
});

test("an observed prefix without a matching rights witness blocks later synthetic admission", () => {
  for (const actor of ["local", "external"] as const) {
    const s = fixture();
    if (actor === "local") dispatch(s);
    s.observe("install", { actor });
    Reflect.deleteProperty(s.ports, "postEffect");
    if (actor === "external") assert.equal(s.step(), "observe-external");
    else assert.equal(s.step(), "close");
    const observed = s.journal.checkpoint().at(-1)!;
    assert.equal(observed.receipt?.occurrence, "install-tx");
    assert.equal(Reflect.get(observed, "postEffect"), null);
    s.restart();
    assert.equal(s.step(), "F7-unqualified");
    assert.equal(s.journal.checkpoint().length, actor === "local" ? 5 : 1);
  }
});

test("a failed receipt keeps a detached checkpoint of the fixture rights", () => {
  const s = fixture();
  dispatch(s);
  s.observe("install", { outcome: "finalized-no-success", cost: 1n });
  assert.equal(s.step(), "failure");
  const failed = s.journal.checkpoint().at(-1)!;
  assert.ok(failed.postEffect);
  assert.deepEqual(failed.postEffect.receipt, failed.receipt);
  assert.deepEqual(failed.postEffect.rightsAfter, s.binding.rights);
  failed.postEffect.receipt.cost = 9n;
  assert.equal(s.journal.checkpoint().at(-1)?.postEffect?.receipt.cost, 1n);
});

test("a witness from another receipt or rights scope leaves the observed prefix held", () => {
  for (const mismatch of ["receipt", "rights"] as const) {
    const s = fixture();
    const witness = s.ports.postEffect!;
    s.ports.postEffect = receipt => {
      const proof = witness(receipt)!;
      if (mismatch === "receipt") proof.receipt.occurrence = "other-occurrence";
      else proof.rightsAfter = { ...proof.rightsAfter, project: "other-project" };
      return proof;
    };
    close(s, "install");
    assert.equal(s.journal.checkpoint().at(-1)?.postEffect, null);
    s.ports.postEffect = witness;
    assert.equal(s.step(), "F7-unqualified");
  }
});
