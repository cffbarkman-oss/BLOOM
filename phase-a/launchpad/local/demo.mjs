/** CLI and importable end-to-end deterministic example. No network/SDK/child process. */
import {pathToFileURL} from 'node:url';
import {fixturePlan,clock} from './fixtures.mjs';
import {start,execute,reconcile,unusedBudget,boostEligibility} from './lifecycle.mjs';
import {digest,POLICY} from './primitives.mjs';
const command=(id,type,payload={},outcome='MOCK_CONFIRMED',costUnits='0')=>({id:'mock-'+id,type,payload,outcome,costUnits});
const ctx=c=>({actorId:'mock-creator',now:clock,permissionVersion:POLICY,revoked:false,commandDigest:digest(c)});
export function runDemo(path='curve',decimals=6){
 const plan=fixturePlan(path,decimals);let state=start(plan);const run=c=>{state=execute(state,c,ctx(c)).state;};
 run(command('token','MOCK_CREATE_TOKEN',{},'MOCK_CONFIRMED','1000000'));
 if(path==='curve'){
  run(command('open','MOCK_START_CURVE'));run(command('milestone','MOCK_SCRIPTED_CURVE_MILESTONE',{grossUnits:plan.review.fees.grossUnits,soldUnits:plan.review.validated.draft.curve.saleUnits}));
  const unknown=command('graduate','MOCK_GRADUATE',{poolId:'mock-pool'},'MOCK_UNKNOWN','1000000');run(unknown);const original=state.snapshot.receipts.at(-1);const replay=execute(state,unknown,ctx(unknown));if(!replay.replayed||replay.receipt.id!==original.id)throw Error('DEMO_REPLAY_FAILED');
  const recovery={id:'mock-reconcile',pendingCommandId:unknown.id,pendingCommandDigest:digest(unknown),outcome:'MOCK_CONFIRMED'};state=reconcile(state,recovery,ctx(recovery)).state;
 }else{
  run(command('missing-market','MOCK_CREATE_DIRECT_POOL',{poolId:'mock-pool'},'MOCK_FAILED','1000000'));
  run(command('direct-retry','MOCK_CREATE_DIRECT_POOL',{poolId:'mock-pool'},'MOCK_CONFIRMED','1000000'));
 }
 const pool=state.snapshot.pool;run(command('migration','MOCK_MIGRATE_PROTECTED_POOL',{successorId:'mock-successor',tokenId:pool.tokenId,quoteId:pool.quoteId,baseUnits:pool.baseUnits,quoteUnits:pool.quoteUnits,rights:'MOCK_PRESERVED_RIGHTS',privateWithdrawal:false},'MOCK_CONFIRMED','1000000'));
 run(command('claim','MOCK_CLAIM_UNUSED',{recipientId:'mock-creator',amountUnits:unusedBudget(state)}));
 return {label:'DETERMINISTIC LOCAL MOCK / NO EXECUTION OR FUNDS',path,decimals,plan,state,boost:boostEligibility(state)};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const args=process.argv.slice(2);if(args.length===2&&args[0]==='--plan'&&['curve','direct'].includes(args[1]))console.log(JSON.stringify(fixturePlan(args[1]),null,2));
 else if(!args.length)console.log(JSON.stringify({label:'LOCAL MOCK EVIDENCE',runs:[runDemo('curve',6),runDemo('direct',8)]},null,2));
 else{console.error('Usage: node phase-a/launchpad/local/demo.mjs [--plan curve|direct]');process.exitCode=2;}
}
