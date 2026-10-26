import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {invokeNative} from '../native-invocation.mjs';
import {openAttemptJournal} from '../journal.mjs';

async function fixture(){
 const root=await mkdtemp(join(tmpdir(),'bark-native-wiring-'));await mkdir(join(root,'task'));
 const journal=await openAttemptJournal(join(root,'state'),'synthetic-test-owner');
 await journal.call('reserve',[],{attempt:'test',task:'synthetic',authority:'docs/bark/synthetic-test-only.json',capsule:'a'.repeat(64),base:'b'.repeat(40),root:join(root,'task'),paths:['result']});
 await journal.call('dispatch_intent',['test',0,journal.generation,{capsule:'a'.repeat(64)}]);
 const args={journal,attempt:'test',mode:'start',prompt:'SYNTHETIC NO MODEL',wrapper:join(root,'wrapper'),progressPath:join(root,'progress'),admit:async()=>{}};
 return {root,journal,args,async close(){await journal.close();await rm(root,{recursive:true,force:true});}};
}
function sdk(events,count={value:0}){return async options=>{
 assert.ok(options.configOverrides.includes('permissions.ae_pilot_task.network.enabled=false'));
 assert.ok(!Object.keys(options.env).some(k=>/API_KEY|TOKEN|AUTHORIZATION/.test(k)));
 return {startThread(profile){assert.equal(profile.model,'gpt-6.1-sol');assert.equal(profile.modelReasoningEffort,'xhigh');return {async runStreamed(_prompt,{signal}){count.value++;return {events:(async function*(){for(const e of events){if(signal.aborted)throw Error('synthetic aborted');yield e;}})()};}};}};
};}
const started={type:'thread.started',thread_id:'synthetic-session',turn_id:'synthetic-turn'},completed={type:'turn.completed',usage:{input_tokens:1,output_tokens:1,cached_input_tokens:0}};
test('cancellation during awaited SDK construction never hands off a stream or dispatch intent',async()=>{
 const x=await fixture(),cancel=new AbortController();let constructed,release,streamCalls=0,sendingCalls=0;
 const entered=new Promise(r=>constructed=r),construction=new Promise(r=>release=r);
 const journal={...x.journal,call:async(method,...args)=>{if(method==='sending'||method==='resume_intent')sendingCalls++;return x.journal.call(method,...args);}};
 try{
  const run=invokeNative({...x.args,journal,signal:cancel.signal,createSdk:async()=>{constructed();await construction;return {startThread:()=>({runStreamed:async()=>{streamCalls++;throw Error('MUST_NOT_HAND_OFF_AFTER_CANCEL');}})};}});
  await entered;cancel.abort();release();const result=await run;
  assert.equal(streamCalls,0,'no SDK stream call even with an already-aborted signal');assert.equal(sendingCalls,0,'no sending/resume delivery mutation');
  assert.equal(result.status,'NOT_DISPATCHED_CANCEL_REQUESTED');assert.equal(result.sdkInvoked,false);
  assert.equal((await x.journal.call('inspect',['test'])).state,'cancel_requested');assert.equal((await x.journal.call('effect',['test:dispatch'])).status,'pending');
  assert.equal((await x.journal.call('effect',['test:cancel'])).status,'pending');
  const progress=(await readFile(x.args.progressPath,'utf8')).trim().split('\n').map(JSON.parse);assert.ok(progress.some(r=>r.type==='cancel_requested'&&r.sqlIntentBeforeAbort));
 }finally{release?.();await x.close();}
});
test('default gate refuses before SDK construction or delivery mutation',async()=>{const x=await fixture();try{await assert.rejects(invokeNative({...x.args,admit:undefined,createSdk:()=>{throw Error('MUST_NOT_CONSTRUCT');}}),/VERIFIED_TRANSFER/);assert.equal((await x.journal.call('effect',['test:dispatch'])).status,'pending');}finally{await x.close();}});
test('cancellation during awaited sending transition also prevents SDK handoff',async()=>{
 const x=await fixture(),cancel=new AbortController(),count={value:0};
 const journal={...x.journal,call:async(method,...args)=>{const value=await x.journal.call(method,...args);if(method==='sending')cancel.abort();return value;}};
 try{
  const result=await invokeNative({...x.args,journal,signal:cancel.signal,createSdk:sdk([],count)});
  assert.equal(count.value,0);assert.equal(result.status,'NOT_DISPATCHED_CANCEL_REQUESTED');assert.equal(result.sdkInvoked,false);
  assert.equal((await x.journal.call('inspect',['test'])).state,'cancel_requested');
  assert.equal((await x.journal.call('effect',['test:dispatch'])).status,'sending','retain committed delivery effect for reconciliation, never replay');
  assert.equal((await x.journal.call('effect',['test:cancel'])).status,'pending');
 }finally{await x.close();}
});
test('completion needs closed controlled stream; duplicate dispatch never constructs another SDK',async()=>{const x=await fixture(),count={value:0};try{const args={...x.args,createSdk:sdk([started,completed],count)};const result=await invokeNative(args);assert.equal(result.status,'TURN_COMPLETED');assert.equal(result.state,'checks');assert.equal(result.session,'synthetic-session');assert.equal(result.turn,'synthetic-turn');await assert.rejects(invokeNative(args),/EXPLICIT_NEW_DISPATCH_PENDING/);assert.equal(count.value,1);}finally{await x.close();}});
test('late fatal transport cannot become successful completion and cancel intent precedes abort',async()=>{const x=await fixture();try{const result=await invokeNative({...x.args,createSdk:sdk([started,completed,{type:'error',message:'HTTP CONNECT failed with status 403 https://chatgpt.com/private'}])});assert.equal(result.requiresReconciliation,true);assert.equal((await x.journal.call('inspect',['test'])).state,'cancel_requested');const records=(await readFile(x.args.progressPath,'utf8')).trim().split('\n').map(JSON.parse);assert.ok(records.some(r=>r.type==='cancel_requested'&&r.sqlIntentBeforeAbort));assert.ok(!(await readFile(x.args.progressPath,'utf8')).includes('/private'));}finally{await x.close();}});
test('failed run startup stays unknown and cannot redispatch',async()=>{const x=await fixture();try{const r=await invokeNative({...x.args,createSdk:async()=>({startThread:()=>({runStreamed:async()=>{throw Error('synthetic failure');}})})});assert.equal(r.requiresReconciliation,true);assert.equal((await x.journal.call('inspect',['test'])).state,'reconciling');await assert.rejects(invokeNative({...x.args,createSdk:sdk([])}),/EXPLICIT_NEW_DISPATCH_PENDING/);}finally{await x.close();}});
test('portable recovery cannot be inferred from a session id',async()=>{const x=await fixture();try{await x.journal.call('sending',['test',1,x.journal.generation]);await assert.rejects(invokeNative({...x.args,mode:'resume',createSdk:()=>{throw Error('MUST_NOT_CONSTRUCT');}}),/PORTABLE_SAME_SESSION/);}finally{await x.close();}});
test('coordinator interruption commits cancel before signal and stays unverified',async()=>{const x=await fixture(),cancel=new AbortController();try{
 const result=await invokeNative({...x.args,signal:cancel.signal,createSdk:async()=>({startThread:()=>({runStreamed:async(_,{signal})=>({events:(async function*(){yield started;cancel.abort();await new Promise(r=>signal.aborted?r():signal.addEventListener('abort',r,{once:true}));assert.equal((await x.journal.call('inspect',['test'])).state,'cancel_requested');throw Error('synthetic interruption');})()})})})});
 assert.equal(result.requiresReconciliation,true);assert.equal((await x.journal.call('effect',['test:cancel'])).status,'pending');
 }finally{await x.close();}});
