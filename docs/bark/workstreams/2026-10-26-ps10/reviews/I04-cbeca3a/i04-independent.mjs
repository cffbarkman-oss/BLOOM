/** Exact assembly and launcher pin controls; no extra browser campaign. */
import assert from 'node:assert/strict';import {readFile,writeFile,mkdtemp,rm} from 'node:fs/promises';import {join,resolve} from 'node:path';import {tmpdir} from 'node:os';import {pathToFileURL} from 'node:url';import {spawnSync} from 'node:child_process';
const root=resolve(process.argv[2]),bundle=process.argv[3];assert.ok(root.startsWith('/tmp/bark-i04-'));
const here=join(root,'phase-a/launchpad/overnight/workspace-index'),{verifyAssembly}=await import(pathToFileURL(join(here,'source-check.mjs'))),target=join(here,'RUNTIME-ASSEMBLY-PS10-COMMUNITY.json');
const ok=await verifyAssembly();assert.equal(ok.contextSources.length,21);assert.equal(ok.chartSources.length,28);let controls=0;
for(const [name,change]of [
 ['missing-community-source',m=>m.contextSources=m.contextSources.filter(r=>!r.path.endsWith('/community-study/context-gate.mjs'))],
 ['duplicate-community-source',m=>m.contextSources.push(m.contextSources.find(r=>r.path.endsWith('/community-study/context-gate.mjs')))],
 ['wrong-community-task',m=>m.contextSources.find(r=>r.path.endsWith('/community-study/context-gate.mjs')).sourceTask='N12'],
 ['wrong-component',m=>m.dependencies['PS10-P08']='b3052345067e2499104d4a3e59176d24935e9de3'],
 ['wrong-community-entry',m=>m.changedCandidates.find(r=>r.path.endsWith('/community-study/server.mjs')).commit='b3052345067e2499104d4a3e59176d24935e9de3'],
 ['revert-chart-candidate',m=>m.dependencies['PS10-I03']='19bb626ba93c972a4a5ebcdf982c423b0feec778'],
 ['drop-predecessor',m=>delete m.previousManifest]
]){await assert.rejects(verifyAssembly({read:async p=>{const bytes=await readFile(p);if(p!==target)return bytes;const m=JSON.parse(bytes);change(m);return Buffer.from(JSON.stringify(m));}}));controls++;console.log(JSON.stringify({name,rejected:true}));}
for(const name of ['RUNTIME-ASSEMBLY-PS10-VIEWPORT.json','RUNTIME-ASSEMBLY-PS10-PROJECT.json']){await assert.rejects(verifyAssembly({read:async p=>{const b=await readFile(p);return p===join(here,name)?Buffer.concat([b,Buffer.from('\n')]):b;}}));controls++;}
const scratch=await mkdtemp(join(tmpdir(),'i04-negative-'));
try{
 const wrapper=join(here,'verify-integrated.mjs'),code='cbeca3a94caffc00b6ce920250c2c6c14f00b379';
 const run=(commit,out)=>spawnSync(process.execPath,[wrapper,'--commit',commit,'--boundary','community','--output',out,'--chart-bundle',bundle],{cwd:root,encoding:'utf8'});
 const old=run('21766791f0ba0d14506aecf50ab281664a722ffd',join(scratch,'old-code'));assert.notEqual(old.status,0);let c=JSON.parse(await readFile(join(scratch,'old-code/CHECKS.json')));assert.equal(c.stages.length,0);controls++;
 // Current wrapper must reject a changed real launcher before any test/server stage.
 const launcher=join(root,'phase-a/launchpad/overnight/launcher.mjs'),original=await readFile(launcher);
 try{await writeFile(launcher,Buffer.concat([original,Buffer.from('\n// independent changed launcher\n')]));const r=run(code,join(scratch,'bad-launcher'));assert.notEqual(r.status,0);c=JSON.parse(await readFile(join(scratch,'bad-launcher/CHECKS.json')));assert.equal(c.stages.length,0);assert.match(c.error,/CHECKED_CODE_DIFFERS_FROM_INTEGRATED_COMMIT.*launcher.mjs/);controls++;}finally{await writeFile(launcher,original);}
 const gate=join(root,'phase-a/launchpad/overnight/community-study/context-gate.mjs'),originalGate=await readFile(gate);
 try{await writeFile(gate,Buffer.concat([originalGate,Buffer.from('\n// independent changed gate\n')]));await assert.rejects(verifyAssembly(),/ACTIVE_CONTEXT_SOURCE_CHANGED/);controls++;}finally{await writeFile(gate,originalGate);}
 for(const args of [['--runtime-commit',code,'--output',join(scratch,'bad-flag'),'--unlisted','yes'],['--runtime-commit',code,'--runtime-commit',code,'--output',join(scratch,'duplicate')]]){const r=spawnSync(process.execPath,[join(here,'community-integration-browser-check.mjs'),...args],{cwd:root,encoding:'utf8'});assert.notEqual(r.status,0);controls++;}
}finally{await rm(scratch,{recursive:true,force:true});}
await verifyAssembly();console.log(JSON.stringify({status:'PASS',controls,actualFileControls:['launcher.mjs','community-study/context-gate.mjs'],sourceRestored:true,scope:'I04_SELECTED_ASSEMBLY_CODE_CLI_ONLY'}));
