import { isDeepStrictEqual } from "node:util";
import { projectEvents, createVenueRegistry, type FixtureEvent } from "@bark/projection";
import { MigrationJournal, label, type Binding, type Completion, type Fill, type Plan, type Ports, type Receipt } from "../src/coordinator.synthetic.js";

export function fixture(route: Binding["route"] = "dbc-damm-v2") {
  const streams = ["curve","pool"].map(pool => ({
    pool, earningInterval: pool+"-interval", mint: "quote", tokenProgram: "spl", decimals: 0,
    rightAccount: pool+"-right", collector: "fee-only", source: pool+"-fees", intake: "project-fees",
    feeOnlyAuthorityProof: "graph", backingVaultProof: "segregated", beneficiaryLot: "original-lot",
    instructionRevision: "v1", remainingRight: [1n,3n] as const, authorizedDestination: "beneficiary",
    occurrenceAllocation: pool+"-allocation",
  }));
  const binding: Binding = {...label,route,mint:"base",rights:{...label,mode:"simulation",predecessorCheckpoint:"last-curve",successorCheckpoint:"first-pool",project:"project",predecessor:"curve",
    successor:"pool",cutoverCheckpoint:"cutover",migrationOccurrence:"migration",programRevision:"settlement-v1",
    providerRevision:"pool-program",streams}};
  const reviewed = structuredClone(binding.rights);
  const fill: Fill = {...label,finalizedMatched:true,ready:true,sold:800n,target:800n,reserve:100n,threshold:100n,
    debit:11n,cap:13n,output:4n,expectedOutput:4n};
  const plan: Plan = {...label,reserves:[
    {asset:"base",gross:40n,residual:1n,net:38n,deductions:[{asset:"base",recipient:"base-fee",ordinal:"0.1",units:1n}]},
    {asset:"quote",gross:100n,residual:2n,net:95n,deductions:[{asset:"quote",recipient:"quote-fee",ordinal:"0.2",units:3n}]},
  ], fixedSupply:840n,otherAllocation:0n,terminalPrice:[5n,2n],nodes:["install","migrate"],payer:"operator",costAsset:"network",maxCost:4n,cap:8n};
  const event: FixtureEvent = {synthetic:true,projectId:"project",chain:"solana-localnet",mint:"base",
    pool:"pool",programId:"pool-program",source:"bark",kind:"graduation",index:0,slot:12,signature:"migration",
    id:"migration:bark:graduation:0",commitment:"finalized",blockTime:1,observedAt:"1970-01-01T00:00:01.000Z",
    payload:{type:"migration",fromCurve:"curve"}};
  const project = (events: FixtureEvent[]) => projectEvents({synthetic:true,read:()=>events},
    createVenueRegistry([{programId:"pool-program",role:"pool",name:"synthetic",accounts:{}}]));
  const proof: Completion = {...label,projection:project([event]), initial:[38n,95n], nativeSpot:[5n,2n],
    deductions:structuredClone(plan.reserves.flatMap(r=>r.deductions)),initialOccurrence:"migration",finalizedMatched:true};
  let receipt: Receipt | undefined;
  const ports: Ports = {fill:()=>fill,plan:()=>plan,protected:()=>"restricted",availability:()=>"enabled",
    postEffect: observed => ({...label,receipt:structuredClone(observed),rightsAfter:structuredClone(reviewed)}),
    destination:{assess: contract => isDeepStrictEqual(contract,reviewed) ? "synthetic-bound" : "denied"},
    observe:(_binding,node)=>receipt?.node === node ? receipt : undefined,completion:()=>proof};
  const open = MigrationJournal.ledger();
  const journal = open(binding);
  let worker = journal.worker(ports);
  function observe(node: string, changes: Partial<Receipt> = {}) {
    const reservation = changes.actor === "external" ? null :
      journal.checkpoint().map(e => e.phase === "reserve" && e.node === node).lastIndexOf(true);
    receipt = {...label,reservation,binding:structuredClone(binding),node,actor:"local",payer:"operator",costAsset:"network",outcome:"matched",cost:3n,
      occurrence:node === "migrate" ? "migration" : "install-tx",...changes};
  }
  return {open,binding,plan,fill,proof,ports,event,project,journal,observe,clear:()=>{receipt=undefined;},
    step:(cut?: Parameters<typeof worker>[1]) => worker(binding,cut), restart:()=>{worker=journal.worker(ports);}};
}
