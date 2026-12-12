import assert from 'node:assert/strict';
import {readFile,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const root=resolve(process.argv[2]),base='phase-a/launchpad/overnight/notification-response-evaluation/',sha=b=>createHash('sha256').update(b).digest('hex'),file=p=>readFile(join(root,p)),git=(commit,p)=>execFileSync('git',['show',`${commit}:${p}`],{cwd:root}),json=async p=>JSON.parse(await file(p));
const overlay=await json(base+'RESPONSE-INTEGRATION-PREPROJECTION.json'),counts={runtime:0,dependencies:0,preprojectionArtifacts:0,originalCorrectionArtifacts:0,originalProofArtifacts:0,negativeResponses:0};
assert.equal(sha(await file(overlay.predecessor.path)),overlay.predecessor.sha256);
assert.deepEqual(await file(overlay.predecessor.path),git(overlay.predecessor.canonicalCommit,overlay.predecessor.path));
for(const [name,rows] of [['runtime',overlay.runtime],['dependencies',overlay.unchangedDependencies]])for(const row of rows){const bytes=await file(row.path);assert.equal(sha(bytes),row.sha256,row.path);assert.notEqual(sha(Buffer.concat([bytes,Buffer.from('CORRUPT')])),row.sha256);if(row.sourceCommit)assert.equal(sha(git(row.sourceCommit,row.path)),row.sha256);counts[name]++;}
for(const row of (await json(base+'PREPROJECTION-EVIDENCE.json')).artifacts){assert.equal(sha(await file(row.path)),row.sha256,row.path);counts.preprojectionArtifacts++;}
const superseded=new Set(['docs/bark/phase-a/2026-10-25/overnight/2026-10-26/NOTIFICATION-RESPONSE-INVESTIGATION.md','phase-a/launchpad/overnight/notification-study/server.mjs','phase-a/launchpad/overnight/notification-study/notification-response-server.test.mjs','phase-a/launchpad/overnight/notification-study/response-integration.test.mjs']);
const oldCorrection=await json(base+'CORRECTION-EVIDENCE.json');assert.deepEqual(await file(base+'CORRECTION-EVIDENCE.json'),git('78b550f',base+'CORRECTION-EVIDENCE.json'));
for(const row of oldCorrection.artifacts){assert.equal(sha(git('78b550f',row.path)),row.sha256,row.path);if(!superseded.has(row.path))assert.equal(sha(await file(row.path)),row.sha256,row.path);counts.originalCorrectionArtifacts++;}
const proof=await json(base+'EVIDENCE.json');assert.deepEqual(await file(base+'EVIDENCE.json'),git('1d139ad',base+'EVIDENCE.json'));
for(const row of proof.artifacts){assert.equal(sha(git('1d139ad',row.path)),row.sha256,row.path);if(!superseded.has(row.path))assert.equal(sha(await file(row.path)),row.sha256,row.path);counts.originalProofArtifacts++;}
const {startNotificationHarness}=await import(pathToFileURL(join(root,'phase-a/launchpad/overnight/notification-study/server.mjs')).href),{verifyNotificationResponse}=await import(pathToFileURL(join(root,'phase-a/launchpad/overnight/notification-study/notification-action-response.mjs')).href);
const directory=await mkdtemp(join(tmpdir(),'bark-n47-independent-final-'));let h;const outcomes=[];
try{
 h=await startNotificationHarness({directory});const headers=actor=>({'x-bark-fixture-token':h.token,'x-bark-study-actor':actor,Origin:h.origin,'Content-Type':'application/json'}),get=async actor=>{const r=await fetch(h.origin+'/api/view',{headers:headers(actor)});return {status:r.status,body:await r.json()};},post=async(actor,request)=>{const r=await fetch(h.origin+'/api/action',{method:'POST',headers:headers(actor),body:JSON.stringify(request)});return {status:r.status,body:await r.json()};};
 const view=(await get('mock-reader')).body,request={requestId:'independent-bound-action',expectedVersion:view.version,actorId:'mock-reader',action:'preferences',payload:{...view.preferences,buy:true}},accepted=await post('mock-reader',request);
 assert.equal(accepted.status,200);assert.equal((await verifyNotificationResponse(request,accepted.body,200,view.version)).snapshot.preferences.buy,true);
 for(const change of [x=>x.actionAck.requestId+='x',x=>x.actionAck.currentVersion++,x=>x.view.preferences.buy=false,x=>x.view.actorId='mock-visitor',x=>x.actionAck.acceptedVersion=0,x=>x.duplicate=true]){const bad=structuredClone(accepted.body);change(bad);await assert.rejects(verifyNotificationResponse(request,bad,200,view.version));counts.negativeResponses++;}
 const later={...request,requestId:'independent-second',expectedVersion:accepted.body.view.version,payload:{...view.preferences,buy:false}};await assert.rejects(verifyNotificationResponse(later,accepted.body,200,view.version));counts.negativeResponses++;
 for(const method of ['GET','POST']){const r=method==='GET'?await get('mock-unknown'):await post('mock-unknown',later);assert.equal(r.status,403);assert.deepEqual(r.body,{error:'KNOWN_FIXTURE_ACTOR_REQUIRED'});outcomes.push({phase:'healthy',method,...r});}
 const manifest=join(directory,'manifest.json'),poisonedBytes=Buffer.concat([await readFile(manifest),Buffer.from(' ')]);await writeFile(manifest,poisonedBytes);
 const first=await post('mock-reader',later),retry=await post('mock-reader',later),refresh=await get('mock-reader');for(const r of [first,retry,refresh]){assert.equal(r.status,503);assert.deepEqual(r.body,{error:'JOURNAL_WRITE_UNCERTAIN'});assert.equal(Object.hasOwn(r.body,'actionAck'),false);}outcomes.push({phase:'poisoned',first,retry,refresh});
 for(const method of ['GET','POST']){const r=method==='GET'?await get('mock-unknown'):await post('mock-unknown',later);assert.equal(r.status,403);assert.deepEqual(r.body,{error:'KNOWN_FIXTURE_ACTOR_REQUIRED'});outcomes.push({phase:'poisoned',method,...r});}
 assert.deepEqual(await readFile(manifest),poisonedBytes);
}finally{await h?.close();await rm(directory,{recursive:true,force:true});}
console.log(JSON.stringify({candidate:execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),status:'PASS',counts,outcomes,scope:'Finite local safe-projection integrity and typed uncertainty; not authentication or real delivery.'},null,2));
