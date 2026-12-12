/** Fixed-root destination and real noopener/referrer check; no creator financial action. */
import assert from 'node:assert/strict';import {join,resolve} from 'node:path';import {pathToFileURL} from 'node:url';import {readFile} from 'node:fs/promises';
const root=resolve(process.argv[2]),load=p=>import(pathToFileURL(join(root,'phase-a/launchpad/overnight',p)));
const {creationStudioEntry,studioEntryDestination}=await load('interface/creation-entry.mjs'),{studyNavigation}=await load('interface/study-navigation.mjs'),{contextStudyLink}=await load('interface/context-links.mjs'),{startHarness}=await load('interface/server.mjs'),{startStudioHarness}=await load('creator-studio/server.mjs');
// Test-local copy of the admitted helper, exposing only its own ephemeral debug port.
// All launch/origin/interception/cleanup behavior remains byte-identical.
const source=await readFile(join(root,'phase-a/launchpad/overnight/workspace-index/browser.mjs'),'utf8'),needle='return {send,evaluate,wait,settle,viewport,requests,requestMetadata,blocked,errors,consoleErrors,logEntries,close};';assert.ok(source.includes(needle));
const {browser}=await import('data:text/javascript;base64,'+Buffer.from(source.replace(needle,needle.replace('{send,','{debug,send,'))).toString('base64'));
const nav=studyNavigation({kind:'studio',origin:'http://127.0.0.1:12345'},'studio');let invalid=0,getterEvaluated=false;
for(const href of ['http://127.0.0.1:12345/?path=direct','http://127.0.0.1:12345/#draft=secret','http://127.0.0.1:12345/direct/','http://localhost:12345/','https://127.0.0.1:12345/','http://127.0.0.1:12345@evil.invalid/']){assert.throws(()=>studioEntryDestination({...nav,href}));assert.ok(!creationStudioEntry({creator:{path:'curve'},relatedStudioStudy:{...nav,href}}).includes('data-creator-studio-link'));invalid++;}
const accessor=Object.defineProperty({...nav},'href',{enumerable:true,get(){getterEvaluated=true;return nav.href;}});assert.throws(()=>studioEntryDestination(accessor));assert.equal(getterEvaluated,false);invalid++;
assert.throws(()=>studioEntryDestination(Object.assign({...nav},{[Symbol('hidden')]:true})));invalid++;
assert.throws(()=>contextStudyLink(nav,'studio',{network:'mock-solana',fixtureIdentity:'mock-orchard'}));invalid++;
const mutable={...nav},detached=studioEntryDestination(mutable);mutable.href='https://evil.invalid/';assert.equal(detached.href,nav.href);assert.notEqual(detached,mutable);
let c,s,b,popup,child;
try{
 s=await startStudioHarness();c=await startHarness({relatedStudioStudy:{kind:'studio',origin:s.origin}});b=await browser([c.origin,s.origin]);
 const before=c.journal.getState(),bytes=await readFile(join(c.directory,'events.ndjson'));
 await b.send('Page.navigate',{url:c.origin+'/'});await b.wait('window.studyProbe?.ready');await b.evaluate('studyProbe.whenSettled()');
 await b.evaluate('document.getElementById("project-name").value="Independent unsaved source edit";document.querySelector("[data-creator-studio-link]").scrollIntoView({block:"center"});document.querySelector("[data-creator-studio-link]").focus();');
 for(const type of ['keyDown','keyUp'])await b.send('Input.dispatchKeyEvent',{type,key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'});
 for(let i=0;i<120;i++){popup=(await b.send('Target.getTargets')).targetInfos.find(t=>t.url===s.origin+'/');if(popup)break;await new Promise(r=>setTimeout(r,20));}assert.ok(popup);
 const targets=await(await fetch('http://127.0.0.1:'+b.debug+'/json/list')).json(),target=targets.find(t=>t.id===popup.targetId);assert.ok(target?.webSocketDebuggerUrl);child=new WebSocket(target.webSocketDebuggerUrl);await new Promise((yes,no)=>{child.addEventListener('open',yes,{once:true});child.addEventListener('error',no,{once:true});});
 const probe=await new Promise((yes,no)=>{const timer=setTimeout(()=>no(Error('CHILD_CDP_RESPONSE_TIMEOUT')),5000);child.addEventListener('message',event=>{const r=JSON.parse(event.data);if(r.id!==998)return;clearTimeout(timer);if(r.error||r.result.exceptionDetails)no(Error(JSON.stringify(r.error??r.result.exceptionDetails)));else yes(r.result.result.value);});child.send(JSON.stringify({id:998,method:'Runtime.evaluate',params:{expression:'(async()=>{while(document.readyState!=="complete")await new Promise(r=>requestAnimationFrame(r));return {openerNull:window.opener===null,referrer:document.referrer,href:location.href};})()',awaitPromise:true,returnByValue:true}}));});
 assert.deepEqual(probe,{openerNull:true,referrer:'',href:s.origin+'/'});
 assert.equal(await b.evaluate('document.getElementById("project-name").value'),'Independent unsaved source edit');assert.deepEqual(c.journal.getState(),before);assert.deepEqual(await readFile(join(c.directory,'events.ndjson')),bytes);assert.ok(c.audit.every(r=>r.method==='GET'));assert.deepEqual(b.errors,[]);assert.deepEqual(b.consoleErrors,[]);assert.deepEqual(b.blocked,[]);
 console.log(JSON.stringify({status:'PASS',destinationRejections:invalid,inputDetached:true,popup:probe,sourceEditPreserved:true,creatorJournalUnchanged:true,creatorRequests:'GET_ONLY',scope:'P09_COMPONENT_NO_FINANCIAL_ACTION'}));
}finally{child?.close();if(popup)await b?.send('Target.closeTarget',{targetId:popup.targetId}).catch(()=>{});await b?.close();await c?.close();await s?.close();}
