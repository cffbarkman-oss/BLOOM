import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {fileURLToPath} from 'node:url';import {resolve,dirname} from 'node:path';import {indexProjection,startWorkspaceIndex} from './server.mjs';import {execFileSync} from 'node:child_process';import {createHash} from 'node:crypto';
const here=dirname(fileURLToPath(import.meta.url)),root=resolve(here,'../../../..');
import {verifyAssembly} from './source-check.mjs';
test('original evidence and explicitly updated active runtime assembly remain verified',async()=>{
 const report=await verifyAssembly();assert.equal(report.runtimeFiles,12);assert.equal(report.manifest,'RUNTIME-ASSEMBLY-CH03-SUBSECOND.json');assert.deepEqual(report.changedCandidates.map(r=>r.task).sort(),['N43','PS04-P03','PS10-P08','PS10-P09','PS10-P11','PS10-P14','PS10-P15','PS10-P16']);
});
test('active runtime corruption is rejected, including admitted N27 and unchanged servers',async()=>{
 for(const target of ['phase-a/launchpad/overnight/interface/server.mjs','phase-a/launchpad/overnight/creator-studio/server.mjs','phase-a/launchpad/overnight/order-study/server.mjs','phase-a/launchpad/overnight/wallet-boundary-study/server.mjs','phase-a/launchpad/overnight/notification-study/server.mjs','phase-a/launchpad/overnight/chart-study/server.mjs']){
  await assert.rejects(verifyAssembly({read:async path=>{const bytes=await readFile(path);return path===resolve(root,target)?Buffer.concat([bytes,Buffer.from('changed runtime')]):bytes;}}),/ACTIVE_RUNTIME_CHANGED/);
 }
});
test('current manifest cannot omit or substitute changed-runtime evidence or alter preserved manifests',async()=>{
 const target=resolve(here,'RUNTIME-ASSEMBLY-CH03-SUBSECOND.json');
 for(const mutate of [m=>m.changedCandidates.pop(),m=>m.changedCandidates.push(m.changedCandidates[0]),m=>m.changedCandidates[0].commit='0'.repeat(40),m=>m.changedCandidates[0].sha256='0'.repeat(64),m=>m.changedCandidates[0].task='unassigned',m=>m.runtime.pop()]){
  await assert.rejects(verifyAssembly({read:async path=>{const bytes=await readFile(path);if(path!==target)return bytes;const changed=JSON.parse(bytes);mutate(changed);return Buffer.from(JSON.stringify(changed));}}));
 }
 for(const name of ['RUNTIME-ASSEMBLY-N27.json','RUNTIME-ASSEMBLY-CURRENT.json','RUNTIME-ASSEMBLY-WATCHLIST.json','RUNTIME-ASSEMBLY-LIBRARY.json','RUNTIME-ASSEMBLY-STUDIO-ASSISTANCE.json','RUNTIME-ASSEMBLY-CONTINUATION.json','RUNTIME-ASSEMBLY-RESPONSE.json','RUNTIME-ASSEMBLY-PS04-CHART.json','RUNTIME-ASSEMBLY-PS04-INTEGRATION.json','RUNTIME-ASSEMBLY-PS10-RUNTIME.json','RUNTIME-ASSEMBLY-PS10-RECOVERY.json','RUNTIME-ASSEMBLY-PS10-PROJECT.json','RUNTIME-ASSEMBLY-PS10-VIEWPORT.json','RUNTIME-ASSEMBLY-PS10-COMMUNITY.json','RUNTIME-ASSEMBLY-PS10-STUDIO-ENTRY.json','RUNTIME-ASSEMBLY-PS10-VIEWS-PROPOSALS.json','RUNTIME-ASSEMBLY-PS10-OHLC.json','RUNTIME-ASSEMBLY-PS10-ORDER-SUPPORT.json','RUNTIME-ASSEMBLY-PS10-WORKSPACE-YIELD.json','RUNTIME-ASSEMBLY-PS10-NOTIFICATION-EXPORT.json','RUNTIME-ASSEMBLY-PS10-PENDING-SUPPORT.json','RUNTIME-ASSEMBLY-CP-C03-CLOCK.json','RUNTIME-ASSEMBLY-CH03-LOG-SCALE.json','REUSE-RECORD.json'])await assert.rejects(verifyAssembly({read:async path=>{const bytes=await readFile(path);return path===resolve(here,name)?Buffer.concat([bytes,Buffer.from('\n')]):bytes;}}),/PREVIOUS_MANIFEST_BYTES_CHANGED|ORIGINAL_RECEIPT_BYTES_CHANGED/);
 await assert.rejects(verifyAssembly({manifestName:'../unreviewed.json'}),/EXPLICIT_KNOWN_MANIFEST_REQUIRED/);
});
test('index accepts only known distinct plain literal-loopback handles, no extra secrets or callbacks',()=>{
 const good=[{kind:'creator',origin:'http://127.0.0.1:12345'}];assert.equal(indexProjection(good).studies[0].id,'creator');
 for(const handles of [[],[{kind:'not-started',origin:good[0].origin}],[{...good[0],token:'secret'}],[{...good[0],origin:'https://example.com'}],[{...good[0],origin:'http://localhost:12345'}],[{...good[0],origin:'http://127.0.0.1:12345/?token=x'}],[{...good[0],origin:'http://user@127.0.0.1:12345'}],[good[0],{kind:'orders',origin:good[0].origin}],[good[0],{...good[0],origin:'http://127.0.0.1:23456'}]])assert.throws(()=>indexProjection(handles));
 let called=false;const row={origin:good[0].origin};Object.defineProperty(row,'kind',{enumerable:true,get(){called=true;return 'creator';}});assert.throws(()=>indexProjection([row]));assert.equal(called,false);
 const array=[good[0]];Object.defineProperty(array,'map',{get(){called=true;}});assert.throws(()=>indexProjection(array));assert.equal(called,false);const symbols=[good[0]];symbols[Symbol('extra')]=true;assert.throws(()=>indexProjection(symbols));
 const view=indexProjection(good);view.studies[0].title='modified';assert.notEqual(indexProjection(good).studies[0].title,'modified');assert.equal(view.studies.length,1);
});
test('navigation server exposes only its read-only local projection with no proxy or credentials',async()=>{
 const h=await startWorkspaceIndex([{kind:'orders',origin:'http://127.0.0.1:12345'}]);try{
  for(const [path,options,status] of [['/api/index',{},200],['/api/index',{method:'POST'},405],['/api/index?url=http://outside.example',{},404],['/proxy',{},404],['/api/index',{headers:{Origin:'https://outside.example'}},403],['/api/index',{headers:{Cookie:'token=secret'}},403],['/api/index',{headers:{Authorization:'Bearer secret'}},403]])assert.equal((await fetch(h.origin+path,options)).status,status);
  const html=await(await fetch(h.origin)).text();assert.ok(!/<iframe(?:\s|>)/.test(html));assert.match(html,/read-only|Read-only/);
 }finally{await h.close();await h.close();}
});

