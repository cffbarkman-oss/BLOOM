import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile,appendFile,symlink,mkdir,unlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {openJournal} from './index.mjs';
const initialState={version:1,value:0,stage:'idle'};
function reduce(state,request){
 assert.equal(request.version,state.version);
 if(request.action==='add'){assert.ok(Number.isSafeInteger(request.payload.amount));state.value+=request.payload.amount;}
 else if(request.action==='pending')state.stage='unknown';
 else if(request.action==='resolve'){assert.equal(state.stage,'unknown');state.stage='confirmed';}
 else throw Error('UNKNOWN_ACTION');
 state.version++;return state;
}
const req=(requestId,expectedVersion,action='add',payload={amount:1})=>({requestId,expectedVersion,action,payload});
async function fixture(fn){const directory=await mkdtemp(join(tmpdir(),'bark-local-journal-'));let journal;try{journal=await openJournal({directory,initialState,reduce});await fn({directory,journal,close:async()=>{await journal.close();journal=null;}});}finally{await journal?.close();await rm(directory,{recursive:true,force:true});}}
const reopen=directory=>openJournal({directory,initialState,reduce});
const hash=v=>createHash('sha256').update(v).digest('hex');
const canonical=v=>v&&typeof v==='object'?Array.isArray(v)?'['+v.map(canonical).join(',')+']':'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}':JSON.stringify(v);

