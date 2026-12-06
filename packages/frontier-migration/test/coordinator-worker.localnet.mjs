// Each invocation starts a new F8 ledger. Only the public intent and a new bank
// observation cross the worker boundary. Signing and dispatch belong to the relay.
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { parentPort, workerData } from "node:worker_threads";
import { projectEvents, createVenueRegistry } from "@bark/projection";
import { MigrationJournal, label } from "../dist/src/coordinator.synthetic.js";
import { createTestEngine } from "../../frontier-curve/dist/src/engine.js";
import { ExactRationalPolicy } from "../../frontier-curve/dist/src/policy.js";
import { preferred } from "../../frontier-curve/dist/test/fixtures/f1.synthetic.js";

const {cut, intent, bank} = workerData;
assert.equal(bank.genesis, intent.genesis);
const {params} = preferred;
const engine = createTestEngine(params, ExactRationalPolicy, "exact-out");
const trade = engine.quote(engine.opening, "buy", "exact-out", params.saleInventory);
const spot = engine.spotPrice(trade.stateAfter);
const fill = {...label, finalizedMatched:true, ready:bank.sold === params.saleInventory,
  sold:bank.sold, target:params.saleInventory, reserve:bank.tradeReserve, threshold:params.netQuoteTarget,
  debit:trade.amountIn, cap:params.netQuoteTarget, output:bank.sold, expectedOutput:trade.amountOut};
const rights = {...label, mode:"simulation", project:intent.state, predecessor:intent.vault,
  successor:intent.successor, migrationOccurrence:intent.signature, providerRevision:intent.program,
  programRevision:intent.elfSha256, predecessorCheckpoint:intent.vault, successorCheckpoint:intent.successor,
  cutoverCheckpoint:intent.signature, streams:[]};
const binding = {...label, route:"dbc-damm-v2", mint:intent.base, rights};
const plan = {...label, nodes:["handoff"], payer:intent.payer, costAsset:"lamports", maxCost:10000n, cap:10000n,
  fixedSupply:params.maxSupply, otherAllocation:0n, terminalPrice:[spot.numerator,spot.denominator],
  reserves:[[intent.base,params.netPoolTokens],[intent.quote,trade.stateAfter.actualQuoteReserve]].map(
    ([asset,net]) => ({asset,net,gross:net,residual:0n,deductions:[]}))};
const journal = MigrationJournal.ledger()(binding);
const receipt = bank.migrated && {...label,binding,node:"handoff",actor:"local",reservation:0,
  outcome:"matched",occurrence:intent.signature,payer:intent.payer,costAsset:"lamports",cost:bank.fee};
function completion() {
  if (!receipt) return undefined;
  const event = {synthetic:true,projectId:rights.project,chain:"solana-localnet",mint:intent.base,
    pool:rights.successor,programId:intent.program,source:"bark",kind:"graduation",index:0,slot:bank.effectSlot,
    signature:intent.signature,id:intent.signature+":bark:graduation:0",commitment:"finalized",
    blockTime:bank.blockTime,observedAt:new Date(bank.blockTime*1000).toISOString(),payload:{type:"migration",fromCurve:rights.predecessor}};
  const projection = projectEvents({synthetic:true,read:()=>[event]},
    createVenueRegistry([{programId:intent.program,role:"pool",name:"synthetic",accounts:{}}]));
  return {...label,projection,initial:bank.deposits,nativeSpot:[bank.deposits[1],bank.deposits[0]],
    deductions:[],initialOccurrence:intent.signature,finalizedMatched:true};
}
let reconcile = false;
const worker = journal.worker({fill:()=>fill,plan:()=>plan,completion,
  protected:()=>bank.protected ? "restricted" : "unqualified",
  destination:{assess:contract=>isDeepStrictEqual(contract,rights) ? "synthetic-bound" : "denied"},
  postEffect:observed=>bank.migrated && isDeepStrictEqual(observed,receipt)
    ? {...label,receipt:observed,rightsAfter:rights} : undefined,
  availability:()=>"enabled",observe:()=>reconcile ? receipt : undefined});
function interrupt(phase) {
  if (phase === cut) {
    parentPort.postMessage({cut});
    process.exit(23);
  }
}
if (!fill.ready) {
  assert.equal(worker(binding),"ineligible");
  parentPort.postMessage({phase:"ineligible"});
} else {
  // Rebuild only this single pinned reservation. Replayed phases have no I/O.
  // The relay can dispatch only the original envelope, once custody is checked.
  for (const phase of ["reserve","sign","simulation","send"]) assert.equal(worker(binding,interrupt),phase);
  if (!bank.migrated) parentPort.postMessage({phase:"dispatch",signature:intent.signature});
  else {
    reconcile = true;
    for (const phase of ["close","graduate","graduated"]) assert.equal(worker(binding,interrupt),phase);
    let marker;
    assert.ok(journal.deliver(value=>{ marker=value; }));
    parentPort.postMessage({phase:"graduated",occurrence:marker.occurrence});
  }
}
