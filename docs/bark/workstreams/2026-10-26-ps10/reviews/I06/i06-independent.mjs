/** Selected composition controls only. In-memory manifests, two disposable file mutations, no component campaign. */
import assert from 'node:assert/strict';import {readFile,writeFile,mkdir} from 'node:fs/promises';import {resolve,join} from 'node:path';import {pathToFileURL} from 'node:url';import {spawnSync} from 'node:child_process';
const root=resolve(process.argv[2]),out=resolve(process.argv[3]),candidate='6c5a96a1ba0bbfd8ecfe0b7720a052ee8f480a66',bundle=process.argv[4],{verifyAssembly}=await import(pathToFileURL(join(root,'phase-a/launchpad/overnight/workspace-index/source-check.mjs'))),target=join(root,'phase-a/launchpad/overnight/workspace-index/RUNTIME-ASSEMBLY-PS10-VIEWS-PROPOSALS.json'),original=JSON.parse(await readFile(target)),checks=[];
await mkdir(out,{recursive:true});
for(const [name,mutate]of[
 ['companion task cross-wire',m=>m.companionSources[0].sourceTask='PS10-P10'],
 ['foreign source path alias',m=>m.companionSources[0].path='phase-a/launchpad/overnight/chart-study/app.js'],
 ['coordinated companion candidate alias',m=>{m.dependencies['PS10-P11']=original.dependencies['PS10-P10'];for(const r of m.companionSources)r.sourceCommit=m.dependencies['PS10-P11'];}],
 ['coordinated held714 chart substitution',m=>{const c='714e1e0426f4db1c1e43c198b924a14b61977bfa';m.dependencies['PS10-P10']=c;for(const r of m.chartSources)r.sourceCommit=c;for(const r of m.changedCandidates)if(r.task==='PS10-P10')r.commit=c;for(const r of m.runtime)if(r.sourceTask==='PS10-P10')r.sourceCommit=c;}]
]){
 const changed=structuredClone(original);mutate(changed);await assert.rejects(verifyAssembly({read:async path=>path===target?Buffer.from(JSON.stringify(changed)):readFile(path)}));checks.push({name,status:'REJECTED'});
}
for(const [rel,error]of[
 ['phase-a/launchpad/overnight/chart-study/workspace-v2.js',/ACTIVE_CHART_SOURCE_CHANGED/],
 ['phase-a/launchpad/overnight/beneficiary-study/proposal-form.mjs',/ACTIVE_COMPANION_SOURCE_CHANGED/]
]){const path=join(root,rel),prior=await readFile(path);try{await writeFile(path,Buffer.concat([prior,Buffer.from('\n// independent corruption\n')]));await assert.rejects(verifyAssembly(),error);checks.push({name:'actual current source corruption '+rel,status:'REJECTED'});}finally{await writeFile(path,prior);}}
const good=await verifyAssembly();assert.equal(good.runtimeFiles,12);assert.equal(good.chartSources.length,32);assert.equal(good.companionSources.length,8);
const wrapper=join(root,'phase-a/launchpad/overnight/workspace-index/verify-integrated.mjs'),wrongOut=join(out,'wrong-commit');
const run=spawnSync(process.execPath,[wrapper,'--commit','c1c226cb6039bab45cba4637b506745a76576826','--boundary','views-proposals','--output',wrongOut,'--chart-bundle',bundle],{cwd:root,encoding:'utf8'});await writeFile(join(out,'wrong-commit-stdout.txt'),run.stdout??'');await writeFile(join(out,'wrong-commit-stderr.txt'),run.stderr??'');assert.notEqual(run.status,0);const wrong=JSON.parse(await readFile(join(wrongOut,'CHECKS.json')));assert.equal(wrong.status,'FAIL');assert.equal(wrong.stages.length,0);assert.match(wrong.error,/CHECKED_CODE_DIFFERS_FROM_INTEGRATED_COMMIT/);checks.push({name:'wrong frozen code rejects before any stage',status:'REJECTED',exit:run.status});
const occupied=join(out,'occupied-output');await mkdir(occupied);await writeFile(join(occupied,'KEEP.txt'),'ORIGINAL OWNED SENTINEL\n');const full=spawnSync(process.execPath,[wrapper,'--commit',candidate,'--boundary','views-proposals','--output',occupied,'--chart-bundle',bundle],{cwd:root,encoding:'utf8'});await writeFile(join(out,'occupied-output-stderr.txt'),full.stderr??'');assert.notEqual(full.status,0);assert.match(full.stderr,/EMPTY_NEW_EVIDENCE_DIRECTORY_REQUIRED/);assert.equal(await readFile(join(occupied,'KEEP.txt'),'utf8'),'ORIGINAL OWNED SENTINEL\n');checks.push({name:'occupied evidence output cannot be replaced',status:'REJECTED',exit:full.status});
console.log(JSON.stringify({status:'PASS_SELECTED_COMPOSITION_CONTROLS_ONLY',candidate,controls:checks,actualFileCorruptions:2,currentSourceRestored:true,wrongCodeStages:wrong.stages.length,componentCampaignOrFinancialModelRerun:false},null,2));