test('acknowledged updates and unknown outcome survive clean restart',async()=>fixture(async({directory,journal,close})=>{
 await journal.dispatch(req('one',1));await journal.dispatch(req('two',2,'pending',{}));await close();
 const j=await reopen(directory);try{assert.deepEqual(j.getState(),{version:3,value:1,stage:'unknown'});await j.dispatch(req('three',3,'resolve',{}));assert.equal(j.getState().stage,'confirmed');}finally{await j.close();}
}));
test('exact retry returns prior result and current state without rewind or second record',async()=>fixture(async({directory,journal,close})=>{
 const request=req('one',1);await journal.dispatch(request);await journal.dispatch(req('two',2,'add',{amount:3}));
 let duplicate=await journal.dispatch(request);assert.equal(duplicate.duplicate,true);assert.equal(duplicate.state.value,4);assert.equal(duplicate.resultState.value,1);assert.equal(journal.exportRecords().length,2);
 await close();const j=await reopen(directory);try{duplicate=await j.dispatch(request);assert.equal(duplicate.state.value,4);assert.equal(j.exportRecords().length,2);}finally{await j.close();}
}));
test('conflicting retry and stale version do not mutate or write',async()=>fixture(async({directory,journal})=>{
 await journal.dispatch(req('one',1));const before=await readFile(join(directory,'events.ndjson'));
 await assert.rejects(journal.dispatch(req('one',1,'add',{amount:9})),/REQUEST_ID_CONFLICT/);
 await assert.rejects(journal.dispatch(req('two',1)),/STALE_VERSION/);assert.deepEqual(await readFile(join(directory,'events.ndjson')),before);assert.equal(journal.getState().value,1);
}));
test('concurrent writers serialize; same-version conflict cannot double apply',async()=>fixture(async({journal})=>{
 const results=await Promise.allSettled([journal.dispatch(req('one',1)),journal.dispatch(req('two',1))]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(journal.getState().value,1);assert.equal(journal.exportRecords().length,1);
}));
test('concurrent identical requests produce one event',async()=>fixture(async({journal})=>{
 const r=await Promise.all([journal.dispatch(req('one',1)),journal.dispatch(req('one',1))]);assert.deepEqual(r.map(x=>x.duplicate),[false,true]);assert.equal(journal.exportRecords().length,1);
}));
test('state, results, payload and exported records do not expose mutable internals',async()=>fixture(async({journal})=>{
 const input=req('one',1);const pending=journal.dispatch(input);input.payload.amount=90;const result=await pending;result.state.value=80;result.resultState.value=70;const snapshot=journal.getState();snapshot.value=60;const records=journal.exportRecords();records[0].state.value=50;
 assert.equal(journal.getState().value,1);assert.equal(journal.exportRecords()[0].state.value,1);
}));
test('reducer failure or invalid version cannot commit',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'bark-local-journal-'));const j=await openJournal({directory,initialState,reduce:(s,r)=>{s.value=9;if(r.action==='fail')throw Error('expected');return s;}});
 try{await assert.rejects(j.dispatch(req('one',1,'fail',{})),/expected/);await assert.rejects(j.dispatch(req('two',1)),/STATE_SEQUENCE/);assert.deepEqual(j.getState(),initialState);assert.equal(j.exportRecords().length,0);}finally{await j.close();await rm(directory,{recursive:true,force:true});}
});
test('strict JSON rejects getters, undefined, NaN, holes and oversized data',async()=>fixture(async({journal})=>{
 let touched=false;const object={};Object.defineProperty(object,'value',{enumerable:true,get(){touched=true;return 1;}});
 for(const payload of [object,{x:undefined},{x:NaN},{x:[,1]},{x:'x'.repeat(1024*1024)}])await assert.rejects(journal.dispatch(req('one',1,'add',payload)),/JOURNAL_/);
 assert.equal(touched,false);assert.equal(journal.exportRecords().length,0);
}));
test('second live journal owner cannot open same directory',async()=>fixture(async({directory})=>{await assert.rejects(reopen(directory),/WRITER_ACTIVE/);}));
test('different initial fixture fails closed on reopen',async()=>fixture(async({directory,close})=>{
 await close();await assert.rejects(openJournal({directory,initialState:{...initialState,value:8},reduce}),/INITIAL_STATE_MISMATCH/);
}));
test('tampered complete record fails integrity validation',async()=>fixture(async({directory,journal,close})=>{
 await journal.dispatch(req('one',1));await close();const p=join(directory,'events.ndjson');await writeFile(p,(await readFile(p,'utf8')).replace('"value":1','"value":8'));await assert.rejects(reopen(directory),/RECORD_HASH/);
}));
test('rewritten hash cannot conceal inconsistent reducer result',async()=>fixture(async({directory,journal,close})=>{
 await journal.dispatch(req('one',1));await close();const p=join(directory,'events.ndjson'),lines=(await readFile(p,'utf8')).trimEnd().split('\n');const record=JSON.parse(lines[1]);record.state.value=8;delete record.hash;record.hash=hash(canonical(record));lines[1]=canonical(record);await writeFile(p,lines.join('\n')+'\n');await assert.rejects(reopen(directory),/REPLAY_MISMATCH/);
}));
test('torn tail is retained and explicitly blocks recovery',async()=>fixture(async({directory,journal,close})=>{
 await journal.dispatch(req('one',1));await close();const p=join(directory,'events.ndjson');await appendFile(p,'{"partial":');const bytes=await readFile(p);await assert.rejects(reopen(directory),/TORN_TAIL/);assert.deepEqual(await readFile(p),bytes);
}));
test('complete record without final delimiter is not silently dropped',async()=>fixture(async({directory,journal,close})=>{
 await journal.dispatch(req('one',1));await close();const p=join(directory,'events.ndjson');await writeFile(p,(await readFile(p)).subarray(0,-1));await assert.rejects(reopen(directory),/TORN_TAIL/);
}));
test('external storage mutation poisons open writer rather than appending',async()=>fixture(async({directory,journal})=>{
 await journal.dispatch(req('one',1));const p=join(directory,'events.ndjson');await writeFile(p,(await readFile(p,'utf8')).replace('"value":1','"value":9'));
 await assert.rejects(journal.dispatch(req('two',2)),/WRITE_UNCERTAIN/);assert.throws(()=>journal.getState(),/WRITE_UNCERTAIN/);await assert.rejects(journal.dispatch(req('three',2)),/WRITE_UNCERTAIN/);
}));
test('symlink directory and log targets are rejected without touching target',async()=>{
 const root=await mkdtemp(join(tmpdir(),'bark-local-journal-'));try{
  const target=join(root,'target');await mkdir(target);const linked=join(root,'linked');await symlink(target,linked);await assert.rejects(openJournal({directory:linked,initialState,reduce}),/DIRECTORY_UNSAFE/);
  const directory=join(root,'journal');await mkdir(directory);const file=join(root,'elsewhere');await writeFile(file,'keep');await symlink(file,join(directory,'events.ndjson'));await assert.rejects(reopen(directory));assert.equal(await readFile(file,'utf8'),'keep');
 }finally{await rm(root,{recursive:true,force:true});}
});
test('abrupt process exit preserves acknowledged record and recovers absent writer lock',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'bark-local-journal-'));try{
  const moduleURL=new URL('./index.mjs',import.meta.url).href;
  const source=`import {openJournal} from ${JSON.stringify(moduleURL)};const initialState=${JSON.stringify(initialState)};const reduce=${reduce.toString().replace('assert.equal(request.version,state.version);','').replace('assert.ok(Number.isSafeInteger(request.payload.amount));','').replace("assert.equal(state.stage,'unknown');",'')};const j=await openJournal({directory:${JSON.stringify(directory)},initialState,reduce});await j.dispatch(${JSON.stringify(req('child-one',1,'pending',{}))});process.stdout.write('ACKNOWLEDGED\\n',()=>process.exit(0));`;
  const child=spawn(process.execPath,['--input-type=module','-e',source],{stdio:['ignore','pipe','pipe']});let output='',error='';child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>error+=b);const code=await new Promise((ok,no)=>{child.on('error',no);child.on('exit',ok);});assert.equal(code,0,error);assert.equal(output,'ACKNOWLEDGED\n');
  const j=await reopen(directory);try{assert.equal(j.recovery.staleWriterLockRecovered,true);assert.equal(j.getState().stage,'unknown');assert.equal(j.exportRecords().length,1);}finally{await j.close();}
 }finally{await rm(directory,{recursive:true,force:true});}
});
test('close waits for admitted work, then rejects later dispatch',async()=>fixture(async({journal})=>{
 const pending=journal.dispatch(req('one',1));const closing=journal.close();await pending;await closing;await assert.rejects(journal.dispatch(req('two',2)),/CLOSED/);assert.throws(()=>journal.getState(),/CLOSED/);
}));

