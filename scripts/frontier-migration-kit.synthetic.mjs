// Test-profile composition only. Import sealed model internals from the offline kit.
import assert from "node:assert/strict";
import { evaluate } from "../packages/frontier-reconcile/dist/src/guards.synthetic.js";
import { classify, digest, label } from "../packages/frontier-reconcile/dist/src/model.synthetic.js";
import { plan, evidence, proof, view } from "../packages/frontier-reconcile/dist/test/fixture.synthetic.js";
import { fixture } from "../packages/frontier-migration/dist/test/fixture.synthetic.js";

for (const route of ["dbc-damm-v2","launchlab-cpmm"]) {
  const s = fixture(route);
  const scope = digest(s.binding);
  const attempts = ["initial-funding","publish-curve","final-fill"].map(step =>
    ({step,reservation:step,reserved:true,outcome:"matched"}));
  const guardView = {...view,path:route,project:s.binding.rights.project,binding:scope,state:"curve-trading",attempts};
  const guardProof = {...proof,path:route,project:guardView.project,binding:scope,guard:"observeGraduationPending",
    policy:{...proof.policy,config:scope,maxSupply:840n,allocations:[800n,40n]},
    mint:{...proof.mint,supply:840n},curve:{...proof.curve,config:scope},
    fill:{sold:800n,target:800n,requiredReserve:100n,netReserve:100n,finalized:true}};
  s.ports.fill = () => evaluate(guardView,"observeGraduationPending",guardProof).allowed ? s.fill : undefined;
  attempts.pop();
  assert.equal(s.step(),"ineligible");
  attempts.push({step:"final-fill",reservation:"fill",reserved:true,outcome:"matched"});

  for (const node of s.plan.nodes) {
    s.ports.observe = () => undefined;
    for (const phase of ["reserve","sign","simulation","send"]) assert.equal(s.step(),phase);
    const reservation = s.journal.checkpoint().length-4;
    const tx = node === "install" ? "install-tx" : "migration";
    const message = digest([scope,node,reservation]);
    const intent = {...plan,path:route,binding:scope,project:guardView.project,step:node,message};
    const witness = {...evidence,binding:scope,message,tx,commitment:"confirmed"};
    s.ports.observe = (_b,id) => {
      if (id !== node) return undefined;
      const result = classify(intent,witness);
      return {...s.binding,binding:s.binding,node,reservation,actor:"local",occurrence:witness.tx,
        payer:"operator",costAsset:"network",cost:0n,outcome:result.outcome === "matched" ? "matched" : "unknown"};
    };
    assert.equal(s.step(),"exposure-held");
    witness.commitment="finalized";
    witness.movements=witness.movements.map((leg,i) => i ? {...leg,to:"wrong-fee-account"} : leg);
    assert.equal(s.step(),"exposure-held");
    witness.movements=evidence.movements;
    assert.equal(s.step(),"close");
  }
  assert.equal(s.step(),"graduate");
  assert.equal(evaluate({...guardView,...label,state:"migrating"},"observeGraduation",guardProof).allowed,false);
}