test('selected response-supporting sources require exact membership, candidate and active bytes',async()=>{
 const manifestPath=resolve(here,'RUNTIME-ASSEMBLY-CH03-SUBSECOND.json'),manifest=JSON.parse(await readFile(manifestPath));assert.equal(manifest.responseSources.length,12);
 for(const row of manifest.responseSources)await assert.rejects(verifyAssembly({read:async path=>{const bytes=await readFile(path);return path===resolve(root,row.path)?Buffer.concat([bytes,Buffer.from('changed response source')]):bytes;}}),/ACTIVE_RESPONSE_SOURCE_CHANGED/);
 for(const mutate of [m=>m.responseSources.pop(),m=>m.responseSources.push(m.responseSources[0]),m=>m.responseSources[0].sourceTask='N46',m=>m.responseSources[0].sourceCommit='0'.repeat(40),m=>m.responseSources[0].sha256='0'.repeat(64)])await assert.rejects(verifyAssembly({read:async path=>{const bytes=await readFile(path);if(path!==manifestPath)return bytes;const changed=JSON.parse(bytes);mutate(changed);return Buffer.from(JSON.stringify(changed));}}));
});

test('PS04 chart source additions are explicit while prior manifests stay immutable',async()=>{
 const target=resolve(here,'RUNTIME-ASSEMBLY-CH03-SUBSECOND.json'),m=JSON.parse(await readFile(target));assert.ok(m.chartSources.length>=8);assert.ok(m.chartSources.some(r=>r.path.endsWith('/app.js')));assert.ok(m.chartSources.some(r=>r.path.endsWith('/presentation.mjs')));assert.deepEqual(m.chartSources.filter(r=>r.sourceTask==='CP-C03').map(r=>r.path.split('/').at(-1)).sort(),['index.html']);assert.ok(m.chartSources.filter(r=>r.sourceTask==='CP-C03').every(r=>r.sourceCommit===m.dependencies['CP-C03']));assert.deepEqual(m.chartSources.filter(r=>r.sourceTask==='CH03').map(r=>r.path),[]);assert.deepEqual(m.chartSources.filter(r=>r.sourceTask==='CH03-SUBSECOND').map(r=>r.path.split('/').at(-1)).sort(),['app.js']);assert.ok(m.chartSources.filter(r=>r.sourceTask==='CH03-SUBSECOND').every(r=>r.sourceCommit===m.dependencies['CH03-SUBSECOND']));assert.equal(m.chartSources.find(r=>r.path.endsWith('/chart-study/server.mjs')).sourceTask,'PS10-P14');
 for(const row of m.chartSources)await assert.rejects(verifyAssembly({read:async path=>{const b=await readFile(path);return path===resolve(root,row.path)?Buffer.concat([b,Buffer.from('changed chart source')]):b;}}),/ACTIVE_CHART_SOURCE_CHANGED|ACTIVE_RUNTIME_CHANGED/);
 for(const mutate of [x=>x.chartSources.pop(),x=>x.chartSources.push(x.chartSources[0]),x=>x.chartSources[0].sourceTask='N39',x=>x.chartSources[0].sourceCommit='0'.repeat(40),x=>x.chartSources[0].sha256='0'.repeat(64),x=>x.dependencies['PS10-P14']='invalid',x=>x.dependencies['CP-C03']='invalid',x=>x.dependencies['CP-C03']='0'.repeat(40),x=>delete x.dependencies['CP-C03'],x=>x.chartSources.find(r=>r.path.endsWith('/chart-study/app.js')).sourceTask='PS10-P14',x=>x.chartSources.find(r=>r.path.endsWith('/chart-study/index.html')).sourceTask='PS10-P14',x=>x.chartSources.find(r=>r.path.endsWith('/chart-study/server.mjs')).sourceTask='CP-C03',x=>x.chartSources.find(r=>r.path.endsWith('/chart-study/server.mjs')).sourceCommit=x.dependencies['CP-C03'],x=>x.chartSources.splice(x.chartSources.findIndex(r=>r.sourceTask==='CP-C03'),1),x=>x.chartSources.push({...x.chartSources.find(r=>r.sourceTask==='CP-C03')}),x=>x.chartSources.find(r=>r.path.endsWith('/chart-study/app.js')).sourceCommit=x.dependencies['PS10-P14'],x=>x.chartSources.find(r=>r.path.endsWith('/chart-study/app.js')).sourceCommit=x.dependencies['CP-C03'],x=>x.chartSources.find(r=>r.path.endsWith('/chart-study/app.js')).sourceTask='CP-C03',x=>x.chartSources.find(r=>r.path.endsWith('/chart-study/index.html')).sourceTask='CH03',x=>x.chartSources.find(r=>r.path.endsWith('/chart-study/server.mjs')).sourceTask='CH03',x=>x.dependencies['CH03']='invalid',x=>x.dependencies['CH03']='0'.repeat(40),x=>x.dependencies['CH03-SUBSECOND']='invalid',x=>x.dependencies['CH03-SUBSECOND']='0'.repeat(40),x=>delete x.dependencies['CH03-SUBSECOND'],x=>x.chartSources.find(r=>r.path.endsWith('/chart-study/app.js')).sourceTask='CH03',x=>x.chartSources.find(r=>r.path.endsWith('/chart-study/data.mjs')).sourceTask='CH03-SUBSECOND',x=>x.chartSources.find(r=>r.path.endsWith('/chart-study/index.html')).sourceTask='CH03-SUBSECOND',x=>x.chartSources.find(r=>r.path.endsWith('/chart-study/server.mjs')).sourceTask='CH03-SUBSECOND'])await assert.rejects(verifyAssembly({read:async path=>{const b=await readFile(path);if(path!==target)return b;const changed=JSON.parse(b);mutate(changed);return Buffer.from(JSON.stringify(changed));}}));
});

