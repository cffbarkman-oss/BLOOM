import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {createHash} from 'node:crypto';import {fileURLToPath} from 'node:url';import {resolve,dirname,relative} from 'node:path';import {baseline,sourceBytes,verifyRuntime} from './runtime.mjs';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../../..'),sha=b=>createHash('sha256').update(b).digest('hex');
test('immutable touch baseline provenance remains at exact recorded Git bytes',async()=>{const receipt=JSON.parse(await readFile(new URL('./REUSE-RECORD.json',import.meta.url)));assert.equal(receipt.base,baseline);for(const row of receipt.sources)assert.equal(sha(sourceBytes(receipt.base,row.path)),row.sha256,row.path);});
test('explicit assembly verification rejects altered actual files; historical source fixture remains valid',async()=>{
 const historical=path=>sourceBytes(baseline,relative(root,path));assert.equal((await verifyRuntime({commit:baseline,read:historical})).baselineRuntime,true);
 await assert.rejects(verifyRuntime({commit:baseline,read:async path=>path.endsWith('/interface/app.js')?Buffer.from('altered runtime'):historical(path)}),/TESTED_RUNTIME_DIFFERS_FROM_EXPLICIT_COMMIT/);
 await assert.rejects(verifyRuntime({commit:'short'}),/EXPLICIT_FULL_RUNTIME_COMMIT/);
});
