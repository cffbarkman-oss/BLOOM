/** Historical input bytes and current LP-only authorization are separate checks. */
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
const exec=promisify(execFile);
export const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
export function gitReader(root){return async(revision,path)=>{
 assert.match(revision,/^[a-f0-9]{40}$/,'full immutable source commit required');
 assert.ok(typeof path==='string'&&/^[a-zA-Z0-9_./-]+$/.test(path)&&!path.startsWith('/')&&!path.split('/').includes('..'),'repository-relative source path required');
 const {stdout}=await exec('git',['-C',root,'cat-file','blob',`${revision}:${path}`],{encoding:'buffer',timeout:10000,maxBuffer:5*1024*1024});return stdout;
};}
export async function verifyHistorical(manifestBytes,policy,read){
 assert.equal(sha256(manifestBytes),policy.originalManifestSha256,'original source manifest changed');
 const manifest=JSON.parse(manifestBytes);assert.equal(manifest.sources.length,19);
 const captured=new Map();
 for(const source of manifest.sources){assert.ok(!captured.has(source.path),'duplicate captured source');const revision=policy.sourceRevisionOverrides[source.path]??policy.defaultSourceRevision;const bytes=await read(revision,source.path);assert.equal(sha256(bytes),source.sha256,`historical source changed: ${source.path}`);captured.set(source.path,bytes);}
 return {manifest,captured};
}
export function verifyCurrentLpTools(capturedBytes,currentBytes){
 const captured=JSON.parse(capturedBytes),current=JSON.parse(currentBytes);
 assert.equal(current.schema,captured.schema,'tool capsule schema changed');assert.equal(current.skill,captured.skill,'tool capsule source skill changed');
 assert.deepEqual(current.tasks?.['LP-A01'],captured.tasks['LP-A01'],'current LP-A01 tool entry changed');
 assert.deepEqual(current.task_bindings?.['LP-A01'],['LP-A01'],'LP-A01 must bind only to its reviewed capsule');
 assert.ok(Array.isArray(current.profile_bindings?.financial_policy_fixtures)&&current.profile_bindings.financial_policy_fixtures.includes('LP-A01'),'financial policy fixture profile must include LP-A01');
 return {task:'LP-A01',entryUnchanged:true,requiredBindingsPresent:true,currentFileSha256:sha256(currentBytes)};
}
