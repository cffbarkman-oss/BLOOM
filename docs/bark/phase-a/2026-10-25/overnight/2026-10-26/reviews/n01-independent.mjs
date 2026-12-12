/** Independent N01 checks. Candidate source is read-only; failpoint copies and journals are disposable. */
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm,unlink,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';

const modulePath=resolve(process.argv[2]),moduleURL=pathToFileURL(modulePath).href;
const {openJournal}=await import(moduleURL);
const initialState={version:1,value:0,stage:'idle'};
const reduce=(s,r)=>({version:s.version+1,value:s.value+(r.payload.amount??0),stage:r.action==='pending'?'unknown':s.stage});
const request=(id,version,amount=1)=>({requestId:id,expectedVersion:version,action:'add',payload:{amount}});
const checks=[];
const root=await mkdtemp(join(tmpdir(),'bark-n01-independent-'));
const children=new Set();
const canonical=x=>x&&typeof x==='object'?Array.isArray(x)?'['+x.map(canonical).join(',')+']':'{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}':JSON.stringify(x);
const pause=async()=>{};
function child(code){
 const p=spawn(process.execPath,['--input-type=module','-e',code],{stdio:['pipe','pipe','pipe']});children.add(p);
 let buffer='',errors='';const lines=[],waiting=[];
 p.stdout.on('data',b=>{buffer+=b;let n;while((n=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,n);buffer=buffer.slice(n+1);const w=waiting.shift();w?w(line):lines.push(line);}});
 p.stderr.on('data',b=>errors+=b);
 const exit=new Promise((ok,no)=>{p.once('error',no);p.once('exit',(code,signal)=>{children.delete(p);ok({code,signal,errors});});});
 const line=()=>lines.length?Promise.resolve(lines.shift()):new Promise((ok,no)=>{const timer=setTimeout(()=>no(Error('child line timeout '+errors)),5000);waiting.push(v=>{clearTimeout(timer);ok(v);});});
 return {p,line,exit};
}
const open=directory=>openJournal({directory,initialState,reduce});
async function setup(name,amounts=[]){const directory=join(root,name);const j=await open(directory);for(let i=0;i<amounts.length;i++)await j.dispatch(request('ack-'+i,i+1,amounts[i]));await j.close();return directory;}
async function rejectedUnchanged(directory,expression){const before=await readFile(join(directory,'events.ndjson'));await assert.rejects(()=>open(directory),expression);assert.deepEqual(await readFile(join(directory,'events.ndjson')),before);}
let instrumented=await readFile(modulePath,'utf8');
function inject(find,replacement){assert.equal(instrumented.split(find).length,2,'unique failpoint '+find);instrumented=instrumented.replace(find,replacement);}
inject('const MAX_RECORD=',"const reviewHook=async point=>{await globalThis.__N01_REVIEW_HOOK?.(point)};\nconst MAX_RECORD=");
inject('if(created){await writeAll(fd,',"if(created){await reviewHook('init-created');await writeAll(fd,");
inject("await fd.sync();await syncDirectory(directory);await atomicManifest(directory,{schema:1,initialHash:header.hash,sequence:0,headHash:header.hash});", "await fd.sync();await syncDirectory(directory);await reviewHook('init-log-synced');await atomicManifest(directory,{schema:1,initialHash:header.hash,sequence:0,headHash:header.hash});await reviewHook('init-head-synced');");
inject('prior=await unchanged();await writeAll(fd,buffer,length);await fd.sync();manifest=',"prior=await unchanged();await writeAll(fd,buffer,length);await fd.sync();await reviewHook('append-log-synced');manifest=");
inject('await atomicManifest(directory,manifest);manifestText=encode(manifest);}catch',"await atomicManifest(directory,manifest);manifestText=encode(manifest);await reviewHook('append-head-synced');}catch");
inject('await unlink(path);await syncDirectory(directory);recovered=true;',"await unlink(path);await syncDirectory(directory);recovered=true;await reviewHook('recovery-unlinked');");
inject('async function writeAll(fd,buffer,position){',"async function writeAll(fd,buffer,position){if(globalThis.__N01_PARTIAL&&position>0){await fd.write(buffer,0,Math.floor(buffer.length/2),position);await fd.sync();await reviewHook('append-partial');}");
const instrumentPath=join(root,'instrumented.mjs');await writeFile(instrumentPath,instrumented);const instrumentURL=pathToFileURL(instrumentPath).href;
function code(directory,point,tail=''){
 return `import {openJournal} from ${JSON.stringify(instrumentURL)};globalThis.__N01_PARTIAL=${point==='append-partial'};globalThis.__N01_REVIEW_HOOK=async p=>{if(p===${JSON.stringify(point)}){console.log('PAUSED '+p);await new Promise(r=>process.stdin.once('data',r));}};const reduce=${reduce.toString()};try{const j=await openJournal({directory:${JSON.stringify(directory)},initialState:${JSON.stringify(initialState)},reduce});${tail}await j.close();console.log('CLOSED');}catch(e){console.log('REJECTED '+e.message);}`;
}
async function killAt(directory,point,tail=''){const c=child(code(directory,point,tail));assert.equal(await c.line(),'PAUSED '+point);c.p.kill('SIGKILL');const exit=await c.exit;assert.equal(exit.signal,'SIGKILL');}
try{
 // Strict JSON must never invoke hidden behavior or silently drop hidden array keys.
 const d=await setup('json'),j=await open(d);let touched=0;
 try{for(const kind of ['getter','method','symbol','hidden-index']){const a=[1];if(kind==='getter')Object.defineProperty(a,'map',{get(){touched++;return Array.prototype.map;}});if(kind==='method')Object.defineProperty(a,'map',{value(){touched++;return [999];}});if(kind==='symbol')a[Symbol('hidden')]=1;if(kind==='hidden-index')Object.defineProperty(a,'0',{value:1,enumerable:false});await assert.rejects(j.dispatch({requestId:'bad-'+kind,expectedVersion:1,action:'add',payload:{a}}),/JOURNAL_JSON_ARRAY/);}assert.equal(touched,0);assert.equal(j.exportRecords().length,0);}finally{await j.close();}checks.push('hidden array behavior rejected without invocation');
 for(const point of ['init-created','init-log-synced','init-head-synced']){const dir=join(root,point);await killAt(dir,point);if(point==='init-head-synced'){const reopened=await open(dir);assert.deepEqual(reopened.getState(),initialState);assert.equal(reopened.recovery.staleWriterLockRecovered,true);await reopened.close();}else await rejectedUnchanged(dir,/MANIFEST_MISSING/);checks.push('actual SIGKILL '+point);}
 for(const point of ['append-partial','append-log-synced','append-head-synced']){const dir=await setup(point,[1]);const r=request('unack',2,2);await killAt(dir,point,`await j.dispatch(${JSON.stringify(r)});console.log('ACK');`);if(point==='append-partial')await rejectedUnchanged(dir,/TORN_TAIL/);else{const reopened=await open(dir);assert.equal(reopened.getState().value,3);assert.equal(reopened.getState().version,3);assert.equal(reopened.exportRecords().length,2);assert.equal(reopened.recovery.recoveredUnacknowledgedRecords,point==='append-log-synced'?1:0);const retry=await reopened.dispatch(r);assert.equal(retry.duplicate,true);assert.equal(retry.state.value,3);assert.equal(reopened.exportRecords().length,2);await reopened.close();}checks.push('actual SIGKILL '+point);}
 // Reclaimer A has removed the dead lock, but still holds recovery.lock; B installs a live replacement.
 const raceDir=await setup('stale-race');await writeFile(join(raceDir,'writer.lock'),canonical({pid:2147483647,nonce:'dead'}));const a=child(code(raceDir,'recovery-unlinked'));assert.equal(await a.line(),'PAUSED recovery-unlinked');
 const b=child(`import {openJournal} from ${JSON.stringify(moduleURL)};const j=await openJournal({directory:${JSON.stringify(raceDir)},initialState:${JSON.stringify(initialState)},reduce:${reduce.toString()}});console.log('ACQUIRED');await new Promise(r=>process.stdin.once('data',r));await j.dispatch(${JSON.stringify(request('winner',1,9))});await j.close();console.log('ACK');`);assert.equal(await b.line(),'ACQUIRED');const liveLock=await readFile(join(raceDir,'writer.lock'));a.p.stdin.end('resume\n');assert.equal(await a.line(),'REJECTED JOURNAL_WRITER_ACTIVE');assert.equal((await a.exit).code,0);assert.deepEqual(await readFile(join(raceDir,'writer.lock')),liveLock);b.p.stdin.end('commit\n');assert.equal(await b.line(),'ACK');assert.equal((await b.exit).code,0);const winner=await open(raceDir);assert.equal(winner.getState().value,9);assert.equal(winner.exportRecords().length,1);await winner.close();checks.push('paused stale reclaimer preserves replacement live writer');
 for(const damage of ['log-missing','clean-suffix','manifest-missing','head-mismatch']){const dir=await setup(damage,[1,2]);const log=join(dir,'events.ndjson'),manifest=join(dir,'manifest.json');if(damage==='log-missing'){await unlink(log);const head=await readFile(manifest);await assert.rejects(()=>open(dir),/ACKNOWLEDGED_LOG_MISSING/);assert.deepEqual(await readFile(manifest),head);}if(damage==='clean-suffix'){const lines=(await readFile(log,'utf8')).trimEnd().split('\n');await writeFile(log,lines.slice(0,-1).join('\n')+'\n');await rejectedUnchanged(dir,/ACKNOWLEDGED_RECORD_MISSING/);}if(damage==='manifest-missing'){await unlink(manifest);await rejectedUnchanged(dir,/MANIFEST_MISSING/);}if(damage==='head-mismatch'){const head=JSON.parse(await readFile(manifest));head.headHash='0'.repeat(64);await writeFile(manifest,canonical(head));await rejectedUnchanged(dir,/ACKNOWLEDGED_HEAD_MISMATCH/);}checks.push(damage+' fails closed and preserves evidence');}
 const dupDir=await setup('duplicate',[1,4,8]);const dup=await open(dupDir);const old=await dup.dispatch(request('ack-0',1,1));assert.equal(old.state.value,13);assert.equal(old.resultState.value,1);assert.equal(old.duplicate,true);const manifest=join(dupDir,'manifest.json');await writeFile(manifest,'{}');await assert.rejects(dup.dispatch(request('ack-0',1,1)),/WRITE_UNCERTAIN/);assert.throws(()=>dup.getState(),/WRITE_UNCERTAIN/);await dup.close();checks.push('historical duplicate returns current state and validates head storage');
 const linkDir=await setup('manifest-symlink',[1]),outside=join(root,'untouched');await writeFile(outside,'untouched');await unlink(join(linkDir,'manifest.json'));await symlink(outside,join(linkDir,'manifest.json'));await assert.rejects(()=>open(linkDir));assert.equal(await readFile(outside,'utf8'),'untouched');checks.push('manifest symlink cannot reach target');
 const shutdownDir=join(root,'shutdown');let release,started;const began=new Promise(r=>started=r);const slow=async(s,r)=>{started();await new Promise(ok=>release=ok);return reduce(s,r);};const q=await openJournal({directory:shutdownDir,initialState,reduce:slow});const pending=q.dispatch(request('admitted',1,5));await began;let closed=false;const closing=q.close().then(()=>closed=true);await assert.rejects(q.dispatch(request('late',2)),/CLOSED/);await Promise.resolve();assert.equal(closed,false);release();assert.equal((await pending).state.value,5);await closing;const restart=await open(shutdownDir);assert.equal(restart.getState().value,5);await restart.close();checks.push('close waits for admitted request and rejects late request');
 console.log(JSON.stringify({candidateModuleSha256:createHash('sha256').update(await readFile(modulePath)).digest('hex'),checks,passed:checks.length,vendorExecution:false,networkCalls:0},null,2));
}finally{for(const c of children)c.kill('SIGKILL');await rm(root,{recursive:true,force:true});}
