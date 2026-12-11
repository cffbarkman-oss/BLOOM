/** Read-only checks: original Git inputs, current LP tools, current code and deterministic evidence. */
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve,dirname} from 'node:path';
import {runDemo} from './demo.mjs';
import {assertState} from './lifecycle.mjs';
import {assertMockBoundary} from './boundary.mjs';
import {gitReader,verifyHistorical,verifyCurrentLpTools,sha256} from './provenance.mjs';
const here=dirname(fileURLToPath(import.meta.url)),root=resolve(here,'../../..');
const args=process.argv.slice(2);assert.ok(!args.length||args.length===2&&args[0]==='--current-tools','Usage: verify.mjs [--current-tools path]');
const policy=JSON.parse(await readFile(resolve(here,'PROVENANCE.json'),'utf8'));
const {manifest,captured}=await verifyHistorical(await readFile(resolve(here,'SOURCE-CAPSULE.json')),policy,gitReader(root));
for(const source of policy.activeSources)assert.equal(sha256(await readFile(resolve(root,source.path))),source.sha256,`active source changed: ${source.path}`);
const toolPath='phase-a/evaluation/coordinator/reuse/TOOL-CAPSULES.json';
const tools=verifyCurrentLpTools(captured.get(toolPath),await readFile(args.length?resolve(args[1]):resolve(root,toolPath)));
const evidence=JSON.parse(await readFile(resolve(here,'DEMO.json'),'utf8'));
assert.deepEqual(evidence,{label:'LOCAL MOCK EVIDENCE',runs:[runDemo('curve',6),runDemo('direct',8)]});
for(const run of evidence.runs){assertState(run.state);assertMockBoundary(run.plan.boundary);assert.equal(run.state.snapshot.closed,true);for(const r of run.state.snapshot.receipts){assert.equal(r.broadcastable,false);assert.deepEqual(r.actualTransactionIds,[]);}}
const history=JSON.parse(captured.get('phase-a/launchpad/history/CAPSULE.json'));
assert.deepEqual(manifest.acceptance.map(c=>c.id),history.localContract.acceptanceCases.map(c=>c.id));assert.equal(manifest.productionQualification,'UNQUALIFIED');
console.log(JSON.stringify({historicalSourceHashes:captured.size,activeSourceHashes:policy.activeSources.length,currentLpTools:tools,deterministicDemos:evidence.runs.length,historyCases:manifest.acceptance.length,productionQualification:'UNQUALIFIED',independentReview:'PENDING'}));
