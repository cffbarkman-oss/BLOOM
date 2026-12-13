/** Deterministic stub-only cancellation race. No native SDK, CLI or network request. */
import assert from 'node:assert/strict';import {mkdtemp,mkdir,rm} from 'node:fs/promises';import {join,resolve} from 'node:path';import {pathToFileURL} from 'node:url';import {tmpdir} from 'node:os';
const root=resolve(process.argv[2]),load=name=>import(pathToFileURL(join(root,'engineering/ae-pilot',name))),{invokeNative}=await load('native-invocation.mjs'),{openAttemptJournal}=await load('journal.mjs');
async function run(hold){
 const temp=await mkdtemp(join(tmpdir(),'native-independent-'));let journal;
 try{
  await mkdir(join(temp,'work'));journal=await openAttemptJournal(join(temp,'state'),'synthetic-independent');
  await journal.call('reserve',[],{attempt:'test',task:'admitted-fixture-only',authority:'docs/bark/fixture.json',capsule:'a'.repeat(64),base:'b'.repeat(40),root:join(temp,'work'),paths:['out']});await journal.call('dispatch_intent',['test',0,journal.generation,{capsule:'a'.repeat(64)}]);
  const abort=new AbortController();let enter,release;const entered=new Promise(r=>enter=r),gate=new Promise(r=>release=r),calls=[];
  const createSdk=async()=>{enter();if(hold)await gate;return{startThread:()=>({runStreamed:async(_,{signal})=>{calls.push({signalAlreadyAborted:signal.aborted});return{events:(async function*(){if(signal.aborted)throw Error('SYNTHETIC_ALREADY_CANCELLED');yield {type:'thread.started',thread_id:'fixture-session'};yield {type:'turn.completed',usage:{input_tokens:0,cached_input_tokens:0,output_tokens:0}};})()};}})};};
  const pending=invokeNative({journal,attempt:'test',mode:'start',prompt:'SYNTHETIC STUB ONLY',wrapper:join(temp,'not-executed'),progressPath:join(temp,'safe.ndjson'),admit:async()=>{},signal:abort.signal,createSdk});
  await entered;if(hold){abort.abort();release();}const result=await pending,row=await journal.call('inspect',['test']);
  const out={case:hold?'cancel-during-SDK-construction':'ordinary-control',sdkRunCalls:calls,state:row.state,resultStatus:result.status,cancelIntentPresent:Boolean(await journal.call('effect',['test:cancel'])),actualModelOrNetworkRequests:0};console.log(JSON.stringify(out));return out;
 }finally{if(journal)await journal.close();await rm(temp,{recursive:true,force:true});}
}
const ordinary=await run(false);assert.equal(ordinary.sdkRunCalls.length,1);assert.equal(ordinary.state,'checks');
const cancelled=await run(true);assert.equal(cancelled.state,'cancel_requested');assert.equal(cancelled.cancelIntentPresent,true);
assert.equal(cancelled.sdkRunCalls.length,0,'No SDK delivery call may be issued after coordinator cancellation was already observed before delivery');