test('PS10 project context sources require exact dependency and consumer bindings',async()=>{
 const target=resolve(here,'RUNTIME-ASSEMBLY-CH03-SUBSECOND.json'),manifest=JSON.parse(await readFile(target));assert.equal(manifest.contextSources.length,29);
 for(const row of manifest.contextSources)await assert.rejects(verifyAssembly({read:async path=>{const b=await readFile(path);return path===resolve(root,row.path)?Buffer.concat([b,Buffer.from('changed context')]):b;}}),/ACTIVE_CONTEXT_SOURCE_CHANGED|ACTIVE_RUNTIME_CHANGED/);
 for(const mutate of [m=>m.contextSources.pop(),m=>m.contextSources.push(m.contextSources[0]),m=>m.contextSources[0].sourceTask='PS10-P03',m=>m.contextSources[0].sourceCommit='0'.repeat(40),m=>m.contextSources[0].sha256='0'.repeat(64),m=>m.dependencies['PS10-P15']='invalid',m=>m.dependencies['PS10-P17']='invalid'])await assert.rejects(verifyAssembly({read:async path=>{const b=await readFile(path);if(path!==target)return b;const next=JSON.parse(b);mutate(next);return Buffer.from(JSON.stringify(next));}}));
});


test('beneficiary proposal sources are exact while original data and model remain immutable',async()=>{
 const target=resolve(here,'RUNTIME-ASSEMBLY-CH03-SUBSECOND.json'),manifest=JSON.parse(await readFile(target));assert.equal(manifest.companionSources.length,8);
 for(const row of manifest.companionSources)await assert.rejects(verifyAssembly({read:async path=>{const bytes=await readFile(path);return path===resolve(root,row.path)?Buffer.concat([bytes,Buffer.from('changed companion source')]):bytes;}}),/ACTIVE_COMPANION_SOURCE_CHANGED|ACTIVE_RUNTIME_CHANGED/);
 for(const mutate of [m=>m.companionSources.pop(),m=>m.companionSources.push(m.companionSources[0]),m=>m.companionSources[0].sourceTask='PS10-P09',m=>m.companionSources[0].sourceCommit='0'.repeat(40),m=>m.companionSources[0].sha256='0'.repeat(64),m=>m.dependencies['PS10-P11']='invalid'])await assert.rejects(verifyAssembly({read:async path=>{const bytes=await readFile(path);if(path!==target)return bytes;const next=JSON.parse(bytes);mutate(next);return Buffer.from(JSON.stringify(next));}}));
});


