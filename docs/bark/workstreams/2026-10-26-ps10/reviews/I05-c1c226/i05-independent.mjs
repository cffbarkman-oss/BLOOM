/** New selected-source/wrapper boundary only; no component browser or model repetition. */
import assert from 'node:assert/strict';import {join,resolve} from 'node:path';import {pathToFileURL} from 'node:url';import {readFile,writeFile,mkdtemp,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {spawnSync,execFileSync} from 'node:child_process';
const root=resolve(process.argv[2]),bundle=process.argv[3];assert.ok(root.startsWith('/tmp/bark-i05-'));const here=join(root,'phase-a/launchpad/overnight/workspace-index'),target=join(here,'RUNTIME-ASSEMBLY-PS10-STUDIO-ENTRY.json'),{verifyAssembly}=await import(pathToFileURL(join(here,'source-check.mjs')));
const good=await verifyAssembly();assert.equal(good.contextSources.length,23);assert.equal(good.chartSources.length,28);let controls=0;
for(const [name,change]of [
 ['omit-entry-module',m=>m.contextSources=m.contextSources.filter(r=>!r.path.endsWith('/creation-entry.mjs'))],
 ['duplicate-entry-css',m=>m.contextSources.push(m.contextSources.find(r=>r.path.endsWith('/creation-entry.css')))],
 ['wrong-entry-task',m=>m.contextSources.find(r=>r.path.endsWith('/creation-entry.mjs')).sourceTask='PS10-P08'],
 ['wrong-component',m=>m.dependencies['PS10-P09']=m.dependencies['PS10-P08']],
 ['wrong-interface-entry',m=>m.changedCandidates.find(r=>r.path.endsWith('/interface/server.mjs')).commit=m.dependencies['PS10-P08']],
 ['dropped-community-history',m=>delete m.previousManifest],
 ['revert-chart-composition',m=>m.dependencies['PS10-I03']='19bb626ba93c972a4a5ebcdf982c423b0feec778']
]){await assert.rejects(verifyAssembly({read:async p=>{const b=await readFile(p);if(p!==target)return b;const m=JSON.parse(b);change(m);return Buffer.from(JSON.stringify(m));}}));controls++;console.log(JSON.stringify({name,rejected:true}));}
const scratch=await mkdtemp(join(tmpdir(),'i05-negative-'));try{
 const wrapper=join(here,'verify-integrated.mjs'),code='c1c226cb6039bab45cba4637b506745a76576826',run=(rev,out)=>spawnSync(process.execPath,[wrapper,'--commit',rev,'--boundary','studio-entry','--output',out,'--chart-bundle',bundle],{cwd:root,encoding:'utf8'});
 const wrong=run('cbeca3a94caffc00b6ce920250c2c6c14f00b379',join(scratch,'wrong-code'));assert.notEqual(wrong.status,0);assert.equal(JSON.parse(await readFile(join(scratch,'wrong-code/CHECKS.json'))).stages.length,0);controls++;
 const path=join(root,'phase-a/launchpad/overnight/launcher.mjs'),bytes=await readFile(path);try{await writeFile(path,Buffer.concat([bytes,Buffer.from('\n// independent corruption\n')]));const r=run(code,join(scratch,'bad-launcher'));assert.notEqual(r.status,0);const c=JSON.parse(await readFile(join(scratch,'bad-launcher/CHECKS.json')));assert.equal(c.stages.length,0);assert.match(c.error,/CHECKED_CODE_DIFFERS_FROM_INTEGRATED_COMMIT.*launcher.mjs/);controls++;}finally{await writeFile(path,bytes);}
 const css=join(root,'phase-a/launchpad/overnight/interface/creation-entry.css'),original=await readFile(css);try{await writeFile(css,Buffer.concat([original,Buffer.from('\n/* changed */')]));await assert.rejects(verifyAssembly(),/ACTIVE_CONTEXT_SOURCE_CHANGED/);controls++;}finally{await writeFile(css,original);}
 for(const args of [['--output',join(scratch,'unknown'),'--runtime-commit',code,'--unlisted','yes'],['--output',join(scratch,'duplicate'),'--runtime-commit',code,'--runtime-commit',code]]){const r=spawnSync(process.execPath,[join(here,'studio-entry-integration-browser-check.mjs'),...args],{cwd:root,encoding:'utf8'});assert.notEqual(r.status,0);controls++;}
}finally{await rm(scratch,{recursive:true,force:true});}
for(const name of ['app.js','project.css','server.mjs']){const p='phase-a/launchpad/overnight/chart-study/'+name;assert.deepEqual(await readFile(join(root,p)),execFileSync('git',['show','21766791f0ba0d14506aecf50ab281664a722ffd:'+p],{cwd:root}));}
for(const name of ['app.js','server.mjs','context.mjs','context-gate.mjs','model.mjs']){const p='phase-a/launchpad/overnight/community-study/'+name;assert.deepEqual(await readFile(join(root,p)),execFileSync('git',['show','716b1945732b48d275b8f4b4d82d619e81dd61c2:'+p],{cwd:root}));}
await verifyAssembly();console.log(JSON.stringify({status:'PASS',controls,actualFileControls:['launcher.mjs','interface/creation-entry.css'],chartI03AndCommunityP08BytesPreserved:true,sourcesRestored:true,scope:'I05_COMPOSITION_ONLY'}));
