/** Independent actual native Undo/held-preview chronology on both fictional creator paths. */
import assert from 'node:assert/strict';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
const root=resolve(process.argv[2]),load=p=>import(pathToFileURL(join(root,p)).href);
const {browser}=await load('phase-a/launchpad/ui/browser.mjs'),{startStudioHarness}=await load('phase-a/launchpad/overnight/creator-studio/server.mjs');
const observations=[];let h,b;
try{
 for(const path of ['curve','direct']){
  h=await startStudioHarness();b=await browser(h.origin);await b.viewport(390,900);await b.send('Page.navigate',{url:h.origin+'/'});await b.wait('window.studioProbe?.ready&&!document.getElementById("export").disabled');
  const ev=s=>b.evaluate(s);
  if(path==='direct'){await ev('document.getElementById("context").value="direct";document.getElementById("context").dispatchEvent(new Event("change",{bubbles:true}))');await b.wait('!document.getElementById("export").disabled&&studioProbe.snapshot().context.path==="direct"');}
  const type=async text=>{await ev('(()=>{const e=document.getElementById("roadmap");e.scrollIntoView({block:"center"});e.focus();e.select()})()');await b.send('Input.insertText',{text});};
  await type('One\nTwo\nThree\nFour');await b.wait('!document.getElementById("export").disabled&&studioProbe.snapshot().appearance.roadmap.length===4');
  const last=await ev('studioProbe.snapshot()');assert.equal(last.context.path,path);
  await type('One\nTwo\nThree\nFour\nFive');await b.wait('document.getElementById("roadmap").getAttribute("aria-invalid")==="true"&&!document.getElementById("error").hidden');
  await ev(`window.originalUndoFetch=window.fetch;window.fetch=async(input,options)=>{if(String(input)==='/api/preview'){window.undoPreviewHeld=true;return new Promise(r=>window.releaseUndoPreview=()=>r(new Response(JSON.stringify({error:'CONTROLLED_UNDO_PREVIEW_UNAVAILABLE'}),{status:503})))}return originalUndoFetch(input,options)};document.getElementById('undo').scrollIntoView({block:'center'});document.getElementById('undo').focus()`);
  for(const type of ['keyDown','keyUp'])await b.send('Input.dispatchKeyEvent',{type,key:'Enter',code:'Enter',windowsVirtualKeyCode:13,...(type==='keyDown'?{text:'\r'}:{})});
  await b.wait('window.undoPreviewHeld===true');
  const pending=await ev('({value:document.getElementById("roadmap").value,invalid:document.getElementById("roadmap").getAttribute("aria-invalid"),noteHidden:document.getElementById("roadmap-error").hidden,note:document.getElementById("roadmap-error").textContent,exportDisabled:document.getElementById("export").disabled})');
  assert.equal(pending.value.split('\n').filter(x=>x.trim()).length,3);assert.notEqual(pending.invalid,'true');assert.equal(pending.noteHidden,true);assert.equal(pending.note,'');assert.equal(pending.exportDisabled,true);assert.deepEqual(await ev('studioProbe.snapshot()'),last);
  await ev('releaseUndoPreview()');await b.wait('document.getElementById("error").textContent.includes("CONTROLLED_UNDO_PREVIEW_UNAVAILABLE")');assert.equal(await ev('document.getElementById("export").disabled'),true);assert.deepEqual(await ev('studioProbe.snapshot()'),last);assert.deepEqual(b.errors,[]);assert.deepEqual(b.consoleErrors,[]);assert.deepEqual(b.blocked,[]);
  observations.push({path,pending,lastValidatedContextRetained:true,unknownPreviewDidNotEnableExport:true});await b.close();b=null;await h.close();h=null;
 }
 console.log(JSON.stringify({status:'PASS',observations,scope:'Native Enter on Undo, real form history and held preview; fictional appearance only. Context selection is explicit fixture setup.'},null,2));
}finally{await b?.close();await h?.close();}