test('exact admitted studio runtime and compatibility source reject substitutions',async()=>{
 const target=resolve(here,'RUNTIME-ASSEMBLY-CH03-SUBSECOND.json'),m=JSON.parse(await readFile(target));assert.equal(m.studioSources.length,2);assert.equal(m.studioVerificationSources.length,9);
 for(const row of [...m.studioSources,...m.studioVerificationSources])await assert.rejects(verifyAssembly({read:async path=>{const bytes=await readFile(path);return path===resolve(root,row.path)?Buffer.concat([bytes,Buffer.from('studio corruption')]):bytes;}}),/ACTIVE_STUDIO_SOURCE_CHANGED/);
 for(const mutate of [x=>x.studioSources.pop(),x=>x.studioSources.push(x.studioSources[0]),x=>x.studioVerificationSources.pop(),x=>x.studioSources[0].sourceTask='unassigned',x=>x.dependencies['CP-C02']='0'.repeat(40)])await assert.rejects(verifyAssembly({read:async path=>{const bytes=await readFile(path);if(path!==target)return bytes;const x=JSON.parse(bytes);mutate(x);return Buffer.from(JSON.stringify(x));}}));
});

test('CH03-SUBSECOND manifest: re-pinned app.js, chain to LOG-SCALE, unchanged server/data pins and the standing rule reject tampering',async()=>{
 const target=resolve(here,'RUNTIME-ASSEMBLY-CH03-SUBSECOND.json'),m=JSON.parse(await readFile(target)),chart='phase-a/launchpad/overnight/chart-study/';
 const reject=(mutate,pattern)=>assert.rejects(verifyAssembly({read:async path=>{const b=await readFile(path);if(path!==target)return b;const x=JSON.parse(b);mutate(x);return Buffer.from(JSON.stringify(x));}}),pattern);
 const app=x=>x.chartSources.find(r=>r.path===chart+'app.js'),pin=x=>x.runtime.find(r=>r.path===chart+'server.mjs');
 assert.equal(m.chartSources.filter(r=>r.sourceTask==='CH03-SUBSECOND').length,1);assert.equal(m.chartSources.filter(r=>r.sourceTask==='CH03').length,0);assert.equal(app(m).sourceTask,'CH03-SUBSECOND');assert.equal(app(m).sourceCommit,m.dependencies['CH03-SUBSECOND']);assert.equal(m.chartSources.find(r=>r.path===chart+'data.mjs').sourceTask,'PS10-P14');assert.equal(m.chartSources.find(r=>r.path===chart+'data.mjs').sha256,'4a7cbb1aaf34053d986cdc7504f92e12016a04c3f1e82dd50b6da59922dafad8');
 assert.equal(m.chartSources.find(r=>r.path===chart+'index.html').sourceTask,'CP-C03');
 assert.equal(pin(m).sha256,'065479f959d1586057abaadf40b35c2eb140d9b948f1a8b7ac6074a7be699627');
 assert.equal(m.ownerDecision.approvedAt,'4 Dec 2026 13:32 Europe/Stockholm');assert.match(m.ownerDecision.decision,/standing rule/i);assert.ok(m.reason.includes('Charlie standing rule, 4 Dec 2026 13:32 Europe/Stockholm: chart-study PRs may add their own new chained RUNTIME-ASSEMBLY manifest re-pinning changed chart files; his merge of the PR is the approval. Historical manifests and REUSE-RECORD.json are not edited; server.mjs is unchanged.'));
 assert.equal(m.previousManifest.path,'phase-a/launchpad/overnight/workspace-index/RUNTIME-ASSEMBLY-CH03-LOG-SCALE.json');assert.equal(m.previousManifest.commit,'1b51f7183509e4f11c19bce62cfb3d78cb815723');assert.equal(m.previousManifest.sha256,'65856d08e749e839dc4e8cedc8ae12861370ddb136e240b6a3a65ce01541b400');
 await reject(x=>app(x).sha256='0'.repeat(64),/CHART_GIT_CHANGED/);
 await reject(x=>app(x).sourceTask='PS10-P14',/./);await reject(x=>app(x).sourceTask='CP-C03',/./);await reject(x=>{x.chartSources.find(r=>r.path===chart+'data.mjs').sourceTask='CH03-SUBSECOND';},/./);await reject(x=>app(x).sourceTask='unassigned',/./);
 await reject(x=>app(x).sourceCommit=x.dependencies['CP-C03'],/CHART_CANDIDATE_MISMATCH/);await reject(x=>app(x).sourceCommit='0'.repeat(40),/CHART_CANDIDATE_MISMATCH/);
 await reject(x=>x.dependencies['CH03-SUBSECOND']='0'.repeat(40),/./);await reject(x=>delete x.dependencies['CH03-SUBSECOND'],/EXPLICIT_CH03_SUBSECOND_DEPENDENCY_REQUIRED/);await reject(x=>app(x).sourceTask='CH03',/./);await reject(x=>x.dependencies.CH03='d4996ddcbe45671ef8f023f0021de5895475118a',/CH03_DEPENDENCY_NOT_ADMITTED/);
 await reject(x=>x.previousManifest.sha256='0'.repeat(64),/PREVIOUS_MANIFEST_GIT_CHANGED/);await reject(x=>x.previousManifest.commit='0'.repeat(40),/./);await reject(x=>x.previousManifest.path='phase-a/launchpad/overnight/workspace-index/RUNTIME-ASSEMBLY-PS10-PENDING-SUPPORT.json',/./);await reject(x=>delete x.previousManifest,/./);
 await reject(x=>pin(x).sha256='0'.repeat(64),/DECLARED_RUNTIME_SOURCE_CHANGED/);await reject(x=>pin(x).sourceCommit='0'.repeat(40),/./);
 await assert.rejects(verifyAssembly({read:async path=>{const b=await readFile(path);return path===resolve(root,chart+'app.js')?Buffer.concat([b,Buffer.from('changed app')]):b;}}),/ACTIVE_CHART_SOURCE_CHANGED/);
});

