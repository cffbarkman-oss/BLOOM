/** Independent P17 finite browser checks. Exact source root and fresh output required. */
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,readdir,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const [rootArg,outArg]=process.argv.slice(2),root=resolve(rootArg),out=resolve(outArg);
assert.equal(execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),'f146e762b055060d67b863a062251b2facd32ad5');
await mkdir(out,{recursive:true});assert.deepEqual(await readdir(out),[]);
const base='phase-a/launchpad/overnight/interface/',sha=x=>createHash('sha256').update(x).digest('hex');
const {startHarness}=await import(pathToFileURL(join(root,base,'server.mjs')));
const {browser}=await import(pathToFileURL(join(root,'phase-a/launchpad/ui/browser.mjs')));
const result={candidate:'f146e762b055060d67b863a062251b2facd32ad5',startedUtc:new Date().toISOString(),source:[],cases:[],scope:'Exact prepared creator support read only; no domain implementation or new execution authority'};
for(const n of ['app.js','support-ui.js','server.mjs','model.mjs','action-response.mjs','support-draft.mjs'])result.source.push({path:base+n,sha256:sha(await readFile(join(root,base,n)))});
let parent,h,b;
const ev=x=>b.evaluate(x),wait=x=>b.wait(x),settled=async()=>{await ev('studyProbe.whenSettled()');await b.settle();};
async function enter(selector){await ev(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});assertVisible:if(!e||e.disabled||!e.getClientRects().length)throw Error('VISIBLE_ENABLED_CONTROL_REQUIRED');e.scrollIntoView({block:'center'});e.focus();})()`);await b.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'});await b.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});}
async function disk(){const a={};for(const f of ['events.ndjson','manifest.json'])a[f]=sha(await readFile(join(h.directory,f)));return a;}
try{
 parent=await mkdtemp(join(tmpdir(),'bark-p17-independent-'));
 for(const path of ['curve','direct']){
  h=await startHarness({directory:join(parent,path)});let serial=0;
  const act=async(action,payload={})=>h.journal.dispatch({requestId:'independent-setup-'+ ++serial,expectedVersion:h.journal.getState().version,action,payload});
  await act('creator.save',{name:'Readonly independent fixture',ticker:'MOCK',description:'',path,decimals:6});await act('creator.validate');await act('creator.review');
  const c=h.journal.getState().creator;await act('creator.plan',{reviewDigest:c.review.integrity,configurationDigest:c.review.validated.configurationDigest,acceptMockOnly:true});
  b=await browser(h.origin);await b.viewport(path==='curve'?390:320,1000);await b.send('Page.navigate',{url:h.origin+'/'});await wait('window.studyProbe?.ready');await settled();
  const original=await ev('studyProbe.snapshot()');
  await ev(`window.independentFetch=window.fetch;window.fetch=async(...a)=>{const r=await independentFetch(...a);if(a[0]==='/api/action'){window.independentExact=a[1].body;window.fetch=independentFetch;return new Response('{}',{status:200});}return r;};document.getElementById('creator-outcome').value='MOCK_UNKNOWN'`);
  await enter('#creator-step');await settled();await enter('[data-lane="activity"]');await settled();await enter('#support-open');await wait('document.getElementById("support-dialog").open');
  const stable=await disk(),state=JSON.stringify(h.journal.getState()),count=h.audit.filter(x=>x.path==='/api/action').length;
  const faults=[['permission-version',"d.evidence.intent.permissionVersion='wrong'"],['revoked',"d.evidence.intent.revoked=true"],['study',"d.evidence.study++"],['plan',"d.evidence.intent.planDigest='f'.repeat(64)"],['asset-decimals',"d.evidence.assets.quoteDecimals++"],['core',"d.evidence.source.coreRevision='wrong'"],['network',"d.network='mainnet'"],['archive',"d.evidence.archiveBinding={storage:'ARCHIVED_SNAPSHOT'}"]];
  for(const [name,mutation]of faults){
   await ev(`window.fetch=async(...a)=>{const r=await independentFetch(...a);if(a[0]==='/api/support-preview'){const d=await r.json();${mutation};window.fetch=independentFetch;return new Response(JSON.stringify(d),{status:200});}return r;}`);
   await enter('#support-build');await wait('document.getElementById("support-status").textContent.includes("unavailable")');assert.equal(await ev('supportProbe.snapshot()'),null);assert.equal(await ev('document.getElementById("support-download").disabled'),true);assert.deepEqual(await ev('studyProbe.snapshot()'),original);
   result.cases.push({path,name:'genuine-response-substitution-'+name,refused:true});
  }
  await enter('#support-build');await wait('supportProbe.ready');const preview=await ev('supportProbe.snapshot()');assert.equal(preview.evidence.source.path,path);
  const folder=join(out,path+'-downloads');await mkdir(folder);await b.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:folder});
  await ev(`window.fetch=async(...a)=>{const r=await independentFetch(...a);if(a[0]==='/api/support-export'){window.independentExportHeld=true;await new Promise(ok=>window.independentReleaseExport=ok);}if(a[0]==='/api/action')window.independentRetry=a[1].body;return r;}`);
  await enter('#support-download');await wait('window.independentExportHeld===true');
  // Programmatic exact retry while modal is open is an adversarial async control, not a physical-user claim.
  await ev('document.getElementById("retry-request").click()');await settled();assert.equal(await ev('window.independentExact===window.independentRetry'),true);
  await ev('window.independentReleaseExport();window.fetch=independentFetch');await b.settle();assert.equal(await ev('supportProbe.snapshot()'),null);assert.equal(await ev('document.getElementById("support-download").disabled'),true);assert.deepEqual(await readdir(folder),[]);
  assert.equal(JSON.stringify(h.journal.getState()),state);assert.deepEqual(await disk(),stable);assert.equal(h.audit.filter(x=>x.path==='/api/action').length,count+1);assert.ok(!await ev('Boolean(document.getElementById("retry-request"))'));
  result.cases.push({path,name:'held-export-invalidated-by-genuine-exact-retry',originalRequestBytesEqual:true,noDownloadedFile:true,journalUnchanged:true});
  assert.deepEqual(b.errors,[]);assert.deepEqual(b.consoleErrors,[]);assert.deepEqual(b.blocked,[]);await b.close();b=null;await h.close();h=null;
 }
 result.status='PASS';
}catch(error){result.status='FAIL';result.error={message:error.message,stack:error.stack};process.exitCode=1;
}finally{await b?.close();await h?.close();if(parent)await rm(parent,{recursive:true,force:true});result.cleanup='browser and harness closed; owned temporary studies removed';result.finishedUtc=new Date().toISOString();await writeFile(join(out,'RESULTS.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result,null,2));}
