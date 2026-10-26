/** N38 successor inventory. Historical receipts are verified at their frozen Git candidates. */
import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {resolve,dirname} from 'node:path';import {fileURLToPath,pathToFileURL} from 'node:url';import {execFileSync} from 'node:child_process';import {createHash} from 'node:crypto';import {newAppState} from './model.mjs';import {digest} from '../../local/primitives.mjs';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../../..'),sha=b=>createHash('sha256').update(b).digest('hex');
export async function verify(receipt,readCurrent=p=>readFile(resolve(root,p))){
 for(const source of receipt.sources){const bytes=execFileSync('git',['show',source.revision+':'+source.path],{cwd:root});assert.equal(sha(bytes),source.sha256,'Pinned source '+source.path);assert.equal(execFileSync('git',['rev-parse',source.revision+':'+source.path],{cwd:root,encoding:'utf8'}).trim(),source.git_blob);}
 for(const historical of receipt.historicalReceipts){assert.equal(sha(execFileSync('git',['show',receipt.base+':'+historical.path],{cwd:root})),historical.sha256,'Frozen base receipt');assert.equal(sha(await readCurrent(historical.path)),historical.sha256,'Historical receipt changed');}
 for(const file of [...receipt.files,...receipt.preserved])assert.equal(sha(await readCurrent(file.path)),file.sha256,'Current inventory '+file.path);
 assert.equal(digest(newAppState()),receipt.initial_state_digest);return {status:'PASS',scope:'N38_EXPLICIT_SUCCESSOR_INVENTORY',files:receipt.files.length,preserved:receipt.preserved.length,sources:receipt.sources.length,historicalReceipts:receipt.historicalReceipts.length,initialStateUnchanged:true};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){console.log(JSON.stringify(await verify(JSON.parse(await readFile(resolve(root,'phase-a/launchpad/overnight/interface/WATCHLIST-EVIDENCE.json'),'utf8'))),null,2));}
