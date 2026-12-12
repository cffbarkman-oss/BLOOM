/** N47 bounded response-fidelity proof; no runtime changes or external delivery. */
import assert from 'node:assert/strict';
import {writeFile,mkdir,readFile} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {browser} from '../../ui/browser.mjs';
import {startNotificationHarness} from '../notification-study/server.mjs';
const here=dirname(fileURLToPath(import.meta.url)),root=resolve(here,'../../../..');
const sha=x=>createHash('sha256').update(x).digest('hex');
const sourceCommit='a093da201faffd99d139da00ccabb289fad153bc';
const files=['app.js','server.mjs','projection.mjs','model.mjs','browser-check.mjs'].map(x=>'phase-a/launchpad/overnight/notification-study/'+x).concat('phase-a/launchpad/ui/browser.mjs');
const pins=[];for(const path of files){const old=execFileSync('git',['show',sourceCommit+':'+path],{cwd:root}),active=await readFile(join(root,path));assert.equal(sha(active),sha(old),path);pins.push({path,sha256:sha(active),sourceCommit});}
await writeFile(join(here,'SOURCE-PINS.json'),JSON.stringify({scope:'N47_PROOF_ONLY',sourceCommit,pins},null,2)+'\n');
const result={scope:'N47_PROOF_ONLY',sourceCommit,started:new Date().toISOString(),checks:[],raw:{},runtimeEdits:false,externalDelivery:false};let h,b;
const pass=(name,detail)=>result.checks.push({name,status:'PASS',detail});
try{
 h=await startNotificationHarness();
 const headers=actor=>({'x-bark-fixture-token':h.token,'x-bark-study-actor':actor});
 const reader=async()=>{const r=await fetch(h.origin+'/api/view',{headers:headers('mock-reader')});assert.equal(r.status,200);return r.json();};
 async function action(actor,action,payload){const expectedVersion=(await reader()).version;const r=await fetch(h.origin+'/api/action',{method:'POST',headers:{...headers(actor),'Content-Type':'application/json',Origin:h.origin},body:JSON.stringify({requestId:randomUUID(),expectedVersion,actorId:actor,action,payload})});assert.equal(r.status,200);return r.json();}
 // Valid existing fictional fixture setup, separate from browser interaction. Do not retain source/scenario projections.
 await action('mock-source','source',{enabled:true,audience:'followers'});
 await action('mock-scenario','inject',{eventId:'trade-1',revision:2});
 result.raw.setup={actions:['source:true/followers','inject:trade-1/revision2'],readerVersion:(await reader()).version,externalOptIn:false};
 b=await browser(h.origin);await b.viewport(1440,1000);await b.send('Page.navigate',{url:h.origin});await b.wait('window.notificationStudy?.ready');
 const val=c=>b.evaluate(c),settle=async()=>{await val('notificationStudy.whenSettled()');await b.settle();};
 await settle();
 await val(`window.originalFetch=window.fetch;window.capturedRequests=[];window.fetch=async(...args)=>{const response=await window.originalFetch(...args);if(args[0]==='/api/action'){window.capturedRequests.push(JSON.parse(args[1].body));const body=await response.clone().json();window.normalAck={body,status:response.status};}return response;};document.querySelector('#pref-buy').checked=false;document.querySelector('#preferences-form').requestSubmit();`);
 await settle();const normal=await val('window.normalAck');const normalUI=await val('notificationStudy.snapshot()');const normalActual=await reader();
 assert.equal(normal.status,200);assert.equal(normal.body.duplicate,false);assert.equal(normalUI.preferences.buy,false);assert.deepEqual(normalUI,normalActual);
 result.raw.normalControl={ack:normal,ui:normalUI,actual:normalActual,status:await val('document.querySelector("#status").textContent')};
 pass('normal-control','Actual preference POST acknowledges buy=false; displayed and actual reader-safe projection agree.');
 await val(`window.fetch=async(...args)=>{const response=await window.originalFetch(...args);if(args[0]==='/api/action'){window.capturedRequests.push(JSON.parse(args[1].body));window.updatedAck={body:await response.clone().json(),status:response.status};await new Promise(resolve=>window.releasePreference=resolve);return new Response(JSON.stringify(window.normalAck.body),{status:window.normalAck.status,headers:{'Content-Type':'application/json'}});}return response;};document.querySelector('#pref-buy').checked=true;document.querySelector('#preferences-form').requestSubmit();`);
 await b.wait('typeof window.releasePreference==="function"');
 assert.equal(await val('document.querySelector("#pref-buy").disabled'),true);
 const actualAfterWrite=await reader();assert.equal(actualAfterWrite.preferences.buy,true);
 await val('window.releasePreference()');await settle();
 const stale=await val('notificationStudy.snapshot()');const staleStatus=await val('document.querySelector("#status").textContent');
 assert.equal(stale.version,normalUI.version);assert.equal(stale.preferences.buy,false);assert.equal(await val('document.querySelector("#pref-buy").checked'),false);assert.equal(await val('document.querySelector("#retry").disabled'),false);assert.equal(await val('document.querySelector("#status").classList.contains("error")'),false);
 result.raw.priorResponse={heldActualAck:await val('window.updatedAck'),substitutedGenuinePrior:normal,ui:stale,actual:actualAfterWrite,feedback:staleStatus,retryEnabled:true};
 pass('genuine-prior-response-accepted','Held genuine updated buy=true ACK replaced with prior same-reader buy=false ACK. UI accepts old equal-minimum version and shows false while actual preference is true; feedback remains generic, not a false action-specific saved claim.');
 // Ordinary fixture actions under their existing scopes. No source diagnostics retained.
 await action('mock-scenario','queue',{eventId:'trade-1'});
 const delivered=await action('mock-reader','deliver',{});
 assert.equal(delivered.view.preferences.buy,true);assert.equal(delivered.view.records.length,1);assert.equal(delivered.view.records[0].status,'delivered');assert.equal(delivered.view.records[0].external,'opted-out');assert.equal((await val('notificationStudy.snapshot()')).preferences.buy,false);
 result.raw.eligibility={readerSafeProjection:delivered.view,uiBuyWhileDelivered:false,setup:'Ordinary scenario queue then reader deliver APIs; no browser actor switch; no external opt-in.'};
 pass('subsequent-synthetic-eligibility','Backend correctly honors accepted true preference and delivers one synthetic buy inbox item while UI still shows false. External output remains opted out; this is a display/response-fidelity issue, not backend authorization bypass.');
 await mkdir(join(here,'previews'),{recursive:true});const shot=await b.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});await writeFile(join(here,'previews','stale-reader-preference.png'),Buffer.from(shot.data,'base64'));
 await val(`window.fetch=async(...args)=>{if(args[0]==='/api/action')window.capturedRequests.push(JSON.parse(args[1].body));const response=await window.originalFetch(...args);if(args[0]==='/api/action')window.retryAck={body:await response.clone().json(),status:response.status};return response;};document.querySelector('#retry').click();`);await settle();
 const requests=await val('window.capturedRequests'),retry=await val('window.retryAck'),recovered=await val('notificationStudy.snapshot()');
 assert.deepEqual(requests[2],requests[1]);assert.equal(retry.status,200);assert.equal(retry.body.duplicate,true);assert.deepEqual(recovered,await reader());assert.equal(recovered.preferences.buy,true);assert.equal(recovered.records.length,1);
 result.raw.exactRetry={sameRequestBody:true,requests,retryAck:retry,ui:recovered,feedback:await val('document.querySelector("#status").textContent')};
 pass('exact-ui-retry-recovers','Existing enabled UI retry sends the exact prior preference request identity and payload, returns duplicate=true/current safe projection, restores true checkbox and delivered notice without repeating preference or delivery.');
 assert.equal(b.blocked.length,0);assert.equal(b.errors.length,0);assert.equal(b.consoleErrors.length,0);assert.ok(b.requests.every(u=>u.startsWith(h.origin+'/')));
 const retained=JSON.stringify(result);assert.ok(!retained.includes('PRIVATE_CANARY')&&!retained.includes('SYNTHETIC_PRIVATE_AMOUNT')&&!retained.includes(h.token));
 result.status='CONCRETE_DISPLAY_FIDELITY_MISMATCH_WITH_EXACT_RETRY_RECOVERY';result.finished=new Date().toISOString();
 console.log(JSON.stringify(result,null,2));
}catch(error){result.status='PROOF_FAILED_OR_INCOMPLETE';result.error=String(error);console.error(error);process.exitCode=1;}
finally{await b?.close();await h?.close();await writeFile(join(here,'PROOF-RESULTS.json'),JSON.stringify(result,null,2)+'\n');}
