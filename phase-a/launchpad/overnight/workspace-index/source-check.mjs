/** Integration evidence checker, not production acceptance or a runtime permission gate. */
import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {execFileSync} from 'node:child_process';import {createHash} from 'node:crypto';import {fileURLToPath,pathToFileURL} from 'node:url';import {dirname,resolve} from 'node:path';
const here=dirname(fileURLToPath(import.meta.url)),root=resolve(here,'../../../..'),sha=b=>createHash('sha256').update(b).digest('hex');
const manifestOrder=['RUNTIME-ASSEMBLY-N27.json','RUNTIME-ASSEMBLY-CURRENT.json','RUNTIME-ASSEMBLY-WATCHLIST.json','RUNTIME-ASSEMBLY-LIBRARY.json','RUNTIME-ASSEMBLY-STUDIO-ASSISTANCE.json','RUNTIME-ASSEMBLY-CONTINUATION.json','RUNTIME-ASSEMBLY-RESPONSE.json','RUNTIME-ASSEMBLY-PS04-CHART.json','RUNTIME-ASSEMBLY-PS04-INTEGRATION.json','RUNTIME-ASSEMBLY-PS10-RUNTIME.json','RUNTIME-ASSEMBLY-PS10-RECOVERY.json','RUNTIME-ASSEMBLY-PS10-PROJECT.json','RUNTIME-ASSEMBLY-PS10-VIEWPORT.json','RUNTIME-ASSEMBLY-PS10-COMMUNITY.json','RUNTIME-ASSEMBLY-PS10-STUDIO-ENTRY.json','RUNTIME-ASSEMBLY-PS10-VIEWS-PROPOSALS.json','RUNTIME-ASSEMBLY-PS10-OHLC.json'];
export async function verifyAssembly({read=readFile,manifestName='RUNTIME-ASSEMBLY-PS10-OHLC.json'}={}){
 assert.ok(manifestOrder.includes(manifestName),'EXPLICIT_KNOWN_MANIFEST_REQUIRED');
 const originalBytes=await read(resolve(here,'REUSE-RECORD.json')),receipt=JSON.parse(originalBytes),manifest=JSON.parse(await read(resolve(here,manifestName)));
 assert.ok(['BARK_LOCAL_COMPANION_RUNTIME_V1','BARK_LOCAL_COMPANION_RUNTIME_V2'].includes(manifest.schema),'KNOWN_MANIFEST_SCHEMA_REQUIRED');assert.match(manifest.originalReceiptCommit,/^[a-f0-9]{40}$/);assert.equal(sha(execFileSync('git',['show',manifest.originalReceiptCommit+':phase-a/launchpad/overnight/workspace-index/REUSE-RECORD.json'],{cwd:root})),sha(originalBytes),'ORIGINAL_RECEIPT_BYTES_CHANGED');assert.equal(manifest.originalReuseSha256,sha(originalBytes),'ORIGINAL_REUSE_CHAIN_CHANGED');
 if(manifest.schema==='BARK_LOCAL_COMPANION_RUNTIME_V2'){
  let prior=manifest.previousManifest;const chain=manifestOrder.slice(0,manifestOrder.indexOf(manifestName)).reverse();for(const name of chain){assert.equal(prior?.path,'phase-a/launchpad/overnight/workspace-index/'+name);assert.match(prior.commit,/^[a-f0-9]{40}$/);assert.match(prior.sha256,/^[a-f0-9]{64}$/);const frozen=execFileSync('git',['show',prior.commit+':'+prior.path],{cwd:root});assert.equal(sha(frozen),prior.sha256,'PREVIOUS_MANIFEST_GIT_CHANGED');assert.equal(sha(await read(resolve(root,prior.path))),prior.sha256,'PREVIOUS_MANIFEST_BYTES_CHANGED');prior=JSON.parse(frozen).previousManifest;}assert.equal(prior,undefined,'UNDECLARED_MANIFEST_CHAIN');
 }
 for(const row of receipt.sources){const original=execFileSync('git',['show',receipt.base+':'+row.path],{cwd:root});assert.equal(sha(original),row.sha256,'ORIGINAL_SOURCE_CHANGED '+row.path);assert.notEqual(sha(Buffer.concat([original,Buffer.from('altered')])),row.sha256);}
 const expected=receipt.sources.filter(r=>r.path.endsWith('/server.mjs')).map(r=>r.path).sort();assert.deepEqual(manifest.runtime.map(r=>r.path).sort(),expected,'EXACT_RUNTIME_SET_REQUIRED');
 for(const row of manifest.runtime){assert.match(row.sourceCommit,/^[a-f0-9]{40}$/);assert.match(row.sha256,/^[a-f0-9]{64}$/);const frozen=execFileSync('git',['show',row.sourceCommit+':'+row.path],{cwd:root});assert.equal(sha(frozen),row.sha256,'DECLARED_RUNTIME_SOURCE_CHANGED '+row.path);assert.equal(sha(await read(resolve(root,row.path))),row.sha256,'ACTIVE_RUNTIME_CHANGED '+row.path);}
 let responseSources=[];
 if(['RUNTIME-ASSEMBLY-RESPONSE.json','RUNTIME-ASSEMBLY-PS04-CHART.json','RUNTIME-ASSEMBLY-PS04-INTEGRATION.json','RUNTIME-ASSEMBLY-PS10-RUNTIME.json','RUNTIME-ASSEMBLY-PS10-RECOVERY.json','RUNTIME-ASSEMBLY-PS10-PROJECT.json','RUNTIME-ASSEMBLY-PS10-VIEWPORT.json','RUNTIME-ASSEMBLY-PS10-COMMUNITY.json','RUNTIME-ASSEMBLY-PS10-STUDIO-ENTRY.json','RUNTIME-ASSEMBLY-PS10-VIEWS-PROPOSALS.json','RUNTIME-ASSEMBLY-PS10-OHLC.json'].includes(manifestName)){
  const expectedSupporting={
   'phase-a/launchpad/overnight/interface/action-response.mjs':'N45',
   ...Object.fromEntries(['app.js','index.html','projection.mjs','wallet-action-response.mjs'].map(file=>['phase-a/launchpad/overnight/wallet-boundary-study/'+file,'N46'])),
   ...Object.fromEntries(['app.js','index.html','projection.mjs','notification-action-response.mjs'].map(file=>['phase-a/launchpad/overnight/notification-study/'+file,'N47']))
  };
  if(['RUNTIME-ASSEMBLY-PS04-INTEGRATION.json','RUNTIME-ASSEMBLY-PS10-RUNTIME.json','RUNTIME-ASSEMBLY-PS10-RECOVERY.json','RUNTIME-ASSEMBLY-PS10-PROJECT.json','RUNTIME-ASSEMBLY-PS10-VIEWPORT.json','RUNTIME-ASSEMBLY-PS10-COMMUNITY.json','RUNTIME-ASSEMBLY-PS10-STUDIO-ENTRY.json','RUNTIME-ASSEMBLY-PS10-VIEWS-PROPOSALS.json','RUNTIME-ASSEMBLY-PS10-OHLC.json'].includes(manifestName)){for(const file of ['app.js','index.html','revoke-recovery.mjs'])expectedSupporting['phase-a/launchpad/overnight/wallet-boundary-study/'+file]='PS04-P03';}
  assert.ok(Array.isArray(manifest.responseSources),'RESPONSE_SOURCES_REQUIRED');assert.deepEqual(manifest.responseSources.map(r=>r.path).sort(),Object.keys(expectedSupporting).sort(),'EXACT_RESPONSE_SOURCES_REQUIRED');
  for(const row of manifest.responseSources){assert.equal(row.sourceTask,expectedSupporting[row.path],'RESPONSE_TASK_MISMATCH');assert.equal(row.sourceCommit,manifest.dependencies[row.sourceTask],'RESPONSE_CANDIDATE_MISMATCH');assert.match(row.sourceCommit,/^[a-f0-9]{40}$/);assert.match(row.sha256,/^[a-f0-9]{64}$/);assert.equal(sha(execFileSync('git',['show',row.sourceCommit+':'+row.path],{cwd:root})),row.sha256,'RESPONSE_GIT_CHANGED '+row.path);assert.equal(sha(await read(resolve(root,row.path))),row.sha256,'ACTIVE_RESPONSE_SOURCE_CHANGED '+row.path);}
  responseSources=manifest.responseSources;
 }
 let chartSources=[];
 if(['RUNTIME-ASSEMBLY-PS04-CHART.json','RUNTIME-ASSEMBLY-PS04-INTEGRATION.json','RUNTIME-ASSEMBLY-PS10-RUNTIME.json','RUNTIME-ASSEMBLY-PS10-RECOVERY.json','RUNTIME-ASSEMBLY-PS10-PROJECT.json','RUNTIME-ASSEMBLY-PS10-VIEWPORT.json','RUNTIME-ASSEMBLY-PS10-COMMUNITY.json','RUNTIME-ASSEMBLY-PS10-STUDIO-ENTRY.json','RUNTIME-ASSEMBLY-PS10-VIEWS-PROPOSALS.json','RUNTIME-ASSEMBLY-PS10-OHLC.json'].includes(manifestName)){
  const task={'RUNTIME-ASSEMBLY-PS04-CHART.json':'PS04-P01','RUNTIME-ASSEMBLY-PS04-INTEGRATION.json':'PS04-P02','RUNTIME-ASSEMBLY-PS10-RUNTIME.json':'PS10-P01','RUNTIME-ASSEMBLY-PS10-RECOVERY.json':'PS10-P01','RUNTIME-ASSEMBLY-PS10-PROJECT.json':'PS10-I02','RUNTIME-ASSEMBLY-PS10-VIEWPORT.json':'PS10-I03','RUNTIME-ASSEMBLY-PS10-COMMUNITY.json':'PS10-I03','RUNTIME-ASSEMBLY-PS10-STUDIO-ENTRY.json':'PS10-I03','RUNTIME-ASSEMBLY-PS10-VIEWS-PROPOSALS.json':'PS10-P10','RUNTIME-ASSEMBLY-PS10-OHLC.json':'PS10-P12'}[manifestName],candidate=manifest.dependencies?.[task];assert.match(candidate??'',/^[a-f0-9]{40}$/,'EXPLICIT_CHART_CANDIDATE_REQUIRED');
  const prefix='phase-a/launchpad/overnight/chart-study/';const expectedChart=execFileSync('git',['ls-tree','-r','--name-only',candidate,'--',prefix],{cwd:root,encoding:'utf8'}).trim().split('\n').filter(path=>path.startsWith(prefix)&&!path.slice(prefix.length).includes('/')&&/\.(?:js|mjs|html|css)$/.test(path)&&!/(?:test|check|browser|metrics|repro|diagnostic)/.test(path.split('/').at(-1))).sort();
  assert.ok(expectedChart.length>=8,'CHART_RUNTIME_INVENTORY_REQUIRED');assert.ok(Array.isArray(manifest.chartSources),'CHART_SOURCES_REQUIRED');assert.deepEqual(manifest.chartSources.map(r=>r.path).sort(),expectedChart,'EXACT_CHART_SOURCES_REQUIRED');
  for(const row of manifest.chartSources){assert.equal(row.sourceTask,task);assert.equal(row.sourceCommit,candidate,'CHART_CANDIDATE_MISMATCH');assert.match(row.sha256,/^[a-f0-9]{64}$/);assert.equal(sha(execFileSync('git',['show',candidate+':'+row.path],{cwd:root})),row.sha256,'CHART_GIT_CHANGED '+row.path);assert.equal(sha(await read(resolve(root,row.path))),row.sha256,'ACTIVE_CHART_SOURCE_CHANGED '+row.path);}
  const entry=manifest.changedCandidates?.find(r=>r.path===prefix+'server.mjs');assert.equal(entry?.task,task);assert.equal(entry?.commit,candidate);chartSources=manifest.chartSources;
 }
 let contextSources=[];
 if(['RUNTIME-ASSEMBLY-PS10-RUNTIME.json','RUNTIME-ASSEMBLY-PS10-RECOVERY.json','RUNTIME-ASSEMBLY-PS10-PROJECT.json','RUNTIME-ASSEMBLY-PS10-VIEWPORT.json','RUNTIME-ASSEMBLY-PS10-COMMUNITY.json','RUNTIME-ASSEMBLY-PS10-STUDIO-ENTRY.json','RUNTIME-ASSEMBLY-PS10-VIEWS-PROPOSALS.json','RUNTIME-ASSEMBLY-PS10-OHLC.json'].includes(manifestName)){
  const expectedContext={
   ...Object.fromEntries(['index.mjs','facts.mjs'].map(file=>['phase-a/launchpad/overnight/context-contract/'+file,'PS10-P02'])),
   ...Object.fromEntries(['app.js','server.mjs','study-navigation.mjs','context-links.mjs','context-style.css'].map(file=>['phase-a/launchpad/overnight/interface/'+file,'PS10-P03'])),
   ...Object.fromEntries(['app.js','index.html','server.mjs','context-card.mjs','context-route.mjs','context-style.css'].map(file=>['phase-a/launchpad/overnight/order-study/'+file,'PS10-P03']))
  };
  if(['RUNTIME-ASSEMBLY-PS10-COMMUNITY.json','RUNTIME-ASSEMBLY-PS10-STUDIO-ENTRY.json','RUNTIME-ASSEMBLY-PS10-VIEWS-PROPOSALS.json','RUNTIME-ASSEMBLY-PS10-OHLC.json'].includes(manifestName)){
   for(const file of ['app.js','server.mjs','study-navigation.mjs','context-links.mjs','context-style.css'])expectedContext['phase-a/launchpad/overnight/interface/'+file]='PS10-P08';
   for(const file of ['app.js','index.html','server.mjs','style.css','model.mjs','context.mjs','context-gate.mjs','context-style.css'])expectedContext['phase-a/launchpad/overnight/community-study/'+file]='PS10-P08';
  }
  if(['RUNTIME-ASSEMBLY-PS10-STUDIO-ENTRY.json','RUNTIME-ASSEMBLY-PS10-VIEWS-PROPOSALS.json','RUNTIME-ASSEMBLY-PS10-OHLC.json'].includes(manifestName)){
   for(const file of ['app.js','server.mjs','study-navigation.mjs','context-links.mjs','context-style.css','creation-entry.mjs','creation-entry.css'])expectedContext['phase-a/launchpad/overnight/interface/'+file]='PS10-P09';
  }
  assert.ok(Array.isArray(manifest.contextSources),'CONTEXT_SOURCES_REQUIRED');assert.deepEqual(manifest.contextSources.map(row=>row.path).sort(),Object.keys(expectedContext).sort(),'EXACT_CONTEXT_SOURCES_REQUIRED');
  for(const row of manifest.contextSources){assert.equal(row.sourceTask,expectedContext[row.path],'CONTEXT_TASK_MISMATCH');assert.equal(row.sourceCommit,manifest.dependencies[row.sourceTask],'CONTEXT_CANDIDATE_MISMATCH');assert.match(row.sourceCommit,/^[a-f0-9]{40}$/);assert.match(row.sha256,/^[a-f0-9]{64}$/);assert.equal(sha(execFileSync('git',['show',row.sourceCommit+':'+row.path],{cwd:root})),row.sha256,'CONTEXT_GIT_CHANGED '+row.path);assert.equal(sha(await read(resolve(root,row.path))),row.sha256,'ACTIVE_CONTEXT_SOURCE_CHANGED '+row.path);}
  contextSources=manifest.contextSources;
 }
 let companionSources=[];
 if(['RUNTIME-ASSEMBLY-PS10-VIEWS-PROPOSALS.json','RUNTIME-ASSEMBLY-PS10-OHLC.json'].includes(manifestName)){
  const expectedCompanions=[...['app.js','index.html','style.css','model.mjs','server.mjs','proposal-form.mjs','TRACEABILITY.json'].map(file=>'phase-a/launchpad/overnight/beneficiary-study/'+file),'phase-a/launchpad/entitlement/RESULTS.json'],candidate=manifest.dependencies?.['PS10-P11'];assert.match(candidate??'',/^[a-f0-9]{40}$/,'EXPLICIT_COMPANION_CANDIDATE_REQUIRED');
  assert.ok(Array.isArray(manifest.companionSources),'COMPANION_SOURCES_REQUIRED');assert.deepEqual(manifest.companionSources.map(row=>row.path).sort(),expectedCompanions.sort(),'EXACT_COMPANION_SOURCES_REQUIRED');
  for(const row of manifest.companionSources){assert.equal(row.sourceTask,'PS10-P11','COMPANION_TASK_MISMATCH');assert.equal(row.sourceCommit,candidate,'COMPANION_CANDIDATE_MISMATCH');assert.match(row.sha256,/^[a-f0-9]{64}$/);assert.equal(sha(execFileSync('git',['show',candidate+':'+row.path],{cwd:root})),row.sha256,'COMPANION_GIT_CHANGED '+row.path);assert.equal(sha(await read(resolve(root,row.path))),row.sha256,'ACTIVE_COMPANION_SOURCE_CHANGED '+row.path);}
  companionSources=manifest.companionSources;
 }
 let changedCandidates;
 if(manifest.schema==='BARK_LOCAL_COMPANION_RUNTIME_V1'){
  const changed=manifest.runtime.filter(r=>r.sourceCommit!==receipt.base);assert.equal(changed.length,1);assert.equal(changed[0].path,manifest.changedCandidate.path);assert.equal(changed[0].sourceCommit,manifest.changedCandidate.commit);changedCandidates=[manifest.changedCandidate];
 }else{
  assert.ok(Array.isArray(manifest.changedCandidates),'CHANGED_CANDIDATES_REQUIRED');
  const originals=new Map(receipt.sources.map(r=>[r.path,r.sha256])),changed=manifest.runtime.filter(r=>r.sha256!==originals.get(r.path)),declared=manifest.changedCandidates;
  assert.deepEqual(declared.map(r=>r.path).sort(),changed.map(r=>r.path).sort(),'EXACT_CHANGED_CANDIDATES_REQUIRED');assert.equal(new Set(declared.map(r=>r.path)).size,declared.length,'DUPLICATE_CHANGED_CANDIDATE');
  for(const row of declared){assert.match(row.task,/^(?:N[0-9]+|PS(?:04|10)-(?:P|I)[0-9]+)$/);const runtime=changed.find(r=>r.path===row.path);assert.equal(runtime.sourceCommit,row.commit,'CHANGED_CANDIDATE_COMMIT_MISMATCH');assert.equal(runtime.sha256,row.sha256,'CHANGED_CANDIDATE_HASH_MISMATCH');}
  changedCandidates=declared;
 }
 return {status:'SOURCE_INTEGRITY_VERIFIED_NOT_ACCEPTANCE',manifest:manifestName,originalSources:receipt.sources.length,runtimeFiles:manifest.runtime.length,chartSources,responseSources,contextSources,companionSources,changedCandidates,changedCandidate:manifest.changedCandidate??null,independentAcceptance:manifest.independentAcceptance};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(JSON.stringify(await verifyAssembly(),null,2));
