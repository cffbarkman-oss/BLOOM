/** Test/receipt verifier only. No change to served application or old source receipts. */
import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {execFileSync} from 'node:child_process';import {createHash} from 'node:crypto';import {resolve,dirname} from 'node:path';import {fileURLToPath} from 'node:url';
const here=dirname(fileURLToPath(import.meta.url)),root=resolve(here,'../../../../..'),sha=b=>createHash('sha256').update(b).digest('hex');
export async function verifyDraftAdmissionRuntime({read=readFile}={}){
 const compatibility=JSON.parse(await read(resolve(here,'IMPORT-COMPATIBILITY.json'))),bytes=await read(resolve(root,compatibility.integrationPath));assert.equal(sha(bytes),compatibility.integrationSha256,'ADMISSION_INTEGRATION_CHANGED');assert.equal(sha(execFileSync('git',['show',compatibility.admissionCandidate+':'+compatibility.integrationPath],{cwd:root})),sha(bytes),'FROZEN_ADMISSION_INTEGRATION_CHANGED');
 const receipt=JSON.parse(bytes),sourcePath=resolve(here,'SOURCE-RECORD.json'),sourceBytes=await read(sourcePath);assert.equal(sha(sourceBytes),receipt.sourceRecordSha256,'ADMISSION_SOURCE_CHAIN_CHANGED');const source=JSON.parse(sourceBytes);
 for(const row of source.sources)assert.equal(sha(execFileSync('git',['show',source.base+':'+row.path],{cwd:root})),row.sha256,'ORIGINAL_ADMISSION_SOURCE_CHANGED');
 const expected=['draft-admission.mjs','server.mjs','draft-ui.js'].map(name=>'phase-a/launchpad/overnight/creator-studio/'+name).sort();assert.deepEqual(receipt.currentRuntime.map(row=>row.path).sort(),expected,'EXACT_ADMISSION_RUNTIME_SET_REQUIRED');
 for(const row of [...receipt.unchangedLegacyRuntime,...receipt.currentRuntime]){assert.equal(sha(await read(resolve(root,row.path))),row.sha256,'ACTIVE_ADMISSION_RUNTIME_CHANGED '+row.path);assert.equal(sha(execFileSync('git',['show',compatibility.admissionCandidate+':'+row.path],{cwd:root})),row.sha256,'FROZEN_ADMISSION_RUNTIME_CHANGED '+row.path);}
 assert.equal(sha(await read(resolve(root,compatibility.originalImportReceiptPath))),compatibility.originalImportReceiptSha256,'ORIGINAL_N28_RECEIPT_CHANGED');return receipt;
}
