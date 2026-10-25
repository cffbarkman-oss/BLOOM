/** Read-only reproducibility/source evidence check; no dependency installation or network. */
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {resolve,dirname} from 'node:path';
import {runDemo} from './demo.mjs';
import {assertState} from './lifecycle.mjs';
import {assertMockBoundary} from './boundary.mjs';
const here=dirname(fileURLToPath(import.meta.url)),root=resolve(here,'../../..');
const capsule=JSON.parse(await readFile(resolve(here,'SOURCE-CAPSULE.json'),'utf8'));
for(const source of capsule.sources){const bytes=await readFile(resolve(root,source.path));assert.equal(createHash('sha256').update(bytes).digest('hex'),source.sha256,source.path);}
const evidence=JSON.parse(await readFile(resolve(here,'DEMO.json'),'utf8'));
assert.deepEqual(evidence,{label:'LOCAL MOCK EVIDENCE',runs:[runDemo('curve',6),runDemo('direct',8)]});
for(const run of evidence.runs){assertState(run.state);assertMockBoundary(run.plan.boundary);assert.equal(run.state.snapshot.closed,true);for(const r of run.state.snapshot.receipts){assert.equal(r.broadcastable,false);assert.deepEqual(r.actualTransactionIds,[]);}}
const history=JSON.parse(await readFile(resolve(root,'phase-a/launchpad/history/CAPSULE.json'),'utf8'));
assert.deepEqual(capsule.acceptance.map(c=>c.id),history.localContract.acceptanceCases.map(c=>c.id));
assert.equal(capsule.productionQualification,'UNQUALIFIED');
console.log(JSON.stringify({sourceHashes:capsule.sources.length,deterministicDemos:evidence.runs.length,historyCases:capsule.acceptance.length,productionQualification:'UNQUALIFIED',independentReview:'PENDING'}));
