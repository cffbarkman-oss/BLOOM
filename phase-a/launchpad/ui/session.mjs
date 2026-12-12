/** Thin test adapter. Every domain decision delegates to the pinned unchanged Node core. */
import {createDraft,reviseDraft,validateDraft,reviewTerms,preparePlan} from '../local/contract.mjs';
import {fixtureInput,fixtureReview,clock} from '../local/fixtures.mjs';
import {start,execute,reconcile,unusedBudget,boostEligibility} from '../local/lifecycle.mjs';
import {keys,need,digest,POLICY,scale} from '../local/primitives.mjs';
export const CORE='d5d0aa618e4afcd4278f29b98627244f8a763879';
const outcomes=['MOCK_CONFIRMED','MOCK_UNKNOWN','MOCK_FAILED'];
const cmd=(s,type,payload,costUnits='0',outcome='MOCK_CONFIRMED')=>({id:'mock-ui-command-'+s.state.events.length,type,payload,costUnits,outcome});
function next(s,outcome){
 if(!s.state||s.state.snapshot.pending||s.state.snapshot.closed)return null;
 const snap=s.state.snapshot,d=s.draft,stage=snap.resumeStage??snap.stage,cost=scale(d.quote.decimals).toString();let c;
 if(stage==='MOCK_PLAN_CONFIRMED')c=cmd(s,'MOCK_CREATE_TOKEN',{},cost,outcome);
 else if(stage==='MOCK_TOKEN_READY')c=d.curve?cmd(s,'MOCK_START_CURVE',{},'0',outcome):cmd(s,'MOCK_CREATE_DIRECT_POOL',{poolId:'mock-ui-pool'},cost,outcome);
 else if(stage==='MOCK_CURVE_ACTIVE')c=cmd(s,'MOCK_SCRIPTED_CURVE_MILESTONE',{grossUnits:s.review.fees.grossUnits,soldUnits:d.curve.saleUnits},'0',outcome);
 else if(stage==='MOCK_GRADUATION_READY')c=cmd(s,'MOCK_GRADUATE',{poolId:'mock-ui-pool'},cost,outcome);
 else if(stage==='MOCK_POOL_ACTIVE'&&snap.pool.migrations===0)c=cmd(s,'MOCK_MIGRATE_PROTECTED_POOL',{successorId:s.review.terms.allowedSuccessorId,tokenId:snap.pool.tokenId,quoteId:snap.pool.quoteId,baseUnits:snap.pool.baseUnits,quoteUnits:snap.pool.quoteUnits,rights:'MOCK_PRESERVED_RIGHTS',privateWithdrawal:false},cost,outcome);
 return c?{command:c,commandDigest:digest(c)}:null;
}
function claim(s){if(!s.state||s.state.snapshot.closed||s.state.snapshot.pending||!(s.state.snapshot.pool||s.state.snapshot.resumeStage))return null;const amount=unusedBudget(s.state);if(amount==='0')return null;const command=cmd(s,'MOCK_CLAIM_UNUSED',{recipientId:s.review.terms.refundOwnerId,amountUnits:amount});return {command,commandDigest:digest(command)};}
function recovery(s,outcome){if(!s.state?.snapshot.pending)return null;const pending=s.state.snapshot.pending.command;const command={id:'mock-ui-reconcile-'+s.state.events.length,pendingCommandId:pending.id,pendingCommandDigest:digest(pending),outcome};return {command,commandDigest:digest(command)};}
const context=(s,c,commandDigest)=>({actorId:s.draft.creatorId,now:s.now,permissionVersion:POLICY,revoked:s.revoked,commandDigest});
export function newSession(path='curve',decimals=6){need(['curve','direct'].includes(path)&&[6,8].includes(decimals),'KNOWN_LOCAL_FIXTURE');return {version:1,path,decimals,draft:createDraft(fixtureInput(path,decimals)),validated:null,review:null,plan:null,state:null,now:clock,revoked:false,lastReceipt:null};}
function availability(s,item,kind='execute'){if(!item)return null;try{(kind==='reconcile'?reconcile:execute)(s.state,item.command,context(s,item.command,item.commandDigest));return {...item,enabled:true,denialReason:null};}catch(error){return {...item,enabled:false,denialReason:error.message};}}
function prepareAvailability(s){if(!s.review||s.plan||s.revoked)return {enabled:false,denialReason:'CURRENT_REVIEW_REQUIRED'};try{preparePlan(s.review,{actorId:s.draft.creatorId,nonce:'mock-ui-preview',reviewDigest:s.review.integrity,configurationDigest:s.review.validated.configurationDigest,acceptMockOnly:true},s.now);return {enabled:true,denialReason:null};}catch(error){return {enabled:false,denialReason:error.message};}}
export function view(s){return {version:s.version,coreRevision:CORE,path:s.path,decimals:s.decimals,draft:s.draft,validated:s.validated,review:s.review,plan:s.plan,state:s.state,now:s.now,revoked:s.revoked,lastReceipt:s.lastReceipt,canPrepare:prepareAvailability(s),commands:Object.fromEntries(outcomes.map(o=>[o,availability(s,next(s,o))])),claim:availability(s,claim(s)),recovery:Object.fromEntries(['MOCK_CONFIRMED','MOCK_FAILED'].map(o=>[o,availability(s,recovery(s,o),'reconcile')])),unusedBudget:s.state?unusedBudget(s.state):null,boost:s.state?boostEligibility(s.state):null};}
export function apply(s,request){
 keys(request,['action','version','payload']);need(request.version===s.version,'STALE_UI_REVISION_REFRESH_REQUIRED');need(typeof request.action==='string','ACTION_REQUIRED');const p=request.payload;let n={...s};
 if(request.action==='save'){
  keys(p,['name','ticker','description','path','decimals']);need(!s.plan,'RESET_WHOLE_SYNTHETIC_SESSION_BEFORE_EDIT');need(['curve','direct'].includes(p.path)&&[6,8].includes(p.decimals),'KNOWN_LOCAL_FIXTURE');
  n.path=p.path;n.decimals=p.decimals;n.draft=p.path===s.path&&p.decimals===s.decimals?reviseDraft(s.draft,{name:p.name,ticker:p.ticker,description:p.description}):createDraft({...fixtureInput(p.path,p.decimals),name:p.name,ticker:p.ticker,description:p.description});n.validated=null;n.review=null;n.plan=null;n.state=null;
 }else if(request.action==='validate'){keys(p,[]);need(!s.plan,'PLAN_ALREADY_PREPARED');n.validated=validateDraft(s.draft);n.review=null;
 }else if(request.action==='review'){keys(p,[]);need(s.validated&&!s.plan,'VALIDATE_CURRENT_DRAFT_FIRST');n.review=reviewTerms(s.validated,fixtureReview(s.path,s.decimals).terms,s.now);
 }else if(request.action==='plan'){
  keys(p,['reviewDigest','configurationDigest','acceptMockOnly']);need(s.review&&!s.plan&&!s.revoked,'CURRENT_REVIEW_PERMISSION_REQUIRED');n.plan=preparePlan(s.review,{actorId:s.draft.creatorId,nonce:'mock-ui-consent-'+s.version,...p},s.now);n.state=start(n.plan);
 }else if(request.action==='step'||request.action==='claim'){
  keys(p,['command','commandDigest']);need(s.state,'UNSIGNED_PLAN_REQUIRED');const options=request.action==='claim'?[claim(s)]:outcomes.map(o=>next(s,o));need(options.some(c=>c&&digest(c.command)===digest(p.command)),'ONLY_EXACT_DISPLAYED_MOCK_COMMAND');const result=execute(s.state,p.command,context(s,p.command,p.commandDigest));n.state=result.state;n.lastReceipt=result.receipt;
 }else if(request.action==='reconcile'){
  keys(p,['command','commandDigest']);need(['MOCK_CONFIRMED','MOCK_FAILED'].some(o=>{const c=recovery(s,o);return c&&digest(c.command)===digest(p.command);}), 'EXACT_PENDING_MOCK_RESULT_REQUIRED');const result=reconcile(s.state,p.command,context(s,p.command,p.commandDigest));n.state=result.state;n.lastReceipt=result.receipt;
 }else if(request.action==='replay'){
  keys(p,['command','commandDigest']);need(s.state&&s.state.events.some(e=>e.kind==='COMMAND'&&digest(e.command)===digest(p.command)),'EXACT_ORIGINAL_MOCK_COMMAND_REQUIRED');const result=execute(s.state,p.command,context(s,p.command,p.commandDigest));n.state=result.state;n.lastReceipt=result.receipt;
 }else if(request.action==='scenario'){
  keys(p,['expired','revoked']);need(typeof p.expired==='boolean'&&typeof p.revoked==='boolean','EXPLICIT_FIXTURE_SCENARIO');need(!(s.now!==clock&&!p.expired),'RESET_FIXTURE_TO_REWIND_CLOCK');need(!s.revoked||p.revoked,'RESET_FIXTURE_TO_RESTORE_PERMISSION');n.now=p.expired?'2026-10-25T12:20:00.000Z':clock;n.revoked=p.revoked;
 }else if(request.action==='reset'){
  keys(p,['confirm','path','decimals']);need(p.confirm===true,'EXPLICIT_WHOLE_SYNTHETIC_RESET');n=newSession(p.path,p.decimals);
 }else throw Error('UNKNOWN_LOCAL_UI_ACTION');
 n.version=s.version+1;return n;
}
