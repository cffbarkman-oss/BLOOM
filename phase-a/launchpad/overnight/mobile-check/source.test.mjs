import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {createHash} from 'node:crypto';import {fileURLToPath} from 'node:url';import {resolve,dirname,relative} from 'node:path';import {baseline,sourceBytes,verifyRuntime,requiredSharedFiles} from './runtime.mjs';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../../..'),sha=b=>createHash('sha256').update(b).digest('hex');
test('immutable touch baseline provenance remains at exact recorded Git bytes',async()=>{const receipt=JSON.parse(await readFile(new URL('./REUSE-RECORD.json',import.meta.url)));assert.equal(receipt.base,baseline);for(const row of receipt.sources)assert.equal(sha(sourceBytes(receipt.base,row.path)),row.sha256,row.path);});
test('explicit assembly verification rejects altered actual files; historical source fixture remains valid',async()=>{
 const historical=path=>sourceBytes(baseline,relative(root,path));assert.equal((await verifyRuntime({commit:baseline,read:historical})).baselineRuntime,true);
 await assert.rejects(verifyRuntime({commit:baseline,read:async path=>path.endsWith('/interface/app.js')?Buffer.from('altered runtime'):historical(path)}),/TESTED_RUNTIME_DIFFERS_FROM_EXPLICIT_COMMIT/);
 await assert.rejects(verifyRuntime({commit:'short'}),/EXPLICIT_FULL_RUNTIME_COMMIT/);
});


test('direct shared kernel and local art are explicitly pinned and read in the tested inventory',async()=>{
 const readPaths=[],result=await verifyRuntime({commit:baseline,read:path=>{readPaths.push(relative(root,path));return sourceBytes(baseline,relative(root,path));}});
 for(const shared of requiredSharedFiles){assert.ok(readPaths.includes(shared.path),shared.path);assert.ok(result.files.some(f=>f.path===shared.path&&f.sha256===sha(sourceBytes(baseline,shared.path))),shared.path);}
 assert.deepEqual(requiredSharedFiles.map(f=>f.path),['phase-a/src/kernel.ts','phase-a/workspace-study/src/orchard.svg']);assert.equal(result.inventory.version,2);assert.match(result.verifier.sha256,/^[a-f0-9]{64}$/);assert.match(result.claim,/enumerated/);
});
test('kernel and served-art corruption reject before a touch harness can be admitted',async()=>{
 for(const shared of requiredSharedFiles){let readTarget=false;await assert.rejects(verifyRuntime({commit:baseline,read:path=>{const p=relative(root,path),bytes=sourceBytes(baseline,p);if(p===shared.path){readTarget=true;return Buffer.concat([bytes,Buffer.from('\nCORRUPTION_CONTROL')]);}return bytes;}}),error=>error.message.includes('TESTED_RUNTIME_DIFFERS_FROM_EXPLICIT_COMMIT '+shared.path));assert.equal(readTarget,true,shared.path);}
});
