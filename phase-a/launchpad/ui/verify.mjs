/** Read-only frozen source/artifact verification; historical evidence is not replaced by HEAD. */
import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {execFileSync} from 'node:child_process';import {dirname,resolve} from 'node:path';import {fileURLToPath} from 'node:url';import {createHash} from 'node:crypto';
const here=dirname(fileURLToPath(import.meta.url)),repo=resolve(here,'../../..'),hash=b=>createHash('sha256').update(b).digest('hex');
const capsule=JSON.parse(await readFile(resolve(here,'UI-SOURCE-CAPSULE.json'),'utf8'));
for(const file of capsule.activeSources)assert.equal(hash(await readFile(resolve(repo,file.path))),file.sha256,file.path);
for(const file of capsule.artifacts)assert.equal(hash(await readFile(resolve(here,file.path))),file.sha256,file.path);
const inputs=JSON.parse(await readFile(resolve(here,'EVIDENCE.json'),'utf8'));
for(const source of inputs.sources){assert.equal(hash(execFileSync('git',['show',source.commit+':'+source.path],{cwd:repo,timeout:10000})),source.sha256,source.path);if(['core','visual','harness'].includes(source.role))assert.equal(hash(await readFile(resolve(repo,source.path))),source.sha256,source.path);}
const recorded=JSON.parse(await readFile(resolve(here,'CAPTURE.json'),'utf8'));
for(const shot of recorded.shots){assert.equal(hash(await readFile(resolve(here,'previews',shot.file))),shot.sha256);assert.equal(shot.scrollY,shot.contextMetrics.scrollY);assert.equal(shot.afterCapture.scrollY,shot.scrollY);assert.equal(shot.contextMetrics.context[0].y,0);}
const checks=JSON.parse(await readFile(resolve(here,'CHECKS.json'),'utf8'));assert.equal(checks.checks.length,12);assert.ok(checks.checks.every(c=>c.status==='PASSED'));assert.equal(checks.independentReview,'PENDING');
for(const p of checks.preservedFiles){const raw=await readFile(resolve(repo,p.path));assert.equal(createHash('sha1').update(Buffer.concat([Buffer.from('blob '+raw.length+'\0'),raw])).digest('hex'),p.gitBlob,p.path);}
console.log(JSON.stringify({activeSources:capsule.activeSources.length,artifacts:capsule.artifacts.length,historicalInputs:inputs.sources.length,preserved:checks.preservedFiles.length,localAcceptanceCases:12,independentReview:'PENDING',production:'UNQUALIFIED'}));
