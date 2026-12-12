/** Independent offline handoff checks. New synthetic journals only; no native/model calls. */
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';import {tmpdir} from 'node:os';import {pathToFileURL} from 'node:url';
const root=resolve(process.argv[2]),load=n=>import(pathToFileURL(join(root,'engineering/ae-pilot',n)));
const {invokeNative}=await load('native-invocation.mjs'),{openAttemptJournal}=await load('journal.mjs');
for(const kind of ['held-inspect','sync-thread-cancel','held-sending','held-resume','ordinary-resume']){
 const temp=await mkdtemp(join(tmpdir(),'native-875-boundary-'));let journal;
 try{
  await mkdir(join(temp,'work'));journal=await openAttemptJournal(join(temp,'state'),'synthetic-independent');
  await journal.call('reserve',[],{attempt:'test',task:'synthetic-only',authority:'docs/bark/fixture.json',capsule:'a'.repeat(64),base:'b'.repeat(40),root:join(temp,'work'),paths:['out']});
  await journal.call('dispatch_intent',['test',0,journal.generation,{capsule:'a'.repeat(64)}]);
  const resume=kind.includes('resume'),cancel=new AbortController();let entered,release,held=false,runs=0,constructions=0;
  const gate=new Promise(r=>release=r),entry=new Promise(r=>entered=r);
  if(resume){
   await journal.call('sending',['test',1,journal.generation]);
   await journal.call('observe',['test',2,journal.generation],{event:'prior',sequence:0,kind:'started',session:'synthetic-session',turn:'prior-turn'});
   const row=await journal.call('inspect',['test']);await journal.call('mark_uncertain',['test',row.revision,journal.generation,'TERMINAL_EVIDENCE_REQUIRED']);
  }
  const method=kind==='held-inspect'?'inspect':kind==='held-resume'?'resume_intent':'sending';
  const proxy={...journal,call:async(name,...args)=>{const result=await journal.call(name,...args);if(kind.startsWith('held-')&&name===method&&!held){held=true;entered();await gate;}return result;}};
  const thread=()=>{if(kind==='sync-thread-cancel')cancel.abort();return{runStreamed:async(_,{signal})=>{
   runs++;assert.equal(signal.aborted,false);return{events:(async function*(){yield{type:'thread.started',thread_id:'synthetic-session',turn_id:'new-turn'};yield{type:'turn.completed',usage:{input_tokens:0,output_tokens:0,cached_input_tokens:0}};})()};
  }};};
  const recovery=resume?{portableSessionVerified:true,payload:{session:'synthetic-session'},receipt:{session:'synthetic-session',turnTerminal:'turn_aborted',rootCancelIntent:'df7d500f819815e52ac8a8188c42a177c15e370c'},identities:[{pid:2147483647,startTicks:1,comm:'synthetic-absent'}]}:null;
  const args={journal:proxy,attempt:'test',mode:resume?'resume':'start',recovery,prompt:'SYNTHETIC STUB ONLY',wrapper:join(temp,'not-executed'),progressPath:join(temp,'progress'),admit:async()=>{},signal:cancel.signal,createSdk:async()=>{constructions++;return{startThread:thread,resumeThread:(session)=>{assert.equal(session,'synthetic-session');return thread();}};}};
  const pending=invokeNative(args);if(kind.startsWith('held-')){await entry;cancel.abort();release();}
  const result=await pending,row=await journal.call('inspect',['test']),effect=await journal.call('effect',['test:'+(resume?'resume':'dispatch')]);
  if(kind==='ordinary-resume'){
   assert.equal(runs,1);assert.equal(result.status,'TURN_COMPLETED');assert.equal(row.state,'checks');assert.equal(row.turn,'new-turn');assert.equal(effect.status,'acknowledged');
  }else{
   assert.equal(runs,0);assert.equal(result.status,'NOT_DISPATCHED_CANCEL_REQUESTED');assert.equal(result.sdkInvoked,false);assert.equal(result.requiresReconciliation,true);assert.equal(row.state,'cancel_requested');
   assert.equal((await journal.call('effect',['test:cancel'])).status,'pending');
   assert.equal(effect.status,['held-sending','held-resume'].includes(kind)?'sending':'pending');
   const records=(await readFile(args.progressPath,'utf8')).trim().split('\n').map(JSON.parse);
   assert.ok(records.some(x=>x.type==='cancel_requested'&&x.sqlIntentBeforeAbort===true));assert.ok(records.some(x=>x.type==='native_not_dispatched'&&x.sdkInvoked===false));
   await assert.rejects(invokeNative({...args,signal:undefined}),/EXPLICIT_NEW_DISPATCH_PENDING|PORTABLE_SAME_SESSION_RECOVERY_NOT_VERIFIED/);assert.equal(runs,0);
  }
  console.log(JSON.stringify({case:kind,status:'PASS',sdkConstructions:constructions,stubStreamCalls:runs,state:row.state,effect:effect.status,realModelOrNativeCalls:0}));
 }finally{if(journal)await journal.close();await rm(temp,{recursive:true,force:true});}
}