test('accepted curve and direct session reducers restore an unresolved mock intent',async()=>{
 const {newSession,apply,view}=await import('../../ui/session.mjs');
 for(const path of ['curve','direct']){
  const directory=await mkdtemp(join(tmpdir(),'bark-session-journal-'));let j;
  try{
   const initialState=newSession(path,6);j=await openJournal({directory,initialState,reduce:apply});
   let id=0;const send=async(action,payload={})=>j.dispatch({requestId:`${path}-${++id}`,expectedVersion:j.getState().version,action,payload});
   await send('validate');await send('review');let s=view(j.getState());await send('plan',{reviewDigest:s.review.integrity,configurationDigest:s.review.validated.configurationDigest,acceptMockOnly:true});
   const command=view(j.getState()).commands.MOCK_UNKNOWN;await send('step',{command:command.command,commandDigest:command.commandDigest});
   const pending=j.getState();assert.ok(pending.state.snapshot.pending);await j.close();j=await openJournal({directory,initialState,reduce:apply});assert.deepEqual(j.getState(),pending);
   const recovery=view(j.getState()).recovery.MOCK_CONFIRMED;await send('reconcile',{command:recovery.command,commandDigest:recovery.commandDigest});assert.equal(j.getState().state.snapshot.pending,null);
  }finally{await j?.close();await rm(directory,{recursive:true,force:true});}
 }
});


test('abandoned recovery guard blocks rather than risking a replacement writer',async()=>fixture(async({directory,close})=>{
 await close();await writeFile(join(directory,'writer.lock'),JSON.stringify({pid:2147483647,nonce:'absent-process'}));await writeFile(join(directory,'recovery.lock'),'interrupted recovery');
 await assert.rejects(reopen(directory),/RECOVERY_GUARD_PRESENT/);assert.equal(await readFile(join(directory,'recovery.lock'),'utf8'),'interrupted recovery');
}));


test('initialized missing log fails closed instead of creating fresh state',async()=>fixture(async({directory,journal,close})=>{
 await journal.dispatch(req('one',1));await close();await unlink(join(directory,'events.ndjson'));await assert.rejects(reopen(directory),/ACKNOWLEDGED_LOG_MISSING/);
}));
test('whole acknowledged suffix truncation fails against durable head',async()=>fixture(async({directory,journal,close})=>{
 await journal.dispatch(req('one',1));await journal.dispatch(req('two',2));await close();const p=join(directory,'events.ndjson');const lines=(await readFile(p,'utf8')).trimEnd().split('\n');await writeFile(p,lines.slice(0,-1).join('\n')+'\n');await assert.rejects(reopen(directory),/ACKNOWLEDGED_RECORD_MISSING/);
}));
test('complete unacknowledged tail is replayed forward visibly, never discarded',async()=>fixture(async({directory,journal,close})=>{
 const manifest=await readFile(join(directory,'manifest.json'));await journal.dispatch(req('one',1));await close();await writeFile(join(directory,'manifest.json'),manifest);
 const j=await reopen(directory);try{assert.equal(j.recovery.recoveredUnacknowledgedRecords,1);assert.equal(j.getState().value,1);assert.equal((await j.dispatch(req('one',1))).duplicate,true);}finally{await j.close();}
}));
test('duplicate reply also detects externally mutated acknowledged storage',async()=>fixture(async({directory,journal})=>{
 await journal.dispatch(req('one',1));const p=join(directory,'events.ndjson');await writeFile(p,(await readFile(p,'utf8')).replace('"value":1','"value":9'));await assert.rejects(journal.dispatch(req('one',1)),/WRITE_UNCERTAIN/);
}));
test('incomplete lock publication fails closed without deleting the writer lock or changing acknowledged state',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'bark-incomplete-lock-'));
 try{const original=await reopen(directory);await original.close();const log=await readFile(join(directory,'events.ndjson')),manifest=await readFile(join(directory,'manifest.json'));
  for(const bytes of ['', '{"pid":', 'not-json']){await writeFile(join(directory,'writer.lock'),bytes);await assert.rejects(reopen(directory),/JOURNAL_LOCK_INVALID/);assert.equal(await readFile(join(directory,'writer.lock'),'utf8'),bytes);assert.deepEqual(await readFile(join(directory,'events.ndjson')),log);assert.deepEqual(await readFile(join(directory,'manifest.json')),manifest);await assert.rejects(readFile(join(directory,'recovery.lock')),e=>e.code==='ENOENT');}
  const published=JSON.stringify({pid:process.pid,nonce:'same-live-test-owner'});await writeFile(join(directory,'writer.lock'),published);await assert.rejects(reopen(directory),/JOURNAL_WRITER_ACTIVE/);assert.equal(await readFile(join(directory,'writer.lock'),'utf8'),published);
  // Explicit cleanup of this test-owned fixture, never automatic recovery of incomplete metadata.
  await unlink(join(directory,'writer.lock'));const winner=await reopen(directory);try{await winner.dispatch(req('winner',1));assert.equal(winner.getState().value,1);assert.equal(winner.exportRecords().length,1);}finally{await winner.close();}
 }finally{await rm(directory,{recursive:true,force:true});}
});

