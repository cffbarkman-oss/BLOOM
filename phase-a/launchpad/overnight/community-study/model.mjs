/** Deterministic fictional community adapter. Actor switching is a study control, not authentication. */
import {keys,id,need,digest} from '../../local/primitives.mjs';
const projectId='mock-orchard';
const actors=[
 {id:'mock-visitor',label:'Visitor · public participant',roles:['participant'],scope:projectId,projectControl:false,tokenBalance:'0',rank:'none',paid:false,recovered:false},
 {id:'mock-creator',label:'Creator · project-control fixture',roles:['participant','announcement'],scope:projectId,projectControl:true,tokenBalance:'0',rank:'none',paid:false,recovered:false},
 {id:'mock-recovered',label:'Recovered account · control unproven',roles:['participant','announcement'],scope:projectId,projectControl:false,tokenBalance:'0',rank:'none',paid:false,recovered:true},
 {id:'mock-moderator',label:'Moderator · scoped fixture',roles:['participant','moderator','reviewer'],scope:projectId,projectControl:false,tokenBalance:'0',rank:'none',paid:false,recovered:false},
 {id:'mock-reviewer',label:'Uninvolved reviewer · fixture',roles:['participant','reviewer'],scope:projectId,projectControl:false,tokenBalance:'0',rank:'none',paid:false,recovered:false},
 {id:'mock-outside-mod',label:'Moderator · different project scope',roles:['participant','moderator'],scope:'mock-other-project',projectControl:false,tokenBalance:'0',rank:'none',paid:false,recovered:false},
 {id:'mock-facilitator',label:'Study facilitator · scenario controls',roles:['participant','facilitator'],scope:projectId,projectControl:false,tokenBalance:'0',rank:'none',paid:false,recovered:false}
];
export const categories=Object.freeze(['spam/farming','impersonation','deceptive claims','targeted abuse','threats','explicit prohibited material','privacy violations']);
const clone=v=>structuredClone(v);
function text(v,max,required=true){need(typeof v==='string'&&v.length<=max&&(!required||v.trim().length>0)&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v),'SYNTHETIC_TEXT_REQUIRED');return v;}
const actor=(s,key)=>{need(typeof key==='string','KNOWN_FIXTURE_ACTOR_REQUIRED');const a=s.actors.find(a=>a.id===key);need(a,'KNOWN_FIXTURE_ACTOR_REQUIRED');return a;};
const message=(s,key)=>{id(key);const m=s.messages.find(m=>m.id===key);need(m,'MOCK_MESSAGE_UNKNOWN');return m;};
const scoped=(a,role)=>a.roles.includes(role)&&a.scope===projectId;
function announce(s,a){need(scoped(a,'announcement')&&a.projectControl&&!s.controlConflict,'CURRENT_PROJECT_CONTROL_AND_ROLE_REQUIRED');}
export function initialCommunity(){return {mode:'OFFLINE_SYNTHETIC_COMMUNITY',version:1,roleEpoch:1,project:{id:projectId,chain:'mock-solana',asset:'mock-orchard-token'},actors:clone(actors),controlConflict:false,warnings:[{kind:'warning',text:'Synthetic control-permission concern remains visible.'},{kind:'speculative-risk',text:'Project outcomes and market value are uncertain.'},{kind:'missing-evidence',text:'No deployed holder or production eligibility evidence is supplied.'}],rights:{principal:'PROTECTED_NOT_MODERATABLE',rewards:'OWED_RIGHTS_UNCHANGED',wallet:'NO_SIGNING_OR_CUSTODY',publication:'LOCAL_FICTIONAL_STUDY_ONLY'},messages:[{id:'mock-message-1',kind:'discussion',authorId:'mock-visitor',text:'I would like to see the evidence behind this project before trusting its claims.',revision:1,status:'visible',activeDecision:null,history:[{revision:1,text:'I would like to see the evidence behind this project before trusting its claims.'}]}],reports:[],decisions:[],appeals:[]};}
export function reduceCommunity(state,request){
 keys(request,['action','version','payload']);need(state.mode==='OFFLINE_SYNTHETIC_COMMUNITY'&&request.version===state.version,'STALE_COMMUNITY_VERSION');keys(request.payload,['actorId','roleEpoch','data']);need(request.payload.roleEpoch===state.roleEpoch,'STALE_ROLE_EPOCH');const s=clone(state),a=actor(s,request.payload.actorId),p=request.payload.data;let m;
 if(request.action==='post'){
  keys(p,['kind','text']);need(['discussion','announcement'].includes(p.kind),'PUBLIC_STUDY_ROOM_REQUIRED');text(p.text,1200);if(p.kind==='announcement')announce(s,a);
  const key=`mock-message-${s.messages.length+1}`;s.messages.push({id:key,kind:p.kind,authorId:a.id,text:p.text,revision:1,status:'visible',activeDecision:null,history:[{revision:1,text:p.text}]});
 }else if(request.action==='correct'){
  keys(p,['messageId','revision','text']);m=message(s,p.messageId);need(m.authorId===a.id&&p.revision===m.revision,'AUTHOR_AND_CURRENT_REVISION_REQUIRED');if(m.kind==='announcement')announce(s,a);text(p.text,1200);m.revision++;m.text=p.text;m.history.push({revision:m.revision,text:p.text});
 }else if(request.action==='report'){
  keys(p,['messageId','category','evidence']);message(s,p.messageId);need(categories.includes(p.category),'KNOWN_MODERATION_CATEGORY_REQUIRED');text(p.evidence,1800);
  s.reports.push({id:`mock-report-${s.reports.length+1}`,messageId:p.messageId,category:p.category,reporterId:a.id,evidence:p.evidence,status:'recorded'});
 }else if(request.action==='restrict'){
  keys(p,['messageId','publicReason','privateNote','reportId']);need(scoped(a,'moderator'),'SCOPED_MODERATOR_REQUIRED');m=message(s,p.messageId);text(p.publicReason,240);text(p.privateNote,1200,false);
  if(p.reportId!==null)need(s.reports.some(r=>r.id===p.reportId&&r.messageId===m.id),'RELATED_REPORT_REQUIRED');
  const d={id:`mock-decision-${s.decisions.length+1}`,messageId:m.id,actorId:a.id,publicReason:p.publicReason,privateNote:p.privateNote,reportId:p.reportId,action:'restrict',sequence:s.decisions.length+1};s.decisions.push(d);m.status='restricted';m.activeDecision=d.id;
 }else if(request.action==='appeal'){
  keys(p,['decisionId','reason']);const d=s.decisions.find(d=>d.id===p.decisionId);need(d,'MOCK_DECISION_UNKNOWN');m=message(s,d.messageId);need(m.authorId===a.id,'AFFECTED_AUTHOR_REQUIRED');need(!s.appeals.some(x=>x.decisionId===d.id&&x.status==='pending'),'APPEAL_ALREADY_PENDING');text(p.reason,1200);
  s.appeals.push({id:`mock-appeal-${s.appeals.length+1}`,decisionId:d.id,appellantId:a.id,reason:p.reason,status:'pending',reviewerId:null,outcome:null,publicReason:null,privateNote:null});
 }else if(request.action==='review-appeal'){
  keys(p,['appealId','outcome','publicReason','privateNote']);need(scoped(a,'reviewer'),'SCOPED_UNINVOLVED_REVIEWER_REQUIRED');const appeal=s.appeals.find(x=>x.id===p.appealId);need(appeal&&appeal.status==='pending','PENDING_APPEAL_REQUIRED');const d=s.decisions.find(d=>d.id===appeal.decisionId);need(a.id!==d.actorId&&a.id!==appeal.appellantId,'UNINVOLVED_REVIEWER_REQUIRED');m=message(s,d.messageId);need(m.activeDecision===d.id,'NEWER_MODERATION_DECISION_REVIEW_REQUIRED');need(['uphold','restore'].includes(p.outcome),'KNOWN_APPEAL_OUTCOME_REQUIRED');text(p.publicReason,240);text(p.privateNote,1200,false);
  appeal.status='reviewed';appeal.reviewerId=a.id;appeal.outcome=p.outcome;appeal.publicReason=p.publicReason;appeal.privateNote=p.privateNote;if(p.outcome==='restore'){m.status='visible';m.activeDecision=null;}
 }else if(request.action==='fixture-control'){
  keys(p,['conflict','creatorAnnouncementRole']);need(scoped(a,'facilitator'),'STUDY_FACILITATOR_REQUIRED');need(typeof p.conflict==='boolean'&&typeof p.creatorAnnouncementRole==='boolean','EXPLICIT_SYNTHETIC_CONTROL_STATE');s.controlConflict=p.conflict;const creator=actor(s,'mock-creator');creator.roles=p.creatorAnnouncementRole?['participant','announcement']:['participant'];s.roleEpoch++;
 }else throw Error('UNKNOWN_COMMUNITY_ACTION');
 s.version++;return s;
}
function publicModeration(state,messageId){return state.decisions.filter(d=>d.messageId===messageId).flatMap(d=>[{action:'restricted',publicReason:d.publicReason},...state.appeals.filter(a=>a.decisionId===d.id&&a.status==='reviewed').map(a=>({action:a.outcome==='restore'?'restored':'restriction-upheld',publicReason:a.publicReason}))]);}
export function publicView(state,actorId){
 const a=actor(state,actorId);
 return clone({mode:state.mode,version:state.version,roleEpoch:state.roleEpoch,project:state.project,controlConflict:state.controlConflict,facilitatorScenario:scoped(a,'facilitator')?{creatorAnnouncementRole:actor(state,'mock-creator').roles.includes('announcement')}:null,actor:{id:a.id,label:a.label,recovered:a.recovered,tokenBalance:a.tokenBalance,rank:a.rank,paid:a.paid},actorChoices:state.actors.map(x=>({id:x.id,label:x.label})),capabilities:{discussion:true,announcement:scoped(a,'announcement')&&a.projectControl&&!state.controlConflict,moderation:scoped(a,'moderator')||scoped(a,'reviewer'),restrict:scoped(a,'moderator'),review:scoped(a,'reviewer'),facilitator:scoped(a,'facilitator')},warnings:state.warnings,rights:state.rights,rightsDigest:digest(state.rights),messages:state.messages.map(m=>{const d=m.activeDecision?state.decisions.find(d=>d.id===m.activeDecision):null;return {id:m.id,kind:m.kind,authorId:m.authorId,authorLabel:actor(state,m.authorId).label,revision:m.revision,status:m.status,text:m.status==='restricted'?'Content restricted under scoped moderation.':m.text,publicReason:d?.publicReason??null,activeDecision:m.activeDecision,moderationHistory:publicModeration(state,m.id),history:m.history.map(h=>({revision:h.revision,label:h.revision===1?'Original public record':'Author correction recorded'}))};}),categories});
}
export function moderationView(state,actorId){const a=actor(state,actorId);need(scoped(a,'moderator')||scoped(a,'reviewer'),'PRIVATE_MODERATION_SCOPE_REQUIRED');return clone({label:'PRIVATE_FICTIONAL_MODERATION_EVIDENCE_NOT_PUBLIC',version:state.version,reports:state.reports,decisions:state.decisions,appeals:state.appeals,restrictedOriginals:state.messages.filter(m=>m.status==='restricted').map(m=>({id:m.id,text:m.text,history:m.history}))});}
