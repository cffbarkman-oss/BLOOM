import test from 'node:test';import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';import {fileURLToPath} from 'node:url';
import {resolve,dirname} from 'node:path';
import {gitReader,verifyHistorical,verifyCurrentLpTools} from './provenance.mjs';
const here=dirname(fileURLToPath(import.meta.url)),root=resolve(here,'../../..');
const toolPath='phase-a/evaluation/coordinator/reuse/TOOL-CAPSULES.json';
const load=async()=>({policy:JSON.parse(await readFile(resolve(here,'PROVENANCE.json'),'utf8')),bytes:await readFile(resolve(here,'SOURCE-CAPSULE.json'))});
test('all original19 byte hashes verify at explicit immutable integrated/base Git commits',async()=>{const {policy,bytes}=await load();const result=await verifyHistorical(bytes,policy,gitReader(root));assert.equal(result.captured.size,19);assert.equal(JSON.parse(result.captured.get(toolPath)).task_bindings,undefined);});
test('forged source bytes, altered original manifest and invalid source revision reject',async()=>{const {policy,bytes}=await load();const read=gitReader(root);await assert.rejects(()=>verifyHistorical(bytes,policy,async(rev,path)=>path===toolPath?Buffer.from('{}'):read(rev,path)),/historical source changed/);await assert.rejects(()=>verifyHistorical(Buffer.from('{}'),policy,read),/original source manifest changed/);await assert.rejects(()=>read('HEAD',toolPath),/immutable/);await assert.rejects(()=>read(policy.defaultSourceRevision,'../forbidden'),/relative/);});
test('current LP entry must stay unchanged and have exact task/profile binding; unrelated metadata can evolve',async()=>{const {policy,bytes}=await load();const {captured}=await verifyHistorical(bytes,policy,gitReader(root));const original=captured.get(toolPath),current=JSON.parse(original);current.task_bindings={'LP-A01':['LP-A01']};current.profile_bindings={financial_policy_fixtures:['A02','LP-A01']};current.unrelated_metadata={allowed:'new coordinator evidence'};assert.equal(verifyCurrentLpTools(original,Buffer.from(JSON.stringify(current))).entryUnchanged,true);
 for(const mutate of [c=>{c.tasks['LP-A01'].tools.push({name:'NEW_UNREVIEWED_TOOL'});},c=>{delete c.task_bindings['LP-A01'];},c=>{c.task_bindings['LP-A01']=['LP-A01','coordinator'];},c=>{c.profile_bindings.financial_policy_fixtures=['A02'];},c=>{c.tasks['LP-A01'].permissions_expanded=true;}]){const changed=structuredClone(current);mutate(changed);assert.throws(()=>verifyCurrentLpTools(original,Buffer.from(JSON.stringify(changed))));}
 assert.throws(()=>verifyCurrentLpTools(original,original),/must bind/);
});
