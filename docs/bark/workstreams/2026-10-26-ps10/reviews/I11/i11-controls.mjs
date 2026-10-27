/** Independent I11 source-composition controls, only in an owned disposable exact checkout. */
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,readdir} from 'node:fs/promises';
import {spawnSync,execFileSync} from 'node:child_process';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
const [rootArg,outArg,bundle]=process.argv.slice(2),root=resolve(rootArg),out=resolve(outArg),candidate='a0bb766c805b749a0009de01af3f5c4343710616',prefix='phase-a/launchpad/overnight/workspace-index/',manifestPath=prefix+'RUNTIME-ASSEMBLY-PS10-PENDING-SUPPORT.json',sha=x=>createHash('sha256').update(x).digest('hex');
assert.equal(execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),candidate);assert.equal(execFileSync('git',['status','--porcelain'],{cwd:root,encoding:'utf8'}),'');await mkdir(out,{recursive:true});assert.deepEqual(await readdir(out),[]);
const probe=`const {verifyAssembly}=await import(${JSON.stringify(pathToFileURL(join(root,prefix+'source-check.mjs')).href)});await verifyAssembly();`,result={candidate,startedUtc:new Date().toISOString(),controls:[]};
const run=args=>spawnSync(process.execPath,args??['--input-type=module','--eval',probe],{cwd:root,encoding:'utf8',env:process.env,maxBuffer:8*1024*1024});
async function mutate(name,path,change,expected,args){const absolute=join(root,path),before=await readFile(absolute);try{await writeFile(absolute,change(before));const r=run(args);assert.notEqual(r.status,0,name);assert.match(r.stderr+r.stdout,expected,name);assert.doesNotMatch(r.stderr+r.stdout,/EXECUTED_UNVERIFIED_HELPER/,name);result.controls.push({name,path,rejected:true,exitCode:r.status,diagnosticSha256:sha(r.stderr+r.stdout)});}finally{await writeFile(absolute,before);assert.equal(sha(await readFile(absolute)),sha(before));}}
function wrapperArgs(commit,folder){return [prefix+'verify-integrated.mjs','--commit',commit,'--boundary','pending-support','--output',join(out,folder),'--chart-bundle',resolve(bundle)];}
try{
 assert.equal(run().status,0);
 const modify=fn=>bytes=>{const m=JSON.parse(bytes);fn(m);return Buffer.from(JSON.stringify(m));};
 await mutate('missing-studio-verification-path',manifestPath,modify(m=>m.studioVerificationSources.pop()),/EXACT_STUDIO_SOURCE_SET_REQUIRED/);
 await mutate('duplicated-active-studio-path',manifestPath,modify(m=>m.studioSources.push(m.studioSources[0])),/EXACT_STUDIO_SOURCE_SET_REQUIRED/);
 await mutate('mismatched-studio-source-task',manifestPath,modify(m=>m.studioSources[0].sourceTask='unassigned'),/AssertionError/);
 await mutate('mismatched-studio-candidate-binding',manifestPath,modify(m=>m.studioSources[0].sourceCommit=m.dependencies['CP-C02-H01']),/AssertionError/);
 await mutate('actual-previous-I10-manifest',prefix+'RUNTIME-ASSEMBLY-PS10-NOTIFICATION-EXPORT.json',x=>Buffer.concat([x,Buffer.from('\n ')]),/PREVIOUS_MANIFEST_BYTES_CHANGED/);
 await mutate('actual-old-candidate02-studio', 'phase-a/launchpad/overnight/creator-studio/app.js',()=>execFileSync('git',['show','c54ab4d66fcc5f412469b8d9c4701e1d7cdc22b0:phase-a/launchpad/overnight/creator-studio/app.js'],{cwd:root}),/ACTIVE_STUDIO_SOURCE_CHANGED/);
 await mutate('helper-refused-before-execution','phase-a/launchpad/overnight/creator-studio/roadmap-feedback-integration/history-read.mjs',x=>Buffer.concat([x,Buffer.from('\nthrow Error("EXECUTED_UNVERIFIED_HELPER");\n')]),/ACTIVE_STUDIO_SOURCE_CHANGED/);
 await mutate('actual-adapter-body','phase-a/launchpad/overnight/creator-studio/draft-admission-2026-10-26/runtime-check.mjs',x=>Buffer.concat([x,Buffer.from('\n ')]),/ACTIVE_STUDIO_SOURCE_CHANGED/);
 await mutate('new-driver-exact-code-before-stages',prefix+'pending-creator-support-integration-browser-check.mjs',x=>Buffer.concat([x,Buffer.from('\n ')]),/CHECKED_CODE_DIFFERS_FROM_INTEGRATED_COMMIT/,wrapperArgs(candidate,'driver-negative'));
 const rejected=JSON.parse(await readFile(join(out,'driver-negative/CHECKS.json')));assert.equal(rejected.stages.length,0);
 const wrong=run(wrapperArgs('8d458034de394e73b621808bea2dcc31a3b00c5f','wrong-code'));assert.notEqual(wrong.status,0);const wrongChecks=JSON.parse(await readFile(join(out,'wrong-code/CHECKS.json')));assert.equal(wrongChecks.stages.length,0);result.controls.push({name:'wrong-integrated-code-before-stages',rejected:true,stages:0,exitCode:wrong.status});
 assert.equal(run().status,0);assert.equal(execFileSync('git',['status','--porcelain'],{cwd:root,encoding:'utf8'}),'');result.restoredPositive=true;result.status='PASS';
}catch(error){result.status='FAIL';result.error={message:error.message,stack:error.stack};process.exitCode=1;
}finally{result.finishedUtc=new Date().toISOString();await writeFile(join(out,'RESULTS.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result,null,2));}
