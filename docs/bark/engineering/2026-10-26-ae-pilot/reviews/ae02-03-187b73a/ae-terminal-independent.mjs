/** Offline-only terminal consistency regression. Pass means fail-closed invariants hold. */
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const root=resolve(process.argv[2]);
const {openAttemptJournal}=await import(pathToFileURL(join(root,'engineering/ae-pilot/journal.mjs')));
const {attemptControl,consumeControlledStream}=await import(pathToFileURL(join(root,'engineering/ae-pilot/model-control.mjs')));
async function run(name,events){
 const temp=await mkdtemp(join(tmpdir(),'ae-independent-'));let journal;
 try{
  const work=join(temp,'work');await mkdir(work);journal=await openAttemptJournal(join(temp,'state'),'independent-coordinator');
  await journal.call('reserve',[],{attempt:'independent',task:'approved-fixture',authority:'docs/bark/approved.json',capsule:'a'.repeat(64),base:'b'.repeat(40),root:work,paths:['output']});
  await journal.call('dispatch_intent',['independent',0,journal.generation,{capsule:'a'.repeat(64)}]);
  await journal.call('sending',['independent',1,journal.generation]);
  const effects=[],progressPath=join(temp,'safe.ndjson');
  const control=attemptControl({journal,attempt:'independent',progressPath,abort:()=>effects.push('abort')});
  async function* stream(){for(const event of events)yield event;}
  const result=await consumeControlledStream({events:stream(),control});
  const row=await journal.call('inspect',['independent']);let freezeAllowed=true;
  try{await journal.call('freeze',['independent',row.revision,journal.generation,'c'.repeat(40),'d'.repeat(64)]);}catch{freezeAllowed=false;}
  const output={name,result,state:row.state,session:row.session,turn:row.turn,freezeAllowed,effects,progress:(await readFile(progressPath,'utf8')).trim().split('\n').map(JSON.parse).map(x=>({type:x.type,transport:x.transport??null}))};
  console.log(JSON.stringify(output));return output;
 }finally{if(journal)await journal.close();await rm(temp,{recursive:true,force:true});}
}
const start={type:'thread.started',thread_id:'session-original',turn_id:'turn-original'};
const done={type:'turn.completed',usage:{input_tokens:1,cached_input_tokens:0,output_tokens:1}};
const good=await run('ordinary-completion-control',[start,done]);
assert.equal(good.result.exitCode,0);assert.equal(good.state,'checks');assert.equal(good.freezeAllowed,true);
const missing=await run('missing-terminal-control',[start]);
assert.equal(missing.result.exitCode,1);assert.equal(missing.freezeAllowed,false);
const contradictory=await run('completed-then-failed',[start,done,{type:'turn.failed',error:{message:'explicit synthetic contradictory terminal'}}]);
const lateFatal=await run('completed-then-fatal-connect403',[start,done,{type:'error',message:'HTTP CONNECT failed with status 403, url: wss://chatgpt.com/redacted'}]);
const identity=await run('completed-with-foreign-session-and-turn',[start,{...done,thread_id:'session-foreign',turn_id:'turn-foreign'}]);
const failures=[];
if(contradictory.result.exitCode===0||contradictory.freezeAllowed)failures.push('contradictory terminal was reported successful or left freezeable');
if(lateFatal.result.exitCode===0)failures.push('cancelled/fatal stream was reported successful');
if(identity.result.exitCode===0||identity.session==='session-foreign'||identity.freezeAllowed)failures.push('foreign completion replaced attempt identity or was accepted');
console.log(JSON.stringify({scope:'OFFLINE_SYNTHETIC_ONLY',failures}));
assert.deepEqual(failures,[]);