test('LOG-SCALE manifest is verified explicitly: it stays a frozen chain link, superseded for chart-study/app.js by CH03-SUBSECOND',async()=>{
 const report=await verifyAssembly({manifestName:'RUNTIME-ASSEMBLY-CH03-LOG-SCALE.json'}).then(r=>r,e=>e);
 assert.ok(report instanceof Error,'LOG-SCALE pins the pre-SUBSECOND app.js, so verifying it against the active tree must name that file');
 assert.match(report.message,/ACTIVE_CHART_SOURCE_CHANGED phase-a\/launchpad\/overnight\/chart-study\/app\.js/);
 const frozen=JSON.parse(execFileSync('git',['show','1b51f7183509e4f11c19bce62cfb3d78cb815723:phase-a/launchpad/overnight/workspace-index/RUNTIME-ASSEMBLY-CH03-LOG-SCALE.json'],{cwd:root}));
 assert.equal(frozen.chartSources.find(r=>r.path.endsWith('/chart-study/app.js')).sourceTask,'CH03');
 const log=await readFile(resolve(here,'RUNTIME-ASSEMBLY-CH03-LOG-SCALE.json'));assert.equal(createHash('sha256').update(log).digest('hex'),'65856d08e749e839dc4e8cedc8ae12861370ddb136e240b6a3a65ce01541b400');
});


