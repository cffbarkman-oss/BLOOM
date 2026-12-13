/** Changed composition/source/CLI controls only; no browser or domain-model campaign. */
import assert from 'node:assert/strict';import {readFile,mkdtemp,rm} from 'node:fs/promises';import {resolve,join} from 'node:path';import {pathToFileURL} from 'node:url';import {tmpdir} from 'node:os';import {spawnSync,execFileSync} from 'node:child_process';import {createHash} from 'node:crypto';
const root=resolve(process.argv[2]),bundle=process.argv[3],here=join(root,'phase-a/launchpad/overnight/workspace-index'),sha=b=>createHash('sha256').update(b).digest('hex');
const {verifyAssembly}=await import(pathToFileURL(join(here,'source-check.mjs')));
const manifestPath=join(here,'RUNTIME-ASSEMBLY-PS10-VIEWPORT.json'),manifest=JSON.parse(await readFile(manifestPath));
const good=await verifyAssembly();assert.equal(good.chartSources.length,28);assert.equal(good.runtimeFiles,12);assert.equal(good.contextSources.length,13);assert.equal(good.responseSources.length,10);
let controls=0;
async function reject(label,reader){await assert.rejects(verifyAssembly({read:reader}));controls++;console.log(JSON.stringify({label,rejected:true}));}
for(const name of ['app.js','project.css','server.mjs'])await reject('changed-current-'+name,async p=>{const b=await readFile(p);return p===join(root,'phase-a/launchpad/overnight/chart-study',name)?Buffer.concat([b,Buffer.from('\n/* independent */')]):b;});
for(const [label,edit]of [
 ['omit-app',m=>m.chartSources=m.chartSources.filter(r=>!r.path.endsWith('/app.js'))],
 ['duplicate-chart-source',m=>m.chartSources.push(m.chartSources[0])],
 ['wrong-chart-task',m=>m.chartSources[0].sourceTask='PS10-P06'],
 ['wrong-composite-dependency',m=>m.dependencies['PS10-I03']='19bb626ba93c972a4a5ebcdf982c423b0feec778'],
 ['wrong-composite-entry',m=>m.changedCandidates.find(r=>r.path.endsWith('chart-study/server.mjs')).commit='19bb626ba93c972a4a5ebcdf982c423b0feec778'],
 ['missing-predecessor',m=>delete m.previousManifest],
 ['old-predecessor-hash',m=>m.previousManifest.sha256='0'.repeat(64)]
])await reject(label,async p=>{const b=await readFile(p);if(p!==manifestPath)return b;const m=JSON.parse(b);edit(m);return Buffer.from(JSON.stringify(m));});
for(const name of ['RUNTIME-ASSEMBLY-PS10-PROJECT.json','RUNTIME-ASSEMBLY-PS10-RECOVERY.json'])await reject('changed-preserved-'+name,async p=>{const b=await readFile(p);return p===join(here,name)?Buffer.concat([b,Buffer.from('\n')]):b;});
const expected=[['app.js','19bb626ba93c972a4a5ebcdf982c423b0feec778'],['project.css','753d92a9181a42443f26d285101766c880d17214'],['server.mjs','753d92a9181a42443f26d285101766c880d17214']];
const composition=[];for(const [name,rev]of expected){const path='phase-a/launchpad/overnight/chart-study/'+name,b=await readFile(join(root,path));assert.deepEqual(b,execFileSync('git',['show',rev+':'+path],{cwd:root}));composition.push({path,source:rev,sha256:sha(b)});}
const scratch=await mkdtemp(join(tmpdir(),'i03-cli-control-'));
try{
 const wrapper=join(here,'verify-integrated.mjs'),driver=join(here,'project-integration-browser-check.mjs');
 const cases=[
  ['unknown-boundary',wrapper,['--commit','21766791f0ba0d14506aecf50ab281664a722ffd','--boundary','viewport-typo','--output',join(scratch,'bad-mode'),'--chart-bundle',bundle]],
  ['unknown-viewport-value',driver,['--viewport-retention','off','--output',join(scratch,'bad-value'),'--chart-bundle',bundle]],
  ['duplicate-viewport-option',driver,['--viewport-retention','on','--viewport-retention','on','--output',join(scratch,'bad-duplicate'),'--chart-bundle',bundle]],
  ['wrong-exact-code',wrapper,['--commit','651c7e28944a1915a9a5e06121b525929df103d1','--boundary','viewport','--output',join(scratch,'wrong-code'),'--chart-bundle',bundle]]
 ];
 for(const [label,entry,args]of cases){const r=spawnSync(process.execPath,[entry,...args],{cwd:root,encoding:'utf8'});assert.notEqual(r.status,0,label);if(label==='wrong-exact-code'){const check=JSON.parse(await readFile(join(scratch,'wrong-code/CHECKS.json')));assert.equal(check.status,'FAIL');assert.equal(check.stages.length,0);assert.match(check.error,/CHECKED_CODE_DIFFERS_FROM_INTEGRATED_COMMIT/);}controls++;console.log(JSON.stringify({label,rejected:true,exitCode:r.status}));}
}finally{await rm(scratch,{recursive:true,force:true});}
console.log(JSON.stringify({status:'PASS',controls,composition,scope:'I03_COMPOSITION_SOURCE_AND_CLI_ONLY'}));
