/** Independent actual-file verification controls. Mutate only an owned disposable exact checkout. */
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,readdir} from 'node:fs/promises';
import {execFileSync,spawnSync} from 'node:child_process';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
const [rootArg,outArg]=process.argv.slice(2),root=resolve(rootArg),out=resolve(outArg),candidate='f124407bd1107c58ee6906f845696759caa0aa5b';
assert.equal(execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),candidate);
assert.equal(execFileSync('git',['status','--porcelain'],{cwd:root,encoding:'utf8'}),'');
await mkdir(out,{recursive:true});assert.deepEqual(await readdir(out),[]);
const prefix='phase-a/launchpad/overnight/creator-studio/roadmap-feedback-integration/',manifestPath=prefix+'SOURCE-MANIFEST.json',adapterPath=prefix+'TEST-ADAPTERS.json',helperPath=prefix+'history-read.mjs',testPath=prefix+'history-read.test.mjs',sha=b=>createHash('sha256').update(b).digest('hex');
const manifest=JSON.parse(await readFile(join(root,manifestPath))),adapters=JSON.parse(await readFile(join(root,adapterPath)));
const result={candidate,startedUtc:new Date().toISOString(),actualFileControls:[],injectedGitControls:[],positive:[],scope:'Source/test compatibility only; no browser, model or provider trial'};
const probe=`const {createRoadmapHistoryReader}=await import(${JSON.stringify(pathToFileURL(join(root,helperPath)).href)});await createRoadmapHistoryReader();`;
function run(code=probe,args){return spawnSync(process.execPath,args??['--input-type=module','--eval',code],{cwd:root,encoding:'utf8',env:process.env,maxBuffer:4*1024*1024});}
async function rejectFile(path,kind){const absolute=join(root,path),before=await readFile(absolute);try{await writeFile(absolute,Buffer.concat([before,Buffer.from('\n ')]));const r=kind==='helper'?run(null,['--test','--test-name-pattern','new helper source',testPath]):run();assert.notEqual(r.status,0,'ACTUAL_FILE_TAMPER_MUST_REJECT '+path);result.actualFileControls.push({path,kind,rejected:true,exitCode:r.status,originalSha256:sha(before),diagnosticSha256:sha(r.stderr+r.stdout)});}finally{await writeFile(absolute,before);assert.equal(sha(await readFile(absolute)),sha(before));}}
try{
 assert.equal(run().status,0,'UNMODIFIED_POSITIVE_CONTROL');
 for(const [kind,rows]of [['active-runtime',manifest.activeRuntime],['dependency',manifest.unchangedDependencies],['predecessor-receipt',manifest.historicalReceipts],['current-adapter',adapters.adapters]])for(const row of rows)await rejectFile(row.path,kind);
 await rejectFile(manifestPath,'source-manifest');await rejectFile(adapterPath,'adapter-manifest');await rejectFile(helperPath,'helper');
 const {createRoadmapHistoryReader}=await import(pathToFileURL(join(root,helperPath)).href);
 const blob=(commit,path)=>execFileSync('git',['show',commit+':'+path],{cwd:root});
 for(const [kind,commit]of [['source',manifest.sourceCandidate],['applied',manifest.appliedSource],['base',manifest.base]])for(const row of manifest.activeRuntime){let exposed=false;await assert.rejects((async()=>{await createRoadmapHistoryReader({gitRead:(c,p)=>c===commit&&p===row.path?Buffer.concat([blob(c,p),Buffer.from('ALTERED')]):blob(c,p)});exposed=true;})());assert.equal(exposed,false);result.injectedGitControls.push({kind,commit,path:row.path,rejectedBeforeReader:true});}
 const h=await createRoadmapHistoryReader();for(const row of manifest.activeRuntime){const path=join(root,row.path),old=blob(manifest.base,row.path),first=await h.read(path);assert.deepEqual(first,old);first[0]^=255;assert.deepEqual(await h.read(path),old);assert.equal(await h.read(path,{encoding:'utf8'}),old.toString('utf8'));result.positive.push({path,detachedPredecessorBuffer:true,utf8Options:true});}
 const {verifyDraftAdmissionRuntime}=await import(pathToFileURL(join(root,'phase-a/launchpad/overnight/creator-studio/draft-admission-2026-10-26/runtime-check.mjs')).href),inventory=await verifyDraftAdmissionRuntime();
 for(const row of inventory.currentRuntime)assert.equal(sha(await readFile(join(root,row.path))),row.sha256,'ACTUAL_RETURNED_RUNTIME '+row.path);
 for(const row of manifest.activeRuntime)assert.equal(inventory.currentRuntime.find(x=>x.path===row.path)?.sha256,row.sha256);
 result.positive.push({actualReturnedInventoryRows:inventory.currentRuntime.length,actualCandidate03Included:true});
 assert.equal(run().status,0,'RESTORED_READER_PASS');assert.equal(execFileSync('git',['status','--porcelain'],{cwd:root,encoding:'utf8'}),'');result.status='PASS';
}catch(error){result.status='FAIL';result.error={message:error.message,stack:error.stack};process.exitCode=1;
}finally{result.finishedUtc=new Date().toISOString();await writeFile(join(out,'RESULTS.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result,null,2));}
