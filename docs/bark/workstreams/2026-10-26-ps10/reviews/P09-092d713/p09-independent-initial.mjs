/** Fixed-root destination and real noopener/referrer check; no creator financial action. */
import assert from 'node:assert/strict';import {join,resolve} from 'node:path';import {pathToFileURL} from 'node:url';import {readFile} from 'node:fs/promises';
const root=resolve(process.argv[2]),load=p=>import(pathToFileURL(join(root,'phase-a/launchpad/overnight',p)));
const {creationStudioEntry,studioEntryDestination}=await load('interface/creation-entry.mjs'),{studyNavigation}=await load('interface/study-navigation.mjs'),{contextStudyLink}=await load('interface/context-links.mjs'),{startHarness}=await load('interface/server.mjs'),{startStudioHarness}=await load('creator-studio/server.mjs'),{browser}=await load('workspace-index/browser.mjs');
const nav=studyNavigation({kind:'studio',origin:'http://127.0.0.1:12345'},'studio');let invalid=0,getterEvaluated=false;
for(const href of ['http://127.0.0.1:12345/?path=direct','http://127.0.0.1:12345/#draft=secret','http://127.0.0.1:12345/direct/','http://localhost:12345/','https://127.0.0.1:12345/','http://127.0.0.1:12345@evil.invalid/']){assert.throws(()=>studioEntryDestination({...nav,href}));assert.ok(!creationStudioEntry({creator:{path:'curve'},relatedStudioStudy:{...nav,href}}).includes('data-creator-studio-link'));invalid++;}
const accessor=Object.defineProperty({...nav},'href',{enumerable:true,get(){getterEvaluated=true;return nav.href;}});assert.throws(()=>studioEntryDestination(accessor));assert.equal(getterEvaluated,false);invalid++;
assert.throws(()=>studioEntryDestination(Object.assign({...nav},{[Symbol('hidden')]:true})));invalid++;
assert.throws(()=>contextStudyLink(nav,'studio',{network:'mock-solana',fixtureIdentity:'mock-orchard'}));invalid++;
const mutable={...nav},detached=studioEntryDestination(mutable);mutable.href='https://evil.invalid/';assert.equal(detached.href,nav.href);assert.notEqual(detached,mutable);
let c,s,b,popup,sessionId;
try{
 s=await startStudioHarness();c=await startHarness({relatedStudioStudy:{kind:'studio',origin:s.origin}});b=await browser([c.origin,s.origin]);
 const before=c.journal.getState(),bytes=await readFile(join(c.directory,'events.ndjson'));
 await b.send('Page.navigate',{url:c.origin+'/'});await b.wait('window.studyProbe?.ready');await b.evaluate('studyProbe.whenSettled()');
 await b.evaluate('document.getElementById("project-name").value="Independent unsaved source edit";document.querySelector("[data-creator-studio-link]").scrollIntoView({block:"center"});document.querySelector("[data-creator-studio-link]").focus();');
 for(const type of ['keyDown','keyUp'])await b.send('Input.dispatchKeyEvent',{type,key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'});
 for(let i=0;i<120;i++){popup=(await b.send('Target.getTargets')).targetInfos.find(t=>t.url===s.origin+'/');if(popup)break;await new Promise(r=>setTimeout(r,20));}assert.ok(popup);
 ({sessionId}=await b.send('Target.attachToTarget',{targetId:popup.targetId,flatten:false}));
 await b.send('Target.sendMessageToTarget',{sessionId,message:JSON.stringify({id:998,method:'Runtime.evaluate',params:{expression:'document.title="P09_PROBE:"+JSON.stringify({openerNull:window.opener===null,referrer:document.referrer,href:location.href})',returnByValue:true}})});
 let probe;for(let i=0;i<120;i++){const info=await b.send('Target.getTargetInfo',{targetId:popup.targetId});if(info.targetInfo.title.startsWith('P09_PROBE:')){probe=JSON.parse(info.targetInfo.title.slice('P09_PROBE:'.length));break;}await new Promise(r=>setTimeout(r,20));}
 assert.ok(probe);assert.deepEqual(probe,{openerNull:true,referrer:'',href:s.origin+'/'});
 assert.equal(await b.evaluate('document.getElementById("project-name").value'),'Independent unsaved source edit');assert.deepEqual(c.journal.getState(),before);assert.deepEqual(await readFile(join(c.directory,'events.ndjson')),bytes);assert.ok(c.audit.every(r=>r.method==='GET'));assert.deepEqual(b.errors,[]);assert.deepEqual(b.consoleErrors,[]);assert.deepEqual(b.blocked,[]);
 console.log(JSON.stringify({status:'PASS',destinationRejections:invalid,inputDetached:true,popup:probe,sourceEditPreserved:true,creatorJournalUnchanged:true,creatorRequests:'GET_ONLY',scope:'P09_COMPONENT_NO_FINANCIAL_ACTION'}));
}finally{if(sessionId)await b?.send('Target.detachFromTarget',{sessionId}).catch(()=>{});if(popup)await b?.send('Target.closeTarget',{targetId:popup.targetId}).catch(()=>{});await b?.close();await c?.close();await s?.close();}
