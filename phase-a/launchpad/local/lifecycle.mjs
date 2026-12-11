/** Deterministic scripted ledger. Never constructs or submits a chain instruction. */
import {assertPlan} from './contract.mjs';
import {units,need,keys,id,utc,digest,seal,verify,POLICY} from './primitives.mjs';
const sum=values=>values.reduce((a,b)=>a+units(b),0n);
const commandTypes=['MOCK_CREATE_TOKEN','MOCK_START_CURVE','MOCK_SCRIPTED_CURVE_MILESTONE','MOCK_GRADUATE','MOCK_CREATE_DIRECT_POOL','MOCK_MIGRATE_PROTECTED_POOL','MOCK_CLAIM_UNUSED'];
function initial(plan){const d=plan.review.validated.draft;return {stage:'MOCK_PLAN_CONFIRMED',lastObservedAt:plan.review.terms.issuedAt,resumeStage:null,pending:null,closed:false,supply:{unissuedUnits:d.token.maximumUnits,unallocatedUnits:'0',curveUnits:'0',soldUnits:'0',migrationUnits:'0',poolUnits:'0'},spentCostUnits:'0',committedQuoteUnits:'0',claimedUnusedUnits:'0',reservedUnknownCostUnits:'0',trade:null,pool:null,graduatedAt:null,receipts:[]};}
function invariant(s,p){
 const d=p.review.validated.draft,t=p.review.terms;need(sum(Object.values(s.supply))===units(d.token.maximumUnits),'FIXED_SUPPLY_CONSERVATION');
 need(sum([s.spentCostUnits,s.committedQuoteUnits,s.claimedUnusedUnits])<=units(t.budgetUnits),'CREATOR_BUDGET_CONSERVATION');need(units(s.spentCostUnits)<=units(t.maxCostUnits)&&sum([s.spentCostUnits,s.committedQuoteUnits])<=units(t.maxDebitUnits),'REVIEWED_COST_OR_DEBIT_CAP');
 if(s.pool)need(s.pool.protected===true&&s.pool.privateWithdrawal===false&&s.pool.baseUnits===s.supply.poolUnits&&s.pool.tokenId===d.token.id&&s.pool.quoteId===d.quote.id,'PROTECTED_POOL_RIGHTS_REQUIRED');
 if(s.trade)need(s.trade.integrity===p.review.fees.integrity,'OWED_FEE_ENTITLEMENTS_PRESERVED');
}
function context(p,c,command,fresh=true){keys(c,['actorId','now','permissionVersion','revoked','commandDigest']);need(c.commandDigest===digest(command),'EXACT_COMMAND_CONSENT_DIGEST_REQUIRED');utc(c.now);need(c.actorId===p.consent.actorId,'CREATOR_PERMISSION_REQUIRED');need(typeof c.revoked==='boolean','EXPLICIT_REVOCATION_STATE');if(fresh)need(c.permissionVersion===POLICY&&!c.revoked&&p.review.terms.issuedAt<=c.now&&c.now<p.review.terms.expiresAt,'EXPIRED_CHANGED_OR_REVOKED_REVIEW');}
function validateCommand(c){keys(c,['id','type','costUnits','outcome','payload']);id(c.id);need(commandTypes.includes(c.type),'UNKNOWN_OR_PRIVATE_OPERATION_FORBIDDEN');units(c.costUnits);need(['MOCK_CONFIRMED','MOCK_UNKNOWN','MOCK_FAILED'].includes(c.outcome),'EXPLICIT_MOCK_OUTCOME_REQUIRED');need(c.payload&&Object.getPrototypeOf(c.payload)===Object.prototype,'EXPLICIT_MOCK_PAYLOAD');}
function activeStage(s){return s.resumeStage??s.stage;}
function effect(s,p,c,ctx){
 const d=p.review.validated.draft,t=p.review.terms,stage=activeStage(s),path=p.review.validated.path;
 const requireStage=value=>need(stage===value,'WRONG_MOCK_LIFECYCLE_STAGE');
 need(!s.closed,'CLAIM_CLOSED_WORKFLOW');
 if(c.type==='MOCK_CREATE_TOKEN'){
  keys(c.payload,[]);requireStage('MOCK_PLAN_CONFIRMED');s.supply.unissuedUnits='0';s.supply.unallocatedUnits=d.token.maximumUnits;s.stage='MOCK_TOKEN_READY';
 }else if(c.type==='MOCK_START_CURVE'){
  keys(c.payload,[]);requireStage('MOCK_TOKEN_READY');need(path==='curve_to_pool','CURVE_TEMPLATE_REQUIRED');s.supply.unallocatedUnits='0';s.supply.curveUnits=d.curve.saleUnits;s.supply.migrationUnits=d.curve.netPoolUnits;s.stage='MOCK_CURVE_ACTIVE';
 }else if(c.type==='MOCK_SCRIPTED_CURVE_MILESTONE'){
  keys(c.payload,['grossUnits','soldUnits']);requireStage('MOCK_CURVE_ACTIVE');need(c.payload.grossUnits===p.review.fees.grossUnits&&c.payload.soldUnits===d.curve.saleUnits,'EXACT_SCRIPTED_MILESTONE_ONLY');s.supply.curveUnits='0';s.supply.soldUnits=d.curve.saleUnits;s.trade=p.review.fees;s.stage='MOCK_GRADUATION_READY';
 }else if(c.type==='MOCK_GRADUATE'||c.type==='MOCK_CREATE_DIRECT_POOL'){
  keys(c.payload,['poolId']);id(c.payload.poolId);const curve=c.type==='MOCK_GRADUATE';requireStage(curve?'MOCK_GRADUATION_READY':'MOCK_TOKEN_READY');need(path===(curve?'curve_to_pool':'direct_pool'),'DISTINCT_POOL_PATH_REQUIRED');
  const base=curve?d.curve.netPoolUnits:d.direct.baseDepositUnits,quote=curve?d.curve.netQuoteUnits:d.direct.quoteDepositUnits;
  if(curve){s.supply.migrationUnits='0';s.graduatedAt=ctx.now;}else{s.supply.unallocatedUnits=(units(s.supply.unallocatedUnits)-units(base)).toString();s.committedQuoteUnits=quote;}
  s.supply.poolUnits=base;s.pool={id:c.payload.poolId,tokenId:d.token.id,quoteId:d.quote.id,baseUnits:base,quoteUnits:quote,protected:true,privateWithdrawal:false,migrations:0};s.stage='MOCK_POOL_ACTIVE';
 }else if(c.type==='MOCK_MIGRATE_PROTECTED_POOL'){
  keys(c.payload,['successorId','tokenId','quoteId','baseUnits','quoteUnits','rights','privateWithdrawal']);requireStage('MOCK_POOL_ACTIVE');need(s.pool.migrations===0,'ONE_REVIEWED_SUCCESSOR_ONLY');
  need(c.payload.successorId===t.allowedSuccessorId&&c.payload.tokenId===s.pool.tokenId&&c.payload.quoteId===s.pool.quoteId&&c.payload.baseUnits===s.pool.baseUnits&&c.payload.quoteUnits===s.pool.quoteUnits&&c.payload.rights==='MOCK_PRESERVED_RIGHTS'&&c.payload.privateWithdrawal===false,'SUCCESSOR_MUST_PRESERVE_ALL_MOCK_RIGHTS');
  if(d.lockProfile==='MOCK_DBC_CANDIDATE_A')need(Date.parse(ctx.now)-Date.parse(s.graduatedAt)>=25*60*60*1000,'PROVISIONAL_DBC_25H_CONTROLLER_GATE');
  s.pool.id=c.payload.successorId;s.pool.migrations=1;s.stage='MOCK_POOL_ACTIVE';
 }else if(c.type==='MOCK_CLAIM_UNUSED'){
  keys(c.payload,['recipientId','amountUnits']);need(stage==='MOCK_POOL_ACTIVE'||s.resumeStage!==null,'KNOWN_COMPLETION_OR_FAILURE_REQUIRED');need(c.costUnits==='0'&&c.outcome==='MOCK_CONFIRMED','CLAIM_HAS_NO_NEW_COST_OR_UNKNOWN_SUBMISSION');need(c.payload.recipientId===t.refundOwnerId,'ENTITLED_REFUND_OWNER_ONLY');
  const unused=units(t.budgetUnits)-sum([s.spentCostUnits,s.committedQuoteUnits,s.claimedUnusedUnits]);need(unused>0n&&units(c.payload.amountUnits)===unused,'ONLY_UNUSED_UNCOMMITTED_FIXTURE_BUDGET');s.claimedUnusedUnits=(units(s.claimedUnusedUnits)+unused).toString();s.closed=true;s.stage='MOCK_CLOSED_UNUSED_CLAIMED';
 }
 s.resumeStage=null;
}
function charge(s,p,c){s.spentCostUnits=(units(s.spentCostUnits)+units(c.costUnits)).toString();invariant(s,p);}
function receipt(s,p,command,status,cost,related=null){const previous=s.receipts.at(-1)?.integrity??null;const r=seal({kind:'MOCK_RECEIPT',sequence:s.receipts.length+1,id:'mock-receipt-'+digest({family:p.familyId,command:command.id,status,previous}).slice(0,20),familyId:p.familyId,operationId:p.operationId,commandId:command.id,commandDigest:digest(command),status,stage:s.stage,costUnits:cost,relatedReceiptId:related,previousReceiptDigest:previous,broadcastable:false,actualTransactionIds:[]});s.receipts.push(r);return r;}
function apply(s,p,event){
 keys(event,['kind','command','context']);context(p,event.context,event.command,event.kind==='COMMAND');need(event.context.now>=s.lastObservedAt,'LOCAL_CLOCK_CANNOT_REWIND');s.lastObservedAt=event.context.now;const c=event.command;
 if(event.kind==='RECONCILE'){
  keys(c,['id','pendingCommandId','pendingCommandDigest','outcome']);id(c.id);need(s.pending&&c.pendingCommandId===s.pending.command.id&&c.pendingCommandDigest===digest(s.pending.command),'EXACT_PENDING_CORRELATION_REQUIRED');need(['MOCK_CONFIRMED','MOCK_FAILED'].includes(c.outcome),'UNKNOWN_IS_NOT_RECONCILIATION');
  const pending=s.pending,original=pending.command;s.pending=null;s.reservedUnknownCostUnits='0';s.stage=pending.stage;s.resumeStage=pending.resumeStage;
  charge(s,p,original);if(c.outcome==='MOCK_CONFIRMED')effect(s,p,original,pending.context);else{s.resumeStage=activeStage(s);s.stage='MOCK_RECOVERY_PENDING';}
  receipt(s,p,c,c.outcome,original.costUnits,pending.receiptId);invariant(s,p);return;
 }
 need(event.kind==='COMMAND','CLOSED_EVENT_TYPES');validateCommand(c);need(!s.pending,'UNKNOWN_PENDING_RECONCILE_BEFORE_RETRY_OR_CLAIM');
 // Preflight every outcome against the same exact payload and reviewed budget.
 const probe=structuredClone(s);charge(probe,p,c);effect(probe,p,c,event.context);invariant(probe,p);
 if(c.outcome==='MOCK_UNKNOWN'){
  const stage=s.stage,resumeStage=s.resumeStage;s.stage='MOCK_RECOVERY_PENDING';s.reservedUnknownCostUnits=c.costUnits;const r=receipt(s,p,c,'MOCK_UNKNOWN','0');s.pending={command:c,context:event.context,stage,resumeStage,receiptId:r.id};
 }else if(c.outcome==='MOCK_FAILED'){
  charge(s,p,c);s.resumeStage=activeStage(s);s.stage='MOCK_RECOVERY_PENDING';receipt(s,p,c,'MOCK_FAILED',c.costUnits);
 }else{
  charge(s,p,c);effect(s,p,c,event.context);receipt(s,p,c,'MOCK_CONFIRMED',c.costUnits);
 }
 invariant(s,p);
}
function build(plan,events){assertPlan(plan);const s=initial(plan),ids=new Set();for(const e of events){need(!ids.has(e.command.id),'DUPLICATE_EVENT_ID');ids.add(e.command.id);apply(s,plan,e);}invariant(s,plan);return s;}
export function start(plan){return seal({kind:'MOCK_LOCAL_EVENT_LEDGER',plan,events:[],snapshot:build(plan,[])});}
export function assertState(state){const b=verify(state);keys(b,['kind','plan','events','snapshot']);need(b.kind==='MOCK_LOCAL_EVENT_LEDGER'&&Array.isArray(b.events)&&b.events.length<=128,'BOUNDED_LOCAL_LEDGER');need(digest(build(b.plan,b.events))===digest(b.snapshot),'LEDGER_OR_SNAPSHOT_CHANGED');return state;}
function append(state,event){
 assertState(state);id(event.command.id);const existing=state.events.find(e=>e.command.id===event.command.id);
 if(existing){context(state.plan,event.context,event.command,false);need(event.context.permissionVersion===POLICY&&!event.context.revoked,'CHANGED_OR_REVOKED_REPLAY_PERMISSION');need(existing.kind===event.kind&&digest(existing.command)===digest(event.command),'REPLAY_PAYLOAD_CHANGED');const original=state.snapshot.receipts.find(r=>r.commandId===event.command.id);return {state,receipt:original,replayed:true};}
 need(state.events.length<128,'BOUNDED_LOCAL_LEDGER');const events=[...state.events,structuredClone(event)],snapshot=build(state.plan,events),next=seal({kind:state.kind,plan:state.plan,events,snapshot});return {state:next,receipt:next.snapshot.receipts.at(-1),replayed:false};
}
export const execute=(state,command,ctx)=>append(state,{kind:'COMMAND',command,context:ctx});
export const reconcile=(state,command,ctx)=>append(state,{kind:'RECONCILE',command,context:ctx});
export function unusedBudget(state){assertState(state);const s=state.snapshot;return (units(state.plan.review.terms.budgetUnits)-sum([s.spentCostUnits,s.committedQuoteUnits,s.claimedUnusedUnits,s.reservedUnknownCostUnits])).toString();}
export function boostEligibility(state){assertState(state);return {eligibleSupportUnits:state.snapshot.trade?.supportUnits??'0',excluded:['protected_pool_principal','creator_entitlements','holder_charity_cashback_referral_owed','claim_and_refund_budget'],awardAuthorized:false,label:'MOCK_SEGREGATION_ONLY_NO_BOOST_EXECUTION'};}