test('official SDK invocation uses synthetic executable only and retains exact profile argv',async()=>{const x=await fixture();try{
 const emitter=join(x.root,'emitter.mjs'),capture=join(x.root,'argv.json');
 await writeFile(emitter,`import {writeFileSync} from 'node:fs';writeFileSync(${JSON.stringify(capture)},JSON.stringify(process.argv.slice(2)));for await(const _ of process.stdin){};for(const event of ${JSON.stringify([started,completed])})console.log(JSON.stringify(event));`);
 const quote=v=>"'"+v.replaceAll("'","'\\''")+"'";
 await writeFile(x.args.wrapper,'#!/bin/sh\nexec '+quote(process.execPath)+' '+quote(emitter)+' "$@"\n',{mode:0o700});
 const {Codex}=await import('@openai/codex-sdk');
 const result=await invokeNative({...x.args,createSdk:async options=>new Codex(options)});
 assert.equal(result.status,'TURN_COMPLETED',JSON.stringify({result,progress:await readFile(x.args.progressPath,'utf8')}));const argv=JSON.parse(await readFile(capture,'utf8'));
 assert.ok(argv.includes('permissions.ae_pilot_task.network.enabled=false'));assert.ok(argv.includes('gpt-6.1-sol'));assert.ok(argv.includes('model_reasoning_effort="xhigh"'));assert.ok(!argv.includes('--sandbox'));assert.ok(!argv.some(a=>a.includes('sandbox_workspace_write')));
 }finally{await x.close();}});