test('CLOCK manifest is verified explicitly: it stays a frozen chain link, superseded for chart-study/app.js by CH03',async()=>{
 const report=await verifyAssembly({manifestName:'RUNTIME-ASSEMBLY-CP-C03-CLOCK.json'}).then(r=>r,e=>e);
 assert.ok(report instanceof Error,'CLOCK pins the pre-CH03 app.js, so verifying it against the active tree must name that file');
 assert.match(report.message,/ACTIVE_CHART_SOURCE_CHANGED phase-a\/launchpad\/overnight\/chart-study\/app\.js/);
 const frozen=JSON.parse(execFileSync('git',['show','8719151e740ab7dbef7e600ae3eec5d45d271df1:phase-a/launchpad/overnight/workspace-index/RUNTIME-ASSEMBLY-CP-C03-CLOCK.json'],{cwd:root}));
 assert.equal(frozen.chartSources.find(r=>r.path.endsWith('/chart-study/app.js')).sourceTask,'CP-C03');
 const clock=await readFile(resolve(here,'RUNTIME-ASSEMBLY-CP-C03-CLOCK.json'));assert.equal(createHash('sha256').update(clock).digest('hex'),'99725c480de4a0ce18c70fe66ab11883ac5fd70e9311343f61f078002b950c68');
});