test('two processes racing to recover one absent owner cannot both acquire',async()=>{
 const moduleURL=new URL('./index.mjs',import.meta.url).href;
 for(let round=0;round<8;round++){
  const directory=await mkdtemp(join(tmpdir(),'bark-racing-journal-'));const children=[];
  try{
   const created=await reopen(directory);await created.close();await writeFile(join(directory,'writer.lock'),JSON.stringify({pid:2147483647,nonce:'absent'}));
   const source=`import {openJournal} from ${JSON.stringify(moduleURL)};const initialState=${JSON.stringify(initialState)};const reduce=(s,r)=>({...s,version:s.version+1,value:s.value+r.payload.amount});process.stdout.write('READY\\n');process.stdin.once('data',async()=>{try{const j=await openJournal({directory:${JSON.stringify(directory)},initialState,reduce});await j.dispatch({requestId:'winner',expectedVersion:1,action:'add',payload:{amount:1}});process.stdout.write('ACQUIRED\\n');process.stdin.once('data',async()=>{await j.close();process.exit(0);});}catch(e){process.stdout.write('REJECTED '+e.message+'\\n');process.exit(0);}});`;
   function launch(){const child=spawn(process.execPath,['--input-type=module','-e',source],{stdio:['pipe','pipe','pipe']});children.push(child);let buffer='',stderr='';const lines=[],waiters=[];child.stderr.on('data',b=>stderr+=b);child.stdout.on('data',b=>{buffer+=b;let cut;while((cut=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,cut);buffer=buffer.slice(cut+1);const next=waiters.shift();next?next(line):lines.push(line);}});return {child,line:()=>lines.length?Promise.resolve(lines.shift()):new Promise((ok,no)=>{waiters.push(ok);setTimeout(()=>no(Error('child timeout '+stderr)),4000).unref();})};}
   const peers=[launch(),launch()];await Promise.all(peers.map(async p=>assert.equal(await p.line(),'READY')));for(const p of peers)p.child.stdin.write('go\n');const results=await Promise.all(peers.map(p=>p.line()));assert.equal(results.filter(x=>x==='ACQUIRED').length,1,results.join(','));assert.ok(results.some(x=>/^REJECTED JOURNAL_(WRITER_ACTIVE|RECOVERY_GUARD_PRESENT|LOCK_INVALID)$/.test(x)),results.join(','));
   const winner=peers[results.indexOf('ACQUIRED')];const exit=new Promise(ok=>winner.child.once('exit',ok));winner.child.stdin.write('close\n');assert.equal(await exit,0);
   const j=await reopen(directory);try{assert.equal(j.getState().value,1);assert.equal(j.exportRecords().length,1);}finally{await j.close();}
  }finally{for(const c of children)if(c.exitCode===null)c.kill('SIGKILL');await rm(directory,{recursive:true,force:true});}
 }
});


test('array encoding rejects hidden methods, accessors and symbol keys without invoking them',async()=>fixture(async({journal})=>{
 let called=false;
 const getter=[1];Object.defineProperty(getter,'map',{get(){called=true;return ()=>['forged'];}});
 const custom=[1];Object.defineProperty(custom,'map',{value:()=>{called=true;return ['forged'];}});
 const symbol=[1];symbol[Symbol('hidden')]=1;
 const hiddenIndex=[1];Object.defineProperty(hiddenIndex,'0',{value:1,enumerable:false});
 for(const payload of [getter,custom,symbol,hiddenIndex])await assert.rejects(journal.dispatch(req('one',1,'add',{payload})),/JOURNAL_JSON_ARRAY/);
 assert.equal(called,false);assert.equal(journal.exportRecords().length,0);
}));
