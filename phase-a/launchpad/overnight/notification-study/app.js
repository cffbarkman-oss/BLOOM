import {installNotificationExport} from './notification-export-ui.mjs';
import {notificationProjection} from './projection.mjs';
import {verifyNotificationResponse} from './notification-action-response.mjs';
const $=id=>document.getElementById(id),token=document.querySelector('meta[name=fixture-token]').content,fields=['project','members','buy','sell','address','socialMuted','externalOptIn'];
let actor=location.hash.startsWith('#actor=')?location.hash.slice(7):'mock-reader',view=null,busy=false,work=Promise.resolve(),requestGeneration=0,exportController=null;
const pendingByActor=new Map(),lastByActor=new Map();
const allowed=['mock-source','mock-reader','mock-visitor','mock-scenario'];if(!allowed.includes(actor))actor='mock-reader';
function status(text,error=false){$('status').textContent=text;$('status').classList.toggle('error',error);}
function option(value,label){const n=document.createElement('option');n.value=value;n.textContent=label;return n;}
function render(){if(!view)return;$('actor').replaceChildren(...view.actors.map(a=>option(a.id,a.name)));$('actor').value=actor;$('preferences-section').hidden=!view.preferences;$('source-section').hidden=!view.source;$('scenario-section').hidden=!view.catalog.length;for(const f of fields)if(view.preferences)$('pref-'+f).checked=view.preferences[f];if(view.source){$('source-enabled').checked=view.source.enabled;$('source-audience').value=view.source.audience;}
 const oldFixture=$('fixture').value;$('fixture').replaceChildren(...view.catalog.map(f=>option(f.id+':'+f.revision,f.label)));if([...$('fixture').options].some(o=>o.value===oldFixture))$('fixture').value=oldFixture;const oldEvent=$('recorded-event').value;$('recorded-event').replaceChildren(...view.events.map(e=>option(e.id,e.id+' · revision '+e.revision+' · '+e.classification)));if([...$('recorded-event').options].some(o=>o.value===oldEvent))$('recorded-event').value=oldEvent;if(view.membership)$('membership').value=view.membership;
 $('privacy-explanation').textContent=view.privacyExplanation;$('unread').textContent=view.unread+' accessible unread';$('deliver').hidden=!view.preferences;$('notices').replaceChildren();for(const row of view.records){const li=document.createElement('li');li.className=row.redacted?'redacted':'';const head=document.createElement('div');head.className='notice-heading';const title=document.createElement('h3');title.textContent=row.title;const badge=document.createElement('span');badge.className='tag';badge.textContent=row.corrected?'Correction · '+row.status:row.status;head.append(title,badge);li.append(head);for(const text of [row.body,row.source?'Source: '+row.source:null,row.classification?'Classification: '+row.classification:null,'Limited preview: '+row.limitedPreview,'External simulation: '+row.external,'Read state: '+(row.read?'read':'unread')])if(text){const p=document.createElement('p');p.textContent=text;li.append(p);}if(row.status==='delivered'&&!row.read&&!row.redacted){const button=document.createElement('button');button.textContent='Mark read';button.setAttribute('aria-label','Mark '+row.title+' read');button.addEventListener('click',()=>run(async()=>{await send('read',{noticeId:row.id});$('inbox-title').focus();}));li.append(button);}$('notices').append(li);}if(!view.records.length){const li=document.createElement('li');li.className='empty';li.textContent='No eligible items in this actor’s queue or history. Private sources are not disclosed by this empty state.';$('notices').append(li);}disable();}
