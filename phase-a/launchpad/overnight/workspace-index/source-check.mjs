/** Integration evidence checker, not production acceptance or a runtime permission gate. */
import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {execFileSync} from 'node:child_process';import {createHash} from 'node:crypto';import {fileURLToPath,pathToFileURL} from 'node:url';import {dirname,resolve} from 'node:path';
const here=dirname(fileURLToPath(import.meta.url)),root=resolve(here,'../../../..'),sha=b=>createHash('sha256').update(b).digest('hex');
export async function verifyAssembly({read=readFile}={}){
 const originalBytes=await read(resolve(here,'REUSE-RECORD.json')),receipt=JSON.parse(originalBytes),manifest=JSON.parse(await read(resolve(here,'RUNTIME-ASSEMBLY-N27.json')));
 assert.equal(manifest.schema,'BARK_LOCAL_COMPANION_RUNTIME_V1');assert.equal(sha(execFileSync('git',['show',manifest.originalReceiptCommit+':phase-a/launchpad/overnight/workspace-index/REUSE-RECORD.json'],{cwd:root})),sha(originalBytes),'ORIGINAL_RECEIPT_BYTES_CHANGED');assert.equal(manifest.originalReuseSha256,sha(originalBytes),'ORIGINAL_REUSE_CHAIN_CHANGED');
 for(const row of receipt.sources){const original=execFileSync('git',['show',receipt.base+':'+row.path],{cwd:root});assert.equal(sha(original),row.sha256,'ORIGINAL_SOURCE_CHANGED '+row.path);assert.notEqual(sha(Buffer.concat([original,Buffer.from('altered')])),row.sha256);}
 const expected=receipt.sources.filter(r=>r.path.endsWith('/server.mjs')).map(r=>r.path).sort();assert.deepEqual(manifest.runtime.map(r=>r.path).sort(),expected,'EXACT_RUNTIME_SET_REQUIRED');
 for(const row of manifest.runtime){assert.match(row.sourceCommit,/^[a-f0-9]{40}$/);assert.match(row.sha256,/^[a-f0-9]{64}$/);const frozen=execFileSync('git',['show',row.sourceCommit+':'+row.path],{cwd:root});assert.equal(sha(frozen),row.sha256,'DECLARED_RUNTIME_SOURCE_CHANGED '+row.path);assert.equal(sha(await read(resolve(root,row.path))),row.sha256,'ACTIVE_RUNTIME_CHANGED '+row.path);}
 const changed=manifest.runtime.filter(r=>r.sourceCommit!==receipt.base);assert.equal(changed.length,1);assert.equal(changed[0].path,manifest.changedCandidate.path);assert.equal(changed[0].sourceCommit,manifest.changedCandidate.commit);
 return {status:'SOURCE_INTEGRITY_VERIFIED_NOT_ACCEPTANCE',manifest:'RUNTIME-ASSEMBLY-N27.json',originalSources:receipt.sources.length,runtimeFiles:manifest.runtime.length,changedCandidate:manifest.changedCandidate,independentAcceptance:manifest.independentAcceptance};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(JSON.stringify(await verifyAssembly(),null,2));
