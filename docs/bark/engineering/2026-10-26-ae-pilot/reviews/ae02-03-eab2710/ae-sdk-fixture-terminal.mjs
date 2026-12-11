/** No model/auth/host network: official SDK parses a tiny bwrap-isolated emitter. */
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';import {join,resolve} from 'node:path';import {tmpdir} from 'node:os';import {pathToFileURL} from 'node:url';import assert from 'node:assert/strict';
const root=resolve(process.argv[2]),load=name=>import(pathToFileURL(join(root,'engineering/ae-pilot',name)));
const {openAttemptJournal}=await load('journal.mjs'),{fixtureBoundary}=await load('isolation.mjs'),{runFixtureAttempt}=await load('sdk-adapter.mjs');
const failures=[];
for(const late of [false,true]){
 const temp=await mkdtemp(join(tmpdir(),'ae-sdk-terminal-'));let journal;
 try{
  const work=join(temp,'task');await mkdir(work);
  const events=[{type:'thread.started',thread_id:'isolated-fixture-session'},{type:'turn.completed',usage:{input_tokens:0,cached_input_tokens:0,output_tokens:0}},...(late?[{type:'error',message:'HTTP CONNECT failed with status 403, url: wss://chatgpt.com/not-contacted'}]:[])];
  await writeFile(join(work,'fixture-worker.mjs'),'for await (const _ of process.stdin) {}\nfor(const e of '+JSON.stringify(events)+') console.log(JSON.stringify(e));\n');
  journal=await openAttemptJournal(join(temp,'state'),'independent');const boundary=await fixtureBoundary(work);
  await journal.call('reserve',[],{attempt:'fixture',task:'approved-synthetic',authority:'docs/bark/fixture.json',capsule:'a'.repeat(64),base:'b'.repeat(40),root:work,paths:['out']});
  await journal.call('dispatch_intent',['fixture',0,journal.generation,{capsule:'a'.repeat(64)}]);
  const seen=[],result=await runFixtureAttempt({journal,attempt:'fixture',boundary,onEvent:e=>seen.push(e.type)});
  const row=await journal.call('inspect',['fixture']);let freezeAllowed=true;
  try{await journal.call('freeze',['fixture',row.revision,journal.generation,'c'.repeat(40),'d'.repeat(64)]);}catch{freezeAllowed=false;}
  console.log(JSON.stringify({case:late?'late-fatal-synthetic-event':'ordinary-fixture-control',seen,state:row.state,requiresReconciliation:result.requiresReconciliation??false,freezeAllowed,scope:result.scope}));
  if(!late)assert.equal(freezeAllowed,true);else if(freezeAllowed)failures.push('synthetic SDK adapter ignores late fatal error and closes stream into freezeable checks');
 }finally{if(journal)await journal.close();await rm(temp,{recursive:true,force:true});}
}
console.log(JSON.stringify({failures,modelRequests:0,actualContactToNamedHost:false}));assert.deepEqual(failures,[]);
