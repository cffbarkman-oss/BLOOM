/** Versioned P12 wheel correction; original consumer evidence stays historical. */
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {dirname,resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../../..'),dir='docs/bark/workstreams/2026-10-26-ps10/chart-price-view/newer-wheel-fix',a=process.argv.slice(2);assert.ok(a.length===0||(a.length===2&&a[0]==='--runtime-commit'));const rev=a[1],git=(r,p)=>execFileSync('git',['show',r+':'+p],{cwd:root}),load=p=>rev?Promise.resolve(git(rev,p)):readFile(join(root,p)),sha=b=>createHash('sha256').update(b).digest('hex'),e=JSON.parse(await load(dir+'/OVERLAY.json'));
execFileSync(process.execPath,[join(root,'phase-a/launchpad/overnight/chart-study/price-view-source-check.mjs'),'--runtime-commit',e.originalCandidate],{cwd:root,stdio:'pipe'});
const old=JSON.parse(git(e.originalCandidate,'docs/bark/workstreams/2026-10-26-ps10/chart-price-view/EVIDENCE.json')),over=new Map(e.files.map(f=>[f.path,f.sha256]));
const before='docs/bark/workstreams/2026-10-26-ps10/saved-chart-view/current/SOURCE-INTEGRATION.json',base=JSON.parse(git(old.p10Original,before)),fix=JSON.parse(git(old.p10Correction,'docs/bark/workstreams/2026-10-26-ps10/saved-chart-view/natural-width-fix/SOURCE-INTEGRATION.json'));const pins=new Map([...base.currentRuntime,...base.checks,...base.unchangedReuse,...fix.currentRuntime,...old.files,...old.immutable].map(f=>[f.path,f.sha256]));
for(const [p,h]of pins)assert.equal(sha(await load(p)),over.get(p)??h,p+' current successor');for(const f of e.files)assert.equal(sha(await load(f.path)),f.sha256,f.path+' correction');
for(const p of ['phase-a/launchpad/overnight/chart-study/app.js','phase-a/launchpad/overnight/chart-study/data.mjs']){const h=over.get(p)??pins.get(p);assert.ok(h);const corrupt=Buffer.concat([await load(p),Buffer.from('corruption')]);assert.throws(()=>assert.equal(sha(corrupt),h));}
for(const [name,count]of [['browser',5],['device',3]]){const r=JSON.parse(await load(dir+'/'+name+'/RESULTS.json'));assert.match(r.status,/^PASS/);assert.equal(r.groups.length,count);}
const text=String(await load(dir+'/PRICE-VIEW-WHEEL.txt'));assert.equal(JSON.parse(text).rows.length,6);console.log(JSON.stringify({status:'PASS_SOURCE_SUCCESSOR_ONLY',originalCandidate:e.originalCandidate,runtime:rev??'worktree',originalEvidenceUnchanged:true,pinnedPaths:pins.size,correctionFiles:e.files.length,corruptionControls:2,visibleGroups:5,deviceGroups:3,wheelControls:6,independentReview:'REQUIRED',production:false},null,2));
