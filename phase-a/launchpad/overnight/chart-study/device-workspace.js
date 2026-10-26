import {seedWorkspace,validateWorkspace,parseWorkspace,WORKSPACE_KEY} from './device-workspace.mjs';
import {fixture} from './data.mjs';
import {parsePresentation} from './presentation.mjs';
const $=id=>document.getElementById(id),ids=['a','b'],frames=Object.fromEntries(ids.map(id=>[id,$('frame-'+id)])),media=matchMedia('(max-width:759px)'),source=fixture(),bounds={start:source[0].time,end:source.at(-1).time};
let state=null,device=null,desired=media.matches?'mobile':'desktop',busy=true,ready=false,storageBlocked=false,observedText=null,review=null,work=Promise.resolve(),operation=0;
const copy=x=>structuredClone(x),pane=id=>frames[id].contentWindow.chartWorkspacePane;
function say(text,error=false){$('workspace-status').textContent=text;$('workspace-status').classList.toggle('error',error);}
function current(){return {active:state[device].active,panes:Object.fromEntries(ids.map(id=>[id,parsePresentation(pane(id).read().text,bounds)]))};}
function capture(){if(device)state[device]=current();return validateWorkspace(state,bounds);}
function clearReview(){review=null;$('load-review').hidden=true;}
function controls(){document.body.classList.toggle('loading',busy);for(const id of ['focus-a','focus-b','save-workspace','review-workspace','apply-workspace'])$(id).disabled=busy||!ready||(storageBlocked&&['save-workspace','review-workspace'].includes(id));for(const id of ids){const active=state&&device&&state[device].active===id,card=$('pane-'+id);card.classList.toggle('active',!!active);card.classList.toggle('inactive',!active);frames[id].inert=busy||(device==='mobile'&&!active);$('focus-'+id).setAttribute('aria-pressed',String(!!active));}if(device)$('device-title').textContent=device==='desktop'?'Desktop · two independent price panes':'Mobile · focused pane '+state.mobile.active.toUpperCase();}
async function applyProfile(target,profile){
 const normalized=validateWorkspace({...state,[target]:profile},bounds)[target],version=++operation;
 busy=true;device=target;state[target]=copy(normalized);controls();
 const accepted=Object.fromEntries(ids.map(id=>[id,pane(id).apply(JSON.stringify(normalized.panes[id]),pane(id).read().intent)]));
 // Only the focused/visible document must render now. Hidden pane state applies synchronously;
 // its unchanged renderer settles when it becomes visible, without awaiting a hidden iframe rAF.
 await pane(normalized.active).settle();
 if(version!==operation||ids.some(id=>pane(id).read().intent!==accepted[id].intent))throw Error('NEWER_PANE_INTENT_RETAINED');
 return true;
}
function run(fn){if(busy)return work;operation++;busy=true;controls();work=(async()=>{try{await fn();}catch(error){say('Workspace action unavailable; current valid settings and saved bytes retained. '+error.message,true);}finally{busy=false;controls();if(desired!==device)queueDevice();}})();return work;}
async function changeDevice(){while(desired!==device){const target=desired;clearReview();if(device)capture();await applyProfile(target,state[target]);}say('Showing '+device+' settings. Resizing never writes a save or changes the other device profile.');}
function queueDevice(){desired=media.matches?'mobile':'desktop';if(!ready||busy)return;run(changeDevice);}
media.addEventListener('change',queueDevice);
function focus(id){if(busy||!ready)return;const mine=++operation,forDevice=device;clearReview();state[device].active=id;controls();if(device==='mobile'){$('title-'+id).focus({preventScroll:true});$('pane-'+id).scrollIntoView({block:'start'});}work=(async()=>{await pane(id).settle();if(mine!==operation||device!==forDevice||state[device].active!==id)return;say('Focused pane '+id.toUpperCase()+' · '+device+'. Other pane settings retained.');})().catch(()=>{if(mine===operation)say('Focused renderer unavailable; settings retained.',true);});}
for(const id of ids)$('focus-'+id).addEventListener('click',()=>focus(id));
$('save-workspace').addEventListener('click',()=>run(async()=>{clearReview();const next=capture();if(localStorage.getItem(WORKSPACE_KEY)!==observedText)throw Error('SAVED_WORKSPACE_CHANGED_REVIEW_BEFORE_REPLACE');next.revision++;const text=JSON.stringify(validateWorkspace(next,bounds));localStorage.setItem(WORKSPACE_KEY,text);if(localStorage.getItem(WORKSPACE_KEY)!==text)throw Error('WORKSPACE_SAVE_NOT_CONFIRMED');state=next;observedText=text;say('Saved desktop and mobile settings in the separate workspace slot. Legacy single-chart and named saves unchanged.');}));
$('review-workspace').addEventListener('click',()=>run(async()=>{const text=localStorage.getItem(WORKSPACE_KEY);if(text===null)throw Error('NO_SAVED_DEVICE_WORKSPACE');const next=parseWorkspace(text,bounds);review={text,next,current:JSON.stringify(capture()),device,intents:ids.map(id=>pane(id).read().intent)};$('load-summary').textContent='Saved revision '+next.revision+' · desktop focus '+next.desktop.active.toUpperCase()+' · mobile focus '+next.mobile.active.toUpperCase()+'. Both devices include two independent pane presentations.';$('load-review').hidden=false;say('Saved settings reviewed, not loaded. Confirm only to replace current unsaved device views.');}));
$('cancel-workspace').addEventListener('click',()=>{clearReview();say('Kept current device views. Saved bytes unchanged.');});
$('apply-workspace').addEventListener('click',()=>run(async()=>{const captured=review;if(!captured)throw Error('SAVED_WORKSPACE_REVIEW_REQUIRED');if(captured.device!==device||captured.current!==JSON.stringify(capture())||ids.some((id,i)=>pane(id).read().intent!==captured.intents[i])||localStorage.getItem(WORKSPACE_KEY)!==captured.text)throw Error('REVIEW_SUPERSEDED_KEEPING_CURRENT_VIEW');clearReview();const next=validateWorkspace(captured.next,bounds);await applyProfile(device,next[device]);state=next;observedText=captured.text;say('Loaded the reviewed saved device workspace. Legacy keys and chart source data unchanged.');}));
window.deviceWorkspace={get ready(){return ready&&!busy;},whenSettled:()=>work,snapshot:()=>ready?{device,desired,state:copy(capture()),review:!!review,busy,storageBlocked}:null};
try{
 for(let attempt=0;attempt<300&&!ids.every(id=>frames[id].contentWindow?.chartStudy?.ready&&pane(id));attempt++)await new Promise(resolve=>setTimeout(resolve,20));
 if(!ids.every(id=>frames[id].contentWindow?.chartStudy?.ready&&pane(id)))throw Error('EXISTING_CHART_PANES_UNAVAILABLE');
 state=seedWorkspace(parsePresentation(pane('a').read().text,bounds),bounds);
 for(const id of ids){const win=frames[id].contentWindow;win.addEventListener('barkpresentationchange',()=>{if(!busy){operation++;if(review){clearReview();say('Pane changed. Review saved settings again before loading.');}}});win.document.addEventListener('pointerdown',()=>{if(!busy&&device==='desktop'&&state.desktop.active!==id){operation++;state.desktop.active=id;clearReview();controls();}},{passive:true});win.document.addEventListener('focusin',()=>{if(!busy&&device==='desktop'&&state.desktop.active!==id){operation++;state.desktop.active=id;clearReview();controls();}});}
 let initialError=null;try{observedText=localStorage.getItem(WORKSPACE_KEY);if(observedText!==null)state=parseWorkspace(observedText,bounds);}catch{storageBlocked=true;initialError='Saved workspace unavailable or corrupt. Existing bytes are retained; default views shown. Workspace saving/loading is blocked in this session.';}
 await applyProfile(desired,state[desired]);ready=true;busy=false;controls();say(initialError??'Desktop and mobile profiles ready. Original single-chart and named saves are separate.',!!initialError);if(desired!==device)queueDevice();
}catch(error){busy=false;say('Existing chart workspace unavailable. No saved settings were replaced or reset.',true);controls();}