function pending(){return pendingByActor.get(actor);}
function unresolved(){return 'The view below is the last verified state. This actor has an unresolved local action. Retry the exact request to reconcile it; refresh does not clear it.';}
function disable(){for(const n of document.querySelectorAll('button,input,select'))n.disabled=busy||Boolean(pending());for(const id of ['actor','refresh'])$(id).disabled=busy;$('retry').disabled=busy||!lastByActor.has(actor);$('queue-button').disabled=busy||Boolean(pending())||!view?.events.length;exportController?.changed();}
async function request(path,body,{forActor=actor,commit=true}={}){
 const generation=++requestGeneration,response=await fetch(path,{method:body?'POST':'GET',headers:{'x-bark-fixture-token':token,'x-bark-study-actor':forActor,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined}),data=await response.json();
 if(generation!==requestGeneration)throw Error('OBSOLETE_ACTOR_RESPONSE_REJECTED');
 if(path==='/api/action'){
  const verified=await verifyNotificationResponse(body,data,response.status,view?.version??0);
  if(generation!==requestGeneration||forActor!==actor)throw Error('OBSOLETE_ACTOR_RESPONSE_REJECTED');
  if(commit)view=verified.snapshot;
  return {data,candidate:verified.snapshot,verified};
 }
 const raw=response.ok?data:undefined,candidate=raw===undefined?null:notificationProjection(raw,forActor,view?.version??0);
 if(response.ok&&!candidate)throw Error('VALID_MATCHED_NOTIFICATION_PROJECTION_REQUIRED');
 if(commit&&candidate){if(forActor!==actor)throw Error('ACTOR_CONTEXT_CHANGED');view=candidate;}
 if(!response.ok)throw Error(typeof data.error==='string'?data.error:'LOCAL_REQUEST_FAILED');return {data,candidate};
}
function run(fn){if(busy){if(view)$('actor').value=actor;return work;}busy=true;disable();work=(async()=>{try{await fn();render();}catch(error){if(view)render();status(pending()?unresolved():'Local request rejected; no automatic replacement or retry. '+error.message,true);}finally{busy=false;disable();}})();return work;}
async function send(action,payload,exactRequest=null){
 if(pending()&&!exactRequest)throw Error('EXACT_RETRY_REQUIRED_FOR_UNRESOLVED_ACTION');
 const input=exactRequest??{requestId:crypto.randomUUID(),expectedVersion:view.version,actorId:actor,action,payload};
 if(input.actorId!==actor)throw Error('ACTOR_CONTEXT_CHANGED');
 pendingByActor.set(actor,structuredClone(input));lastByActor.set(actor,structuredClone(input));
 try{const {data,verified}=await request('/api/action',input);pendingByActor.delete(input.actorId);if(verified.rejected){status('Local action rejected after a verified current projection. '+verified.error,true);return;}status((data.duplicate?'Exact retry: no duplicate delivery. ':'')+view.operation);}
 catch(error){status(unresolved(),true);throw error;}
}
$('actor').addEventListener('change',()=>{const next=$('actor').value;$('actor').value=actor;if(!allowed.includes(next))return;run(async()=>{const {candidate}=await request('/api/view',undefined,{forActor:next,commit:false});actor=next;view=candidate;location.hash='actor='+actor;status(pending()?unresolved():'Changed fictional actor after a validated matching projection. This is not authentication.');});});
$('refresh').addEventListener('click',()=>run(async()=>{await request('/api/view');status(pending()?unresolved():'Current server projection rechecked. No delivery performed.');}));
$('retry').addEventListener('click',()=>run(()=>send(lastByActor.get(actor).action,lastByActor.get(actor).payload,lastByActor.get(actor))));
$('preferences-form').addEventListener('submit',e=>{e.preventDefault();const data=Object.fromEntries(fields.map(f=>[f,$('pref-'+f).checked]));run(()=>send('preferences',data));});
$('source-form').addEventListener('submit',e=>{e.preventDefault();const data={enabled:$('source-enabled').checked,audience:$('source-audience').value};run(()=>send('source',data));});
$('fixture-form').addEventListener('submit',e=>{e.preventDefault();const [eventId,revision]=$('fixture').value.split(':');run(()=>send('inject',{eventId,revision:Number(revision)}));});
$('queue-form').addEventListener('submit',e=>{e.preventDefault();const eventId=$('recorded-event').value;run(()=>send('queue',{eventId}));});
$('membership-form').addEventListener('submit',e=>{e.preventDefault();const status=$('membership').value;run(()=>send('membership',{status}));});
$('deliver').addEventListener('click',()=>run(()=>send('deliver',{})));
exportController=installNotificationExport({token,current:()=>({actorId:actor,view,busy,unverified:!!pending()})});window.notificationExportProbe=exportController;
window.notificationStudy={ready:false,whenSettled:()=>work,snapshot:()=>structuredClone(view)};
await run(async()=>{await request('/api/view');render();status('Safe fictional actor projection loaded. No background delivery.');});window.notificationStudy.ready=true;
