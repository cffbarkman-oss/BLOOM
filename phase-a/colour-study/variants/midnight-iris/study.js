import {initial,reserve,simulateReceipt,resume,spendable,candidates,evidence} from './runtime/kernel.js';
const $=id=>document.getElementById(id);
const mode=$('mode');const candidate=$('candidate');let state=initial();let lastLayout='';
const prefix='bark-phase-a:synthetic-only:v1:';
const descriptions={orchard:'Original illustrated dog exploring a green night orchard',gallery:'Original geometric dog sculpture with a green art frame',moon:'Original paper-cut dog beneath an illustrated green moon'};
function key(){return prefix+mode.value;}
function restore(){
  try{const raw=localStorage.getItem(key());state=raw?resume(raw):initial(mode.value);if(state.account.mode!==mode.value)throw new Error('Mode mismatch');}
  catch{state=initial(mode.value);$('notice').textContent='Invalid local study state rejected; a fresh synthetic account is shown.';}
  render();
}
function render(){
  $('account-mode').textContent=state.account.mode;
  const available=spendable(state);const whole=available/1000000n;const fraction=(available%1000000n).toString().padStart(6,'0');
  $('balance').textContent=whole.toLocaleString('en-US')+'.'+fraction+' TEST';
  $('outcome').textContent=state.entries.length?state.entries.map(x=>x.receipt||'RESERVED:'+x.intent.id).join('\n'):'No test action submitted.';
}
function attempt(propose){
  try{
    const proposed=propose();
    localStorage.setItem(key(),JSON.stringify(proposed));
    state=proposed;render();
    $('notice').textContent='Synthetic contract accepted. No transaction or external request exists.';
  }catch(e){$('notice').textContent='Denied: '+e.message;}
}
function selectCandidate(){
  const item=candidates.find(x=>x.id===candidate.value);if(!item)return;
  const panelOrder=matchMedia('(max-width:650px)').matches?item.mobile:item.desktop;
  const signature=item.id+':'+panelOrder.join(',');
  if(signature!==lastLayout){
    const panels=document.querySelector('.panels');
    for(const name of panelOrder)panels.append(document.querySelector(`[data-panel="${name}"]`));
    lastLayout=signature;
  }
  $('pattern').textContent=item.pattern;
}
candidate.addEventListener('change',selectCandidate);window.addEventListener('resize',selectCandidate);
mode.addEventListener('change',restore);
$('reserve').addEventListener('click',()=>attempt(()=>{
  const i={id:'study-order',actor:state.account.owner,account:state.account.id,mode:state.account.mode,amount:'100000000',fee:'10000',quoteExpires:$('expired').checked?'2026-10-25T11:59:00.000Z':'2026-10-25T12:01:00.000Z',policyVersion:1};
  return reserve(state,i,'2026-10-25T12:00:00.000Z');
}));
$('receipt').addEventListener('click',()=>attempt(()=>simulateReceipt(state,'study-order')));
$('save').addEventListener('click',()=>{
  try{localStorage.setItem(prefix+'layout',candidate.value);$('notice').textContent='This device’s synthetic layout is saved. It grants no account permissions.';}
  catch{$('notice').textContent='Local layout storage is unavailable; nothing was saved.';}
});
for(const row of evidence){
  const section=document.createElement('section');const heading=document.createElement('h4');heading.textContent=row.area+' · '+row.state.toUpperCase();const value=document.createElement('p');value.textContent=row.value;section.append(heading,value);
  const details=document.createElement('details');const summary=document.createElement('summary');summary.textContent='Sources and limits';details.append(summary);
  for(const text of ['Source: '+row.source,'Observed: '+(row.observedAt||'Unavailable'),'Coverage: illustrative field only; confidence not evaluated. Synthetic evidence, not a safety conclusion.']){const p=document.createElement('p');p.textContent=text;details.append(p);}
  section.append(details);$('evidence').append(section);
}
document.querySelectorAll('[data-direction]').forEach(button=>button.addEventListener('click',()=>{
  const name=button.dataset.direction;document.body.dataset.direction=name;$('art').src='art/'+name+'.svg';$('art').alt=descriptions[name];
  document.querySelectorAll('[data-direction]').forEach(b=>b.setAttribute('aria-pressed',String(b===button)));
}));
try{const saved=localStorage.getItem(prefix+'layout');if(candidates.some(x=>x.id===saved))candidate.value=saved;}
catch{$('notice').textContent='Local layout storage is unavailable; a fresh synthetic layout is shown.';}
selectCandidate();restore();
